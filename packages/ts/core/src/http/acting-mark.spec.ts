import { describe, expect, it } from 'vitest';

import { actingMarkOf } from './acting-mark.js';

describe('actingMarkOf', () => {
  it('reads a well-formed mark', () => {
    expect(
      actingMarkOf({ id: 'c-1', mode: 'read', endsAt: 1_900_000_000 }),
    ).toEqual({
      id: 'c-1',
      mode: 'read',
      endsAt: 1_900_000_000,
    });
  });

  it('keeps only the three members', () => {
    expect(
      actingMarkOf({ id: 'c-1', mode: 'act', endsAt: 1, extra: true }),
    ).toEqual({ id: 'c-1', mode: 'act', endsAt: 1 });
  });

  it.each([
    undefined,
    null,
    'c-1',
    {},
    { id: '', mode: 'read', endsAt: 1 },
    { id: 'c-1', mode: '', endsAt: 1 },
    { id: 'c-1', mode: 'read' },
    { id: 'c-1', mode: 'read', endsAt: Number.NaN },
    { id: 1, mode: 'read', endsAt: 1 },
  ])('reads %j as no mark', value => {
    expect(actingMarkOf(value)).toBeUndefined();
  });
});
