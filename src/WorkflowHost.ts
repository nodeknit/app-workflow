import type { WorkflowHost } from './types';

/**
 * Fallback host used when the application contributes nothing through the `workflowHost`
 * collection. Deliberately conservative: permissions are denied (a host that wants an open
 * engine must say so in code), secrets fall back to process.env, notify goes to the log.
 */
export class DefaultWorkflowHost implements WorkflowHost {
  async checkPermission(): Promise<boolean> {
    return false;
  }

  async resolveSecret(key: string): Promise<string | undefined> {
    return process.env[key];
  }

  async notify(event: { type: string; message: string }): Promise<void> {
    console.log(`[app-workflow] notify (no host installed): ${event.type} — ${event.message}`);
  }

  now(): Date {
    return new Date();
  }
}
