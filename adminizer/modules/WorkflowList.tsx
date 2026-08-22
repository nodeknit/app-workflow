import React, { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { Badge, Button, Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle, Icon, toast } from "./lib/ui";
import { editorUrl, LIST_URL, type WorkflowProviderSummary, type WorkflowSpecSummary } from "./lib/workflowApi";

/**
 * The base screen: every flow the engine can see, whoever supplied it. Nothing here knows what a
 * flow is *about* — the list is built from `WorkflowAdminApi.listSpecs()`, so a project that
 * stores flows on a model row and one that ships them as files look the same.
 */
const WorkflowList: React.FC<{ entityFilter?: { model: string; entityId: string } }> = ({ entityFilter }) => {
  const [specs, setSpecs] = useState<WorkflowSpecSummary[]>([]);
  const [providers, setProviders] = useState<WorkflowProviderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  /** `""` = все, `"-"` = без привязки, otherwise `model:id`. Ignored when `entityFilter` pins one. */
  const [binding, setBinding] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${LIST_URL}?_method=list`);
      setSpecs(data?.data?.specs ?? []);
      setProviders(data?.data?.providers ?? []);
      setError(null);
    } catch (err: any) {
      setError(err?.response?.data?.message ?? String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (providerId: string) => {
    setCreatingIn(providerId);
    try {
      // A flow created from a record's page belongs to that record — otherwise "воркфлоу проекта"
      // would produce a flow that immediately drops out of the list it was created from.
      const { data } = await axios.post(LIST_URL, { _method: "create", providerId, entity: createEntity });
      window.location.href = data?.data?.url ?? LIST_URL;
    } catch (err: any) {
      const message = err?.response?.data?.message ?? String(err);
      setError(message);
      toast.error(message);
      setCreatingIn(null);
    }
  };

  const remove = async (spec: WorkflowSpecSummary) => {
    if (!window.confirm(`Удалить воркфлоу «${spec.name ?? spec.id}»?`)) return;
    try {
      await axios.post(LIST_URL, { _method: "delete", providerId: spec.providerId, specId: spec.id });
      toast.success("Воркфлоу удалено");
      await load();
    } catch (err: any) {
      const message = err?.response?.data?.message ?? String(err);
      setError(message);
      toast.error(message);
    }
  };

  const bindingKey = (spec: WorkflowSpecSummary) =>
    spec.entity?.model ? `${spec.entity.model}:${spec.entity.id ?? ""}` : "-";

  const pinned = entityFilter ? `${entityFilter.model}:${entityFilter.entityId}` : "";
  const active = pinned || binding;
  const visible = active ? specs.filter((s) => bindingKey(s) === active) : specs;

  /** Distinct bindings across all flows, for the dropdown — labels as their provider named them. */
  const bindings = [...new Map(
    specs.filter((s) => s.entity?.model).map((s) => [
      bindingKey(s),
      s.entity?.label ?? `${s.entity?.model} #${s.entity?.id}`,
    ]),
  ).entries()];
  const unbound = specs.some((s) => !s.entity?.model);

  /** What a new flow gets bound to: the pinned record, or whatever the filter is set to. */
  const createEntity = (() => {
    const source = pinned || binding;
    if (!source || source === "-") return undefined;
    const [model, ...rest] = source.split(":");
    return { model, id: rest.join(":") };
  })();

  // Providers that can create, so "новый воркфлоу" appears once per writable source. Read from the
  // provider list, never from the specs: with nothing stored yet there are no specs to infer a
  // source from, and the first flow could then never be created here.
  const writableProviders = providers.filter((p) => p.canCreate);

  return (
    <div className="space-y-6 p-4">
      <header className="flex flex-wrap items-center gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Воркфлоу</h1>
          <p className="text-muted-foreground text-sm">
            Графы, которые движок исполняет: триггер, шаги, ветвление. Сохранение — это развёртывание.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {writableProviders.map((provider) => (
            <Button
              key={provider.providerId}
              size="sm"
              disabled={creatingIn === provider.providerId}
              onClick={() => void create(provider.providerId)}
            >
              <Icon name="Plus" size={16} />
              {creatingIn === provider.providerId
                ? "Создаём…"
                : `Новый воркфлоу${writableProviders.length > 1 ? ` (${provider.providerName ?? provider.providerId})` : ""}`}
            </Button>
          ))}
          {!entityFilter && bindings.length > 0 && (
            <select
              className="h-8 rounded-md border px-2 text-sm"
              value={binding}
              onChange={(e) => setBinding(e.target.value)}
              title="Показывать воркфлоу только одной записи"
            >
              <option value="">Все привязки</option>
              {bindings.map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
              {unbound && <option value="-">Без привязки</option>}
            </select>
          )}
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <Icon name="RefreshCw" size={16} />
            Обновить
          </Button>
        </div>
      </header>

      {entityFilter && (
        <p className="text-muted-foreground text-sm">
          Показаны воркфлоу записи{" "}
          <b>{visible[0]?.entity?.label ?? `${entityFilter.model} #${entityFilter.entityId}`}</b>; новый
          воркфлоу создастся привязанным к ней.{" "}
          <a className="underline" href={LIST_URL}>показать все</a>
        </p>
      )}

      {error && (
        <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border p-3 text-sm">
          {error}
        </div>
      )}
      {loading && <p className="text-muted-foreground text-sm">Загрузка…</p>}

      {!loading && visible.length === 0 && (
        <Card>
          <CardContent className="text-muted-foreground text-sm">
            {specs.length > 0
              ? "У этой записи пока нет воркфлоу — создайте первый, он привяжется к ней."
              : <>Пока ни одного воркфлоу. Источники графов подключаются коллекцией <code>workflowSpecProviders</code>;
                  если кнопки создания нет — ни один слой их не поставляет.</>}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {visible.map((spec) => (
          <Card key={`${spec.providerId}:${spec.id}`}>
            <CardHeader>
              <CardTitle className="truncate">
                <a className="hover:underline" href={editorUrl(spec.providerId, spec.id)}>
                  {spec.name || spec.id}
                </a>
              </CardTitle>
              <CardDescription>
                {spec.providerName ?? spec.providerId}
                {!spec.canEdit && " · только чтение"}
              </CardDescription>
              <CardAction>
                <Badge variant={spec.active === false ? "outline" : "secondary"}>
                  {spec.active === false ? "выключено" : "активно"}
                </Badge>
              </CardAction>
            </CardHeader>

            <CardContent className="space-y-3">
              {spec.entity && (
                <p className="text-muted-foreground text-xs">
                  {spec.entity.url
                    ? <a className="underline" href={spec.entity.url}>{spec.entity.label ?? `${spec.entity.model} #${spec.entity.id}`}</a>
                    : (spec.entity.label ?? `${spec.entity.model} #${spec.entity.id}`)}
                </p>
              )}
              <div className="flex gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a href={editorUrl(spec.providerId, spec.id)}>
                    <Icon name="Workflow" size={16} />
                    {spec.canEdit ? "Открыть" : "Посмотреть"}
                  </a>
                </Button>
                {spec.canDelete && (
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove(spec)}>
                    <Icon name="Trash2" size={16} />
                    Удалить
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default WorkflowList;
