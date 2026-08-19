import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import Canvas from "./components/Canvas";
import DebugPanel from "./components/DebugPanel";
import Palette from "./components/Palette";
import PropertyEditor from "./components/PropertyEditor";
import Toolbar from "./components/Toolbar";
import { Card, Icon, toast } from "./lib/ui";
import { injectCanvasStyles } from "./lib/injectStyles";
import { nextNodeId } from "./lib/flowMapping";
import {
  EDITOR_URL,
  type NodeTypeDescriptor,
  type WorkflowDescribeResponse,
  type WorkflowRunRecord,
  type WorkflowSpec,
  type WorkflowSpecError,
  type WorkflowSpecSummary,
} from "./lib/workflowApi";

/**
 * One flow, end to end: toolbar, palette, canvas, the selected node's settings, debug.
 *
 * Everything on this screen comes from the server's `describe` response — which node types exist,
 * how each is configured, which events can trigger a flow, whether this flow may be edited at all.
 * There is nothing domain-specific here and nothing to change when a layer contributes new nodes.
 */

const params = new URLSearchParams(window.location.search);
const PROVIDER_ID = params.get("providerId") ?? "";
const SPEC_ID = params.get("specId") ?? "";

const HISTORY_LIMIT = 50;
const PANEL_STATE_KEY = "app-workflow:panels";

/** Panel visibility outlives a reload: it is a workspace preference, not a property of the flow. */
function loadPanels(): { left: boolean; right: boolean; debug: boolean } {
  try {
    return { left: true, right: true, debug: false, ...JSON.parse(localStorage.getItem(PANEL_STATE_KEY) ?? "{}") };
  } catch {
    return { left: true, right: true, debug: false };
  }
}

