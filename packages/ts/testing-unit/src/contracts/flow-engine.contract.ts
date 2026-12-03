import {
  defineCatalog,
  defineFragment,
  type FragmentCatalog,
  type FragmentDescriptor,
  fragmentRef,
  type Slip,
  type SlipStep,
} from '@entifix/business/flow';
import { Declined } from '@entifix/core';
import type { FlowEngine } from '@entifix/transactions';
import { Effect, Schedule, Schema } from 'effect';
import { describe, expect, it } from 'vitest';

import type { FakeParticipant } from '../doubles/flow-engine.js';

const contract = {
  input: Schema.Unknown,
  output: Schema.Unknown,
  failure: Schema.Unknown,
};

const fragment = (
  id: string,
  kind: FragmentDescriptor['kind'],
): FragmentDescriptor =>
  defineFragment({
    id: `contract.${id}`,
    version: 1,
    module: 'contract',
    kind,
    participant: 'contract',
    call: { method: 'POST', path: `/api/${id}` },
    ...(kind === 'compensatable'
      ? { compensation: { method: 'DELETE', path: `/api/${id}/:id` } as const }
      : {}),
    cardinality: 'one',
    contract,
  });

const hold = fragment('hold', 'compensatable');
const take = fragment('take', 'pivot');
const settle = fragment('settle', 'retriable');
const wait = fragment('await', 'wait');
/** A wait that declares what it is answered with, for guards to branch on. */
const report = defineFragment({
  ...fragment('report', 'wait'),
  outcomes: ['delivered', 'refused'],
});
const close = fragment('close', 'retriable');
const restore = fragment('restore', 'retriable');

/** The catalog every case composes its slips from. */
export const flowEngineContractCatalog: FragmentCatalog = defineCatalog([
  hold,
  take,
  settle,
  wait,
  report,
  close,
  restore,
]);

const stepOf = (descriptor: FragmentDescriptor): SlipStep => ({
  ref: fragmentRef(descriptor),
  step: descriptor.id.replace('contract.', ''),
  cardinality: 'one',
});

const slipOf = (
  flowId: string,
  steps: readonly FragmentDescriptor[],
): Slip => ({
  slipVersion: 1,
  flowId,
  recipe: 'contract',
  stages: [{ name: 'main', steps: steps.map(stepOf) }],
  resolution: [],
  composedAt: '2026-01-01T00:00:00.000Z',
});

/**
 * take ▸ report ▸ close (on `delivered`) ▸ restore (on `refused` or the
 * timeout's `unanswered`): the one branch a slip can take, on a wait's answer.
 */
const branchingSlip = (
  flowId: string,
  report: Readonly<Record<string, unknown>> = {},
): Slip => ({
  ...slipOf(flowId, []),
  stages: [
    {
      name: 'main',
      steps: [
        { ref: fragmentRef(take), step: 'take', cardinality: 'one' },
        {
          ref: 'contract.report@1',
          step: 'report',
          cardinality: 'one',
          parameters: { correlation: `parcel-${flowId}`, ...report },
        },
        {
          ref: fragmentRef(close),
          step: 'close',
          cardinality: 'one',
          guard: { wait: 'report', outcomes: ['delivered'] },
        },
        {
          ref: fragmentRef(restore),
          step: 'restore',
          cardinality: 'one',
          guard: { wait: 'report', outcomes: ['refused', 'unanswered'] },
        },
      ],
    },
  ],
});

/** A participant that succeeds, remembering every step it was called for. */
const recording = () => {
  const called: string[] = [];
  const participant: FakeParticipant = step => {
    called.push(step.step);
    return Effect.succeed({ ok: true });
  };
  return { called, participant };
};

const failing =
  (failAt: string): FakeParticipant =>
  step =>
    step.step === failAt
      ? Effect.fail(new Declined({ reason: 'refused' }))
      : Effect.succeed({ ok: true });

const succeeding: FakeParticipant = () => Effect.succeed({ ok: true });

/**
 * What every {@link FlowEngine} must guarantee, whatever runs it: a start is
 * idempotent on its key, a failure before the commit point compensates and one
 * after it suspends, a wait takes the signal it waits for and no other, and an
 * unknown flow is a typed `FlowNotFound`.
 *
 * `make` builds a fresh engine over the contract's catalog and the participant
 * a case supplies.
 */
