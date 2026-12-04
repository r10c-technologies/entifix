import {
  type FragmentCatalog,
  Slip,
  type SlipStep,
  slipSteps,
} from '@entifix/business/flow';
import {
  decodeProblem,
  type EntifixFailure,
  Failure,
  isFailure,
  JsonBody,
  problemOf,
  Timeout,
  Unavailable,
} from '@entifix/core';
import {
  BulkheadTag,
  CircuitBreakerTag,
  flowEvent,
  type FlowEventName,
  neverSent,
  On,
  OutboxDrainTag,
  OutboxTag,
  ParticipantClientTag,
} from '@entifix/transactions';
import {
  Cause,
  Context,
  Effect,
  Exit,
  Metric,
  Option,
  Schema,
  SchemaTransformation,
} from 'effect';
import {
  Activity,
  DurableClock,
  DurableDeferred,
  Workflow,
} from 'effect/workflow';

import {
  type FlowRecordPatch,
  flowStates,
  FlowStatusStoreTag,
} from '../status/flow-status-store.js';
import { makeBindings } from './bindings.js';

/**
 * A failure as an Activity journals it: the problem body on the way in, the
 * failure its code names on the way out, so a resumed flow sees the typed
 * refusal a participant sent rather than a cast.
 */
export const JournaledFailure: Schema.Codec<EntifixFailure, unknown> =
  Schema.Unknown.pipe(
    Schema.decodeTo(
      Schema.declare((value): value is EntifixFailure => isFailure(value)),
      SchemaTransformation.transform({
        decode: body => decodeProblem(body),
        encode: failure => problemOf(failure),
      }),
    ),
  );

/**
 * How a flow ended, as the workflow's own result: every step ran, or a
 * refusal before the commit point was undone, or an undoing itself failed and
 * the flow stopped where it was — which a person has to look at — or a wait
 * that strands on its timeout ran out, which a person has to look at too.
 */
export const FlowOutcome = Schema.Literals([
  'completed',
  'compensated',
  'failed',
  'stranded',
]);

/**
 * What a wait does when its `timeoutMs` runs out, from its `onTimeout`
 * parameter: answer as if signalled with an outcome a later guard branches
 * on, strand the flow for an operator, or — named neither — fail as any step
 * does, which past the commit point suspends it.
 */
type OnTimeout =
  | { readonly kind: 'outcome'; readonly outcome: string }
  | { readonly kind: 'strand' }
  | { readonly kind: 'fail' };

const onTimeoutOf = (step: SlipStep): OnTimeout => {
  const named = step.parameters?.['onTimeout'];
  if (named === 'strand') return { kind: 'strand' };
  const outcome =
    typeof named === 'object' && named !== null
      ? (named as { readonly outcome?: unknown }).outcome
      : undefined;
  return typeof outcome === 'string'
    ? { kind: 'outcome', outcome }
    : { kind: 'fail' };
};

/** The outcome a wait was answered with: its signal's `outcome`, when a string. */
const outcomeOf = (answer: unknown): string | undefined => {
  const named =
    typeof answer === 'object' && answer !== null
      ? (answer as { readonly outcome?: unknown }).outcome
      : undefined;
  return typeof named === 'string' ? named : undefined;
};

/** The race's answer when a wait that strands on its timeout ran out. */
const STRANDED = Symbol.for('@entifix/workflow/stranded');

/** A durable wait that outlived its timeout before its signal came. */
export class FlowWaitTimedOut extends Failure.timeout<FlowWaitTimedOut>()(
  'FlowWaitTimedOut',
  'flowWaitTimedOut',
  { step: Schema.String },
  { message: ({ step }) => `the wait at '${step}' timed out` },
) {}

