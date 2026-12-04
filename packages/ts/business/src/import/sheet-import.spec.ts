import { Invalid } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  refuseRow,
  runSheetImport,
  type SheetImportRun,
  sheetRowKey,
} from './sheet-import.js';

interface Row {
  readonly rowNumber: number;
  readonly name: string;
}

const rows: readonly Row[] = [
  { rowNumber: 2, name: 'tubo' },
  { rowNumber: 3, name: '' },
  { rowNumber: 5, name: 'codo' },
];

const runOver = (
  overrides: Partial<SheetImportRun<Row, string, Invalid, never>> = {},
) => {
  const claims = new Map<string, string>();
  const run = runSheetImport<Row, string, Invalid, never>({
    key: 'imp-1',
    rows,
    maxRows: 10,
    tooLarge: () => new Invalid({ errors: [] }),
    claimed: rowKey => Effect.sync(() => claims.get(rowKey)),
    importRow: (row, rowKey) =>
      Effect.sync(() => {
        if (row.name === '') return refuseRow('cellInvalid', 'name');
        claims.set(rowKey, row.name);
        return row.name;
      }),
    ...overrides,
  });
  return { claims, run: () => Effect.runPromise(run) };
};

describe('runSheetImport', () => {
  it('writes each row, refuses one with its code, and counts the unread', async () => {
    const { run } = runOver({
      unread: [{ rowNumber: 4, code: 'cellInvalid', column: 'price' }],
    });

    expect(await run()).toEqual({
      written: ['tubo', 'codo'],
      rejections: [
        { rowNumber: 3, code: 'cellInvalid', column: 'name' },
        { rowNumber: 4, code: 'cellInvalid', column: 'price' },
      ],
      rowCount: 4,
      status: 'partial',
    });
  });

  it('answers what an earlier attempt wrote, and completes with no refusal', async () => {
    const imported: string[] = [];
    const { claims, run } = runOver({
      rows: rows.filter(row => row.name !== ''),
      importRow: row =>
        Effect.sync(() => {
          imported.push(row.name);
          return row.name;
        }),
    });
    claims.set(sheetRowKey('imp-1', 2), 'tubo (earlier)');

    expect(await run()).toMatchObject({
      written: ['tubo (earlier)', 'codo'],
      status: 'completed',
    });
    expect(imported).toEqual(['codo']);
  });

  it('counts a refused row another attempt wrote meanwhile as written', async () => {
    const claims = new Map<string, string>();
    const result = await Effect.runPromise(
      runSheetImport<Row, string, Invalid, never>({
        key: 'imp-1',
        rows: [{ rowNumber: 2, name: 'tubo' }],
        maxRows: 10,
        tooLarge: () => new Invalid({ errors: [] }),
        claimed: rowKey => Effect.sync(() => claims.get(rowKey)),
        importRow: (_row, rowKey) =>
          Effect.sync(() => {
            claims.set(rowKey, 'raced');
            return refuseRow('duplicate');
          }),
      }),
    );

    expect(result).toMatchObject({ written: ['raced'], rejections: [] });
  });

  it('keeps a refusal that names no column without one', async () => {
    const { run } = runOver({
      rows: [{ rowNumber: 2, name: 'tubo' }],
      importRow: () => Effect.succeed(refuseRow('duplicate')),
    });

    expect((await run()).rejections).toEqual([
      { rowNumber: 2, code: 'duplicate' },
    ]);
  });

  it('refuses a sheet past its rows whole, before writing any', async () => {
    const asked: number[] = [];
    const { claims, run } = runOver({
      maxRows: 3,
      unread: [{ rowNumber: 6, code: 'cellInvalid' }],
      tooLarge: (count, max) => {
        asked.push(count, max);
        return new Invalid({ errors: [] });
      },
    });

    await expect(run()).rejects.toBeDefined();
    expect(asked).toEqual([4, 3]);
    expect(claims.size).toBe(0);
  });
});
