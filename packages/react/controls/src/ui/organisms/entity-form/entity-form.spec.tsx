import { Unavailable } from '@entifix/core';
import {
  accessor,
  type Entity,
  entity,
  EntityCollectionLink,
  type EntityDraft,
  type EntityId,
  EntityLink,
  type EntityLinkSource,
} from '@entifix/core';
import { describeFields, makeFormatters } from '@entifix/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { RenderLinkProps } from '../../actions/index.js';
import { LiveUpdatesProvider } from '../../utils/live-updates.js';
import {
  type ReferenceLabelLookup,
  ReferenceLabelsProvider,
} from '../../utils/reference-labels.js';
import { EntityForm } from './entity-form.js';
import type { EntityFormField, EntityFormProps } from './entity-form.types.js';
import { EntityActions, EntityField } from './entity-form-slots.js';
import { resolveEntityFormFields } from './use-entity-form-fields.js';

/** The dialog's confirming button: named for the verb it runs, so found by place. */
const confirmButton = () =>
  within(screen.getByTestId('confirm-dialog'))
    .getAllByRole('button')
    .at(-1) as HTMLElement;

@entity({ key: 'gadget-brand' })
class GadgetBrand implements Entity {
  #id?: EntityId;
  #name?: string;

  @accessor({ type: 'id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({ type: 'string' })
  get name(): string | undefined {
    return this.#name;
  }
  set name(value: string | undefined) {
    this.#name = value;
  }
}

@entity({ key: 'gadget' })
class Gadget implements Entity {
  #id?: EntityId;
  #code?: string;
  #stock = 0;
  #active = false;
  #tier?: string;
  #sku?: string;
  #brand = new EntityLink(GadgetBrand);

  @accessor({ type: 'id', label: 'ID', hidden: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({ type: 'string', label: 'Code', required: true })
  get code(): string | undefined {
    return this.#code;
  }
  set code(value: string | undefined) {
    this.#code = value;
  }

  @accessor({ type: 'number', label: 'Stock' })
  get stock(): number {
    return this.#stock;
  }
  set stock(value: number) {
    this.#stock = value;
  }

  @accessor({ type: 'boolean', label: 'Active' })
  get active(): boolean {
    return this.#active;
  }
  set active(value: boolean) {
    this.#active = value;
  }

  @accessor({ type: 'enum', label: 'Tier', enumValues: ['bronze', 'gold'] })
  get tier(): string | undefined {
    return this.#tier;
  }
  set tier(value: string | undefined) {
    this.#tier = value;
  }

  @accessor({ type: 'string', label: 'SKU', readonly: true })
  get sku(): string | undefined {
    return this.#sku;
  }

  @accessor({ type: 'link', label: 'Brand' })
  get brand(): EntityLink<GadgetBrand> {
    return this.#brand;
  }
}

/**
 * Both relation shapes on one entity, so the registry is judged per key rather
 * than per form. Kept apart from `Gadget` because every other test renders that
 * one and a new row would move their assertions.
 */
@entity({ key: 'gadget-bundle' })
class GadgetBundle implements Entity {
  #id?: EntityId;
  #brand = new EntityLink(GadgetBrand);
  #tags = new EntityCollectionLink(GadgetBrand);
  #lines: readonly object[] = [];

  @accessor({ type: 'id', label: 'ID', hidden: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({ type: 'link', label: 'Brand' })
  get brand(): EntityLink<GadgetBrand> {
    return this.#brand;
  }

  @accessor({ type: 'linkCollection', label: 'Tags' })
  get tags(): EntityCollectionLink<GadgetBrand> {
    return this.#tags;
  }

  @accessor({
    type: 'composition',
    label: 'Lines',
    childType: () => GadgetBrand,
  })
  get lines(): readonly object[] {
    return this.#lines;
  }
  set lines(value: readonly object[]) {
    this.#lines = value;
  }
}

function makeGadget(): Gadget {
  const brand = new GadgetBrand();
  brand.id = 'brand-1';
  brand.name = 'Acme';

  const gadget = new Gadget();
  gadget.id = 'gadget-1';
  gadget.code = 'G-1';
  gadget.stock = 1200;
  gadget.active = true;
  gadget.tier = 'gold';
  gadget.brand.setValue(brand);
  return gadget;
}

/** Stateful wrapper so typing round-trips through a controlled draft. */
function Harness({
  initial = {},
  children,
  ...props
}: Partial<EntityFormProps<Gadget>> & {
  initial?: EntityDraft;
  children?: ReactNode;
}) {
  const [values, setValues] = useState<EntityDraft>(initial);
  return (
    <EntityForm<Gadget>
      entityConstructor={Gadget}
      values={values}
      onFieldChange={(name, value) =>
        setValues(previous => ({ ...previous, [name]: value }))
      }
      {...props}
    >
      {children}
    </EntityForm>
  );
}

describe('an embedded form', () => {
  it('renders its fields and neither a heading nor an action row', () => {
    // A wizard step sits under the wizard's own heading and advances with the
    // wizard's own footer; a second of each is two controls for one job, and
    // the Save would commit a partial record mid-flow.
    render(
      <EntityForm<Gadget>
        entityConstructor={Gadget}
        mode="edit"
        embedded
        onSubmit={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Guardar' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Eliminar' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Code/)).toBeInTheDocument();
  });

  it('is opt-in, so an ordinary form still has both', () => {
    render(
      <EntityForm<Gadget>
        entityConstructor={Gadget}
        mode="edit"
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(screen.getByRole('heading')).toBeInTheDocument();
  });
});

describe('a form of supplied descriptors', () => {
  // A characteristic a specification version declares is a field no accessor
  // declares: the form draws the caller's descriptors instead of the class's.
  const characteristics = describeFields([
    {
      name: 'threadSize',
      type: 'enum',
      label: 'Rosca',
      required: true,
      enumValues: ['M6', 'M8'],
    },
    { name: 'length', type: 'number', label: 'Largo (mm)' },
    { name: 'galvanized', type: 'boolean', label: 'Galvanizado' },
  ]);

  it("draws only those fields, editable, and none of the class's", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <EntityForm<Gadget>
        entityConstructor={Gadget}
        descriptors={characteristics}
        mode="edit"
        embedded
        values={{ threadSize: '', length: '', galvanized: 'false' }}
        onFieldChange={onChange}
      />,
    );

    expect(screen.queryByLabelText(/Code/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Rosca/)).toBeRequired();
    await user.type(screen.getByLabelText(/Largo/), '5');
    expect(onChange).toHaveBeenCalledWith('length', '5');
    await user.selectOptions(screen.getByLabelText(/Rosca/), 'M8');
    expect(onChange).toHaveBeenCalledWith('threadSize', 'M8');
  });

  it('reads each value from the record it is given', () => {
    render(
      <EntityForm<Gadget>
        entityConstructor={Gadget}
        descriptors={characteristics}
        entity={{ threadSize: 'M6', length: 50 } as unknown as Gadget}
        mode="read"
        embedded
      />,
    );

    expect(screen.getByText('M6')).toBeInTheDocument();
    expect(screen.getByText('50')).toBeInTheDocument();
  });
});

describe('resolveEntityFormFields', () => {
  const field = (
    name: string,
    extra: Partial<EntityFormField<Gadget>> = {},
  ): EntityFormField<Gadget> => ({
    name,
    key: name,
    label: name,
    type: 'string',
    sortable: true,
    filterable: true,
    order: 0,
    readonly: false,
    required: false,
    linkLabelProperty: 'name',
    linkSearchProperty: 'name',
    linkSerialization: 'id',
    resetOnClone: false,
    ...extra,
  });

  it('applies a slot override onto the matching descriptor', () => {
    const [resolved] = resolveEntityFormFields(
      [field('code', { order: 0 })],
      [{ field: 'code', label: 'Product code' }],
    );

    expect(resolved?.label).toBe('Product code');
  });

  it('drops a field a slot marks hidden', () => {
    const resolved = resolveEntityFormFields(
      [field('code'), field('secret', { order: 1 })],
      [{ field: 'secret', hidden: true }],
    );

    expect(resolved.map(entry => entry.name)).toEqual(['code']);
  });

  it('adds a virtual field for a slot naming no member, honouring its order', () => {
    const resolved = resolveEntityFormFields(
      [field('code', { order: 0 })],
      [{ field: 'computed', order: -1 }],
    );

    expect(resolved.map(entry => entry.name)).toEqual(['computed', 'code']);
    expect(resolved[0]).toMatchObject({ virtual: true, label: 'computed' });
  });
});

describe('EntityForm', () => {
  it('builds read-mode fields from metadata, skipping hidden members', () => {
    render(<Harness entity={makeGadget()} />);

    // Declared labels are shown, formatted values too; the hidden id is not.
    expect(screen.getByText('Code')).toBeInTheDocument();
    expect(screen.getByText('G-1')).toBeInTheDocument();
    expect(
      screen.getByText(makeFormatters('es').number(1200)),
    ).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.queryByText('ID')).not.toBeInTheDocument();
  });

  it('renders values as text and no inputs in read mode', () => {
    render(<Harness entity={makeGadget()} />);

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Guardar' }),
    ).not.toBeInTheDocument();
  });

  it('toggles into edit mode and shows inputs', async () => {
    const user = userEvent.setup();
    render(<Harness entity={makeGadget()} initial={{ code: 'G-1' }} />);

    await user.click(screen.getByRole('button', { name: 'Editar' }));

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(screen.getByLabelText('Code')).toHaveValue('G-1');
    // The read-only member is present but disabled.
    expect(screen.getByLabelText('SKU')).toBeDisabled();
  });

  it('opens in edit mode with no toggle for a create form', () => {
    render(<Harness />);

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Editar' }),
    ).not.toBeInTheDocument();
  });

  it('hides the toggle when the mode is controlled', () => {
    render(<Harness entity={makeGadget()} mode="edit" />);

    expect(
      screen.queryByRole('button', { name: /edit|view/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
  });

  it('edits a field through the controlled draft', async () => {
    const user = userEvent.setup();
    render(<Harness mode="edit" initial={{ code: '' }} />);

    await user.type(screen.getByLabelText('Code'), 'X');

    expect(screen.getByLabelText('Code')).toHaveValue('X');
  });

  it('submits the current draft', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <Harness mode="edit" initial={{ code: 'G-9' }} onSubmit={onSubmit} />,
    );

    await user.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(onSubmit).toHaveBeenCalledWith({ code: 'G-9' });
  });

  it('renders a boolean without a duplicated label', () => {
    render(<Harness mode="edit" />);

    // The checkbox carries the single "Active" label itself.
    expect(screen.getAllByText('Active')).toHaveLength(1);
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
  });

  it('keeps a relation read-only in edit mode when no source was supplied', () => {
    render(<Harness entity={makeGadget()} mode="edit" />);

    // No text box is emitted for the brand link; its label still shows.
    expect(screen.getByText('Brand')).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
  });

  describe('with a link source', () => {
    const brandSource = (): EntityLinkSource<GadgetBrand> => {
      const acme = new GadgetBrand();
      acme.id = 'brand-1';
      acme.name = 'Acme';
      return {
        entityConstructor: GadgetBrand,
        labelOf: target => target.name ?? '',
        selected: { label: 'Acme', isLoading: false },
        quick: {
          term: '',
          setTerm: vi.fn(),
          options: [acme],
          isLoading: false,
        },
        browse: {
          items: [acme],
          totalItems: 1,
          currentPage: 1,
          pageSize: 10,
          isLoading: false,
          onPageChange: vi.fn(),
          onPageSizeChange: vi.fn(),
          onFilteringChange: vi.fn(),
          onSortingChange: vi.fn(),
          isOpen: false,
          open: vi.fn(),
          close: vi.fn(),
        },
      };
    };

    // The registry is the whole mechanism: an entity that declares a `link` gets
    // an editor without the form writing one.
    it('edits the relation through the picker', async () => {
      const onLinkChange = vi.fn();
      const source = brandSource();
      render(
        <Harness
          mode="edit"
          linkSources={{ brand: source }}
          onLinkChange={onLinkChange}
        />,
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Ver sugerencias de Brand' }),
      );
      await userEvent.click(screen.getByRole('option', { name: 'Acme' }));

      // Both halves land: the id in the draft, the instance alongside it.
      expect(screen.getByTestId('entity-link-value-brand')).toHaveTextContent(
        'Acme',
      );
      expect(onLinkChange).toHaveBeenCalledWith(
        'brand',
        source.quick.options[0],
      );
    });

    it('clears the relation through the picker', async () => {
      const onLinkChange = vi.fn();
      render(
        <Harness
          mode="edit"
          initial={{ brand: 'brand-1' }}
          linkSources={{ brand: brandSource() }}
          onLinkChange={onLinkChange}
        />,
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Quitar Brand' }),
      );

      expect(onLinkChange).toHaveBeenCalledWith('brand', undefined);
    });

    // A target that was never saved has no key to put in the draft; the draft
    // stays empty rather than carrying `undefined` into the request.
    it('holds no key for a target that has none', async () => {
      const unsaved = new GadgetBrand();
      unsaved.name = 'Unsaved';
      const source = brandSource();
      const onLinkChange = vi.fn();
      render(
        <Harness
          mode="edit"
          linkSources={{
            brand: {
              ...source,
              quick: { ...source.quick, options: [unsaved] },
            },
          }}
          onLinkChange={onLinkChange}
        />,
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Ver sugerencias de Brand' }),
      );
      await userEvent.click(screen.getByRole('option', { name: 'Unsaved' }));

      expect(onLinkChange).toHaveBeenCalledWith('brand', unsaved);
    });

    it('leaves a relation read-only in read mode', () => {
      render(
        <Harness
          entity={makeGadget()}
          mode="read"
          linkSources={{ brand: brandSource() }}
        />,
      );

      expect(
        screen.queryByRole('button', { name: 'Examinar Brand' }),
      ).not.toBeInTheDocument();
    });

    // A registry that simply has no entry for the collection is not a mistake:
    // the to-one still gets its editor and the to-many keeps its read display.
    it('leaves a to-many member alone when only the to-one has a source', () => {
      render(
        <EntityForm<GadgetBundle>
          entityConstructor={GadgetBundle}
          mode="edit"
          linkSources={{ brand: brandSource() }}
        />,
      );

      expect(screen.getByText('Tags')).toBeInTheDocument();
    });

    // The silent half of the to-many gap: the row fell through the to-one guard
    // into the read display, so the caller got a read-only field and no reason.
    it('refuses a source aimed at a to-many member', () => {
      expect(() =>
        render(
          <EntityForm<GadgetBundle>
            entityConstructor={GadgetBundle}
            mode="edit"
            linkSources={{ tags: brandSource() }}
          />,
        ),
      ).toThrow(Error);
    });

    // A composition is not a reference at all: its rows have no life outside
    // the record and are never picked from existing ones, so there is nothing
    // for a lookup to search. The message has to say that rather than repeat
    // the to-many one, or the caller goes looking for the editor that is coming.
    it('refuses a source aimed at an owned collection', () => {
      expect(() =>
        render(
          <EntityForm<GadgetBundle>
            entityConstructor={GadgetBundle}
            mode="edit"
            linkSources={{ lines: brandSource() }}
          />,
        ),
      ).toThrow(/owned collection/);
    });

    // A foreign key into another slice's store cannot be a typed `link` — the
    // import would be an illegal edge and the resolution a cross-store join
    // — so the member is a plain `string` and the picker has to work
    // over it. Nothing about the editor changes; only the type test in front.
    it('edits a scalar foreign key through the same picker', async () => {
      const onLinkChange = vi.fn();
      const source = brandSource();
      render(
        <Harness
          mode="edit"
          linkSources={{ code: source }}
          onLinkChange={onLinkChange}
        />,
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'Ver sugerencias de Code' }),
      );
      await userEvent.click(screen.getByRole('option', { name: 'Acme' }));

      // The id lands in the draft exactly as it does for a `link`; what the
      // member's type changes is only what happens to it at submit, where
      // `applyEntityLinks` skips a non-`link` and leaves the id standing.
      expect(screen.getByTestId('entity-link-value-code')).toHaveTextContent(
        'Acme',
      );
      expect(onLinkChange).toHaveBeenCalledWith(
        'code',
        source.quick.options[0],
      );
    });

    // A `string` with no source is still an ordinary text box — the picker is
    // opt-in per field, not a new default for every string on the entity.
    it('leaves a string with no source as a plain input', () => {
      render(<Harness mode="edit" linkSources={{ brand: brandSource() }} />);

      expect(screen.getByLabelText('Code')).toHaveValue('');
      expect(
        screen.queryByRole('button', { name: 'Examinar Code' }),
      ).not.toBeInTheDocument();
    });

    // The other half of the widened guard. A number can never name another
    // record, so the entry is dead in every shape the row can render — and a
    // dropped source is indistinguishable from a member declared read-only.
    it('refuses a source aimed at a member that cannot hold a reference', () => {
      expect(() =>
        render(<Harness mode="edit" linkSources={{ stock: brandSource() }} />),
      ).toThrow(Error);
    });

    // The restored-draft window: the draft holds an id, the instance behind it
    // has not landed yet, and an `embedded` member submitted now has nothing to
    // inline. The form is still assembling itself, so it does not offer to save.
    it('holds the save back while a relation is still resolving', () => {
      const resolving = brandSource();
      render(
        <Harness
          mode="edit"
          initial={{ brand: 'brand-1' }}
          linkSources={{
            brand: {
              ...resolving,
              selected: { label: undefined, isLoading: true },
            },
          }}
        />,
      );

      expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    });

    it('offers the save once every relation has resolved', () => {
      render(
        <Harness
          mode="edit"
          initial={{ brand: 'brand-1' }}
          linkSources={{ brand: brandSource() }}
        />,
      );

      expect(screen.getByRole('button', { name: 'Guardar' })).toBeEnabled();
    });
  });

  it('shows per-field validation errors while editing', () => {
    render(<Harness mode="edit" errors={{ code: 'Code is required' }} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Code is required');
  });

  // A rule spanning two fields belongs to none of the rows, so it renders with
  // the actions it blocks — and only while those actions are on screen.
  it('shows a form-level validation error while editing', () => {
    const { rerender } = render(
      <Harness mode="edit" formError="Dates do not line up" />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Dates do not line up');

    rerender(<Harness mode="read" formError="Dates do not line up" />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a delete action and a back link when supplied', () => {
    render(
      <Harness
        entity={makeGadget()}
        mode="edit"
        onDelete={vi.fn()}
        backHref="/list"
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Eliminar' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver' })).toHaveAttribute(
      'href',
      '/list',
    );
  });

  // #20: the back action is a host-rendered link now, and a styled link rather
  // than a button nested inside one.
  it('hands the back link to a host renderer, and makes it inert while busy', () => {
    const renderLink = vi.fn(
      ({ href, className, children }: RenderLinkProps) => (
        <a href={href} className={className}>
          {children}
        </a>
      ),
    );
    render(
      <Harness
        entity={makeGadget()}
        mode="edit"
        backHref="/list"
        renderLink={renderLink}
        isSaving
      />,
    );

    expect(renderLink).toHaveBeenCalledWith(
      expect.objectContaining({ href: '/list', intent: { kind: 'back' } }),
    );
    const back = screen.getByRole('link', { name: 'Volver' });
    expect(back.querySelector('button')).toBeNull();
    expect(back.className).toContain('pointer-events-none');
  });

  it('surfaces loading and error states', () => {
    render(
      <Harness
        isLoading
        error={new Unavailable({ dependency: 'Service down' })}
      />,
    );

    // A skeleton, not the word "Loading": it holds the region's geometry so the
    // swap to real fields shifts nothing, and it needs no translation. The copy
    // survives as the screen-reader announcement, since the shimmer is hidden
    // from assistive tech.
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('Cargando…');
    expect(screen.getByTestId('region-state-error')).toHaveTextContent(
      'Servicio no disponible',
    );
  });

  it('retries a failed load', async () => {
    const onRetry = vi.fn();
    render(<Harness error={new Unavailable({})} onRetry={onRetry} />);

    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  // The defect this replaced: the shimmer used to render *beside* the field
  // rows, so a loading form was a placeholder stacked on a full set of empty
  // inputs — twice the height it settles at, and two loading signals at once.
  it('replaces the field rows with the placeholder rather than stacking', () => {
    render(<Harness isLoading />);

    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
  });

  // The record has not arrived yet, so `entity` is undefined — but that is not
  // the same as there being no record. Titling it "New" for the length of the
  // fetch and then relabelling is a lie the user watches correct itself.
  it('does not call a loading edit form a create', () => {
    render(<Harness isLoading />);

    expect(
      screen.getByRole('heading', { name: 'Detalles' }),
    ).toBeInTheDocument();
  });

  it('lets a caller replace the placeholder', () => {
    render(<Harness isLoading skeleton={<span>Custom placeholder</span>} />);

    expect(screen.getByText('Custom placeholder')).toBeInTheDocument();
    expect(screen.queryAllByTestId('skeleton')).toHaveLength(0);
  });

  it('renders no placeholder when the caller opts out', () => {
    render(<Harness isLoading skeleton={false} />);

    expect(screen.queryAllByTestId('skeleton')).toHaveLength(0);
  });

  it('lets a slot replace a field control and its read display', () => {
    render(
      <Harness entity={makeGadget()} mode="edit">
        <EntityField<Gadget>
          field="code"
          render={({ value }) => <output>custom:{value}</output>}
        />
      </Harness>,
    );

    expect(screen.getByText(/custom:/)).toBeInTheDocument();
  });

  it('lets a slot supply a read display', () => {
    render(
      <Harness entity={makeGadget()}>
        <EntityField<Gadget>
          field="brand"
          readRender={ent => <em>{ent?.brand.value?.name} (custom)</em>}
        />
      </Harness>,
    );

    expect(screen.getByText('Acme (custom)')).toBeInTheDocument();
  });

  it('renders a computed virtual field', () => {
    render(
      <Harness entity={makeGadget()}>
        <EntityField<Gadget>
          field="summary"
          label="Summary"
          readRender={ent => <span>{ent?.code} summary</span>}
        />
      </Harness>,
    );

    expect(screen.getByText('Summary')).toBeInTheDocument();
    expect(screen.getByText('G-1 summary')).toBeInTheDocument();
  });

  it('reports mode changes from the built-in toggle', async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    render(<Harness entity={makeGadget()} onModeChange={onModeChange} />);

    await user.click(screen.getByRole('button', { name: 'Editar' }));
    expect(onModeChange).toHaveBeenCalledWith('edit');

    // Toggling back exercises the other direction of the switch.
    await user.click(screen.getByRole('button', { name: 'Ver' }));
    expect(onModeChange).toHaveBeenCalledWith('read');
  });

  it('shows a busy label while saving', () => {
    render(<Harness mode="edit" isSaving onSubmit={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();
  });

  it('waits on a write handed to a flow, keeping what was typed', () => {
    render(<Harness mode="edit" isPending onSubmit={vi.fn()} />);

    expect(
      screen.getByRole('button', { name: 'Esperando al servidor…' }),
    ).toBeDisabled();
  });

  it('shows a busy label while deleting', () => {
    render(<Harness mode="edit" isDeleting onDelete={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeDisabled();
  });

  it('tolerates an uncontrolled render with no draft wiring', async () => {
    const user = userEvent.setup();
    render(<EntityForm entityConstructor={Gadget} mode="edit" />);

    // No `values`/`onFieldChange`: typing must not throw, the field just stays
    // whatever the (empty) draft says.
    await user.type(screen.getByLabelText('Code'), 'Z');

    expect(screen.getByLabelText('Code')).toBeInTheDocument();
  });

  it('renders unmatched children below the fields', () => {
    render(
      <Harness entity={makeGadget()}>
        <footer>extra content</footer>
      </Harness>,
    );

    expect(screen.getByText('extra content')).toBeInTheDocument();
  });
});

/**
 * The action row is driven by served metadata rather than hardcoded.
 *
 * Note what these do NOT assert: that hiding a button prevents anything. It does
 * not. The route guard is the authorization boundary; this is about
 * not offering an action the service will refuse.
 */
describe('EntityForm actions from served metadata', () => {
  const useCases = [
    {
      key: 'update-aspects',
      binding: 'entity' as const,
      placement: 'determining' as const,
      labelKey: 'entity:gadget.useCases.updateAspects',
    },
    {
      key: 'revoke-sessions',
      binding: 'entity' as const,
      placement: 'context-independent' as const,
      labelKey: 'entity:gadget.useCases.revokeSessions',
      confirm: {
        tone: 'destructive' as const,
        messageKey: 'entity:gadget.useCases.revokeSessionsConfirm',
      },
    },
  ];

  it('renders Save and Delete unchanged when no metadata is supplied', () => {
    render(<Harness mode="edit" onDelete={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Eliminar' }),
    ).toBeInTheDocument();
  });

  it('drops Save when the caller may not write, and Delete when they may not delete', () => {
    render(
      <Harness
        mode="edit"
        onDelete={vi.fn()}
        metadata={{ actions: ['read'], useCases: [] }}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Guardar' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Eliminar' }),
    ).not.toBeInTheDocument();
  });

  it('keeps Delete when the caller holds it', () => {
    render(
      <Harness
        mode="edit"
        onDelete={vi.fn()}
        metadata={{ actions: ['read', 'write', 'delete'], useCases: [] }}
      />,
    );

    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Eliminar' }),
    ).toBeInTheDocument();
  });

  /**
   * ⚠️ Measured on a new `ProductOffering`: Publish and Unpublish rendered on
   * the **create** form and did nothing when clicked, because `makeEntityCrud`
   * withholds the handler where there is no record to act on. A button with no
   * handler reads as a broken feature rather than an inapplicable one, so the
   * absence of `onUseCase` is what hides them.
   */
  it('renders no verb when there is no handler to run one', () => {
    render(
      <Harness
        mode="edit"
        metadata={{ actions: ['read', 'write'], useCases: [useCases[0]] }}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'gadget.useCases.updateAspects' }),
    ).not.toBeInTheDocument();
    // Save still renders: the caller may write, and that is a different gate.
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
  });

  it('offers a state-bound verb only on a record in one of its states', () => {
    const promote = {
      key: 'promote',
      binding: 'entity' as const,
      placement: 'context-independent' as const,
      labelKey: 'entity:gadget.useCases.promote',
      availableWhen: { member: 'tier', in: ['bronze'] },
    };
    const metadata = { actions: ['read' as const], useCases: [promote] };
    const bronze = makeGadget();
    bronze.tier = 'bronze';
    const name = { name: 'gadget.useCases.promote' };

    const { rerender } = render(
      <Harness
        mode="edit"
        entity={bronze}
        metadata={metadata}
        onUseCase={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', name)).toBeInTheDocument();

    // A record that moved on loses the verb the moment the form re-renders.
    rerender(
      <Harness
        mode="edit"
        entity={makeGadget()}
        metadata={metadata}
        onUseCase={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', name)).not.toBeInTheDocument();

    // And a record still in flight offers none of them.
    rerender(<Harness mode="edit" metadata={metadata} onUseCase={vi.fn()} />);
    expect(screen.queryByRole('button', name)).not.toBeInTheDocument();
  });

  describe('a record outside the states it may be saved and deleted in', () => {
    const revise = {
      key: 'revise',
      binding: 'entity' as const,
      placement: 'determining' as const,
      labelKey: 'entity:gadget.useCases.revise',
      availableWhen: { member: 'tier', in: ['gold'] },
    };
    const metadata = {
      actions: ['read' as const, 'write' as const, 'delete' as const],
      useCases: [revise],
      writableWhen: { member: 'tier', in: ['bronze'] },
      deletableWhen: { member: 'tier', in: ['bronze'] },
      readOnlyReasonKey: 'entity:gadget.readOnly',
    };
    const frozenProps = {
      mode: 'edit' as const,
      metadata,
      onSubmit: vi.fn(),
      onDelete: vi.fn(),
      onClone: vi.fn(),
      onUseCase: vi.fn(),
    };

    it('renders read-only with no Save or Delete, says why, and keeps its verbs and Duplicate', () => {
      render(<Harness {...frozenProps} entity={makeGadget()} />);

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Guardar' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Eliminar' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Editar' }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('entity-form-read-only')).toHaveAttribute(
        'role',
        'status',
      );
      expect(screen.getByTestId('entity-form-read-only')).toHaveTextContent(
        'gadget.readOnly',
      );
      expect(
        screen.getByRole('button', { name: 'gadget.useCases.revise' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Duplicar' }),
      ).toBeInTheDocument();
    });

    it('stays editable in a state it may be saved in', () => {
      const bronze = makeGadget();
      bronze.tier = 'bronze';
      render(<Harness {...frozenProps} entity={bronze} />);

      expect(
        screen.getByRole('button', { name: 'Guardar' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Eliminar' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('entity-form-read-only'),
      ).not.toBeInTheDocument();
    });

    it('hides Delete alone when only the delete states exclude the record', () => {
      const silver = makeGadget();
      silver.tier = 'silver';
      render(
        <Harness
          {...frozenProps}
          entity={silver}
          metadata={{
            ...metadata,
            writableWhen: { member: 'tier', in: ['silver'] },
          }}
        />,
      );

      expect(
        screen.getByRole('button', { name: 'Guardar' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Eliminar' }),
      ).not.toBeInTheDocument();
    });

    it('leaves a create editable, since a new record holds no state', () => {
      render(<Harness {...frozenProps} />);

      expect(
        screen.getByRole('button', { name: 'Guardar' }),
      ).toBeInTheDocument();
    });

    it('renders read-only without a reason line when none is served', () => {
      render(
        <Harness
          {...frozenProps}
          entity={makeGadget()}
          metadata={{ ...metadata, readOnlyReasonKey: undefined }}
        />,
      );

      expect(
        screen.queryByRole('button', { name: 'Guardar' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('entity-form-read-only'),
      ).not.toBeInTheDocument();
    });
  });

  it('moves focus to the heading when the verb pressed is no longer offered', async () => {
    const promote = {
      key: 'promote',
      binding: 'entity' as const,
      placement: 'context-independent' as const,
      labelKey: 'entity:gadget.useCases.promote',
      availableWhen: { member: 'tier', in: ['bronze'] },
    };
    const metadata = { actions: ['read' as const], useCases: [promote] };
    const bronze = makeGadget();
    bronze.tier = 'bronze';
    const onUseCase = vi.fn();
    const { rerender } = render(
      <Harness
        mode="edit"
        entity={bronze}
        metadata={metadata}
        onUseCase={onUseCase}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'gadget.useCases.promote' }),
    );
    expect(onUseCase).toHaveBeenCalledWith('promote');
    rerender(
      <Harness
        mode="edit"
        entity={makeGadget()}
        metadata={metadata}
        onUseCase={onUseCase}
      />,
    );

    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
  });

  it('offers a verb that takes input only through a form the caller can open', () => {
    const setTier = {
      key: 'set-tier',
      binding: 'entity' as const,
      placement: 'context-independent' as const,
      labelKey: 'entity:gadget.useCases.setTier',
      takesInput: true as const,
      form: 'tier',
    };
    const metadata = { actions: ['read' as const], useCases: [setTier] };
    const { rerender } = render(
      <Harness mode="edit" metadata={metadata} onUseCase={vi.fn()} />,
    );

    expect(
      screen.queryByRole('button', { name: 'gadget.useCases.setTier' }),
    ).not.toBeInTheDocument();

    rerender(
      <Harness
        mode="edit"
        metadata={metadata}
        onUseCase={vi.fn()}
        verbForms={['tier']}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'gadget.useCases.setTier' }),
    ).toBeInTheDocument();
  });

  it('fires a verb with no confirm straight away', async () => {
    const onUseCase = vi.fn();
    render(
      <Harness
        mode="edit"
        metadata={{ actions: ['read', 'write'], useCases: [useCases[0]] }}
        onUseCase={onUseCase}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', {
        name: 'gadget.useCases.updateAspects',
      }),
    );

    expect(onUseCase).toHaveBeenCalledWith('update-aspects');
  });

  it('asks before a verb that declares a confirmation, and only then fires', async () => {
    const onUseCase = vi.fn();
    render(
      <Harness
        mode="edit"
        metadata={{ actions: ['read', 'write'], useCases: [useCases[1]] }}
        onUseCase={onUseCase}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', {
        name: 'gadget.useCases.revokeSessions',
      }),
    );
    expect(onUseCase).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-dialog')).toBeInTheDocument();

    await userEvent.click(confirmButton());
    expect(onUseCase).toHaveBeenCalledWith('revoke-sessions');
  });

  it('fires nothing when the confirmation is dismissed', async () => {
    const onUseCase = vi.fn();
    render(
      <Harness
        mode="edit"
        metadata={{ actions: ['read', 'write'], useCases: [useCases[1]] }}
        onUseCase={onUseCase}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', {
        name: 'gadget.useCases.revokeSessions',
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onUseCase).not.toHaveBeenCalled();
    expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
  });

  it('skips a verb that needs a selection, and one bound to a collection', () => {
    render(
      <Harness
        mode="edit"
        metadata={{
          actions: ['read', 'write'],
          useCases: [
            {
              key: 'compare',
              binding: 'entity',
              // Needs a selection to act on, which a single-record form has not
              // got — that is the bulk bar's job.
              placement: 'context-dependent',
              labelKey: 'entity:gadget.useCases.compare',
            },
            {
              key: 'import',
              binding: 'collection',
              // A collection verb belongs to the table's bulk bar or toolbar,
              // never to one record's form.
              placement: 'context-dependent',
              labelKey: 'entity:gadget.useCases.import',
            },
          ],
        }}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'gadget.useCases.compare' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'gadget.useCases.import' }),
    ).not.toBeInTheDocument();
  });

  /**
   * `collection` + `determining` is the one cell no surface owns, and it now
   * costs the render rather than vanishing. Before the placement map this
   * descriptor was dropped in silence: the verb was declared, granted,
   * exported, passed every check a register runs and simply never appeared, which reads to its
   * author as a permission bug and sends them looking in the wrong place.
   */
  it('refuses a verb no surface can render, rather than dropping it', () => {
    expect(() =>
      render(
        <Harness
          mode="edit"
          metadata={{
            actions: ['read', 'write'],
            useCases: [
              {
                key: 'settle-all',
                binding: 'collection',
                placement: 'determining',
                labelKey: 'entity:gadget.useCases.settleAll',
              },
            ],
          }}
        />,
      ),
    ).toThrow(/no surface renders/);
  });

  /**
   * Four fit a row; twelve do not. The split is in **declaration order** — the
   * entity's author decided which verbs matter by writing them first.
   */
  describe('the overflow menu', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_unused, index) => ({
        key: `verb-${index}`,
        binding: 'entity' as const,
        placement: 'context-independent' as const,
        labelKey: `entity:gadget.useCases.verb${index}`,
      }));

    /** The header's wide arrangement — the one a container of `md` or more shows. */
    const wide = () =>
      within(
        document.querySelector(
          '[data-surface="form-header"] [data-arrangement="wide"]',
        ) as HTMLElement,
      );

    it('renders three secondaries as buttons with no overflow trigger', () => {
      render(
        <Harness
          mode="edit"
          metadata={{ actions: ['read', 'write'], useCases: many(3) }}
          onUseCase={vi.fn()}
        />,
      );

      expect(
        wide().getByRole('button', { name: 'gadget.useCases.verb2' }),
      ).toBeInTheDocument();
      expect(
        wide().queryByRole('button', { name: 'Más acciones' }),
      ).not.toBeInTheDocument();
    });

    it('folds the fourth and beyond behind one trigger', async () => {
      render(
        <Harness
          mode="edit"
          metadata={{ actions: ['read', 'write'], useCases: many(5) }}
          onUseCase={vi.fn()}
        />,
      );

      // The first three stay visible…
      expect(
        wide().getByRole('button', { name: 'gadget.useCases.verb2' }),
      ).toBeInTheDocument();
      // …the rest are not buttons any more.
      expect(
        wide().queryByRole('button', { name: 'gadget.useCases.verb3' }),
      ).not.toBeInTheDocument();

      await userEvent.click(
        wide().getByRole('button', { name: 'Más acciones' }),
      );

      expect(
        screen.getByRole('menuitem', { name: 'gadget.useCases.verb3' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('menuitem', { name: 'gadget.useCases.verb4' }),
      ).toBeInTheDocument();
    });

    it('fires a folded verb, confirmation and all', async () => {
      const onUseCase = vi.fn();
      render(
        <Harness
          mode="edit"
          metadata={{
            actions: ['read', 'write'],
            useCases: [
              ...many(3),
              {
                key: 'purge',
                binding: 'entity' as const,
                placement: 'context-independent' as const,
                labelKey: 'entity:gadget.useCases.purge',
                confirm: {
                  tone: 'destructive' as const,
                  messageKey: 'entity:gadget.useCases.purgeConfirm',
                },
              },
              ...many(1).map(verb => ({ ...verb, key: 'last' })),
            ],
          }}
          onUseCase={onUseCase}
        />,
      );

      await userEvent.click(
        wide().getByRole('button', { name: 'Más acciones' }),
      );
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'gadget.useCases.purge' }),
      );

      // A folded verb is still a verb: the confirmation is not skipped.
      expect(onUseCase).not.toHaveBeenCalled();
      await screen.findByTestId('confirm-dialog');
      await userEvent.click(confirmButton());
      expect(onUseCase).toHaveBeenCalledWith('purge');
    });

    it('lets a declared primary take the footer, and Save step aside', () => {
      render(
        <Harness
          mode="edit"
          metadata={{
            actions: ['read', 'write'],
            useCases: [
              {
                key: 'publish',
                binding: 'entity' as const,
                placement: 'determining' as const,
                labelKey: 'entity:gadget.useCases.publish',
                emphasis: 'primary' as const,
              },
            ],
          }}
          onUseCase={vi.fn()}
        />,
      );

      const footer = document.querySelector(
        '[data-surface="form-footer"]',
      ) as HTMLElement;
      const [first] = within(footer).getAllByRole('button');
      expect(first).toHaveAccessibleName('gadget.useCases.publish');
    });
  });

  describe('Clone', () => {
    /**
     * Clone belongs to the CRUD triple rather than to a declared verb: every
     * entity can be copied, so a `@useCase()` for it would have to be declared
     * on all 28 of them.
     */
    it('hands back a draft with the id and the reset members cleared', async () => {
      const onClone = vi.fn();
      render(
        <Harness
          mode="edit"
          entity={makeGadget()}
          initial={{ id: '1', code: 'G-1', stock: '5' }}
          onClone={onClone}
        />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Duplicar' }));

      expect(onClone).toHaveBeenCalledWith(
        expect.objectContaining({ id: '', stock: '5' }),
      );
    });

    it('is absent on a create form, where there is nothing to copy', () => {
      render(<Harness mode="edit" onClone={vi.fn()} />);

      expect(
        screen.queryByRole('button', { name: 'Duplicar' }),
      ).not.toBeInTheDocument();
    });

    /** A copy is a create, so it needs `write`. */
    it('is absent when the caller may not write', () => {
      render(
        <Harness
          mode="edit"
          entity={makeGadget()}
          onClone={vi.fn()}
          metadata={{ actions: ['read'], useCases: [] }}
        />,
      );

      expect(
        screen.queryByRole('button', { name: 'Duplicar' }),
      ).not.toBeInTheDocument();
    });
  });

  /**
   * The escape hatch for what metadata cannot describe — so a page never has to
   * render its action outside the card.
   */
  describe('the actions slot', () => {
    it('renders bespoke nodes in the header and the footer', () => {
      render(
        <Harness mode="edit">
          <EntityActions placement="header">
            <button type="button">{'Ver en Zitadel'}</button>
          </EntityActions>
          <EntityActions>
            <button type="button">{'Exportar'}</button>
          </EntityActions>
        </Harness>,
      );

      expect(
        screen.getByRole('button', { name: 'Ver en Zitadel' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Exportar' }),
      ).toBeInTheDocument();
    });
  });

  it('holds the action row with a skeleton while the document is in flight', () => {
    render(<Harness mode="edit" isMetadataLoading />);

    expect(screen.getByTestId('loading-boundary')).toBeInTheDocument();
  });
});

describe('a localized member', () => {
  @entity({ key: 'dish' })
  class Dish implements Entity {
    #id?: EntityId;
    #title?: Readonly<Record<string, string>>;

    @accessor({ type: 'id', hidden: true })
    get id(): EntityId {
      return this.#id;
    }
    set id(value: EntityId) {
      this.#id = value;
    }

    @accessor({ type: 'localized', label: 'Title' })
    get title(): Readonly<Record<string, string>> | undefined {
      return this.#title;
    }
    set title(value: Readonly<Record<string, string>> | undefined) {
      this.#title = value;
    }
  }

  function DishForm({ entity: value }: { entity?: Dish }) {
    const [draft, setDraft] = useState<EntityDraft>({
      title: { es: 'Sopa', en: '' },
    });
    return (
      <EntityForm
        entityConstructor={Dish}
        entity={value}
        values={draft}
        mode={value === undefined ? 'edit' : 'read'}
        onFieldChange={(name, next) =>
          setDraft(current => ({ ...current, [name]: next }))
        }
      />
    );
  }

  it('edits one input per declared locale', async () => {
    const user = userEvent.setup();
    render(<DishForm />);

    expect(screen.getByLabelText('Title (es)')).toHaveValue('Sopa');
    await user.type(screen.getByLabelText('Title (en)'), 'Soup');

    expect(screen.getByLabelText('Title (en)')).toHaveValue('Soup');
    expect(screen.getByLabelText('Title (es)')).toHaveValue('Sopa');
  });

  it("reads in the reader's locale", () => {
    const dish = new Dish();
    dish.title = { es: 'Sopa', en: 'Soup' };
    render(<DishForm entity={dish} />);

    // The spec catalogs default to Spanish.
    expect(screen.getByText('Sopa')).toBeInTheDocument();
    expect(screen.queryByText('Soup')).not.toBeInTheDocument();
  });
});

describe('the built-in Delete', () => {
  it('asks first, naming the record, and deletes only once confirmed', async () => {
    const onDelete = vi.fn();
    render(
      <Harness mode="edit" initial={{ code: 'G-1' }} onDelete={onDelete} />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(
      '¿Eliminar G-1?',
    );
    await userEvent.click(confirmButton());
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('names the entity when the record has nothing filled in', async () => {
    render(<Harness mode="edit" onDelete={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(
      '¿Eliminar gadget?',
    );
  });

  it('asks for the record’s name under the typed policy', async () => {
    render(
      <Harness
        mode="edit"
        initial={{ code: 'G-1' }}
        deletePolicy="typed"
        onDelete={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(
      screen.getByLabelText('Escriba G-1 para confirmar'),
    ).toBeInTheDocument();
  });

  it('asks for the name the entity declares, resolved when it is a reference', async () => {
    // A shipment's first filled-in member is its order's id; its label member
    // is the offering it ships, which another store names.
    @entity({
      domain: 'shipping',
      key: 'shipment',
      labelMember: 'offeringId',
    })
    class Shipment implements Entity {
      #id?: EntityId;
      #orderId?: string;
      #offeringId?: string;
      @accessor({ type: 'id', hidden: true })
      get id(): EntityId {
        return this.#id;
      }
      set id(value: EntityId) {
        this.#id = value;
      }
      @accessor({ type: 'string', references: { entity: 'sales:order' } })
      get orderId(): string | undefined {
        return this.#orderId;
      }
      set orderId(value: string | undefined) {
        this.#orderId = value;
      }
      @accessor({
        type: 'string',
        references: { entity: 'catalog:offering' },
      })
      get offeringId(): string | undefined {
        return this.#offeringId;
      }
      set offeringId(value: string | undefined) {
        this.#offeringId = value;
      }
    }
    const lookup: ReferenceLabelLookup = {
      label: (entityKey, id) =>
        entityKey === 'catalog:offering' && id === 'offering-10'
          ? { status: 'named', label: 'Flange' }
          : { status: 'notFound' },
    };
    render(
      <ReferenceLabelsProvider lookup={lookup}>
        <EntityForm<Shipment>
          entityConstructor={Shipment}
          mode="edit"
          values={{
            id: '79ce50c8-0a1b-4c2d-8e3f-1234567890ab',
            orderId: '0a1b2c3d-0a1b-4c2d-8e3f-1234567890ab',
            offeringId: 'offering-10',
          }}
          deletePolicy="typed"
          onDelete={vi.fn()}
        />
      </ReferenceLabelsProvider>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(
      '¿Eliminar Flange?',
    );
    expect(
      screen.getByLabelText('Escriba Flange para confirmar'),
    ).toBeInTheDocument();
  });

  it('deletes at once under the undo policy, leaving Undo to the host', async () => {
    const onDelete = vi.fn();
    render(
      <Harness
        mode="edit"
        initial={{ code: 'G-1' }}
        deletePolicy="undo"
        onDelete={onDelete}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(onDelete).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('the form as a form (ADR 0028)', () => {
  it('saves on Enter in a field', async () => {
    const onSubmit = vi.fn();
    render(<Harness mode="edit" onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText('Code'), 'G-1{Enter}');

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'G-1' }),
    );
  });

  it('saves nothing on Enter while a save is in flight', async () => {
    const onSubmit = vi.fn();
    render(<Harness mode="edit" isSaving onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText('Code'), '{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('marks a required field before anyone submits', () => {
    render(<Harness mode="edit" onSubmit={vi.fn()} />);

    expect(screen.getByLabelText('Code')).toHaveAttribute(
      'aria-required',
      'true',
    );
    expect(
      screen.getByText('Los campos marcados con * son obligatorios.'),
    ).toBeVisible();
  });

  it('moves focus to a summary of links after a refused save, one per invalid field', async () => {
    function Refusing() {
      const [errors, setErrors] = useState<Record<string, string>>({});
      return (
        <Harness
          mode="edit"
          errors={errors}
          onSubmit={() => setErrors({ code: 'Code es obligatorio' })}
        />
      );
    }
    render(<Refusing />);

    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    const summary = screen.getByTestId('entity-form-error-summary');
    expect(summary).toHaveFocus();
    expect(summary).toHaveAccessibleName('Revise 1 campo antes de guardar');
    const [link] = within(summary).getAllByRole('link');
    expect(within(summary).getAllByRole('link')).toHaveLength(1);

    const code = screen.getByLabelText('Code');
    expect(code).toHaveAttribute('aria-invalid', 'true');
    expect(code).toHaveAccessibleDescription('Code es obligatorio');

    await userEvent.click(link as HTMLElement);
    expect(code).toHaveFocus();

    // Typing leaves the error standing; focus stays where the reader is.
    await userEvent.type(code, 'x');
    expect(code).toHaveFocus();
  });

  it('reads a record as a description list', () => {
    render(<Harness mode="read" entity={makeGadget()} />);

    expect(screen.getAllByRole('term').map(term => term.textContent)).toContain(
      'Code',
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('a pending write while live updates are down', () => {
  it('says it is waiting for the connection', () => {
    render(
      <LiveUpdatesProvider value={{ connection: 'reconnecting' }}>
        <Harness mode="edit" isPending onSubmit={vi.fn()} />
      </LiveUpdatesProvider>,
    );

    expect(
      screen.getAllByRole('button', { name: 'Esperando la conexión…' }).length,
    ).toBeGreaterThan(0);
  });
});

describe('the form’s shortcuts (ADR 0026)', () => {
  it('saves on Mod+S with the caret in a field, and says so on Save', async () => {
    const onSubmit = vi.fn();
    render(<Harness mode="edit" onSubmit={onSubmit} />);

    await userEvent.type(
      screen.getByLabelText('Code'),
      'G-2{Control>}s{/Control}',
    );

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'G-2' }),
    );
    expect(
      screen.getAllByRole('button', { name: 'Guardar' })[0],
    ).toHaveAttribute('aria-keyshortcuts', 'Control+S Meta+S');
  });
});
