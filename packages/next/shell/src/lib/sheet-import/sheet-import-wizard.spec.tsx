import 'fake-indexeddb/auto';

import { sheetCsv, type SheetLayout, type SheetProblem } from '@entifix/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDraftsState } from '../workspace/drafts-state.js';
import {
  isSheetImportable,
  readSheetOf,
  SheetImportWizard,
  sheetImportWizard,
  type SheetImportWizardProps,
  sheetLocaleOf,
} from './sheet-import-wizard.js';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/es/wizards/widget-import',
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

type Column = 'name' | 'price';
interface Row {
  readonly rowNumber: number;
  readonly name: string;
}

const layout: SheetLayout<Column> = {
  columns: ['name', 'price'],
  required: ['name'],
  headers: {
    es: { name: 'Nombre', price: 'Precio' },
    en: { name: 'Name', price: 'Price' },
  },
  codes: { unknown: 'unknown', missing: 'missing', empty: 'empty' },
};

const interpret: SheetImportWizardProps<
  Row,
  Column,
  unknown
>['interpret'] = table => {
  const [header = [], ...body] = table;
  const sheetProblems: SheetProblem<Column>[] = header.includes('Nombre')
    ? []
    : [
        { rowNumber: 1, code: 'unknown' },
        { rowNumber: 1, code: 'missing', column: 'name' },
      ];
  const read = body.map((cells, at) => ({
    rowNumber: at + 2,
    name: String(cells[0] ?? ''),
  }));
  const problems: SheetProblem<Column>[] = read
    .filter(row => row.name === 'mal')
    .map(row => ({ rowNumber: row.rowNumber, code: 'bad', column: 'price' }));
  return {
    sheetProblems,
    rows: read.filter(row => row.name !== 'mal'),
    problems,
    readable: read,
    unread: [],
  };
};

const tables: Record<string, readonly (readonly unknown[])[]> = {
  'good.csv': [['Nombre'], ['tubo'], ['mal']],
  'whole.csv': [['Color'], ['rojo']],
  'clean.csv': [['Nombre'], ['tubo']],
};

const propsOf = (
  overrides: Partial<SheetImportWizardProps<Row, Column, unknown>> = {},
): SheetImportWizardProps<Row, Column, unknown> => ({
  wizardKey: 'widget-import',
  address: 'wizard:widget-import',
  layout,
  template: locale => sheetCsv(layout, locale, []),
  templateFileName: locale => `widgets-${locale}.csv`,
  readTable: file =>
    file.name === 'broken.csv'
      ? Promise.reject(new Error('unreadable'))
      : Promise.resolve(tables[file.name] ?? []),
  interpret,
  payloadOf: (sheet, choice) => ({ rows: sheet.readable, choice }),
  submit: vi.fn().mockResolvedValue({ ok: true, id: 'imp-1' }),
  recordHref: id => `/catalog/widget-import/${id}`,
  ...overrides,
});

const choose = async (name: string) => {
  const input = await screen.findByLabelText('Hoja');
  await userEvent.upload(input, new File(['x'], name, { type: 'text/csv' }));
};

beforeEach(() => {
  useDraftsState.setState({ drafts: {} });
  vi.spyOn(useDraftsState.persist, 'rehydrate').mockResolvedValue(undefined);
  push.mockReset();
});

afterEach(() => {
  useDraftsState.setState({ drafts: {} });
});

describe('sheetImportWizard', () => {
  it('asks the choice first when there is one, and ends on the review', () => {
    const key = (leaf: string) => leaf;
    expect(sheetImportWizard('w', key).steps.map(step => step.id)).toEqual([
      'file',
      'preview',
    ]);
    expect(
      sheetImportWizard('w', key, {
        id: 'mode',
        options: ['draft', 'publish'],
        initial: 'draft',
      }).steps.map(step => [step.id, step.labelKey]),
    ).toEqual([
      ['mode', 'steps.choice'],
      ['file', 'steps.file'],
      ['preview', 'steps.preview'],
    ]);
  });
});

describe('the sheet helpers', () => {
  it('answers nothing read for a draft with no sheet', () => {
    expect(readSheetOf({}).fileName).toBe('');
    expect(isSheetImportable(readSheetOf({}))).toBe(false);
  });

  it('writes the sheet in the locale, its language, or the first there is', () => {
    expect(sheetLocaleOf(layout, 'en')).toBe('en');
    expect(sheetLocaleOf(layout, 'en-GB')).toBe('en');
    expect(sheetLocaleOf(layout, 'fr')).toBe('es');
    expect(sheetLocaleOf({ ...layout, headers: {} }, 'fr')).toBe('fr');
  });
});

