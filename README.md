# entifix

An entity framework for TypeScript: you describe an entity once, and the same
description drives the repository that stores it, the route that serves it, the
table that lists it and the form that edits it.

It ships the entity system **and** the shells that serve and render it. A
framework that describes entities but leaves you to write the route has handed
over the smaller half.

> **Status — `0.1.0`, and honest about it.** entifix was extracted from a
> marketplace that had been driving it for a year, so the code is exercised; what
> is new is the packaging. The API is `0.x`: breaking changes ride the minor, so
> `0.1.x` is patches and `0.2.0` is the breaking channel.

## The first thing you have to write

⚠️ **Every adopter writes the i18n type augmentation, before anything renders.**
TypeScript permits exactly one `declare module 'i18next'` per compilation, so the
framework cannot ship it — a second declaration is `TS2717`. Each package owns
its own catalogs and namespaces; what you compose is the _type_ gate:

```ts
// src/i18n.ts — one module in your application, imported by every entry point
import { defineCatalogs } from '@entifix/i18n';
import { shellCatalogs, type ShellResources } from '@entifix/next-shell';
import { controlsCatalogs, type ControlsResources } from '@entifix/react-controls';

import { appCatalogs, type AppResources } from './catalogs';

// The one typed-key shape, composed here because only a host can compose it.
export type Resources = ControlsResources & ShellResources & AppResources;

// Load-bearing though it imports nothing: a `declare module` resolves from this
// file's directory, so `i18next` must be a dependency of your application.
import type {} from 'i18next';

declare module 'i18next' {
  interface CustomTypeOptions {
    // `controls`, not your own namespace: the framework's components call
    // `useT()` without one, and any other default renders `form.save` as-is.
    defaultNS: 'controls';
    resources: Resources;
  }
}

defineCatalogs({
  resources: {
    es: { ...controlsCatalogs.es, ...shellCatalogs.es, ...appCatalogs.es },
    en: { ...controlsCatalogs.en, ...shellCatalogs.en, ...appCatalogs.en },
  },
  namespaces: ['controls', 'shell', 'app'],
  defaultNS: 'controls',
  // The locales you ship, in switcher order, and the one a visitor falls back
  // to. entifix assumes none: declare nothing and you speak English alone.
  locales: ['es', 'en'],
  defaultLocale: 'es',
});
```

**Format as a region does, without a locale per region.** `formattingLocales`,
on `defineLocales` or beside the two fields above, names the tag `Intl` gets:
`{ es: 'es-GT' }` shows `64.99` where `es` shows `64,99`, and `MoneyInput` and
every scaled input read what was typed the same way. Catalogs and URLs keep
`es`. Formatting of your own asks `formattingLocale(locale)`.

**Declare your locales, and narrow the type.** The two fields above are
`defineLocales` from `@entifix/core`, called for you. A Next middleware is
bundled apart and never loads this module, so call `defineLocales` from a module
it imports too. Narrowing `Locale` from any string to yours makes a typo in a
`localeHref` a compile error:

```ts
declare module '@entifix/core' {
  interface LocaleRegister {
    locale: 'es' | 'en';
  }
}
```

Each package ships the copy for what _it_ renders — `controls` with the agnostic
entity UI, `shell` with the chrome — and exports both the catalogs and their
type. Your own namespaces merge in beside them. Binding `CustomTypeOptions` to
that shape is what makes `t('controls:table.acions')` a compile error rather
than a blank string at runtime.

⚠️ **Install it once per bundle, not once per application.** A Next app's server
and client are separate bundles with separate module state: call it from your
root layout _and_ from your client provider. Installing only from the provider
leaves every server render throwing `No i18n catalogs are installed`, and no unit
test can see it.

## The tiers, and what you are allowed to install

Six tiers. A package depends only on its own tier or below — on its own tier only
through an edge the register declares — and, the rule that actually matters,
never hard-depends on a capability its tier is supposed to be
adoptable without.

