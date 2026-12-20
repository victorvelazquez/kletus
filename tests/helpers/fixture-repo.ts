import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll } from "vitest";

const projectRoot = join(import.meta.dirname, "..", "..");
const fixturesDir = join(projectRoot, "tests", "fixtures");
const tscPath = join(projectRoot, "node_modules", ".bin", "tsc");

export type FixtureName = "repo-ts" | "repo-py";
export type FixtureCommand = "test" | "check";

export interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface FixtureRepo {
  /** Absolute path of the temporary copy. */
  readonly dir: string;
  /** Writes a file, given its path relative to the copy. */
  writeFile(relativePath: string, content: string): void;
  /** Commits every change in the copy and returns the new commit id. */
  commit(message: string): string;
  /** Runs Git in the copy and returns its output, trimmed. */
  git(...args: string[]): string;
  /** Runs one of the commands declared in the fixture's fixture.json. */
  run(command: FixtureCommand): CommandResult;
  /** Deletes the temporary copy. */
  cleanup(): void;
}

// Git must behave the same on a developer machine and on a CI runner: no
// global or system configuration, a fixed author, no signing and no hooks.
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Fixture Author",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture Author",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  };
}

// Every Git call names the temporary copy explicitly; none depends on the
// current directory.
function git(dir: string, args: string[]): string {
  const result = spawnSync(
    "git",
    [
      "-C",
      dir,
      "-c",
      "commit.gpgsign=false",
      "-c",
      `core.hooksPath=${devNull}`,
      ...args,
    ],
    { env: gitEnv(), encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
}

const CLEAN_CONFIG = {
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
};

/**
 * For a test file that runs Git through the product code, which inherits the
 * environment: turns off the global and system configuration while the file
 * runs, so a setting of the machine cannot change a result.
 */
export function useCleanGitConfig(): void {
  const saved = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const [name, value] of Object.entries(CLEAN_CONFIG)) {
      saved.set(name, process.env[name]);
      process.env[name] = value;
    }
  });

  afterAll(() => {
    for (const [name, value] of saved) {
      if (value === undefined) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string")
  );
}

function readCommand(dir: string, command: FixtureCommand): string[] {
  const parsed: unknown = JSON.parse(
    readFileSync(join(dir, "fixture.json"), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("fixture.json must be an object");
  }
  const value: unknown = (parsed as Record<string, unknown>)[command];
  if (!isStringArray(value)) {
    throw new Error(`fixture.json: "${command}" must be a list of strings`);
  }
  return value.map((part) => part.replaceAll("{tsc}", tscPath));
}

export function createFixtureRepo(name: FixtureName): FixtureRepo {
  const dir = mkdtempSync(join(tmpdir(), `kletus-${name}-`));
  cpSync(join(fixturesDir, name), dir, { recursive: true });
  git(dir, ["init", "--quiet", "--initial-branch=main"]);

  const commit = (message: string): string => {
    git(dir, ["add", "--all"]);
    git(dir, ["commit", "--quiet", "--message", message]);
    return git(dir, ["rev-parse", "HEAD"]);
  };
  commit("Initial commit");

  return {
    dir,
    writeFile(relativePath, content) {
      const target = join(dir, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
    commit,
    git: (...args) => git(dir, args),
    run(command) {
      const [program, ...args] = readCommand(dir, command);
      if (program === undefined) {
        throw new Error(`fixture.json: "${command}" is empty`);
      }
      const result = spawnSync(program, args, { cwd: dir, encoding: "utf8" });
      if (result.error) throw result.error;
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
