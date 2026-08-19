import React, { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { INPUT_HANDLE, type WorkflowNodeData } from "../lib/flowMapping";
import { KIND_COLORS } from "../lib/workflowApi";

/**
 * The one node component. Unlike a Node-RED-style editor that ships a React component per node
 * type, ours cannot: the palette is contributed by layers at runtime and the browser has never
 * heard of their types. So the descriptor decides everything — ports, colours, labels — and a new
 * node type appears on the canvas with no code here.
 */

const RUNTIME_COLORS: Record<string, string> = {
  running: "#b45309",
  succeeded: "#047857",
  failed: "#b91c1c",
  deferred: "#c2410c",
};

const RUNTIME_LABELS: Record<string, string> = {
  running: "выполняется",
  succeeded: "выполнено",
  failed: "ошибка",
  deferred: "отложено",
};

function WorkflowNodeComponent({ data, selected }: NodeProps) {
  const { label, descriptor, runtime, problems, nodeId, onFire } = data as WorkflowNodeData;
  const kind = descriptor?.kind ?? "server";
  const colors = KIND_COLORS[kind] ?? KIND_COLORS.server;
  const outputs = descriptor?.ports.outputs ?? ["out"];
  const border = runtime ? RUNTIME_COLORS[runtime.status] ?? "#94a3b8" : selected ? "#6d28d9" : "#cbd5e1";

  return (
    <div
      className={`wf-node${selected ? " wf-selected" : ""}${problems.length ? " wf-problem" : ""}`}
      style={{
        ["--wf-node-border" as string]: border,
        ["--wf-kind-bg" as string]: colors.bg,
        ["--wf-kind-fg" as string]: colors.fg,
      }}
      title={problems.join("\n") || runtime?.reason || descriptor?.description || nodeId}
    >
      {descriptor?.ports.inputs !== 0 && (
        <Handle type="target" position={Position.Left} id={INPUT_HANDLE} className="wf-handle wf-handle-in" />
      )}

      {/* A trigger has no input, so its left edge carries the button that fires it by hand —
          the same place, and the same idea, as Node-RED's inject tab. Firing runs the *deployed*
          flow, which is why there is no "run this flow" button anywhere else. */}
      {onFire && (
        <button
          className="wf-fire"
          title={`Запустить триггер «${label}»`}
          onClick={(event) => {
            event.stopPropagation();
            onFire(nodeId);
          }}
        >
          ▶
        </button>
      )}

      <div className="wf-node-header">
        <span>{colors.label}</span>
      </div>

      <div className="wf-node-title">
        <div className="wf-node-name">{label}</div>
        <div className="wf-node-type">
          {descriptor ? descriptor.name : `неизвестный тип: ${nodeId}`}
        </div>
      </div>

      {runtime && (
        <div className="wf-node-status">
          <span className="wf-status-dot" style={{ backgroundColor: RUNTIME_COLORS[runtime.status] ?? "#94a3b8" }} />
          <span>{RUNTIME_LABELS[runtime.status] ?? runtime.status}</span>
          {runtime.reason && <span style={{ color: "#c2410c" }}>· {runtime.reason}</span>}
        </div>
      )}

      {outputs.map((port, index) => {
        const top = `${((index + 1) / (outputs.length + 1)) * 100}%`;
        return (
          <React.Fragment key={port}>
            <Handle type="source" position={Position.Right} id={port} className="wf-handle" style={{ top }} />
            {outputs.length > 1 && (
              <span className="wf-port-label" style={{ top }}>{port}</span>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export const WorkflowNode = memo(WorkflowNodeComponent);
export default WorkflowNode;
