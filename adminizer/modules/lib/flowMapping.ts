import type { Edge, Node } from "@xyflow/react";
import {
  autoLayout,
  type NodeTypeDescriptor,
  type WorkflowEdgeSpec,
  type WorkflowSpec,
} from "./workflowApi";

/**
 * `WorkflowSpec` ⇄ React Flow. The spec stays the source of truth — it is what the server
 * validates, what an agent writes over MCP and what the provider stores; React Flow's arrays are
 * a rendering of it, rebuilt on every change rather than kept as a second copy that could drift.
 *
 * Ports map straight onto handle ids: our outputs are named (`yes` / `no`), and React Flow already
 * addresses handles by id, so an edge's `sourceHandle` *is* `fromPort` with no translation table.
 */

export interface WorkflowNodeData extends Record<string, unknown> {
  nodeId: string;
  label: string;
  descriptor?: NodeTypeDescriptor;
  runtime?: { status: string; reason?: string };
  problems: string[];
  /** Present on trigger nodes only: fire this trigger by hand (Node-RED's inject button). */
  onFire?: (nodeId: string) => void;
}

export const INPUT_HANDLE = "in";

/** Edge id has to be derivable from the spec so selection survives a rebuild. */
export const edgeId = (edge: WorkflowEdgeSpec): string =>
  `${edge.from}:${edge.fromPort ?? ""}->${edge.to}`;

export function toReactFlow(
  spec: WorkflowSpec,
  nodeTypes: Record<string, NodeTypeDescriptor>,
  extras: {
    runtime?: Record<string, { status: string; reason?: string }>;
    problemsByNode?: Record<string, string[]>;
    onFire?: (nodeId: string) => void;
  } = {},
): { nodes: Node<WorkflowNodeData>[]; edges: Edge[] } {
  // A spec may carry no coordinates at all (an agent writing one over MCP invents none), so the
  // computed layout fills in whatever the spec does not state.
  const layout = autoLayout(spec);

  const nodes: Node<WorkflowNodeData>[] = spec.nodes.map((node) => ({
    id: node.id,
    // One component renders every node type: what it looks like comes from the server's
    // descriptor, not from a component per type, so a new node type needs no code here.
    type: "workflowNode",
    position: node.ui ?? layout[node.id] ?? { x: 40, y: 40 },
    data: {
      nodeId: node.id,
      label: node.name || node.id,
      descriptor: nodeTypes[node.type],
      runtime: extras.runtime?.[node.id],
      problems: extras.problemsByNode?.[node.id] ?? [],
      onFire: nodeTypes[node.type]?.kind === "trigger" ? extras.onFire : undefined,
    },
  }));

  const edges: Edge[] = spec.edges.map((edge) => {
    const outputs = nodeTypes[spec.nodes.find((n) => n.id === edge.from)?.type ?? ""]?.ports.outputs;
    const port = edge.fromPort ?? outputs?.[0] ?? "out";
    const active = extras.runtime?.[edge.from]?.status === "succeeded" && Boolean(extras.runtime?.[edge.to]);
    return {
      id: edgeId(edge),
      source: edge.from,
      sourceHandle: port,
      target: edge.to,
      targetHandle: INPUT_HANDLE,
      type: "smoothstep",
      animated: active,
      label: outputs && outputs.length > 1 ? port : undefined,
      style: { stroke: active ? "#047857" : "#94a3b8", strokeWidth: active ? 2.5 : 1.75 },
    };
  });

  return { nodes, edges };
}

/** Why a connection would be refused, or null when it is fine. Mirrors the server's graph rules. */
export function connectionRefusal(
  spec: WorkflowSpec,
  nodeTypes: Record<string, NodeTypeDescriptor>,
  connection: { source?: string | null; target?: string | null; sourceHandle?: string | null },
): string | null {
  const { source, target } = connection;
  if (!source || !target) return "Соединение без начала или конца";
  if (source === target) return "Нельзя соединить ноду саму с собой";

  const targetNode = spec.nodes.find((n) => n.id === target);
  if (nodeTypes[targetNode?.type ?? ""]?.ports.inputs === 0) return "У триггера нет входа";
  if (spec.edges.some((edge) => edge.to === target)) return "В ноду уже входит связь (fan-in пока не поддержан)";
  if (createsCycle(spec, source, target)) return "Связь замкнула бы граф в цикл";
  return null;
}

/** Would `source → target` close a loop? The engine rejects cyclic specs, so the canvas does too. */
function createsCycle(spec: WorkflowSpec, source: string, target: string): boolean {
  const seen = new Set<string>();
  const queue = [target];
  while (queue.length) {
    const current = queue.shift()!;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of spec.edges.filter((e) => e.from === current)) queue.push(edge.to);
  }
  return false;
}

/** A node id a person can read in an error message, unique within the spec. */
export function nextNodeId(spec: WorkflowSpec, type: string): string {
  const base = type.split(".").pop() || "node";
  let index = 1;
  while (spec.nodes.some((node) => node.id === `${base}${index}`)) index += 1;
  return `${base}${index}`;
}
