import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeReloader } from './reload.js';

let root: string;
let clock: number;
let lines: string[];

const sync = (version: string | null) => {
  const dir = join(
    root,
    'node_modules/.pnpm/@entifix+core@0.1.1/node_modules/@entifix/core',
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    version === null
      ? '{ half-written'
      : JSON.stringify({
          name: '@entifix/core',
          version,
          entifixDevSync: { source: 'abc1234' },
        }),
  );
};

const reloader = () =>
  makeReloader({
    root,
    settleMs: 1500,
    now: () => clock,
    log: line => void lines.push(line),
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'entifix-reload-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  clock = 10_000;
  lines = [];
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('makeReloader', () => {
  it('takes what is already synced as its baseline', () => {
    sync('0.1.1-dev.1');
    const { tick } = reloader();
    tick();
    clock += 5_000;
    tick();
    expect(lines).toEqual([]);
  });

  it('acts once the versions have held still for the settle interval', () => {
    const { tick } = reloader();
    sync('0.1.1-dev.1');
    tick(); // seen, pending
    clock += 1_000;
    tick(); // still settling
    expect(lines).toEqual([]);
    clock += 600;
    tick();
    expect(lines).toEqual([
      'entifix-swap: @entifix/core synced — no running service depends on it.',
    ]);
    clock += 5_000;
    tick();
    expect(lines).toHaveLength(1);
  });

  it('waits out a manifest caught mid-write', () => {
    const { tick } = reloader();
    sync(null);
    expect(() => tick()).not.toThrow();
    expect(lines).toEqual([]);
  });
});
