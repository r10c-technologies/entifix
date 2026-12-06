# 38. Browser entries reach no `effect`

- Status: Accepted
- Date: 2026-12-06
- Area: ui
- Read when: a host's first page load ships `effect` or back-office components although nothing on the page uses them, a component a browser imports needs a value from `@entifix/core`, a server page or layout imports from an entifix package root, adding a subpath export, or about to declare `sideEffects` on an entifix package

## Context

A consumer's storefront measured its first load over budget, and the largest
chunk on every page was 118 KB gzipped of `effect`: `Schema`, `Cause`,
`Layer`, `Fiber`, `Metric`, and — because `Schema` imports them — the HTTP
cookie, header and URL-parameter modules and a DNS module. Nothing on those
pages ran an effect. They imported a button, a theme and a translation hook.

Three things put it there:

- **Every package root is an `export *` barrel.** `@entifix/core`'s root reaches
  the failure definers, the envelope codec, the deadline service and the
  entity system, all of which import `effect`.
- **Core runs code when it loads.** `envelope/codec.ts` registers messages,
  `failure/define.ts` registers each failure's code as its class is defined,
  and `i18n/locales.ts` keeps the declared locale list. A bundler must keep a
  module that may have effects when it loads, and these do.
- **The browser-facing entries imported the core root.** The i18next binding
  for `makeFormatters`, `entity-labels` for `isFailure` and `problemOf`, the
  money and scaled atoms for `formatScaled` and `formattingLocale`, and
  `@entifix/i18n` for the locale list. Every one of those values is itself
  free of `effect`; the root they were taken from is not.

`./primitives` already promised to ship no `effect`, and a spec walked its
graph — but only along relative imports, so it passed while every chain left
the package through `@entifix/core` and came back with it.

Cutting those chains moved the consumer's first load by a few kilobytes, not
by the chunk. The rest came from the **server** side. In the App Router a
server module that imports a barrel names every `'use client'` module the
barrel reaches, and each becomes a client reference shipped with the page
whether or not the page renders it. One import of `ConfirmAction` from the
`@entifix/next-shell` root, in one page, put the sidebar, the command palette,
the workspace, the CRUD screens and the entity table on every page of a
storefront; so did one `densityCookie` import from the `@entifix/react-controls`
root inside `@entifix/next-shell/server`, and one catalog import from the same
roots in a host's layout.

## Decision

### 1. Core publishes two entries a browser may import

- `@entifix/core/i18n` — locales, formatters, scaled numbers, localized text.
- `@entifix/core/failure-guards` — the failure categories, the predicates,
  the code registry, and `failureFields`.

Both re-export the modules the root re-exports, so there is one copy of each
module and one copy of its state; the root is unchanged for everything else.

Beside them, three entries a host's **server** modules take instead of a
root: `@entifix/react-controls/catalogs` and `@entifix/next-shell/catalogs` —
the copy, for a layout composing its catalogs — and
`@entifix/next-shell/confirm-action`. `@entifix/next-shell/pending-flows`
carries the pending-flow store for the routes that follow a flow (§4).

### 2. A failure's fields are read through its registry entry

`failureFields` moves from `@entifix/react-controls` into core. Each
registered failure carries `encodeFields`, built where the class is defined
from the class's own schema. `problemOf` and `failureFields` both read it, so
a problem body and a translated error interpolate the same fields from one
encoding path, and a reader of the fields needs no codec of its own.

### 3. The entries are a register, and a walk checks them

`tools/tiers/src/browser-entries.ts` lists the entries a browser may import:
core's `./i18n` and `./failure-guards`, `@entifix/i18n` and its `./routing`,
`@entifix/react-controls/primitives`, `./i18next` and `./catalogs`, and
`@entifix/next-shell/catalogs` and `./confirm-action`. `browser-entries.spec.ts`
walks each one from source, **across package boundaries** through the
`@entifix/source` condition, skips what swc erases (`import type`, an
all-`type` clause) and what loads on demand (`import()`), and fails on the
first value import of `effect` or `@effect/*`, printing the chain. A negative
control proves the walk still finds `effect` in the core root.

A second walk holds every one of them, and `@entifix/next-shell/server`, to
importing no **client barrel's root** — `@entifix/next-shell`,
`@entifix/react-controls`, `@entifix/react-integration` — whose `'use client'`
modules a server page would otherwise ship. A negative control proves the
next-shell root still reaches one.

Reachability is stricter than tree-shaking on purpose: the answer does not
depend on what a given bundler can prove about a barrel.

### 4. The push channel is not a browser entry

`@entifix/react-integration/event-source` decodes each frame through core's
message registry — the same codec the bus uses. An Effect-free parser beside
it would be a second codec that drifts from the first. A host mounts the push
channel and the pending-flow store only on the routes that follow a flow,
through `@entifix/next-shell/pending-flows`, which keeps the back-office shell
off those routes and is not in the register.

## Consequences

- A storefront page that imports only registered entries ships no `effect`
  and no back-office component. A route that follows a flow still ships
  `effect`, and a host budgets it as such.
- A host keeps the same discipline for its own packages: a page imports the
  module for its route, not a barrel of every route, or each page ships every
  other page's client components.
- `failureFields` is imported from `@entifix/core` or
  `@entifix/core/failure-guards`; `@entifix/react-controls` no longer exports
  it. That is a breaking change, released as a minor on `0.x`.
- A new browser-facing import from the core root fails the walk, not a
  consumer's bundle budget months later.

## Rejected

- **Declaring `sideEffects`.** `false` lets a bundler drop the modules that
  register failures and messages, which empties the registries with no error.
  An explicit list keeps those modules, and they import `effect`, so it would
  drop nothing that matters.
- **An Effect-free frame parser for the push channel.** See §4.
