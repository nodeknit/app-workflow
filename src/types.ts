/**
 * Public contracts of the workflow engine.
 *
 * Everything a host application touches is declared here. The engine is domain-agnostic:
 * it never references any concrete project, stores no foreign keys, and refers to external
 * objects only through opaque string refs. Anything not exported from the package index is
 * internal and may change without notice.
 */

/** The message object travelling along the edges, Node-RED style. `payload` is the main body. */
export interface WorkflowMsg {
  payload?: unknown;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Spec: the graph as data
// ---------------------------------------------------------------------------

export interface WorkflowNodeSpec {
  /** Unique within the spec. */
  id: string;
  /** A type registered in the NodeRegistry, e.g. `trigger.cron`, `http.request`. */
  type: string;
  name?: string;
  /** Validated against the node type's `configSchema`. */
  config?: Record<string, unknown>;
  /** Canvas hint only; a spec without it is fully functional. */
  ui?: { x: number; y: number };
}

export interface WorkflowEdgeSpec {
  from: string;
  /** Output port name for multi-output nodes; omitted means the default output. */
  fromPort?: string;
  to: string;
}

/** The graph itself. Where it is stored is the host's business (see WorkflowSpecProvider). */
export interface WorkflowSpec {
  id: string;
  name?: string;
  /** Monotonic; a running instance keeps the version it started with. */
  version?: number;
  active?: boolean;
  nodes: WorkflowNodeSpec[];
  edges: WorkflowEdgeSpec[];
  /**
   * Which host record this flow belongs to, when it belongs to one. Travels with the graph so a
   * flow created from a record's own page stays bound to it across saves; what "bound" means, and
   * whether it is stored at all, is the provider's business — the engine never reads it as a scope.
   */
  entity?: WorkflowSpecEntity;
}

/**
 * Where a flow "belongs" in the host's own data, when it belongs anywhere. Purely descriptive:
 * it lets a host model's page link to the editor and the editor label a flow by its owner, with
 * no foreign key and no knowledge of the model on the engine side.
 */
export interface WorkflowSpecEntity {
  /** Host-defined kind, e.g. a model name. */
  model?: string;
  /** Primary key of that record, as a string. */
  id?: string;
  label?: string;
  /** Where that record is administered, if the host has such a page. */
  url?: string;
}

/** Listing entry: enough to show a catalogue and to bind triggers without loading everything. */
export interface WorkflowSpecRef {
  id: string;
  name?: string;
  active?: boolean;
  providerId: string;
  entity?: WorkflowSpecEntity;
}

/**
 * The engine owns no spec tables: the host application registers providers (via the
 * `workflowSpecProviders` collection) and the engine always reads through them.
 *
 * Reads are mandatory, writes are not: a provider that implements `saveSpec` is editable in the
 * UI, one that does not is shown read-only. That is how a flow shipped as a file and a flow
 * stored in the host's database can sit in the same list.
 */
export interface WorkflowSpecProvider {
  id: string;
  /** Human name of the source, for the UI. */
  name?: string;
  listSpecs(): Promise<Array<Omit<WorkflowSpecRef, 'providerId'>>>;
  getSpec(specId: string): Promise<WorkflowSpec | null>;
  /** Persist an edited graph. The engine validates before calling and rebinds triggers after. */
  saveSpec?(spec: WorkflowSpec): Promise<WorkflowSpec>;
  createSpec?(input: { name: string; entity?: WorkflowSpecEntity }): Promise<WorkflowSpec>;
  deleteSpec?(specId: string): Promise<void>;
  /**
   * Optional: call the callback whenever a spec is created/updated/removed so the engine can
   * rebind triggers. Without it changes take effect on the next explicit `rebindTriggers()`.
   */
  onChange?(listener: () => void): void;
}

// ---------------------------------------------------------------------------
// Node types
// ---------------------------------------------------------------------------

export type NodeKind = 'trigger' | 'server' | 'external';

export interface NodePorts {
  /**
   * Triggers have 0 inputs, everything else 1 input *port* — that says nothing about how many
   * edges may target it. Fan-in (two branches converging on one node) is allowed by
   * `validateWorkflowSpec`; fan-out (two edges from the same output port) is not, see the comment
   * there.
   */
  inputs: 0 | 1;
  /** Output port names in order; single-output nodes declare `['out']`. */
  outputs: string[];
}

export interface WorkflowLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

/** Everything a node sees while executing. */
export interface NodeContext {
  msg: WorkflowMsg;
  config: Record<string, unknown>;
  specId: string;
  runId: string;
  nodeId: string;
  logger: WorkflowLogger;
  /** Durable key-value shared between runs/workflows (scope decided by the caller). */
  store: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
  };
  /** Emit a fact onto the event bus (may trigger other workflows). */
  emit(eventKey: string, payload: unknown): void;
  /** Host services seam — permissions, secrets, notifications. */
  host: WorkflowHost;
}

