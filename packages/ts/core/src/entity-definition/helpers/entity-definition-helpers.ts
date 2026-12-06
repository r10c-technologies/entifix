(Symbol as { metadata?: symbol }).metadata ??= Symbol.for('Symbol.metadata');

import { assertChord } from '../../shortcut/chord.js';
import { Entity, EntityConstructor } from '../../types/Entity.js';
import { UseCaseConstructor } from '../../types/UseCase.js';
import {
  type ChildConstructor,
  MetaAccessor,
} from '../meta-entities/meta-accessor/index.js';
import { MetaEntity } from '../meta-entities/meta-entity/index.js';
import { MetaMethod } from '../meta-entities/meta-method/index.js';
import {
  MetaUseCase,
  MetaUseCaseBinding,
  type UseCaseAvailability,
  type UseCaseAvailableWhen,
  type UseCaseCondition,
} from '../meta-entities/meta-use-case/index.js';

declare global {
  interface SymbolConstructor {
    readonly metadata: unique symbol;
  }
}

export const META_ENTITY_KEY = Symbol('MetaEntity');
export const META_ACCESSOR_KEY = Symbol('MetaAccessor');
export const META_METHOD_KEY = Symbol('MetaMethod');
export const META_USE_CASE_KEY = Symbol('MetaUseCase');
export const META_USE_CASE_BINDING_KEY = Symbol('MetaUseCaseBinding');

function requireMetadata(
  metadata: DecoratorMetadataObject | undefined,
): DecoratorMetadataObject {
  if (!metadata) {
    throw new Error(
      'Decorator metadata unavailable — Symbol.metadata polyfill missing or stage-3 decorator emit not enabled.',
    );
  }
  return metadata;
}

export function setMetaEntity(
  metadata: DecoratorMetadataObject | undefined,
  metaEntity: MetaEntity,
) {
  requireMetadata(metadata)[META_ENTITY_KEY] = metaEntity;
}

export function appendMetaAccessor(
  metadata: DecoratorMetadataObject | undefined,
  metaAccessor: MetaAccessor,
) {
  const meta = requireMetadata(metadata);
  const existing =
    (meta[META_ACCESSOR_KEY] as MetaAccessor[] | undefined) ?? [];
  meta[META_ACCESSOR_KEY] = [...existing, metaAccessor];
}

export function appendMetaMethod(
  metadata: DecoratorMetadataObject | undefined,
  metaMethod: MetaMethod,
) {
  const meta = requireMetadata(metadata);
  const existing = (meta[META_METHOD_KEY] as MetaMethod[] | undefined) ?? [];
  meta[META_METHOD_KEY] = [...existing, metaMethod];
}

/**
 * Append a use case to the metadata of the entity it acts on.
 *
 * This is the one decorator that writes a bag other than its own: a use case is
 * declared on its own class, but the entity is what a surface holds, so the
 * descriptor has to end up there. The consequence is that a use-case module
 * which is never imported leaves the entity looking as if it had no actions,
 * which is why a host's register should assert every `@useCase()` class is
 * re-exported from its package barrel.
 *
 * It reads the target's **own** metadata rather than going through
 * {@link readMetadata}. `Symbol.metadata` resolves along the prototype chain, so
 * an inherited read would append the verb to a base class's bag and leak it to
 * every subclass. A target with no own metadata is an entity missing
 * `@entity()`, or a circular import that evaluated the use case first.
 */
