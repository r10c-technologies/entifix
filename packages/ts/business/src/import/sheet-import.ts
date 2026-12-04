import type { EnumTone } from '@entifix/core';
import { Effect } from 'effect';

/**
 * One refused row of a sheet import, as its record keeps it
 * ([ADR 0037](../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)).
 */
export interface SheetImportRejection {
  /** The row's number as the sheet shows it: the header is row 1. */
  readonly rowNumber: number;
  /** The `errors` catalog key the row was refused with. */
  readonly code: string;
  /** The column the refusal names, when it names one. */
  readonly column?: string;
}

/**
 * How an import ended: every row written, or some refused. A row is one unit
 * of work, so an import never ends half-written for one row, and there is no
 * third state to report.
 */
export const SheetImportStatuses = ['completed', 'partial'] as const;

export type SheetImportStatus = (typeof SheetImportStatuses)[number];

export const SheetImportStatusTones = {
  completed: 'success',
  partial: 'warning',
} as const satisfies Readonly<Record<SheetImportStatus, EnumTone>>;

/** Why one row's unit wrote nothing: its `errors` code, and the column. */
export interface SheetRowRefusal {
  readonly refused: string;
  readonly column?: string;
}

/** A row's refusal, for `importRow` to answer. */
export const refuseRow = (code: string, column?: string): SheetRowRefusal =>
  column === undefined ? { refused: code } : { refused: code, column };

const isRefusal = (value: unknown): value is SheetRowRefusal =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { refused?: unknown }).refused === 'string';

/** The claim a row of import `key` is written under. */
export const sheetRowKey = (key: string, rowNumber: number): string =>
  `${key}:${String(rowNumber)}`;

/** What one run of a sheet import is given. */
export interface SheetImportRun<
  Row extends { readonly rowNumber: number },
  Written,
  E,
  R,
> {
  /** The request's `Idempotency-Key`: the import's id, and its rows' prefix. */
  readonly key: string;
  /** Every row the sheet held that could be read, in sheet order. */
  readonly rows: readonly Row[];
  /** The rows that could not be read, counted on the record as refused. */
  readonly unread?: readonly SheetImportRejection[];
  /** The most rows one import takes, read rows and unread together. */
  readonly maxRows: number;
  /** The failure a sheet past `maxRows` is refused whole with. */
  readonly tooLarge: (rows: number, max: number) => E;
  /** What an earlier attempt wrote under a row's claim, or nothing. */
  readonly claimed: (
    rowKey: string,
  ) => Effect.Effect<Written | undefined, E, R>;
  /**
   * Check a row and write it as one unit claimed by `rowKey` — what it wrote,
   * or why it would not ({@link refuseRow}). A refusal never ends the run; a
   * failure does, and the same key resumes it.
   */
  readonly importRow: (
    row: Row,
    rowKey: string,
  ) => Effect.Effect<Written | SheetRowRefusal, E, R>;
}

/** What a sheet import's run came to, for the domain to write its record. */
export interface SheetImportResult<Written> {
  /** Each row written now or by an earlier attempt, in sheet order. */
  readonly written: readonly Written[];
  /** Each row refused, read or not, by row number. */
  readonly rejections: readonly SheetImportRejection[];
  /** Every row the sheet held. */
  readonly rowCount: number;
  readonly status: SheetImportStatus;
}

/**
 * Runs a sheet import row by row
 * ([ADR 0037](../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)).
 *
 * A sheet past `maxRows` is refused whole, before any row is written. Then
 * each row is first looked for under its claim, so a resubmitted sheet counts
 * what its first attempt wrote rather than refusing it as a duplicate of
 * itself; then checked and written by the domain. ⚠️ A row the domain refuses
 * is looked for under its claim once more: another attempt at the same sheet
 * may have written it between the first look and the refusal — the very
 * duplicate the refusal saw — and its claim commits with it.
 */
export const runSheetImport = <
  Row extends { readonly rowNumber: number },
  Written,
  E,
  R,
>(
  run: SheetImportRun<Row, Written, E, R>,
): Effect.Effect<SheetImportResult<Written>, E, R> =>
  Effect.gen(function* () {
    const unread = run.unread ?? [];
    const rowCount = run.rows.length + unread.length;
    if (rowCount > run.maxRows)
      return yield* Effect.fail(run.tooLarge(rowCount, run.maxRows));

    const written: Written[] = [];
    const rejections: SheetImportRejection[] = [...unread];
    for (const row of run.rows) {
      const rowKey = sheetRowKey(run.key, row.rowNumber);
      const earlier = yield* run.claimed(rowKey);
      if (earlier !== undefined) {
        written.push(earlier);
        continue;
      }
      const outcome = yield* run.importRow(row, rowKey);
      if (!isRefusal(outcome)) {
        written.push(outcome);
        continue;
      }
      const raced = yield* run.claimed(rowKey);
      if (raced !== undefined) written.push(raced);
      else
        rejections.push({
          rowNumber: row.rowNumber,
          code: outcome.refused,
          ...(outcome.column === undefined ? {} : { column: outcome.column }),
        });
    }
    rejections.sort((one, other) => one.rowNumber - other.rowNumber);
    return {
      written,
      rejections,
      rowCount,
      status: rejections.length === 0 ? 'completed' : 'partial',
    };
  });
