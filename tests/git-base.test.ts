import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { findRoot, GitError, resolveBase } from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// The tree with no files: Git knows it without having to store it.
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const open: FixtureRepo[] = [];
const folders: string[] = [];

function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  return repo;
}

function commitFile(repo: FixtureRepo, name: string): string {
  repo.writeFile(name, `${name}\n`);
  return repo.commit(`Add ${name}`);
}

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a branch is looked for in upstream, then in origin, then locally", () => {
  const repo = createRepo();
  const first = repo.git("rev-parse", "HEAD");
  const second = commitFile(repo, "second.txt");
  const third = commitFile(repo, "third.txt");
  repo.git("update-ref", "refs/remotes/upstream/main", first);
  repo.git("update-ref", "refs/remotes/origin/main", second);

  expect(resolveBase(repo.dir, { branch: "main" })).toEqual({
    ref: "upstream/main",
    commit: first,
    mergeBase: first,
  });

  repo.git("update-ref", "-d", "refs/remotes/upstream/main");
  expect(resolveBase(repo.dir, { branch: "main" })).toEqual({
    ref: "origin/main",
    commit: second,
    mergeBase: second,
  });

  repo.git("update-ref", "-d", "refs/remotes/origin/main");
  expect(resolveBase(repo.dir, { branch: "main" })).toEqual({
    ref: "main",
    commit: third,
    mergeBase: third,
  });
});

test("an explicit base is used as it is given", () => {
  const repo = createRepo();
  const first = repo.git("rev-parse", "HEAD");
  commitFile(repo, "second.txt");
  repo.git("tag", "v1", first);
  // A local branch does not win over what was asked for.
  repo.git("update-ref", "refs/remotes/upstream/v1", "HEAD");

  expect(resolveBase(repo.dir, { explicit: first })).toEqual({
    ref: first,
    commit: first,
    mergeBase: first,
  });
  expect(resolveBase(repo.dir, { explicit: "v1" })).toEqual({
    ref: "v1",
    commit: first,
    mergeBase: first,
  });
});

test("mergeBase is the common ancestor of the base and HEAD", () => {
  const repo = createRepo();
  const cut = repo.git("rev-parse", "HEAD");
  repo.git("switch", "--quiet", "--create", "work");
  commitFile(repo, "work.txt");
  repo.git("switch", "--quiet", "main");
  const tip = commitFile(repo, "main.txt");
  repo.git("switch", "--quiet", "work");

  expect(resolveBase(repo.dir, { branch: "main" })).toEqual({
    ref: "main",
    commit: tip,
    mergeBase: cut,
  });
});

test("a branch that does not exist names the three refs it looked for", () => {
  const repo = createRepo();
  const failing = (): unknown => resolveBase(repo.dir, { branch: "missing" });

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("refs/remotes/upstream/missing");
  expect(failing).toThrow("refs/remotes/origin/missing");
  expect(failing).toThrow("refs/heads/missing");
});

test("an explicit base that does not exist is named in the error", () => {
  const repo = createRepo();
  const failing = (): unknown => resolveBase(repo.dir, { explicit: "v9.9" });

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("v9.9");
});

test("an explicit base is never read as an option", () => {
  const repo = createRepo();

  expect(() => resolveBase(repo.dir, { explicit: "--all" })).toThrow(
    "base --all does not exist",
  );
});

test("a base with no common ancestor with HEAD is an error", () => {
  const repo = createRepo();
  const apart = repo.git("commit-tree", EMPTY_TREE, "-m", "x");
  const failing = (): unknown => resolveBase(repo.dir, { explicit: apart });

  expect(failing).toThrow(GitError);
  expect(failing).toThrow(`no common ancestor between ${apart} and HEAD`);
});

test("findRoot returns the root from a folder inside the repository", () => {
  const repo = createRepo();
  repo.writeFile("deep/folder/file.txt", "x\n");

  expect(findRoot(join(repo.dir, "deep", "folder"))).toBe(
    realpathSync(repo.dir),
  );
});

test("findRoot throws outside a repository", () => {
  const folder = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  folders.push(folder);

  expect(() => findRoot(folder)).toThrow(GitError);
});

test("resolveBase throws outside a repository", () => {
  const folder = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  folders.push(folder);

  expect(() => resolveBase(folder, { branch: "main" })).toThrow(GitError);
});
