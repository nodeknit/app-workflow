import type { AdminizerRouteMiddleware } from '@nodeknit/app-adminizer';
import { getWorkflowEngine } from './engineHolder';
import { WorkflowAdminApi } from './WorkflowAdminApi';
import type { WorkflowSpec } from './types';
import { workflowEditorPath, workflowModuleUrl } from './moduleUrl';

/**
 * Two screens, two routes, one JSON convention (`?_method=` / `body._method`) — the same shape
 * every other Adminizer module in this family uses, so the panel behaves consistently.
 *
 * Nothing here touches a domain model: every read and write goes through `WorkflowAdminApi`,
 * which in turn goes through the engine's provider/registry abstractions.
 */

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function api(): WorkflowAdminApi {
  const engine = getWorkflowEngine();
  if (!engine) throw new Error('Workflow engine is not mounted (app-workflow)');
  return new WorkflowAdminApi(engine);
}

function fail(res: any, error: unknown) {
  const err = error as Error & { problems?: unknown };
  return res.status(400).json({ message: err?.message ?? String(error), problems: err?.problems });
}

/** The spec a browser posts back; ids and shape are validated by the engine, not here. */
function specFromBody(body: any): WorkflowSpec {
  return {
    id: str(body?.spec?.id),
    name: body?.spec?.name,
    version: body?.spec?.version,
    active: body?.spec?.active,
    nodes: Array.isArray(body?.spec?.nodes) ? body.spec.nodes : [],
    edges: Array.isArray(body?.spec?.edges) ? body.spec.edges : [],
    // Undefined and null differ here: absent leaves the binding as the provider stored it, null
    // is an explicit "unbind". Anything else is passed through for the provider to interpret.
    entity: body?.spec?.entity,
  };
}

/** `{ model, id }` as a record page posts it — enough for a provider to resolve its own row. */
function entityFromBody(raw: any): { model?: string; id?: string } | undefined {
  const model = str(raw?.model);
  const id = str(raw?.id ?? raw?.entityId);
  return model || id ? { model: model || undefined, id: id || undefined } : undefined;
}

export const workflowRoutes: AdminizerRouteMiddleware[] = [
  {
    route: '/workflows',
    method: 'get',
    handler: async (req: any, res: any) => {
      try {
        if (req.query._method === 'list') {
          return res.json({ data: { specs: await api().listSpecs(), providers: api().listProviders() } });
        }
        if (req.query._method === 'describe') {
          return res.json({ data: await api().describe() });
        }
        // "The flows of this record" as a page of its own, so a host model's screen can link to a
        // filtered list instead of teaching every such screen how to render one.
        const model = str(req.query.model);
        const entityFilter = model ? { model, entityId: str(req.query.entityId) } : undefined;
        return req.Inertia.render({
          component: 'module',
          props: { moduleComponent: workflowModuleUrl('WorkflowList'), entityFilter },
        });
      } catch (error) {
        return fail(res, error);
      }
    },
  },
  {
    route: '/workflows',
    method: 'post',
    handler: async (req: any, res: any) => {
      try {
        const method = str(req.body?._method);
        const providerId = str(req.body?.providerId);

        if (method === 'create') {
          const spec = await api().createSpec(providerId, {
            name: str(req.body?.name) || 'Новый воркфлоу',
            entity: entityFromBody(req.body?.entity),
          });
          return res.json({ data: { spec, url: workflowEditorPath(providerId, spec.id) } });
        }
        if (method === 'delete') {
          await api().deleteSpec(providerId, str(req.body?.specId));
          return res.json({ data: { ok: true } });
        }
        return res.status(400).json({ message: `Unknown _method: ${method || '(none)'}` });
      } catch (error) {
        return fail(res, error);
      }
    },
  },
  {
    route: '/workflow',
    method: 'get',
    handler: async (req: any, res: any) => {
      try {
        const method = str(req.query._method);
        const providerId = str(req.query.providerId);
        const specId = str(req.query.specId);

        if (method === 'describe') {
          return res.json({ data: await api().describe() });
        }
        if (method === 'spec') {
          const payload = await api().getSpec(providerId, specId);
          if (!payload) return res.status(404).json({ message: 'Воркфлоу не найдено' });
          return res.json({ data: payload });
        }
        if (method === 'run') {
          const run = await api().getRun(str(req.query.runId));
          if (!run) return res.status(404).json({ message: 'Запуск не найден' });
          return res.json({ data: { run } });
        }

        // "Open the flow of this record": resolve the host's own entity to a flow, so a model
        // page can link here without knowing which spec belongs to the row.
        const model = str(req.query.model);
        if (model && !specId) {
          const matches = await api().findByEntity(model, str(req.query.entityId));
          if (matches.length === 1) {
            return res.redirect(workflowEditorPath(matches[0].providerId, matches[0].id));
          }
          return req.Inertia.render({
            component: 'module',
            props: { moduleComponent: workflowModuleUrl('WorkflowList'), entityFilter: { model, entityId: str(req.query.entityId) } },
          });
        }

        return req.Inertia.render({
          component: 'module',
          props: { moduleComponent: workflowModuleUrl('WorkflowEditor') },
        });
      } catch (error) {
        return fail(res, error);
      }
    },
  },
  {
    route: '/workflow',
    method: 'post',
    handler: async (req: any, res: any) => {
      try {
        const method = str(req.body?._method);
        const providerId = str(req.body?.providerId);

        if (method === 'validate') {
          return res.json({ data: { problems: api().validate(specFromBody(req.body)) } });
        }
        if (method === 'save') {
          const spec = await api().saveSpec(providerId, specFromBody(req.body));
          return res.json({ data: { spec, problems: api().validate(spec) } });
        }
        if (method === 'start') {
          // `nodeId` names the trigger the user clicked; absent means "the graph's entry node".
          const run = await api().startRun(providerId, str(req.body?.specId), req.body?.msg, str(req.body?.nodeId));
          return res.json({ data: { run } });
        }
        if (method === 'cancel') {
          await api().cancelRun(str(req.body?.runId));
          return res.json({ data: { ok: true } });
        }
        return res.status(400).json({ message: `Unknown _method: ${method || '(none)'}` });
      } catch (error) {
        return fail(res, error);
      }
    },
  },
];
