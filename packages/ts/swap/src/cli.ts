/**
 * `entifix-swap <command>`: run a consumer of `@entifix/*` against a local
 * entifix checkout, and put the release back.
 */
import {
  checkout,
  fingerprint,
  guard,
  local,
  registry,
  status,
} from './commands.js';
import type { SwapContext } from './context.js';

const COMMANDS: Record<string, (ctx: SwapContext) => number | Promise<number>> =
  {
    checkout,
    local: ctx => local(ctx),
    registry,
    status,
    guard,
    fingerprint,
  };

export const USAGE = [
  'Usage: entifix-swap <command>',
  '',
  '  checkout     clone entifix into $ENTIFIX_DIR (.entifix) and install it',
  '  local        sync that clone over the installed release, rebuilding on save',
  '  registry     put the release back',
  '  status       the release, or what is synced and from which commit',
  '  guard        refuse a commit while a synced copy is installed (pre-commit)',
  '  fingerprint  the Nx runtime input that keeps a sync out of the cache',
].join('\n');

/** Runs one command; answers its exit code. */
export async function main(
  argv: readonly string[],
  ctx: SwapContext,
): Promise<number> {
  const [name] = argv;
  if (name === undefined || name === '--help' || name === '-h') {
    ctx.out(USAGE);
    return name === undefined ? 2 : 0;
  }
  const command = COMMANDS[name];
  if (command === undefined) {
    ctx.err(`entifix-swap: unknown command "${name}"\n\n${USAGE}`);
    return 2;
  }
  return command(ctx);
}
