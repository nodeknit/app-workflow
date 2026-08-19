import React, { useMemo, useState } from "react";
import { Badge, Button, Icon, Separator } from "../lib/ui";
import {
  RUN_STATUS_COLORS,
  type WorkflowNodeSpec,
  type WorkflowRunRecord,
} from "../lib/workflowApi";

/**
 * The debug panel: what actually travelled through the graph.
 *
 * Node-RED's debug sidebar shows messages posted by debug nodes; ours needs no such node, because
 * the engine already records the `msg` as it left every node (`WorkflowNodeRun.output` — the run's
 * trace). So the panel is the trace of one run, newest entry last, with the payload expandable.
 *
 * It is the answer to "почему не сработало": a run that never reached a node shows no entry for
 * it, and a node that failed carries its error right here instead of in a server log.
 */

interface Props {
  runs: WorkflowRunRecord[];
  watchedRunId: string | null;
  nodes: WorkflowNodeSpec[];
  onWatch(runId: string | null): void;
  onSelectNode(nodeId: string): void;
  onClose(): void;
}

const STATUS_ICON: Record<string, string> = {
  running: "Loader",
  succeeded: "Check",
  failed: "X",
  deferred: "Clock",
};

function time(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString();
}

/** One trace entry: a node, when it ran, and the message it emitted. */
const Entry: React.FC<{
  nodeName: string;
  nodeId: string;
  status: string;
  at?: string;
  payload?: unknown;
  error?: string;
  onSelectNode(): void;
}> = ({ nodeName, nodeId, status, at, payload, error, onSelectNode }) => {
  const [open, setOpen] = useState(false);
  const json = useMemo(() => {
    try {
      return JSON.stringify(payload ?? {}, null, 2);
    } catch {
      return String(payload);
    }
  }, [payload]);
  const preview = json.length > 120 ? `${json.slice(0, 120)}…` : json;

  return (
    <div className="border-b py-1.5 last:border-b-0">
      <div className="flex items-center gap-2">
        <span
          className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
          style={{ width: "4rem" }}
        >{time(at)}</span>
        <Icon name={STATUS_ICON[status] ?? "Dot"} size={14} />
        <button
          type="button"
          className="truncate text-left text-xs font-medium hover:underline" style={{ maxWidth: "10rem" }}
          title={`Показать ноду ${nodeId} на холсте`}
          onClick={onSelectNode}
        >
          {nodeName}
        </button>
        <button
          type="button"
          className="text-muted-foreground min-w-0 flex-1 truncate text-left font-mono text-xs"
          onClick={() => setOpen((current) => !current)}
        >
          {error ? <span className="text-destructive">{error}</span> : preview}
        </button>
        <Button variant="ghost" size="icon" className="size-6 shrink-0" onClick={() => setOpen((c) => !c)}>
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} />
        </Button>
      </div>
      {open && (
        <pre className="bg-muted text-muted-foreground mt-1 max-h-48 overflow-auto rounded-md p-2 font-mono text-xs">
          {json}
        </pre>
      )}
    </div>
  );
};

export const DebugPanel: React.FC<Props> = ({ runs, watchedRunId, nodes, onWatch, onSelectNode, onClose }) => {
  const watched = runs.find((run) => run.id === watchedRunId) ?? runs[0] ?? null;
  const nameOf = (nodeId: string) =>
    nodes.find((node) => node.id === nodeId)?.name || nodeId;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <Icon name="Bug" size={16} />
        <h2 className="text-sm font-medium">Отладка</h2>
        {watched && (
          <Badge
            variant="outline"
            style={{
              backgroundColor: (RUN_STATUS_COLORS[watched.status] ?? RUN_STATUS_COLORS.cancelled).bg,
              color: (RUN_STATUS_COLORS[watched.status] ?? RUN_STATUS_COLORS.cancelled).fg,
              borderColor: "transparent",
            }}
          >
            {watched.status}
          </Badge>
        )}
        <Button variant="ghost" size="icon" className="ml-auto size-7" title="Закрыть" onClick={onClose}>
          <Icon name="X" size={14} />
        </Button>
      </header>

      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: "220px 1fr" }}>
        {/* Runs, newest first — the panel's own history, independent of what the canvas shows. */}
        <div className="min-h-0 overflow-auto border-r">
          {runs.length === 0 && (
            <p className="text-muted-foreground p-3 text-xs">
              Запусков пока не было. Нажмите ▶ на триггере.
            </p>
          )}
          {runs.map((run) => {
            const colors = RUN_STATUS_COLORS[run.status] ?? RUN_STATUS_COLORS.cancelled;
            const active = watched?.id === run.id;
            return (
              <button
                key={run.id}
                type="button"
                className={`hover:bg-accent flex w-full flex-col items-start gap-1 border-b px-3 py-2 text-left${active ? " bg-accent" : ""}`}
                onClick={() => onWatch(active ? null : run.id)}
              >
                <span className="flex w-full items-center gap-2">
                  <Badge
                    variant="outline"
                    style={{ backgroundColor: colors.bg, color: colors.fg, borderColor: "transparent" }}
                  >
                    {run.status}
                  </Badge>
                  <span className="text-muted-foreground ml-auto font-mono text-xs">{time(run.startedAt)}</span>
                </span>
                <span className="text-muted-foreground truncate font-mono text-xs">
                  {run.trigger} · {run.id.slice(0, 8)}
                </span>
                {run.waitingReason && (
                  <span className="truncate text-xs text-amber-600">отложен: {run.waitingReason}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 overflow-auto px-3">
          {!watched && <p className="text-muted-foreground p-3 text-xs">Выберите запуск слева.</p>}
          {watched && watched.nodeRuns.length === 0 && (
            <p className="text-muted-foreground p-3 text-xs">
              Запуск не дошёл ни до одной ноды — смотрите ошибку самого запуска.
            </p>
          )}
          {watched?.nodeRuns.map((nodeRun, index) => (
            <Entry
              key={`${nodeRun.nodeId}:${index}`}
              nodeId={nodeRun.nodeId}
              nodeName={nameOf(nodeRun.nodeId)}
              status={nodeRun.status}
              at={nodeRun.finishedAt ?? nodeRun.startedAt}
              payload={nodeRun.output}
              error={nodeRun.error}
              onSelectNode={() => onSelectNode(nodeRun.nodeId)}
            />
          ))}
          {watched?.error && (
            <>
              <Separator className="my-2" />
              <p className="text-destructive py-2 text-xs">{watched.error}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default DebugPanel;
