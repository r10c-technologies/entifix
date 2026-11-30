'use client';

import {
  describeEntityColumns,
  type Entity,
  type EntityConstructor,
  type EntityDraft,
  type EntityFieldDescriptor,
  type EntityLinkSelection,
  seedEntityLinkSelection,
} from '@entifix/core';
import { revalidateLogic, useForm, useStore } from '@tanstack/react-form';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  composeEntityFormErrors,
  readFieldErrors,
  restoreEntityDraft,
  seedEntityDraft,
  validationMessagesFrom,
} from './use-entity-form.helpers.js';
import type {
  UseEntityFormOptions,
  UseEntityFormResult,
} from './use-entity-form.types.js';

/**
 * The write half of an entity form: holds the string draft and reports
 * metadata-derived validation, the counterpart to {@link useEntityRecord}
 * (which reads the record it seeds from).
 *
 * It stays out of the transport: it neither fetches nor saves. `onSubmit`
 * receives the validated draft, and the per-entity wrapper reconstructs the
 * domain entity and calls the mutation. The result plugs straight into the
 * agnostic `EntityForm` (`values`/`onFieldChange`/`errors`/`onSubmit`).
 *
 * TanStack Form owns the draft and the submission lifecycle; that is an
 * implementation detail, and the returned shape is deliberately the plain
 * `values`/`errors`/`setField`/`submit`/`isDirty` facade so `EntityForm` — which
 * renders native inputs and knows nothing about any form library — stays
 * agnostic. Fields are therefore never registered through `form.Field`; a
 * form-level validator reporting `{ fields }` reaches them anyway, because
 * `FormApi` creates meta for any field name an error arrives for.
 *
 * `revalidateLogic` is what makes a pristine form quiet: nothing validates until
 * the first submit, and every keystroke revalidates after it. Running one
 * validator under a single cause also keeps a fixed field from holding a stale
 * message left behind by another cause.
 *
 * The seed applies once, so a caller that loads its record after mount keys the
 * form by the record id to reseed — the same convention `EntityForm`'s wrappers
 * already follow.
 */
