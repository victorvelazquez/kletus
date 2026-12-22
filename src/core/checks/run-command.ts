// Runs a program for a check. A call never uses a shell, and the program is
// the head of its own process group, so that stopping it also stops whatever
// it launched.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

/** The most bytes a program may write by default: 16 MiB. */
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

export class CommandError extends Error {
  override name = "CommandError";
  /** True when the program does not exist. */
  readonly notFound: boolean;

  constructor(message: string, notFound = false) {
    super(message);
    this.notFound = notFound;
  }
}

export interface CommandResult {
  /** The exit code. */
  code: number;
  /** What the program wrote to standard output. */
  stdout: string;
  /** What the program wrote to standard error. */
  stderr: string;
  /** Standard output and standard error together, in the order they arrived. */
  output: string;
}

// The output is decoded to be shown: a byte that is not valid UTF-8 does not
// fail.
function decode(chunks: readonly Buffer[]): string {
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Runs a program and returns its exit code and what it wrote, whatever the
 * code is. Rejects with a CommandError when the program could not run, was
 * stopped or wrote too much. Aborting the signal kills the program and every
 * process it launched.
 */
export function runCommand(
  command: readonly string[],
  options: {
    cwd: string;
    signal: AbortSignal;
    /** Text for standard input. Without it, standard input is closed. */
    input?: string;
    /** By default, the environment of whoever calls. */
    env?: NodeJS.ProcessEnv;
    /** The most bytes the program may write, both outputs together. By default, 16 MiB. */
    maxBytes?: number;
  },
): Promise<CommandResult> {
  const [program, ...args] = command;
  if (program === undefined) {
    return Promise.reject(new Error("runCommand needs a program to run"));
  }
  const { cwd, signal } = options;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (signal.aborted) {
    return Promise.reject(new CommandError(`${program} was stopped`));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd,
      env: options.env ?? process.env,
      detached: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const output: Buffer[] = [];
    let bytes = 0;
    let done = false;

    const onAbort = (): void => {
      stop(`${program} was stopped`);
    };
    // After this, nothing the program does counts, and a signal that is
    // aborted later kills nothing: the number of the group may by then belong
    // to another program.
    const finish = (): void => {
      done = true;
      signal.removeEventListener("abort", onAbort);
    };
    // Kills the whole group and rejects at once, without waiting for it.
    const stop = (message: string): void => {
      finish();
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is already gone.
      }
      reject(new CommandError(message));
    };
    const collect =
      (own: Buffer[]) =>
      (chunk: Buffer): void => {
        if (done) return;
        bytes += chunk.length;
        if (bytes > maxBytes) {
          stop(`${program} wrote more than ${String(maxBytes)} bytes`);
          return;
        }
        own.push(chunk);
        output.push(chunk);
      };

    signal.addEventListener("abort", onAbort);
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    // A program that ends without reading makes the write fail. Without a
    // handler that failure would take the whole process down.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input);
    child.on("error", (error) => {
      // A folder that does not exist gives the same code as a missing program.
      const notFound =
        "code" in error && error.code === "ENOENT" && existsSync(cwd);
      reject(
        new CommandError(
          `${program} could not run: ${error.message}`,
          notFound,
        ),
      );
    });
    // Only on close, not on exit, is all the output in.
    child.on("close", (code, killedBy) => {
      finish();
      if (code === null) {
        reject(
          new CommandError(
            `${program} was stopped by ${killedBy ?? "a signal"}`,
          ),
        );
        return;
      }
      resolve({
        code,
        stdout: decode(stdout),
        stderr: decode(stderr),
        output: decode(output),
      });
    });
  });
}
