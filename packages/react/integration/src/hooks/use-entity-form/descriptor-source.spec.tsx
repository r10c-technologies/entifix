import { describeFields } from '@entifix/core';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useEntityForm } from './use-entity-form.js';

const keyEcho = (key: string, params?: Record<string, unknown>): string =>
  params?.['defaultValue'] !== undefined
    ? String(params['defaultValue'])
    : [
        key.replace(/^controls:/, ''),
        ...Object.values(params ?? {}).map(String),
      ].join(':');

/*
 * Fields that are business data, not accessors: the characteristics a
 * specification version declares. Seeding, coercion and validation read the
 * supplied list exactly as they read a class's.
 */
const descriptors = describeFields([
  {
    name: 'threadSize',
    type: 'enum',
    label: 'Rosca',
    required: true,
    enumValues: ['M6', 'M8'],
  },
  { name: 'length', type: 'number', label: 'Largo' },
  { name: 'galvanized', type: 'boolean', label: 'Galvanizado' },
]);

describe('useEntityForm over supplied descriptors', () => {
  it('seeds from the values it is given, and only the supplied names', () => {
    const { result } = renderHook(() =>
      useEntityForm({
        descriptors,
        entity: { threadSize: 'M6', length: 50, stray: 'x' },
        translateKey: keyEcho,
        onSubmit: vi.fn(),
      }),
    );

    expect(result.current.values).toEqual({
      threadSize: 'M6',
      length: '50',
      galvanized: '',
    });
    expect(result.current.links).toEqual({});
  });

  it('validates by the descriptors: required, enum and number', async () => {
    const onSubmit = vi.fn();
    const { result } = renderHook(() =>
      useEntityForm({ descriptors, translateKey: keyEcho, onSubmit }),
    );

    act(() => result.current.setField('length', 'abc'));
    await act(async () => result.current.submit());

    expect(onSubmit).not.toHaveBeenCalled();
    expect(Object.keys(result.current.errors).sort()).toEqual([
      'length',
      'threadSize',
    ]);
  });

  it('submits the draft once it passes, narrowed by `fields` like any form', async () => {
    const onSubmit = vi.fn();
    const { result } = renderHook(() =>
      useEntityForm({
        descriptors,
        fields: ['threadSize', 'length'],
        translateKey: keyEcho,
        onSubmit,
      }),
    );

    act(() => {
      result.current.setField('threadSize', 'M8');
      result.current.setField('length', '12.5');
    });
    await act(async () => result.current.submit());

    expect(onSubmit).toHaveBeenCalledWith({ threadSize: 'M8', length: '12.5' });
  });
});
