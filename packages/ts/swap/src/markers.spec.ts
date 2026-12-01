/**
 * The marker reader behind the commit guard, the status report, the cache
 * fingerprint and the restore.
 *
 * Driven against a fake virtual store rather than this checkout's, because the
 * real one is supposed to hold no markers at all — a scan that finds nothing
 * there proves nothing about whether it could.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fingerprintOf,
  formatStatus,
  formatSyncedFindings,
  ownPackage,
  restoreRelease,
  syncedEntifixEntries,
  syncedEntifixPackages,
} from './markers.js';

let root: string;

const copy = (entry: string, name: string, manifest: object) => {
  const dir = join(
    root,
    'node_modules/.pnpm',
    entry,
    'node_modules/@entifix',
    name,
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
};

const synced = (name: string) => ({
  name: `@entifix/${name}`,
  version: '0.1.1-dev.1',
  entifixDevSync: { source: 'abc1234', at: '2026-09-16T00:00:00.000Z' },
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'entifix-swap-'));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('ownPackage', () => {
  it('reads the package a store entry was made for', () => {
    expect(ownPackage('@entifix+core@0.1.1_effect@3.22.1')).toBe('core');
  });
});

describe('syncedEntifixPackages', () => {
  it('finds nothing in a checkout with no install', () => {
    expect(syncedEntifixPackages(root)).toEqual([]);
  });

  it('reports each synced package once, whatever its peer-set copies', () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    copy('@entifix+core@0.1.1_effect@3.22.1', 'core', synced('core'));
    copy('@entifix+authz@0.1.1', 'authz', synced('authz'));
    // A release copy, a non-entifix entry and an entry with no package inside.
    copy('@entifix+rest@0.1.1', 'rest', {
      name: '@entifix/rest',
      version: '0.1.1',
    });
    mkdirSync(join(root, 'node_modules/.pnpm/effect@3.22.1'), {
      recursive: true,
    });
    mkdirSync(join(root, 'node_modules/.pnpm/@entifix+sql@0.1.1'), {
      recursive: true,
    });
    mkdirSync(
      join(
        root,
        'node_modules/.pnpm/@entifix+jwt@0.1.1/node_modules/@entifix/jwt',
      ),
      {
        recursive: true,
      },
    );

    expect(syncedEntifixPackages(root)).toEqual([
      { name: '@entifix/authz', version: '0.1.1-dev.1', source: 'abc1234' },
      { name: '@entifix/core', version: '0.1.1-dev.1', source: 'abc1234' },
    ]);
  });
});

describe('restoreRelease', () => {
  it('deletes only entries whose own package is synced, then installs once', async () => {
    copy('@entifix+core@0.1.1', 'core', synced('core'));
    copy('@entifix+core@0.1.1_effect@3.22.1', 'core', synced('core'));
    // A release entry that links the synced core beside its own package.
    copy('@entifix+amqp@0.1.1', 'amqp', {
      name: '@entifix/amqp',
      version: '0.1.1',
    });
    copy('@entifix+amqp@0.1.1', 'core', synced('core'));
    const store = join(root, 'node_modules/.pnpm');

    expect(syncedEntifixEntries(root)).toEqual([
      join(store, '@entifix+core@0.1.1'),
      join(store, '@entifix+core@0.1.1_effect@3.22.1'),
    ]);

    const installs: string[] = [];
    expect(await restoreRelease(root, dir => void installs.push(dir))).toBe(2);
    expect(installs).toEqual([root]);
    expect(syncedEntifixEntries(root)).toEqual([]);
    expect(syncedEntifixPackages(root)).toEqual([
      { name: '@entifix/core', version: '0.1.1-dev.1', source: 'abc1234' },
    ]);
  });

  it('installs nothing when nothing is synced', async () => {
    const installs: string[] = [];
    expect(await restoreRelease(root, dir => void installs.push(dir))).toBe(0);
    expect(syncedEntifixEntries(root)).toEqual([]);
    expect(installs).toEqual([]);
  });
});

describe('formatSyncedFindings', () => {
  it('names the source, every package and both ways out', () => {
    const message = formatSyncedFindings([
      { name: '@entifix/core', version: '0.1.1-dev.1', source: 'abc1234' },
    ]);

    expect(message).toContain('synced from abc1234');
    expect(message).toContain('@entifix/core@0.1.1-dev.1');
    expect(message).toContain('entifix-swap registry');
    expect(message).toContain('ENTIFIX_DEV_SYNC_OK=1');
  });
});

describe('fingerprintOf', () => {
  it('is empty on the release, so every task hash stays what it was', () => {
    expect(fingerprintOf([])).toBe('');
  });

  it('is stable for one sync and changes with the next', () => {
    const first = [
      { name: '@entifix/core', version: '0.1.2-dev.1', source: 'abc1234' },
    ];
    const next = [
      { name: '@entifix/core', version: '0.1.2-dev.2', source: 'abc1234' },
    ];

    expect(fingerprintOf(first)).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprintOf(first)).toBe(fingerprintOf(first));
    expect(fingerprintOf(next)).not.toBe(fingerprintOf(first));
  });
});

describe('formatStatus', () => {
  it('says release when nothing is synced', () => {
    expect(formatStatus([])).toContain('the release');
  });

  it('names every synced package and the commit it came from', () => {
    const message = formatStatus([
      { name: '@entifix/core', version: '0.1.2-dev.1', source: 'abc1234' },
    ]);

    expect(message).toContain('1 package(s) synced');
    expect(message).toContain('@entifix/core@0.1.2-dev.1  (from abc1234)');
  });
});
