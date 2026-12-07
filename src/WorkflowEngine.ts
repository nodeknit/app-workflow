import { randomUUID } from 'crypto';
import type { NodeRegistry } from './NodeRegistry';
import { validateWorkflowSpec } from './validation';
import type {
  ExternalRef,
  NodeContext,
  NodeResult,
  NodeTypeDefinition,
  TriggerBindingContext,
  WorkflowDataStore,
  WorkflowEventBus,
  WorkflowHost,
  WorkflowLogger,
  WorkflowMsg,
  WorkflowRunRecord,
  WorkflowRunStore,
  WorkflowSpec,
  WorkflowSpecEntity,
  WorkflowSpecProvider,
  WorkflowSpecRef,
} from './types';

export interface WorkflowEngineOptions {
  /** Timeout the engine applies around every in-process (`server`) node. */
  nodeTimeoutMs?: number;
}

interface EngineDeps {
  registry: NodeRegistry;
  runStore: WorkflowRunStore;
  dataStore: WorkflowDataStore;
  eventBus: WorkflowEventBus;
  host: WorkflowHost;
  logger: WorkflowLogger;
  options?: WorkflowEngineOptions;
}

const DEFAULT_NODE_TIMEOUT_MS = 30_000;

/**
 * The orchestrator: walks a run along the edges of an acyclic graph.
 *
 * Skeleton scope (deliberate): sequential walk, `server` nodes in-process under a timeout,
 * `external` nodes park the run until `completeExternal()`, `defer` parks it on a timer.
 * Durable recovery of parked runs after a restart is the run store's contract and is exercised
 * by `resume()` — with the default in-memory store there is simply nothing to recover.
 */
export class WorkflowEngine {
  private readonly providers = new Map<string, WorkflowSpecProvider>();
  private readonly boundTriggers = new Map<string, TriggerBindingContext>();
  private readonly deferTimers = new Map<string, NodeJS.Timeout>();
  private rebindScheduled = false;
  private stopped = false;

  constructor(private readonly deps: EngineDeps) {}

  // -- spec providers -------------------------------------------------------

  addSpecProvider(provider: WorkflowSpecProvider): void {
    this.providers.set(provider.id, provider);
    provider.onChange?.(() => this.scheduleRebind());
    // A layer contributing its provider mounts after the engine, so binding cannot be left to
    // the one rebind at startup — the triggers of its flows would never arm.
    this.scheduleRebind();
  }

  /**
   * A layer contributing a **trigger** type mounts after the engine, and `rebindTriggers` skips a
   * node whose type it does not know yet — silently, since a missing type is also what a disabled
   * layer looks like. Without this the flows using that trigger stay unarmed until somebody saves
   * or re-activates them, on every restart.
   */
  nodeTypesChanged(): void {
    this.scheduleRebind();
  }

  /** Coalesce the rebinds several providers arriving together would each ask for. */
  private scheduleRebind(): void {
    if (this.rebindScheduled || this.stopped) return;
    this.rebindScheduled = true;
    setTimeout(() => {
      this.rebindScheduled = false;
      this.detach(this.rebindTriggers(), 'Trigger rebind failed');
    }, 0).unref?.();
  }

  removeSpecProvider(providerId: string): void {
    this.providers.delete(providerId);
  }

  /**
   * Install the host application's seam after construction.
   *
   * Mount order is not the engine's to choose: a host layer declares `app-workflow` among its
   * dependencies, which means the engine mounts *first* and its `workflowHost` contribution lands
   * afterwards. Without this the contribution was silently ignored and the deny-all fallback host
   * stayed for the process's life — the same late-arrival problem `addSpecProvider` already solves.
   */
  setHost(host: WorkflowHost): void {
    this.deps.host = host;
  }

  /**
   * Install durable stores after construction — same late-arrival reason as `setHost`, and the
   * reason it matters more: with the in-memory default a run parked in `waiting_external` is lost
   * on restart, so a flow waiting for something slow (a pipeline, a person) never continues.
   *
   * Meant for boot, not for hot-swapping under active runs: whatever the previous store held is
   * not migrated. `resume()` runs against the new store because its parked runs have never been
   * looked at by this process.
   */
  setStores(stores: { runStore?: WorkflowRunStore; dataStore?: WorkflowDataStore }): void {
    if (stores.runStore) this.deps.runStore = stores.runStore;
    if (stores.dataStore) this.deps.dataStore = stores.dataStore;
    this.detach(this.resume(), 'Resume after store installation failed');
  }

