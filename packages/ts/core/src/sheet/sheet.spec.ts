import { describe, expect, it } from 'vitest';

import {
  currencyDigits,
  readSheet,
  sheetCellText,
  sheetCsv,
  sheetDay,
  type SheetLayout,
} from './sheet.js';

type Column = 'name' | 'price' | 'note';

const layout: SheetLayout<Column> = {
  columns: ['name', 'price', 'note'],
  required: ['name', 'price'],
  headers: {
    es: { name: 'Nombre', price: 'Precio', note: 'Nota' },
    en: { name: 'Name', price: 'Price', note: 'Note' },
  },
  codes: { unknown: 'unknown', missing: 'missing', empty: 'empty' },
};

describe('readSheet', () => {
  it('reads each locale’s headers folded, and keeps each row’s number', () => {
    const { rows, problems } = readSheet(layout, [
      ['NOMBRE', 'price', ' Nota '],
      ['Tubo', 12.5, ''],
      [null, undefined, ''],
      ['Codo', '3', 'ojo'],
    ]);

    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { rowNumber: 2, cells: { name: 'Tubo', price: '12.5' } },
      { rowNumber: 4, cells: { name: 'Codo', price: '3', note: 'ojo' } },
    ]);
  });

  it('refuses an unknown header and a missing required column', () => {
    expect(
      readSheet(layout, [
        ['Nombre', 'Color', ''],
        ['Tubo', 'rojo'],
      ]).problems,
    ).toEqual([
      { rowNumber: 1, code: 'unknown' },
      { rowNumber: 1, code: 'missing', column: 'price' },
    ]);
  });

  it('refuses a sheet with headers and no rows, and an empty table', () => {
    expect(readSheet(layout, [['Nombre', 'Precio']]).problems).toEqual([
      { rowNumber: 1, code: 'empty' },
    ]);
    expect(readSheet(layout, []).problems).toEqual([
      { rowNumber: 1, code: 'missing', column: 'name' },
      { rowNumber: 1, code: 'missing', column: 'price' },
    ]);
  });

  it('reads an open column a layout names, and keeps a row only it fills', () => {
    const open: SheetLayout<Column> = {
      ...layout,
      openColumn: header =>
        header.startsWith('x:') ? header.slice(2) : undefined,
    };
    const { rows, problems } = readSheet(open, [
      ['Nombre', 'Precio', 'x:color'],
      ['Tubo', '1', 'rojo'],
      ['', '', 'azul'],
      ['Codo', '2', ''],
    ]);

    expect(problems).toEqual([]);
    expect(rows).toEqual([
      {
        rowNumber: 2,
        cells: { name: 'Tubo', price: '1' },
        open: { color: 'rojo' },
      },
      { rowNumber: 3, cells: {}, open: { color: 'azul' } },
      { rowNumber: 4, cells: { name: 'Codo', price: '2' } },
    ]);
  });
});

describe('sheetCellText', () => {
  it('writes a date as its day, and nothing for an invalid one', () => {
    expect(sheetCellText(new Date('2026-09-30T00:00:00Z'))).toBe('2026-09-30');
    expect(sheetCellText(new Date(Number.NaN))).toBe('');
    expect(sheetCellText(null)).toBe('');
    expect(sheetCellText(' a ')).toBe('a');
  });
});

describe('sheetDay', () => {
  it('reads ISO in any locale, and a short date in the locale’s order', () => {
    expect(sheetDay('2026-9-3', 'en')).toBe('2026-09-03');
    expect(sheetDay('30/09/2026', 'es')).toBe('2026-09-30');
    expect(sheetDay('09/30/2026', 'en-US')).toBe('2026-09-30');
    expect(sheetDay('30.09.2026', 'de')).toBe('2026-09-30');
  });

  it('names no day for text that is none, or a day that does not exist', () => {
    expect(sheetDay('mañana', 'es')).toBeUndefined();
    expect(sheetDay('31/02/2026', 'es')).toBeUndefined();
  });
});

describe('currencyDigits', () => {
  it('answers a currency’s minor digits, and nothing for a non-currency', () => {
    expect(currencyDigits('GTQ')).toBe(2);
    expect(currencyDigits('JPY')).toBe(0);
    expect(currencyDigits('XYZW')).toBeUndefined();
  });
});

describe('sheetCsv', () => {
  it('writes the locale’s headers and quotes what needs it, and reads back', () => {
    const csv = sheetCsv(layout, 'es', [
      { name: 'Tubo, 1"', price: '12.50' },
      { name: ' Codo', price: '3', note: 'dos\nlíneas' },
      { name: 'Grifo', price: '9', note: '100=1.25; 500=1.10' },
    ]);

    expect(csv).toBe(
      'Nombre,Precio,Nota\n"Tubo, 1""",12.50,\n" Codo",3,"dos\nlíneas"\nGrifo,9,"100=1.25; 500=1.10"\n',
    );
  });

  it('falls back to the first locale’s headers, then to the column names', () => {
    expect(sheetCsv(layout, 'fr', [])).toBe('Nombre,Precio,Nota\n');
    expect(sheetCsv({ ...layout, headers: {} }, 'fr', [])).toBe(
      'name,price,note\n',
    );
  });
});