/** How long a flow gives each participant call, and each step as a whole. */
export interface FlowDials {
  /** One attempt at a call. */
  readonly attemptTimeoutMs: number;
  /** One run of a step: every attempt together, retries included. */
  readonly stepTimeoutMs: number;
  /**
   * Past the commit point, how long a step keeps being dispatched again after
   * a technical failure before the flow strands (grammar 3). Counted in
   * waits of `resumeAfterMs`, so a replay walks the same number of them.
   */
  readonly stepBoundMs: number;
  /**
   * Past the commit point, how long a suspended step waits on a durable clock
   * before it is dispatched again — no shorter than the participant's breaker
   * stays open, or the next run only meets the same open breaker.
   */
  readonly resumeAfterMs: number;
  /** Segments of one stage run at once. */
  readonly concurrency: number;
}

export const DEFAULT_FLOW_DIALS: FlowDials = {
  attemptTimeoutMs: 10_000,
  stepTimeoutMs: 60_000,
  stepBoundMs: 300_000,
  resumeAfterMs: 10_000,
  concurrency: 4,
};

/**
 * How many times a step suspended past the commit point is dispatched again
 * before the flow strands: the waits that fit in its bound, and at least one.
 */
export const resumesWithin = (
  dials: Pick<FlowDials, 'stepBoundMs' | 'resumeAfterMs'>,
): number =>
  Math.max(1, Math.floor(dials.stepBoundMs / Math.max(1, dials.resumeAfterMs)));

/**
 * Whether waiting can fix a failure past the commit point: a technical one —
 * a breaker open, a bulkhead full, a timeout, a participant down — can; a
 * business refusal, or a protocol failure, which is a bug, cannot.
 */
const waitingCanFix = (failure: EntifixFailure): boolean =>
  Failure.isFamily('technical')(failure) && failure.category !== 'protocol';

/** What the interpreter runs a slip with: the catalog, who announces, the dials. */
export interface InterpreterOptions {
  readonly catalog: FragmentCatalog;
  /** The slice the `flow.*` events are announced from. */
  readonly source: string;
  readonly dials?: Partial<FlowDials>;
  /**
   * One participant's own attempt, step and resume bounds, over `dials` — the same
   * shape the breaker's `dialsFor` and the bulkhead's `permitsFor` take, so a
   * participant's dials are one row set however many guards read them.
   */
  readonly dialsFor?: (
    participant: string,
  ) => Partial<Omit<FlowDials, 'concurrency'>> | undefined;
}

/**
 * The interpreter's options, provided to the workflow it is registered with —
 * the payload is the slip; the catalog and dials are the deployment's.
 */
export class InterpreterOptionsTag extends Context.Service<
  InterpreterOptionsTag,
  InterpreterOptions
>()('@entifix/workflow/InterpreterOptions') {}

/**
 * The one workflow every flow runs as: its payload is the pinned slip and the
 * idempotency key that started it
 * ([ADR 0016](../../../../../docs/adr/0016-a-flow-engine-port-and-a-durable-workflow-adapter.md)).
 * The execution id derives from the key, so the same key is the same flow.
 *
 * Under grammars 1 and 2, a failure past the commit point fails the run and
 * leaves the record `suspended`; nothing dispatches the step again. Grammar 3
 * rolls forward inside the walk instead — a durable clock, then the step
 * again — and strands when its bound runs out.
 */
export const SlipWorkflow = Workflow.make('entifix/slip', {
  payload: { key: Schema.String, slip: Slip },
  idempotencyKey: payload => payload.key,
  success: FlowOutcome,
  // Grammars 1 and 2 end a run with a failure past the commit point; it is
  // never the flow's result.
  error: JournaledFailure,
});

/** The durable wait a `wait` step parks on, addressed by the step's name. */
export const waitFor = (step: string) =>
  DurableDeferred.make(`wait:${step}`, { success: Schema.Unknown });

/** A step's failure, with the step it happened at. */
interface StepFailed {
  readonly step: SlipStep;
  readonly failure: EntifixFailure;
}

