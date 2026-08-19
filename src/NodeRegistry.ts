import type { NodeTypeDefinition } from './types';

/**
 * Registry of node types, filled through the `workflowNodes` app-manager collection.
 *
 * Lives on a `Symbol.for` global: under tsx a module can be instantiated twice (ESM + CJS
 * graphs) and plain module state silently splits in two.
 */
const REGISTRY_KEY = Symbol.for('nodeknit.appWorkflow.nodeRegistry');

type RegistryMap = Map<string, NodeTypeDefinition>;

function registryMap(): RegistryMap {
  const globalStore = globalThis as Record<symbol, unknown>;
  if (!globalStore[REGISTRY_KEY]) globalStore[REGISTRY_KEY] = new Map<string, NodeTypeDefinition>();
  return globalStore[REGISTRY_KEY] as RegistryMap;
}

export class NodeRegistry {
  register(def: NodeTypeDefinition): void {
    const executors = [def.executor, def.external, def.trigger].filter(Boolean).length;
    if (executors !== 1) {
      throw new Error(`Node type "${def.type}" must declare exactly one of executor/external/trigger`);
    }
    const expected = def.kind === 'server' ? def.executor : def.kind === 'external' ? def.external : def.trigger;
    if (!expected) {
      throw new Error(`Node type "${def.type}" declares kind "${def.kind}" but not the matching implementation`);
    }
    if (registryMap().has(def.type)) {
      throw new Error(`Node type "${def.type}" is already registered`);
    }
    registryMap().set(def.type, def);
  }

  unregister(type: string): void {
    registryMap().delete(type);
  }

  get(type: string): NodeTypeDefinition | undefined {
    return registryMap().get(type);
  }

  list(): NodeTypeDefinition[] {
    return [...registryMap().values()];
  }
}

export const nodeRegistry = new NodeRegistry();
