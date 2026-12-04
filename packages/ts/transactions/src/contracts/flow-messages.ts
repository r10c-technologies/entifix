import {
  type AudienceEntry,
  openStruct,
  registerEvent,
  registerMessage,
} from '@entifix/core';
import { Schema } from 'effect';

import type { OutboxEvent } from './outbox.js';

/**
 * The six things a flow announces about itself. `flow.waiting` is announced
 * only at a wait **past the commit point**: the caller's write has landed, and
 * what the flow waits for — a courier, a person — is someone else's.
 */
export const FLOW_EVENTS = [
  'flow.started',
  'flow.waiting',
  'flow.completed',
  'flow.failed',
  'flow.suspended',
  'flow.stranded',
] as const;
export type FlowEventName = (typeof FLOW_EVENTS)[number];

/** A failure inside an asynchronous message: the problem's code and category. */
const FlowFailure = openStruct({
  code: Schema.NonEmptyString,
  category: Schema.NonEmptyString,
});

/**
 * What a `flow.*` event carries. A `flow.failed` without a failure, or with a
 * failure missing its `code` or `category`, does not decode: a client settling
 * a write must be able to translate why it failed.
 */
export const FlowEventData = Schema.Struct({
  flowId: Schema.String,
  definition: Schema.String,
  slipVersion: Schema.Number,
  step: Schema.optionalKey(Schema.String),
  outcome: Schema.optionalKey(Schema.Unknown),
  failure: Schema.optionalKey(FlowFailure),
  /**
   * On a `flow.failed`: every step before the one that failed was undone, so
   * the flow left nothing behind — a reader shows it `compensated`, not
   * stopped half-way with something for a person to look at.
   */
  compensated: Schema.optionalKey(Schema.Literal(true)),
});
export type FlowEventData = typeof FlowEventData.Type;

const FlowFailedData = Schema.Struct({
  ...FlowEventData.fields,
  failure: FlowFailure,
});

for (const name of FLOW_EVENTS)
  registerEvent(name, name === 'flow.failed' ? FlowFailedData : FlowEventData, {
    versioned: true,
  });

/**
 * The `202` body a flow start answers: the flow's id, and where to watch it —
 * its status read and its stream.
 */
export const FlowAccepted = Schema.Struct({
  flowId: Schema.String,
  links: Schema.Array(
    Schema.Struct({
      rel: Schema.Literals(['status', 'stream']),
      href: Schema.String,
    }),
  ),
});
export type FlowAccepted = typeof FlowAccepted.Type;

registerMessage('flowAccepted', FlowAccepted);

/**
 * The body a flow's `status` link answers: where the flow stands, and why it
 * failed when it did. A browser reads it to settle a write whose outcome it
 * did not hear pushed; a `404` from that link means the flow is not projected
 * yet, never that it failed.
 */
export const FlowStatusBody = Schema.Struct({
  flowId: Schema.String,
  state: Schema.Literals([
    'running',
    'waiting',
    'suspended',
    'completed',
    'compensated',
    'failed',
    'interrupted',
    // A wait's timeout stranded it for a person; like `suspended`, a browser
    // holding it pending keeps it pending — the write neither landed nor failed.
    'stranded',
  ]),
  step: Schema.optionalKey(Schema.String),
  /**
   * `true` once the flow is past its commit point. A `waiting` flow that says
   * so has landed the caller's write; one that does not is parked before it,
   * and a browser holding it pending keeps it pending.
   */
  committed: Schema.optionalKey(Schema.Boolean),
  failure: Schema.optionalKey(FlowFailure),
});
export type FlowStatusBody = typeof FlowStatusBody.Type;

registerMessage('flowStatus', FlowStatusBody);

export interface FlowEventInput {
  readonly name: FlowEventName;
  readonly source: string;
  readonly at: string;
  /** The step this event is about, and its ordinal — the event's version. */
  readonly step: string;
  readonly ordinal: number;
  readonly audience: readonly AudienceEntry[];
  readonly data: FlowEventData;
}

/**
 * Builds a `flow.*` event: id `<flowId>:<step>` so a redelivered announce is
 * the same message, `correlationId` the flow, the step ordinal as version, and
 * an audience that must not be empty.
 */
export const flowEvent = (
  input: FlowEventInput,
): OutboxEvent<FlowEventData> => ({
  name: input.name,
  id: `${input.data.flowId}:${input.step}`,
  source: input.source,
  at: input.at,
  correlationId: input.data.flowId,
  aggregate: { type: 'flow', id: input.data.flowId },
  version: input.ordinal,
  audience: input.audience,
  data: input.data,
});
