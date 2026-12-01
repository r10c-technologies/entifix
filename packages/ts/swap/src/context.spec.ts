import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  processContext,
  readCommand,
  repositoryRoot,
  runCommand,
} from './context.js';

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'entifix-context-')));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const node = process.execPath;

describe('readCommand', () => {
  it('answers the trimmed output', () => {
    expect(readCommand(node, ['-e', 'console.log(" hi ")'], { cwd: dir })).toBe(
      'hi',
    );
  });

  it('answers undefined when the command fails', () => {
    expect(
      readCommand(node, ['-e', 'process.exit(2)'], { cwd: dir }),
    ).toBeUndefined();
  });
});

describe('runCommand', () => {
  it('resolves the exit code', async () => {
    expect(
      await runCommand(node, ['-e', 'process.exit(3)'], { cwd: dir }),
    ).toBe(3);
    expect(await runCommand(node, ['-e', ''], { cwd: dir })).toBe(0);
  });

  it('resolves 127 for a command that does not exist', async () => {
    expect(
      await runCommand('entifix-swap-no-such-command', [], { cwd: dir }),
    ).toBe(127);
  });

  it('resolves 1 for a command killed by a signal', async () => {
    expect(
      await runCommand(node, ['-e', 'process.kill(process.pid, "SIGKILL")'], {
        cwd: dir,
      }),
    ).toBe(1);
  });
});

describe('repositoryRoot', () => {
  it("is git's top level inside a repository", () => {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    expect(repositoryRoot(join(dir))).toBe(dir);
  });

  it('is the directory itself outside one', () => {
    expect(repositoryRoot('/')).toBe('/');
  });
});

describe('processContext', () => {
  it('writes to the process streams', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    const ctx = processContext(dir);

    ctx.out('o');
    ctx.err('e');
    ctx.write('w');

    expect(ctx.root).toBe(dir);
    expect(ctx.env).toBe(process.env);
    expect(log).toHaveBeenCalledWith('o');
    expect(error).toHaveBeenCalledWith('e');
    expect(write).toHaveBeenCalledWith('w');
    expect(ctx.run).toBe(runCommand);
    expect(ctx.read).toBe(readCommand);
  });
});
