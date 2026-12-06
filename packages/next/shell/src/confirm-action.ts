/**
 * `@entifix/next-shell/confirm-action`: a Server Action behind a confirmation
 * that still works without JavaScript, apart from the back-office shell.
 *
 * A server component that takes it from the root names every `'use client'`
 * module the root reaches — the sidebar, the command palette, the workspace,
 * the CRUD screens — and a bundler ships each as a client reference on every
 * page that server module's layout wraps
 * ([ADR 0038](../../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 */
export * from './lib/confirm-action/index.js';
