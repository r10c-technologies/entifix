import { foldText } from '../query/fold.js';

/**
 * How a sheet a person fills in is laid out: its columns, which it cannot be
 * read without, the header each column takes in each locale, and the codes a
 * sheet that cannot be read is refused with
 * ([ADR 0037](../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)).
 *
 * The headers are data rather than catalog copy: they are what a file says,
 * and a template is written from them, so a template downloaded in one locale
 * is read back in every other.
 */
export interface SheetLayout<C extends string> {
  readonly columns: readonly C[];
  readonly required: readonly C[];
  /** Each locale's header for each column. */
  readonly headers: Readonly<Record<string, Readonly<Record<C, string>>>>;
  /** The `errors` codes a sheet as a whole is refused with. */
  readonly codes: {
    /** A header no column takes, and no open column reads. */
    readonly unknown: string;
    /** A required column the header row lacks. */
    readonly missing: string;
    /** Headers, and no row under them. */
    readonly empty: string;
  };
  /**
   * A header that names no column but an open one — a characteristic code,
   * say — answered as that open column's key, or `undefined`.
   */
  readonly openColumn?: (header: string) => string | undefined;
}

/** Why one row, or the sheet as a whole (`rowNumber` 1), cannot be imported. */
export interface SheetProblem<C extends string = string> {
  /** As the sheet shows it: the header is row 1, the first data row 2. */
  readonly rowNumber: number;
  readonly code: string;
  readonly column?: C;
}

/** One row of a sheet, its cells keyed by column, before anything is read. */
export interface SheetRow<C extends string> {
  readonly rowNumber: number;
  readonly cells: Readonly<Partial<Record<C, string>>>;
  /** The open columns' cells, by key, when any is filled. */
  readonly open?: Readonly<Record<string, string>>;
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * A cell as text: trimmed, empty for nothing, and a date — as a spreadsheet
 * reader hands one — written `YYYY-MM-DD`.
 */
export const sheetCellText = (value: unknown): string =>
  value instanceof Date
    ? Number.isNaN(value.getTime())
      ? ''
      : value.toISOString().slice(0, 10)
    : value === null || value === undefined
      ? ''
      : String(value).trim();

const headerColumns = <C extends string>(
  layout: SheetLayout<C>,
): ReadonlyMap<string, C> =>
  new Map(
    layout.columns.flatMap(column => [
      [foldText(column), column] as const,
      ...Object.values(layout.headers).map(
        headers => [foldText(headers[column]), column] as const,
      ),
    ]),
  );

/**
 * A sheet's rows by column, and what keeps the sheet as a whole from being
 * read: an unknown header, a required column missing, or no row at all. A
 * header is matched folded — case and accents aside — against every locale's
 * header and the column's own name. Empty rows are dropped; a row keeps the
 * number the sheet showed it at.
 */
export const readSheet = <C extends string>(
  layout: SheetLayout<C>,
  table: readonly (readonly unknown[])[],
): {
  readonly rows: readonly SheetRow<C>[];
  readonly problems: readonly SheetProblem<C>[];
} => {
  const known = headerColumns(layout);
  const [header = [], ...body] = table;
  const problems: SheetProblem<C>[] = [];
  const openColumns = new Map<number, string>();
  const columns = header.map((cell, position) => {
    const text = sheetCellText(cell);
    if (text === '') return undefined;
    const column = known.get(foldText(text));
    if (column !== undefined) return column;
    const open = layout.openColumn?.(text);
    if (open === undefined)
      problems.push({ rowNumber: 1, code: layout.codes.unknown });
    else openColumns.set(position, open);
    return undefined;
  });
  for (const required of layout.required)
    if (!columns.includes(required))
      problems.push({
        rowNumber: 1,
        code: layout.codes.missing,
        column: required,
      });
  const rows: SheetRow<C>[] = [];
  for (const [index, line] of body.entries()) {
    const cells: Partial<Record<C, string>> = {};
    for (const [position, column] of columns.entries()) {
      const text = sheetCellText(line[position]);
      if (column !== undefined && text !== '') cells[column] = text;
    }
    const open: Record<string, string> = {};
    for (const [position, key] of openColumns) {
      const text = sheetCellText(line[position]);
      if (text !== '') open[key] = text;
    }
    const opened = Object.keys(open).length > 0;
    if (Object.keys(cells).length > 0 || opened)
      rows.push({
        rowNumber: index + 2,
        cells,
        ...(opened ? { open } : {}),
      });
  }
  if (problems.length === 0 && rows.length === 0)
    problems.push({ rowNumber: 1, code: layout.codes.empty });
  return { rows, problems };
};

/** Whether a locale writes a short date day first — every locale but a few. */
const dayFirst = (locale: string): boolean => {
  const parts = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(Date.UTC(2026, 10, 30, 12)));
  const order = parts
    .map(part => part.type)
    .filter(type => type === 'day' || type === 'month');
  return order[0] === 'day';
};

/**
 * A day as `YYYY-MM-DD`, or `undefined` when the text names no day.
 * `2026-09-30` in any locale; otherwise in the order the locale writes a
 * short date — `30/09/2026` in Spanish, `09/30/2026` in American English.
 */
export const sheetDay = (text: string, locale: string): string | undefined => {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const [year, month, day] =
    iso !== null
      ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
      : local !== null
        ? dayFirst(locale)
          ? [Number(local[3]), Number(local[2]), Number(local[1])]
          : [Number(local[3]), Number(local[1]), Number(local[2])]
        : [Number.NaN, Number.NaN, Number.NaN];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return undefined;
  return `${String(year)}-${pad(month)}-${pad(day)}`;
};

/** The ISO 4217 codes this runtime knows, read once. */
let knownCurrencies: ReadonlySet<string> | undefined;

/**
 * How many decimals a currency's minor unit holds, as `Intl` knows it, so an
 * amount is never scaled by a guess; `undefined` for a code that is no
 * currency.
 */
export const currencyDigits = (currency: string): number | undefined => {
  knownCurrencies ??= new Set(Intl.supportedValuesOf('currency'));
  return knownCurrencies.has(currency)
    ? new Intl.NumberFormat('en', {
        style: 'currency',
        currency,
      }).resolvedOptions().maximumFractionDigits
    : undefined;
};

/**
 * A field quoted as RFC 4180 has it, when it holds anything that needs it —
 * a `;` too, which a Spanish-locale spreadsheet splits a CSV on.
 */
const csvField = (value: string): string =>
  /[",;\r\n]/.test(value) || value !== value.trim()
    ? `"${value.replaceAll('"', '""')}"`
    : value;

/**
 * A sheet as CSV in `locale`'s headers: the header row, then one line per
 * row, a cell the row leaves out written empty. What a template is written
 * with, and what a download is — so either reads back through
 * {@link readSheet}.
 */
export const sheetCsv = <C extends string>(
  layout: SheetLayout<C>,
  locale: string,
  rows: readonly Readonly<Partial<Record<C, string>>>[],
): string => {
  const headers =
    layout.headers[locale] ?? Object.values(layout.headers)[0] ?? {};
  const line = (values: readonly string[]) => values.map(csvField).join(',');
  return `${[
    line(
      layout.columns.map(
        column => (headers as Record<C, string>)[column] ?? column,
      ),
    ),
    ...rows.map(row => line(layout.columns.map(column => row[column] ?? ''))),
  ].join('\n')}\n`;
};
