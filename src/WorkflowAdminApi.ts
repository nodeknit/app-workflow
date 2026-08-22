import type { WorkflowEngine } from './WorkflowEngine';
import type {
  NodeKind,
  NodePorts,
  WorkflowEventDescriptor,
  WorkflowMsg,
  WorkflowRunRecord,
  WorkflowSpec,
  WorkflowSpecEntity,
  WorkflowSpecError,
} from './types';

/**
 * The read/write surface an editor needs, expressed as plain data and free of any transport.
 *
 * Deliberately not an HTTP router: the Adminizer canvas (`src/routes.ts` in this package) maps
 * routes onto these methods, and a project with a different panel — or an MCP tool, or a test —
 * calls exactly the same ones. Executors never cross this boundary: a node type is described by
 * its schema and ports, never by its implementation.
 */

/** A node type as the palette sees it: everything but the code that runs it. */
export interface NodeTypeDescriptor {
  type: string;
  name: string;
  description?: string;
  category?: string;
  kind: NodeKind;
  ports: NodePorts;
  configSchema?: Record<string, unknown>;
  /** Custom config editor to load instead of the generated form; see `NodeTypeDefinition.ui`. */
  ui?: { module: string; css?: string };
  permission?: string;
  /**
   * The node's own configuration guide (markdown), as its module wrote it. Carried here so the
   * canvas can show it beside the form and an agent gets it in the same call as the schema —
   * the panel's documentation viewer serves the same text as `workflow.<type>`.
   */
  docs?: string;
  /** Id of that article in the documentation subsystem, when the node brought one. */
  docsId?: string;
}

export interface WorkflowSpecSummary {
  providerId: string;
  providerName?: string;
  id: string;
  name?: string;
  active?: boolean;
  entity?: WorkflowSpecEntity;
  /** Derived from what the owning provider implements, not from the user's rights. */
  canEdit: boolean;
  canDelete: boolean;
}

/**
 * A source of flows, as the list screen sees it. Reported separately from the specs because
 * "where can I create one" cannot be read off the specs: with none stored yet the answer would be
 * "nowhere", and the first flow could never be created from the panel.
 */
export interface WorkflowProviderSummary {
  providerId: string;
  providerName?: string;
  /** Derived from what the provider implements, not from the user's rights. */
  canCreate: boolean;
}

export interface WorkflowDescribeResponse {
  nodeTypes: NodeTypeDescriptor[];
  /** Catalogue for `trigger.event` configuration — whatever the host's emitter knows about. */
  events: WorkflowEventDescriptor[];
  specs: WorkflowSpecSummary[];
  providers: WorkflowProviderSummary[];
}

export interface WorkflowSpecResponse {
  spec: WorkflowSpec;
  summary: WorkflowSpecSummary;
  problems: WorkflowSpecError[];
  runs: WorkflowRunRecord[];
}

/** `NodeTypeDefinition.docs` accepts a bare markdown string or the full shape; this reads both. */
function docsBodyOf(def: { docs?: string | { body: string } }): string | undefined {
  if (!def.docs) return undefined;
  const body = typeof def.docs === 'string' ? def.docs : def.docs.body;
  return body?.trim() ? body : undefined;
}

export class WorkflowAdminApi {
  constructor(private readonly engine: WorkflowEngine) {}

  /** Everything static the editor needs, in one response: palette, event catalogue, flow list. */
  async describe(): Promise<WorkflowDescribeResponse> {
    return {
      nodeTypes: this.engine.registry.list().map((def) => ({
        type: def.type,
        name: def.name,
        description: def.description,
        category: def.category,
        kind: def.kind,
        ports: def.ports,
        configSchema: def.configSchema,
        ui: def.ui,
        permission: def.permission,
        docs: docsBodyOf(def),
        docsId: def.docs ? `workflow${'.'}${def.type}` : undefined,
      })),
      events: this.engine.eventBus.catalog(),
      specs: await this.listSpecs(),
      providers: this.listProviders(),
    };
  }

  /** Every contributed spec provider, whether or not it holds a flow yet. */
  listProviders(): WorkflowProviderSummary[] {
    return this.engine.listSpecProviders().map((provider) => ({
      providerId: provider.id,
      providerName: provider.name,
      canCreate: typeof provider.createSpec === 'function',
    }));
  }

  async listSpecs(): Promise<WorkflowSpecSummary[]> {
    const refs = await this.engine.listSpecs();
    return refs.map((ref) => {
      const provider = this.engine.getSpecProvider(ref.providerId);
      return {
        providerId: ref.providerId,
        providerName: provider?.name,
        id: ref.id,
        name: ref.name,
        active: ref.active,
        entity: ref.entity,
        canEdit: typeof provider?.saveSpec === 'function',
        canDelete: typeof provider?.deleteSpec === 'function',
      };
    });
  }

  /** One flow with its lint result and recent runs — the editor's initial payload. */
  async getSpec(providerId: string, specId: string, runLimit = 20): Promise<WorkflowSpecResponse | null> {
    const spec = await this.engine.getSpec(providerId, specId);
    if (!spec) return null;
    const summary = (await this.listSpecs()).find((s) => s.providerId === providerId && s.id === specId);
    return {
      spec,
      summary: summary ?? { providerId, id: specId, canEdit: false, canDelete: false },
      problems: this.engine.validate(spec),
      runs: await this.engine.listRuns(specId, runLimit),
    };
  }

  /**
   * Find a flow by the host record it belongs to — this is what makes "open the workflow of this
   * project/task" a link from any model page without the engine knowing that model.
   */
  async findByEntity(model: string, entityId: string): Promise<WorkflowSpecSummary[]> {
    return (await this.listSpecs()).filter(
      (summary) => summary.entity?.model === model && String(summary.entity?.id) === String(entityId),
    );
  }

  /** Lint a graph the user is editing, without saving it. */
  validate(spec: WorkflowSpec): WorkflowSpecError[] {
    return this.engine.validate(spec);
  }

  async saveSpec(providerId: string, spec: WorkflowSpec): Promise<WorkflowSpec> {
    return this.engine.saveSpec(providerId, spec);
  }

  async createSpec(
    providerId: string,
    input: { name: string; entity?: WorkflowSpecEntity },
  ): Promise<WorkflowSpec> {
    return this.engine.createSpec(providerId, input);
  }

  async deleteSpec(providerId: string, specId: string): Promise<void> {
    return this.engine.deleteSpec(providerId, specId);
  }

  /**
   * Fire one trigger by hand, the way Node-RED's inject button does: `trigger` names the node to
   * start from, so a flow with several triggers has no ambiguity about which one ran. Omitting it
   * falls back to the graph's single entry node.
   */
  async startRun(
    providerId: string,
    specId: string,
    msg?: WorkflowMsg,
    trigger?: string,
  ): Promise<WorkflowRunRecord> {
    return this.engine.start(providerId, specId, { trigger: trigger || 'manual', msg });
  }

  async cancelRun(runId: string): Promise<void> {
    return this.engine.cancel(runId);
  }

  async getRun(runId: string): Promise<WorkflowRunRecord | null> {
    return this.engine.getRun(runId);
  }
}