/** Ask the engine to park the run and come back later; not an error. */
export interface NodeDefer {
  until: Date;
  reason: string;
}

export type NodeResult =
  | { msg: WorkflowMsg; /** Output port name; omitted means the default (first) output. */ output?: string }
  | { defer: NodeDefer };

/** Trusted layer code, executed in-process. The engine applies the timeout. */
export interface NodeExecutor {
  execute(ctx: NodeContext): Promise<NodeResult>;
}

/** Opaque correlation handle for work done outside the engine (e.g. a job on a worker). */
export type ExternalRef = string;

/**
 * A node whose work is performed by an external system. The engine dispatches and then waits —
 * possibly across restarts — for `WorkflowEngine.completeExternal(ref, ...)`. The engine never
 * knows who executes.
 */
export interface ExternalNodeExecutor {
  dispatch(ctx: NodeContext): Promise<ExternalRef>;
}

/** Handed to a trigger node when the engine binds it to a saved, active spec. */
export interface TriggerBindingContext {
  /** Deterministic: `flow:<specId>:<nodeId>` — safe to use as an emitter listener key. */
  listenerKey: string;
  specId: string;
  nodeId: string;
  config: Record<string, unknown>;
  eventBus: WorkflowEventBus;
  host: WorkflowHost;
  /** Start a run of the owning spec from this trigger node. */
  fire(msg: WorkflowMsg): Promise<void>;
}

export interface TriggerNodeBinder {
  bind(ctx: TriggerBindingContext): Promise<void> | void;
  unbind(ctx: TriggerBindingContext): Promise<void> | void;
}

/**
 * Registration of one node type — contributed through the `workflowNodes` collection.
 * Exactly one of `executor` / `external` / `trigger` must be present, matching `kind`.
 */
/**
 * How to configure one node type, written by whoever registers it. The module that contributes a
 * node contributes its documentation with it — the engine knows nothing about what any node does,
 * so nobody else *can* write this, and a node whose docs live in another repository drifts from
 * its own `configSchema` within a release or two.
 *
 * The engine only carries it: `AppWorkflow` collects the bodies of every registered type into one
 * documentation provider and contributes it upward to the panel's documentation subsystem (viewer,
 * search, assistant skills), and `WorkflowAdminApi.describe()` hands the same text to the canvas
 * and to whatever asks over MCP.
 */
export interface NodeDocumentation {
  /** Markdown body. Headings start at `##` — the article's `#` is generated from `title`. */
  body: string;
  /** Article title; defaults to the node type's `name`. */
  title?: string;
  /** Extra search keywords on top of the type, name and category. */
  keywords?: string[];
  /** Locale `body` is written in. @default 'en' */
  locale?: string;
}

export interface NodeTypeDefinition {
  type: string;
  name: string;
  description?: string;
  /**
   * Configuration guide for this node type — a markdown string, or a `NodeDocumentation` when the
   * title, keywords or locale matter. `description` stays the one-line palette caption; this is
   * the article behind it.
   */
  docs?: string | NodeDocumentation;
  /** Palette grouping in the editor. */
  category?: string;
  kind: NodeKind;
  /** JSON schema of `config`; also drives the editor's generated form. */
  configSchema?: Record<string, unknown>;
  /**
   * Optional custom editor for this node's config, supplied as a separate browser bundle the way
   * the panel loads a screen: `(await import(url)).default` is a component, and the editor hands
   * it the node's config plus an `onChange`. The generated form is used when this is absent, so a
   * layer pays for a bespoke editor only where a schema genuinely cannot express one (a code
   * editor, a repository picker, a two-pane mapper).
   *
   * The engine never loads it — this is an opaque URL travelling to whatever panel is in use.
   */
  ui?: {
    /** URL of an ES module whose default export is a React component. */
    module: string;
    /** Optional stylesheet URL, injected once, same convention as the panel's own loader. */
    css?: string;
  };
  ports: NodePorts;
  /** Permission token checked through WorkflowHost.checkPermission when a user edits/uses it. */
  permission?: string;
  executor?: NodeExecutor;
  external?: ExternalNodeExecutor;
  trigger?: TriggerNodeBinder;
}

