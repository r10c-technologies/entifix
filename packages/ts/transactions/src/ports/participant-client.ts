import type { SlipStep } from '@entifix/business/flow';
import type { EntifixFailure } from '@entifix/core';
import { Context, type Effect } from 'effect';

/** One call a flow makes to a participant, for a step or for its undoing. */
export interface ParticipantCall {
  readonly step: SlipStep;
  /** `action` runs the step's call, `compensation` the call that undoes it. */
  readonly kind: 'action' | 'compensation';
  /**
   * `<flowId>:<step>`, with `:compensation` for an undoing — the participant's
   * `Idempotency-Key`, stable across every redelivery and resume.
   */
  readonly idempotencyKey: string;
  /**
   * Everything the call is given, flat: the step's pinned parameters, the keys
   * it consumes as earlier steps bound them, and — for an undoing — what its
   * own action answered. A path's `:name` and the request body read this and
   * nothing else.
   */
  readonly inputs: Readonly<Record<string, unknown>>;
}

/**
 * Whether a call's failure proves the participant never saw the request: an
 * open breaker or a full bulkhead refused it here, or the transport could not
 * send it at all (`unavailable` with `sent: false`). A flow may undo what ran
 * before such a step as if it had been refused, since nothing it asked for can
 * have happened; any other technical failure leaves the step in doubt.
 */
export const neverSent = (failure: EntifixFailure): boolean =>
  failure.code === 'breakerOpen' ||
  failure.code === 'bulkheadFull' ||
  (failure.code === 'unavailable' &&
    (failure as { readonly sent?: boolean }).sent === false);

/**
 * How a flow reaches its participants
 * ([ADR 0016](../../../../../docs/adr/0016-a-flow-engine-port-and-a-durable-workflow-adapter.md)).
 * The interpreter calls this and nothing else, so the transport — HTTP with a
 * crossing token, or an in-process double — is the composition root's choice.
 * A refusal is the participant's typed failure; anything that kept the call
 * from being answered is a technical one, and a transport that knows the
 * request never left says so with `Unavailable({ sent: false })`.
 */
export interface ParticipantClient {
  readonly call: (
    request: ParticipantCall,
  ) => Effect.Effect<unknown, EntifixFailure>;
}

export class ParticipantClientTag extends Context.Service<
  ParticipantClientTag,
  ParticipantClient
>()('@entifix/transactions/ParticipantClient') {}
