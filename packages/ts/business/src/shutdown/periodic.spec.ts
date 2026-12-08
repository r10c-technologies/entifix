import { Context, Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { describe, expect, it } from 'vitest';

import { type PeriodicStart, startPeriodic } from './periodic.js';
import {
  makeShutdownRegistry,
  ShutdownRegistryTag,
} from './shutdown-registry.js';

/** Boots a periodic, moves the clock `minutes`, drains, and reports the passes. */
const run = (first: PeriodicStart, minutes: number, finalPass?: boolean) => {
  const { registry } = makeShutdownRegistry();
  const passes: string[] = [];
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* startPeriodic({
        name: 'sweep',
        every: '1 minute',
        first,
        phase: 'flush',
        pass: Effect.sync(() => passes.push('pass')),
        ...(finalPass === undefined ? {} : { finalPass }),
      });
      passes.push('booted');
      yield* Effect.yieldNow;
      yield* TestClock.adjust(`${minutes} minutes`);
      passes.push('draining');
      yield* registry.drain;
      yield* TestClock.adjust('5 minutes');
      return passes;
    }).pipe(
      Effect.provideService(ShutdownRegistryTag, registry),
      Effect.provide(TestClock.layer()),
    ),
  );
};

describe('startPeriodic', () => {
  it('runs a boot pass inside the daemon, then one per interval', async () => {
    expect(await run('boot', 2)).toEqual([
      'booted',
      'pass',
      'pass',
      'pass',
      'draining',
    ]);
  });

  it('runs a blocking-boot pass before boot returns', async () => {
    expect(await run('blocking-boot', 1)).toEqual([
      'pass',
      'booted',
      'pass',
      'draining',
    ]);
  });

  it('waits a whole interval before the first pass after-interval', async () => {
    expect(await run('after-interval', 0)).toEqual(['booted', 'draining']);
    expect(await run('after-interval', 1)).toEqual([
      'booted',
      'pass',
      'draining',
    ]);
  });

  it('stops at the drain, and runs one last pass when asked to', async () => {
    expect(await run('after-interval', 0, true)).toEqual([
      'booted',
      'draining',
      'pass',
    ]);
  });

  it("gives the pass the caller's services, after the caller has returned", async () => {
    class Tally extends Context.Service<Tally, string[]>()('Tally') {}
    const { registry } = makeShutdownRegistry();
    const tally: string[] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* startPeriodic({
          name: 'sweep',
          every: '1 minute',
          first: 'after-interval',
          phase: 'flush',
          pass: Effect.flatMap(Effect.service(Tally), seen =>
            Effect.sync(() => seen.push('pass')),
          ),
        }).pipe(Effect.provideService(Tally, tally));
        yield* TestClock.adjust('2 minutes');
        yield* registry.drain;
      }).pipe(
        Effect.provideService(ShutdownRegistryTag, registry),
        Effect.provide(TestClock.layer()),
      ),
    );
    expect(tally).toEqual(['pass', 'pass']);
  });
});
