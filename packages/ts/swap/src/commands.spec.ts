/**
 * The commands, driven against a fake consumer — a virtual store in a temporary
 * directory — and a context that records what would have run instead of
 * cloning, installing or syncing anything.
 */
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  checkout,
  DEFAULT_REPO,
  fingerprint,
  guard,
  local,
  registry,
  status,
} from './commands.js';
import type { RunOptions, SwapContext } from './context.js';
import {
  fingerprintOf,
  syncedEntifixPackages,
} from './markers.js';

interface Ran {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions;
}

let root: string;

const fake = (
  options: {
    env?: NodeJS.ProcessEnv;
    exitCodes?: number[];
    read?: SwapContext['read'];
    /** Runs while a command is "running" — the sync, for `local`. */
    during?: () => Promise<void>;
  } = {},
) => {
  const out: string[] = [];
  const err: string[] = [];
  const written: string[] = [];
  const ran: Ran[] = [];
  const exitCodes = [...(options.exitCodes ?? [])];
  const ctx: SwapContext = {
    root,
    env: options.env ?? {},
    out: line => void out.push(line),
    err: line => void err.push(line),
    write: text => void written.push(text),
    run: async (command, args, runOptions) => {
      ran.push({ command, args, options: runOptions });
      await options.during?.();
      return exitCodes.shift() ?? 0;
    },
    read: options.read ?? (() => ''),
  };
  return { ctx, out, err, written, ran };
};

const copy = (entry: string, name: string, manifest: object | string) => {
  const dir = join(
    root,
    'node_modules/.pnpm',
    entry,
    'node_modules/@entifix',
    name,
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
  );
};

const synced = (name: string, version = '0.1.1-dev.1') => ({
  name: `@entifix/${name}`,
  version,
  entifixDevSync: { source: 'abc1234', at: '2026-09-16T00:00:00.000Z' },
});

const makeCheckout = (dir = '.entifix') => {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'nx.json'), '{}');
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'entifix-swap-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('checkout', () => {
  it('refuses a directory the repository would commit', async () => {
    const { ctx, err, ran } = fake({ read: () => undefined });
    expect(await checkout(ctx)).toBe(1);
    expect(err.join()).toContain('.entifix is not gitignored');
    expect(ran).toEqual([]);
  });

  it('asks git about the directory with a trailing slash', async () => {
    const asked: (readonly string[])[] = [];
    const { ctx } = fake({
      env: { ENTIFIX_DIR: 'vendor/entifix/' },
      read: (_command, args) => {
        asked.push(args);
        return '';
      },
    });
    await checkout(ctx);
    expect(asked[0]).toEqual(['check-ignore', '-q', 'vendor/entifix/']);
  });

  it('refuses a directory that is not an entifix checkout', async () => {
    mkdirSync(join(root, '.entifix'));
    const { ctx, err } = fake();
    expect(await checkout(ctx)).toBe(1);
    expect(err.join()).toContain('is not an entifix checkout');
  });

  it('keeps an existing clone as it is, and installs it', async () => {
    makeCheckout();
    const { ctx, out, ran } = fake({
      read: (_command, args) =>
        args.includes('--abbrev-ref')
          ? 'feat/x'
          : args.includes('--short')
            ? 'abc1234'
            : '',
    });
    expect(await checkout(ctx)).toBe(0);
    expect(out).toEqual([
      'entifix-swap checkout: .entifix already present, on feat/x @ abc1234',
    ]);
    expect(ran.map(run => [run.command, ...run.args])).toEqual([
      ['pnpm', '--dir', join(root, '.entifix'), 'install'],
    ]);
  });

  it('clones the default repository, then installs', async () => {
    const { ctx, ran } = fake();
    expect(await checkout(ctx)).toBe(0);
    expect(ran.map(run => [run.command, ...run.args])).toEqual([
      ['git', 'clone', DEFAULT_REPO, join(root, '.entifix')],
      ['pnpm', '--dir', join(root, '.entifix'), 'install'],
    ]);
  });

  it('clones the repository and ref it is told to', async () => {
    const { ctx, ran } = fake({
      env: { ENTIFIX_REPO: 'https://example.test/e.git', ENTIFIX_REF: 'v1' },
    });
    await checkout(ctx);
    expect(ran[0]?.args).toEqual([
      'clone',
      '--branch',
      'v1',
      'https://example.test/e.git',
      join(root, '.entifix'),
    ]);
  });

  it('stops when the clone fails', async () => {
    const { ctx, ran } = fake({ exitCodes: [128] });
    expect(await checkout(ctx)).toBe(128);
    expect(ran).toHaveLength(1);
  });
});