const WorkflowEditor: React.FC = () => {
  const [describe, setDescribe] = useState<WorkflowDescribeResponse | null>(null);
  const [spec, setSpec] = useState<WorkflowSpec | null>(null);
  const [summary, setSummary] = useState<WorkflowSpecSummary | null>(null);
  const [problems, setProblems] = useState<WorkflowSpecError[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [watchedRunId, setWatchedRunId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panels, setPanels] = useState(loadPanels);

  // Undo/redo over whole specs. A graph is small and edits are coarse, so keeping snapshots is
  // both simpler and more predictable than replaying inverse operations.
  const past = useRef<WorkflowSpec[]>([]);
  const future = useRef<WorkflowSpec[]>([]);
  const [historyVersion, setHistoryVersion] = useState(0);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  useEffect(() => injectCanvasStyles(), []);

  useEffect(() => {
    localStorage.setItem(PANEL_STATE_KEY, JSON.stringify(panels));
  }, [panels]);

  const togglePanel = (panel: "left" | "right" | "debug") =>
    setPanels((current) => ({ ...current, [panel]: !current[panel] }));

  const load = useCallback(async () => {
    try {
      const [describeResponse, specResponse] = await Promise.all([
        axios.get(`${EDITOR_URL}?_method=describe`),
        axios.get(`${EDITOR_URL}?_method=spec&providerId=${encodeURIComponent(PROVIDER_ID)}&specId=${encodeURIComponent(SPEC_ID)}`),
      ]);
      setDescribe(describeResponse.data?.data ?? null);
      setSpec(specResponse.data?.data?.spec ?? null);
      setSummary(specResponse.data?.data?.summary ?? null);
      setProblems(specResponse.data?.data?.problems ?? []);
      setRuns(specResponse.data?.data?.runs ?? []);
      past.current = [];
      future.current = [];
      setHistoryVersion((version) => version + 1);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.message ?? String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const nodeTypeMap = useMemo(
    () => Object.fromEntries((describe?.nodeTypes ?? []).map((type) => [type.type, type])) as Record<string, NodeTypeDescriptor>,
    [describe],
  );

  const readOnly = !summary?.canEdit;

  /** Lint on the server as the graph changes: the same validator that guards the save. */
  const revalidate = useCallback(async (next: WorkflowSpec) => {
    try {
      const { data } = await axios.post(EDITOR_URL, { _method: "validate", providerId: PROVIDER_ID, spec: next });
      setProblems(data?.data?.problems ?? []);
    } catch {
      // A failed lint must not block editing; deploy reports the authoritative answer.
    }
  }, []);

  const mutate = useCallback((next: WorkflowSpec) => {
    setSpec((current) => {
      if (current) {
        past.current = [...past.current, current].slice(-HISTORY_LIMIT);
        future.current = [];
      }
      return next;
    });
    setDirty(true);
    setHistoryVersion((version) => version + 1);
    void revalidate(next);
  }, [revalidate]);

  const undo = useCallback(() => {
    const previous = past.current[past.current.length - 1];
    if (!previous) return;
    past.current = past.current.slice(0, -1);
    setSpec((current) => {
      if (current) future.current = [...future.current, current];
      return previous;
    });
    setDirty(true);
    setHistoryVersion((version) => version + 1);
    void revalidate(previous);
  }, [revalidate]);

  const redo = useCallback(() => {
    const next = future.current[future.current.length - 1];
    if (!next) return;
    future.current = future.current.slice(0, -1);
    setSpec((current) => {
      if (current) past.current = [...past.current, current];
      return next;
    });
    setDirty(true);
    setHistoryVersion((version) => version + 1);
    void revalidate(next);
  }, [revalidate]);

  /** Deploy is the save: the engine rebinds this flow's triggers as part of writing it. */
  const deploy = useCallback(async () => {
    if (!spec) return;
    setSaving(true);
    try {
      const { data } = await axios.post(EDITOR_URL, { _method: "save", providerId: PROVIDER_ID, spec });
      setSpec(data?.data?.spec ?? spec);
      setProblems(data?.data?.problems ?? []);
      setDirty(false);
      setError(null);
      toast.success("Воркфлоу развёрнуто");
    } catch (err: any) {
      const message = err?.response?.data?.message ?? String(err);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }, [spec]);

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+S, ignored while typing into a field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!readOnly && dirty) void deploy();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, deploy, readOnly, dirty]);

  const addNode = (type: NodeTypeDescriptor) => {
    if (!spec) return;
    const id = nextNodeId(spec, type.type);
    const row = spec.nodes.length;
    mutate({
      ...spec,
      nodes: [...spec.nodes, {
        id, type: type.type, name: type.name, config: {},
        ui: { x: 80 + (row % 3) * 240, y: 60 + Math.floor(row / 3) * 130 },
      }],
    });
    setSelectedNodeId(id);
  };

  /**
   * Fire one trigger by hand — the button on the trigger node, Node-RED's inject.
   *
   * It runs the **deployed** flow, not what is on screen: the server reads the spec from its
   * provider. That is why undeployed edits are called out here instead of silently running an
   * older graph, and why the toolbar has no "run this flow" button at all.
   */
  const fireTrigger = useCallback(async (nodeId: string) => {
    // Read the flag through a ref: this callback travels into node data, and the canvas only
    // rebuilds that data when the graph's structure changes — a captured `dirty` would go stale.
    if (dirtyRef.current) {
      toast.warning("Запущена развёрнутая версия — правки на холсте ещё не развёрнуты");
    }
    try {
      const { data } = await axios.post(EDITOR_URL, {
        _method: "start", providerId: PROVIDER_ID, specId: SPEC_ID, nodeId,
      });
      const run: WorkflowRunRecord | undefined = data?.data?.run;
      if (run) {
        setRuns((current) => [run, ...current]);
        setWatchedRunId(run.id);
        setPanels((current) => ({ ...current, debug: true }));
      }
    } catch (err: any) {
      const message = err?.response?.data?.message ?? String(err);
      setError(message);
      toast.error(message);
    }
  }, []);

  const watchedRun = runs.find((run) => run.id === watchedRunId) ?? null;

  /**
   * Poll the watched run while it is still going. Finishing stops the polling but does *not* clear
   * the selection: a run that ends in two seconds is exactly the one somebody wants to look at
   * afterwards, and clearing it would wipe the colours off the canvas before they could.
   */
  useEffect(() => {
    if (!watchedRunId || watchedRun?.finishedAt) return;
    const timer = window.setInterval(async () => {
      try {
        const { data } = await axios.get(`${EDITOR_URL}?_method=run&runId=${encodeURIComponent(watchedRunId)}`);
        const run: WorkflowRunRecord | undefined = data?.data?.run;
        if (run) setRuns((current) => current.map((item) => (item.id === run.id ? run : item)));
      } catch {
        // The run is gone (a restart drops in-memory history): stop watching what cannot be shown.
        setWatchedRunId(null);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [watchedRunId, watchedRun?.finishedAt]);

  const runtime = useMemo(() => {
    if (!watchedRun) return undefined;
    const map: Record<string, { status: string; reason?: string }> = {};
    for (const nodeRun of watchedRun.nodeRuns ?? []) {
      map[nodeRun.nodeId] = { status: nodeRun.status, reason: nodeRun.error };
    }
    if (watchedRun.status === "deferred" && watchedRun.currentNodeId) {
      map[watchedRun.currentNodeId] = { status: "deferred", reason: watchedRun.waitingReason };
    }
    return map;
  }, [watchedRun]);

  const problemsByNode = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const problem of problems) {
      if (!problem.nodeId) continue;
      map[problem.nodeId] = [...(map[problem.nodeId] ?? []), problem.message];
    }
    return map;
  }, [problems]);

  // A trigger node naming an event gets the emitter's catalogue as a dropdown, so nobody has to
  // know event keys by heart. The field name is a convention, not a schema requirement.
  const suggestions = useMemo(
    () => ({ event: (describe?.events ?? []).map((event) => ({ value: event.key, label: event.name ? `${event.name} (${event.key})` : event.key })) }),
    [describe],
  );

  // The stacks live in refs (they must not re-render on every push), so the buttons' enabled state
  // is derived from the counter that does.
  const { canUndo, canRedo } = useMemo(
    () => ({ canUndo: past.current.length > 0, canRedo: future.current.length > 0 }),
    [historyVersion],
  );

  const refuse = useCallback((reason: string) => toast.warning(reason), []);

  if (error && !spec) {
    return (
      <div className="p-4">
        <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm">
          {error}
        </div>
      </div>
    );
  }
  if (!spec || !describe) return <p className="text-muted-foreground p-4 text-sm">Загрузка…</p>;

  const selectedNode = spec.nodes.find((node) => node.id === selectedNodeId) ?? null;

  return (
    /* The panel renders a module inside a plain block, so `h-full` would collapse: the editor
       claims a viewport-sized column itself and lets the panels divide it. */
    <div className="flex min-h-0 flex-col gap-3 p-4" style={{ height: "calc(100vh - 6rem)" }}>
      <Toolbar
        spec={spec}
        summary={summary}
        problems={problems}
        dirty={dirty}
        saving={saving}
        readOnly={readOnly}
        canUndo={canUndo}
        canRedo={canRedo}
        leftOpen={panels.left}
        rightOpen={panels.right}
        debugOpen={panels.debug}
        onChange={mutate}
        onUndo={undo}
        onRedo={redo}
        onDeploy={() => void deploy()}
        onToggleLeft={() => togglePanel("left")}
        onToggleRight={() => togglePanel("right")}
        onToggleDebug={() => togglePanel("debug")}
      />

      {error && (
        <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm">
          {error}
        </div>
      )}

      {problems.length > 0 && (
        <ul className="space-y-1 rounded-md border bg-amber-50 p-3 text-xs text-amber-900"
          style={{ borderColor: "#fcd34d" }}>
          {problems.map((problem, index) => (
            <li key={index}>{problem.nodeId ? `«${problem.nodeId}»: ` : ""}{problem.message}</li>
          ))}
        </ul>
      )}

      {/* Both side panels collapse; the canvas takes whatever they leave. Columns are declared
          here rather than by the panels themselves so a hidden panel costs exactly zero width. */}
      <div
        className="grid min-h-0 flex-1 gap-3"
        style={{
          gridTemplateColumns: [
            panels.left ? "240px" : null,
            "minmax(420px, 1fr)",
            panels.right ? "320px" : null,
          ].filter(Boolean).join(" "),
        }}
      >
        {panels.left && (
          <Card className="min-h-0 gap-0 overflow-auto p-3">
            <h2 className="mb-2 text-sm font-medium">Палитра</h2>
            <Palette nodeTypes={describe.nodeTypes} disabled={readOnly} onAdd={addNode} />
            {!readOnly && (
              <p className="text-muted-foreground mt-3 text-xs">
                Перетащите ноду на холст или кликните, чтобы добавить. Delete — удалить выбранное.
                Кнопка <Icon name="Play" size={11} className="inline" /> на триггере запускает его
                вручную, уже развёрнутым.
              </p>
            )}
          </Card>
        )}

        {/* No `key` here on purpose: remounting would refit the view and throw away the pan/zoom
            someone just set. React Flow keeps its viewport while the graph updates through props. */}
        <Card className="min-h-0 overflow-hidden p-0">
          <Canvas
            spec={spec}
            nodeTypes={nodeTypeMap}
            selectedNodeId={selectedNodeId}
            runtime={runtime}
            problemsByNode={problemsByNode}
            readOnly={readOnly}
            onSelect={setSelectedNodeId}
            onChange={mutate}
            onRefuse={refuse}
            onFireTrigger={(nodeId) => void fireTrigger(nodeId)}
          />
        </Card>

        {panels.right && (
          <Card className="min-h-0 overflow-auto p-0">
            <PropertyEditor
              spec={spec}
              node={selectedNode}
              descriptor={selectedNode ? nodeTypeMap[selectedNode.type] : undefined}
              readOnly={readOnly}
              providerId={PROVIDER_ID}
              suggestions={suggestions}
              problems={selectedNode ? problemsByNode[selectedNode.id] ?? [] : []}
              onChange={mutate}
              onSelect={setSelectedNodeId}
            />
          </Card>
        )}
      </div>

      {panels.debug && (
        <Card className="overflow-hidden p-0" style={{ height: 260 }}>
          <DebugPanel
            runs={runs}
            watchedRunId={watchedRunId}
            nodes={spec.nodes}
            onWatch={setWatchedRunId}
            onSelectNode={(nodeId) => {
              setSelectedNodeId(nodeId);
              setPanels((current) => ({ ...current, right: true }));
            }}
            onClose={() => togglePanel("debug")}
          />
        </Card>
      )}
    </div>
  );
};

export default WorkflowEditor;
