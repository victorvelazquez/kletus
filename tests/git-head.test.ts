import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type Commit,
  currentBranch,
  GitError,
  readCommits,
} from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const open: FixtureRepo[] = [];

function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  return repo;
}

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

function head(repo: FixtureRepo): string {
  return repo.git("rev-parse", "HEAD");
}

/** Adds a commit without changes, with the message exactly as given. */
function commitMessage(repo: FixtureRepo, message: string): string {
  repo.git(
    "commit",
    "--quiet",
    "--allow-empty",
    "--cleanup=verbatim",
    `--message=${message}`,
  );
  return head(repo);
}

function subjects(commits: Commit[]): string[] {
  return commits.map((commit) => commit.subject);
}

test("currentBranch gives the name of the branch, with its slashes", () => {
  const repo = createRepo();
  expect(currentBranch(repo.dir)).toBe("main");

  repo.git("switch", "--quiet", "--create", "feat/x-1");
  expect(currentBranch(repo.dir)).toBe("feat/x-1");
});

test("currentBranch gives the plain name when a tag has the same one", () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "--create", "work");
  repo.git("tag", "work");

  expect(currentBranch(repo.dir)).toBe("work");
});

test("currentBranch returns null when HEAD is detached", () => {
  const repo = createRepo();
  repo.git("checkout", "--quiet", "--detach");

  expect(currentBranch(repo.dir)).toBeNull();
});

test("currentBranch gives the name of a branch without commits", () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "--orphan", "first");

  expect(currentBranch(repo.dir)).toBe("first");
});

test("currentBranch returns null when HEAD points outside the branches", () => {
  const repo = createRepo();
  repo.git("symbolic-ref", "HEAD", "refs/remotes/origin/x");

  expect(currentBranch(repo.dir)).toBeNull();
});

test("currentBranch throws outside a repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  try {
    const failing = (): unknown => currentBranch(dir);

    expect(failing).toThrow(GitError);
    expect(failing).toThrow(
      /^git symbolic-ref failed with code 128: fatal: not a git repository.*[^\n]$/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("currentBranch throws for a name that is not valid UTF-8", () => {
  const repo = createRepo();
  writeFileSync(
    join(repo.dir, ".git", "HEAD"),
    Buffer.from("ref: refs/heads/q\xff\n", "latin1"),
  );
  const failing = (): unknown => currentBranch(repo.dir);

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("not valid UTF-8");
});

test("readCommits gives the commits after from, the newest first", () => {
  const repo = createRepo();
  const from = commitMessage(repo, "feat(a): in the base");
  const first = commitMessage(repo, "feat(a): first");
  const second = commitMessage(repo, "fix(b): second");

  expect(first).toMatch(/^[0-9a-f]{40}$/);
  expect(readCommits(repo.dir, from)).toStrictEqual([
    { id: second, parents: [first], subject: "fix(b): second" },
    { id: first, parents: [from], subject: "feat(a): first" },
  ]);
});

test("readCommits gives nothing when from is HEAD", () => {
  const repo = createRepo();

  expect(readCommits(repo.dir, head(repo))).toStrictEqual([]);
});

test("readCommits leaves out the commits that only from has", () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "--create", "work");
  const own = commitMessage(repo, "feat(a): own");
  repo.git("switch", "--quiet", "main");
  const advanced = commitMessage(repo, "feat(b): from the base");
  repo.git("switch", "--quiet", "work");

  const commits = readCommits(repo.dir, advanced);
  expect(commits.map((commit) => commit.id)).toStrictEqual([own]);
});

test("readCommits gives both parents of a merge and no commit of the base", () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "--create", "work");
  const own = commitMessage(repo, "feat(a): own");
  repo.git("switch", "--quiet", "main");
  const advanced = commitMessage(repo, "feat(b): from the base");
  repo.git("switch", "--quiet", "work");
  repo.git("merge", "--quiet", "--no-ff", "--no-edit", "main");
  const from = repo.git("merge-base", "main", "HEAD");

  expect(from).toBe(advanced);
  const commits = readCommits(repo.dir, from);
  expect(commits.map((commit) => commit.id)).toStrictEqual([head(repo), own]);
  expect(commits[0]?.parents).toStrictEqual([own, advanced]);
});

test("readCommits gives no parents for a commit that has none", () => {
  const repo = createRepo();
  const from = head(repo);
  repo.git("switch", "--quiet", "--orphan", "other");
  const root = commitMessage(repo, "feat(a): root");
  repo.git("switch", "--quiet", "main");
  repo.git(
    "merge",
    "--quiet",
    "--no-ff",
    "--no-edit",
    "--allow-unrelated-histories",
    "other",
  );

  expect(readCommits(repo.dir, from)).toContainEqual({
    id: root,
    parents: [],
    subject: "feat(a): root",
  });
});

test.each([
  ["tabs", "feat(a): one\ttwo\tthree\n", "feat(a): one\ttwo\tthree"],
  ["leading spaces", "  feat(a): x\n", "  feat(a): x"],
  ["two lines", "feat(a): one\ntwo\n\nThe body.\n", "feat(a): one two"],
])("readCommits gives the whole subject: %s", (_name, message, subject) => {
  const repo = createRepo();
  const from = head(repo);
  commitMessage(repo, message);

  expect(subjects(readCommits(repo.dir, from))).toStrictEqual([subject]);
});

test("readCommits reads a subject that is not valid UTF-8", () => {
  const repo = createRepo();
  const from = head(repo);
  const file = join(repo.dir, ".git", "raw-commit");
  const person = "A <a@example.invalid> 1700000000 +0000";
  const lines = [
    `tree ${repo.git("rev-parse", "HEAD^{tree}")}`,
    `parent ${from}`,
    `author ${person}`,
    `committer ${person}`,
    "",
    "feat(a): q\xff",
    "",
  ];
  writeFileSync(file, Buffer.from(lines.join("\n"), "latin1"));
  const id = repo.git("hash-object", "-t", "commit", "-w", file);
  repo.git("update-ref", "refs/heads/main", id);

  expect(readCommits(repo.dir, from)).toStrictEqual([
    { id, parents: [from], subject: "feat(a): q\uFFFD" },
  ]);
});

test("readCommits throws when from does not exist", () => {
  const repo = createRepo();
  const failing = (): unknown => readCommits(repo.dir, "nope");

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("git rev-list failed with code 128");
});

test("readCommits does not depend on the configuration", () => {
  const repo = createRepo();
  const from = head(repo);
  const id = commitMessage(repo, "feat(a): a\u00F1o");
  repo.git("config", "format.pretty", "oneline");
  repo.git("config", "log.showSignature", "true");
  repo.git("config", "color.ui", "always");
  repo.git("config", "i18n.logOutputEncoding", "ISO-8859-1");

  expect(readCommits(repo.dir, from)).toStrictEqual([
    { id, parents: [from], subject: "feat(a): a\u00F1o" },
  ]);
});
