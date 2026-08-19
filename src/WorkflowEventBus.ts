import type { AppManager } from '@nodeknit/app-manager';
import type { WorkflowEventBus, WorkflowEventDescriptor } from './types';

/**
 * Default WorkflowEventBus over `AppManager.emitter`. The engine only ever sees the interface,
 * so a host with a different event system (or a test) can substitute its own.
 *
 * Uses the raw string-key EventEmitter surface on purpose: workflow event keys come from specs
 * and collections at runtime, while `emitSync(EventClass, ...)` wants a class per event. Events
 * registered by apps (declared in their `events`) still show up in `catalog()`.
 */
export class AppManagerEventBus implements WorkflowEventBus {
  constructor(private readonly appManager: AppManager) {}

  emit(eventKey: string, payload: unknown): void {
    this.appManager.emitter.emit(eventKey, payload);
  }

  on(eventKey: string, listener: (payload: unknown) => void): () => void {
    this.appManager.emitter.on(eventKey, listener);
    return () => this.appManager.emitter.off(eventKey, listener);
  }

  catalog(): WorkflowEventDescriptor[] {
    const events = this.appManager.emitter.getAllEvents();
    return Object.values(events).map((event) => ({
      key: event.key,
      name: event.name,
      description: event.description,
    }));
  }
}
