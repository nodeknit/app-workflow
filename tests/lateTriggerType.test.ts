import { afterEach, describe, expect, it } from 'vitest';
import { WorkflowNodeCollectionHandler } from '../src/collections';
import { workflowEngineHolder } from '../src/engineHolder';
import { nodeRegistry } from '../src/NodeRegistry';
import { InMemoryDataStore, InMemoryRunStore } from '../src/stores';
import { WorkflowEngine } from '../src/WorkflowEngine';
import { DefaultWorkflowHost } from '../src/WorkflowHost';
import type { NodeTypeDefinition, WorkflowEventBus, WorkflowLogger, WorkflowSpec, WorkflowSpecProvider } from '../src/types';

/**
 * A layer that contributes a trigger type mounts after the engine has done its startup rebind.
 * The flows using that trigger must arm when the type arrives — not only when somebody happens to
 * save or re-activate them (prod: a Telegram graph stayed deaf after every deploy).
 */

const TYPE = 'test.late.trigger';
const SPEC: WorkflowSpec = { id: 'spec-late', name: 'late', active: true, nodes: [{ id: 't', type: TYPE }], edges: [] };
const logger: WorkflowLogger = { debug() {}, info() {}, warn() {}, error() {} };
const eventBus: WorkflowEventBus = { emit: () => {}, on: () => () => {}, catalog: () => [] };
const provider: WorkflowSpecProvider = {
  id: 'p', name: 'p',
  listSpecs: async () => [{ providerId: 'p', id: SPEC.id, name: SPEC.name, active: true }],
  getSpec: async (id) => (id === SPEC.id ? SPEC : null),
} as unknown as WorkflowSpecProvider;

afterEach(() => {
  nodeRegistry.unregister(TYPE);
  workflowEngineHolder().detach();
});

describe('a trigger type registered after the engine started', () => {
  it('arms the flows that use it, and does not re-arm them once it is gone', async () => {
    const engine = new WorkflowEngine({
      registry: nodeRegistry, runStore: new InMemoryRunStore(), dataStore: new InMemoryDataStore(),
      eventBus, host: new DefaultWorkflowHost(), logger,
    });
    workflowEngineHolder().attach(engine);
    engine.addSpecProvider(provider);
    // Let the rebind the provider scheduled run out — that is the startup one the type misses.
    await new Promise((resolve) => setTimeout(resolve, 20));

    const bound: string[] = [];
    const late: NodeTypeDefinition = {
      type: TYPE, kind: 'trigger', name: 'late', ports: { inputs: 0, outputs: ['out'] },
      trigger: { bind: (ctx) => { bound.push(ctx.listenerKey); }, unbind: () => {} },
    };
    const handler = new WorkflowNodeCollectionHandler();
    await handler.process({} as never, [{ appId: 'late-layer', item: late }] as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bound).toEqual(['flow:spec-late:t']);

    await handler.unprocess({} as never, [{ appId: 'late-layer', item: late }] as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bound).toEqual(['flow:spec-late:t']);
  });
});
