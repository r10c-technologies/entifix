'use client';

import type { EntityFieldDescriptor } from '@entifix/core';
import { failureFields } from '@entifix/core/failure-guards';
import { useCallback, useMemo } from 'react';

import { useTranslateKey } from './i18n-context.js';

/**
 * Resolves each descriptor's `labelKey` against the active catalog, leaving the
 * declared `label` in place for members that have no key yet.
 *
 * Done here rather than in `describeEntityColumns` because the same descriptors
 * are the server-side filter allowlist, where a translated label would be
 * meaningless — and because `@entifix/core` (T1) cannot reach
 * `@entifix/i18n` (T2).
 */
export function useLocalizedDescriptors<
  TDescriptor extends EntityFieldDescriptor,
>(descriptors: readonly TDescriptor[]): TDescriptor[] {
  const translate = useTranslateKey();

  return useMemo(
    () =>
      descriptors.map(descriptor =>
        descriptor.labelKey === undefined
          ? descriptor
          : { ...descriptor, label: translate(descriptor.labelKey) },
      ),
    [descriptors, translate],
  );
}

/**
 * Reads one value of an enum member. Falls back to the raw value when the
 * member declared no vocabulary prefix, which is what a `status` of `active`
 * used to render as everywhere.
 */
export function useEnumLabel(): (
  descriptor: EntityFieldDescriptor,
  value: string,
) => string {
  const translate = useTranslateKey();

  return useCallback(
    (descriptor, value) =>
      descriptor.enumLabelKey === undefined
        ? value
        : translate(`${descriptor.enumLabelKey}.${value}`),
    [translate],
  );
}

/** What {@link useEntityNoun} reads off an entity's metadata. */
export interface EntityNounSource {
  readonly name: string;
  readonly key?: string;
  readonly labelKey?: string;
  readonly pluralKey?: string;
}

/**
 * Names an entity in the reader's language — "Marca", "Marcas" — through its
 * declared `labelKey` or `pluralKey`, falling back to its `key`, then its class
 * name, for an entity that declared no catalog entry: what a confirmation or
 * an announcement says when there is no record name to say instead.
 */
export function useEntityNoun(): (
  entity: EntityNounSource,
  form?: 'singular' | 'plural',
) => string {
  const translate = useTranslateKey();

  return useCallback(
    (entity, form = 'singular') => {
      const key = form === 'plural' ? entity.pluralKey : entity.labelKey;
      return key === undefined ? (entity.key ?? entity.name) : translate(key);
    },
    [translate],
  );
}

/** {@link failureFields}, memoised on the failure. */
export function useFailureFields(
  failure: unknown,
): Readonly<Record<string, unknown>> {
  return useMemo(() => failureFields(failure), [failure]);
}

/**
 * Renders a failed request in the reader's language.
 *
 * A typed failure carries its `code` on itself
 * ([ADR 0013](../../../../../docs/adr/0013-failures-are-typed-values-decided-at-the-shell.md)),
 * and its own fields are handed to the sentence, so `errors:duplicateSlug`
 * can say which slug. An error from a service that still answers
 * `{ error, code, detail }` carries its code on `details`. Falling back to
 * `message` keeps a failure that predates the vocabulary — or one raised
 * client-side — readable rather than blank.
 */
export function useErrorMessage(): (error: {
  message: string;
  code?: unknown;
  details?: Record<string, unknown>;
}) => string {
  const translate = useTranslateKey();

  return useCallback(
    error => {
      const code =
        typeof error.code === 'string' ? error.code : error.details?.['code'];
      return typeof code === 'string'
        ? translate(`errors:${code}`, failureFields(error))
        : error.message;
    },
    [translate],
  );
}
