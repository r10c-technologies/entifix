export type MetaAccessorKind = 'getter' | 'setter';

/**
 * The kinds of value an accessor can hold, as far as generic UI and adapters
 * care. It is deliberately a presentation/behaviour taxonomy rather than a
 * TypeScript mirror: `id` and `enum` are strings at runtime but are rendered,
 * sorted and filtered differently.
 *
 * `revision` is a number the store owns: the version of the record a save read
 * (ADR 0032). It travels in the body, and presents as nothing.
 *
 * `localized` holds a text per locale (`LocalizedText`). It is queried only
 * through one locale at a time — `name.en` — never as the whole object.
 */
export const MetaAccessorTypes = [
  'string',
  'number',
  'boolean',
  'date',
  'enum',
  'id',
  'link',
  'linkCollection',
  'composition',
  'scalarCollection',
  'localized',
  'revision',
] as const;
export type MetaAccessorType = (typeof MetaAccessorTypes)[number];

/**
 * The class whose accessors describe one row of a `composition` member.
 *
 * Deliberately not `EntityConstructor`: a child of a composition is a **value**,
 * not an entity. It has no identity of its own, is never addressed apart from
 * the master that holds it, and therefore has no `id` for `Entity` to require.
 * What it does have is `@accessor()` metadata, which is written to its own
 * class's `Symbol.metadata` bag independently of `@entity()` — so a child is
 * described by its accessors and by nothing else.
 *
 * ⚠️ It is a **shape declaration, not a runtime constructor contract.** Children
 * arrive off the wire as plain objects — the serializer walks `instanceof
 * EntityLink`, not the declared type, so an embedded array passes straight
 * through — and an autosaved draft may hold nothing that does not survive a
 * JSON round trip anyway. Nothing may branch on `instanceof` against this constructor.
 */
export type ChildConstructor<TChild extends object = object> = new (
  // Mirrors `EntityConstructor`: the arguments are the child's business, only
  // the class identity matters here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ...args: any[]
) => TChild;

/**
 * The wire shape a relation takes: the target's foreign key, or the whole
 * target inlined. Declared here rather than next to `EntityLink` because it is
 * metadata about a member, not state of a link instance.
 */
export const EntityLinkSerializations = ['id', 'embedded'] as const;
export type EntityLinkSerialization = (typeof EntityLinkSerializations)[number];

