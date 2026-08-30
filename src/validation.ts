import type { NodeRegistry } from './NodeRegistry';
import type { WorkflowSpec, WorkflowSpecError } from './types';

/**
 * Structural + graph rules for a spec. Errors carry node names because the callers that write
 * specs (MCP tools, generic CRUD, an editor) surface nothing but the message.
 *
 * Per-node `config` validation against the type's `configSchema` is intentionally a separate
 * concern: it needs a JSON-schema validator, which the skeleton does not pull in yet. The seam
 * is the optional `validateConfig` argument.
 */
export function validateWorkflowSpec(
  spec: WorkflowSpec,
  registry: NodeRegistry,
  validateConfig?: (schema: Record<string, unknown>, config: Record<string, unknown>) => string[],
): WorkflowSpecError[] {
  const errors: WorkflowSpecError[] = [];
  if (!spec || !Array.isArray(spec.nodes) || !Array.isArray(spec.edges)) {
    return [{ message: 'Spec must contain nodes[] and edges[]' }];
  }

  const byId = new Map<string, WorkflowSpec['nodes'][number]>();
  for (const node of spec.nodes) {
    if (!node.id) {
      errors.push({ message: 'A node without an id' });
      continue;
    }
    if (byId.has(node.id)) errors.push({ nodeId: node.id, message: `Duplicate node id "${node.id}"` });
    byId.set(node.id, node);

    const def = registry.get(node.type);
    if (!def) {
      errors.push({ nodeId: node.id, message: `Unknown node type "${node.type}" (node "${node.id}")` });
      continue;
    }
    if (def.configSchema && validateConfig) {
      for (const problem of validateConfig(def.configSchema, node.config ?? {})) {
        errors.push({ nodeId: node.id, message: `Node "${node.id}": ${problem}` });
      }
    }
  }

  const incoming = new Map<string, number>();
  for (const edge of spec.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from) errors.push({ message: `Edge from unknown node "${edge.from}"` });
    if (!to) errors.push({ message: `Edge to unknown node "${edge.to}"` });
    if (!from || !to) continue;

    const fromDef = registry.get(from.type);
    if (fromDef && edge.fromPort && !fromDef.ports.outputs.includes(edge.fromPort)) {
      errors.push({
        nodeId: from.id,
        message: `Node "${from.id}" has no output port "${edge.fromPort}" (has: ${fromDef.ports.outputs.join(', ')})`,
      });
    }
    const toDef = registry.get(to.type);
    if (toDef && toDef.ports.inputs === 0) {
      errors.push({ nodeId: to.id, message: `Trigger node "${to.id}" cannot have incoming edges` });
    }
    incoming.set(to.id, (incoming.get(to.id) ?? 0) + 1);
  }

  // Fan-in is allowed: two branches (e.g. two trigger inputs, or two failure paths) may converge
  // on one node. A run only ever walks one path, so the shared node still executes once per run —
  // `incoming` above is kept only for the trigger-node check.

  // Fan-out is *not* allowed: `WorkflowEngine.advance()` keeps its queue of not-yet-executed
  // successors in a local variable, and that queue is dropped the moment a branch parks in an
  // `external`/`defer` node — so a second edge out of the same port would silently never run once
  // its sibling suspends. Group edges by (source node, effective output port): two edges from
  // *different* ports (e.g. `succeeded` vs `failed`) fire on different outcomes and are not
  // fan-out; two edges from the *same* port are.
  const outgoing = new Map<string, { nodeId: string; port: string; count: number }>();
  for (const edge of spec.edges) {
    const from = byId.get(edge.from);
    if (!from) continue;
    const fromDef = registry.get(from.type);
    const defaultPort = fromDef?.ports.outputs[0];
    const port = edge.fromPort ?? defaultPort ?? '';
    const key = `${edge.from}\u0000${port}`;
    const entry = outgoing.get(key);
    if (entry) entry.count += 1;
    else outgoing.set(key, { nodeId: edge.from, port, count: 1 });
  }
  for (const { nodeId, port, count } of outgoing.values()) {
    if (count > 1) {
      errors.push({
        nodeId,
        message: `Node "${nodeId}" has ${count} outgoing edges from port "${port}"; fan-out is not supported`,
      });
    }
  }

  // Acyclicity (Kahn). Only run when the endpoints all resolved.
  if (!errors.some((e) => e.message.startsWith('Edge'))) {
    const degree = new Map<string, number>([...byId.keys()].map((id) => [id, 0]));
    for (const edge of spec.edges) degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
    const queue = [...degree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
    let visited = 0;
    while (queue.length) {
      const id = queue.shift()!;
      visited += 1;
      for (const edge of spec.edges.filter((e) => e.from === id)) {
        const next = (degree.get(edge.to) ?? 0) - 1;
        degree.set(edge.to, next);
        if (next === 0) queue.push(edge.to);
      }
    }
    if (visited !== byId.size) {
      const stuck = [...degree.entries()].filter(([, d]) => d > 0).map(([id]) => id);
      errors.push({ message: `The graph contains a cycle through: ${stuck.join(', ')}` });
    }
  }

  return errors;
}
