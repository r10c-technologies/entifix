import {
  type Entity,
  EntityCollectionLink,
  type EntityFieldDescriptor,
  type EntityId,
  EntityLink,
  type MetaAccessorType,
} from '@entifix/core';
import { makeFormatters } from '@entifix/core';
import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { installSpecCatalogs } from '../../../i18n/spec-support/catalogs.js';
import { I18nProvider } from '../../../i18next/index.js';
import { CellValue, useValueText } from './cell-value.js';

installSpecCatalogs();

const EMPTY = '—';

class Brand implements Entity {
  constructor(
    public id: EntityId = undefined,
    public name = '',
  ) {}
}

const descriptor = (
  type: MetaAccessorType,
  linkLabelProperty = 'name',
): EntityFieldDescriptor => ({
  name: 'field',
  key: 'field',
  label: 'Field',
  type,
  sortable: true,
  filterable: true,
  order: 0,
  readonly: false,
  required: false,
  linkLabelProperty,
  linkSearchProperty: linkLabelProperty,
  linkSerialization: 'id',
  resetOnClone: false,
});

const renderCell = (
  value: unknown,
  type: MetaAccessorType,
  labelProperty?: string,
) =>
  render(
    <CellValue value={value} descriptor={descriptor(type, labelProperty)} />,
  );