export interface MetaAccessorOptions {
  alias?: string;
  type?: MetaAccessorType;
  readonly?: boolean;
  hidden?: boolean;
  /** Member must hold a value. Drives form validation; defaults to optional. */
  required?: boolean;
  /** Human label for UI. Falls back to a humanized `name`. */
  label?: string;
  /**
   * Translation key for the label, resolved by the presentation layer. Takes
   * precedence over `label`, which stays as the untranslated fallback for a
   * member that has no catalog entry yet.
   *
   * Keys mirror the entity's own `@entity({ key })`, so they are derivable
   * rather than invented: `entity:product-specification.fields.code`.
   */
  labelKey?: string;
  /** Opt in/out of sorting controls. Defaults per `type`. */
  sortable?: boolean;
  /** Opt in/out of filtering controls. Defaults per `type`. */
  filterable?: boolean;
  /** Default position among the entity's members; ties keep declaration order. */
  order?: number;
  /** Allowed values when `type` is `enum` — drives the filter value control. */
  enumValues?: readonly string[];
  /**
   * Catalog prefix for those values; a value's label is `${enumLabelKey}.${value}`.
   * Explicit rather than derived from `labelKey`, so a member whose values are
   * shared with another member can point both at one vocabulary.
   */
  enumLabelKey?: string;
  /**
   * The noun a `composition`'s count is read in where its rows cannot be shown
   * — a list cell: a catalog key with plural forms, called with `count`
   * (`'{{count}} receipt'` / `'{{count}} receipts'`). Without one the cell
   * shows the bare count, never a table's own word for a row. Legal only on a
   * `composition`.
   */
  countLabelKey?: string;
  /**
   * Where a screen draws this member, without touching what travels: unlike
   * {@link hidden}, the member still serializes both ways.
   *
   * - `'none'` — never drawn: no field in a form or a detail, no column in a
   *   table. For a member a record carries for the machine — a storage key, a
   *   digest, an id another member already names.
   * - `'whenSet'` — drawn while it holds a value; a detail being read leaves it
   *   out while it is empty, rather than printing a dash. For a member a
   *   record's later states fill in (a guide once dispatched, a refusal once
   *   refused). A form being edited still offers it.
   *
   * Undeclared, a member is always drawn. Presentation only.
   */
  display?: MemberDisplay;
  /**
   * The unit this `number` member counts in, which a screen prints beside it in
   * the reader's locale: `'percent'` reads `12 %`, `'byte'` reads `57,8 kB`,
   * scaled to the largest unit that keeps it above one. With a fixed
   * {@link scaled} scale, the scaled decimal is what carries the unit — a rate
   * in basis points is `{ scaled: { scale: 2 }, unit: 'percent' }`. Legal only
   * on a `number`. Presentation only.
   */
  unit?: MemberUnit;
  /**
   * The tone each value reads in where it is shown as a status: `success`,
   * `warning`, `danger`, `info` or `neutral`. Legal only on an `enum` member,
   * and every key must be one of its {@link enumValues}; a value left out reads
   * `neutral`. Declared, a screen shows the value as a tag in that tone beside
   * its words; undeclared, the value stays plain text — not every enum is a
   * status. Presentation only.
   */
  enumTones?: Readonly<Record<string, EnumTone>>;
  /** Property of a `link` target used as its display label. Default `name`. */
  linkLabelProperty?: string;
  /**
   * Property of a `link` target a picker searches on. Defaults to
   * {@link linkLabelProperty} — you search for what you read. It must be
   * `filterable` on the target entity, since member metadata is also the
   * server-side filter allowlist.
   */
  linkSearchProperty?: string;
  /**
   * How a `link` travels when its owner is serialized: as the target's scalar
   * foreign key (`id`, the default) or with the whole target inlined
   * (`embedded`). The serializer decides per *link instance* — it inlines
   * whatever `isLoaded` — so without this the shape a write takes would depend
   * on whether the form happened to hold the target. Declaring it on the entity
   * makes the wire shape a property of the relation instead of an accident of
   * the UI.
   */
  linkSerialization?: EntityLinkSerialization;
  /**
   * The class describing one row of a `composition` member — the child's own
   * `@accessor()` metadata is what a detail grid renders its columns from.
   *
   * A **thunk**, because a child module and the entity that owns it are usually
   * declared in the same package and a direct reference makes the decorator's
   * evaluation order load-bearing. Deferring the read to first use removes the
   * ordering question entirely, which is the same reason a to-one relation's
   * target is reached through a resolver rather than an import.
   *
   * Meaningless on any other type. There is no inference fallback: an empty
   * array cannot be told apart from an empty `string[]` at runtime, so a
   * collection must be declared.
   */
  childType?: () => ChildConstructor;
  /**
   * Reset this member when the record is copied.
   *
   * It lives on the **accessor**, not on a use case's descriptor, and that is a
   * decision already made: `UseCaseDescriptor` is closed against per-verb
   * payloads, and this is the exact case, because a descriptor that
   * grows a field per verb ends up a union of every verb's arguments. Which
   * members a copy must not carry is a property of the *member* — a unique
   * code, an audit stamp, a sequence number — and it is the same answer however
   * the copy is triggered.
   *
   * The identity member is always reset and needs no flag.
   */
  resetOnClone?: boolean;
  /**
   * No two records of the store may hold the same value — a code a person
   * types, a vendor's own SKU. The **store** enforces it, not a read before
   * the write: a check-then-insert loses to the request racing it, and an
   * index does not. A collision answers `DuplicateKey` naming this member,
   * which a form shows on the field.
   *
   * An absent value is never a collision, so an optional unique member may be
   * left empty on any number of records. Legal on a `string`, `id` or `number`
   * member only; describing the entity fails otherwise. Implies `resetOnClone`:
   * a copy that kept the value could never be saved.
   */
  unique?: boolean;
  /**
   * The fewest values a collection member may hold — `1` for "not empty". Only
   * meaningful on a collection type (`scalarCollection`, `linkCollection`,
   * `composition`); declaring it elsewhere fails when the entity is described.
   *
   * Distinct from {@link required}: on a collection `required` already means
   * "at least one", and a `minItems` of two is a fact `required` cannot state.
   */
  minItems?: number;
  /** The most values a collection member may hold. Collection types only. */
  maxItems?: number;
  /**
   * Another `date` member this one may not precede — a period's `end` declares
   * `notBefore: 'start'`. Checked only when both hold a value. Both members must
   * be `date`s, or describing the entity fails.
   */
  notBefore?: string;
  /**
   * This member holds the id of the record's **parent**, another record of
   * the same entity — so the entity forms a tree. At most one member per
   * entity, and it must be an `id` or a `string`; describing the entity fails
   * otherwise.
   *
   * An id rather than a `link` on purpose. A tree is always built from the
   * whole set of its records ({@link buildTree}), never by resolving one parent
   * at a time, so a link's lazy resolution would be a fetch per node that
   * nothing needs. Absent means a root.
   */
  parent?: boolean;
  /**
   * This `id` or `string` member holds the id of a record of another entity —
   * or this `scalarCollection` holds a list of them, one id per element —
   * named by the `domain:key` pair that entity's `@entity({ domain, key })`
   * declares — so the declaring package imports nothing of the target's. A
   * screen reads the target's name in its place through the host's
   * `ReferenceLabelsTag` registry, rather than showing the key.
   *
   * Not a `link` on purpose: the target may live in another store, and a
   * `link` invites the storage-layer join that would couple the two, while its
   * accessor would import the target's class across a domain boundary.
   * Presentation and resolution only — to validation, queries, serialization
   * and every adapter the member is still its id.
   */
  references?: MemberReference;
  /**
   * This `number` member is an amount of money, and how to read it: its
   * currency, fixed or held by another member of the same record, and whether
   * the number counts the currency's minor units (cents) or its major ones.
   * Presentation only — the member is still a number to validation, queries
   * and every adapter — so a table prints `Q64,99` rather than `6499`, and a
   * form edits the major amount and writes back the stored one.
   */
  money?: MoneyFormat;
  /**
   * This `number` member is an integer counting a fraction of a whole —
   * `3500` for 3.5 at scale 3 — and how many decimals that is: fixed, or
   * decided by the unit another member of the same record holds. Presentation
   * only — the member is still that integer to validation, queries and every
   * adapter — so a table prints `3,5 m` rather than `3500`, and a form edits
   * the decimal and writes back the integer.
   */
  scaled?: ScaledFormat;
  /**
   * The narrowest this member's column reads at, in `rem`. A table whose
   * visible columns no longer fit side by side becomes a list of cards, so the
   * sum of these is where it switches. Undeclared, the member's type decides.
   * Presentation only.
   */
  minWidth?: number;
  /**
   * The part this member plays on a record's card: its `title` — the heading
   * that links to the record — a `subtitle` under it, a `badge`, a line of
   * `meta`, or `hidden` from the card. Undeclared, the record's first
   * filled-in member is the title, an id is hidden, the first enum is the
   * badge and up to three more members are meta. Presentation only.
   */
  card?: CardRole;
  /**
   * What the member holds about the person filling it in, as an HTML autofill
   * token — `email`, `given-name`, `tel`, `street-address` — so a browser can
   * fill it and assistive tech can say what it is for (WCAG 1.3.5).
   * Presentation only.
   */
  autocomplete?: string;
}

