import { MAX_SCALE } from '../../i18n/scaled-number.js';
import { extractMetaAccessors, findMetaEntity } from '../helpers/index.js';
import { EntityCollectionLink } from '../links/entity-collection-link/index.js';
import { EntityLink } from '../links/entity-link/index.js';
import { assertBounds } from '../meta-entities/bounds.js';
import {
  type CardRole,
  type ChildConstructor,
  type EntityLinkSerialization,
  type EnumTone,
  EnumTones,
  type MemberDisplay,
  type MemberReference,
  type MemberUnit,
  MetaAccessor,
  MetaAccessorType,
  type MoneyFormat,
  type ScaledFormat,
} from '../meta-entities/meta-accessor/index.js';

/**
 * A displayable member of an entity, resolved from its accessor metadata. This
 * is the contract generic UI builds itself from — a table's columns today, a
 * form's fields later — so it stays framework-free and lives next to the
 * metadata it derives from.
 */
export interface EntityFieldDescriptor {
  /** Accessor name. The stable identity used by preferences and slots. */
  name: string;
  /** Wire/property key: `alias ?? name`. */
  key: string;
  label: string;
  /**
   * Catalog key for {@link label}, when the entity declared one. Resolution is
   * the presentation layer's job — core has no locale and no catalogs, and the
   * same descriptor feeds the server-side filter allowlist, where a translated
   * label would be meaningless.
   */
  labelKey?: string;
  type: MetaAccessorType;
  sortable: boolean;
  filterable: boolean;
  order: number;
  /** Cannot be written back. A form shows it but disables its input. */
  readonly: boolean;
  /** Must hold a value. A form rejects submit while it is empty. */
  required: boolean;
  enumValues?: readonly string[];
  /** Catalog prefix for {@link enumValues}; a value reads as `${enumLabelKey}.${value}`. */
  enumLabelKey?: string;
  /** Catalog key, with plural forms, a `composition`'s count reads in. */
  countLabelKey?: string;
  /** The tone each value reads in as a status, when the member declares them. */
  enumTones?: Readonly<Record<string, EnumTone>>;
  /** Property of a `link` target used as its display label. */
  linkLabelProperty: string;
  /** Property of a `link` target a picker searches on. Defaults to the label. */
  linkSearchProperty: string;
  /** Whether a `link` writes back its foreign key or the inlined target. */
  linkSerialization: EntityLinkSerialization;
  /**
   * The class describing one row of a `composition` member, resolved from the
   * accessor's thunk. Absent on every other type.
   */
  childType?: ChildConstructor;
  /**
   * The member is dropped when the record is copied — a unique code, an audit
   * stamp. The identity member is always reset and is not flagged.
   */
  resetOnClone: boolean;
  /** No two records of the store may hold the same value; present only when declared. */
  unique?: true;
  /** The fewest values a collection member may hold. */
  minItems?: number;
  /** The most values a collection member may hold. */
  maxItems?: number;
  /** The `date` member this one may not precede. */
  notBefore?: string;
  /** The member is an amount of money, read as this declares. `number` members only. */
  money?: MoneyFormat;
  /** The member is a scaled integer, read as this declares. `number` members only. */
  scaled?: ScaledFormat;
  /** The narrowest the member's column reads at, in `rem`, when declared. */
  minWidth?: number;
  /** The part the member plays on a record's card, when declared. */
  card?: CardRole;
  /** The member's HTML autofill token, when declared. */
  autocomplete?: string;
  /** This member holds the parent record's id: the entity forms a tree. */
  parent?: boolean;
  /**
   * This member holds the id of a record of another entity, named `domain:key`.
   * A screen shows that record's name in its place.
   */
  references?: MemberReference;
  /**
   * `'none'`: the member travels with the record and is never shown — a form
   * keeps it in its draft without a field, a table without a column. A
   * `revision` member always presents as nothing, and any member declaring
   * `display: 'none'` does too.
   *
   * `'whenSet'`: the member is shown while it holds a value; a record being
   * read leaves it out while it is empty.
   */
  presentation?: MemberDisplay;
  /** The unit a `number` member counts in, printed beside it. */
  unit?: MemberUnit;
}

