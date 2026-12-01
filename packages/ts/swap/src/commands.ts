/**
 * The kit's commands, one function each, every one answering an exit code.
 *
 * | Command       | Does                                                                     |
 * | ------------- | ------------------------------------------------------------------------ |
 * | `checkout`    | clones entifix into `$ENTIFIX_DIR` (`.entifix`), then `pnpm install`s it  |
 * | `local`       | runs entifix's `dev-sync` from that clone, restarting services it changes |
 * | `registry`    | deletes the synced copies and relinks the release                         |
 * | `status`      | the release, or which packages are synced and from which commit           |
 * | `guard`       | refuses a commit while a synced copy is installed                         |
 * | `fingerprint` | the Nx runtime input that keeps a synced build out of the task cache      |
 *
 * Every consumer checkout — each repository, and each worktree of one — keeps
 * its own clone, so two of them can change entifix on two branches at once.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  affectedPackages,
  entifixDependencies,
  formatRestart,
  servicesToRestart,
  touch,
  workspaceManifests,
} from './consumers.js';
import type { SwapContext } from './context.js';
import {
  fingerprintOf,
  formatStatus,
  formatSyncedFindings,
  restoreRelease,
  syncedEntifixPackages,
} from './markers.js';
import { makeReloader } from './reload.js';

export const DEFAULT_DIR = '.entifix';
export const DEFAULT_REPO = 'git@github.com:r10c-technologies/entifix.git';

const cloneDir = (ctx: SwapContext) => ctx.env['ENTIFIX_DIR'] || DEFAULT_DIR;

const isCheckout = (dir: string) => existsSync(join(dir, 'nx.json'));

/**
 * Gives this checkout its own entifix clone, gitignored, at `$ENTIFIX_DIR`.
 *
 * Clones only when the directory is missing, and never touches an existing
 * clone beyond `pnpm install`: its branch and uncommitted work are yours.
 * Refuses a directory the repository would commit, because a clone that is not
 * ignored is 100 MB of someone else's history one `git add .` away from a pull
 * request. `ENTIFIX_REPO` and `ENTIFIX_REF` pick what to clone.
 */
export async function checkout(ctx: SwapContext): Promise<number> {
  const dir = cloneDir(ctx);
  const path = resolve(ctx.root, dir);
  // Asked with a trailing slash: a directory pattern such as `/.entifix/` does
  // not match the bare path of a directory that does not exist yet.
  const ignored = ctx.read(
    'git',
    ['check-ignore', '-q', `${dir.replace(/\/$/, '')}/`],
    { cwd: ctx.root },
  );
  if (ignored === undefined) {
    ctx.err(
      `entifix-swap checkout: ${dir} is not gitignored here — add it to .gitignore first`,
    );
    return 1;
  }

  if (existsSync(path)) {
    if (!isCheckout(path)) {
      ctx.err(
        `entifix-swap checkout: ${dir} exists but is not an entifix checkout — move it aside`,
      );
      return 1;
    }
    const branch = ctx.read('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: path,
    });
    const commit = ctx.read('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: path,
    });
    ctx.out(
      `entifix-swap checkout: ${dir} already present, on ${String(branch)} @ ${String(commit)}`,
    );
  } else {
    const ref = ctx.env['ENTIFIX_REF'];
    const cloned = await ctx.run(
      'git',
      [
        'clone',
        ...(ref ? ['--branch', ref] : []),
        ctx.env['ENTIFIX_REPO'] || DEFAULT_REPO,
        path,
      ],
      { cwd: ctx.root },
    );
    if (cloned !== 0) return cloned;
  }

  return ctx.run('pnpm', ['--dir', path, 'install'], { cwd: ctx.root });
}

export interface LocalOptions {
  readonly pollMs?: number;
  readonly settleMs?: number;
}

/**
 * Runs this checkout against its own local entifix instead of the release.
 *
 * Starts entifix's `dev-sync` in the clone `checkout` made: it builds every
 * entifix package once, copies each over the release installed here, then
 * rebuilds and re-copies whatever you save. Runs until it is stopped; the
 * copies stay until `registry` puts the release back. Beside it, the services
 * each sync changes are restarted (see `reload.ts`).
 *
 * ⚠️ Every inherited `NX_*` variable is dropped first. Started through the
 * consumer's Nx, the environment carries its workspace root, its task id and
 * its `NX_INVOCATION_ROOT_PID` — and entifix's Nx reading those believes it is
 * a nested task of the consumer, which is how a shared root pid produces
 * `Recursive task invocation detected`. `nx watch` also needs the daemon, so an
 * inherited `NX_DAEMON=false` would stop it cold.
 */
