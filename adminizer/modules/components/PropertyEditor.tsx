import React from "react";
import NodeDocs from "./NodeDocs";
import RemoteNodeForm from "./RemoteNodeForm";
import { BooleanInput, JsonInput, NumberInput, SelectInput, StringInput } from "./inputs";
import { Badge, Button, Icon, Separator } from "../lib/ui";
import {
  KIND_COLORS, KIND_VARIANT,
  type NodeTypeDescriptor, type WorkflowNodeSpec, type WorkflowSpec,
} from "../lib/workflowApi";

/**
 * The selected node's settings, generated from its type's `configSchema`.
 *
 * This is where we deliberately diverge from a typical flow editor, which renders a hand-written
 * form per node type. Our palette is contributed by layers at runtime — the browser has never
 * heard of `agentiz.pipeline` — so a hardcoded form would mean rebuilding the panel every time a
 * layer adds a node. The schema is the contract instead.
 */

interface Props {
  spec: WorkflowSpec;
  node: WorkflowNodeSpec | null;
  descriptor?: NodeTypeDescriptor;
  readOnly?: boolean;
  providerId: string;
  /** Values offered for a field whose name the host wants filled from a catalogue (e.g. `event`). */
  suggestions?: Record<string, Array<{ value: string; label?: string }>>;
  problems: string[];
  onChange(spec: WorkflowSpec): void;
  onSelect(nodeId: string | null): void;
}

const SIMPLE_TYPES = ["string", "number", "integer", "boolean"];

function schemaIsSimple(schema?: Record<string, any>): boolean {
  if (!schema || schema.type !== "object" || !schema.properties) return false;
  return Object.values(schema.properties as Record<string, any>).every((property) => {
    const type = Array.isArray(property?.type) ? property.type[0] : property?.type;
    return SIMPLE_TYPES.includes(type) || Array.isArray(property?.enum);
  });
}

