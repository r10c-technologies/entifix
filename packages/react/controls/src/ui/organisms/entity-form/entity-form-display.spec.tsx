import { accessor, type Entity, entity, type EntityId } from '@entifix/core';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { EntityForm } from './entity-form.js';
import { EntityField } from './entity-form-slots.js';

@entity({ key: 'parcel' })
class Parcel implements Entity {
  #id?: EntityId;
  #name?: string;
  #storageKey?: string;
  #guide?: string;
  #lines: string[] = [];

  @accessor({ type: 'id', hidden: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({ type: 'string', label: 'Name' })
  get name(): string | undefined {
    return this.#name;
  }
  set name(value: string | undefined) {
    this.#name = value;
  }

  @accessor({ type: 'string', label: 'Storage key', display: 'none' })
  get storageKey(): string | undefined {
    return this.#storageKey;
  }
  set storageKey(value: string | undefined) {
    this.#storageKey = value;
  }

  @accessor({ type: 'string', label: 'Guide', display: 'whenSet' })
  get guide(): string | undefined {
    return this.#guide;
  }
  set guide(value: string | undefined) {
    this.#guide = value;
  }

  @accessor({ type: 'scalarCollection', label: 'Notes', display: 'whenSet' })
  get lines(): string[] {
    return this.#lines;
  }
  set lines(value: string[]) {
    this.#lines = value;
  }
}

const parcel = (guide?: string, lines: string[] = []) => {
  const record = new Parcel();
  record.id = 'parcel-1';
  record.name = 'Funda A15';
  record.storageKey = 'receipts/abc';
  record.guide = guide;
  record.lines = lines;
  return record;
};

describe('a form over members that declare where they are drawn', () => {
  it('never draws a member declared none, read or edited', () => {
    const { rerender } = render(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel('G-1')}
        mode="read"
      />,
    );
    expect(screen.queryByText('Storage key')).toBeNull();
    expect(screen.queryByText('receipts/abc')).toBeNull();

    rerender(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel('G-1')}
        mode="edit"
        values={{ name: 'Funda A15', guide: 'G-1' }}
        onFieldChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Storage key')).toBeNull();
  });

  it('leaves an empty whenSet member out of a record being read', () => {
    render(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel(undefined, [])}
        mode="read"
      />,
    );
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.queryByText('Guide')).toBeNull();
    expect(screen.queryByText('Notes')).toBeNull();
  });

  it('draws a whenSet member once it holds a value', () => {
    render(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel('G-1', ['fragile'])}
        mode="read"
      />,
    );
    expect(screen.getByText('Guide')).toBeInTheDocument();
    expect(screen.getByText('G-1')).toBeInTheDocument();
    expect(screen.getByText('Notes')).toBeInTheDocument();
  });

  it('leaves an empty whenSet member to a custom read display', () => {
    render(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel()}
        mode="read"
      >
        <EntityField<Parcel> field="guide" readRender={() => 'Not yet'} />
      </EntityForm>,
    );
    expect(screen.getByText('Not yet')).toBeInTheDocument();
  });

  it('still offers an empty whenSet member to a form being edited', () => {
    render(
      <EntityForm<Parcel>
        entityConstructor={Parcel}
        entity={parcel()}
        mode="edit"
        values={{ name: 'Funda A15', guide: '' }}
        onFieldChange={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Guide')).toBeInTheDocument();
  });
});
