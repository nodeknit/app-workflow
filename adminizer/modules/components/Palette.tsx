import React, { useMemo, useState } from "react";
import { Badge, Button, Icon, Input } from "../lib/ui";
import { KIND_COLORS, KIND_VARIANT, type NodeTypeDescriptor } from "../lib/workflowApi";

/**
 * The palette: every type the registry holds, grouped by `category` and collapsible.
 *
 * Drag onto the canvas to place a node under the pointer, or click to drop one in — dragging is
 * the natural gesture, clicking is the one that still works from a keyboard or a touchpad.
 */
export const Palette: React.FC<{
  nodeTypes: NodeTypeDescriptor[];
  disabled?: boolean;
  onAdd(type: NodeTypeDescriptor): void;
}> = ({ nodeTypes, disabled, onAdd }) => {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matching = nodeTypes.filter((type) =>
      !term || `${type.type} ${type.name} ${type.description ?? ""}`.toLowerCase().includes(term));
    const byCategory = new Map<string, NodeTypeDescriptor[]>();
    for (const type of matching) {
      const category = type.category ?? "прочее";
      byCategory.set(category, [...(byCategory.get(category) ?? []), type]);
    }
    return [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [nodeTypes, query]);

  const toggle = (category: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });

  return (
    <div className="space-y-3">
      <Input
        className="h-9"
        placeholder="Поиск ноды…"
        aria-label="Поиск ноды"
        value={query}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
      />

      {nodeTypes.length === 0 && (
        <p className="text-muted-foreground text-xs">
          Реестр пуст: ни один слой не поставил типы нод в коллекцию <code>workflowNodes</code>.
        </p>
      )}

      {groups.map(([category, types]) => {
        const isCollapsed = collapsed.has(category) && !query;
        return (
          <div key={category} className="space-y-1.5">
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1 text-xs font-medium uppercase tracking-wide"
              onClick={() => toggle(category)}
            >
              <Icon name={isCollapsed ? "ChevronRight" : "ChevronDown"} size={12} />
              <span>{category}</span>
              <span className="ml-auto tabular-nums">{types.length}</span>
            </button>

            {!isCollapsed && types.map((type) => (
              <Button
                key={type.type}
                variant="outline"
                className="wf-palette-item h-auto w-full justify-start px-2 py-1.5 text-left font-normal"
                draggable={!disabled}
                disabled={disabled}
                title={type.description ?? type.type}
                onDragStart={(event: React.DragEvent) => {
                  event.dataTransfer.setData("application/app-workflow-node", type.type);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => onAdd(type)}
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5">
                    <Badge variant={KIND_VARIANT[type.kind]} className="px-1 py-0" style={{ fontSize: "0.625rem" }}>
                      {KIND_COLORS[type.kind]?.label ?? type.kind}
                    </Badge>
                    <span className="truncate text-sm font-medium">{type.name}</span>
                  </span>
                  <span className="text-muted-foreground truncate text-xs">{type.type}</span>
                </span>
              </Button>
            ))}
          </div>
        );
      })}
    </div>
  );
};

export default Palette;
