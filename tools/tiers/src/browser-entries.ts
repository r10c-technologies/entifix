/**
 * The entries a browser page may import without shipping `effect`
 * ([ADR 0038](../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 *
 * A host that renders entifix's look — a storefront, a static site — pays for
 * every module its client entries reach, and `effect` is the largest of them:
 * a schema import alone brings its HTTP and DNS modules along. Every package
 * root is an `export *` barrel and core registers failures and messages at
 * load, so no `sideEffects` declaration can drop it. What can is an entry that
 * never reaches it, and `browser-entries.spec.ts` walks each one below, across
 * package boundaries, and fails on the first value import of `effect`.
 *
 * Deliberately absent: `@entifix/react-integration/event-source`. A push frame
 * is decoded through core's message registry, the same codec the bus uses, and
 * a second, Effect-free parser would be a codec that drifts from the first. A
 * host mounts the push channel only on the routes that follow a flow, through
 * `@entifix/next-shell/pending-flows`, which keeps the back-office shell off
 * those routes but is not, and cannot be, free of `effect`.
 */
export interface BrowserEntry {
  /** The package, as `PACKAGES` names it. */
  readonly name: string;
  /** The export subpath: `.` or `./<name>`. */
  readonly subpath: string;
}

export const BROWSER_ENTRIES: readonly BrowserEntry[] = [
  { name: '@entifix/core', subpath: './i18n' },
  { name: '@entifix/core', subpath: './failure-guards' },
  { name: '@entifix/i18n', subpath: '.' },
  { name: '@entifix/i18n', subpath: './routing' },
  { name: '@entifix/react-controls', subpath: './primitives' },
  { name: '@entifix/react-controls', subpath: './i18next' },
  { name: '@entifix/react-controls', subpath: './catalogs' },
  { name: '@entifix/next-shell', subpath: './catalogs' },
  { name: '@entifix/next-shell', subpath: './confirm-action' },
];

/**
 * The barrels whose root names `'use client'` modules. A **server** module
 * that imports one of these roots — a page, a layout, a route's helper — ships
 * every client module the barrel reaches as a client reference with that page,
 * rendered or not: the sidebar, the command palette and the entity table on a
 * storefront's home page. A lean entry never imports them.
 */
export const CLIENT_BARRELS: readonly string[] = [
  '@entifix/next-shell',
  '@entifix/react-controls',
  '@entifix/react-integration',
];

/**
 * Entries that must not import a client barrel's root: every browser entry,
 * and the server entries a host's pages import beside them.
 */
export const LEAN_ENTRIES: readonly BrowserEntry[] = [
  ...BROWSER_ENTRIES,
  { name: '@entifix/next-shell', subpath: './server' },
];
