// Every call to Git goes through this file. A call never uses a shell, names
// the repository with -C, and does not let the environment or the
// configuration of whoever runs it change which repository is read or how
// the output is written.

import { spawnSync } from "node:child_process";

/** The largest output a single call may produce: 256 MiB. */
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

// The only GIT_ variables a call keeps: they choose which configuration
// applies. Every other one is dropped, such as GIT_DIR, which Git sets when it
// runs a hook, or GIT_DIFF_OPTS.
const KEPT_VARIABLES = new Set([
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_NOSYSTEM",
]);

const FIXED_ARGS = ["--literal-pathspecs", "-c", "core.quotePath=false"];

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export class GitError extends Error {
  override name = "GitError";
}

export interface GitResult {
  status: number;
  stdout: Buffer;
  stderr: string;
}

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_") || KEPT_VARIABLES.has(key)) env[key] = value;
  }
  env.LC_ALL = "C";
  return env;
}

/**
 * Runs Git and returns its exit code and output, whatever the code is. Throws
 * only when Git could not run, was stopped by a signal or wrote too much.
 */
export function tryGit(
  root: string,
  args: readonly string[],
  input = "",
): GitResult {
  const command = args[0] ?? "";
  const result = spawnSync("git", ["-C", root, ...FIXED_ARGS, ...args], {
    env: gitEnv(),
    input,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (result.error) {
    throw new GitError(`git ${command} could not run: ${result.error.message}`);
  }
  if (result.status === null) {
    throw new GitError(
      `git ${command} was stopped by ${result.signal ?? "a signal"}`,
    );
  }
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr.toString("utf8"),
  };
}

/** Runs Git and returns its output. Throws when the exit code is not 0. */
export function runGit(
  root: string,
  args: readonly string[],
  input = "",
): Buffer {
  const result = tryGit(root, args, input);
  if (result.status !== 0) {
    throw new GitError(
      `git ${args[0] ?? ""} failed with code ${String(result.status)}: ${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

/**
 * Decodes output that carries refs or paths. Text that is not valid UTF-8
 * throws, because it could not be passed back to Git afterwards.
 */
export function decodeStrict(output: Buffer): string {
  try {
    return strictUtf8.decode(output);
  } catch {
    throw new GitError("git wrote output that is not valid UTF-8");
  }
}
