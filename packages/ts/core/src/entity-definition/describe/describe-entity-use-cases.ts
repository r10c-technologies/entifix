import { Entity, EntityConstructor } from '../../types/Entity.js';
import { extractMetaUseCases } from '../helpers/index.js';
import type {
  UseCaseAvailableWhen,
  UseCaseBinding,
  UseCaseCell,
  UseCaseCondition,
  UseCaseConfirm,
  UseCaseHierarchy,
  UseCasePlacement,
  UseCaseReversible,
} from '../meta-entities/meta-use-case/index.js';

/**
 * An action a caller may take on an entity, resolved from its use-case
 * metadata. The counterpart to {@link EntityFieldDescriptor}, and like it,
 * framework-free and copy-free — every human-readable member is a catalog key.
 *
 * It carries no `entity`: this is the shape that goes over the wire from
 * `GET /api/<entity>/$metadata`, where the entity is already the address.
 */
export interface UseCaseDescriptor extends UseCaseHierarchy {
  /** The verb. Also the third segment of the permission guarding it. */
  key: string;
  binding: UseCaseBinding;
  placement: UseCasePlacement;
  /** Further cells this same verb appears in — see `MetaUseCaseOptions`. */
  alsoAt?: readonly UseCaseCell[];
  labelKey: string;
  keywordsKey?: string;
  confirm?: UseCaseConfirm;
  /** How a destructive verb is made safe — see `UseCaseReversible`. */
  reversible?: UseCaseReversible;
  /** The verb Undo runs, by key. */
  inverse?: string;
  /** The states a record must be in for the verb to be offered on it. */
  availableWhen?: UseCaseAvailableWhen;
  /**
   * The form a surface opens to ask for this verb's {@link takesInput}, by
   * name; the host supplies it. Without one, a verb that takes input is
   * offered by no generic surface.
   */
  form?: string;
  /**
   * `true` when the verb needs a body: its use case declares a `payload`. A
   * generic surface cannot ask for one, so it offers the verb only through
   * the {@link form} the verb names — never as a button that posts nothing.
   * Absent on a verb that needs none.
   */
  takesInput?: true;
  /** The named variant set this verb resolves between. */
  variants?: string;
  /** The named recipe this verb starts a flow from. */
  recipe?: string;
  /**
   * What this verb resolves to **for the caller asking** — present only on a
   * served `$metadata` document, computed per principal.
   */
  composition?: UseCaseComposition;
}

/** Which variant, and which flow, a verb resolves to for one caller. */
export interface UseCaseComposition {
  useCase: string;
  variant: string;
  recipe?: string;
  slipVersion?: number;
  /** The `id@n` references the recipe can pin, in order. */
  fragments?: readonly string[];
}

/**
 * Resolves the use cases declared against an entity, in declaration order.
 *
 * Unlike {@link describeEntityColumns}, this is only trustworthy where the
 * use-case modules have been loaded: a `@useCase()` class registers itself when
 * its module evaluates. On a service that is the composition root's job, and
 * a host's register should fail the build on a class its package barrel does
 * not export.
 * A browser never calls this — it fetches the descriptors instead, so no
 * use-case implementation reaches a client bundle.
 */
export function describeEntityUseCases<TEntity extends Entity>(
  entityConstructor: EntityConstructor<TEntity>,
): UseCaseDescriptor[] {
  return extractMetaUseCases(entityConstructor).map(metaUseCase => ({
    key: metaUseCase.key,
    binding: metaUseCase.binding,
    placement: metaUseCase.placement,
    alsoAt: metaUseCase.alsoAt,
    labelKey: metaUseCase.labelKey,
    keywordsKey: metaUseCase.keywordsKey,
    confirm: metaUseCase.confirm,
    reversible: metaUseCase.reversible,
    inverse: metaUseCase.inverse,
    availableWhen: metaUseCase.availableWhen,
    emphasis: metaUseCase.emphasis,
    priority: metaUseCase.priority,
    rowInline: metaUseCase.rowInline,
    shortcut: metaUseCase.shortcut,
    form: metaUseCase.form,
    ...(metaUseCase.payload === undefined ? {} : { takesInput: true as const }),
    variants: metaUseCase.variants,
    recipe: metaUseCase.recipe,
  }));
}

/** The conditions of a verb's `availableWhen`, one or several, as a list. */
export function useCaseConditions(
  availableWhen: UseCaseAvailableWhen | undefined,
): readonly UseCaseCondition[] {
  if (availableWhen === undefined) return [];
  return isConditionList(availableWhen) ? availableWhen : [availableWhen];
}

const isConditionList = (
  availableWhen: UseCaseAvailableWhen,
): availableWhen is readonly UseCaseCondition[] => Array.isArray(availableWhen);

/** Whether `record` meets one condition: holds a state of `in`, or none of `notIn`. */
const meets = (record: object, condition: UseCaseCondition) => {
  const state = (record as Readonly<Record<string, unknown>>)[condition.member];
  return 'in' in condition
    ? typeof state === 'string' && condition.in.includes(state)
    : typeof state !== 'string' || !condition.notIn.includes(state);
};

/**
 * Whether a surface offers `descriptor` on `record`: always, for a verb that
 * declares no {@link UseCaseAvailableWhen}; otherwise only once the record has
 * arrived and meets every declared condition. A record still in flight offers
 * none of its state-bound verbs, rather than all of them for a moment.
 *
 * Presentation only — the verb's handler is what refuses an illegal move.
 */
export function isUseCaseAvailable(
  descriptor: Pick<UseCaseDescriptor, 'availableWhen'>,
  record: object | undefined,
): boolean {
  const conditions = useCaseConditions(descriptor.availableWhen);
  if (conditions.length === 0) return true;
  if (record === undefined) return false;
  return conditions.every(condition => meets(record, condition));
}