/** Types whose values are scalars a user can meaningfully sort/filter on. */
export const SCALAR_TYPES: readonly MetaAccessorType[] = [
  'string',
  'number',
  'boolean',
  'date',
  'enum',
];

/**
 * Types whose value is a collection. None of them may ever be sorted or
 * filtered: this descriptor is also the **server-side RSQL allowlist**, and an
 * array compared as a scalar matches nothing — so the query would not fail, it
 * would quietly return an empty page.
 *
 * Exported so `describe-entity-columns.spec.ts` can assert that this list,
 * {@link SCALAR_TYPES}, the two reference types and `localized` partition
 * `MetaAccessorTypes` exactly. Nothing in the repo guards `MetaAccessorType`
 * exhaustively — every switch over it has a `default` that treats the value as
 * a string — so that partition spec is what makes an eleventh type impossible
 * to add silently.
 */
export const COLLECTION_TYPES: readonly MetaAccessorType[] = [
  'linkCollection',
  'composition',
  'scalarCollection',
];

/** `productCode` / `product-code` / `product_code` → `Product Code`. */
function humanize(name: string): string {
  return name
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, first => first.toUpperCase());
}

/**
 * Best-effort type for accessors that did not declare one. Entities are not
 * required to annotate every member, so a sample row keeps a bare `@accessor()`
 * usable; a declared `type` always wins over this.
 */
function inferType(name: string, value: unknown): MetaAccessorType {
  if (value instanceof EntityLink) return 'link';
  if (value instanceof EntityCollectionLink) return 'linkCollection';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (name === 'id') return 'id';
  return 'string';
}

/**
 * A collection member declared sortable is always a mistake, and so is a link
 * or composition collection declared filterable — only a `scalarCollection`
 * may be filtered, an equality on it meaning "any element matches". The
 * mistake breaks the developer rather than the query — the same posture as `applyEntityLinks`
 * throwing on an `embedded` link it cannot build.
 *
 * Silently clamping to `false` was the alternative and is worse: the author
 * keeps a declaration that reads as honoured, and the symptom is an empty
 * result page rather than an error anyone can act on.
 */
function assertNotQueryable(
  metaAccessor: MetaAccessor,
  type: MetaAccessorType,
) {
  if (!COLLECTION_TYPES.includes(type)) return;
  // An array of scalars may be filtered (an equality means "any element
  // matches"); sortable stays forbidden for every collection, and a link or
  // composition collection is not filterable either.
  const queryableFilter =
    type !== 'scalarCollection' && metaAccessor.filterable === true;
  if (metaAccessor.sortable !== true && !queryableFilter) return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and cannot be sortable, and only a scalarCollection may be filterable — member metadata is the server-side query allowlist, and a collection compared as a scalar matches nothing.`,
  );
}

/**
 * Item counts belong to a collection, and must be counts. A `minItems` on a
 * string would read as honoured and constrain nothing.
 */
function assertItemCounts(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  const { minItems, maxItems } = metaAccessor;
  if (minItems === undefined && maxItems === undefined) return;
  const name = String(metaAccessor.name);
  if (!COLLECTION_TYPES.includes(type)) {
    throw new Error(
      `"${name}" is a ${type}, and only a collection can declare minItems or maxItems.`,
    );
  }
  assertBounds(`"${name}"`, { min: minItems, max: maxItems });
}

/**
 * `notBefore` compares two instants, so both ends must be `date` members of
 * the same entity. Checked once every member is described, since the one it
 * names may be declared after it.
 */
function assertNotBefore(descriptors: readonly EntityFieldDescriptor[]) {
  for (const descriptor of descriptors) {
    if (descriptor.notBefore === undefined) continue;
    const earlier = descriptors.find(
      other => other.name === descriptor.notBefore,
    );
    if (descriptor.type !== 'date' || earlier?.type !== 'date') {
      throw new Error(
        `"${descriptor.name}" declares notBefore "${descriptor.notBefore}", and both must be date members of the entity.`,
      );
    }
  }
}

/**
 * A parent is one record's id, so it is an `id` or a `string` member — a
 * number or a date cannot name a record, and a collection would be two
 * parents. Checked per member, since the type is only known once inferred.
 */
function assertParentType(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  if (metaAccessor.parent !== true) return;
  if (type === 'id' || type === 'string') return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and cannot be the parent member — a parent is one record's id, so it is an id or a string.`,
  );
}

