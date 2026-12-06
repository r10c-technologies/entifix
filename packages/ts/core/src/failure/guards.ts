/**
 * `@entifix/core/failure-guards`: reading a failure without the codec that
 * defines it — its guards, its registry entry and its fields. A browser that
 * only translates an error takes this entry and ships no `effect`
 * ([ADR 0038](../../../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 */
export * from './failure.js';
export * from './fields.js';
export * from './predicates.js';
export * from './registry.js';