export function appendMetaUseCase<TEntity extends Entity>(
  target: EntityConstructor<TEntity>,
  metaUseCase: MetaUseCase,
) {
  const own = Object.getOwnPropertyDescriptor(target, Symbol.metadata)
    ?.value as DecoratorMetadataObject | null | undefined;
  if (!own) {
    throw new Error(
      `Use case "${metaUseCase.key}" targets ${target.name}, which has no metadata of its own — it is missing @entity(), or a circular import evaluated the use case first.`,
    );
  }
  if (
    metaUseCase.confirm?.tone === 'destructive' &&
    metaUseCase.reversible === undefined
  ) {
    throw new Error(
      `Use case "${metaUseCase.key}" on ${target.name} is destructive and declares no \`reversible\`. Say how it is made safe: 'undo' (with an \`inverse\`), 'confirm' or 'typed'.`,
    );
  }
  if (metaUseCase.reversible === 'undo' && metaUseCase.inverse === undefined) {
    throw new Error(
      `Use case "${metaUseCase.key}" on ${target.name} is reversible by undo and names no \`inverse\`: Undo has nothing to run.`,
    );
  }
  if (metaUseCase.availableWhen !== undefined) {
    assertAvailability(target, metaUseCase, metaUseCase.availableWhen);
  }
  // A shortcut is checked where it is declared, so a chord no reader can use
  // — a bare key, Option+letter, Mod+C — fails at load rather than on a page.
  if (metaUseCase.shortcut !== undefined) {
    try {
      assertChord(metaUseCase.shortcut);
    } catch (refused) {
      throw new Error(
        `Use case "${metaUseCase.key}" on ${target.name}: ${(refused as Error).message}`,
        { cause: refused },
      );
    }
  }
  const existing = (own[META_USE_CASE_KEY] as MetaUseCase[] | undefined) ?? [];
  // A verb declared on a record and over a selection is one verb under one
  // key, so only a different key makes a second inline verb.
  const inline = existing.find(
    declared => declared.rowInline && declared.key !== metaUseCase.key,
  );
  if (metaUseCase.rowInline && inline) {
    throw new Error(
      `Use case "${metaUseCase.key}" on ${target.name} is rowInline, and so is "${inline.key}": a row shows at most one verb inline.`,
    );
  }
  own[META_USE_CASE_KEY] = [...existing, metaUseCase];
}

/**
 * A verb's states are checked where they are declared, against the entity's
 * own member: a misspelt member or state would otherwise hide the verb on every
 * record, which reads as a missing grant rather than a typo.
 */
function assertAvailability(
  target: EntityConstructor<Entity>,
  { key, binding, alsoAt }: MetaUseCase,
  availableWhen: UseCaseAvailableWhen,
) {
  const where = `Use case "${key}" on ${target.name}`;
  // A selection carries no states, so the collection surfaces offer every
  // verb; a verb with no record-bound cell would declare states nothing reads.
  const recordBound =
    binding === 'entity' ||
    (alsoAt ?? []).some(cell => cell.binding === 'entity');
  if (!recordBound) {
    throw new Error(
      `${where} declares \`availableWhen\` and sits on no record: a selection carries no states, so nothing would read them.`,
    );
  }
  const conditions = Array.isArray(availableWhen)
    ? (availableWhen as readonly UseCaseCondition[])
    : [availableWhen as UseCaseCondition];
  if (conditions.length === 0) {
    throw new Error(
      `${where} declares an empty \`availableWhen\`: leave it out for a verb offered in every state.`,
    );
  }
  for (const condition of conditions) {
    if ('in' in condition) {
      assertStates(
        where,
        target,
        condition,
        'a verb that is never offered is a verb to delete',
      );
    } else {
      // An exclusion of nothing excludes nothing: a condition to delete.
      assertStates(
        where,
        target,
        { member: condition.member, in: condition.notIn },
        'an exclusion of no state refuses nothing',
      );
    }
  }
}

/**
 * An entity's `writableWhen` and `deletableWhen`, checked by the same rule as
 * a verb's `availableWhen` once the class is complete — `@entity()` runs it as
 * a class initializer, after every `@accessor()` has written its member.
 */
export function assertEntityStates(target: EntityConstructor<Entity>) {
  const { writableWhen, deletableWhen } = extractMetaEntity(target);
  if (writableWhen !== undefined) {
    assertStates(
      `${target.name}'s \`writableWhen\``,
      target,
      writableWhen,
      'a record no state lets anyone save wants `readonly` members, not a write rule',
    );
  }
  if (deletableWhen !== undefined) {
    assertStates(
      `${target.name}'s \`deletableWhen\``,
      target,
      deletableWhen,
      'a record that can never be deleted mounts no delete route',
    );
  }
}

function assertStates(
  where: string,
  target: EntityConstructor<Entity>,
  availability: UseCaseAvailability,
  whyNotEmpty: string,
) {
  const member = extractMetaAccessors(target).find(
    accessor => accessor.name === availability.member,
  );
  if (member?.enumValues === undefined) {
    throw new Error(
      `${where} is available when "${availability.member}" holds a state, and ${target.name} has no enum member by that name.`,
    );
  }
  if (availability.in.length === 0) {
    throw new Error(
      `${where} is available in no state of "${availability.member}": ${whyNotEmpty}.`,
    );
  }
  const unknown = availability.in.filter(
    state => !member.enumValues?.includes(state),
  );
  if (unknown.length > 0) {
    throw new Error(
      `${where} names ${unknown.map(state => `"${state}"`).join(', ')}, which "${availability.member}" does not hold.`,
    );
  }
}