/** The types a unique member may have: one scalar a store can index. */
export const UNIQUE_TYPES: readonly MetaAccessorType[] = [
  'string',
  'id',
  'number',
];

/**
 * A unique value is one scalar an index can hold. A collection would be one
 * index entry per element, a date or a boolean is never a key a person
 * chooses, and a localized text is several values at once.
 */
function assertUniqueType(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  if (metaAccessor.unique !== true) return;
  if (UNIQUE_TYPES.includes(type)) return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and cannot be unique — only a string, id or number member can.`,
  );
}

/** The one name a revision member may have: the wire key is part of the contract. */
export const REVISION_MEMBER = 'revision';

/**
 * A revision is the store's, not the author's: it is one number named
 * `revision` that every save carries and no query uses, so it cannot be
 * renamed, required, queried, hidden (it would not be serialized) or
 * `readonly` (the same). One name makes one member, so an entity has one at
 * most. Checked against every
 * accessor before hidden ones are dropped, since a hidden revision is exactly
 * the one describing would never see.
 */
function assertRevisionMembers(members: readonly MetaAccessor[]) {
  const revisions = members.filter(member => member.type === 'revision');
  for (const member of revisions) {
    const name = String(member.name);
    if (name !== REVISION_MEMBER || member.alias !== undefined) {
      throw new Error(
        `"${name}" is a revision member and must be named "${REVISION_MEMBER}", with no alias — the wire key is part of the contract.`,
      );
    }
    for (const flag of [
      'required',
      'filterable',
      'sortable',
      'hidden',
      'readonly',
    ] as const) {
      if (member[flag] === true) {
        throw new Error(
          `"${name}" is a revision member and cannot be ${flag} — it travels with every record and is never queried or entered.`,
        );
      }
    }
  }
}

/** A composition's child has no save of its own, so it carries no revision. */
function assertChildHasNoRevision(child: ChildConstructor) {
  if (extractMetaAccessors(child).some(member => member.type === 'revision')) {
    throw new Error(
      `${child.name} is the child of a composition and declares a revision member — a child has no save of its own, so its master's revision covers it.`,
    );
  }
}

/** A reference's entity, as `@entity({ domain, key })` names it: two kebab-case words. */
const REFERENCE_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A reference holds one record's id, so it is an `id` or a `string` member — or
 * a `scalarCollection` whose every element is one target's id — and names its
 * target as `domain:key`. On the `parent` member it may only name the
 * entity itself — a parent is a record of the same entity, built into a tree —
 * which is what lets a list show a branch's parent by name.
 */
function assertReference(
  target: ChildConstructor,
  metaAccessor: MetaAccessor,
  type: MetaAccessorType,
) {
  const { references } = metaAccessor;
  if (references === undefined) return;
  const name = String(metaAccessor.name);
  if (type !== 'id' && type !== 'string' && type !== 'scalarCollection') {
    throw new Error(
      `"${name}" is a ${type} and declares references — a reference holds one record's id, so it is an id or a string, or a scalarCollection of ids.`,
    );
  }
  if (!REFERENCE_KEY.test(references.entity)) {
    throw new Error(
      `"${name}" references "${references.entity}", which is not an entity's "domain:key" — the pair its @entity({ domain, key }) declares.`,
    );
  }
  const own = findMetaEntity(target);
  if (
    metaAccessor.parent === true &&
    references.entity !== `${own?.domain}:${own?.key}`
  ) {
    throw new Error(
      `"${name}" is the parent member and references "${references.entity}" — a parent is a record of the same entity, so it can only reference ${target.name} itself.`,
    );
  }
}

/** Members whose value can name a record: a text, a number, or a reference to one. */
const LABEL_TYPES: readonly MetaAccessorType[] = [
  'string',
  'number',
  'localized',
];

