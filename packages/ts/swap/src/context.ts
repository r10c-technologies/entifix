/**
 * What a command needs from the machine: where the consumer is, its
 * environment, two output streams and a way to run a child process. The real
 * one is built here; specs build their own.
 */
import { execFileSync, spawn } from 'node:child_process';

export interface RunOptions {
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface SwapContext {
  /** The consumer's repository root. */
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Writes to standard output as is, with no line ending added. */
  readonly write: (text: string) => void;
  /** Runs a command with the terminal attached; resolves its exit code. */
  readonly run: (
    command: string,
    args: readonly string[],
    options: RunOptions,
  ) => Promise<number>;
  /** Runs a command and returns its trimmed output, or `undefined` on failure. */
  readonly read: (
    command: string,
    args: readonly string[],
    options: RunOptions,
  ) => string | undefined;
}

export const readCommand: SwapContext['read'] = (command, args, options) => {
  try {
    return execFileSync(command, args, {
      cwd: options.cwd,
      env: options.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
};

export const runCommand: SwapContext['run'] = (command, args, options) =>
  new Promise(resolve => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: 'inherit',
    });
    child.on('error', () => resolve(127));
    child.on('close', code => resolve(code ?? 1));
  });

/**
 * The repository the command was started in: git's top level, so a command run
 * from a subdirectory still finds the consumer's `node_modules`, or the
 * directory itself outside git.
 */
export const repositoryRoot = (cwd: string): string =>
  readCommand('git', ['rev-parse', '--show-toplevel'], { cwd }) || cwd;

export const processContext = (cwd: string): SwapContext => ({
  root: repositoryRoot(cwd),
  env: process.env,
  out: line => console.log(line),
  err: line => console.error(line),
  write: text => process.stdout.write(text),
  run: runCommand,
  read: readCommand,
});