describe('CellValue', () => {
  // An absent value renders as a dash rather than nothing, so an empty cell
  // reads as intentional instead of looking like a rendering bug.
  it.each([
    ['undefined', undefined],
    ['null', null],
  ])('renders a placeholder for %s', (_label, value) => {
    renderCell(value, 'string');

    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it('renders a placeholder for a value that formats to an empty string', () => {
    renderCell('', 'string');

    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it.each([
    ['a string', 'Acme', 'string', 'Acme'],
    ['an id', 'w-1', 'id', 'w-1'],
    ['an enum', 'active', 'enum', 'active'],
  ] as const)('renders %s verbatim', (_label, value, type, expected) => {
    renderCell(value, type);

    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  describe('statuses', () => {
    const toned = (
      enumTones?: EntityFieldDescriptor['enumTones'],
    ): EntityFieldDescriptor => ({
      ...descriptor('enum'),
      enumValues: ['draft', 'published', 'retired'],
      ...(enumTones === undefined ? {} : { enumTones }),
    });

    it('renders a toned enum value as a tag in its tone, beside its words', () => {
      render(
        <CellValue
          value="published"
          descriptor={toned({ published: 'success', retired: 'danger' })}
        />,
      );

      const tag = screen.getByText('published');
      expect(tag).toHaveAttribute('data-tone', 'success');
    });

    it('reads a value given no tone as neutral', () => {
      render(
        <CellValue value="draft" descriptor={toned({ retired: 'danger' })} />,
      );

      expect(screen.getByText('draft')).toHaveAttribute('data-tone', 'neutral');
    });

    it('keeps an enum without tones as plain text', () => {
      const { container } = render(
        <CellValue value="draft" descriptor={toned()} />,
      );

      expect(container.querySelector('[data-tone]')).toBeNull();
      expect(container).toMatchInlineSnapshot(`
        <div>
          <span>
            draft
          </span>
        </div>
      `);
    });
  });

  describe('booleans', () => {
    // Rendering `true`/`false` would leak the wire representation into the UI.
    it.each([
      [true, 'Sí'],
      [false, 'No'],
    ])('renders %s as %s', (value, expected) => {
      renderCell(value, 'boolean');

      expect(screen.getByText(expected)).toBeInTheDocument();
    });
  });

  describe('numbers', () => {
    it('formats a number for the locale', () => {
      renderCell(1234567, 'number');

      expect(
        screen.getByText(makeFormatters('es').number(1234567)),
      ).toBeInTheDocument();
    });

    it('renders zero rather than treating it as absent', () => {
      renderCell(0, 'number');

      expect(screen.getByText('0')).toBeInTheDocument();
    });

    it('falls back to the raw text when the value is not a number', () => {
      renderCell('not-a-number', 'number');

      expect(screen.getByText('not-a-number')).toBeInTheDocument();
    });
  });

  describe('dates', () => {
    const date = new Date('2026-07-20T00:00:00.000Z');

    it('formats a Date for the locale', () => {
      renderCell(date, 'date');

      expect(
        screen.getByText(makeFormatters('es').date(date)),
      ).toBeInTheDocument();
    });

    // Dates arrive as ISO strings over the wire, so the cell has to parse.
    it('parses an ISO string', () => {
      renderCell('2026-07-20T00:00:00.000Z', 'date');

      expect(
        screen.getByText(makeFormatters('es').date(date)),
      ).toBeInTheDocument();
    });

    it('falls back to the raw text for an unparseable date', () => {
      renderCell('not-a-date', 'date');

      expect(screen.getByText('not-a-date')).toBeInTheDocument();
    });
  });

  describe('to-one links', () => {
    // A loaded target reads as its label; one still resolving holds its place
    // with a skeleton. Never the id: a key is not a name (#200).
    it('renders a loaded target’s label', () => {
      renderCell(
        new EntityLink(Brand, { value: new Brand('b-1', 'Acme') }),
        'link',
      );

      expect(screen.getByText('Acme')).toBeInTheDocument();
    });

    it('holds a skeleton, never the id, while the target resolves', () => {
      renderCell(new EntityLink(Brand, { id: 'b-1' }), 'link');

      expect(screen.getByTestId('skeleton')).toBeInTheDocument();
      expect(screen.queryByText('b-1')).not.toBeInTheDocument();
    });

    it('honours a custom label property', () => {
      renderCell(
        new EntityLink(Brand, { value: new Brand('b-1', 'Acme') }),
        'link',
        'id',
      );

      expect(screen.getByText('b-1')).toBeInTheDocument();
    });

    it('reads as empty, not as its id, when the target carries no label', () => {
      renderCell(
        new EntityLink(Brand, { value: new Brand('b-1', 'Acme') }),
        'link',
        'missing',
      );

      expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });

    it('renders a placeholder for an empty link', () => {
      renderCell(new EntityLink(Brand), 'link');

      expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });

    it('falls back to the raw text when the value is not a link at all', () => {
      renderCell('b-1', 'link');

      expect(screen.getByText('b-1')).toBeInTheDocument();
    });
  });

  describe('to-many links', () => {
    it('joins loaded targets by their labels', () => {
      renderCell(
        new EntityCollectionLink(Brand, {
          values: [new Brand('b-1', 'Acme'), new Brand('b-2', 'Globex')],
        }),
        'linkCollection',
      );

      expect(screen.getByText('Acme, Globex')).toBeInTheDocument();
    });

    it('holds a skeleton while the targets resolve', () => {
      renderCell(
        new EntityCollectionLink(Brand, { ids: ['b-1', 'b-2'] }),
        'linkCollection',
      );

      expect(screen.getByTestId('skeleton')).toBeInTheDocument();
      expect(screen.queryByText(/b-1/)).not.toBeInTheDocument();
    });

    it('reads a loaded target with no label as empty, not as its id', () => {
      renderCell(
        new EntityCollectionLink(Brand, { values: [new Brand('b-1', '')] }),
        'linkCollection',
        'missing',
      );

      expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });

    // A loaded target with neither a label, an id, nor a positional id has
    // nothing to render — the cell falls all the way back to the placeholder
    // rather than printing "undefined".
    it('renders a placeholder for a loaded target with nothing to show', () => {
      const link = new EntityCollectionLink(Brand);
      link.setValues([new Brand(undefined, '')]);

      render(
        <CellValue
          value={link}
          descriptor={descriptor('linkCollection', 'missing')}
        />,
      );

      expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });

    it('renders a placeholder for an empty collection link', () => {
      renderCell(new EntityCollectionLink(Brand), 'linkCollection');

      expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });

    it('falls back to the raw text when the value is not a collection link', () => {
      renderCell('b-1', 'linkCollection');

      expect(screen.getByText('b-1')).toBeInTheDocument();
    });
  });

  describe('collections', () => {
    it('joins a scalar collection for reading', () => {
      renderCell(['red', 'green'], 'scalarCollection');

      // Spaced, unlike the comma list the draft holds: `String(['a','b'])`
      // reads as one run-on token in a narrow column.
      expect(screen.getByText('red, green')).toBeInTheDocument();
    });

    it('falls back to the raw text when a scalar collection is not an array', () => {
      renderCell('red', 'scalarCollection');

      expect(screen.getByText('red')).toBeInTheDocument();
    });

    /**
     * Owned rows have no useful one-line form — a receipt's lines are not a
     * sentence — and they are read on the master's own screen, so the cell
     * reports the count and stops — in the member's own noun, never in the
     * table's word for a row.
     */
    it('reports a bare count when the member names no noun', () => {
      renderCell([{ sku: 'a' }, { sku: 'b' }], 'composition');

      expect(screen.getByText('2')).toBeInTheDocument();
    });

    it("reports the count in the member's declared noun, singular and plural", () => {
      const counted = (value: unknown) =>
        render(
          <CellValue
            value={value}
            descriptor={{
              ...descriptor('composition'),
              // A key the default catalogs hold with plural forms.
              countLabelKey: 'table.results',
            }}
          />,
        );
      counted([{ sku: 'a' }]);
      expect(screen.getByText('1 resultado')).toBeInTheDocument();
      counted([{ sku: 'a' }, { sku: 'b' }]);
      expect(screen.getByText('2 resultados')).toBeInTheDocument();
    });

    it('falls back to the raw text when a composition is not an array', () => {
      renderCell('nope', 'composition');

      expect(screen.getByText('nope')).toBeInTheDocument();
    });
  });
});

describe('CellValue — a localized member', () => {
  // The spec catalogs declare Spanish first and as the default.
  it("renders the reader's locale", () => {
    renderCell({ es: 'Sopa', en: 'Soup' }, 'localized');

    expect(screen.getByText('Sopa')).toBeInTheDocument();
  });

  it('falls back to the default locale, then to the placeholder', () => {
    renderCell({ en: 'Soup' }, 'localized');
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('marks text read in another language as that language', () => {
    render(
      <I18nProvider locale="en">
        <CellValue
          value={{ es: 'Sopa' }}
          descriptor={descriptor('localized')}
        />
      </I18nProvider>,
    );

    expect(screen.getByText('Sopa')).toHaveAttribute('lang', 'es');
  });

  it('marks nothing read in the reader’s own language', () => {
    renderCell({ es: 'Sopa' }, 'localized');

    expect(screen.getByText('Sopa')).not.toHaveAttribute('lang');
  });

  it('renders the placeholder for a value that is not a text per locale', () => {
    renderCell('Soup', 'localized');
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});

describe('CellValue — a link labelled by a localized member', () => {
  it("reads the target's label in the reader's locale", () => {
    class Dish implements Entity {
      constructor(
        public id: EntityId,
        public title: Record<string, string>,
      ) {}
    }
    const link = new EntityLink(Dish, {
      value: new Dish('d-1', { es: 'Sopa', en: 'Soup' }),
    });
    const many = new EntityCollectionLink(Dish, {
      values: [new Dish('d-2', { es: 'Pan', en: 'Bread' })],
    });

    renderCell(link, 'link', 'title');
    renderCell(many, 'linkCollection', 'title');

    expect(screen.getByText('Sopa')).toBeInTheDocument();
    expect(screen.getByText('Pan')).toBeInTheDocument();
  });
});

describe('CellValue money', () => {
  const money = (
    format: EntityFieldDescriptor['money'],
  ): EntityFieldDescriptor => ({ ...descriptor('number'), money: format });

  it('prints a minor-unit amount as money in its fixed currency', () => {
    render(
      <CellValue
        value={6499}
        descriptor={money({ unit: 'minor', currency: 'GTQ' })}
      />,
    );
    const cell = screen.getByText(/64,99/);
    expect(cell.textContent).not.toMatch(/6499/);
    expect(cell.className).toContain('tabular-nums');
  });

  it('reads the currency from the record, and a draft’s numeric string', () => {
    render(
      <CellValue
        value="1250"
        descriptor={money({ unit: 'minor', currencyMember: 'currency' })}
        record={{ currency: 'KWD' }}
      />,
    );
    expect(screen.getByText(/1,250/)).toBeInTheDocument();
  });

  it('stays a plain number when the record carries no currency', () => {
    render(
      <CellValue
        value={6499}
        descriptor={money({ unit: 'minor', currencyMember: 'currency' })}
        record={{}}
      />,
    );
    expect(screen.getByText('6499')).toBeInTheDocument();
  });

  it('stays as it is when the value is not a number', () => {
    render(
      <CellValue
        value="n/a"
        descriptor={money({ unit: 'minor', currency: 'GTQ' })}
      />,
    );
    expect(screen.getByText('n/a')).toBeInTheDocument();
  });

  it('renders the placeholder for an empty draft value', () => {
    render(
      <CellValue
        value=""
        descriptor={money({ unit: 'minor', currency: 'GTQ' })}
      />,
    );
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });
});

describe('CellValue — a number in a unit', () => {
  const inUnit = (
    unit: EntityFieldDescriptor['unit'],
    scaled?: EntityFieldDescriptor['scaled'],
  ): EntityFieldDescriptor => ({
    ...descriptor('number'),
    unit,
    ...(scaled === undefined ? {} : { scaled }),
  });

  it('reads a rate in basis points as a percentage, never the stored number', () => {
    render(
      <CellValue value={1250} descriptor={inUnit('percent', { scale: 2 })} />,
    );
    const cell = screen.getByText(/^12,5\s?%$/);
    expect(cell.textContent).not.toMatch(/1250/);
    expect(cell.className).toContain('tabular-nums');
  });

  it('reads a size in the largest unit that keeps it at least one', () => {
    render(<CellValue value={57839} descriptor={inUnit('byte')} />);
    expect(screen.getByText(/^57,8\skB$/)).toBeInTheDocument();
  });

  it('keeps a small size in bytes, as a whole number', () => {
    render(<CellValue value={512} descriptor={inUnit('byte')} />);
    expect(screen.getByText(/^512\sB$/)).toBeInTheDocument();
  });

  it('leaves text it cannot read as a number as the text it is', () => {
    render(<CellValue value="pending" descriptor={inUnit('percent')} />);
    expect(screen.getByText('pending')).toBeInTheDocument();
  });

  it('leaves a value that is not a number to the placeholder', () => {
    render(<CellValue value={undefined} descriptor={inUnit('percent')} />);
    expect(screen.getByText(EMPTY)).toBeInTheDocument();
  });

  it('reads the same words where a value is text, not an element', () => {
    const { result } = renderHook(() => useValueText());
    expect(result.current(1200, inUnit('percent', { scale: 2 }))).toMatch(
      /^12\s?%$/,
    );
    expect(result.current(2_500_000, inUnit('byte'))).toMatch(/^2,5\sMB$/);
  });
});