/**
 * An entity's `labelMember` must be a visible member that holds one value a
 * person can read: a hidden one never reaches the client, and a collection is
 * many names. Checked against every accessor, since a hidden member is exactly
 * the one describing would never see.
 */
function assertLabelMember(
  target: ChildConstructor,
  descriptors: readonly EntityFieldDescriptor[],
) {
  const labelMember = findMetaEntity(target)?.labelMember;
  if (labelMember === undefined) return;
  const declared = extractMetaAccessors(target).some(
    metaAccessor => String(metaAccessor.name) === labelMember,
  );
  const descriptor = descriptors.find(other => other.name === labelMember);
  if (descriptor === undefined) {
    throw new Error(
      declared
        ? `${target.name} is called by "${labelMember}", which is hidden — a hidden member never reaches the client, so nothing could show the name.`
        : `${target.name} is called by "${labelMember}", which is not a member of the entity.`,
    );
  }
  if (
    descriptor.references === undefined &&
    !LABEL_TYPES.includes(descriptor.type)
  ) {
    throw new Error(
      `${target.name} is called by "${labelMember}", a ${descriptor.type} — a record is called by a string, a localized text, a number or a reference.`,
    );
  }
}

/** Money is a reading of a number; any other member declaring it is a mistake. */
function assertMoneyType(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  if (metaAccessor.money === undefined || type === 'number') return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and declares money — only a number member can be an amount.`,
  );
}

/**
 * A scale is a count of decimals on a number that is not money — money has
 * its currency's.
 */
function assertScaled(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  const { scaled } = metaAccessor;
  if (scaled === undefined) return;
  const name = String(metaAccessor.name);
  if (type !== 'number') {
    throw new Error(
      `"${name}" is a ${type} and declares scaled — only a number member can be a scaled integer.`,
    );
  }
  if (metaAccessor.money !== undefined) {
    throw new Error(
      `"${name}" declares money and scaled — an amount's decimals are its currency's.`,
    );
  }
  const scales =
    scaled.units === undefined ? [scaled.scale] : Object.values(scaled.units);
  const valid = (scale: number) =>
    Number.isInteger(scale) && scale >= 0 && scale <= MAX_SCALE;
  if (scales.length === 0 || !scales.every(valid)) {
    throw new Error(
      `"${name}" declares scales [${scales.join(', ')}] — at least one, each a whole number of decimals from 0 to ${String(MAX_SCALE)}.`,
    );
  }
}

/** A unit is printed beside a number, so only a `number` may count in one. */
function assertUnit(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  if (metaAccessor.unit === undefined || type === 'number') return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and declares unit — only a number is printed with one.`,
  );
}

/** A count's noun belongs to a composition: no other member is shown as one. */
function assertCountLabel(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  if (metaAccessor.countLabelKey === undefined || type === 'composition')
    return;
  throw new Error(
    `"${String(metaAccessor.name)}" is a ${type} and declares countLabelKey — only a composition is shown as a count.`,
  );
}

/**
 * Tones belong to an enum's values: on any other member, or keyed by a value
 * the enum does not have, they would colour nothing — or the wrong thing.
 */
function assertEnumTones(metaAccessor: MetaAccessor, type: MetaAccessorType) {
  const { enumTones } = metaAccessor;
  if (enumTones === undefined) return;
  const name = String(metaAccessor.name);
  if (type !== 'enum') {
    throw new Error(
      `"${name}" is a ${type} and declares enumTones — only an enum member's values have a tone.`,
    );
  }
  const values = metaAccessor.enumValues ?? [];
  for (const [value, tone] of Object.entries(enumTones)) {
    if (!values.includes(value)) {
      throw new Error(
        `"${name}" declares a tone for "${value}", which is not one of its enumValues (${values.join(', ')}).`,
      );
    }
    if (!(EnumTones as readonly string[]).includes(tone)) {
      throw new Error(
        `"${name}" declares tone "${String(tone)}" for "${value}" — a tone is one of ${EnumTones.join(', ')}.`,
      );
    }
  }
}

