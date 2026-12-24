import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type FileChange,
  GitError,
  readChange,
} from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const open: FixtureRepo[] = [];
const tempDirs: string[] = [];

/** A copy of the fixture and its first commit, which is the merge base. */
function createRepo(): { repo: FixtureRepo; mergeBase: string } {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  return { repo, mergeBase: repo.git("rev-parse", "HEAD") };
}

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true });
});

/** An added file with these lines, numbered from 1. */
function added(path: string, texts: string[] = []): FileChange {
  return {
    path,
    oldPath: null,
    status: "added",
    binary: false,
    added: texts.map((text, index) => ({ line: index + 1, text })),
    deleted: 0,
  };
}

/** The change of a repository whose only change is one untracked file. */
function changeOf(path: string, content: string): FileChange[] {
  const { repo, mergeBase } = createRepo();
  repo.writeFile(path, content);
  return readChange(repo.dir, mergeBase).files;
}

test("an untracked file is part of the change", () => {
  expect(changeOf("notes.txt", "one\ntwo\nthree\n")).toEqual([
    added("notes.txt", ["one", "two", "three"]),
  ]);
});

test("an untracked file in a new folder has its whole path", () => {
  expect(changeOf("docs/deep/notes.txt", "one\n")).toEqual([
    added("docs/deep/notes.txt", ["one"]),
  ]);
});

test("an ignored file is not part of the change", () => {
  const { repo, mergeBase } = createRepo();
  repo.writeFile(".gitignore", "*.log\n");
  repo.writeFile("debug.log", "noise\n");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    added(".gitignore", ["*.log"]),
  ]);
});

test("an untracked file is sorted among the tracked ones", () => {
  const { repo } = createRepo();
  repo.writeFile("a.txt", "a\n");
  repo.writeFile("z.txt", "z\n");
  const mergeBase = repo.commit("Prepare");
  repo.writeFile("a.txt", "a2\n");
  repo.writeFile("z.txt", "z2\n");
  repo.writeFile("m.txt", "m\n");

  const paths = readChange(repo.dir, mergeBase).files.map((file) => file.path);

  expect(paths).toEqual(["a.txt", "m.txt", "z.txt"]);
});

test("an empty untracked file has no lines and is not binary", () => {
  expect(changeOf("empty.txt", "")).toEqual([added("empty.txt")]);
});

test.each(["a\nb", "a\nb\n"])(
  "an untracked file with the content %j has two lines",
  (content) => {
    expect(changeOf("tail.txt", content)).toEqual([
      added("tail.txt", ["a", "b"]),
    ]);
  },
);

test("an untracked file keeps its empty lines and its carriage returns", () => {
  expect(changeOf("lines.txt", "a\r\n\nb\n\n")).toEqual([
    added("lines.txt", ["a\r", "", "b", ""]),
  ]);
});

test("an untracked file with a null byte is binary and has no lines", () => {
  expect(changeOf("data.bin", "bin\0ary\nmore\n")).toEqual([
    { ...added("data.bin"), binary: true },
  ]);
});

test("a null byte after the first 8000 bytes does not make a file binary", () => {
  const [file] = changeOf("late.txt", `${"x".repeat(8000)}\0\n`);

  expect(file?.binary).toBe(false);
  expect(file?.added).toHaveLength(1);
});

test("an untracked file keeps its byte order mark", () => {
  expect(changeOf("bom.txt", "\uFEFFfirst\nsecond\n")).toEqual([
    added("bom.txt", ["\uFEFFfirst", "second"]),
  ]);
});

test("an untracked symbolic link is not followed", () => {
  const outside = mkdtempSync(join(tmpdir(), "kletus-outside-"));
  tempDirs.push(outside);
  const target = join(outside, "target.txt");
  writeFileSync(target, "text from outside the repository\n");
  const { repo, mergeBase } = createRepo();
  symlinkSync(target, join(repo.dir, "link.txt"));

  const change = readChange(repo.dir, mergeBase);

  expect(change.files).toEqual([
    { ...added("link.txt", [target]), kind: "link" },
  ]);
  expect(JSON.stringify(change)).not.toContain("text from outside");
});

test("a repository inside the repository is an error that names it", () => {
  const { repo, mergeBase } = createRepo();
  repo.git("init", "--quiet", "--initial-branch=main", "sub");
  repo.writeFile("sub/inner.txt", "one\n");
  repo.git("-C", "sub", "add", "--all");
  repo.git("-C", "sub", "commit", "--quiet", "--message", "First");
  const reading = (): unknown => readChange(repo.dir, mergeBase);

  expect(reading).toThrow(GitError);
  expect(reading).toThrow(
    "sub/ is a repository inside this one that Git does not ignore: ignore it or remove it",
  );
});

test("an ignored repository inside the repository is left alone", () => {
  const { repo, mergeBase } = createRepo();
  repo.git("init", "--quiet", "--initial-branch=main", "sub");
  repo.writeFile("sub/inner.txt", "one\n");
  repo.writeFile(".git/info/exclude", "sub/\n");

  expect(readChange(repo.dir, mergeBase).files).toEqual([]);
});

test.skipIf(process.getuid?.() === 0)(
  "an untracked file that cannot be read is an error that names it",
  () => {
    const { repo, mergeBase } = createRepo();
    repo.writeFile("locked.txt", "one\n");
    chmodSync(join(repo.dir, "locked.txt"), 0o000);
    const reading = (): unknown => readChange(repo.dir, mergeBase);

    expect(reading).toThrow(GitError);
    expect(reading).toThrow("locked.txt is not tracked and could not be read");
  },
);

test("a file removed from the index that stays on disk is listed once", () => {
  const { repo, mergeBase } = createRepo();
  repo.git("rm", "--quiet", "--cached", "add.ts");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    { ...added("add.ts"), status: "deleted", deleted: 3 },
  ]);
});
