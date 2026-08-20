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
3. **If the project runs the Adminizer panel**, add React Flow (`"@xyflow/react": "^12"`) and the
   two React entries to the host's `vite.config.ts`, because the panel serves one directory
   (`dist/modules`):

```ts
WorkflowList: path.resolve(__dirname, 'node_modules/@nodeknit/app-workflow/adminizer/modules/WorkflowList.tsx'),
WorkflowEditor: path.resolve(__dirname, 'node_modules/@nodeknit/app-workflow/adminizer/modules/WorkflowEditor.tsx'),
```

   …and, in the same file, alias the automatic JSX runtime onto the panel's React:

```ts
resolve: { alias: {
  'react/jsx-runtime': path.resolve(__dirname, 'node_modules/@nodeknit/app-workflow/adminizer/modules/lib/jsxRuntimeShim.ts'),
  'react/jsx-dev-runtime': path.resolve(__dirname, 'node_modules/@nodeknit/app-workflow/adminizer/modules/lib/jsxRuntimeShim.ts'),
} }
```

   Go through `node_modules/@nodeknit/app-workflow`, not `local_modules/`: it is the same files
   during development (the install is a symlink to the checkout) and the only form that also
   resolves in CI, where the package comes from the registry. Adminizer modules are built with the
   *classic* JSX transform and share the panel's global React; React Flow is compiled with the
   automatic runtime. Without the alias Vite bundles the runtime out of the project's own `react`
   dependency — a second, older React inside a panel running a newer one, which dies on the first
   hook with `ReactCurrentDispatcher` undefined. React Flow's own stylesheet needs no build step: it
   is inlined into the bundle and injected on mount (`lib/injectStyles.ts`), because the panel loads
   one `.js` and nothing else.
4. Enable the app: it is discovered from the dependency graph like every other `@nodeknit/*`
   app; add `app-workflow` to `INIT_APPS_TO_ENABLE`, and a navbar link to `/dashboard/workflows`
   in the Adminizer config.
5. Contribute from any layer (mount order does not matter — collections replay):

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

Like the engine, the canvas knows no domain. Everything on screen — which node types exist, how each
is configured, which events can trigger a flow, whether this flow may be edited — comes from the
server in one `describe` response, built by `WorkflowAdminApi` out of the engine's registry,
providers and event bus. A layer that contributes a node type appears in the palette with no change
to any of this code.

### Screens

| URL | What it is |
|---|---|
| `/dashboard/workflows` | every flow the engine can see, whichever provider supplied it; create/delete where the provider allows it |
| `/dashboard/workflow?providerId=…&specId=…` | the editor: palette, canvas, the selected node's settings, runs |
| `/dashboard/workflow?model=X&entityId=Y` | "the flow of this record": resolved through `WorkflowSpecProvider.listSpecs().entity`, redirects to the editor on a single match, shows the filtered list otherwise |

Helpers `workflowEditorPath()` / `workflowEntityPath()` are exported so a host screen can link in
without hardcoding the query string.

JSON on the same routes follows the panel's convention: `?_method=list|describe|spec|run` for
reads, `body._method=create|delete|save|validate|start|cancel` for writes. Nothing there touches a
model: every call goes through `WorkflowAdminApi`.

### The editor