export const describeFlowEngineContract = (
  name: string,
  make: (
    catalog: FragmentCatalog,
    participant: FakeParticipant,
  ) => FlowEngine | Promise<FlowEngine>,
): void => {
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
  /**
   * How long a case watches a flow move: every 10 ms, for up to 10 s. A durable
   * engine on a cold runner over a busy database took more than 2 s to finish
   * a three-step flow on CI, and a budget tighter than the engine is a case
   * that fails on a slow machine rather than on a wrong state. An engine that
   * settles at once costs nothing for it.
   */
  const polled = Schedule.spaced('10 millis').pipe(
    Schedule.upTo({ duration: '10 seconds' }),
  );
  /**
   * The flow's status once it has stopped moving. A start answers the flow id,
   * never the outcome — a durable engine runs the slip detached — so a case
   * reads the state the flow comes to rest in, a wait included.
   */
  const settled = (engine: FlowEngine, flowId: string) =>
    run(
      engine.status(flowId).pipe(
        Effect.repeat({
          until: status => status.state !== 'running',
          schedule: polled,
        }),
      ),
    );
  const state = async (engine: FlowEngine, flowId: string) =>
    (await settled(engine, flowId)).state;

  // Above the watch, with room for the case's own setup: a fresh database.
  describe(`FlowEngine contract: ${name}`, { timeout: 20_000 }, () => {
    it('answers the slip’s flow id, and the same one for a repeated key', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      const slip = slipOf('flow-1', [hold, take, settle]);

      const first = await run(engine.start(slip, 'key-1'));
      const again = await run(engine.start(slipOf('flow-2', [hold]), 'key-1'));

      expect(first).toEqual({ flowId: 'flow-1' });
      expect(again).toEqual({ flowId: 'flow-1' });
    });

    it('completes a flow whose every step succeeds', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      await run(engine.start(slipOf('flow-1', [hold, take, settle]), 'k'));

      expect(await state(engine, 'flow-1')).toBe('completed');
    });

    it('compensates a failure before the commit point', async () => {
      const engine = await make(flowEngineContractCatalog, failing('take'));
      await run(engine.start(slipOf('flow-1', [hold, take, settle]), 'k'));

      expect(await state(engine, 'flow-1')).toBe('compensated');
    });

    it('suspends a failure after the commit point, at that step', async () => {
      const engine = await make(flowEngineContractCatalog, failing('settle'));
      await run(engine.start(slipOf('flow-1', [hold, take, settle]), 'k'));

      expect(await settled(engine, 'flow-1')).toMatchObject({
        state: 'suspended',
        step: 'settle',
      });
    });

    it('waits for the signal it waits for, and refuses any other', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      await run(engine.start(slipOf('flow-1', [take, wait, settle]), 'k'));

      expect(await state(engine, 'flow-1')).toBe('waiting');
      const wrong = await run(
        Effect.flip(engine.signal('flow-1', 'elsewhere', {})),
      );
      expect(wrong._tag).toBe('FlowSignalRejected');

      await run(engine.signal('flow-1', 'await', { delivered: true }));
      expect(await state(engine, 'flow-1')).toBe('completed');

      const late = await run(Effect.flip(engine.signal('flow-1', 'await', {})));
      expect(late._tag).toBe('FlowSignalRejected');
    });

    it('completes a wait by what it is correlated with', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      const slip = slipOf('flow-1', [take, wait, settle]);
      const correlated: Slip = {
        ...slip,
        stages: slip.stages.map(stage => ({
          ...stage,
          steps: stage.steps.map(step =>
            step.step === 'await'
              ? { ...step, parameters: { correlation: 'order-7' } }
              : step,
          ),
        })),
      };
      await run(engine.start(correlated, 'k'));
      expect(await state(engine, 'flow-1')).toBe('waiting');

      const stranger = await run(
        Effect.flip(engine.signalCorrelated('order-8', { outcome: 'any' })),
      );
      expect(stranger._tag).toBe('FlowNotFound');

      await run(engine.signalCorrelated('order-7', { outcome: 'delivered' }));
      expect(await state(engine, 'flow-1')).toBe('completed');
    });

    it('leaves every flow a signal resumed finished, however many resume at once', async () => {
      // A wait resumed as its last step finishes almost at once, so nothing
      // the signal records may land after the resume: a `running` written
      // behind the flow's own `completed` would pin it there. A burst rather
      // than one flow, because an ordering fault shows up only under load.
      const engine = await make(flowEngineContractCatalog, succeeding);
      const flowIds = Array.from({ length: 20 }, (_, n) => `burst-${n}`);
      for (const flowId of flowIds)
        await run(engine.start(slipOf(flowId, [take, wait]), flowId));
      for (const flowId of flowIds)
        expect(await state(engine, flowId)).toBe('waiting');

      await run(
        Effect.forEach(
          flowIds,
          flowId => engine.signal(flowId, 'await', { delivered: true }),
          { concurrency: 'unbounded' },
        ),
      );

      const states = await Promise.all(
        flowIds.map(flowId => state(engine, flowId)),
      );
      expect(states.filter(next => next !== 'completed')).toEqual([]);
    });

    it('runs only the steps guarded on the outcome a wait was answered with', async () => {
      const { called, participant } = recording();
      const engine = await make(flowEngineContractCatalog, participant);
      await run(engine.start(branchingSlip('flow-1'), 'k'));
      expect(await state(engine, 'flow-1')).toBe('waiting');

      await run(
        engine.signalCorrelated('parcel-flow-1', { outcome: 'refused' }),
      );

      expect(await state(engine, 'flow-1')).toBe('completed');
      expect(called).toEqual(['take', 'restore']);
    });

    it('refuses a correlated signal its wait is not answered with', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      await run(engine.start(branchingSlip('flow-1'), 'k'));
      expect(await state(engine, 'flow-1')).toBe('waiting');

      const stray = await run(
        Effect.flip(
          engine.signalCorrelated('parcel-flow-1', { outcome: 'returned' }),
        ),
      );

      expect(stray._tag).toBe('FlowSignalRejected');
      expect(await state(engine, 'flow-1')).toBe('waiting');
    });

    it('answers FlowNotFound to a correlated signal once nothing is parked on it', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      await run(engine.start(branchingSlip('flow-1'), 'k'));
      await settled(engine, 'flow-1');
      await run(
        engine.signalCorrelated('parcel-flow-1', { outcome: 'delivered' }),
      );
      expect(await state(engine, 'flow-1')).toBe('completed');

      const again = await run(
        Effect.flip(
          engine.signalCorrelated('parcel-flow-1', { outcome: 'delivered' }),
        ),
      );

      expect(again._tag).toBe('FlowNotFound');
    });

    it('answers a timed-out wait with the outcome its onTimeout names', async () => {
      const { called, participant } = recording();
      const engine = await make(flowEngineContractCatalog, participant);
      await run(
        engine.start(
          branchingSlip('flow-1', {
            timeoutMs: 20,
            onTimeout: { outcome: 'unanswered' },
          }),
          'k',
        ),
      );

      const status = await run(
        engine.status('flow-1').pipe(
          Effect.repeat({
            until: next => next.state === 'completed',
            schedule: polled,
          }),
        ),
      );

      expect(status.state).toBe('completed');
      expect(called).toEqual(['take', 'restore']);
    });

    it('strands a flow whose wait runs out and strands on its timeout', async () => {
      const { called, participant } = recording();
      const engine = await make(flowEngineContractCatalog, participant);
      await run(
        engine.start(
          branchingSlip('flow-1', { timeoutMs: 20, onTimeout: 'strand' }),
          'k',
        ),
      );

      const status = await run(
        engine.status('flow-1').pipe(
          Effect.repeat({
            until: next => next.state === 'stranded',
            schedule: polled,
          }),
        ),
      );

      expect(status).toMatchObject({ state: 'stranded', step: 'report' });
      expect(called).toEqual(['take']);
    });

    it('interrupts a waiting flow', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);
      await run(engine.start(slipOf('flow-1', [take, wait]), 'k'));
      expect(await state(engine, 'flow-1')).toBe('waiting');

      await run(engine.interrupt('flow-1'));

      expect(await state(engine, 'flow-1')).toBe('interrupted');
    });

    it('answers FlowNotFound for a flow it never started', async () => {
      const engine = await make(flowEngineContractCatalog, succeeding);

      for (const effect of [
        engine.status('nope'),
        engine.signal('nope', 'await', {}),
        engine.signalCorrelated('nope', { outcome: 'any' }),
        engine.interrupt('nope'),
      ])
        expect((await run(Effect.flip(effect)))._tag).toBe('FlowNotFound');
    });
  });
};