/**
 * The tone an enum value reads in as a status. Words always go beside it — a
 * tone never carries a meaning alone.
 */
export const EnumTones = [
  'success',
  'warning',
  'danger',
  'info',
  'neutral',
] as const;
export type EnumTone = (typeof EnumTones)[number];

/** The entity a reference member points at, as `domain:key`. */
export interface MemberReference {
  readonly entity: string;
}

/** The part a member plays on a record's card. */
export const MemberDisplays = ['none', 'whenSet'] as const;
export type MemberDisplay = (typeof MemberDisplays)[number];

export const MemberUnits = ['percent', 'byte'] as const;
export type MemberUnit = (typeof MemberUnits)[number];

export type CardRole = 'title' | 'subtitle' | 'badge' | 'meta' | 'hidden';

/**
 * How a `number` member reads as money: `currency` fixed, or
 * `currencyMember` naming the record's own ISO 4217 code member; `unit`
 * whether the stored number counts minor units (`6499` for 64.99) or major.
 */
export type MoneyFormat = { readonly unit: 'minor' | 'major' } & (
  | { readonly currency: string; readonly currencyMember?: never }
  | { readonly currencyMember: string; readonly currency?: never }
);

/**
 * How a `number` member reads as a scaled integer: `scale` fixed, or
 * `unitMember` naming the record's own unit member, with the scale of each
 * unit in `units`. A unit is printed as its code, or as
 * `<unitLabelKey>.<code>` from the host's catalog when that is declared.
 */
