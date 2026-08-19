import React from "react";
import { Badge, Button, Icon, Input, Separator, Switch } from "../lib/ui";
import { LIST_URL, type WorkflowSpec, type WorkflowSpecError, type WorkflowSpecSummary } from "../lib/workflowApi";

/**
 * The header strip: what this flow is, whether it is valid, and what one does to it.
 *
 * There is no "run this flow" button, on purpose — the Node-RED model. Saving *is* deploying: the
 * engine rebinds the flow's triggers as part of the save, so a saved flow is a live flow. Running
 * something by hand is a property of a trigger, not of the graph, so that button lives on the
 * trigger node itself (see WorkflowNode). The validation indicator is always visible for the same
 * reason a deploy button reports health: a graph that cannot run should say so before deploying.
 */
export const Toolbar: React.FC<{
  spec: WorkflowSpec;
  summary: WorkflowSpecSummary | null;
  problems: WorkflowSpecError[];
  dirty: boolean;
  saving: boolean;
  readOnly?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  debugOpen: boolean;
  onChange(spec: WorkflowSpec): void;
  onUndo(): void;
  onRedo(): void;
  onDeploy(): void;
  onToggleLeft(): void;
  onToggleRight(): void;
  onToggleDebug(): void;
}> = ({
  spec, summary, problems, dirty, saving, readOnly, canUndo, canRedo,
  leftOpen, rightOpen, debugOpen, onChange, onUndo, onRedo, onDeploy,
  onToggleLeft, onToggleRight, onToggleDebug,
}) => (
  <div className="flex flex-wrap items-center gap-2">
    <Button variant="ghost" size="icon" title="Палитра" aria-pressed={leftOpen} onClick={onToggleLeft}>
      <Icon name="PanelLeft" size={16} />
    </Button>

    <Button variant="ghost" size="sm" asChild>
      <a href={LIST_URL}><Icon name="ChevronLeft" size={16} />Воркфлоу</a>
    </Button>

    <Input
      className="h-9 w-64 font-medium"
      disabled={readOnly}
      value={spec.name ?? ""}
      placeholder={spec.id}
      aria-label="Название воркфлоу"
      onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...spec, name: event.target.value })}
    />

    <label className="flex items-center gap-2 text-sm">
      <Switch
        id="wf-active"
        disabled={readOnly}
        checked={spec.active !== false}
        onCheckedChange={(active: boolean) => onChange({ ...spec, active })}
      />
      активно
    </label>

    <Badge
      variant={problems.length ? "destructive" : "secondary"}
      title={problems.map((problem) => problem.message).join("\n")}
    >
      {problems.length ? `ошибок: ${problems.length}` : "граф корректен"}
    </Badge>

    {summary?.entity && (
      <span className="text-muted-foreground text-xs">
        {summary.entity.url
          ? <a className="underline" href={summary.entity.url}>{summary.entity.label ?? `${summary.entity.model} #${summary.entity.id}`}</a>
          : (summary.entity.label ?? `${summary.entity.model} #${summary.entity.id}`)}
      </span>
    )}

    <div className="ml-auto flex items-center gap-2">
      {readOnly && <span className="text-muted-foreground text-xs">только чтение</span>}
      {dirty && !readOnly && <span className="text-xs text-amber-600">не развёрнуто</span>}

      {!readOnly && (
        <>
          <Button variant="ghost" size="icon" disabled={!canUndo} title="Отменить (Ctrl+Z)" onClick={onUndo}>
            <Icon name="Undo2" size={16} />
          </Button>
          <Button variant="ghost" size="icon" disabled={!canRedo} title="Повторить (Ctrl+Shift+Z)" onClick={onRedo}>
            <Icon name="Redo2" size={16} />
          </Button>
        </>
      )}

      {/* The primary action, and the only one: deploying a flow is what makes it live. */}
      <Button
        size="sm"
        disabled={readOnly || saving || !dirty}
        title="Сохранить и применить: триггеры перепривязываются сразу (Ctrl+S)"
        onClick={onDeploy}
      >
        <Icon name="Rocket" size={16} />
        {saving ? "Разворачиваем…" : "Развернуть"}
      </Button>

      <Separator orientation="vertical" className="h-6" />

      <Button variant="ghost" size="icon" title="Отладка" aria-pressed={debugOpen} onClick={onToggleDebug}>
        <Icon name="Bug" size={16} />
      </Button>
      <Button variant="ghost" size="icon" title="Свойства ноды" aria-pressed={rightOpen} onClick={onToggleRight}>
        <Icon name="PanelRight" size={16} />
      </Button>
    </div>
  </div>
);

export default Toolbar;
