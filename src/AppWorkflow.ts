import { AbstractApp, AppManager, Collection, CollectionHandler } from '@nodeknit/app-manager';
import type { AdminizerRouteMiddleware } from '@nodeknit/app-adminizer';
import { AppManagerEventBus } from './WorkflowEventBus';
import { WorkflowEngine } from './WorkflowEngine';
import { DefaultWorkflowHost } from './WorkflowHost';
import {
  WorkflowHostCollectionHandler,
  WorkflowNodeCollectionHandler,
  WorkflowSpecProviderCollectionHandler,
  WorkflowStoreCollectionHandler,
} from './collections';
import { workflowEngineHolder } from './engineHolder';
import { nodeRegistry } from './NodeRegistry';
import { workflowRoutes } from './routes';
import { InMemoryDataStore, InMemoryRunStore } from './stores';
import type { WorkflowLogger } from './types';

/** App-manager setting slot (env `WORKFLOW_NODE_TIMEOUT_MS` wins over the stored value). */
export class WorkflowNodeTimeoutSetting {
  key = 'WORKFLOW_NODE_TIMEOUT_MS';
  type = 'number' as const;
  name = 'Workflow node timeout (ms)';
  description = 'Timeout the engine applies around every in-process node executor.';
  value = 30000;
}

/**
 * The workflow engine as an app-manager application. Domain-agnostic on purpose: it must mount
 * and run in a bare app-manager project. Everything project-specific arrives through the four
 * collections (`workflowNodes`, `workflowSpecProviders`, `workflowHost`, `workflowStores`).
 *
 * The Adminizer canvas used to be a second app (`app-workflow-admin`) so that a headless project
 * could mount the engine without pulling in a panel. It lives here now: two packages meant two
 * things to publish and keep in version lockstep for one feature, which cost more than the split
 * saved. The canvas is still only *routes* — `adminizerMiddlewares` below plus two React entries
 * under `adminizer/modules/`, built by the host's Vite — and `@nodeknit/app-adminizer` stays a
 * peer dependency, so a headless host that never enables the panel still just gets the engine.
 */
export class AppWorkflow extends AbstractApp {
  readonly appId = 'app-workflow';
  readonly name = 'Workflow Engine';

  @Collection
  settings: any[] = [WorkflowNodeTimeoutSetting];

  /** `/dashboard/workflows` (list) and `/dashboard/workflow` (editor). */
  @Collection
  adminizerMiddlewares: AdminizerRouteMiddleware[] = workflowRoutes;

  private engine?: WorkflowEngine;

  @CollectionHandler('workflowNodes')
  nodeHandler = new WorkflowNodeCollectionHandler();

  @CollectionHandler('workflowSpecProviders')
  specProviderHandler = new WorkflowSpecProviderCollectionHandler(workflowEngineHolder());

  @CollectionHandler('workflowHost')
  hostHandler = new WorkflowHostCollectionHandler(workflowEngineHolder());

  @CollectionHandler('workflowStores')
  storeHandler = new WorkflowStoreCollectionHandler(workflowEngineHolder());

  async mount(): Promise<void> {
    if (process.env.WORKFLOW_ENGINE_ENABLED === 'false') {
      console.log('[app-workflow] disabled via WORKFLOW_ENGINE_ENABLED=false');
      return;
    }
    const holder = workflowEngineHolder();
    const logger: WorkflowLogger = {
      debug: (m, meta) => AppManager.log.debug(`[app-workflow] ${m}`, meta ?? ''),
      info: (m, meta) => AppManager.log.info(`[app-workflow] ${m}`, meta ?? ''),
      warn: (m, meta) => AppManager.log.warn(`[app-workflow] ${m}`, meta ?? ''),
      error: (m, meta) => AppManager.log.error(`[app-workflow] ${m}`, meta ?? ''),
    };
    if (!holder.host) {
      logger.warn('No workflowHost contributed; using the restrictive default host');
    }
    // A host may run without the settings subsystem at all; the built-in default then applies.
    let timeoutSetting = NaN;
    try {
      timeoutSetting = Number(this.appManager.settingStorage?.get(WorkflowNodeTimeoutSetting));
    } catch {
      timeoutSetting = NaN;
    }

    this.engine = new WorkflowEngine({
      registry: nodeRegistry,
      runStore: holder.runStore ?? new InMemoryRunStore(),
      dataStore: holder.dataStore ?? new InMemoryDataStore(),
      eventBus: new AppManagerEventBus(this.appManager),
      host: holder.host ?? new DefaultWorkflowHost(),
      logger,
      options: { nodeTimeoutMs: Number.isFinite(timeoutSetting) && timeoutSetting > 0 ? timeoutSetting : undefined },
    });
    holder.attach(this.engine);
    await this.engine.resume();
    await this.engine.rebindTriggers();
    logger.info(`ready. Node types: ${nodeRegistry.list().length}`);
    logger.info('canvas at /dashboard/workflows (list) and /dashboard/workflow (editor)');
  }

  async unmount(): Promise<void> {
    await this.engine?.stop();
    workflowEngineHolder().detach();
    this.engine = undefined;
  }
}