/** A width is a positive length; zero or less would never switch layouts. */
function assertMinWidth(metaAccessor: MetaAccessor) {
  const { minWidth } = metaAccessor;
  if (minWidth === undefined || (Number.isFinite(minWidth) && minWidth > 0))
    return;
  throw new Error(
    `"${String(metaAccessor.name)}" declares minWidth ${String(minWidth)} — a column's narrowest width is a positive number of rem.`,
  );
}

/**
 * A `currencyMember` must be a visible `string` member of the same entity: a
 * hidden one never reaches the client, so the amount would print with no
 * currency and nothing would say why.
 */
function assertCurrencyMembers(descriptors: readonly EntityFieldDescriptor[]) {
  for (const descriptor of descriptors) {
    const member = descriptor.money?.currencyMember;
    if (member === undefined) continue;
    const currency = descriptors.find(other => other.name === member);
    if (currency?.type !== 'string') {
      throw new Error(
        `"${descriptor.name}" reads its currency from "${member}", which must be a visible string member of the entity.`,
      );
    }
  }
}

/**
 * A `unitMember` must be a visible `string` or `enum` member of the same
 * entity: without it the integer would print a thousand times what it means.
 */
function assertUnitMembers(descriptors: readonly EntityFieldDescriptor[]) {
  for (const descriptor of descriptors) {
    const member = descriptor.scaled?.unitMember;
    if (member === undefined) continue;
    const unit = descriptors.find(other => other.name === member);
    if (unit?.type !== 'string' && unit?.type !== 'enum') {
      throw new Error(
        `"${descriptor.name}" reads its unit from "${member}", which must be a visible string or enum member of the entity.`,
      );
    }
  }
}

/**
 * One parent member per entity. Two would be two trees over the same records,
 * and which one a table indents by would depend on declaration order.
 */
export function assertOneParent(
  members: readonly {
    readonly name: string | symbol;
    readonly parent?: boolean;
  }[],
) {
  const parents = members.filter(member => member.parent === true);
  if (parents.length > 1) {
    throw new Error(
      `An entity declares one parent member at most; found ${parents.map(member => `"${String(member.name)}"`).join(', ')}.`,
    );
  }
}

/**
 * ⚠️ **A parent member must travel.** The serializer skips a `hidden` or
 * `readonly` member in both directions, so the parent key would not survive a
 * single trip over the wire and the tree would arrive flat, with nothing
 * failing. Hide it from a table or a form with a slot instead. Checked before
 * hidden members are dropped, since a hidden parent is exactly the one
 * describing would never see.
 */
export function assertParentVisible(
  members: readonly {
    readonly name: string | symbol;
    readonly parent?: boolean;
    readonly hidden?: boolean;
    readonly readonly?: boolean;
  }[],
) {
  const stuck = members.find(
    member =>
      member.parent === true &&
      (member.hidden === true || member.readonly === true),
  );
  if (stuck === undefined) return;
  throw new Error(
    `"${String(stuck.name)}" is the parent member and is ${stuck.hidden === true ? 'hidden' : 'readonly'} — such a member is never serialized, so the tree would arrive flat. Hide it with a slot instead.`,
  );
}

