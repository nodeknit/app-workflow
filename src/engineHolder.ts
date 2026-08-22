import type { WorkflowEngine } from './WorkflowEngine';
import type { WorkflowDataStore, WorkflowHost, WorkflowRunStore, WorkflowSpecProvider } from './types';

/**
 * Mutable assembly point between collections and the engine, on a `Symbol.for` global (same
 * tsx double-instantiation rule as the NodeRegistry). Collections may be processed before the
 * engine exists (mount order is not ours to choose), so contributions are buffered here and
 * drained when `AppWorkflow.mount()` builds the engine.
 */
const HOLDER_KEY = Symbol.for('nodeknit.appWorkflow.engineHolder');

export class WorkflowEngineHolder {
  private engine?: WorkflowEngine;
  private pendingProviders: WorkflowSpecProvider[] = [];
  host?: WorkflowHost;
  hostContributor?: string;
  runStore?: WorkflowRunStore;
  dataStore?: WorkflowDataStore;

  attach(engine: WorkflowEngine): void {
    this.engine = engine;
    for (const provider of this.pendingProviders) engine.addSpecProvider(provider);
    this.pendingProviders = [];
  }

  detach(): void {
    this.engine = undefined;
  }

  /** The engine instance, for host layers that reached us through the global. */
  get(): WorkflowEngine | undefined {
    return this.engine;
  }

  addSpecProvider(provider: WorkflowSpecProvider): void {
    if (this.engine) this.engine.addSpecProvider(provider);
    else this.pendingProviders.push(provider);
  }

  removeSpecProvider(providerId: string): void {
    this.engine?.removeSpecProvider(providerId);
    this.pendingProviders = this.pendingProviders.filter((p) => p.id !== providerId);
  }

  setHost(host: WorkflowHost, appId: string): void {
    if (this.host && this.hostContributor !== appId) {
      console.warn(`[app-workflow] workflowHost from ${this.hostContributor} is replaced by ${appId}`);
    }
    this.host = host;
    this.hostContributor = appId;
    // The engine is usually already built by the time a host layer mounts, so hand it over
    // instead of only buffering for a construction that has happened. Logged because mount() has
    // by then already warned that it started on the deny-all fallback.
    this.engine?.setHost(host);
    console.log(`[app-workflow] workflowHost installed by ${appId}`);
  }

  setStores(stores: { runStore?: unknown; dataStore?: unknown }, appId: string): void {
    if (stores.runStore) this.runStore = stores.runStore as WorkflowRunStore;
    if (stores.dataStore) this.dataStore = stores.dataStore as WorkflowDataStore;
    // Like the host: the engine is normally already built when a host layer mounts, so the stores
    // have to be handed over rather than only buffered for a construction that already happened.
    this.engine?.setStores({ runStore: this.runStore, dataStore: this.dataStore });
    console.log(`[app-workflow] durable stores contributed by ${appId}`);
  }
}

export function workflowEngineHolder(): WorkflowEngineHolder {
  const globalStore = globalThis as Record<symbol, unknown>;
  if (!globalStore[HOLDER_KEY]) globalStore[HOLDER_KEY] = new WorkflowEngineHolder();
  return globalStore[HOLDER_KEY] as WorkflowEngineHolder;
}

/** Public accessor for host layers: `getWorkflowEngine()?.start(...)`. */
export function getWorkflowEngine(): WorkflowEngine | undefined {
  return workflowEngineHolder().get();
}