| Tier |               | Packages                                                                                                         |
| ---- | ------------- | ---------------------------------------------------------------------------------------------------------------- |
| T0   | standalone    | `style` · `docs` · `tooling`                                                                                     |
| T1   | entity        | `core` · `business`                                                                                              |
| T2   | adapters      | `mongo` · `sql` · `static` · `redis` · `amqp` · `rest` · `transactions` · `jwt` · `zitadel` · `posthog` · `i18n` |
| T3   | ui            | `react-controls` · `react-integration`                                                                           |
| T4   | app framework | `authz` · `service-shell` · `next-shell` · `next-i18n`                                                           |
| T5   | testing       | `testing-unit` · `testing-e2e` · `testing-auth`                                                                  |

So a table does not arrive with i18next and a Spanish catalog attached, and a
Mongo repository does not arrive with a saga engine. Where a package _can_ use an
optional capability, it is an optional peer reached through a subpath —
`@entifix/react-controls/i18next`, `@entifix/mongo/transactions`.

The reasoning, and the invariant that fails the build, is
[ADR 0001](docs/adr/0001-the-tier-contract-and-the-host-seam.md).

## What a host supplies

entifix reads no file and knows no file format. Five things cross the seam, all
of them **values** rather than paths: your catalogs, your locales, your grant
table, the Layers that verify a real token, and your own copy. TypeScript by default — a
`Record<Role, readonly Permission[]>` makes a typo a compile error — with JSON
accepted through Standard Schema for a host that must configure at runtime.

## Content an entity describes

An entity's metadata says more than how to store and render it:

- **Text in every language you ship.** `@accessor({ type: 'localized' })` holds
  one value with a text per locale — `{ en: 'Tech Lead', es: 'Líder técnico' }`
  — read with `localize(value, locale)`. It is queried one locale at a time
  (`title.en`, in a filter and a sort alike), and the generated form edits every
  locale side by side.
- **Constraints.** `minItems` / `maxItems` on a collection, `notBefore` between
  two dates, and `@entity({ cardinality })` for how many records may exist.
- **Published shapes.** `@entity({ views: { public: { filtering, omit } } })`
  names a narrower shape; `serializeEntityCollection(entity, records, { view })`
  publishes through it, and a member a view omits stays `required` everywhere
  else.
- **A save that names the revision it read.** `@accessor({ type: 'revision' })`
  on a member named `revision` makes an entity's saves checked on every adapter
  that writes: a create never overwrites, an update is one conditional write on
  the revision it read, and a stale one fails `StaleRevision` — `409
staleRevision` over HTTP — instead of silently erasing the first save. An
  entity without the member saves as before.
- **A record's state decides what may be written.** `@entity({ writableWhen,
deletableWhen, readOnlyReasonKey })` names the states a record is saved and
  deleted in: the form renders one outside them read-only and says why, and
  every adapter conditions the write on them, so the service refuses it `409
