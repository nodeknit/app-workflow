import { describe, expect, it } from 'vitest';
import { NodeRegistry } from '../src/NodeRegistry';
import { InMemoryDataStore, InMemoryRunStore } from '../src/stores';
import { WorkflowEngine } from '../src/WorkflowEngine';
import { DefaultWorkflowHost } from '../src/WorkflowHost';
import type { NodeTypeDefinition, WorkflowEventBus, WorkflowLogger, WorkflowSpec, WorkflowSpecProvider } from '../src/types';

/** A host's `resolveConfig` is what a node runs with and what a trigger is bound with; absent, the stored config is. */

const logger: WorkflowLogger = { debug() {}, info() {}, warn() {}, error() {} };
const eventBus: WorkflowEventBus = { emit: () => {}, on: () => () => {}, catalog: () => [] };
const SPEC: WorkflowSpec = {
  id: 'spec-vars', name: 'vars', active: true,
  nodes: [{ id: 't', type: 'test.vars.trigger', config: { every: '{{vars.every}}' } }, { id: 's', type: 'test.vars.step', config: { n: '{{vars.n}}' } }],
  edges: [{ from: 't', to: 's' }],
};
const provider = {
  id: 'p', name: 'p',
  listSpecs: async () => [{ id: SPEC.id, name: SPEC.name, active: true }],
  getSpec: async (id: string) => (id === SPEC.id ? SPEC : null),
} as unknown as WorkflowSpecProvider;

function setup(resolve?: (config: Record<string, unknown>) => Record<string, unknown>) {
  const registry = new NodeRegistry();
  // The registry's storage is a process-wide global (tsx double-instantiation rule): start clean.
  registry.unregister('test.vars.trigger');
  registry.unregister('test.vars.step');
  const bound: unknown[] = [];
  const seen: unknown[] = [];
  let fire: (() => Promise<void>) | undefined;
  registry.register({ type: 'test.vars.trigger', kind: 'trigger', name: 't', ports: { inputs: 0, outputs: ['out'] },
    trigger: { bind: (ctx) => { bound.push(ctx.config.every); fire = () => ctx.fire({ payload: {} }); }, unbind: () => {} } } as NodeTypeDefinition);
  registry.register({ type: 'test.vars.step', kind: 'server', name: 's', ports: { inputs: 1, outputs: ['out'] },
    executor: { async execute(ctx) { seen.push(ctx.config.n); return { msg: ctx.msg }; } } } as NodeTypeDefinition);
  const host = new DefaultWorkflowHost() as DefaultWorkflowHost & { resolveConfig?: unknown };
  if (resolve) host.resolveConfig = async (_spec: unknown, _node: string, config: Record<string, unknown>) => resolve(config);
  const engine = new WorkflowEngine({ registry, runStore: new InMemoryRunStore(), dataStore: new InMemoryDataStore(), eventBus, host, logger });
  engine.addSpecProvider(provider);
  return { engine, bound, seen, fire: () => fire!() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('resolveConfig', () => {
  it('resolves the config of a trigger at bind and of a node at execution', async () => {
    const values: Record<string, unknown> = { '{{vars.every}}': 10, '{{vars.n}}': 3 };
    const { engine, bound, seen, fire } = setup((config) => Object.fromEntries(Object.entries(config).map(([k, v]) => [k, values[String(v)] ?? v])));
    await settle();
    expect(bound.at(-1)).toBe(10);
    await fire();
    await settle();
    expect(seen).toEqual([3]);
    values['{{vars.every}}'] = 5;
    engine.configChanged();
    await settle();
    expect(bound.at(-1)).toBe(5);
    await engine.stop();
  });

  it('without a resolver the stored config goes through untouched', async () => {
    const { engine, bound, seen, fire } = setup();
    await settle();
    expect(bound.at(-1)).toBe('{{vars.every}}');
    await fire();
    await settle();
    expect(seen).toEqual(['{{vars.n}}']);
    await engine.stop();
  });

  it('a resolver that throws falls back to the stored config', async () => {
    const { engine, seen, fire } = setup(() => { throw new Error('boom'); });
    await settle();
    await fire();
    await settle();
    expect(seen).toEqual(['{{vars.n}}']);
    await engine.stop();
  });
});
