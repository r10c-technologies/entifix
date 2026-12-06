/**
 * `@entifix/core/i18n`: locales, formatting and localized text, with no
 * `effect` behind them, for a browser entry to import
 * ([ADR 0038](../../../../../docs/adr/0038-browser-entries-reach-no-effect.md)).
 * The root re-exports this module, so `defineLocales` state is one.
 */
export * from './format.js';
export * from './locales.js';
export * from './localized-text.js';
export * from './negotiate.js';
export * from './scaled-number.js';
