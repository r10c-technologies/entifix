import type {
  EntifixFailure,
  Entity,
  EntityConstructor,
  EntityDraft,
  EntityDraftValue,
  EntityFieldDescriptor,
  EntityLinkSource,
  EntityMetadataDocument,
} from '@entifix/core';
import type { ReactNode } from 'react';

import type { RenderLink } from '../../actions/index.js';

/** Whether the form shows values as text (`read`) or as inputs (`edit`). */
export type EntityFormMode = 'read' | 'edit';

/** What a custom edit control for one field is handed. */
export interface EntityFieldRenderContext {
  draft: EntityDraft;
  value: string;
  setField: (name: string, value: EntityDraftValue) => void;
  /** The id the field's label points at — put it on your control. */
  id: string;
}

/**
 * A field as the form finally renders it: the metadata descriptor plus the
 * per-field overrides a caller supplied through an `<EntityField>` slot.
 */
export interface EntityFormField<
  TEntity extends Entity,
> extends EntityFieldDescriptor {
  /** Replaces the default edit control. */
  render?: (context: EntityFieldRenderContext) => ReactNode;
  /** Replaces the default read display. */
  readRender?: (entity: TEntity | undefined) => ReactNode;
  /** True when the field has no backing entity member (slot-only field). */
  virtual?: boolean;
}

export interface EntityFormProps<TEntity extends Entity> {
  /** Metadata source. Fields, labels and types derive from its accessors. */
  entityConstructor: EntityConstructor<TEntity>;
  /**
   * The fields to draw, supplied rather than derived from the constructor's
   * accessors — for a form whose fields are business data, such as the
   * characteristics a specification version declares. The constructor still
   * names the record: its noun, its label and what a clone copies. Each
   * descriptor is drawn and read like a derived one, so its `name` is the draft
   * key and the member read display reads from `entity`.
   *
   * entifix learns nothing about where the descriptors came from, and a class
   * synthesized at runtime to carry them stays the rejected alternative: it
   * would make every consumer of the metadata a reader of the caller's data.
   * Pair it with `useEntityForm({ descriptors })`, which validates the same
   * list.
   */
  descriptors?: readonly EntityFieldDescriptor[];
  /** The record being viewed/edited. The read display and, in a wrapper, the
   *  initial draft both come from it; omit for a create form. */
  entity?: TEntity;

  /** The current draft. The form is controlled — a host (the `useEntityForm`
   *  hook or a `useState`) owns this and updates it via `onFieldChange`. */
  values?: EntityDraft;
  /**
   * Called when one field changes.
   *
   * The value is a union rather than a string because a `composition`
   * member's is its list of rows — the one member with no lossless string form.
   * Every scalar editor still writes a string, so a host that only edits
   * scalars is unaffected.
   */
  onFieldChange?: (name: string, value: EntityDraftValue) => void;

  /**
   * A search/browse source per reference, keyed by accessor name. A `link` field
   * with a source gets the full editor; one without keeps its read-only display,
   * which is what a form that only shows a relation still wants.
   *
   * A **`string`** field with a source gets the same editor, because a foreign
   * key whose target lives in another slice's store cannot be a typed `link` at
   * all and is a plain id member. The editor does not know the
   * difference — it writes the target's id into the draft either way.
   *
   * A key naming any other member throws: `linkCollection` has no editor
   * anywhere yet, and a `boolean`/`enum`/`number`/`date` can never name another
   * record, so the entry could only be dropped — and a dropped source looks
   * exactly like a member the entity declared read-only.
   *
   * A registry rather than a slot per relation: the whole point is that an entity
   * declaring a reference needs no bespoke control. The sources are built by the
   * caller because fetching them is the integration layer's job, and this package
   * cannot reach it.
   */
  // A source's target is another entity entirely, so it cannot be expressed in
  // terms of `TEntity`; the input it feeds is instantiated per field anyway.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  linkSources?: Record<string, EntityLinkSource<any>>;
  /**
   * A relation was set or cleared. The instance travels alongside the id the
   * draft holds, so a host can remember it — an id alone cannot be written as an
   * embedded relation.
   */
  onLinkChange?: (name: string, entity: Entity | undefined) => void;

  /** Force a mode. Omit to let the form own it (with the built-in toggle). */
  mode?: EntityFormMode;
  /** Initial mode when uncontrolled. Defaults to `read` with an `entity`, else
   *  `edit` (a create form opens ready to type). */
  defaultMode?: EntityFormMode;
  onModeChange?: (mode: EntityFormMode) => void;