  async listSpecs(): Promise<WorkflowSpecRef[]> {
    const refs: WorkflowSpecRef[] = [];
    for (const provider of this.providers.values()) {
      for (const ref of await provider.listSpecs()) refs.push({ ...ref, providerId: provider.id });
    }
    return refs;
  }

  async getSpec(providerId: string, specId: string): Promise<WorkflowSpec | null> {
    return (await this.providers.get(providerId)?.getSpec(specId)) ?? null;
  }

  getSpecProvider(providerId: string): WorkflowSpecProvider | undefined {
    return this.providers.get(providerId);
  }

  /** The contributed providers themselves — a source with no flows in it is still a source. */
  listSpecProviders(): WorkflowSpecProvider[] {
    return [...this.providers.values()];
  }

  /**
   * Validate and persist an edited graph, then rebind triggers so the change is live at once —
   * there is no "deploy a spec" step. A provider without `saveSpec` is read-only.
   */
  async saveSpec(providerId: string, spec: WorkflowSpec): Promise<WorkflowSpec> {
    const provider = this.requireWritableProvider(providerId, 'saveSpec');
    const problems = validateWorkflowSpec(spec, this.deps.registry);
    if (problems.length) {
      const error: Error & { problems?: typeof problems } = new Error(
        `Workflow spec is invalid: ${problems.map((p) => p.message).join('; ')}`,
      );
      error.problems = problems;
      throw error;
    }
    const saved = await provider.saveSpec!(spec);
    await this.rebindTriggers();
    return saved;
  }

  async createSpec(
    providerId: string,
    input: { name: string; entity?: WorkflowSpecEntity },
  ): Promise<WorkflowSpec> {
    const provider = this.requireWritableProvider(providerId, 'createSpec');
    const created = await provider.createSpec!(input);
    await this.rebindTriggers();
    return created;
  }

  async deleteSpec(providerId: string, specId: string): Promise<void> {
    const provider = this.requireWritableProvider(providerId, 'deleteSpec');
    await provider.deleteSpec!(specId);
    await this.rebindTriggers();
  }

  private requireWritableProvider(
    providerId: string,
    capability: 'saveSpec' | 'createSpec' | 'deleteSpec',
  ): WorkflowSpecProvider {
    const provider = this.providers.get(providerId);
    if (!provider) throw new Error(`Unknown workflow spec provider "${providerId}"`);
    if (typeof provider[capability] !== 'function') {
      throw new Error(`Spec provider "${providerId}" is read-only (no ${capability})`);
    }
    return provider;
  }

  async getRun(runId: string): Promise<WorkflowRunRecord | null> {
    return this.deps.runStore.get(runId);
  }

  /** Newest runs of one flow; falls back to the active ones when the store keeps no history. */
  async listRuns(specId: string, limit = 20): Promise<WorkflowRunRecord[]> {
    if (this.deps.runStore.listBySpec) return this.deps.runStore.listBySpec(specId, limit);
    return (await this.deps.runStore.listActive()).filter((run) => run.specId === specId).slice(0, limit);
  }

  /** Validate without saving — the editor lints on every change. */
  validate(spec: WorkflowSpec) {
    return validateWorkflowSpec(spec, this.deps.registry);
  }

  get eventBus(): WorkflowEventBus {
    return this.deps.eventBus;
  }

  get registry(): NodeRegistry {
    return this.deps.registry;
  }

  // -- triggers -------------------------------------------------------------

  /**
   * Drop all trigger bindings and rebuild them from every provider's active specs.
   * Called on mount, on provider change notifications, and available to hosts after bulk edits.
   */
  async rebindTriggers(): Promise<void> {
    for (const binding of this.boundTriggers.values()) await this.unbindTrigger(binding);
    this.boundTriggers.clear();

    for (const ref of await this.listSpecs()) {
      if (ref.active === false) continue;
      const spec = await this.getSpec(ref.providerId, ref.id);
      if (!spec) continue;
      for (const node of spec.nodes) {
        const def = this.deps.registry.get(node.type);
        if (def?.kind !== 'trigger' || !def.trigger) continue;
        const binding: TriggerBindingContext = {
          listenerKey: `flow:${spec.id}:${node.id}`,
          specId: spec.id,
          nodeId: node.id,
          config: await this.configOf(spec.id, ref.providerId, node.id, node.config ?? {}),
          eventBus: this.deps.eventBus,
          host: this.deps.host,
          fire: async (msg) => { await this.start(ref.providerId, spec.id, { trigger: node.id, msg }); },
        };
        try {
          await def.trigger.bind(binding);
          this.boundTriggers.set(binding.listenerKey, binding);
        } catch (err) {
          this.deps.logger.error(`Failed to bind trigger ${binding.listenerKey}`, { error: String(err) });
        }
      }
    }
  }

