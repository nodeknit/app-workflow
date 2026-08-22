// @ts-ignore — Vite returns the stylesheet as a string; the module is built by Vite, not tsc.
// `?raw`, not `?inline`: when this package is installed as a dependency (which is how every host
// but a local checkout gets it), Vite's `?inline` transform yields an empty string for a css file
// resolved out of node_modules, and the canvas then ships with our own styles and none of React
// Flow's — a black minimap, a stretched control bar and nodes laid out by the document flow. `?raw`
// reads the file the same way from either location; the only cost is that the css is not minified.
import reactFlowCss from "@xyflow/react/dist/style.css?raw";

/**
 * An Adminizer module is served as a single standalone ES bundle: the panel loads one `.js` and
 * nothing else, so any stylesheet a dependency ships would never arrive. React Flow does not work
 * unstyled (the pane transform lives in its CSS), so we inline it and inject it once on mount,
 * together with the canvas styling of our own.
 *
 * Everything of ours is namespaced under `.wf-*` so it cannot collide with the panel's own CSS.
 */

const STYLE_ID = "app-workflow-canvas-styles";

const ownCss = `
.wf-canvas { height: 100%; width: 100%; }
.wf-canvas .react-flow__attribution { display: none; }

.wf-node {
  width: 190px;
  border: 2px solid var(--wf-node-border, #cbd5e1);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  font-size: 12px;
  overflow: hidden;
}
.wf-node.wf-selected { box-shadow: 0 0 0 2px rgba(109, 40, 217, 0.35); }
.wf-node.wf-problem { border-color: #b91c1c; }
.wf-node-header {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 8px;
  background: var(--wf-kind-bg, #f1f5f9);
  color: var(--wf-kind-fg, #334155);
  font-size: 10px; text-transform: uppercase; letter-spacing: .04em;
}
.wf-node-title { padding: 6px 8px 8px; }
.wf-node-name { font-weight: 600; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-node-type { color: #64748b; font-size: 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-node-status {
  display: flex; align-items: center; gap: 6px;
  padding: 3px 8px; border-top: 1px dashed #e2e8f0; font-size: 10px; color: #334155;
}
.wf-status-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }

/* The inject button on a trigger's left edge: a tab attached to the node, not a floating control. */
.wf-fire {
  position: absolute; left: -18px; top: 50%; transform: translateY(-50%);
  width: 18px; height: 26px; padding: 0;
  border: 2px solid #6d28d9; border-right: none; border-radius: 5px 0 0 5px;
  background: #ede9fe; color: #6d28d9; font-size: 10px; line-height: 1; cursor: pointer;
}
.wf-fire:hover { background: #6d28d9; color: #fff; }

.wf-handle { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #6d28d9; background: #fff; }
.wf-handle-in { border-color: #94a3b8; }
.wf-port-label {
  position: absolute; right: 14px; transform: translateY(-50%);
  font-size: 9px; color: #64748b; pointer-events: none;
}

.wf-palette-item {
  display: block; width: 100%; text-align: left;
  border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 8px; background: #fff;
  cursor: grab; font-size: 12px;
}
.wf-palette-item:hover { border-color: #6d28d9; }
.wf-palette-item:active { cursor: grabbing; }
`;

export function injectCanvasStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `${reactFlowCss}\n${ownCss}`;
  document.head.appendChild(style);
}
