import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { GitError, listFilesAt, readFileAt } from "../src/core/git/index.js";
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

// The files of the example repository, in the order Git lists them.
function exampleFiles(repo: FixtureRepo): string[] {
  return repo.git("ls-files").split("\n");
}

test("listFilesAt lists every file of the commit, in the order of Git", () => {
  const repo = createRepo();
  const example = exampleFiles(repo);
  const added = ["a.txt", "docs/tasks/T1.md", "docs/tasks/deep/x y.md"];
  for (const path of added) repo.writeFile(path, "x\n");
  const commit = repo.commit("Add three files");

  const files = listFilesAt(repo.dir, commit);

  expect(example).toContain("add.ts");
  expect(files).toStrictEqual([...example, ...added].sort());
});

test("listFilesAt reads neither the disk nor the index", () => {
  const repo = createRepo();
  const example = exampleFiles(repo);
  repo.writeFile("staged.txt", "x\n");
  repo.git("add", "staged.txt");
  rmSync(join(repo.dir, "add.ts"));

  expect(listFilesAt(repo.dir, "HEAD")).toStrictEqual(example);
});

test("listFilesAt reads the commit it is given, not HEAD", () => {
  const repo = createRepo();
  const first = repo.git("rev-parse", "HEAD");
  const example = exampleFiles(repo);
  repo.writeFile("later.txt", "x\n");
  repo.commit("Add a file");

  expect(listFilesAt(repo.dir, first)).toStrictEqual(example);
});

test("listFilesAt gives a path with spaces and other letters as it is", () => {
  const repo = createRepo();
  repo.writeFile("docs/\u00F1 tarea.md", "x\n");
  const commit = repo.commit("Add a task");

  expect(listFilesAt(repo.dir, commit)).toContain("docs/\u00F1 tarea.md");
});

test("listFilesAt lists the whole tree from a folder inside", () => {
  const repo = createRepo();
  repo.writeFile("docs/note.txt", "x\n");
  const commit = repo.commit("Add a folder");
  const fromRoot = listFilesAt(repo.dir, commit);

  expect(fromRoot).toContain("docs/note.txt");
  expect(listFilesAt(join(repo.dir, "docs"), commit)).toStrictEqual(fromRoot);
});

test("listFilesAt throws for a commit that does not exist", () => {
  const repo = createRepo();
  const failing = (): unknown => listFilesAt(repo.dir, "nope");

  expect(failing).toThrow(GitError);
  expect(failing).toThrow("commit nope does not exist");
});
