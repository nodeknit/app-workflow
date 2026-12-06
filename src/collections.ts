import { AbstractCollectionHandler } from '@nodeknit/app-manager';
import type { AppManager, CollectionItem } from '@nodeknit/app-manager';
import { nodeRegistry } from './NodeRegistry';
import { workflowEngineHolder, type WorkflowEngineHolder } from './engineHolder';
import type { NodeTypeDefinition, WorkflowHost, WorkflowSpecProvider } from './types';

/**
 * The four extension seams of the engine, all app-manager collections. Any layer can declare
 * `@Collection workflowNodes: NodeTypeDefinition[]` (etc.) and the engine picks it up whatever
 * the mount order — app-manager replays a collection into a late-arriving handler.
 */
export const WORKFLOW_NODES_COLLECTION = 'workflowNodes';
export const WORKFLOW_SPEC_PROVIDERS_COLLECTION = 'workflowSpecProviders';
export const WORKFLOW_HOST_COLLECTION = 'workflowHost';
export const WORKFLOW_STORES_COLLECTION = 'workflowStores';

function isNodeType(item: unknown): item is NodeTypeDefinition {
  const candidate = item as NodeTypeDefinition | null;
  return Boolean(candidate && typeof candidate.type === 'string' && typeof candidate.kind === 'string'
    && candidate.ports && Array.isArray(candidate.ports.outputs));
}

export class WorkflowNodeCollectionHandler extends AbstractCollectionHandler {
  /**
   * Told about every change of the palette, so the documentation assembled from the node types
   * can drop the panel's cache: a module mounted at runtime brings its articles with it.
   */
  constructor(private readonly onPaletteChanged?: () => void) {
    super();
  }

  async process(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    let triggers = false;
    for (const { appId, item } of data ?? []) {
      if (!isNodeType(item)) {
        console.warn(`[app-workflow] ${appId} contributed an invalid workflowNodes item, skipped`);
        continue;
      }
      nodeRegistry.register(item);
      triggers ||= item.kind === 'trigger';
      const documented = item.docs ? ', с документацией' : '';
      console.log(`[app-workflow] node type "${item.type}" (${item.kind}) registered by ${appId}${documented}`);
    }
    this.onPaletteChanged?.();
    // Before the engine exists there is nothing to rebind: its own startup rebind sees the type.
    if (triggers) workflowEngineHolder().get()?.nodeTypesChanged();
  }

  async unprocess(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    let triggers = false;
    for (const { item } of data ?? []) {
      if (!isNodeType(item)) continue;
      nodeRegistry.unregister(item.type);
      triggers ||= item.kind === 'trigger';
    }
    this.onPaletteChanged?.();
    if (triggers) workflowEngineHolder().get()?.nodeTypesChanged();
  }
}

function isSpecProvider(item: unknown): item is WorkflowSpecProvider {
  const candidate = item as WorkflowSpecProvider | null;
  return Boolean(candidate && typeof candidate.id === 'string'
    && typeof candidate.listSpecs === 'function' && typeof candidate.getSpec === 'function');
}

export class WorkflowSpecProviderCollectionHandler extends AbstractCollectionHandler {
  constructor(private readonly holder: WorkflowEngineHolder) { super(); }

  async process(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    for (const { appId, item } of data ?? []) {
      if (!isSpecProvider(item)) {
        console.warn(`[app-workflow] ${appId} contributed an invalid workflowSpecProviders item, skipped`);
        continue;
      }
      this.holder.addSpecProvider(item);
      console.log(`[app-workflow] spec provider "${item.id}" registered by ${appId}`);
    }
  }

  async unprocess(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    for (const { item } of data ?? []) {
      if (isSpecProvider(item)) this.holder.removeSpecProvider(item.id);
    }
  }
}

function isHost(item: unknown): item is WorkflowHost {
  const candidate = item as WorkflowHost | null;
  return Boolean(candidate && typeof candidate.checkPermission === 'function'
    && typeof candidate.resolveSecret === 'function' && typeof candidate.notify === 'function');
}

/** Single-item collection: the host application's WorkflowHost. Last contribution wins, loudly. */
export class WorkflowHostCollectionHandler extends AbstractCollectionHandler {
  constructor(private readonly holder: WorkflowEngineHolder) { super(); }

  async process(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    for (const { appId, item } of data ?? []) {
      if (!isHost(item)) {
        console.warn(`[app-workflow] ${appId} contributed an invalid workflowHost item, skipped`);
        continue;
      }
      this.holder.setHost(item, appId);
    }
  }

  async unprocess(): Promise<void> {
    // The engine keeps the last installed host; a host layer unmounting mid-flight is not
    // a supported scenario in the skeleton.
  }
}

/**
 * Optional durable stores. An item is `{ runStore?: WorkflowRunStore, dataStore?: WorkflowDataStore }`;
 * anything not contributed stays on the in-memory default.
 */
export class WorkflowStoreCollectionHandler extends AbstractCollectionHandler {
  constructor(private readonly holder: WorkflowEngineHolder) { super(); }

  async process(_appManager: AppManager, data: CollectionItem[]): Promise<void> {
    for (const { appId, item } of data ?? []) {
      const stores = item as { runStore?: unknown; dataStore?: unknown } | null;
      if (!stores || (!stores.runStore && !stores.dataStore)) {
        console.warn(`[app-workflow] ${appId} contributed an empty workflowStores item, skipped`);
        continue;
      }
      this.holder.setStores(stores, appId);
    }
  }

  async unprocess(): Promise<void> {
    // Same rule as the host: swapping stores out under active runs is not supported here.
  }
}
