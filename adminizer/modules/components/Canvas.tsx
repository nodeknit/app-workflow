import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeTypes,
} from "@xyflow/react";
import WorkflowNode from "./WorkflowNode";
import { KIND_COLORS, type NodeTypeDescriptor, type WorkflowSpec } from "../lib/workflowApi";
import { connectionRefusal, edgeId, toReactFlow, type WorkflowNodeData } from "../lib/flowMapping";

/**
 * The canvas: React Flow for the pane (pan, zoom, selection, minimap), the spec for the truth.
 *
 * Every gesture is translated back into a `WorkflowSpec` edit and handed up; the arrays React Flow
 * renders are derived from that spec on the next render. Keeping one source of truth is what lets
 * the same graph be written by the editor, by an MCP call and by a provider's own storage without
 * three notions of "current".
 */

interface Props {
  spec: WorkflowSpec;
  nodeTypes: Record<string, NodeTypeDescriptor>;
  selectedNodeId: string | null;
  runtime?: Record<string, { status: string; reason?: string }>;
  problemsByNode?: Record<string, string[]>;
  readOnly?: boolean;
  onSelect(nodeId: string | null): void;
  onChange(spec: WorkflowSpec): void;
  /** Reported when a gesture is refused, so the screen can say why instead of doing nothing. */
  onRefuse(reason: string): void;
  /** Fire a trigger by hand — the button rendered on trigger nodes. */
  onFireTrigger(nodeId: string): void;
}

const flowNodeTypes: NodeTypes = { workflowNode: WorkflowNode };

