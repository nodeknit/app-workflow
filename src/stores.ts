import type {
  ExternalRef,
  WorkflowDataStore,
  WorkflowRunRecord,
  WorkflowRunStore,
} from './types';

/**
 * In-memory default stores. The engine owns no database tables by design: a host that needs
 * durability across restarts contributes implementations through the `workflowRunStore` /
 * `workflowDataStore` collections (backed by whatever persistence that project already has).
 */
export class InMemoryRunStore implements WorkflowRunStore {
  private readonly runs = new Map<string, WorkflowRunRecord>();

  async create(run: WorkflowRunRecord): Promise<void> {
    this.runs.set(run.id, run);
  }

  async update(run: WorkflowRunRecord): Promise<void> {
    this.runs.set(run.id, run);
  }

  async get(runId: string): Promise<WorkflowRunRecord | null> {
    return this.runs.get(runId) ?? null;
  }

  async listActive(): Promise<WorkflowRunRecord[]> {
    return [...this.runs.values()].filter(
      (run) => run.status === 'running' || run.status === 'waiting_external' || run.status === 'deferred',
    );
  }

  async findByExternalRef(ref: ExternalRef): Promise<WorkflowRunRecord | null> {
    return [...this.runs.values()].find((run) => run.externalRef === ref) ?? null;
  }
}

export class InMemoryDataStore implements WorkflowDataStore {
  private readonly data = new Map<string, unknown>();

  async get(scope: string, key: string): Promise<unknown> {
    return this.data.get(`${scope}\u0000${key}`);
  }

  async set(scope: string, key: string, value: unknown): Promise<void> {
    this.data.set(`${scope}\u0000${key}`, value);
  }
}