// ---------------------------------------------------------------------------
// Event bus
// ---------------------------------------------------------------------------

export interface WorkflowEventDescriptor {
  key: string;
  name?: string;
  description?: string;
}

/**
 * Thin facade over the host's emitter so the engine depends on an interface, not on a concrete
 * event system. The default implementation wraps `AppManager.emitter`.
 */
export interface WorkflowEventBus {
  emit(eventKey: string, payload: unknown): void;
  /** Returns an unsubscribe function. */
  on(eventKey: string, listener: (payload: unknown) => void): () => void;
  /** Catalogue for the trigger palette. */
  catalog(): WorkflowEventDescriptor[];
}

// ---------------------------------------------------------------------------
// Host seam
// ---------------------------------------------------------------------------

/**
 * The single point through which the host application gives the engine anything of its own.
 * A new engine need is solved by extending this interface or a collection — never by importing
 * host code.
 */
export interface WorkflowHost {
  checkPermission(userId: string | number | null, token: string): Promise<boolean>;
  /** Secrets resolve at execution time (e.g. app-manager settings); never stored in specs. */
  resolveSecret(key: string): Promise<string | undefined>;
  /** "A person may care" — the host decides where it goes (activity feed, push, log). */
  notify(event: { type: string; message: string; meta?: Record<string, unknown> }): Promise<void>;
  /** Clock indirection for tests. */
  now(): Date;
  /**
   * Optional: the config a node actually runs with, given the one stored in the graph — e.g.
   * `{{vars.quietMinutes}}` resolved from settings a person can change without editing the graph.
   * Called right before a node executes and when a trigger is bound. Absent = the stored config,
   * unchanged. A host that fails here must return the stored config rather than throw.
   */
  resolveConfig?(spec: { id: string; providerId?: string }, nodeId: string, config: Record<string, unknown>): Promise<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------
// Run state
// ---------------------------------------------------------------------------

export type WorkflowRunStatus =
  | 'running'
  | 'waiting_external'
  | 'deferred'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface WorkflowNodeRunRecord {
  nodeId: string;
  type: string;
  status: 'running' | 'succeeded' | 'failed' | 'deferred';
  startedAt: Date;
  finishedAt?: Date;
  /** The msg as it left this node — the run's trace. */
  output?: WorkflowMsg;
  error?: string;
}

export interface WorkflowRunRecord {
  id: string;
  specId: string;
  providerId: string;
  specVersion?: number;
  status: WorkflowRunStatus;
  /** Node id of the trigger (or 'manual'). */
  trigger: string;
  msg: WorkflowMsg;
  /** Node currently executing or waiting. */
  currentNodeId?: string;
  /** Set while status is `waiting_external`. */
  externalRef?: ExternalRef;
  /** Set while status is `deferred`. */
  waitingUntil?: Date;
  waitingReason?: string;
  error?: string;
  startedAt: Date;
  finishedAt?: Date;
  nodeRuns: WorkflowNodeRunRecord[];
}

/**
 * Persistence seam for run state. The engine ships only an in-memory implementation; a host that
 * needs durability across restarts contributes its own through the `workflowRunStore` collection.
 */
export interface WorkflowRunStore {
  create(run: WorkflowRunRecord): Promise<void>;
  update(run: WorkflowRunRecord): Promise<void>;
  get(runId: string): Promise<WorkflowRunRecord | null>;
  listActive(): Promise<WorkflowRunRecord[]>;
  findByExternalRef(ref: ExternalRef): Promise<WorkflowRunRecord | null>;
  /** History for one flow, newest first. Without it the UI shows active runs only. */
  listBySpec?(specId: string, limit: number): Promise<WorkflowRunRecord[]>;
}

/** Durable key-value (Node-RED context analogue). Same contribution rule as WorkflowRunStore. */
export interface WorkflowDataStore {
  get(scope: string, key: string): Promise<unknown>;
  set(scope: string, key: string, value: unknown): Promise<void>;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface WorkflowSpecError {
  /** Node or edge the problem is about, when attributable. */
  nodeId?: string;
  message: string;
}