const CanvasInner: React.FC<Props> = ({
  spec, nodeTypes, selectedNodeId, runtime, problemsByNode, readOnly, onSelect, onChange, onRefuse, onFireTrigger,
}) => {
  const { screenToFlowPosition } = useReactFlow();

  const { nodes, edges } = useMemo(
    () => toReactFlow(spec, nodeTypes, { runtime, problemsByNode, onFire: onFireTrigger }),
    [spec, nodeTypes, runtime, problemsByNode, onFireTrigger],
  );

  /**
   * React Flow keeps the nodes it renders in local state, and the spec is written back only when
   * a drag ends. Feeding every change straight into the spec would loop — React Flow reports the
   * measured size of a node, which would edit the spec, which would rebuild the nodes, which would
   * be measured again — and it would fill the undo history with one entry per animation frame.
   */
  const [rfNodes, setRfNodes] = useState<Node<WorkflowNodeData>[]>(nodes);

  /**
   * Resync when the graph changes for a reason React Flow does not know about: a node added or
   * removed, renamed, relinted, or coloured by a run. Positions are deliberately not part of the
   * signature — they are the one thing the canvas itself owns between drags.
   */
  const structure = useMemo(
    () => JSON.stringify(nodes.map((node) => [node.id, node.data.label, node.data.descriptor?.type, node.data.runtime?.status, node.data.problems.length])),
    [nodes],
  );
  useEffect(() => {
    setRfNodes((current) => nodes.map((node) => {
      const existing = current.find((item) => item.id === node.id);
      // Keep the live position while dragging; the spec's is authoritative only after a drop.
      return existing ? { ...node, position: existing.position, measured: existing.measured } : node;
    }));
  }, [structure]); // eslint-disable-line react-hooks/exhaustive-deps

  const rendered = useMemo(
    () => rfNodes.map((node) => ({ ...node, selected: node.id === selectedNodeId })),
    [rfNodes, selectedNodeId],
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node<WorkflowNodeData>>[]) => {
      setRfNodes((current) => applyNodeChanges(changes, current));
    },
    [],
  );

  /** One spec edit — and one undo step — per completed drag, not per frame. */
  const handleNodeDragStop = useCallback(
    (_: React.MouseEvent, dragged: Node) => {
      if (readOnly) return;
      onChange({
        ...spec,
        nodes: spec.nodes.map((node) => (node.id === dragged.id
          ? { ...node, ui: { x: Math.round(dragged.position.x), y: Math.round(dragged.position.y) } }
          : node)),
      });
    },
    [readOnly, spec, onChange],
  );

  const validateConnection = useCallback(
    (connection: Connection | Edge) => !connectionRefusal(spec, nodeTypes, connection as Connection),
    [spec, nodeTypes],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      const refusal = connectionRefusal(spec, nodeTypes, connection);
      if (refusal) return onRefuse(refusal);
      const outputs = nodeTypes[spec.nodes.find((n) => n.id === connection.source)?.type ?? ""]?.ports.outputs;
      const fromPort = connection.sourceHandle ?? outputs?.[0];
      onChange({
        ...spec,
        // One edge per output port: reconnecting a port replaces where it went, which is what
        // dragging from an already-wired port visibly means.
        edges: spec.edges
          .filter((edge) => !(edge.from === connection.source && (edge.fromPort ?? outputs?.[0]) === fromPort))
          .concat({ from: connection.source!, fromPort, to: connection.target! }),
      });
    },
    [spec, nodeTypes, onChange, onRefuse],
  );

  const handleEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      if (readOnly) return;
      const gone = new Set(deleted.map((edge) => edge.id));
      onChange({ ...spec, edges: spec.edges.filter((edge) => !gone.has(edgeId(edge))) });
    },
    [readOnly, spec, onChange],
  );

  const handleNodesDelete = useCallback(
    (deleted: Node[]) => {
      if (readOnly) return;
      const gone = new Set(deleted.map((node) => node.id));
      onChange({
        ...spec,
        nodes: spec.nodes.filter((node) => !gone.has(node.id)),
        edges: spec.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to)),
      });
      onSelect(null);
    },
    [readOnly, spec, onChange, onSelect],
  );

  /** Drag a type from the palette onto the pane — dropped where the pointer is, at any zoom. */
  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      if (readOnly) return;
      const type = event.dataTransfer.getData("application/app-workflow-node");
      if (!type || !nodeTypes[type]) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const base = type.split(".").pop() || "node";
      let index = 1;
      while (spec.nodes.some((node) => node.id === `${base}${index}`)) index += 1;
      const id = `${base}${index}`;
      onChange({
        ...spec,
        nodes: [...spec.nodes, {
          id, type, name: nodeTypes[type].name, config: {},
          ui: { x: Math.round(position.x), y: Math.round(position.y) },
        }],
      });
      onSelect(id);
    },
    [readOnly, nodeTypes, screenToFlowPosition, spec, onChange, onSelect],
  );

  return (
    <div className="wf-canvas h-full">
      <ReactFlow
        nodes={rendered}
        edges={edges}
        nodeTypes={flowNodeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodesDelete={handleNodesDelete}
        onEdgesDelete={handleEdgesDelete}
        onConnect={handleConnect}
        isValidConnection={validateConnection}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
        onDrop={handleDrop}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }}
        nodesDraggable={!readOnly}
        nodesConnectable={!readOnly}
        elementsSelectable
        deleteKeyCode={readOnly ? null : ["Delete", "Backspace"]}
        snapToGrid
        snapGrid={[15, 15]}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        defaultEdgeOptions={{ type: "smoothstep" }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#cbd5e1" />
        <Controls position="bottom-right" showInteractive={false} />
        {/* Small and out of the way: the minimap is for orientation in a large graph, and at the
            default size it covers the nodes of a small one. */}
        <MiniMap
          position="top-right"
          pannable
          zoomable
          nodeColor={(node) => {
            const data = node.data as WorkflowNodeData;
            return (KIND_COLORS[data?.descriptor?.kind ?? "server"] ?? KIND_COLORS.server).bg;
          }}
          style={{ width: 130, height: 90, backgroundColor: "#f8fafc", border: "1px solid #e2e8f0" }}
        />
      </ReactFlow>
    </div>
  );
};

/** React Flow needs its provider for `screenToFlowPosition`; the screen should not have to know. */
export const Canvas: React.FC<Props> = (props) => (
  <ReactFlowProvider>
    <CanvasInner {...props} />
  </ReactFlowProvider>
);

export default Canvas;
