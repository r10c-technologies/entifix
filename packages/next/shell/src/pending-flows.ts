/**
 * `@entifix/next-shell/pending-flows`: the pending-flow store a page mounts
 * where it follows a flow, without the back-office shell the root brings
 * along. A storefront mounts it on the one route that waits for a checkout,
 * so its other pages ship neither the store nor the push channel behind it
 * ([ADR 0038](../../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 */
export * from './lib/workspace/pending-flows.js';
export {
  ANONYMOUS_WORKSPACE_SCOPE,
  workspaceScopeKey,
  type WorkspaceScopeParts,
} from './lib/workspace/workspace-scope.js';