export async function local(
  ctx: SwapContext,
  options: LocalOptions = {},
): Promise<number> {
  const dir = cloneDir(ctx);
  const path = resolve(ctx.root, dir);
  if (!isCheckout(path)) {
    ctx.err(
      `entifix-swap local: no entifix checkout at ${dir} — run \`entifix-swap checkout\` first`,
    );
    return 1;
  }

  const env: NodeJS.ProcessEnv = { ENTIFIX_CONSUMERS: ctx.root };
  for (const [name, value] of Object.entries(ctx.env)) {
    if (!name.startsWith('NX_') && name !== 'ENTIFIX_CONSUMERS') {
      env[name] = value;
    }
  }

  const reloader = makeReloader({
    root: ctx.root,
    settleMs:
      options.settleMs ?? Number(ctx.env['ENTIFIX_RELOAD_SETTLE_MS'] ?? 1500),
    now: Date.now,
    log: ctx.out,
  });
  const poll = setInterval(
    reloader.tick,
    options.pollMs ?? Number(ctx.env['ENTIFIX_RELOAD_POLL_MS'] ?? 1000),
  );
  ctx.out(
    'entifix-swap: watching synced versions — a sync restarts the services that run it.',
  );
  try {
    return await ctx.run(
      'pnpm',
      ['exec', 'nx', 'run', '@entifix/source:dev-sync'],
      { cwd: path, env },
    );
  } finally {
    clearInterval(poll);
  }
}

/** Puts the release back, and restarts the services that ran a synced copy. */
export async function registry(ctx: SwapContext): Promise<number> {
  // Read before the restore deletes them: a running service still holds the
  // synced code.
  const wasSynced = syncedEntifixPackages(ctx.root).map(pkg => pkg.name);
  const dependencies = entifixDependencies(ctx.root);
  let failed = 0;
  const restored = await restoreRelease(ctx.root, async dir => {
    failed = await ctx.run(
      'pnpm',
      ['install', '--config.optimistic-repeat-install=false'],
      { cwd: dir },
    );
  });
  if (failed !== 0) return failed;
  ctx.out(
    `Restored ${String(restored)} synced entifix entries to the release.`,
  );
  if (wasSynced.length > 0) {
    const services = servicesToRestart(
      workspaceManifests(ctx.root),
      affectedPackages(wasSynced, dependencies),
    );
    touch(ctx.root, services, new Date());
    ctx.out(formatRestart(wasSynced, services, 'put back'));
  }
  return 0;
}

export function status(ctx: SwapContext): number {
  ctx.out(formatStatus(syncedEntifixPackages(ctx.root)));
  return 0;
}

/**
 * Refuses a commit made while `node_modules` carries an unreleased entifix.
 *
 * A synced copy lives only in `node_modules`, and CI installs the version the
 * lockfile pins. A commit that works locally because of synced code is therefore
 * a commit that fails in CI, or worse passes there against a release that does
 * not have the behaviour it was written for. `ENTIFIX_DEV_SYNC_OK=1` lets one
 * through deliberately — an environment variable rather than `--no-verify`, so
 * the rest of the hook still runs.
 */
export function guard(ctx: SwapContext): number {
  const synced = syncedEntifixPackages(ctx.root);
  if (synced.length > 0 && ctx.env['ENTIFIX_DEV_SYNC_OK'] !== '1') {
    ctx.err(formatSyncedFindings(synced));
    return 1;
  }
  return 0;
}

/**
 * Prints the cache-key fragment (see `fingerprintOf` in `markers.ts`).
 *
 * ⚠️ It must never fail: Nx computes it for every task hash, so a failure here
 * breaks every command in the workspace. An unreadable store prints a fixed
 * marker instead, which misses the cache rather than trusting it.
 */
export function fingerprint(ctx: SwapContext): number {
  let value: string;
  try {
    value = fingerprintOf(syncedEntifixPackages(ctx.root));
  } catch {
    value = 'unreadable';
  }
  ctx.write(value);
  return 0;
}