  /** Per-field validation messages, keyed by field name. */
  errors?: Record<string, string>;
  /**
   * A validation message that belongs to no single field — a rule spanning two
   * of them. Rendered above the actions, since no row can host it.
   */
  formError?: string;

  onSubmit?: (draft: EntityDraft) => void;
  onDelete?: () => void;
  /**
   * How the built-in Delete is made safe: `confirm` (the default) asks in an
   * alert dialog, `typed` asks for the record's name first, and `undo` deletes
   * at once — the host offers Undo, since only it can put the record back.
   */
  deletePolicy?: 'confirm' | 'typed' | 'undo';

  /**
   * What this caller may do with the entity, as served by
   * `GET /api/<entity>/$metadata` and already filtered against the verified
   * principal.
   *
   * **Optional, and absent means "as before".** Without it the form renders Save
   * and Delete exactly as it always has, so a call site that has not migrated is
   * unaffected. This is not a security control — hiding a button protects
   * nothing; the route guard does. It is what stops a screen offering an action
   * the service will refuse.
   */
  metadata?: EntityMetadataDocument;
  /** The document is still in flight; the action row renders as a skeleton. */
  isMetadataLoading?: boolean;
  /**
   * A declared use case was invoked, by its `key`. The form renders the button
   * and asks for confirmation where the descriptor says to; performing the act
   * is the caller's — the browser must never import a use-case class.
   */
  onUseCase?: (key: string) => void;
  /**
   * The verb forms the caller can open, by name. A verb that takes input is
   * offered only when it names one of these; `onUseCase` then receives its key
   * and the caller opens that form. Absent, such verbs are not offered.
   */
  verbForms?: readonly string[];

  /**
   * Copies the record into a new draft, dropping the members declared
   * `@accessor({ resetOnClone: true })` and always the id.
   *
   * A prop rather than something the form does by itself, because the *result*
   * of a clone is a navigation — a create form holding the copy — and this
   * package knows no router. The form supplies the cleaned draft
   * (`cloneEntityDraft`); where it lands is the caller's.
   *
   * Absent renders no Clone action.
   */
  onClone?: (draft: EntityDraft) => void;

  /**
   * Render the **fields and nothing else** — no heading, no action row.
   *
   * For a form hosted inside something that already owns those controls: a
   * wizard step sits under the wizard's own heading and advances with the
   * wizard's own footer, so a second heading and a Save button beside Siguiente
   * would be two controls for one job, and the Save would commit a partial
   * record mid-flow.
   *
   * Opt-in and defaulted off, so every existing form is untouched.
   */
  embedded?: boolean;
  isLoading?: boolean;
  /**
   * What holds the form's shape while the record is in flight.
   *
   * `true` (the default) renders the built-in placeholder — one label+control
   * pair per resolved field, so the swap to the real rows shifts nothing. A node
   * replaces that default; `false` renders no placeholder at all.
   *
   * The placeholder *replaces* the field rows; it never stacks above them.
   */
  skeleton?: boolean | ReactNode;
  isSaving?: boolean;
  /**
   * A write the server handed to a flow that has not settled yet. The fields
   * keep what was typed, and Save waits, until the flow's outcome arrives.
   */
  isPending?: boolean;
  isDeleting?: boolean;
  /** The failure of the last load/save, shown as an alert. */
  error?: EntifixFailure;
  /** Loads the record again — what a failed load offers as Retry. */
  onRetry?: () => void;
  /**
   * What a save refused as `staleRevision` offers, when `error` is one: the
   * record changed underneath the form (ADR 0032). The fields keep what was
   * typed either way, and **nothing here saves** — the person decides, then
   * presses Save again.
   *
   * `onKeepMine` takes the newer revision as the one the next Save names, so
   * that Save replaces the newer version with what was typed. `onLoadCurrent`
   * drops what was typed and loads the record as it now stands. Each button
   * renders only when its handler is given.
   */
  onKeepMine?: () => void;
  onLoadCurrent?: () => void;

  /** Link to return to, rendered as a `Back` action. Omit to hide it. */
  backHref?: string;
  /**
   * Renders the `Back` link. Defaults to a plain anchor, which a client-routed
   * host experiences as a full document load. See {@link RenderLink}.
   */
  renderLink?: RenderLink;
  /** Heading for the card. Defaults to a generic label. */
  title?: ReactNode;

  /** Customization slots — see `entity-form-slots`. */
  children?: ReactNode;
}