/**
 * Record on the use-case class itself which entity and verb it implements, so
 * the permission can be derived from the class alone. That is what keeps the
 * verb string written once, at the declaration, instead of being retyped at
 * every guard.
 */
export function setMetaUseCaseBinding(
  metadata: DecoratorMetadataObject | undefined,
  binding: MetaUseCaseBinding,
) {
  requireMetadata(metadata)[META_USE_CASE_BINDING_KEY] = binding;
}

function readMetadata(
  target: ChildConstructor,
): DecoratorMetadataObject | undefined {
  return target[Symbol.metadata] ?? undefined;
}

export function extractMetaEntity<TEntity extends Entity>(
  target: EntityConstructor<TEntity>,
): MetaEntity {
  const metadata = readMetadata(target);
  const metaEntity = metadata?.[META_ENTITY_KEY] as MetaEntity | undefined;
  if (!metaEntity) {
    throw new Error(`MetaEntity not found for ${target.name}`);
  }
  return metaEntity;
}

/**
 * The `@entity()` metadata of a class, or `undefined` for one that declares
 * none — a `composition` member's child is described without it.
 */
export function findMetaEntity(
  target: ChildConstructor,
): MetaEntity | undefined {
  return readMetadata(target)?.[META_ENTITY_KEY] as MetaEntity | undefined;
}

/**
 * Every accessor declared on a class.
 *
 * The target is a {@link ChildConstructor}, not an `EntityConstructor`: an
 * `@accessor()` writes to its own class's metadata bag with no help from
 * `@entity()`, so a `composition` member's child — a value with no `id` — is
 * described by exactly this walk.
 */
export function extractMetaAccessors(target: ChildConstructor): MetaAccessor[] {
  const metadata = readMetadata(target);
  return (metadata?.[META_ACCESSOR_KEY] as MetaAccessor[] | undefined) ?? [];
}

/** A member an entity declares `unique` (ADR 0034), as a store indexes it. */
export interface UniqueMember {
  /** The member's name on the instance. */
  readonly name: string;
  /** The key it is stored and queried under: its alias, else its name. */
  readonly key: string;
  /** What an index holds: a number member's value, or text. */
  readonly type: 'string' | 'number';
}

/**
 * The members an entity declares `unique` (ADR 0034) — hidden ones included,
 * since a store enforces a value whether or not a screen shows it. Never the
 * identity: every store already keeps that one unique.
 */
export function uniqueMembersOf(target: ChildConstructor): UniqueMember[] {
  return extractMetaAccessors(target)
    .filter(accessor => accessor.kind === 'getter' && accessor.unique === true)
    .map(accessor => ({
      name: String(accessor.name),
      key: String(accessor.alias ?? accessor.name),
      type: accessor.type === 'number' ? 'number' : 'string',
    }));
}

export function extractMetaMethods<TEntity extends Entity>(
  target: EntityConstructor<TEntity>,
): MetaMethod[] {
  const metadata = readMetadata(target);
  return (metadata?.[META_METHOD_KEY] as MetaMethod[] | undefined) ?? [];
}

/** Every use case declared against an entity. Empty until one is imported. */
export function extractMetaUseCases<TEntity extends Entity>(
  target: EntityConstructor<TEntity>,
): MetaUseCase[] {
  const metadata = readMetadata(target);
  return (metadata?.[META_USE_CASE_KEY] as MetaUseCase[] | undefined) ?? [];
}

/** The entity and verb a `@useCase()` class implements. */
export function extractMetaUseCaseBinding(
  target: UseCaseConstructor,
): MetaUseCaseBinding {
  const metadata = (
    target as { [Symbol.metadata]?: DecoratorMetadataObject | null }
  )[Symbol.metadata];
  const binding = metadata?.[META_USE_CASE_BINDING_KEY] as
    MetaUseCaseBinding | undefined;
  if (!binding) {
    throw new Error(
      `MetaUseCase not found for ${target.name} — is it missing @useCase()?`,
    );
  }
  return binding;
}

/**
 * The `@useCase()` a class declares, as the entity it is declared against
 * holds it — with its binding and its endpoint contract.
 */
export function extractUseCase(target: UseCaseConstructor): MetaUseCase {
  const { entity, key, binding } = extractMetaUseCaseBinding(target);
  // `@useCase()` appends to the entity before it records the binding, so a
  // bound class always has its entry — found by binding as well as key, since
  // one key may be declared on a record and over a selection.
  return extractMetaUseCases(entity).find(
    metaUseCase => metaUseCase.key === key && metaUseCase.binding === binding,
  ) as MetaUseCase;
}