const segmentOf = (step: SlipStep) =>
  step.segment === undefined
    ? undefined
    : [step.segment.vendor, step.segment.paymentMethod]
        .filter(Boolean)
        .join('/');

/**
 * A stage's steps as the groups that run at once: one group per segment when
 * every step names one — a basket's vendors, joined before the shared pivot —
 * and otherwise one group, in order.
 */
const groupsOf = (steps: readonly SlipStep[]): readonly SlipStep[][] => {
  if (steps.some(step => segmentOf(step) === undefined)) return [[...steps]];
  const groups = new Map<string, SlipStep[]>();
  for (const step of steps) {
    const key = segmentOf(step) as string;
    groups.set(key, [...(groups.get(key) ?? []), step]);
  }
  return [...groups.values()];
};

/**
 * Interprets a pinned slip of grammar version 1
 * ([ADR 0016](../../../../../docs/adr/0016-a-flow-engine-port-and-a-durable-workflow-adapter.md)):
 * each step is an Activity named after it and keyed `<flowId>:<step>`, so a
 * resumed flow replays what already ran and calls a participant at most once
 * per step. Inside the Activity the call runs under the participant's
 * breaker and bulkhead and the retry budget, each attempt bounded and the
 * step as a whole bounded; nothing retries outside it.
 *
 * - Before and at the commit point, a failure — a breaker already open
 *   included, which fails fast — compensates what succeeded, in reverse, and
 *   the flow ends `compensated`.
 * - After it, the money is taken, so the flow rolls forward, never back.
 *   Under grammar 3 a technical failure suspends the step, a durable clock
 *   waits `resumeAfterMs`, and the step is dispatched again under the same
 *   idempotency key, until it answers or `stepBoundMs` is spent and the flow
 *   strands; a business refusal strands it at once. Under grammars 1 and 2 a
 *   failure there ends the run with the record left `suspended`.
 * - Under grammar 4, a step whose call failed for a technical reason before
 *   or at the commit point is dispatched again under its own key on a
 *   durable clock until its participant answers, and the walk goes on from
 *   that answer; one that refuses is compensated as any refusal is, and one
 *   that never answers stops the flow `failed` there, undoing nothing. An
 *   undoing that fails that way is tried again before the flow stops.
 * - Under grammar 5, a step none of whose calls can have reached its
 *   participant — every attempt refused by an open breaker or a full
 *   bulkhead, or by a connection that was never made — did not happen, so
 *   what ran before it is undone as for a refusal, rather than the flow
 *   stopping in doubt over a write that cannot have landed.
 * - A `wait` step parks the flow on a durable deferred its signal completes,
 *   raced with a durable clock when it names `timeoutMs`; it may name a
 *   `correlation`, so a sender that knows the order rather than the flow can
 *   complete it.
 * - The segments of a stage run at once, bounded, and join before the next.
 *
 * Every transition is announced as a `flow.*` event through the outbox, by an
 * Activity, so it is written once whatever replays. Compensation is explicit
 * rather than a workflow finalizer, so the record says `compensated` only
 * after the last undoing has run — and an undoing that fails stops the flow
 * `failed` at that step instead of pretending.
 */
/** What differs between grammar versions as the walk is interpreted. */
interface Grammar {
  /** Whether a wait past the commit point announces `flow.waiting` (v2). */
  readonly announcesCommittedWaits: boolean;
  /**
   * Whether a step that fails past the commit point is dispatched again on a
   * durable clock, and the flow strands when that stops helping (v3).
   */
  readonly rollsForward: boolean;
  /**
   * Whether a step before or at the commit point whose call failed for a
   * technical reason — an answer lost, a participant gone mid-call — is asked
   * again under its own idempotency key until it answers, and the walk goes
   * on from that answer; and whether an undoing that fails that way is tried
   * again on a durable clock before the flow stops `failed` (v4).
   */
  readonly resolvesDoubt: boolean;
  /**
   * Whether a step whose every call provably never reached its participant —
   * a breaker open, a bulkhead full, a connection refused — is treated as
   * refused rather than in doubt, so what ran before it is undone (v5).
   */
  readonly knowsUnsent: boolean;
}

