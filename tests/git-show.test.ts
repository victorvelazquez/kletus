import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { GitError, readFileAt } from "../src/core/git/index.js";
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

test("readFileAt reads the file of the commit, not the one on disk", () => {
  const repo = createRepo();
  repo.writeFile("docs/note.txt", "in the commit\n");
  const commit = repo.commit("Add a note");
  repo.writeFile("docs/note.txt", "on disk\n");

  expect(readFileAt(repo.dir, commit, "docs/note.txt")).toBe("in the commit\n");
  expect(readFileAt(repo.dir, "HEAD", "docs/note.txt")).toBe("in the commit\n");
});

test("readFileAt returns null when the commit does not have the file", () => {
  const repo = createRepo();
  const commit = repo.git("rev-parse", "HEAD");
  repo.writeFile("later.txt", "not in any commit\n");

  expect(readFileAt(repo.dir, commit, "later.txt")).toBeNull();
  expect(readFileAt(repo.dir, commit, "no/such/file.txt")).toBeNull();
});

test("readFileAt throws for a commit that does not exist", () => {
  const repo = createRepo();
  const failing = (): unknown => readFileAt(repo.dir, "0".repeat(40), "add.ts");

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("0".repeat(40));
});

test.each(["docs", "docs/", ""])(
  'readFileAt throws for "%s", which is not the path of a file',
  (path) => {
    const repo = createRepo();
    repo.writeFile("docs/note.txt", "x\n");
    const commit = repo.commit("Add a folder");

    expect(() => readFileAt(repo.dir, commit, path)).toThrow(GitError);
  },
);

test("readFileAt does not read a path as a pattern", () => {
  const repo = createRepo();
  const commit = repo.git("rev-parse", "HEAD");

  expect(readFileAt(repo.dir, commit, "*.ts")).toBeNull();
  expect(readFileAt(repo.dir, commit, ":(glob)add.ts")).toBeNull();
});

test("readFileAt removes a leading byte order mark", () => {
  const repo = createRepo();
  repo.writeFile("bom.txt", "\uFEFFfirst\nsecond\n");
  const commit = repo.commit("Add a file with a byte order mark");

  expect(readFileAt(repo.dir, commit, "bom.txt")).toBe("first\nsecond\n");
});

test("readFileAt does not follow a symbolic link", () => {
  const repo = createRepo();
  symlinkSync("add.ts", join(repo.dir, "link.ts"));
  const commit = repo.commit("Add a symbolic link");

  expect(readFileAt(repo.dir, commit, "link.ts")).toBe("add.ts");
});