unavailableInState` in the same statement — never a read and then a write.
- **One check for untyped records.** `validateRecords` holds JSON from a build,
  an import or a seed to all of the above, collecting every problem with its
  path. `@entifix/static` runs it before serving bundled records through the
  ordinary use cases.

## Accessibility

The controls target **WCAG 2.2 AA**
([ADR 0024](docs/adr/0024-wcag-2-2-aa-and-the-gates-that-ratchet-to-it.md)),
and the part a linter can see fails this repository's build: every package and
example that renders runs `eslint-plugin-jsx-a11y`'s strict set at `error`.

Every story is rendered in Chromium and audited by axe against the WCAG 2.2 AA
rules in five cells — each palette, and both scales with the compact density —
by `pnpm nx test-a11y @entifix/react-controls`. A violation fails it. A story
with a known violation is listed in `packages/react/controls/a11y-todo.json`
against the issue that removes it, and is reported instead of failing; the
list can only shrink, because a listed issue that closes fails a daily check.

A screen is held to the same standard by `@entifix/testing-e2e/a11y`: axe
against a committed baseline that can only shrink, and a scripted keyboard walk
for what axe cannot see. Every journey of `example-workspace-e2e` calls both.

The conformance report is [`docs/accessibility/openacr.yaml`](docs/accessibility/openacr.yaml),
in GSA's OpenACR format: every WCAG 2.2 A and AA criterion — what EN 301 549
V4.1.1 rests on — with its level, how it was established, and the axe rules the
gate runs against it. It speaks for what these packages render, never for a
host's own pages or its identity provider's sign-in. It is generated from
`tools/docs/src/openacr/assessment.ts` and checked against the schema by
`pnpm nx test @entifix/docs-check`, which fails when it is out of date.

No lint configuration is published. A host that renders these controls applies
the same rules to its own JSX, with the same component mapping, so that a
`<Button onClick>` is checked as the `<button>` it renders:

```js
// eslint.config.mjs — after any React or Next preset, which ships a
// warn-level subset of these rules that would otherwise win.
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  // …your presets…
  {
    files: ['**/*.tsx', '**/*.jsx'],
    plugins: { 'jsx-a11y': jsxA11y }, // omit if a preset already registers it
    settings: {
      'jsx-a11y': {
        components: {
          Button: 'button',
          ButtonLink: 'a',
          TextInput: 'input',
          Select: 'select',
          Checkbox: 'input',
        },
      },
    },
    rules: {
      ...jsxA11y.flatConfigs.strict.rules,
      // A list of cards keeps `role="list"`: `list-style: none` drops the
      // list role in Safari.
      'jsx-a11y/no-redundant-roles': ['error', { ul: ['list'] }],
    },
  },
];
```

## Examples

Each example is a different cut through the tiers, so together they are the
proof that a tier can be taken without the ones above it
([ADR 0004](docs/adr/0004-the-examples-are-the-composability-proof.md)).

| Example                                   | Tiers                            | Shows                                                                                                                                                                                  |
| ----------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`example-workspace`](examples/workspace) | T0 + T1 + T3, and the Next shell | workspace tabs, the generated table and form, master-detail, a wizard, the command palette, autosaved drafts, theme, density and i18n — with no backend                                |
| [`example-service`](examples/service)     | T0 + T1 + T2 + the service shell | CRUD over Mongo, a saga whose participants all live in one service, a transactional outbox relayed to RabbitMQ, a consumer, readiness probes and OpenTelemetry — with no React         |
| [`example-minimal`](examples/minimal)     | all                              | one entity end to end: a Postgres table through `@entifix/sql`, an Effect service with a served metadata document, a same-origin proxy, and the generated table and form in a Next app |

```sh
pnpm nx dev @entifix/example-workspace          # http://localhost:3200
pnpm nx e2e @entifix/example-workspace-e2e      # the journeys, against a production build
```

`example-workspace` runs entirely in the page over an in-memory repository, so
its journeys need no infrastructure and gate every pull request. Two things it
had to learn, which apply to any Next application:

- ⚠️ **Entity classes cannot live in a Next app's own source.** Turbopack panics
  on a decorated `#field` and webpack does not parse the decorator at all. Put
  them in a package built by SWC with `decoratorVersion: '2022-03'` — the example's
  is [`examples/workspace-domain`](examples/workspace-domain).
- ⚠️ **That package must be `sideEffects: true`.** A `@useCase()` class is never
  imported by name, so a bundler drops it and every declared verb silently
  vanishes from the screens.

`example-service` runs its journeys twice. The **mock** profile boots the real
routes and domain layer over the Mongo and AMQP drivers' fakes and joins the pull
request check; the **live** profile points the same journeys at a running service
over real infrastructure:

```sh
docker compose -f examples/compose.yaml up -d --wait   # Mongo (replica set), RabbitMQ, Postgres
pnpm nx serve @entifix/example-service                 # http://localhost:3300
E2E_PROFILE=live EXAMPLE_SERVICE_URL=http://localhost:3300 \
  pnpm nx e2e @entifix/example-service-e2e
```

