import { isFailure } from './predicates.js';
import { lookupFailure } from './registry.js';

/**
 * A failure's own fields — `slug` on a `DuplicateSlug`, `entity` on a
 * `NotFound` — as its problem body carries them beside the envelope, and as a
 * catalog sentence interpolates them.
 *
 * ⚠️ Encoded through the **registered** class, not the instance's
 * constructor, so a failure decoded elsewhere encodes the same way. A failure
 * whose code nothing registered — impossible through the definers — has no
 * fields rather than leaking whatever it carries; anything that is not a
 * typed failure has none either.
 */
export const failureFields = (
  failure: unknown,
): Readonly<Record<string, unknown>> =>
  isFailure(failure)
    ? (lookupFailure(failure.code)?.encodeFields(failure) ?? {})
    : {};
