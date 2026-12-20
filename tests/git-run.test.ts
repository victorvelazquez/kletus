import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { GitError, runGit, tryGit } from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const open: FixtureRepo[] = [];
const savedEnv = new Map<string, string | undefined>();

function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  return repo;
}

function setEnv(name: string, value: string): void {
  if (!savedEnv.has(name)) savedEnv.set(name, process.env[name]);
  process.env[name] = value;
}

function text(output: Buffer): string {
  return output.toString("utf8").replace(/\n$/, "");
}

afterEach(() => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
  savedEnv.clear();
  for (const repo of open.splice(0)) repo.cleanup();
});

test("runGit throws a GitError that names the subcommand that failed", () => {
  const repo = createRepo();
  const failing = (): Buffer => runGit(repo.dir, ["no-such-subcommand"]);

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("no-such-subcommand");
});

test("tryGit returns the exit code of a failure and does not throw", () => {
  const repo = createRepo();

  const result = tryGit(repo.dir, ["no-such-subcommand"]);

  expect(result.status).not.toBe(0);
  expect(result.stderr).not.toBe("");
});

test("runGit returns what Git wrote", () => {
  const repo = createRepo();

  expect(text(runGit(repo.dir, ["rev-parse", "HEAD"]))).toBe(
    repo.git("rev-parse", "HEAD"),
  );
});

test("the Git variables of the environment do not change the repository", () => {
  const repo = createRepo();
  const other = createRepo();
  other.writeFile("other.txt", "other\n");
  other.commit("Make the two repositories differ");
  const head = repo.git("rev-parse", "HEAD");
  expect(other.git("rev-parse", "HEAD")).not.toBe(head);

  setEnv("GIT_DIR", join(other.dir, ".git"));

  expect(text(runGit(repo.dir, ["rev-parse", "HEAD"]))).toBe(head);
});

test("the configuration chosen by the environment applies", () => {
  const repo = createRepo();
  repo.writeFile("chosen.gitconfig", "[user]\n\tname = Chosen Name\n");

  setEnv("GIT_CONFIG_GLOBAL", join(repo.dir, "chosen.gitconfig"));

  expect(text(runGit(repo.dir, ["config", "user.name"]))).toBe("Chosen Name");
});