describe('local', () => {
  it('needs a checkout first', async () => {
    const { ctx, err, ran } = fake();
    expect(await local(ctx)).toBe(1);
    expect(err.join()).toContain('run `entifix-swap checkout` first');
    expect(ran).toEqual([]);
  });

  it('runs dev-sync in the clone, for this consumer, with no inherited NX_*', async () => {
    makeCheckout();
    const { ctx, ran } = fake({
      env: {
        PATH: '/bin',
        NX_DAEMON: 'false',
        NX_TASK_TARGET_PROJECT: 'x',
        ENTIFIX_CONSUMERS: '/elsewhere',
      },
      exitCodes: [3],
    });
    expect(await local(ctx)).toBe(3);
    expect(ran).toEqual([
      {
        command: 'pnpm',
        args: ['exec', 'nx', 'run', '@entifix/source:dev-sync'],
        options: {
          cwd: join(root, '.entifix'),
          env: { ENTIFIX_CONSUMERS: root, PATH: '/bin' },
        },
      },
    ]);
  });

  it('restarts what a sync changes while it runs', async () => {
    makeCheckout();
    execFileSync('git', ['init', '-q'], { cwd: root });
    const { ctx, out } = fake({
      during: async () => {
        copy('@entifix+core@0.1.1', 'core', synced('core'));
        await new Promise(resolve => setTimeout(resolve, 60));
      },
    });
    expect(await local(ctx, { pollMs: 5, settleMs: 10 })).toBe(0);
    expect(out).toContain(
      'entifix-swap: @entifix/core synced — no running service depends on it.',
    );
  });

  it('takes its dials from the environment', async () => {
    makeCheckout();
    execFileSync('git', ['init', '-q'], { cwd: root });
    const { ctx, out } = fake({
      env: { ENTIFIX_RELOAD_POLL_MS: '5', ENTIFIX_RELOAD_SETTLE_MS: '10' },
      during: async () => {
        copy('@entifix+core@0.1.1', 'core', synced('core'));
        await new Promise(resolve => setTimeout(resolve, 60));
      },
    });
    await local(ctx);
    expect(out.join('\n')).toContain('@entifix/core synced');
  });
});

describe('registry', () => {
  it('installs nothing on the release', async () => {
    const { ctx, out, ran } = fake();
    expect(await registry(ctx)).toBe(0);
    expect(out).toEqual(['Restored 0 synced entifix entries to the release.']);
    expect(ran).toEqual([]);
  });

  it('deletes the synced entries, relinks, and restarts what ran them', async () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    mkdirSync(join(root, 'apps/api'), { recursive: true });
    writeFileSync(
      join(root, 'apps/api/package.json'),
      JSON.stringify({
        name: '@acme/api',
        dependencies: { '@entifix/core': '0.1.1' },
        nx: { targets: { dev: { executor: '@nx/js:node' } } },
      }),
    );
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', 'apps/api/package.json'], { cwd: root });
    const before = statSync(join(root, 'apps/api/package.json')).mtimeMs;
    await new Promise(resolve => setTimeout(resolve, 20));

    const { ctx, out, ran } = fake();
    expect(await registry(ctx)).toBe(0);

    expect(ran.map(run => [run.command, ...run.args])).toEqual([
      ['pnpm', 'install', '--config.optimistic-repeat-install=false'],
    ]);
    expect(syncedEntifixPackages(root)).toEqual([]);
    expect(out).toEqual([
      'Restored 1 synced entifix entries to the release.',
      'entifix-swap: @entifix/core put back — restarting @acme/api.',
    ]);
    expect(
      statSync(join(root, 'apps/api/package.json')).mtimeMs,
    ).toBeGreaterThan(before);
  });

  it('answers the install failure', async () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    const { ctx, out } = fake({ exitCodes: [1] });
    expect(await registry(ctx)).toBe(1);
    expect(out).toEqual([]);
  });
});

describe('status and guard', () => {
  it('report the release and pass when nothing is synced', () => {
    const { ctx, out, err } = fake();
    expect(status(ctx)).toBe(0);
    expect(guard(ctx)).toBe(0);
    expect(out.join()).toContain('the release');
    expect(err).toEqual([]);
  });

  it('refuse while a copy is synced, and let one through on purpose', () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    const refused = fake();
    expect(guard(refused.ctx)).toBe(1);
    expect(refused.err.join()).toContain('unreleased entifix');

    const allowed = fake({ env: { ENTIFIX_DEV_SYNC_OK: '1' } });
    expect(guard(allowed.ctx)).toBe(0);
    expect(status(allowed.ctx)).toBe(0);
    expect(allowed.out.join()).toContain('@entifix/core@0.1.1-dev.1');
  });
});

describe('fingerprint', () => {
  it('prints nothing where nothing is installed, as on a CI runner', () => {
    const { ctx, written } = fake();
    expect(fingerprint(ctx)).toBe(0);
    expect(written).toEqual(['']);
  });

  it('prints the digest of what is synced', () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    const { ctx, written } = fake();
    fingerprint(ctx);
    expect(written).toEqual([fingerprintOf(syncedEntifixPackages(root))]);
  });

  it('misses the cache rather than failing every task on an unreadable store', () => {
    copy('@entifix+core@0.1.1', 'core', '{ not json');
    const { ctx, written } = fake();
    expect(fingerprint(ctx)).toBe(0);
    expect(written).toEqual(['unreadable']);
  });
});