const walkSlip = (slip: Slip, grammar: Grammar) =>
  Effect.gen(function* () {
    const options = yield* InterpreterOptionsTag;
    const dials = { ...DEFAULT_FLOW_DIALS, ...options.dials };
    const { catalog } = options;
    const steps = slipSteps(slip);
    const ordinalOf = (step: SlipStep) => steps.indexOf(step) + 1;
    const commitPoint = steps.findIndex(
      step => catalog.get(step.ref)?.kind === 'pivot',
    );
    const bindings = makeBindings();
    const done: SlipStep[] = [];
    /** What each wait was answered with, by step name — what a guard reads. */
    const answered = new Map<string, string | undefined>();
    /** Steps a guard passed over; a step guarded on one of them is skipped too. */
    const skipped = new Set<string>();
    /** The wait whose timeout stranded the flow, once one has. */
    let stranded: SlipStep | undefined;
    /** A step whose outcome its participant never told, once one is (v4). */
    let inDoubt: SlipStep | undefined;

    const record = (name: string, patch: FlowRecordPatch) =>
      Activity.make({
        name,
        execute: Effect.flatMap(FlowStatusStoreTag, store =>
          store.update(slip.flowId, patch),
        ).pipe(
          Effect.andThen(
            Metric.update(
              Metric.withAttributes(flowStates, {
                state: patch.state,
                source: options.source,
              }),
              1,
            ),
          ),
          Effect.orDie,
        ),
      });

    const announce = (
      name: FlowEventName,
      step: string,
      ordinal: number,
      failure?: EntifixFailure,
      compensated?: true,
    ) =>
      Activity.make({
        name: `announce:${name}:${step}`,
        execute: Effect.flatMap(OutboxTag, outbox =>
          outbox.enqueue(
            flowEvent({
              name,
              source: options.source,
              at: new Date().toISOString(),
              step: `${name}:${step}`,
              ordinal,
              audience: [
                { kind: 'flow', id: slip.flowId },
                ...(slip.audience ?? []),
              ],
              data: {
                flowId: slip.flowId,
                definition: slip.recipe,
                slipVersion: slip.slipVersion,
                step,
                ...(failure === undefined
                  ? {}
                  : {
                      failure: {
                        code: failure.code,
                        category: failure.category,
                      },
                    }),
                ...(compensated === undefined ? {} : { compensated }),
              },
            }),
          ),
        ).pipe(
          Effect.orDie,
          // On the bus now rather than at the relay's next sweep, where the
          // host provides a drain; inside the activity, so a replay that skips
          // the announcement skips the drain with it.
          Effect.andThen(
            Effect.flatMap(Effect.serviceOption(OutboxDrainTag), drain =>
              Option.isSome(drain) ? drain.value.now : Effect.void,
            ),
          ),
        ),
      });

    /** One call, bounded, under the participant's breaker, bulkhead and budget. */
    const guarded = (
      step: SlipStep,
      attempt: Effect.Effect<unknown, EntifixFailure>,
    ) =>
      Effect.gen(function* () {
        const key = step.participant ?? 'participant';
        const bounds = { ...dials, ...options.dialsFor?.(key) };
        const breaker = yield* CircuitBreakerTag;
        const bulkhead = yield* BulkheadTag;
        const timedOut = () => Effect.fail(new Timeout({ dependency: key }));
        // Whether any attempt may have reached the participant — one that
        // failed other than unsent, or one cut off on the wire by a bound. The
        // last attempt's failure speaks for the step only when none could have
        // (v5); a step's own bound ending is a timeout, never unsent.
        let reached = false;
        const unsent = (failure: EntifixFailure): EntifixFailure =>
          grammar.knowsUnsent && reached && neverSent(failure)
            ? new Unavailable({ dependency: key })
            : failure;
        return yield* breaker
          .guard(key)(
            bulkhead.withPermit(key)(
              attempt.pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    reached = true;
                  }),
                ),
                Effect.timeoutOrElse({
                  duration: bounds.attemptTimeoutMs,
                  orElse: timedOut,
                }),
              ),
            ),
          )
          .pipe(
            Effect.tapError(failure =>
              Effect.sync(() => {
                if (!neverSent(failure)) reached = true;
              }),
            ),
            On(Failure.isFamily('technical')).retry({
              key: { dependency: key },
              idempotent: true,
            }),
            Effect.timeoutOrElse({
              duration: bounds.stepTimeoutMs,
              orElse: timedOut,
            }),
            Effect.mapError(unsent),
          );
      });

    const call = (
      step: SlipStep,
      kind: 'action' | 'compensation',
      resume = 0,
    ) =>
      Activity.make({
        // A step dispatched again past the commit point is a new Activity, so
        // a replay reads each run's own answer rather than the first failure.
        name:
          resume === 0
            ? `${step.step}:${kind}`
            : `${step.step}:${kind}#${String(resume)}`,
        // Whatever the participant answered, as JSON — `undefined` included,
        // which a journal cannot otherwise hold.
        success: JsonBody,
        error: JournaledFailure,
        execute: Effect.flatMap(ParticipantClientTag, participant =>
          guarded(
            step,
            participant.call({
              step,
              kind,
              idempotencyKey:
                kind === 'action'
                  ? `${slip.flowId}:${step.step}`
                  : `${slip.flowId}:${step.step}:compensation`,
              inputs: bindings.inputsFor(step, catalog.get(step.ref), kind),
            }),
          ),
        ),
      });

    const wait = (step: SlipStep) =>
      Effect.gen(function* () {
        const correlation = step.parameters?.['correlation'];
        const accepts = catalog.get(step.ref)?.outcomes;
        const onTimeout = onTimeoutOf(step);
        yield* record(`status:${step.step}:waiting`, {
          state: 'waiting',
          step: step.step,
          waitingFor: step.step,
          ...(typeof correlation === 'string' ? { correlation } : {}),
          ...(accepts === undefined ? {} : { accepts }),
        });
        // Past the commit point the caller's write has landed, and the wait is
        // for someone else — a courier, a person — so the flow says so and a
        // browser holding the write pending can let it go. Before it, nothing
        // has landed, and the flow stays silent.
        if (
          grammar.announcesCommittedWaits &&
          commitPoint !== -1 &&
          steps.indexOf(step) > commitPoint
        )
          yield* announce('flow.waiting', step.step, ordinalOf(step));
        const signalled = DurableDeferred.await(waitFor(step.step));
        const timeoutMs = step.parameters?.['timeoutMs'];
        // A durable race, so a replay answers the branch that won rather than
        // racing again.
        const answer =
          typeof timeoutMs === 'number'
            ? yield* DurableDeferred.raceAll({
                name: `race:${step.step}`,
                success: Schema.Unknown,
                error: FlowWaitTimedOut,
                effects: [
                  signalled,
                  DurableClock.sleep({
                    name: `timeout:${step.step}`,
                    duration: timeoutMs,
                  }).pipe(
                    Effect.andThen(
                      // An outcome answers as a signal would; a strand and a
                      // plain failure both fail the race, and are told apart
                      // below — so the journaled race is the same either way.
                      onTimeout.kind === 'outcome'
                        ? Effect.succeed<unknown>({
                            outcome: onTimeout.outcome,
                          })
                        : Effect.fail(
                            new FlowWaitTimedOut({ step: step.step }),
                          ),
                    ),
                  ),
                ],
              }).pipe(
                Effect.catchTag('FlowWaitTimedOut', timedOut =>
                  onTimeout.kind === 'strand'
                    ? Effect.succeed<unknown>(STRANDED)
                    : Effect.fail(timedOut),
                ),
              )
            : yield* signalled;
        if (answer === STRANDED) {
          stranded = step;
          return;
        }
        answered.set(step.step, outcomeOf(answer));
        bindings.record(step, catalog.get(step.ref), answer);
        yield* record(`status:${step.step}:resumed`, {
          state: 'running',
          step: step.step,
        });
      });

    const pastCommit = (step: SlipStep) =>
      commitPoint !== -1 && steps.indexOf(step) > commitPoint;

    /**
     * A step past the commit point under grammar 3: a technical failure
     * suspends it, a durable clock waits, and it is dispatched again — the
     * participant answers the same idempotency key — until it answers or its
     * bound runs out, when the flow strands. A business refusal strands at
     * once, since waiting does not change an answer.
     */
    const rollForward = (step: SlipStep) =>
      Effect.gen(function* () {
        const key = step.participant ?? 'participant';
        const bounds = { ...dials, ...options.dialsFor?.(key) };
        const resumes = resumesWithin(bounds);
        for (let resume = 0; ; resume++) {
          const exit = yield* Effect.exit(call(step, 'action', resume));
          if (Exit.isSuccess(exit)) {
            if (resume > 0)
              yield* record(`status:${step.step}:resumed`, {
                state: 'running',
                step: step.step,
              });
            return { answer: exit.value } as const;
          }
          const failure = Cause.findErrorOption(exit.cause);
          // No typed failure — a defect, which is a bug that waiting does
          // not fix — strands as a refusal does, with nothing to name.
          if (
            Option.isNone(failure) ||
            !waitingCanFix(failure.value) ||
            resume >= resumes
          ) {
            stranded = step;
            return {
              stranded: Option.getOrUndefined(failure),
            } as const;
          }
          if (resume === 0) {
            yield* record(`status:${step.step}:suspended`, {
              state: 'suspended',
              step: step.step,
            });
            yield* announce(
              'flow.suspended',
              step.step,
              ordinalOf(step),
              failure.value,
            );
          }
          yield* DurableClock.sleep({
            name: `resume:${step.step}#${String(resume + 1)}`,
            duration: bounds.resumeAfterMs,
          });
        }
      });

    /**
     * Dispatches `step` again on a durable clock while it fails for a
     * technical reason, within its bound (v4): an action whose answer was lost
     * replays what the participant did under the same idempotency key, and an
     * undoing is tried until its participant is back. Answers how it ended —
     * `answered`, `refused` with a typed failure waiting does not fix, or
     * `unresolved` once the bound is spent.
     */
    const retried = (
      step: SlipStep,
      kind: 'action' | 'compensation',
      first: number,
    ) =>
      Effect.gen(function* () {
        const key = step.participant ?? 'participant';
        const bounds = { ...dials, ...options.dialsFor?.(key) };
        const resumes = resumesWithin(bounds);
        let reached = false;
        for (let resume = first; ; resume++) {
          if (resume > first || first > 0)
            yield* DurableClock.sleep({
              name: `${kind === 'action' ? 'resolve' : 'undo'}:${step.step}#${String(resume)}`,
              duration: bounds.resumeAfterMs,
            });
          const exit = yield* Effect.exit(call(step, kind, resume));
          if (Exit.isSuccess(exit)) return { answered: exit.value } as const;
          const failure = Cause.findErrorOption(exit.cause);
          if (Option.isNone(failure) || !waitingCanFix(failure.value))
            return { refused: Option.getOrUndefined(failure) } as const;
          if (!neverSent(failure.value)) reached = true;
          if (resume >= resumes)
            return { unresolved: failure.value, reached } as const;
        }
      });

    /**
     * Undoes one step that ran. Under v4 an undoing that fails for a technical
     * reason is tried again on a durable clock, within the step's bound, so a
     * participant away for a moment does not leave its write behind.
     */
    const undo = (step: SlipStep) =>
      grammar.resolvesDoubt
        ? retried(step, 'compensation', 0).pipe(
            Effect.map(ended => 'answered' in ended),
          )
        : Effect.exit(call(step, 'compensation')).pipe(
            Effect.map(Exit.isSuccess),
          );

    /** Why the flow stranded, when a step's failure is what stranded it. */
    let strandedBy: EntifixFailure | undefined;

    /** One step, its failure tagged with where it happened. */
    const run = (step: SlipStep) =>
      Effect.gen(function* () {
        // A stranded flow runs nothing more, in any group of the stage.
        if (stranded !== undefined) return;
        if (step.guard !== undefined) {
          const { wait: guardedOn, outcomes } = step.guard;
          const outcome = answered.get(guardedOn);
          if (
            skipped.has(guardedOn) ||
            outcome === undefined ||
            !outcomes.includes(outcome)
          ) {
            skipped.add(step.step);
            return;
          }
        }
        if (catalog.get(step.ref)?.kind === 'wait')
          return yield* wait(step).pipe(
            Effect.mapError((failure): StepFailed => ({ step, failure })),
          );
        yield* record(`status:${step.step}:running`, {
          state: 'running',
          step: step.step,
        });
        if (grammar.rollsForward && pastCommit(step)) {
          const rolled = yield* rollForward(step);
          if ('stranded' in rolled) {
            strandedBy = rolled.stranded;
            return;
          }
          bindings.record(step, catalog.get(step.ref), rolled.answer);
          return;
        }
        const compensatable = catalog.get(step.ref)?.kind === 'compensatable';
        const exit = yield* Effect.exit(
          call(step, 'action').pipe(
            Effect.mapError((failure): StepFailed => ({ step, failure })),
          ),
        );
        if (Exit.isSuccess(exit)) {
          bindings.record(step, catalog.get(step.ref), exit.value);
          if (compensatable) done.push(step);
          return;
        }
        const failed = Cause.findErrorOption(exit.cause);
        // The call failed with its outcome unknown: the participant may have
        // done it and lost the answer. Asked again under the same key, it says
        // which — and the walk goes on from its answer, so a write that landed
        // is never undone as if it had not, nor a pivot rolled back (v4).
        if (
          grammar.resolvesDoubt &&
          Option.isSome(failed) &&
          waitingCanFix(failed.value.failure)
        ) {
          const resolved = yield* retried(step, 'action', 1);
          if ('answered' in resolved) {
            bindings.record(step, catalog.get(step.ref), resolved.answered);
            if (compensatable) done.push(step);
            return;
          }
          // Under v5 a step no call of which ever left was not done, and is
          // undone as a refusal would be: only one that may have landed is
          // in doubt.
          if (
            'unresolved' in resolved &&
            (!grammar.knowsUnsent ||
              resolved.reached ||
              !neverSent(failed.value.failure))
          )
            inDoubt = step;
        }
        return yield* Effect.failCause(exit.cause);
      });

    yield* announce('flow.started', 'started', 0);
    /**
     * The version a flow's one ending is announced at: past every step's, so
     * a reader that keeps the newest version takes it over the `waiting` or
     * `suspended` its last step announced first — which shared that step's
     * ordinal, and left a stranded flow reading `suspended` forever.
     */
    const ending = steps.length + 1;

    for (const stage of slip.stages) {
      const exits = yield* Effect.forEach(
        groupsOf(stage.steps),
        group => Effect.exit(Effect.forEach(group, run, { discard: true })),
        { concurrency: dials.concurrency },
      );
      // The earliest step that failed decides; a group's failure is its own.
      const [first] = exits
        .flatMap(exit =>
          Exit.isFailure(exit)
            ? // A durable race fails with its losers' interruptions beside
              // the failure that won, so the failure is looked for.
              exit.cause.reasons
                .filter(Cause.isFailReason)
                .map(reason => reason.error)
            : [],
        )
        .sort((a, b) => ordinalOf(a.step) - ordinalOf(b.step));
      if (first === undefined) {
        if (stranded === undefined) continue;
        yield* record(`status:${stranded.step}:stranded`, {
          state: 'stranded',
          step: stranded.step,
        });
        yield* announce('flow.stranded', stranded.step, ending, strandedBy);
        return 'stranded' as const;
      }

      const { step, failure } = first;
      if (commitPoint === -1 || steps.indexOf(step) <= commitPoint) {
        // A step still in doubt may have landed, and nothing can undo what is
        // not known: the flow stops there, for a person to look at.
        const unresolved = inDoubt === undefined ? [] : [inDoubt];
        for (const undone of [...unresolved, ...[...done].reverse()]) {
          if (undone !== inDoubt && (yield* undo(undone))) continue;
          yield* record(`status:${undone.step}:failed`, {
            state: 'failed',
            step: undone.step,
          });
          yield* announce('flow.failed', undone.step, ending, failure);
          return 'failed' as const;
        }
        yield* record(`status:${step.step}:compensated`, {
          state: 'compensated',
          step: step.step,
        });
        yield* announce('flow.failed', step.step, ending, failure, true);
        return 'compensated' as const;
      }

      yield* record(`status:${step.step}:suspended`, {
        state: 'suspended',
        step: step.step,
      });
      yield* announce('flow.suspended', step.step, ordinalOf(step), failure);
      return yield* Effect.fail(failure).pipe(
        Effect.provideService(Workflow.SuspendOnFailure, true),
      );
    }

    yield* record('status:completed', { state: 'completed' });
    yield* announce('flow.completed', 'completed', ending);
    return 'completed' as const;
  });

