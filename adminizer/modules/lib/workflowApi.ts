/**
 * Wire types and endpoints shared by the two screens.
 *
 * The types mirror `WorkflowAdminApi` rather than importing it: the panel bundle is standalone
 * (Vite builds it against nothing but React), the same rule the agentiz modules follow.
 */

const PREFIX = (window as any).routePrefix ?? "/dashboard";

export const LIST_URL = `${PREFIX}/workflows`;
export const EDITOR_URL = `${PREFIX}/workflow`;

export const editorUrl = (providerId: string, specId: string): string =>
  `${EDITOR_URL}?providerId=${encodeURIComponent(providerId)}&specId=${encodeURIComponent(specId)}`;

export type NodeKind = "trigger" | "server" | "external";

export interface NodePorts {
  inputs: 0 | 1;
  outputs: string[];
}

export interface NodeTypeDescriptor {
  type: string;
  name: string;
  description?: string;
  category?: string;
  kind: NodeKind;
  ports: NodePorts;
  configSchema?: Record<string, any>;
  /** A config editor the owning layer ships as its own bundle; see components/RemoteNodeForm. */
  ui?: { module: string; css?: string };
  permission?: string;
  /** Configuration guide written by the module that registered this type. */
  docs?: string;
  /** The same text as an article of the documentation viewer. */
  docsId?: string;
}

export interface WorkflowEventDescriptor {
  key: string;
  name?: string;
  description?: string;
}

export interface WorkflowSpecEntity {
  model?: string;
  id?: string;
  label?: string;
  url?: string;
}

export interface WorkflowSpecSummary {
  providerId: string;
  providerName?: string;
  id: string;
  name?: string;
  active?: boolean;
  entity?: WorkflowSpecEntity;
  canEdit: boolean;
  canDelete: boolean;
}

export interface WorkflowNodeSpec {
  id: string;
  type: string;
  name?: string;
  config?: Record<string, any>;
  ui?: { x: number; y: number };
}

export interface WorkflowEdgeSpec {
  from: string;
  fromPort?: string;
  to: string;
}

export interface WorkflowSpec {
  id: string;
  name?: string;
  version?: number;
  active?: boolean;
  nodes: WorkflowNodeSpec[];
  edges: WorkflowEdgeSpec[];
  /** Host record this flow belongs to; the editor only carries it back untouched. */
  entity?: WorkflowSpecEntity;
}

export interface WorkflowSpecError {
  nodeId?: string;
  message: string;
}

export interface WorkflowNodeRunRecord {
  nodeId: string;
  type: string;
  status: "running" | "succeeded" | "failed" | "deferred";
  startedAt: string;
  finishedAt?: string;
  output?: Record<string, any>;
  error?: string;
}

export interface WorkflowRunRecord {
  id: string;
  specId: string;
  status: string;
  trigger: string;
  currentNodeId?: string;
  waitingUntil?: string;
  waitingReason?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  nodeRuns: WorkflowNodeRunRecord[];
}

/** A source of flows. Reported apart from the specs so an empty list still offers "create". */
export interface WorkflowProviderSummary {
  providerId: string;
  providerName?: string;
  canCreate: boolean;
}

export interface WorkflowDescribeResponse {
  nodeTypes: NodeTypeDescriptor[];
  events: WorkflowEventDescriptor[];
  specs: WorkflowSpecSummary[];
  providers: WorkflowProviderSummary[];
}

/**
 * Node kinds carry both a canvas palette (the graph is drawn with inline styles, outside the
 * panel's Tailwind build) and a shadcn Badge variant for everything rendered in normal chrome.
 */
export const KIND_COLORS: Record<NodeKind, { bg: string; fg: string; label: string }> = {
  trigger: { bg: "#ede9fe", fg: "#6d28d9", label: "триггер" },
  server: { bg: "#e0f2fe", fg: "#0369a1", label: "сервер" },
  external: { bg: "#ffedd5", fg: "#c2410c", label: "внешняя" },
};

export const KIND_VARIANT: Record<NodeKind, "default" | "secondary" | "outline"> = {
  trigger: "default",
  server: "secondary",
  external: "outline",
};

export const RUN_STATUS_COLORS: Record<string, { bg: string; fg: string }> = {
  running: { bg: "#fef3c7", fg: "#b45309" },
  waiting_external: { bg: "#ffedd5", fg: "#c2410c" },
  deferred: { bg: "#ffedd5", fg: "#c2410c" },
  succeeded: { bg: "#d1fae5", fg: "#047857" },
  failed: { bg: "#fee2e2", fg: "#b91c1c" },
  cancelled: { bg: "#f1f5f9", fg: "#64748b" },
};

/** Node box geometry, shared by the canvas and the edge router. */
export const NODE_WIDTH = 190;
export const NODE_HEIGHT = 64;

/**
 * Lay out a graph that carries no `ui` coordinates: rank by distance from the entry nodes and put
 * each rank in its own column, so the flow reads left to right — the direction the node's own
 * ports point, and the one every editor of this kind uses. A spec without coordinates is fully
 * valid (an agent writing one over MCP will not invent any), so this is the normal path, not a
 * fallback for broken data.
 */
export function autoLayout(spec: WorkflowSpec): Record<string, { x: number; y: number }> {
  const rank = new Map<string, number>();
  const withIncoming = new Set(spec.edges.map((e) => e.to));
  const queue: string[] = spec.nodes.filter((n) => !withIncoming.has(n.id)).map((n) => n.id);
  for (const id of queue) rank.set(id, 0);

  while (queue.length) {
    const id = queue.shift()!;
    const depth = rank.get(id) ?? 0;
    for (const edge of spec.edges.filter((e) => e.from === id)) {
      const next = depth + 1;
      if ((rank.get(edge.to) ?? -1) < next) {
        rank.set(edge.to, next);
        queue.push(edge.to);
      }
    }
  }

  const byRank = new Map<number, string[]>();
  for (const node of spec.nodes) {
    const depth = rank.get(node.id) ?? 0;
    byRank.set(depth, [...(byRank.get(depth) ?? []), node.id]);
  }

  const positions: Record<string, { x: number; y: number }> = {};
  for (const [depth, ids] of byRank) {
    ids.forEach((id, index) => {
      positions[id] = { x: 40 + depth * (NODE_WIDTH + 90), y: 40 + index * (NODE_HEIGHT + 60) };
    });
  }
  return positions;
}
