import { describe, expect, it } from 'vitest';

import { describeField, describeFields } from './describe-field.js';

describe('describeField', () => {
  it('takes the defaults an accessor would, and is never queryable', () => {
    expect(describeField({ name: 'threadSize', type: 'string' })).toEqual({
      name: 'threadSize',
      key: 'threadSize',
      label: 'Thread Size',
      type: 'string',
      sortable: false,
      filterable: false,
      order: 0,
      readonly: false,
      required: false,
      linkLabelProperty: 'name',
      linkSearchProperty: 'name',
      linkSerialization: 'id',
      resetOnClone: false,
    });
  });

  it('carries what the caller states', () => {
    const field = describeField(
      {
        name: 'finish',
        type: 'enum',
        label: 'Acabado',
        labelKey: 'entity:finish',
        required: true,
        readonly: true,
        enumValues: ['mate', 'brillante'],
        enumLabelKey: 'entity:finish.values',
        order: 4,
      },
      9,
    );
    expect(field).toMatchObject({
      label: 'Acabado',
      labelKey: 'entity:finish',
      required: true,
      readonly: true,
      enumValues: ['mate', 'brillante'],
      enumLabelKey: 'entity:finish.values',
      order: 4,
    });
  });

  it('orders a list by place', () => {
    expect(
      describeFields([
        { name: 'a', type: 'number' },
        { name: 'b', type: 'boolean' },
      ]).map(field => [field.name, field.order]),
    ).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  it('refuses a relation, an enum with no values, and values on a non-enum', () => {
    expect(() =>
      describeField({ name: 'x', type: 'composition' as 'string' }),
    ).toThrow(/not a scalar/);
    expect(() => describeField({ name: 'x', type: 'enum' })).toThrow(
      /declares no values/,
    );
    expect(() =>
      describeField({ name: 'x', type: 'string', enumValues: ['a'] }),
    ).toThrow(/takes no enumValues/);
  });
});
