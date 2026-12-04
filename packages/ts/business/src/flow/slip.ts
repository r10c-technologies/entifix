import { ProtocolFailure } from '@entifix/core';
import { Effect, Schema } from 'effect';

/**
 * The grammar version a slip is written in. An interpreter branches on it, so a
 * flow that started under one grammar finishes under that grammar even after
 * the next one ships.
 */
export const SLIP_VERSION = 5 as const;

/**
 * Every grammar version a stored slip may be written in. A flow started under
 * an earlier one still decodes and finishes under it.
 *
 * - `1` — the walk as first shipped.
 * - `2` — the same walk, and a wait past the commit point announces
 *   `flow.waiting`: the caller's write has landed and what is left is someone
 *   else's, so a browser holding the write pending can let it go.
 * - `3` — the same walk, and a step that fails past the commit point rolls
 *   forward: a technical failure suspends it, a durable clock waits, and it is
 *   dispatched again until it answers or its bound is spent and the flow
 *   strands; a business refusal there strands it at once.
 * - `4` — the same walk, and doubt is resolved before and at the commit
 *   point: a step whose call failed for a technical reason is asked again
 *   under its own idempotency key on a durable clock until it answers, and
 *   the walk goes on from that answer — a write that landed is never undone
 *   as if it had not, nor a pivot rolled back; an undoing that fails that way
 *   is tried again within the step's bound before the flow stops `failed`.
 * - `5` — the same walk, and a step none of whose calls can have reached its
 *   participant (an open breaker, a full bulkhead, a refused connection) is
 *   not in doubt: what ran before it is undone, as for a refusal.
 */
export const SLIP_VERSIONS = [1, 2, 3, 4, SLIP_VERSION] as const;

const Call = Schema.Struct({
  method: Schema.Literals(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: Schema.String,
});

/**
 * Tags that place a step in a segment of the flow: whose lines, which payment.
 * `entitlements` are the facts verified for the party the segment acts for —
 * a vendor's provisioning, never the caller's — and a segment's steps are
 * checked against them beside the flow's context.
 */
export const SlipSegment = Schema.Struct({
  vendor: Schema.optionalKey(Schema.String),
  paymentMethod: Schema.optionalKey(Schema.String),
  entitlements: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type SlipSegment = typeof SlipSegment.Type;

/**
 * A step that runs only when an earlier wait was answered with one of
 * `outcomes` — the one branch a slip can take, decided by what the wait was
 * told rather than by anything known at composition. A step guarded on a wait
 * that was itself skipped is skipped too.
 */
export const SlipGuard = Schema.Struct({
  /** The step name of the wait, earlier in the slip. */
  wait: Schema.String,
  outcomes: Schema.Array(Schema.String),
});
export type SlipGuard = typeof SlipGuard.Type;

/** One pinned step: a fragment reference and everything resolved for it. */
export const SlipStep = Schema.Struct({
  /** `id@version`, pinned when the slip was composed. */
  ref: Schema.String,
  /** Unique within the slip; what an Activity is named after (`segment:step`). */
  step: Schema.String,
  cardinality: Schema.Literals(['one', 'perVendor', 'perLine']),
  segment: Schema.optionalKey(SlipSegment),
  /** The line a `perLine` step was expanded for, by the recipe's key. */
  line: Schema.optionalKey(Schema.String),
  participant: Schema.optionalKey(Schema.String),
  call: Schema.optionalKey(Call),
  compensation: Schema.optionalKey(Call),
  /** Configuration pinned at composition — a hold's expiry, a limit. */
  parameters: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  guard: Schema.optionalKey(SlipGuard),
});
export type SlipStep = typeof SlipStep.Type;

export const SlipStage = Schema.Struct({
  name: Schema.String,
  steps: Schema.Array(SlipStep),
});
export type SlipStage = typeof SlipStage.Type;

/** Who may receive what the flow announces — the envelope's audience. */
export const SlipAudienceEntry = Schema.Struct({
  kind: Schema.Literals(['organization', 'party', 'flow']),
  id: Schema.String,
  digest: Schema.optionalKey(Schema.String),
});
export type SlipAudienceEntry = typeof SlipAudienceEntry.Type;

/** Which variant each use case resolved to, and by which rule. */
export const SlipResolution = Schema.Struct({
  useCase: Schema.String,
  variant: Schema.String,
  rule: Schema.Number,
});
export type SlipResolution = typeof SlipResolution.Type;

/**
 * A routing slip: ordered stages of pinned steps, composed once at start and
 * stored as the flow's payload. Changing a recipe or a fragment never changes a
 * flow that has already started.
 */
export const Slip = Schema.Struct({
  slipVersion: Schema.Literals(SLIP_VERSIONS),
  flowId: Schema.String,
  recipe: Schema.String,
  /** The recipe demands a commit point even with no retriable step (a checkout). */
  requiresCommitPoint: Schema.optionalKey(Schema.Boolean),
  stages: Schema.Array(SlipStage),
  resolution: Schema.Array(SlipResolution),
  composedAt: Schema.String,
  /**
   * Who the flow's `flow.*` events reach beside the flow itself — the
   * organizations and parties it acts for, pinned when it was composed.
   */
  audience: Schema.optionalKey(Schema.Array(SlipAudienceEntry)),
});
export type Slip = typeof Slip.Type;

/**
 * Decodes a stored or received slip. An unknown `slipVersion`, like any shape
 * the grammar does not describe, is a protocol failure: an interpreter must
 * never guess at a grammar it was not built for.
 */
export const decodeSlip = (
  input: unknown,
): Effect.Effect<Slip, ProtocolFailure> =>
  Schema.decodeUnknownEffect(Slip)(input).pipe(
    Effect.mapError(
      error =>
        new ProtocolFailure({
          reason: `the slip does not decode: ${error.message}`,
        }),
    ),
  );

/** Encodes a slip as the workflow payload it travels as. */
export const encodeSlip = (slip: Slip): unknown =>
  Schema.encodeSync(Slip)(slip);

/** Every step of a slip, in the order it runs. */
export const slipSteps = (slip: Slip): readonly SlipStep[] =>
  slip.stages.flatMap(stage => stage.steps);
