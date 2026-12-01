import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { main, USAGE } from './cli.js';
import type { SwapContext } from './context.js';

let root: string;
let out: string[];
let err: string[];
let written: string[];
let ctx: SwapContext;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'entifix-cli-'));
  out = [];
  err = [];
  written = [];
  ctx = {
    root,
    env: {},
    out: line => void out.push(line),
    err: line => void err.push(line),
    write: text => void written.push(text),
    run: () => Promise.resolve(0),
    read: () => '',
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('main', () => {
  it('prints the usage and fails without a command', async () => {
    expect(await main([], ctx)).toBe(2);
    expect(out).toEqual([USAGE]);
  });

  it('prints the usage on --help and -h', async () => {
    expect(await main(['--help'], ctx)).toBe(0);
    expect(await main(['-h'], ctx)).toBe(0);
    expect(out).toEqual([USAGE, USAGE]);
  });

  it('refuses an unknown command', async () => {
    expect(await main(['sync'], ctx)).toBe(2);
    expect(err.join()).toContain('unknown command "sync"');
  });

  it('runs each command', async () => {
    expect(await main(['status'], ctx)).toBe(0);
    expect(await main(['guard'], ctx)).toBe(0);
    expect(await main(['fingerprint'], ctx)).toBe(0);
    expect(await main(['registry'], ctx)).toBe(0);
    expect(await main(['local'], ctx)).toBe(1);
    expect(await main(['checkout'], ctx)).toBe(0);
    expect(written).toEqual(['']);
  });
});

describe('the bin', () => {
  it('runs the command it is given and sets the exit code', async () => {
    const argv = process.argv;
    const exitCode = process.exitCode;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    process.argv = ['node', 'entifix-swap', 'status'];
    try {
      await import('./bin.js');
      expect(process.exitCode).toBe(0);
      expect(log.mock.calls.flat().join()).toContain('entifix');
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
    }
  });
});
