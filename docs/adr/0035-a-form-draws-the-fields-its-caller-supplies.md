# 35. A form draws the fields its caller supplies

- Status: Proposed
- Date: 2026-11-29
- Area: ui
- Read when: a form's fields are business data rather than accessors, such as the characteristics a specification version declares, or about to synthesize an entity class at runtime so that a form can draw it

## Context

`EntityForm` and `useEntityForm` derive their fields from one place: the
accessors of the class they are handed. That covers every record whose shape
is known when the code is written. It does not cover a record whose shape is
data. A host that lets a vendor declare a product's characteristics — a thread
size, a length in millimetres, whether a piece is galvanized — stores those
declarations as rows, and an offering's values against them are a map keyed by
codes no class declares.

Both components already reduce a class to `EntityFieldDescriptor[]` before
they draw or validate anything. A caller had no way to hand them that list.

The tempting alternative is to compile the rows into a class at runtime, with
its `Symbol.metadata` filled in. It works, because the decorators only write
into a plain object, and that is why it is dangerous: it fuses a compile-time
framework to runtime data, and every consumer of a class's metadata — the RSQL
allowlist among them — becomes a reader of whatever the caller stored.

## Decision

### 1. Descriptors are an alternative source, not a second mechanism

- `EntityForm` takes `descriptors?: readonly EntityFieldDescriptor[]`. Given,
  they replace the class-derived descriptors in the field stack and pass the
  same filters, localization and slots. The constructor still names the record:
  its noun, its label and what a clone copies.
- `useEntityForm` takes `{ descriptors, entity? }` in place of
  `{ entityConstructor, entity? }`. Seeding, coercion and validation read the
  list exactly as they read a derived one; `entity` is then a plain value map
  keyed by descriptor `name`, and `fields` still narrows the list.

### 2. `describeField` builds one, and it is never queryable

`describeField(spec)` and `describeFields(specs)` in `@entifix/core` build a
descriptor from what a caller states — name, scalar type, label or label key,
required, readonly, enum values — with the defaults an accessor takes. Only
scalar types are accepted, and `sortable` and `filterable` are always `false`:
a class's descriptors are also its RSQL allowlist, and data never widens what a
query may name.

### 3. entifix learns nothing about where the list came from

There is no specification concept in the framework. A host maps its own rows
to `FieldSpec`s and renders the result.

## Consequences

- A host can render and validate a form of runtime fields with no class of its
  own and no change to the allowlist.
- A supplied field cannot be a relation. A link or a composition still needs an
  accessor, because seeding a link selection reads the class's links.
- A supplied list is keyed on its identity: a caller deriving it from data
  memoizes the derivation.

## Alternatives considered

- **A class synthesized at runtime.** Rejected above.
- **A spec-aware form in entifix.** It would put one host's model of products
  into a framework every host installs.
