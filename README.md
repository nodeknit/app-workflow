# @nodeknit/app-workflow

A generic, acyclic workflow engine for NodeKnit app-manager projects, Node-RED style: a graph of
nodes, one `msg` object travelling along the edges, a palette of node types supplied by modules,
trigger nodes that start runs, and "reached the end — faded out". This package is the **engine
skeleton only**: contracts, registry, orchestrator, validation. It ships **no node
implementations, no canvas, no database tables** and knows nothing about any concrete project
(importing project code here is a review defect).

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
| `workflowNodes` | `NodeTypeDefinition` | a node type for the palette: `trigger` (binds subscriptions), `server` (in-process executor under an engine timeout) or `external` (dispatch + `engine.completeExternal(ref, …)`) |
| `workflowSpecProviders` | `WorkflowSpecProvider` | where flows live: `listSpecs()` / `getSpec()`, optional `onChange` → trigger rebind. The host owns storage (its own model, files, settings) |
| `workflowHost` | `WorkflowHost` | the single host seam: `checkPermission`, `resolveSecret`, `notify`, `now`. Without it a restrictive default applies |
| `workflowStores` | `{ runStore?, dataStore? }` | durable run state / key-value context; defaults are in-memory (runs do not survive a restart) |

Other engine surface: `getWorkflowEngine()` (start/cancel/completeExternal/rebindTriggers/
listSpecs), `validateWorkflowSpec(spec, registry)`, `AppManagerEventBus` over
`AppManager.emitter` (`catalog()` feeds the future trigger palette), setting slot
`WORKFLOW_NODE_TIMEOUT_MS`, kill switch `WORKFLOW_ENGINE_ENABLED=false`.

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

## Deliberately not here yet

Built-in generic nodes (`trigger.cron`, `switch`, `transform`, …), JSON-schema validation of node
configs (seam: `validateConfig` argument), fan-in, subflows, trigger dedup/chain budgets, the
React Flow canvas (`app-workflow-admin`), and durable store implementations.
