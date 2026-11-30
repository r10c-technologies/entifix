import type { MetaAccessorType } from '../meta-entities/meta-accessor/meta-accessor.js';
import {
  type EntityFieldDescriptor,
  SCALAR_TYPES,
} from './describe-entity-columns.js';
import { humanize } from './humanize.js';

/** What a caller states about a field that no accessor declares. */
export interface FieldSpec {
  /** The draft key the field reads and writes. */
  readonly name: string;
  /** A scalar type: a supplied field holds a value, never a relation. */
  readonly type: Extract<
    MetaAccessorType,
    'string' | 'number' | 'boolean' | 'date' | 'enum'
  >;
  /** The words a person reads. Defaults to the humanized name. */
  readonly label?: string;
  /** A catalog key for the label, resolved in the reader's language. */
  readonly labelKey?: string;
  readonly required?: boolean;
  readonly readonly?: boolean;
  /** Required for `enum`, refused for every other type. */
  readonly enumValues?: readonly string[];
  /** A catalog key prefix for the enum's values (`<prefix>.<value>`). */
  readonly enumLabelKey?: string;
  /** Position among the fields. Defaults to the place in the list. */
  readonly order?: number;
}

/**
 * A field descriptor for a field no accessor declares — one whose existence is
 * business data, such as a characteristic a specification version declares —
 * with the defaults an accessor's descriptor would take.
 *
 * ⚠️ **Never sortable, never filterable.** The entity's descriptors are also
 * the server's RSQL allowlist; a field a caller assembles at runtime is data,
 * and data never widens what a query may name. The flags are therefore not
 * options here.
 */
export function describeField(
  spec: FieldSpec,
  index = 0,
): EntityFieldDescriptor {
  if (!SCALAR_TYPES.includes(spec.type))
    throw new Error(`describeField: '${spec.name}' is not a scalar type`);
  if (spec.type === 'enum' && (spec.enumValues ?? []).length === 0)
    throw new Error(`describeField: enum '${spec.name}' declares no values`);
  if (spec.type !== 'enum' && spec.enumValues !== undefined)
    throw new Error(
      `describeField: '${spec.name}' is a ${spec.type} and takes no enumValues`,
    );
  return {
    name: spec.name,
    key: spec.name,
    label: spec.label ?? humanize(spec.name),
    ...(spec.labelKey === undefined ? {} : { labelKey: spec.labelKey }),
    type: spec.type,
    sortable: false,
    filterable: false,
    order: spec.order ?? index,
    readonly: spec.readonly ?? false,
    required: spec.required ?? false,
    ...(spec.enumValues === undefined ? {} : { enumValues: spec.enumValues }),
    ...(spec.enumLabelKey === undefined
      ? {}
      : { enumLabelKey: spec.enumLabelKey }),
    linkLabelProperty: 'name',
    linkSearchProperty: 'name',
    linkSerialization: 'id',
    resetOnClone: false,
  };
}

/** {@link describeField} over a list, each ordered by its place in it. */
export const describeFields = (
  specs: readonly FieldSpec[],
): EntityFieldDescriptor[] => specs.map(describeField);
