import { type Duration, Effect, Fiber } from 'effect';

import {
  type ShutdownPhase,
  ShutdownRegistryTag,
} from './shutdown-registry.js';

/**
 * When a periodic pass first runs, relative to the process booting.
 *
 * - `boot` — at once, inside the daemon: boot does not wait on it.
 * - `blocking-boot` — once before the daemon starts, and boot waits on it, so
 *   the process is not ready until the first pass has run.
 * - `after-interval` — one whole interval after boot, never before.
 */
export type PeriodicStart = 'boot' | 'blocking-boot' | 'after-interval';

export interface Periodic<R = never> {
  /** The shutdown hook's name: what a drain logs when it stops this daemon. */
  readonly name: string;
  readonly every: Duration.Input;
  readonly first: PeriodicStart;
  readonly phase: ShutdownPhase;
  /**
   * One pass. It cannot fail: a failing pass would end the daemon, and what
   * a failure means — a log line, a metric — is the caller's to decide at the
   * fork site, so the caller folds it before handing the pass over. What it
   * requires, the daemon is given from the caller's context at start.
   */
  readonly pass: Effect.Effect<void, never, R>;
  /**
   * Run one more pass after the daemon is stopped, on the way out — for work a
   * pass flushes, which would otherwise wait a whole interval in the next
   * process. Interrupting first is what stops two passes overlapping.
   */
  readonly finalPass?: boolean;
}

/**
 * Run `pass` every `every`, in a daemon detached from the caller's scope and
 * stopped by the process's {@link ShutdownRegistryTag} in `phase`.
 *
 * The one loop behind every sweep, reaper and relay a service runs: each used
 * to fork its own, and four shapes of "when does the first pass run" and "what
 * stops it" had grown between them.
 */
export const startPeriodic = <R = never>(periodic: Periodic<R>) =>
  Effect.gen(function* () {
    const shutdown = yield* ShutdownRegistryTag;
    // Captured now, so the daemon and the final pass run with the caller's
    // services even once the scope that started them has closed.
    const context = yield* Effect.context<R>();
    const pass = periodic.pass.pipe(Effect.provideContext(context));
    const { every } = periodic;
    if (periodic.first === 'blocking-boot') yield* pass;

    const loop =
      periodic.first === 'boot'
        ? pass.pipe(Effect.andThen(Effect.sleep(every)), Effect.forever)
        : Effect.sleep(every).pipe(Effect.andThen(pass), Effect.forever);
    const daemon = yield* Effect.forkDetach(loop);

    yield* shutdown.register({
      name: periodic.name,
      phase: periodic.phase,
      run: Fiber.interrupt(daemon).pipe(
        Effect.andThen(periodic.finalPass === true ? pass : Effect.void),
      ),
    });
  });