The service runs on Node's own type stripping — no bundler — and needs no
configuration service: every setting is an environment variable with a local
default. ⚠️ It guards its routes with `@entifix/testing-auth`, which trusts any
bearer token; a real service provides its own `TokenServiceTag` and
`PolicyDecisionTag` in the same place.

`example-minimal` is the full stack on Postgres. Its journeys need the database,
so they run live only — nightly, and by hand:

```sh
docker compose -f examples/compose.yaml up -d --wait
pnpm nx run @entifix/example-minimal-e2e:e2e-live   # starts the service and the app itself
```

## Four packages ship unexercised

`@entifix/zitadel`, `@entifix/jwt` and `@entifix/posthog` are vendor adapters with
unit tests and no example. They are published because the framework's own shells
use their ports, not because their integrations are demonstrated here.
`@entifix/static` runs the shared repository read contract but has no example
either; its first consumer is a static-export site outside this repository.

## Working on entifix

```sh
pnpm install
pnpm nx run-many -t build          # every package
pnpm nx run-many -t typecheck      # the declaration pass, separately
pnpm nx run-many -t test           # unit tests; packages/* are gated at 100%
pnpm nx run-many -t lint
pnpm nx test @entifix/tiers        # the tier contract, against the tree
pnpm nx test @entifix/docs-check   # links, record headers, supersession
```

### Developing against a consumer

A consumer drives this from its own side with
[`@entifix/swap`](packages/ts/swap/README.md) — its own clone, a commit guard, a
cache input and a restore — and proves a change there before it is released
([ADR 0036](docs/adr/0036-a-consumer-proves-an-entifix-change-before-it-is-released.md)).
Underneath, it runs the sync against that application's checkout:

```sh
ENTIFIX_CONSUMERS=$PWD/../r10c pnpm nx run @entifix/source:dev-sync
```

It builds every package once, then rebuilds each package as you save and copies
what it publishes — the directories in its `files`, `dist` for all but
`@entifix/style`, which ships `src` — plus its `package.json` into the consumer's
installed copies under `node_modules/.pnpm`. A change reaches a running webpack
service or a Next dev server about five seconds after the save. The consumer
keeps installing the published version; its manifests and lockfile never
change. `ENTIFIX_CONSUMERS` takes several paths, separated by `:`.

- **A copy, never a link.** A symlinked package resolves its own dependencies
  from this repository's `node_modules`, which hands the consumer a second
  `effect` and breaks `Context.Service` identity silently. A copy resolves its peers
  from the consumer, exactly as the tarball does.
- **File by file, into the directories already there.** Each changed file is
  written beside its target and renamed over it, and unchanged files are left
  alone. Swapping in a whole new `dist` looked equivalent and was not: a running
  webpack watch stays attached to the directory renamed away and never rebuilds.
  And a write in place would go through pnpm's hard link or clone into its
  content-addressed store, changing the package for every project on the
  machine.
- **Every copy is marked.** Its version becomes `<release>-dev.<timestamp>` and
  its manifest carries an `entifixDevSync` marker naming the commit, so a
  consumer can refuse to commit on top of it. The version is also what webpack's
  persistent cache snapshots a `node_modules` package by, so a restarted build
  does not reuse the release's modules.
- **A new dependency stops the sync.** A copy cannot install anything, so a
  package that gained a dependency the consumer never installed fails loudly.
  Release it, and run `pnpm install` in the consumer.
- **Putting the release back:**
  `ENTIFIX_CONSUMERS=$PWD/../r10c pnpm nx run @entifix/source:dev-sync-reset`.
  It deletes the synced entries and reinstalls without pnpm's optimistic
  shortcut, in a couple of seconds. ⚠️ `pnpm install --force` is **not** a reset:
  with the manifests and lockfile unchanged it answers "Already up to date" and
  leaves every synced copy in place.

⚠️ The consumer's CI tests the version it pins, never the sync. A change that
works locally only because of synced code is unreleased work, not a green build.

## Licence

MIT — see [LICENSE](LICENSE), and
[ADR 0002](docs/adr/0002-entifix-is-mit.md) for what that chose and what it left
open.
