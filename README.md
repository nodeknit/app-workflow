# @nodeknit/app-workflow

A generic, acyclic workflow engine for NodeKnit app-manager projects, Node-RED style: a graph of
nodes, one `msg` object travelling along the edges, a palette of node types supplied by modules,
trigger nodes that start runs, and "reached the end — faded out". This package is the **engine
skeleton plus its canvas**: contracts, registry, orchestrator, validation, and the Adminizer
screens that drive them. It ships **no node implementations and no database tables**, and knows
nothing about any concrete project (importing project code here is a review defect).

## Design rules

- **The engine stores nothing domain-shaped.** Flow specs are read through providers the host
  registers; run state goes through a store interface (in-memory by default, durable when the
  host contributes one). References to external objects are opaque strings (`ExternalRef`),
  never foreign keys.
- **The server never executes user-authored code.** `server` nodes are trusted layer code
  (TypeScript contributed via the collection); `external` nodes are dispatched to an external
  system the engine does not know. No `eval`, no function-node.
- **The graph is acyclic** (validated); repetition is triggers re-starting the graph.
- Everything project-specific enters through **four app-manager collections** or the
  `WorkflowHost` interface — never by the engine importing host code.

## Extension seams (app-manager collections)

| Collection | Item | Purpose |
|---|---|---|
| `workflowNodes` | `NodeTypeDefinition` | a node type for the palette: `trigger` (binds subscriptions), `server` (in-process executor under an engine timeout) or `external` (dispatch + `engine.completeExternal(ref, …)`). `configSchema` drives the editor's generated form; `ui.module` names a browser bundle to use instead, which the engine only carries as an opaque URL |
| `workflowSpecProviders` | `WorkflowSpecProvider` | where flows live: `listSpecs()` / `getSpec()` are required, `saveSpec` / `createSpec` / `deleteSpec` optional (a provider without them is read-only in the UI), `onChange` → trigger rebind. The host owns storage (its own model, files, settings) |
| `workflowHost` | `WorkflowHost` | the single host seam: `checkPermission`, `resolveSecret`, `notify`, `now`. Without it a restrictive default applies |
| `workflowStores` | `{ runStore?, dataStore? }` | durable run state / key-value context; defaults are in-memory (runs do not survive a restart) |

Other engine surface: `getWorkflowEngine()` (start/cancel/completeExternal/rebindTriggers/
listSpecs/saveSpec/listRuns), `validateWorkflowSpec(spec, registry)`, `AppManagerEventBus` over
`AppManager.emitter` (`catalog()` feeds the trigger palette), setting slot
`WORKFLOW_NODE_TIMEOUT_MS`, kill switch `WORKFLOW_ENGINE_ENABLED=false`.

A flow may say which host record it belongs to (`WorkflowSpecRef.entity`: model, id, label, url).
Purely descriptive — no foreign key — but it is what lets a model's own page link to "the workflow
of this record" and the list group flows by owner.

## `WorkflowAdminApi` — the surface an editor needs

`new WorkflowAdminApi(engine)` exposes reads and writes as plain data with no transport attached:
`describe()` (node-type descriptors + event catalogue + flow list in one response), `getSpec()`
(spec + lint result + recent runs), `findByEntity()`, `validate()`, `saveSpec()`, `createSpec()`,
`deleteSpec()`, `startRun()`, `cancelRun()`, `getRun()`.

Executors never cross that boundary: a node type is described by its schema and ports, never by the
code that runs it. The canvas routes in `src/routes.ts` map Adminizer onto these methods; an MCP
tool, a different panel or a test calls exactly the same ones.

## Plugging it into a project

1. Add the dependency: `"@nodeknit/app-workflow": "file:./local_modules/app-workflow"` and run
   `npm install` (in this repo the `build:modules` script already picks the directory up).
2. Build it: `cd local_modules/app-workflow && npm run build && npm run package:prepare`.
   `tsconfig.runtime.json` already includes `local_modules/**/*.ts`.
3. Enable the app: it is discovered from the dependency graph like every other `@nodeknit/*`
   app; add `app-workflow` to `INIT_APPS_TO_ENABLE`.
4. Contribute from any layer (mount order does not matter — collections replay):

```ts
import type { NodeTypeDefinition, WorkflowSpecProvider, WorkflowHost } from '@nodeknit/app-workflow';
import { Collection } from '@nodeknit/app-manager';

class MyLayer extends AbstractApp {
  @Collection workflowNodes: NodeTypeDefinition[] = [myTaskCreateNode];
  @Collection workflowSpecProviders: WorkflowSpecProvider[] = [mySpecProvider];
  @Collection workflowHost: WorkflowHost[] = [myHost];
}
```

For Agentiz specifically all of that lands in a future `layers/app-agentiz-workflow` adapter
(domain nodes such as `agentiz.pipeline`, a spec provider over an agentiz-owned model, a host
mapping to adminizer permissions / `pushSetting()`-style secrets / `ActivityService.record()`),
per `.ai-notes/workflow-lowcode-plan.md`.

## The canvas

`/dashboard/workflows` (list) and `/dashboard/workflow` (editor), contributed as
`adminizerMiddlewares` by the same app. The two React entries live in `adminizer/modules/` and are
compiled by the **host's** Vite into its `dist/modules` — point the host at
`node_modules/@nodeknit/app-workflow/adminizer/modules/*.tsx`, which resolves to the local checkout
during development and to the installed package in CI.

This used to be a second package, `@nodeknit/app-workflow-admin`, so that a headless project could
mount the engine without pulling in a panel. One feature that has to be published and version-locked
twice costs more than that split saved, so it lives here now. The separation it protected is still
real, just enforced differently: the canvas is only routes plus TSX the host compiles, and
`@nodeknit/app-adminizer` is an **optional** peer dependency — a project that never enables the panel
still gets nothing but the engine.

## Deliberately not here yet

Built-in generic nodes (`trigger.cron`, `switch`, `transform`, …), JSON-schema validation of node
configs (seam: the `validateConfig` argument of `validateWorkflowSpec`), fan-in, subflows, trigger
dedup and chain budgets, and durable store implementations — with the in-memory defaults, runs do
not survive a restart.
