# Architecture Decision Records

Short records of significant architectural decisions — the context, the decision,
and its consequences. One file per decision, numbered.

**An ADR's reasoning is immutable; its factual claims are not.** A statement
about how the framework is arranged is corrected in place when it stops being
true. A _decision_ that no longer holds is still superseded by a new record,
never edited away.

Format: [Michael Nygard's ADR template](https://github.com/joelparkerhenderson/architecture-decision-record).

## This collection starts at 0001, and the older records are elsewhere

entifix was extracted from `r10c-technologies/r10c`, which holds 59 records of
its own. They stayed there: they are one connected body, supersessions run
across them, and the reasoning behind a shell is inseparable from the
application it was drawn for.

entifix source does not cite them. Every `ADR NNNN` in this repository names a
record here — `@entifix/docs-check` fails on one that does not, and on any
reference to that repository from source — so a number in a comment never needs
a second collection to make sense. ⚠️ The two collections share the numbers
0001–0007, which is the reason the check reads the number rather than trusting
it ([ADR 0001](0001-the-tier-contract-and-the-host-seam.md) has the history).

## Status lifecycle

**Proposed → Accepted → Superseded.**

- **Accepted** — in effect. The code follows it; a change that contradicts it
  needs a superseding record, not a pull-request comment.
- **Proposed** — decided in full but not yet implemented. A Proposed record
  carries a `## Trigger` section naming what promotes it, so the iteration that
  finally needs the decision inherits the reasoning instead of re-deriving it.
- **Superseded** — replaced. Kept, never deleted, with a link forward.

## Every record carries two headers, and the build checks them

```
- Area: entities | adapters | ui | platform | testing
- Read when: <the symptom that should send a reader here>
```

`- Read when:` names the **symptom**, not the subject. A line naming the subject
gets skipped; one naming the symptom gets read, and that is the whole difference
between an index and a digest. `pnpm nx test @entifix/docs-check` fails on a
record missing either header, or filed under an area that is not in the list.

## Correcting a record

Three tiers. The first two edit in place; only the third uses a new record.

- **Fix** — the record asserts something about the code that is now false.
  Correct it where it stands.
- **Clarify** — the reasoning holds and the wording now misleads. Rewrite in
  place, usually as a dated blockquote beside the original so the change is
  visible rather than silent.
- **Supersede** — the _decision_ no longer holds. A new record, with a
  blockquote in the old one pointing forward and its text kept.

An **Accepted** record gains a header line when it is edited in place —

```
- Revised: <date> by [ADR 00XX](00XX-….md) — <what changed, in one clause>
```

— so `grep -n "Revised:" docs/adr/0*.md` lists every in-place edit ever made.

**Supersession is symmetric**, and it is the rule most easily missed: a record
claiming to supersede another must leave the reciprocal line _on the record it
overrode_. Writing it only forward means a reader who opens the old record sees
`Status: Accepted` and no marker. `@entifix/docs-check` fails the build on a
one-way claim.

## The records

- [0001](0001-the-tier-contract-and-the-host-seam.md) — **The tier contract, and the seam a host configures across.** Read when adding a package, adding a dependency between two, deciding whether something is public API, or about to bake a host's value into framework code.
- [0002](0002-entifix-is-mit.md) — **entifix is MIT, and the trigger that would freeze that choice.** Read when publishing a package, accepting an outside contribution, or wondering whether the licence can still be changed.
- [0003](0003-releasing-without-a-credential.md) — **Releasing without a credential, and the version a commit is allowed to cut.** Read when cutting a release, wondering why the release workflow cannot be renamed, or why a merge did not publish anything.
- [0004](0004-the-examples-are-the-composability-proof.md) — **The examples are the composability proof, and one of them gates every pull request.** Read when adding an example or an e2e journey, putting an entity class inside a Next application, or a `@useCase()` verb never appears on screen.
- [0005](0005-content-an-entity-describes.md) — **Content an entity describes.** Read when declaring locales, holding text in several languages, writing a validation rule a consumer keeps repeating, publishing an entity narrower than it is stored, serving records that arrive as JSON, or about to write a second in-memory filter.
- [0006](0006-the-public-contract-is-entities-use-cases-and-ports.md) — **A package's public contract is entities, use cases and ports.** Read when adding an export to a `.` entry, adding an option that takes an adapter's product, or a consumer cannot ban a mechanism because it shares an entry point with a contract.
- [0007](0007-the-host-supplies-the-role-ladder.md) — **The host supplies the role ladder; the screen taxonomy is entifix's.** Read when adding a role, changing who may assign whom, building a second host on `@entifix/authz`, or about to add a fifth screen type.
- [0008](0008-an-entity-can-declare-a-hierarchy.md) — **An entity can declare a hierarchy.** Read when an entity's records nest under one another, building breadcrumbs or a tree from records, or about to write a recursive query.
- [0009](0009-a-unit-of-work-the-outbox-inbox-and-command-claim-join.md) — **A unit of work the outbox, inbox and command claim join.** Read when a write has to announce itself on the bus, a consumer has to fold a message exactly once, or a participant has to answer a redelivered command — and you are about to open a driver session by hand.
- [0010](0010-entity-routes-are-derived-and-the-repository-comes-from-context.md) — **Entity routes are derived, and the repository comes from context.** Read when writing a list, read, create, update or delete route for an entity, a route's links name a verb that answers `404`, or a route builds its own repository.
- [0011](0011-like-ignores-accents.md) — **`like` ignores accents.** Read when a search for `cafe` does not find `Café`, writing a filter translator for a new engine, or about to add a collation, a text index or a second "search" operator.
- [0012](0012-facet-counts-are-a-port-of-their-own.md) — **Facet counts are a port of their own.** Read when a listing has to show how many records each filter choice would keep, adding a count or an aggregation to a store, or about to put counts on `EntityPage` or a method on `EntityRepository`.
- [0013](0013-failures-are-typed-values-decided-at-the-shell.md) — **Failures are typed values with a family and a category, and the shell decides what they mean.** Read when adding a refusal or an error type, mapping a failure to an HTTP status, writing an error body by hand, catching an adapter's error with `instanceof`, deciding whether a bus message is poison, or about to call `Effect.log*` from a package that is not a shell.
- [0014](0014-retry-once-at-the-layer-above-under-a-budget.md) — **Retry once, at the layer directly above the failure, under a budget and a deadline.** Read when adding a retry, a backoff or a `Schedule` to a call, sizing a queue's `maxAttempts`, an outage gets worse when its dependency comes back, a request keeps working after its caller gave up, or about to retry inside a bus consumer.
- [0015](0015-composed-flows-and-use-case-resolution.md) — **Composed flows and use-case resolution: fragments, a pinned routing slip, ordered predicates over a verified context.** Read when adding a step to a multi-step flow, letting a module contribute to a flow it does not own, choosing an implementation from who is calling, narrowing a read to its caller, or about to write a `SagaDefinition` or a `scope` callback.
- [0016](0016-a-flow-engine-port-and-a-durable-workflow-adapter.md) — **A flow engine port, and a durable workflow adapter that interprets the pinned slip.** Read when running a multi-step flow, deciding where a flow survives its process dying, adding a wait, a child flow or a join to a flow, bumping the `effect` pin, or about to import `effect/workflow` or `effect/cluster`.
- [0017](0017-circuit-breaker-and-bulkhead-ports.md) — **Circuit breaker and bulkhead ports, with per-process engines.** Read when a failing dependency drags down its callers, a consumer quarantines messages during an outage, sizing how many concurrent calls a participant may take, or about to write a breaker or a semaphore by hand.
- [0018](0018-one-outbox-ordered-per-aggregate.md) — **One outbox for every domain event, ordered per aggregate.** Read when emitting a domain event from a write, consuming an event that may arrive out of order, an event stuck at the head of the outbox delays unrelated ones, writing an outbox on a new engine, or about to reach for change data capture.
- [0019](0019-the-envelope-is-a-schema-codec-over-an-open-message-registry.md) — **The envelope is a Schema codec over an open message registry.** Read when reading or writing an envelope on HTTP, the bus or the stream, adding a message type or a domain event, deciding who may receive a message, or about to cast a parsed body to its type.
- [0020](0020-endpoints-are-descriptors-and-the-shell-builds-an-httpapi.md) — **Endpoints are Schema descriptors, and the service shell builds an HttpApi.** Read when adding a route to a service, guarding one, writing an error body or a status by hand, building a link to a verb, a client decoding an error by its status, or about to import `effect/http` or `effect/http-api` outside the service shell.
- [0021](0021-server-push-and-the-multiplexed-channel.md) — **Server push is a port, served over one multiplexed stream per tab.** Read when pushing anything from a service to a browser, opening a second `EventSource` in one tab, a stream dies when its token expires, a fleet restart makes every browser reconnect at once, deciding who may receive a pushed event, or about to add a control endpoint or a WebSocket beside the stream.
- [0022](0022-two-settle-modes-and-the-pending-flow-store.md) — **One mutation API, two settle modes, and a pending-flow store.** Read when a write answers `202`, building an optimistic update, a pending state has to survive a reload, a flow's failure has to reach the user, showing money as taken before it is, or about to poll a status route from the browser.
- [0023](0023-change-validation-and-the-cache-it-may-trust.md) — **Change Validation, and what may trust the cache it carries.** Read when a CI job is slow because it rebuilds what another job built, adding a job or a check to `change_validation.yml`, a check passed without running, the Actions cache is near its 10 GB, or about to restore `.nx/cache` between runners.
- [0024](0024-wcag-2-2-aa-and-the-gates-that-ratchet-to-it.md) — **WCAG 2.2 AA is the target, and the gates ratchet toward it.** Read when a control fails an accessibility check, adding a component or a story, a story renders blank while `build-storybook` stays green, writing an e2e journey that a screen-level check should cover, or about to add an axe rule exception, a jsx-a11y suppression or a `'todo'` entry.
- [0025](0025-the-token-contract.md) — **The token contract: contrast pairs, control borders, target size, and names that cannot collide.** Read when adding or changing a palette or a preset, a host registers a runtime `ThemePalette`, a control is hard to see at rest or when focused, a menu item or option shows no active state, a target is under 24px at compact density, a dialog or palette renders a few pixels wide, or about to write a Tailwind arbitrary value or a colour literal.
- [0026](0026-actions-hierarchy-overflow-and-destructive-verbs.md) — **Actions: one primary, an overflow, and a destructive verb that declares how it is undone.** Read when adding a verb to an entity, a screen shows a row of equal-weight buttons, a delete or cancel happens in one click, "New" appears where nothing can be created, a toolbar or bulk verb acts on every matching row, a Server Action needs a confirmation without JavaScript, or about to add a keyboard shortcut.
- [0027](0027-the-table-evolves-natively.md) — **The table evolves natively: header sort, container pivot, live counts, and no table engine yet.** Read when a list shows cards inside a wide workspace pane or a cramped table in a narrow one, a screen reader cannot tell how a list is sorted or how many rows a filter kept, a table's horizontal scroll cannot be reached by keyboard, choosing between `table` and `grid` semantics, or about to add `@tanstack/react-table` or another table engine.
- [0028](0028-states-an-organism-must-render.md) — **The states an organism must render, and what each one shows, announces and offers.** Read when a list or form shows "Could not load records" with no way forward, an empty list looks the same as a filtered-out one, a save gives no sign it happened, focus lands on `<body>` after a write, a failure toast has no action, live updates stop with nothing on screen, a 403 or a missing organization renders a dead end, or about to write a `<p role="alert">` inside an organism.
- [0029](0029-a-verb-declares-the-states-it-is-legal-from.md) — **A verb declares the states it is legal from, and a surface hides the rest.** Read when a record's form offers a Save its service always refuses, a released or closed record still renders editable inputs, a hand-written status check refuses an update or a delete, a record's form offers every verb whatever its status, a button that applies to one status sits beside three that apply to others, a verb the record has moved past is still clickable, focus falls to `<body>` after a verb runs, or about to disable a button with a tooltip explaining why it does not apply.
- [0030](0030-a-reference-names-its-target-through-the-owners-read-port.md) — **A reference names its target through the owner's read port, and a record names itself.** Read when a list, a form, a confirm dialog or a breadcrumb shows `product-offering-10` or a UUID where a person needs a name, a member holds another entity's id and cannot be a `link` because the target lives in another store, a list needs a column whose value lives in another entity (a price, a stock level, a picture), a record page needs the records that point at it, or about to add another "first filled-in member" guess at what a record is called.
- [0031](0031-entifix-docs-carries-the-records-and-a-docs-engine-reads-any-repositorys.md) — **`@entifix/docs` carries the records, and a docs engine reads any repository's.** _(Proposed)_ Read when a site shows entifix's decision records from a clone or a copy rather than from what is installed, a record parser is about to be written a second time, a docs page is about to be built by hand that a record, a use case or a package already describes, choosing between `fumadocs-ui` and a shell on `@entifix/react-controls`, or a fumadocs upgrade arrives
- [0032](0032-a-save-names-the-revision-it-read.md) — **A save names the revision it read.** Read when two people edit one record and the second save silently erases the first, a save answers `409 staleRevision`, an update arrives without a `revision`, a form or an autosaved draft has to keep what a record looked like when it was read, writing a verb or a host cell that changes a record a form may also be editing, or about to make a member `hidden` or `readonly` so that it stays off a form
- [0033](0033-a-search-ranks-by-relevance.md) — **A search ranks by relevance.** _(Proposed)_ Read when a search answers in name order and the best match sits on page two, choosing how a list sorts while a term is typed, or about to add a text index or a search engine to rank results
- [0034](0034-a-member-can-be-unique-within-its-store.md) — **A member can be unique within its store.** _(Proposed)_ Read when a create answers `409 staleRevision` although nobody else saved first, two records hold a code a person types and should never share, a save is refused because "this already exists" and the form does not say which field, or about to check a value's uniqueness by reading before writing
- [0035](0035-a-form-draws-the-fields-its-caller-supplies.md) — **A form draws the fields its caller supplies.** _(Proposed)_ Read when a form's fields are business data rather than accessors, such as the characteristics a specification version declares, or about to synthesize an entity class at runtime so that a form can draw it
- [0036](0036-a-consumer-proves-an-entifix-change-before-it-is-released.md) — **A consumer proves an entifix change before it is released.** Read when a consumer needs an entifix change, about to release entifix so that a consumer can try something, setting a new consumer up against a local entifix, or copying the swap scripts from one consumer into another
- [0037](0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md) — **A sheet import is a record, and a row is one unit.** Read when a host loads records from a spreadsheet, a third importer is about to copy the header matching, the claimed-row loop or the upload wizard from another, a resubmitted sheet writes a row twice or refuses its own rows as duplicates, or a template downloaded in one locale will not read back in another
- [0038](0038-browser-entries-reach-no-effect.md) — **Browser entries reach no `effect`.** Read when a host's first page load ships `effect` or back-office components although nothing on the page uses them, a component a browser imports needs a value from `@entifix/core`, a server page or layout imports from an entifix package root, adding a subpath export, or about to declare `sideEffects` on an entifix package
- [0039](0039-an-acting-session-is-marked-and-the-host-decides-what-it-means.md) — **An acting session is marked, and the host decides what the mark means.** Read when a host lets someone act for an organization they are not a member of, a policy has to decide on something other than the caller's roles, a request has to be traced back to an audited act, or about to put a marker in `attributes` and wonder why no service ever sees it
- [0040](0040-grants-resolved-per-request.md) — **A host may resolve grants per request, and the policy still decides by lookup.** Read when an organization defines roles of its own, a permission has to reach a principal that no token or static grant table can name, wiring `PrincipalGrantsTag`, or about to make `PolicyDecision.decide` asynchronous