export type ScaledFormat =
  | {
      readonly scale: number;
      readonly unitMember?: never;
      readonly units?: never;
      readonly unitLabelKey?: never;
    }
  | {
      readonly unitMember: string;
      readonly units: Readonly<Record<string, number>>;
      readonly unitLabelKey?: string;
      readonly scale?: never;
    };

export class MetaAccessor {
  //#region Properties

  readonly name: string | symbol;
  readonly kind: MetaAccessorKind;
  readonly alias?: string;
  readonly type?: MetaAccessorType;
  readonly readonly?: boolean;
  readonly hidden?: boolean;
  readonly required?: boolean;
  readonly label?: string;
  readonly labelKey?: string;
  readonly sortable?: boolean;
  readonly filterable?: boolean;
  readonly order?: number;
  readonly enumValues?: readonly string[];
  readonly enumLabelKey?: string;
  readonly countLabelKey?: string;
  readonly display?: MemberDisplay;
  readonly unit?: MemberUnit;
  readonly enumTones?: Readonly<Record<string, EnumTone>>;
  readonly linkLabelProperty?: string;
  readonly linkSearchProperty?: string;
  readonly linkSerialization?: EntityLinkSerialization;
  readonly childType?: () => ChildConstructor;
  readonly resetOnClone?: boolean;
  readonly unique?: boolean;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly notBefore?: string;
  readonly parent?: boolean;
  readonly references?: MemberReference;
  readonly money?: MoneyFormat;
  readonly scaled?: ScaledFormat;
  readonly minWidth?: number;
  readonly card?: CardRole;
  readonly autocomplete?: string;

  //#endregion

  //#region Constructors
  constructor(
    name: string | symbol,
    kind: MetaAccessorKind,
    options?: MetaAccessorOptions,
  ) {
    this.name = name;
    this.kind = kind;
    this.alias = options?.alias;
    this.type = options?.type;
    this.readonly = options?.readonly;
    this.hidden = options?.hidden;
    this.required = options?.required;
    this.label = options?.label;
    this.labelKey = options?.labelKey;
    this.sortable = options?.sortable;
    this.filterable = options?.filterable;
    this.order = options?.order;
    this.enumValues = options?.enumValues;
    this.enumLabelKey = options?.enumLabelKey;
    this.countLabelKey = options?.countLabelKey;
    this.display = options?.display;
    this.unit = options?.unit;
    this.enumTones = options?.enumTones;
    this.linkLabelProperty = options?.linkLabelProperty;
    this.linkSearchProperty = options?.linkSearchProperty;
    this.linkSerialization = options?.linkSerialization;
    this.childType = options?.childType;
    this.resetOnClone = options?.resetOnClone;
    this.unique = options?.unique;
    this.minItems = options?.minItems;
    this.maxItems = options?.maxItems;
    this.notBefore = options?.notBefore;
    this.parent = options?.parent;
    this.references = options?.references;
    this.money = options?.money;
    this.scaled = options?.scaled;
    this.minWidth = options?.minWidth;
    this.card = options?.card;
    this.autocomplete = options?.autocomplete;
  }
  //#endregion

  //#region Methods
  //#endregion

  //#region Accessors
  //#endregion
}