  private async unbindTrigger(binding: TriggerBindingContext): Promise<void> {
    const spec = await this.findSpecAnywhere(binding.specId);
    const def = spec && this.deps.registry.get(spec.nodes.find((n) => n.id === binding.nodeId)?.type ?? '');
    try {
      await def?.trigger?.unbind(binding);
    } catch (err) {
      this.deps.logger.warn(`Failed to unbind trigger ${binding.listenerKey}`, { error: String(err) });
    }
  }

  private async findSpecAnywhere(specId: string): Promise<WorkflowSpec | null> {
    for (const provider of this.providers.values()) {
      const spec = await provider.getSpec(specId);
      if (spec) return spec;
    }
    return null;
  }

  // -- runs -----------------------------------------------------------------

  /** Start a run from a trigger node (or `trigger: 'manual'` from the first startable node). */
  async start(
    providerId: string,
    specId: string,
    opts: { trigger?: string; msg?: WorkflowMsg } = {},
  ): Promise<WorkflowRunRecord> {
    const spec = await this.getSpec(providerId, specId);
    if (!spec) throw new Error(`Workflow spec "${specId}" not found in provider "${providerId}"`);
    const problems = validateWorkflowSpec(spec, this.deps.registry);
    if (problems.length) {
      throw new Error(`Workflow spec "${specId}" is invalid: ${problems.map((p) => p.message).join('; ')}`);
    }

    const startNodeId = opts.trigger && opts.trigger !== 'manual'
      ? opts.trigger
      : this.defaultStartNode(spec);
    if (!startNodeId || !spec.nodes.some((n) => n.id === startNodeId)) {
      throw new Error(`Workflow spec "${specId}" has no start node "${startNodeId ?? '<none>'}"`);
    }

    const run: WorkflowRunRecord = {
      id: randomUUID(),
      specId,
      providerId,
      specVersion: spec.version,
      status: 'running',
      trigger: opts.trigger ?? 'manual',
      msg: opts.msg ?? {},
      startedAt: this.deps.host.now(),
      nodeRuns: [],
    };
    await this.deps.runStore.create(run);
    // Fire-and-forget on purpose: a trigger's fire() must not wait for the whole graph.
    //
    // Two handlers rather than one, and the second is not decoration: `failRun` writes to the run
    // store, so the very failure that ends a walk — the store being unreachable — is also what
    // makes recording it impossible. Left to `.catch(failRun)` alone that rejection had nobody
    // left to go to, and since Node 15 an unhandled rejection ends the **process**: one broken
    // flow took the whole server with it.
    this.detach(
      this.advance(run, spec, this.successorsOf(spec, startNodeId, undefined), run.msg)
        .catch((err) => this.failRun(run, String(err))),
      `Workflow run ${run.id} of spec "${specId}" could not be marked failed`,
    );
    return run;
  }

  async cancel(runId: string): Promise<void> {
    const run = await this.deps.runStore.get(runId);
    if (!run || run.finishedAt) return;
    this.clearDeferTimer(runId);
    run.status = 'cancelled';
    run.finishedAt = this.deps.host.now();
    await this.deps.runStore.update(run);
  }

  /** The external system reports the outcome of a dispatched `external` node. */
  async completeExternal(ref: ExternalRef, outcome: { msg?: WorkflowMsg; output?: string; error?: string }): Promise<void> {
    const run = await this.deps.runStore.findByExternalRef(ref);
    if (!run || run.status !== 'waiting_external' || !run.currentNodeId) {
      this.deps.logger.warn(`completeExternal for unknown/finished ref "${ref}"`);
      return;
    }
    const spec = await this.getSpec(run.providerId, run.specId);
    if (!spec) return this.failRun(run, `Spec "${run.specId}" disappeared while waiting for "${ref}"`);

    const nodeRun = run.nodeRuns.find((n) => n.nodeId === run.currentNodeId && !n.finishedAt);
    run.externalRef = undefined;
    if (outcome.error) {
      if (nodeRun) Object.assign(nodeRun, { status: 'failed', finishedAt: this.deps.host.now(), error: outcome.error });
      return this.failRun(run, outcome.error);
    }
    const msg = outcome.msg ?? run.msg;
    if (nodeRun) Object.assign(nodeRun, { status: 'succeeded', finishedAt: this.deps.host.now(), output: msg });
    run.status = 'running';
    await this.deps.runStore.update(run);
    await this.advance(run, spec, this.successorsOf(spec, run.currentNodeId, outcome.output), msg);
  }

