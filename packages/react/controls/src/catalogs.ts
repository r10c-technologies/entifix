/**
 * `@entifix/react-controls/catalogs`: the `controls` copy and the fallback
 * registry, with no component behind them.
 *
 * A host composes its catalogs in a server layout. Taken from the root or from
 * `./primitives`, that one import names every `'use client'` module the barrel
 * reaches, and a bundler ships each of them as a client reference on every
 * page the layout wraps, rendered or not
 * ([ADR 0038](../../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 */
export * from './i18n/catalog/index.js';
export * from './i18n/fallback-catalogs.js';