export const PropertyEditor: React.FC<Props> = ({
  spec, node, descriptor, readOnly, providerId, suggestions, problems, onChange, onSelect,
}) => {
  if (!node) {
    return (
      <p className="text-muted-foreground p-4 text-sm">
        Выберите ноду на холсте, чтобы настроить её.
      </p>
    );
  }

  const config = node.config ?? {};

  const patchNode = (patch: Partial<WorkflowNodeSpec>) =>
    onChange({ ...spec, nodes: spec.nodes.map((item) => (item.id === node.id ? { ...item, ...patch } : item)) });

  const setConfig = (key: string, value: unknown) => patchNode({ config: { ...config, [key]: value } });

  const removeNode = () => {
    onChange({
      ...spec,
      nodes: spec.nodes.filter((item) => item.id !== node.id),
      edges: spec.edges.filter((edge) => edge.from !== node.id && edge.to !== node.id),
    });
    onSelect(null);
  };

  const schema = descriptor?.configSchema;
  const required: string[] = Array.isArray(schema?.required) ? schema!.required : [];
  const custom = Boolean(descriptor?.ui?.module);
  const links = spec.edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => edge.from === node.id || edge.to === node.id);

  return (
    <div className="space-y-6 p-4">
      <header className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Badge variant={KIND_VARIANT[descriptor?.kind ?? "server"]}>
            {KIND_COLORS[descriptor?.kind ?? "server"].label}
          </Badge>
          <h2 className="text-base font-semibold">{descriptor?.name ?? node.type}</h2>
        </div>
        {descriptor?.description && (
          <p className="text-muted-foreground text-xs">{descriptor.description}</p>
        )}
        <p className="text-muted-foreground text-xs">
          id: <code>{node.id}</code> · тип: <code>{node.type}</code>
        </p>
        {/* The node's own guide, written by the module that registered it. Collapsed: it is
            reference material beside a form, not something to scroll past on every selection. */}
        {descriptor?.docs && <NodeDocs markdown={descriptor.docs} docsId={descriptor.docsId} />}
      </header>

      {problems.length > 0 && (
        <ul className="border-destructive/40 bg-destructive/10 text-destructive space-y-1 rounded-md border p-3 text-xs">
          {problems.map((problem, index) => <li key={index}>{problem}</li>)}
        </ul>
      )}

      <section className="space-y-4">
        <StringInput
          id="wf-node-name"
          label="Название"
          value={node.name ?? ""}
          placeholder={descriptor?.name ?? node.id}
          disabled={readOnly}
          onChange={(name) => patchNode({ name })}
        />

        {/* A type that brought its own editor gets it; the generated form is the default, not the
            lesser path — most node types are configured by a handful of declared fields. */}
        {custom && (
          <RemoteNodeForm
            config={config}
            onChange={(next) => patchNode({ config: next })}
            node={node}
            descriptor={descriptor!}
            readOnly={readOnly}
            providerId={providerId}
            specId={spec.id}
          />
        )}

        {!custom && !schema && (
          <p className="text-muted-foreground text-xs">У этого типа ноды нет настроек.</p>
        )}

        {!custom && schema && !schemaIsSimple(schema) && (
          <JsonInput
            id="wf-node-config"
            label="Конфигурация (JSON)"
            description="Схема сложнее, чем умеет форма — редактируем как есть"
            value={config}
            disabled={readOnly}
            onChange={(value) => patchNode({ config: value as Record<string, unknown> })}
          />
        )}

        {!custom && schema && schemaIsSimple(schema) &&
          Object.entries(schema.properties as Record<string, any>).map(([key, property]) => {
            const type = Array.isArray(property?.type) ? property.type[0] : property?.type;
            const current = config[key] ?? property?.default;
            const options = property?.enum
              ? (property.enum as string[]).map((value) => ({ value }))
              : suggestions?.[key];
            const field = {
              id: `wf-config-${key}`,
              label: property?.title ?? key,
              description: property?.description,
              required: required.includes(key),
              disabled: readOnly,
            };

            if (options) {
              return <SelectInput key={key} {...field} value={String(current ?? "")} options={options}
                onChange={(value) => setConfig(key, value)} />;
            }
            if (type === "boolean") {
              return <BooleanInput key={key} {...field} value={Boolean(current)}
                onChange={(value) => setConfig(key, value)} />;
            }
            if (type === "number" || type === "integer") {
              return <NumberInput key={key} {...field} value={current === undefined ? "" : Number(current)}
                min={property?.minimum} max={property?.maximum}
                onChange={(value) => setConfig(key, value)} />;
            }
            return <StringInput key={key} {...field} value={String(current ?? "")}
              multiline={property?.format === "textarea" || property?.maxLength > 200}
              onChange={(value) => setConfig(key, value)} />;
          })}
      </section>

      <Separator />

      <section className="space-y-2">
        <h3 className="text-sm font-medium">Связи</h3>
        {links.length === 0 && (
          <p className="text-muted-foreground text-xs">нет — потяните от правого порта к другой ноде</p>
        )}
        {links.map(({ edge, index }) => (
          <div key={index} className="flex items-center gap-2 text-xs">
            <code className="truncate">
              {edge.from}{edge.fromPort ? ` (${edge.fromPort})` : ""} → {edge.to}
            </code>
            {!readOnly && (
              <Button
                variant="ghost"
                size="icon"
                className="ml-auto size-6"
                title="Удалить связь"
                onClick={() => onChange({ ...spec, edges: spec.edges.filter((_, i) => i !== index) })}
              >
                <Icon name="X" size={14} />
              </Button>
            )}
          </div>
        ))}
      </section>

      {!readOnly && (
        <Button variant="outline" size="sm" className="text-destructive" onClick={removeNode}>
          <Icon name="Trash2" size={14} />
          Удалить ноду
        </Button>
      )}
    </div>
  );
};

export default PropertyEditor;
