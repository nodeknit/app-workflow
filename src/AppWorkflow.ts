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
import { NodeTypeDocumentation } from './docs/NodeTypeDocumentation';
import { workflowEngineHolder } from './engineHolder';
import { nodeRegistry } from './NodeRegistry';
import { cronTriggerNode } from './nodes/cronTrigger';
import { workflowRoutes } from './routes';
import { InMemoryDataStore, InMemoryRunStore } from './stores';
import type { NodeTypeDefinition, WorkflowLogger } from './types';

/** Grouping of the palette's articles in the documentation viewer. */
export const WORKFLOW_DOCS_SECTION = 'Воркфлоу';

/**
 * Access token of the whole documentation source. Module-wide on purpose — see the `documentation`
 * collection below. Registered in `mount()` when a panel is present.
 */
export const WORKFLOW_DOCS_TOKEN = 'documentation-workflow';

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

  /**
   * The palette's documentation, assembled from the node types themselves and contributed upward
   * to the panel's documentation subsystem: whoever registers a node registers its article with
   * it (`NodeTypeDefinition.docs`), and the viewer, the search and the assistant's documentation
   * skills then serve it like any other. An id here is the node type itself — `workflow.` plus the
   * type, e.g. `workflow.agentiz.task.match` — so a link to a node's article can be written from
   * the type alone.
   *
   * One access token for the whole source, not one per node: reading how the palette is configured
   * is a property of having this module, and per-article rights would only ask the same question
   * a dozen times. A host that never registers the token keeps the articles admin-only, which is
   * the safe direction.
   */
  readonly nodeDocumentation = new NodeTypeDocumentation(nodeRegistry, {
    section: WORKFLOW_DOCS_SECTION,
    defaultLocale: 'ru',
  });

  @Collection
  documentation: Array<Record<string, unknown>> = [
    {
      provider: this.nodeDocumentation,
      namespace: 'workflow',
      section: WORKFLOW_DOCS_SECTION,
      accessRightsToken: WORKFLOW_DOCS_TOKEN,
    },
  ];

  /**
   * The engine's own palette entry, contributed through the same collection every host uses — a
   * node registered by a private path would be invisible to the handler that also writes the
   * documentation and the canvas listing.
   *
   * Exactly one type belongs here, and the rule for what may join it is narrow: a node that
   * needs no knowledge of any domain. `trigger.cron` qualifies because time is the same fact
   * everywhere; anything that reads a record belongs to whoever owns that record.
   */
  @Collection
  workflowNodes: NodeTypeDefinition[] = [cronTriggerNode];

  /** `/dashboard/workflows` (list) and `/dashboard/workflow` (editor). */
  @Collection
  adminizerMiddlewares: AdminizerRouteMiddleware[] = workflowRoutes;

  private engine?: WorkflowEngine;

  @CollectionHandler('workflowNodes')
  nodeHandler = new WorkflowNodeCollectionHandler(() => this.nodeDocumentation.notifyChanged());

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
    // The token the documentation source names has to exist, or every article stays admin-only —
    // the subsystem never creates tokens for anybody. Registered here rather than declared as
    // data because it needs the adminizer instance, and skipped without a complaint when the
    // panel is absent: this app is expected to run headless.
    this.registerDocumentationToken(logger);

    const documented = nodeRegistry.list().filter((def) => def.docs).length;
    logger.info(`ready. Node types: ${nodeRegistry.list().length} (документировано: ${documented})`);
    logger.info('canvas at /dashboard/workflows (list) and /dashboard/workflow (editor)');
  }

  private registerDocumentationToken(logger: WorkflowLogger): void {
    try {
      const adminizer = (this.appManager.appStorage?.get('app-adminizer')?.appInstance as
        | { adminizer?: { accessRightsHelper?: { registerToken(token: Record<string, unknown>): void } } }
        | undefined)?.adminizer;
      adminizer?.accessRightsHelper?.registerToken({
        id: WORKFLOW_DOCS_TOKEN,
        name: 'Workflow documentation',
        description: 'Read the documentation of the workflow palette (all node types)',
        department: 'Documentation',
      });
    } catch (error) {
      logger.warn(`could not register the documentation token: ${(error as Error)?.message ?? error}`);
    }
  }

  async unmount(): Promise<void> {
    await this.engine?.stop();
    workflowEngineHolder().detach();
    this.engine = undefined;
  }
}