function toDescriptor(
  target: ChildConstructor,
  metaAccessor: MetaAccessor,
  index: number,
  sample: unknown,
): EntityFieldDescriptor {
  const name = String(metaAccessor.name);
  const type =
    metaAccessor.type ??
    inferType(name, (sample as Record<string, unknown> | undefined)?.[name]);
  assertNotQueryable(metaAccessor, type);
  assertItemCounts(metaAccessor, type);
  assertParentType(metaAccessor, type);
  assertReference(target, metaAccessor, type);
  assertMoneyType(metaAccessor, type);
  assertScaled(metaAccessor, type);
  assertEnumTones(metaAccessor, type);
  assertCountLabel(metaAccessor, type);
  assertUnit(metaAccessor, type);
  assertMinWidth(metaAccessor);
  assertUniqueType(metaAccessor, type);
  const child = type === 'composition' ? metaAccessor.childType?.() : undefined;
  if (child !== undefined) assertChildHasNoRevision(child);
  // A localized member is queried one locale at a time (`name.en`), which
  // makes it as queryable as the text each locale holds.
  const isScalar = SCALAR_TYPES.includes(type) || type === 'localized';
  const linkLabelProperty = metaAccessor.linkLabelProperty ?? 'name';

  return {
    name,
    key: String(metaAccessor.alias ?? metaAccessor.name),
    label: metaAccessor.label ?? humanize(name),
    labelKey: metaAccessor.labelKey,
    type,
    sortable: metaAccessor.sortable ?? isScalar,
    filterable: metaAccessor.filterable ?? isScalar,
    order: metaAccessor.order ?? index,
    readonly: metaAccessor.readonly ?? false,
    required: metaAccessor.required ?? false,
    enumValues: metaAccessor.enumValues,
    enumLabelKey: metaAccessor.enumLabelKey,
    ...(metaAccessor.countLabelKey === undefined
      ? {}
      : { countLabelKey: metaAccessor.countLabelKey }),
    ...(metaAccessor.enumTones === undefined
      ? {}
      : { enumTones: metaAccessor.enumTones }),
    linkLabelProperty,
    linkSearchProperty: metaAccessor.linkSearchProperty ?? linkLabelProperty,
    linkSerialization: metaAccessor.linkSerialization ?? 'id',
    childType: metaAccessor.childType?.(),
    resetOnClone:
      (metaAccessor.resetOnClone ?? false) || metaAccessor.unique === true,
    ...(metaAccessor.unique === true ? { unique: true as const } : {}),
    minItems: metaAccessor.minItems,
    maxItems: metaAccessor.maxItems,
    notBefore: metaAccessor.notBefore,
    ...(metaAccessor.money === undefined ? {} : { money: metaAccessor.money }),
    ...(metaAccessor.scaled === undefined
      ? {}
      : { scaled: metaAccessor.scaled }),
    ...(metaAccessor.minWidth === undefined
      ? {}
      : { minWidth: metaAccessor.minWidth }),
    ...(metaAccessor.card === undefined ? {} : { card: metaAccessor.card }),
    ...(metaAccessor.autocomplete === undefined
      ? {}
      : { autocomplete: metaAccessor.autocomplete }),
    parent: metaAccessor.parent ?? false,
    ...(type === 'revision'
      ? { presentation: 'none' as const }
      : metaAccessor.display === undefined
        ? {}
        : { presentation: metaAccessor.display }),
    ...(metaAccessor.unit === undefined ? {} : { unit: metaAccessor.unit }),
    ...(metaAccessor.references === undefined
      ? {}
      : { references: metaAccessor.references }),
  };
}

/**
 * Resolves an entity's displayable members from its accessor metadata, sorted by
 * `order` (declaration order when undeclared).
 *
 * Getter-kind and non-`hidden` mirror the filter {@link serializeEntity} walks,
 * minus its `readonly` exclusion: a read-only member is still worth showing,
 * it just cannot be written back.
 *
 * `sample` is an optional instance used only to infer the `type` of accessors
 * that did not declare one.
 *
 * The target is a {@link ChildConstructor} rather than an `EntityConstructor`,
 * which is wider than it looks: nothing here reads `id`, and a `composition`
 * member's child is a **value** with accessors and no identity. So the same
 * walk describes an entity and describes one row of the collection it owns,
 * from one implementation.
 */
export function describeEntityColumns<TTarget extends object>(
  entityConstructor: ChildConstructor<TTarget>,
  sample?: TTarget,
): EntityFieldDescriptor[] {
  const seen = new Set<string>();
  assertParentVisible(extractMetaAccessors(entityConstructor));
  assertRevisionMembers(extractMetaAccessors(entityConstructor));

  const descriptors = extractMetaAccessors(entityConstructor)
    .filter(metaAccessor => {
      if (metaAccessor.hidden || metaAccessor.kind !== 'getter') return false;
      const name = String(metaAccessor.name);
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    })
    .map((metaAccessor, index) =>
      toDescriptor(entityConstructor, metaAccessor, index, sample),
    )
    .sort((left, right) => left.order - right.order);
  assertNotBefore(descriptors);
  assertCurrencyMembers(descriptors);
  assertUnitMembers(descriptors);
  assertOneParent(descriptors);
  assertLabelMember(entityConstructor, descriptors);
  return descriptors;
}
