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

export interface WorkflowDescribeResponse {
  nodeTypes: NodeTypeDescriptor[];
  /** Catalogue for `trigger.event` configuration — whatever the host's emitter knows about. */
  events: WorkflowEventDescriptor[];
  specs: WorkflowSpecSummary[];
}

export interface WorkflowSpecResponse {
  spec: WorkflowSpec;
  summary: WorkflowSpecSummary;
  problems: WorkflowSpecError[];
  runs: WorkflowRunRecord[];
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
      })),
      events: this.engine.eventBus.catalog(),
      specs: await this.listSpecs(),
    };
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

  async createSpec(providerId: string, input: { name: string }): Promise<WorkflowSpec> {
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