export function useEntityForm<TEntity extends Entity>({
  entityConstructor,
  descriptors: supplied,
  entity,
  draft,
  fields,
  schema,
  validate,
  translateKey,
  onSubmit,
}: UseEntityFormOptions<TEntity>): UseEntityFormResult {
  // Keyed on the **names**, not the array, so a caller may write the list inline
  // — which every wizard step does, since its field set is part of its own
  // declaration rather than something worth hoisting.
  const scope = fields?.join(',');
  // Supplied descriptors are taken as they are, keyed on their identity: a
  // caller deriving them from data memoizes the derivation, as it would any
  // value a hook keys on.
  const descriptors = useMemo(() => {
    const described =
      supplied ??
      describeEntityColumns(
        entityConstructor as EntityConstructor<TEntity>,
        entity as TEntity | undefined,
      );
    return scope === undefined
      ? described
      : described.filter(descriptor =>
          scope.split(',').includes(descriptor.name),
        );
  }, [supplied, entityConstructor, entity, scope]);
  // A persisted draft is layered over the seed, never substituted for it: the
  // entity decides which members exist, the draft only decides their values.
  // See `restoreEntityDraft` for what a straight substitution costs.
  const restored = draft?.draft;
  const seed = useMemo(
    () =>
      restoreEntityDraft(
        descriptors,
        seedEntityDraft(descriptors, entity),
        restored,
      ),
    [descriptors, entity, restored],
  );

  // The relations the record already carries, so opening a loaded record needs no
  // label lookup and a save keeps whatever embedded shape it arrived in. Seeded
  // once, like the draft — a caller that loads late keys the form by record id.
  const [links, setLinks] = useState<EntityLinkSelection>(() =>
    // A supplied field list names no relation an entity's links could hold.
    supplied === undefined
      ? seedEntityLinkSelection(descriptors, entity as TEntity | undefined)
      : {},
  );

  // Built from the caller's translator: this package holds no catalog, and a
  // tier-3 hook reaching for i18next would make everyone who takes it take
  // i18next too. The controls package's translator answers from its own
  // catalog with no i18n library at all, so a key never reaches the screen.
  const messages = useMemo(
    () => validationMessagesFrom(translateKey),
    [translateKey],
  );

  // A schema's message is authored as a catalog key (`validation.minLength`),
  // because a rule written in one language would reach the user untranslated —
  // the one thing the i18n gate exists to prevent. `defaultValue` keeps an
  // unkeyed literal readable instead of rendering the key back at the user, and
  // `field` is offered as a parameter so a message can name its own label.
  // Supplied by the caller for the same reason the four sentences above are —
  // and this one is `useTranslateKey`'s job rather than `useT`'s, because a
  // schema's message is a key only known at runtime. With nothing supplied the
  // message renders as authored, which is what `defaultValue` always did.
  // How a message names its field: the catalog's word when the member has a
  // `labelKey` and a translator was supplied, so "Cantidad es obligatorio" rather
  // than the accessor's untranslated `label` inside a Spanish sentence. The same
  // resolver reaches a composition's cells, which are described from the child
  // type inside the validator rather than from these descriptors.
  const labelFor = useCallback(
    (descriptor: EntityFieldDescriptor) =>
      descriptor.labelKey !== undefined
        ? translateKey(descriptor.labelKey, { defaultValue: descriptor.label })
        : descriptor.label,
    [translateKey],
  );

  const translateIssue = useCallback(
    (message: string, field: string | undefined) => {
      const descriptor = descriptors.find(entry => entry.name === field);
      return translateKey(message, {
        defaultValue: message,
        field: descriptor === undefined ? field : labelFor(descriptor),
      });
    },
    [translateKey, descriptors, labelFor],
  );

  /**
   * Whether the last {@link submit} reached the caller's `onSubmit`.
   *
   * A ref rather than state: nothing renders from it, and making it state would
   * re-render the whole form on every submit attempt for a value only the
   * caller awaiting `submit()` ever reads.
   */
  const submitted = useRef(false);

  const form = useForm({
    defaultValues: seed,
    // Quiet until the first submit, then revalidate on every change — the
    // behaviour the hand-rolled `submitted` flag used to produce.
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: ({ value }: { value: EntityDraft }) => {
        const { fields, form } = composeEntityFormErrors({
          descriptors,
          values: value,
          messages,
          labelFor,
          schema,
          translateIssue,
          validate,
        });

        if (Object.keys(fields).length === 0 && form === undefined)
          return undefined;
        // `{ fields }` is how a form-level validator addresses individual
        // fields; the bare `form` message is what has no field to sit under.
        return { form, fields };
      },
    },
    onSubmit: ({ value }) => {
      // The engine calls this only when validation passed, so recording that it
      // ran *is* the answer {@link UseEntityFormResult.submit} returns. Reading
      // `form.state.isValid` afterwards would ask the engine a second question
      // whose answer depends on when it settled.
      submitted.current = true;
      return onSubmit(value);
    },
  });

  const values = useStore(form.store, state => state.values);
  const fieldMeta = useStore(form.store, state => state.fieldMeta);
  const formError = useStore(form.store, state => state.errorMap.onDynamic);
  // `isDefaultValue`, not `isDirty`: the draft is dirty when it *differs* from
  // its seed, so editing a field and typing the seed value back is not a change
  // the workspace should autosave.
  const isDefaultValue = useStore(form.store, state => state.isDefaultValue);

  const errors = useMemo(() => readFieldErrors(fieldMeta), [fieldMeta]);

  /**
   * Validate, then submit when clean — and **say whether it went**.
   *
   * The promise is what lets a caller gate on the result. A wizard's "Siguiente"
   * is the step's own submit, and before this it had nothing to wait for:
   * `handleSubmit()`'s promise was discarded, so the only way to learn the
   * outcome was to await a tick and re-read `errors`, which is the trap this
   * hook's own specs worked around.
   */
  const submit = useCallback(async () => {
    submitted.current = false;
    await form.handleSubmit();
    return submitted.current;
  }, [form]);

  // Both halves of a pick, in one call: the id the draft persists and the
  // instance only memory holds.
  const setLink = useCallback(
    (name: string, picked: Entity | undefined) => {
      setLinks(current => ({ ...current, [name]: picked }));
      form.setFieldValue(name, picked?.id == null ? '' : String(picked.id));
    },
    [form],
  );

  // The sidecar half alone. A restored draft holds the id and lost the instance,
  // and something resolved it back — that is not a user pick, so it must not
  // touch the draft: writing the field would be an edit the user did not make,
  // and on a form whose seed *is* the restored draft it would also be a no-op
  // that only risks disagreeing with the engine about equality.
  const hydrateLink = useCallback((name: string, resolved: Entity) => {
    setLinks(current =>
      current[name] === undefined ? { ...current, [name]: resolved } : current,
    );
  }, []);

  // Autosave. The seam lives here rather than in each page, so a form gets
  // persistence by naming a store and no call site threads a draft through.
  //
  // Two properties keep it from writing more than it means to. It writes only
  // while the draft *differs* from its seed — and on mount over a restored
  // draft the seed **is** that draft, so opening a tab re-persists nothing. And
  // it is keyed on `save`, which the port requires to be referentially stable;
  // a new identity per render would make every render a write.
  //
  // Nothing here clears: a draft is spent when the write commits, and this hook
  // never learns whether it did. See `EntityDraftStore.clear`.
  const save = draft?.save;
  useEffect(() => {
    if (!isDefaultValue) save?.(values);
  }, [values, isDefaultValue, save]);

  return {
    values,
    errors,
    formError: typeof formError === 'string' ? formError : undefined,
    setField: form.setFieldValue,
    links,
    setLink,
    hydrateLink,
    submit,
    isDirty: !isDefaultValue,
  };
}