describe('SheetImportWizard', () => {
  it('reads a sheet, reviews it, imports it and opens its record', async () => {
    const props = propsOf();
    render(<SheetImportWizard {...props} />);

    expect(
      (
        await screen.findByRole('link', { name: 'Descargar la plantilla' })
      ).getAttribute('download'),
    ).toBe('widgets-es.csv');
    await choose('good.csv');
    expect(await screen.findByTestId('widget-import-read')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByTestId('widget-import-ready')).toBeTruthy();
    expect(screen.getByTestId('widget-import-rejected')).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Precio' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Finalizar' }));
    await waitFor(() =>
      expect(push.mock.calls.at(-1)?.[0]).toContain(
        '/catalog/widget-import/imp-1',
      ),
    );
    expect(props.submit).toHaveBeenCalledWith(expect.any(String), {
      rows: [
        { rowNumber: 2, name: 'tubo' },
        { rowNumber: 3, name: 'mal' },
      ],
      choice: undefined,
    });
  });

  it('holds a sheet that cannot be read whole, and one that is no file at all', async () => {
    render(<SheetImportWizard {...propsOf()} />);

    await choose('whole.csv');
    expect(
      await screen.findByTestId('widget-import-sheet-problems'),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByText(/al menos una fila/)).toBeTruthy();

    await choose('broken.csv');
    expect(
      await screen.findByText(/file.unreadable|No se pudo leer/),
    ).toBeTruthy();
  });

  it('shows a refusal, and hands the record to a host that takes it', async () => {
    const onFinished = vi.fn();
    const submit = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: 'importTooLarge' })
      .mockResolvedValueOnce({ ok: true, id: 'imp-2' });
    render(
      <SheetImportWizard
        {...propsOf({
          submit,
          onFinished,
          copy: leaf =>
            leaf === 'file.prompt'
              ? 'shell:sheetImport.preview.prompt'
              : undefined,
          summary: sheet => <p data-testid="summary">{sheet.rows.length}</p>,
        })}
      />,
    );

    expect(
      await screen.findByText('Revisa lo que se importará antes de confirmar.'),
    ).toBeTruthy();
    await choose('good.csv');
    await screen.findByTestId('widget-import-read');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByTestId('summary').textContent).toBe('1');

    const finish = screen.getByRole('button', {
      name: 'Finalizar',
    });
    await userEvent.click(finish);
    expect(await screen.findByTestId('widget-import-failed')).toBeTruthy();
    await userEvent.click(finish);
    await waitFor(() =>
      expect(onFinished).toHaveBeenCalledWith({ id: 'imp-2' }),
    );
    expect(
      push.mock.calls.some(([href]) => String(href).includes('imp-2')),
    ).toBe(false);
  });

  it('asks its choice first, and sends the option taken', async () => {
    const submit = vi.fn().mockResolvedValue({ ok: true, id: 'imp-3' });
    render(
      <SheetImportWizard
        {...propsOf({
          submit,
          choice: {
            id: 'mode',
            options: ['draft', 'publish'],
            initial: 'draft',
          },
          optionCopy: option => ({
            label: `app:mode.${option}`,
            ...(option === 'publish' ? { hint: 'app:mode.publishHint' } : {}),
          }),
        })}
      />,
    );

    const publish = await screen.findByRole('button', {
      name: /publish/,
    });
    expect(
      screen
        .getByRole('button', { name: /draft/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await userEvent.click(publish);
    expect(publish.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await choose('good.csv');
    await screen.findByTestId('widget-import-read');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Finalizar' }));

    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ choice: 'publish' }),
      ),
    );
  });

  it('steps back from the review, by Atrás and by the stepper', async () => {
    render(<SheetImportWizard {...propsOf()} />);

    await choose('good.csv');
    await screen.findByTestId('widget-import-read');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Atrás' }));
    expect(await screen.findByLabelText('Hoja')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await screen.findByTestId('widget-import-ready');
    await userEvent.click(screen.getByRole('button', { name: /Archivo/ }));
    expect(await screen.findByLabelText('Hoja')).toBeTruthy();
  });

  it('waits on an interpretation that reads first, and notes a refusal', async () => {
    render(
      <SheetImportWizard
        {...propsOf({
          interpret: (table, locale) =>
            Promise.resolve(interpret(table, locale)),
          problemNote: problem => `(${String(problem.column)} ok: 1–9)`,
        })}
      />,
    );

    await choose('good.csv');
    await screen.findByTestId('widget-import-read');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(
      (await screen.findByTestId('widget-import-rejected')).parentElement
        ?.textContent,
    ).toContain('(price ok: 1–9)');
  });

  it('reviews a clean sheet with no table of refusals', async () => {
    render(<SheetImportWizard {...propsOf()} />);

    await choose('clean.csv');
    await screen.findByTestId('widget-import-read');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await screen.findByTestId('widget-import-ready');
    expect(screen.queryByTestId('widget-import-rejected')).toBeNull();
  });

  it('ignores a choice of no file, and names a column with no header by itself', async () => {
    render(
      <SheetImportWizard
        {...propsOf({ layout: { ...layout, headers: {} } })}
      />,
    );

    const input = await screen.findByLabelText('Hoja');
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.queryByTestId('widget-import-read')).toBeNull();
    await choose('whole.csv');
    expect(
      (await screen.findByTestId('widget-import-sheet-problems')).textContent,
    ).toContain('name');
  });

  it('opens at the step its host names', async () => {
    render(
      <SheetImportWizard
        {...propsOf({
          step: 'mode',
          choice: { id: 'mode', options: ['draft'], initial: 'draft' },
        })}
      />,
    );

    expect(await screen.findByText('¿Cómo quieres importar?')).toBeTruthy();
  });

  it('labels an option with no copy by its own name', async () => {
    render(
      <SheetImportWizard
        {...propsOf({
          choice: { id: 'mode', options: ['draft'], initial: 'draft' },
        })}
      />,
    );

    expect(await screen.findByRole('button', { name: 'draft' })).toBeTruthy();
  });
});
