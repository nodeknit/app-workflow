/**
 * Vite's custom module entry names are stable (`WorkflowEditor.js`), their contents change on
 * every release. Version the import URL so a browser cannot keep executing a previous bundle from
 * its long-lived static cache after the server has updated.
 */
export function workflowModuleUrl(name: string, version = process.env.GIT_SHA ?? process.env.BUILD_TIME): string {
  const suffix = version ? `?v=${encodeURIComponent(version)}` : '';
  return `/dashboard/modules/${name}.js${suffix}`;
}

/** The canonical deep link to one flow — what a host model page links to. */
export function workflowEditorPath(providerId: string, specId: string): string {
  return `/dashboard/workflow?providerId=${encodeURIComponent(providerId)}&specId=${encodeURIComponent(specId)}`;
}

/**
 * Link to "the flow of this record" without knowing which flow that is: the route resolves it
 * through `WorkflowAdminApi.findByEntity`, opening the editor directly on a single match and the
 * filtered list on several.
 */
export function workflowEntityPath(model: string, entityId: string | number): string {
  return `/dashboard/workflow?model=${encodeURIComponent(model)}&entityId=${encodeURIComponent(String(entityId))}`;
}
