import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeRegistry } from '../src/NodeRegistry';
import { InMemoryDataStore } from '../src/stores';
import { WorkflowEngine } from '../src/WorkflowEngine';
import { DefaultWorkflowHost } from '../src/WorkflowHost';
import type {
  ExternalRef,
  NodeTypeDefinition,
  WorkflowEventBus,
  WorkflowLogger,
  WorkflowRunRecord,
  WorkflowRunStore,
  WorkflowSpec,
  WorkflowSpecProvider,
} from '../src/types';

/**
 * The engine walks a graph **detached** — `start()` hands it to the event loop so that a trigger's
 * `fire()` does not wait for the whole flow — and a rejection that escapes a detached promise ends
 * the *process* on Node 15 and later. So the question this file asks is not "does a broken run
 * store fail the flow" but "does it fail only the flow": every case below drives the engine with a
 * store that cannot write, and asserts that the failure was reported and that nothing reached
 * `unhandledRejection`.
 */

const TRIGGER_TYPE = 'test.detached.trigger';
const STEP_TYPE = 'test.detached.step';

const SPEC: WorkflowSpec = {
  id: 'spec-detached',
  name: 'detached walk',
  active: true,
  nodes: [
    { id: 'start', type: TRIGGER_TYPE },
    { id: 'step', type: STEP_TYPE },
  ],
  edges: [{ from: 'start', to: 'step' }],
};

const triggerNode: NodeTypeDefinition = {
  type: TRIGGER_TYPE,
  kind: 'trigger',
  name: 'test trigger',
  ports: { inputs: 0, outputs: ['out'] },
  trigger: { bind: () => {}, unbind: () => {} },
};

function stepNode(execute: () => void): NodeTypeDefinition {
  return {
    type: STEP_TYPE,
    kind: 'server',
    name: 'test step',
    ports: { inputs: 1, outputs: ['out'] },
    executor: {
      async execute(ctx) {
        execute();
        return { msg: ctx.msg };
      },
    },
  };
}

const provider: WorkflowSpecProvider = {
  id: 'test',
  async listSpecs() { return [{ id: SPEC.id, name: SPEC.name, active: true }]; },
  async getSpec(specId) { return specId === SPEC.id ? SPEC : null; },
};

const eventBus: WorkflowEventBus = { emit: () => {}, on: () => () => {}, catalog: () => [] };

/** A store that writes nothing — the shape a dropped table has from the engine's side. */
class BrokenRunStore implements WorkflowRunStore {
  readonly runs = new Map<string, WorkflowRunRecord>();
  updates = 0;

  constructor(private readonly failure = 'SQLITE_ERROR: no such table: workflow_runs') {}

  async create(run: WorkflowRunRecord): Promise<void> { this.runs.set(run.id, { ...run }); }
  async update(): Promise<void> { this.updates += 1; throw new Error(this.failure); }
  async get(runId: string): Promise<WorkflowRunRecord | null> { return this.runs.get(runId) ?? null; }
  async listActive(): Promise<WorkflowRunRecord[]> { return [...this.runs.values()]; }
  async findByExternalRef(_ref: ExternalRef): Promise<WorkflowRunRecord | null> { return null; }
}

/** Wait for the detached walk to reach `check`, then one more turn: that is when Node reports. */
async function settle(check: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 1));
  await new Promise((resolve) => setTimeout(resolve, 5));
}

describe('a walk nobody awaits', () => {
  const registry = new NodeRegistry();
  let unhandled: unknown[];
  let onUnhandled: (reason: unknown) => void;
  let executed: number;
  let logged: Array<{ message: string; meta?: Record<string, unknown> }>;
  let logger: WorkflowLogger;

  beforeEach(() => {
    executed = 0;
    logged = [];
    logger = {
      debug: () => {}, info: () => {}, warn: () => {},
      error: (message, meta) => { logged.push({ message, meta }); },
    };
    registry.register(triggerNode);
    registry.register(stepNode(() => { executed += 1; }));
    unhandled = [];
    onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
    registry.unregister(TRIGGER_TYPE);
    registry.unregister(STEP_TYPE);
    vi.restoreAllMocks();
  });

  function engineOver(runStore: WorkflowRunStore, over: WorkflowLogger = logger): WorkflowEngine {
    const engine = new WorkflowEngine({
      registry,
      runStore,
      dataStore: new InMemoryDataStore(),
      eventBus,
      host: new DefaultWorkflowHost(),
      logger: over,
    });
    engine.addSpecProvider(provider);
    return engine;
  }

  it('reports a store that cannot even record the failure, and keeps the process', async () => {
    const runStore = new BrokenRunStore();
    const engine = engineOver(runStore);

    // `start()` itself resolves: the walk is the detached half, and the caller (a trigger) is
    // deliberately told nothing about how it ends.
    const run = await engine.start('test', SPEC.id, { trigger: 'start' });
    expect(run.status).toBe('running');

    await settle(() => logged.length > 0);

    // The point of the file: with no handler of last resort this is where the process died.
    expect(unhandled).toEqual([]);
    // Two writes attempted: the node transition that failed, and `failRun` trying to record it.
    expect(runStore.updates).toBeGreaterThanOrEqual(2);
    expect(logged).toHaveLength(1);
    expect(logged[0].message).toContain(run.id);
    expect(String(logged[0].meta?.error)).toContain('no such table');
  });

  it('survives a host whose logger is broken too', async () => {
    const throwingLogger: WorkflowLogger = {
      debug: () => {}, info: () => {}, warn: () => {},
      error: () => { throw new Error('the host logger is broken'); },
    };
    const console_ = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = engineOver(new BrokenRunStore(), throwingLogger);

    await engine.start('test', SPEC.id, { trigger: 'start' });
    await settle(() => console_.mock.calls.length > 0);

    expect(unhandled).toEqual([]);
    expect(console_).toHaveBeenCalledTimes(1);
    expect(String(console_.mock.calls[0][0])).toContain('[app-workflow]');
  });

  it('leaves a healthy walk exactly as it was: it runs, it succeeds, it says nothing', async () => {
    const runStore = new BrokenRunStore();
    vi.spyOn(runStore, 'update').mockImplementation(async (run: WorkflowRunRecord) => {
      runStore.runs.set(run.id, { ...run });
    });
    const engine = engineOver(runStore);

    const run = await engine.start('test', SPEC.id, { trigger: 'start' });
    await settle(() => runStore.runs.get(run.id)?.status === 'succeeded');

    expect(executed).toBe(1);
    expect(runStore.runs.get(run.id)?.status).toBe('succeeded');
    expect(logged).toEqual([]);
    expect(unhandled).toEqual([]);
  });
});