/**
 * One interpreter per grammar version a slip can be written in. A flow runs
 * to its end under the grammar it started with, so a change to how steps are
 * walked — their order, their Activity names — is a new entry here, never an
 * edit to an existing one; the journal replay holds every entry to its
 * recorded command sequence.
 */
const INTERPRETERS = {
  1: (slip: Slip) =>
    walkSlip(slip, {
      announcesCommittedWaits: false,
      rollsForward: false,
      resolvesDoubt: false,
      knowsUnsent: false,
    }),
  2: (slip: Slip) =>
    walkSlip(slip, {
      announcesCommittedWaits: true,
      rollsForward: false,
      resolvesDoubt: false,
      knowsUnsent: false,
    }),
  3: (slip: Slip) =>
    walkSlip(slip, {
      announcesCommittedWaits: true,
      rollsForward: true,
      resolvesDoubt: false,
      knowsUnsent: false,
    }),
  4: (slip: Slip) =>
    walkSlip(slip, {
      announcesCommittedWaits: true,
      rollsForward: true,
      resolvesDoubt: true,
      knowsUnsent: false,
    }),
  5: (slip: Slip) =>
    walkSlip(slip, {
      announcesCommittedWaits: true,
      rollsForward: true,
      resolvesDoubt: true,
      knowsUnsent: true,
    }),
} as const satisfies Record<Slip['slipVersion'], (slip: Slip) => unknown>;

/** Every `slipVersion` the interpreter walks — each must have a journal. */
export const interpretedSlipVersions: readonly number[] =
  Object.keys(INTERPRETERS).map(Number);

export const interpretSlip = (slip: Slip) =>
  INTERPRETERS[slip.slipVersion](slip);

/** The interpreter registered with the workflow engine, with its options. */
export const SlipWorkflowLayer = (options: InterpreterOptions) =>
  SlipWorkflow.toLayer(payload =>
    interpretSlip(payload.slip).pipe(
      Effect.provideService(InterpreterOptionsTag, options),
    ),
  );