  /** Re-arm defer timers for parked runs after a restart (meaningful with a durable store). */
  async resume(): Promise<void> {
    for (const run of await this.deps.runStore.listActive()) {
      if (run.status === 'deferred' && run.waitingUntil && run.currentNodeId) {
        this.armDeferTimer(run);
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.deferTimers.values()) clearTimeout(timer);
    this.deferTimers.clear();
    for (const binding of this.boundTriggers.values()) await this.unbindTrigger(binding);
    this.boundTriggers.clear();
  }

  // -- internals ------------------------------------------------------------

  /**
   * Hand a promise nobody is waiting for to the handler of last resort.
   *
   * The engine detaches work in four places, and each of them is deliberate: the graph walk a
   * trigger must not wait for, the coalesced rebind, the resume after durable stores arrive, and a
   * deferred run's timer. What they have in common is that a rejection there has nowhere left to
   * go — and since Node 15 a rejection with nowhere to go ends the **process**, so a detached
   * promise is the one place in this file where "it throws" and "the server dies" are the same
   * sentence. Hence one helper instead of a handler written per site: it reports and returns, and
   * it awaits nothing, so it cannot itself become the rejection it was installed to absorb.
   *
   * Not a silent swallow: an engine that loses a flow without a word is worse than a noisy one,
   * which is why the only thing allowed to disappear here is a failure of the logger itself —
   * the logger belongs to the host, and there is nothing left to report a broken one *to*.
   */
  private detach(work: Promise<unknown>, what: string): void {
    void work.catch((err) => {
      try {
        this.deps.logger.error(what, { error: String(err) });
      } catch {
        console.error(`[app-workflow] ${what}: ${String(err)}`);
      }
    });
  }

  private defaultStartNode(spec: WorkflowSpec): string | undefined {
    const withIncoming = new Set(spec.edges.map((e) => e.to));
    return spec.nodes.find((n) => !withIncoming.has(n.id))?.id;
  }

  private successorsOf(spec: WorkflowSpec, nodeId: string, port: string | undefined): string[] {
    const def = this.deps.registry.get(spec.nodes.find((n) => n.id === nodeId)?.type ?? '');
    const defaultPort = def?.ports.outputs[0];
    return spec.edges
      .filter((e) => e.from === nodeId && (e.fromPort ?? defaultPort) === (port ?? defaultPort))
      .map((e) => e.to);
  }

  /** Sequentially execute `queue` and everything it fans out to, mutating and saving `run`. */
  private async advance(run: WorkflowRunRecord, spec: WorkflowSpec, queue: string[], msg: WorkflowMsg): Promise<void> {
    const pending: Array<{ nodeId: string; msg: WorkflowMsg }> = queue.map((nodeId) => ({ nodeId, msg }));
    while (pending.length) {
      if (this.stopped) return;
      const current = await this.deps.runStore.get(run.id);
      if (current?.status === 'cancelled') return;

      const { nodeId, msg: input } = pending.shift()!;
      const node = spec.nodes.find((n) => n.id === nodeId)!;
      const def = this.deps.registry.get(node.type)!;
      run.currentNodeId = nodeId;
      run.nodeRuns.push({ nodeId, type: node.type, status: 'running', startedAt: this.deps.host.now() });
      await this.deps.runStore.update(run);
      const nodeRun = run.nodeRuns[run.nodeRuns.length - 1];
      const ctx = this.buildContext(run, node.id, await this.configOf(run.specId, run.providerId, node.id, node.config ?? {}), input);

      if (def.kind === 'external' && def.external) {
        run.externalRef = await def.external.dispatch(ctx);
        run.status = 'waiting_external';
        await this.deps.runStore.update(run);
        return; // the walk continues from completeExternal()
      }

      let result: NodeResult;
      try {
        result = await this.executeWithTimeout(def, ctx);
      } catch (err) {
        Object.assign(nodeRun, { status: 'failed', finishedAt: this.deps.host.now(), error: String(err) });
        return this.failRun(run, `Node "${nodeId}" failed: ${String(err)}`);
      }

      if ('defer' in result) {
        Object.assign(nodeRun, { status: 'deferred', finishedAt: this.deps.host.now() });
        run.status = 'deferred';
        run.waitingUntil = result.defer.until;
        run.waitingReason = result.defer.reason;
        await this.deps.runStore.update(run);
        this.armDeferTimer(run);
        return; // the walk re-enters this node when the timer fires
      }

      Object.assign(nodeRun, { status: 'succeeded', finishedAt: this.deps.host.now(), output: result.msg });
      run.msg = result.msg;
      await this.deps.runStore.update(run);
      for (const next of this.successorsOf(spec, nodeId, result.output)) {
        pending.push({ nodeId: next, msg: result.msg });
      }
    }
    run.status = 'succeeded';
    run.currentNodeId = undefined;
    run.finishedAt = this.deps.host.now();
    await this.deps.runStore.update(run);
  }

  private async executeWithTimeout(def: NodeTypeDefinition, ctx: NodeContext): Promise<NodeResult> {
    if (!def.executor) throw new Error(`Node type "${def.type}" has no server executor`);
    const timeoutMs = this.deps.options?.nodeTimeoutMs ?? DEFAULT_NODE_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        def.executor.execute(ctx),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** The stored config through the host's `resolveConfig`, if it has one; never throws. */
  private async configOf(specId: string, providerId: string, nodeId: string, config: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.deps.host.resolveConfig) return config;
    try {
      return await this.deps.host.resolveConfig({ id: specId, providerId }, nodeId, config);
    } catch (err) {
      this.deps.logger.warn(`Config of node ${nodeId} in ${specId} not resolved, stored config used`, { error: String(err) });
      return config;
    }
  }

  /**
   * Re-read every trigger's config — what a host calls after something `resolveConfig` reads has
   * changed (a cron interval that is now a variable).
   */
  configChanged(): void {
    this.scheduleRebind();
  }

  private buildContext(run: WorkflowRunRecord, nodeId: string, config: Record<string, unknown>, msg: WorkflowMsg): NodeContext {
    const scope = `workflow:${run.specId}`;
    return {
      msg,
      config,
      specId: run.specId,
      runId: run.id,
      nodeId,
      logger: this.deps.logger,
      store: {
        get: (key) => this.deps.dataStore.get(scope, key),
        set: (key, value) => this.deps.dataStore.set(scope, key, value),
      },
      emit: (eventKey, payload) => this.deps.eventBus.emit(eventKey, payload),
      host: this.deps.host,
    };
  }

  private armDeferTimer(run: WorkflowRunRecord): void {
    this.clearDeferTimer(run.id);
    const delay = Math.max(0, (run.waitingUntil?.getTime() ?? 0) - this.deps.host.now().getTime());
    const timer = setTimeout(() => {
      this.detach(this.resumeDeferred(run.id), `Deferred run ${run.id} failed to resume`);
    }, delay);
    timer.unref?.();
    this.deferTimers.set(run.id, timer);
  }

  private clearDeferTimer(runId: string): void {
    const timer = this.deferTimers.get(runId);
    if (timer) clearTimeout(timer);
    this.deferTimers.delete(runId);
  }

  private async resumeDeferred(runId: string): Promise<void> {
    this.deferTimers.delete(runId);
    const run = await this.deps.runStore.get(runId);
    if (!run || run.status !== 'deferred' || !run.currentNodeId) return;
    const spec = await this.getSpec(run.providerId, run.specId);
    if (!spec) return this.failRun(run, `Spec "${run.specId}" disappeared while deferred`);
    run.status = 'running';
    run.waitingUntil = undefined;
    run.waitingReason = undefined;
    await this.deps.runStore.update(run);
    await this.advance(run, spec, [run.currentNodeId], run.msg);
  }

  private async failRun(run: WorkflowRunRecord, error: string): Promise<void> {
    run.status = 'failed';
    run.error = error;
    run.finishedAt = this.deps.host.now();
    await this.deps.runStore.update(run);
    await this.deps.host.notify({ type: 'workflow.run.failed', message: `Workflow ${run.specId}: ${error}`, meta: { runId: run.id } });
  }
}