Built on [React Flow](https://reactflow.dev) (`@xyflow/react`) and Adminizer's own shadcn
components, following the layout every editor of this family uses — toolbar, palette, canvas,
property panel, debug:

- **Toolbar** — flow name, active switch, a permanent validation indicator (a graph that cannot run
  says so before anyone deploys), undo/redo, **Развернуть** (deploy) and the three panel toggles.
  `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+S`, ignored while typing in a field.
- **Collapsible panels** — palette (left), node settings (right) and debug (bottom) each fold away
  from the toolbar; the canvas takes whatever they leave, and the choice is remembered per browser.
- **Debug** — the trace of one run: every node it reached, when, and the `msg` that left it,
  expandable to full JSON. Node-RED shows what debug nodes post; the engine already records the
  message after each node, so no debug node is needed. Clicking a node name there selects it on the
  canvas.
- **Palette** — node types grouped by `category` and collapsible, coloured by `kind`
  (trigger / server / external). Drag onto the canvas to place a node under the pointer, or click
  to drop one in — dragging is the natural gesture, clicking is the one that still works from a
  keyboard.
- **Canvas** — pan, zoom, minimap, snap-to-grid, `Delete` to remove the selection, drag between
  ports to connect. Named output ports (`yes` / `no`) map onto React Flow handles directly, so an
  edge's `sourceHandle` *is* the spec's `fromPort`. A connection the server would reject is refused
  with the reason shown: no edge into a trigger, no second edge into an already-fed node (no fan-in
  in v1), no cycle.
- **Node settings** — a form generated from the type's `configSchema`. Strings, numbers, booleans
  and enums become fields; anything more complex falls back to a JSON textarea rather than silently
  dropping data. A trigger's `event` field is offered the emitter's catalogue. A node type that
  needs more can bring its own editor — see below.
- **Linting** — every change is validated by the server (the same validator that guards the save);
  offending nodes are outlined and the reason appears in the node panel.
- **Runs** — click a run to colour the canvas by what it did: a status bar per node (выполнено /
  выполняется / ошибка / отложено, with the deferral reason) and an animated edge along the path
  the message took. A finished run stays on the canvas until another is picked — a flow that ends
  in two seconds is exactly the one somebody wants to look at afterwards.
- A flow whose provider has no `saveSpec` opens read-only, with no editing affordances at all.

Coordinates (`node.ui`) are optional: a spec written by an agent over MCP carries none, and the
editor lays it out by rank from the entry nodes, left to right. Dragging writes them back — one
spec edit, and one undo step, per completed drag rather than per frame.

### A node type can ship its own config editor

Some configs are not a list of declared fields: a script, a repository picker, a mapping table.
For those, `NodeTypeDefinition.ui = { module, css? }` names a browser bundle, and the property
panel loads it exactly the way Adminizer loads a screen — `(await import(url)).default` is a React
component, with the optional stylesheet added as a `<link>` once. The generated form remains the
default; this is the escape hatch, not the main road.

```ts
{
  type: 'agentiz.code', name: 'Скрипт', kind: 'external', ports: { inputs: 1, outputs: ['out'] },
  ui: { module: '/dashboard/modules/AgentizCodeNodeForm.js' },
  external: codeRunner,
}
```

The component is handed `{ config, onChange, node, descriptor, readOnly, providerId, specId }` and
reports the whole next config; everything after that — history, linting, saving — is the editor's
business as usual. Modules are cached per URL, and a bundle that fails to load reports itself in
place instead of taking the flow editor down with it. The editor never learns what is inside, so
a layer can put its own Monaco editor there without the canvas gaining a special case.

### Deploy, not run — the Node-RED model

There is no "run this flow" button, and that is the point:

- **Saving is deploying.** `Развернуть` writes the spec through the provider, and the engine
  rebinds the flow's triggers as part of that save (`WorkflowEngine.saveSpec` → `rebindTriggers`).
  A deployed flow is a live flow; there is no separate publish step and no stale runtime copy.
- **Running by hand belongs to a trigger, not to the graph.** Each trigger node carries a ▶ button
  on its left edge — Node-RED's inject tab — which starts a run *from that node*
  (`POST … {_method:'start', nodeId}` → `engine.start(spec, { trigger: nodeId })`). A flow with
  three triggers has three buttons and no ambiguity about which one ran; the run row is labelled
  with the trigger's id.
- **The button fires the deployed flow**, because the server reads the spec from its provider. With
  undeployed edits on the canvas the editor says so instead of quietly running an older graph.

### Styling: the panel's components, not our own

Controls come from `window.UIComponents` / `window.LucideReact` at runtime (the contract in
adminizer/docs/UIComponents.md), resolved through `adminizer/modules/lib/ui.ts`, which falls back to
a plain element when a panel is older than the component asked for. We deliberately do **not** import
`@/components/ui/*`: that path works only through a host's Vite externals mapping, which covers a
handful of components and ties the module to one project's build.

Two consequences worth knowing before adding markup here:

- **Arbitrary Tailwind values do not exist.** The panel's stylesheet is compiled from Adminizer's
  own sources, so `text-[11px]` or `min-w-[220px]` silently do nothing in a module. Use the utility
  scale the panel already ships, or an inline style. The canvas is inline-styled for the same
  reason (`adminizer/modules/lib/injectStyles.ts`).
- **A module page can load a stylesheet** through the `moduleComponentCSS` prop, but a nested
  dynamic import cannot — which is why React Flow's CSS is inlined into the bundle instead.

### Where this differs from a typical React Flow editor

- **One node component, not one per type.** The palette is contributed by layers at runtime and the
  browser has never heard of `agentiz.pipeline`, so the server's descriptor decides ports, colours
  and labels. A new node type appears on the canvas with no code in this package.
- **Schema-driven property forms, not a `switch` per type.** Same reason: a hand-written form per
  node type would mean rebuilding the panel every time a layer adds a node.
- **The spec is the source of truth, not the canvas state.** React Flow's arrays are derived from
  `WorkflowSpec` and gestures are translated back into it, so the editor, an MCP call and the
  provider's storage all mean the same thing by "current".

## Not here yet, and what is planned

Nothing below is implemented; it is written down so the gaps read as decisions rather than
oversights. The host project's plan of record is `.ai-notes/workflow-lowcode-plan-v2.md`.

**Next, in this package:**

- **The built-in palette**, nine generic nodes: `trigger.cron`, `trigger.event`, `switch`,
  `transform`, `template`, `store` / `load`, `emit`, `delay` (a durable `defer`, not a sleep) and
  `http.request`. Deliberately absent from it: a `debug` node (the engine already records the `msg`
  after every node), a `function` node (the server never executes user-authored code), a
  `trigger.inject` (every real trigger is manually fireable already, see below) and every *source*
  node — RSS, webhooks, mail and the polling machinery they need arrive as separate apps
  contributing to `workflowNodes`, which is the whole point of the collection.
- **JSON-schema validation of node configs** — the seam is the `validateConfig` argument of
  `validateWorkflowSpec`, waiting for a validator the host already has.
- **`retryNode(runId, nodeId)`**, and an optional `cancel(ref)` on `ExternalNodeExecutor` so
  cancelling a run reaches the system actually doing the work.
- **Permission enforcement**: node types declare a `permission` token, but nothing checks it yet —
  `list()` ignores the user's rights and the routes never call `checkPermission`.
- **Fan-out past a parked node**: `advance()` walks a branch at a time, so when one branch of a
  fan-out parks on `external` or `defer`, the queued siblings are dropped. Either persist the
  pending queue on the run record or reject fan-out in validation — until then, one edge out.

**A note on how runs start.** There is no "run this flow" gesture and there will not be one: a flow
runs because one of *its* triggers fired. The manual affordance belongs to a trigger node — fire
that node, by id, and the branch below it follows. `WorkflowAdminApi.startRun`'s `trigger: 'manual'`
fallback (start from whatever node has no incoming edge) predates that rule and is on its way out.

**Further out:** fan-in, subflows, trigger dedup and chain budgets against self-feeding loops.

**Durability is the host's:** with the default in-memory stores runs do not survive a restart. A
host that needs them to must contribute `workflowStores`.
