import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Config } from "../src/core/config/index.js";
import {
  countRevealed,
  type FileChange,
  GitError,
  readChange,
  readWorktreeFile,
  resolveBase,
} from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const ADD = `export function add(a: number, b: number): number {
  return a + b;
}
`;
const ADD_CHANGED = ADD.replace("a + b", "b + a");
const CHANGED_LINE = { line: 2, text: "  return b + a;" };

// Settings of a repository that change what a plain "git diff" writes.
const LOCAL_SETTINGS = [
  ["color.ui", "always"],
  ["diff.noprefix", "true"],
  ["diff.mnemonicPrefix", "true"],
  ["diff.renames", "false"],
  ["diff.interHunkContext", "5"],
  ["diff.suppressBlankEmpty", "true"],
] as const;

const open: FixtureRepo[] = [];
const tempDirs: string[] = [];

function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  return repo;
}

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true });
});

/** A file of a change: modified, with no lines, unless stated otherwise. */
function file(path: string, rest: Partial<FileChange> = {}): FileChange {
  return {
    path,
    oldPath: null,
    status: "modified",
    binary: false,
    added: [],
    deleted: 0,
    ...rest,
  };
}

/** Writes the files, commits them and returns the commit: the merge base. */
function prepare(repo: FixtureRepo, files: Record<string, string>): string {
  for (const [path, content] of Object.entries(files)) {
    repo.writeFile(path, content);
  }
  return repo.commit("Prepare");
}

function setLocalSettings(repo: FixtureRepo): void {
  for (const [name, value] of LOCAL_SETTINGS) repo.git("config", name, value);
}

const RENAMED = file("moved.ts", {
  oldPath: "add.ts",
  status: "renamed",
  added: [CHANGED_LINE],
  deleted: 1,
});

/** Renames add.ts and changes one of its lines. Returns the merge base. */
function renameWithOneLine(repo: FixtureRepo): string {
  const mergeBase = repo.git("rev-parse", "HEAD");
  repo.git("mv", "add.ts", "moved.ts");
  repo.writeFile("moved.ts", ADD_CHANGED);
  repo.commit("Rename");
  return mergeBase;
}

const THREE_LINES = "1\n2\n3\n";
const FOLDER_FILE = file("lib/a.txt", { status: "deleted", deleted: 3 });

const SIX_LINES = file("six.txt", {
  added: [
    { line: 2, text: "two" },
    { line: 5, text: "five" },
  ],
  deleted: 2,
});

/** Changes lines 2 and 5 of a file whose line 4 is empty. */
function changeTwoOfSixLines(repo: FixtureRepo): string {
  const mergeBase = prepare(repo, { "six.txt": "1\n2\n3\n\n5\n6\n" });
  repo.writeFile("six.txt", "1\ntwo\n3\n\nfive\n6\n");
  repo.commit("Change two lines");
  return mergeBase;
}

test("readChange reports exactly the files and lines of a known change", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("add.ts", ADD_CHANGED);
  repo.writeFile("notes.txt", "one\ntwo\nthree\n");
  repo.commit("Change");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [
      file("add.ts", { added: [CHANGED_LINE], deleted: 1 }),
      file("notes.txt", {
        status: "added",
        added: [
          { line: 1, text: "one" },
          { line: 2, text: "two" },
          { line: 3, text: "three" },
        ],
      }),
    ],
  });
});

test("a deleted file has every line in deleted and none added", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  rmSync(join(repo.dir, "add.ts"));
  repo.commit("Delete");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("add.ts", { status: "deleted", deleted: 3 }),
  ]);
});

test("added lines that look like headers of a diff are read as lines", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "plus.txt": "one\n-- a/x\nthree\n" });
  repo.writeFile("plus.txt", "one\n++ b/x\n++i;\n@@ -1 +1 @@\nthree\n");
  repo.commit("Change");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("plus.txt", {
      added: [
        { line: 2, text: "++ b/x" },
        { line: 3, text: "++i;" },
        { line: 4, text: "@@ -1 +1 @@" },
      ],
      deleted: 1,
    }),
  ]);
});

test("a renamed file with one changed line has one line on each side", () => {
  const repo = createRepo();
  const mergeBase = renameWithOneLine(repo);

  expect(readChange(repo.dir, mergeBase).files).toEqual([RENAMED]);
});

test("a binary file has no lines", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  repo.writeFile("data.bin", "bin\0ary\n");
  repo.commit("Add a binary file");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("data.bin", { status: "added", binary: true }),
  ]);
});

test("a file that .gitattributes makes binary says so", () => {
  const repo = createRepo();
  const base = repo.git("rev-parse", "HEAD");
  repo.writeFile(".gitattributes", "add.ts -diff\n");
  repo.writeFile("add.ts", ADD_CHANGED);
  repo.commit("Hide the change");
  expect(readChange(repo.dir, base).files).toContainEqual(
    file("add.ts", { binary: true }),
  );
});

test("a file that Git converts says so, also one it does not track", () => {
  const repo = createRepo();
  const base = repo.git("rev-parse", "HEAD");
  repo.writeFile(
    ".gitattributes",
    "a.js working-tree-encoding=UTF-16LE\nb.js filter=x\nc.js -filter eol=crlf\n",
  );
  for (const name of ["a.js", "b.js", "c.js", "new\n.js"]) {
    repo.writeFile(name, "x\0y\0\n\0");
  }
  repo.commit("Convert the files");
  repo.writeFile("sub/.gitattributes", "* filter=x\n");
  repo.writeFile("sub/new.js", "x\n");
  const kinds = readChange(repo.dir, base).files.map(({ path, kind }) => [
    path,
    kind,
  ]);
  expect(kinds).toEqual([
    [".gitattributes", undefined],
    ["a.js", "converted"],
    ["b.js", "converted"],
    ["c.js", undefined],
    ["new\n.js", undefined],
    ["sub/.gitattributes", "converted"],
    ["sub/new.js", "converted"],
  ]);
});

test("a change cannot hide a submodule with .gitmodules", () => {
  const repo = createRepo();
  const inner = createRepo();
  const first = inner.git("rev-parse", "HEAD");
  inner.writeFile("new.txt", "x\n");
  const second = inner.commit("Another commit");
  const point = (commit: string): void => {
    repo.git("update-index", "--add", "--cacheinfo", `160000,${commit},sub`);
  };
  repo.writeFile(
    ".gitmodules",
    '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = all\n',
  );
  // An attribute that matches it does not make it a converted file.
  repo.writeFile(".gitattributes", "* filter=x\n");
  repo.git("add", ".gitmodules", ".gitattributes");
  point(first);
  repo.git("commit", "--quiet", "--message", "Add a submodule");
  const base = repo.git("rev-parse", "HEAD");
  point(second);
  repo.git("commit", "--quiet", "--message", "Move the submodule");
  mkdirSync(join(repo.dir, "sub"));
  expect(readChange(repo.dir, base).files).toMatchObject([
    { path: "sub", status: "modified", kind: "submodule" },
  ]);
});

test("a file that becomes a submodule, or the other way round, is not a submodule", () => {
  const repo = createRepo();
  const point = (path: string): void => {
    const commit = repo.git("rev-parse", "HEAD");
    repo.git("rm", "--quiet", "--force", "--ignore-unmatch", path);
    repo.git(
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${commit},${path}`,
    );
    mkdirSync(join(repo.dir, path));
  };
  point("new.ts");
  repo.git("commit", "--quiet", "--message", "Add a submodule");
  const base = repo.git("rev-parse", "HEAD");
  point("add.ts");
  point("other");
  rmSync(join(repo.dir, "new.ts"), { recursive: true });
  repo.writeFile("new.ts", "x\n");
  repo.git("add", "new.ts");
  repo.git("commit", "--quiet", "--message", "Swap them");

  expect(readChange(repo.dir, base).files).toEqual([
    file("add.ts", { binary: true }),
    file("new.ts", { binary: true }),
    file("other", { status: "added", binary: true, kind: "submodule" }),
  ]);
});

test("a change of permissions alone is a modified file with no lines", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  chmodSync(join(repo.dir, "add.ts"), 0o755);
  repo.commit("Make it executable");

  expect(readChange(repo.dir, mergeBase).files).toEqual([file("add.ts")]);
});

test("a file that becomes a symbolic link keeps the lines of both sides", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  rmSync(join(repo.dir, "add.ts"));
  symlinkSync("add.test.ts", join(repo.dir, "add.ts"));
  repo.commit("Turn the file into a link");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("add.ts", {
      added: [{ line: 1, text: "add.test.ts" }],
      deleted: 3,
      kind: "link",
    }),
  ]);
});

test("a folder replaced by a file of the same name keeps its own lines", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "lib/a.txt": THREE_LINES });
  rmSync(join(repo.dir, "lib"), { recursive: true });
  repo.writeFile("lib", "one\n");
  repo.commit("Replace the folder");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [
      file("lib", { status: "added", added: [{ line: 1, text: "one" }] }),
      FOLDER_FILE,
    ],
  });
});

test("a file replaced by a folder of the same name keeps its own lines", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { lib: "one\n" });
  rmSync(join(repo.dir, "lib"));
  repo.writeFile("lib/a.txt", THREE_LINES);
  repo.commit("Replace the file");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [
      file("lib", { status: "deleted", deleted: 1 }),
      file("lib/a.txt", {
        status: "added",
        added: [
          { line: 1, text: "1" },
          { line: 2, text: "2" },
          { line: 3, text: "3" },
        ],
      }),
    ],
  });
});

test("a file renamed to the name of a folder that goes away", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "lib/a.txt": THREE_LINES });
  rmSync(join(repo.dir, "lib"), { recursive: true });
  renameSync(join(repo.dir, "add.ts"), join(repo.dir, "lib"));
  repo.writeFile("lib", ADD_CHANGED);
  repo.commit("Rename onto the folder");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [{ ...RENAMED, path: "lib" }, FOLDER_FILE],
  });
});

test("a file renamed into a new folder that takes its name", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  rmSync(join(repo.dir, "add.ts"));
  repo.writeFile("add.ts/inner.ts", ADD_CHANGED);
  repo.writeFile("add.ts/more.txt", "one\n");
  repo.commit("Rename into a folder");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [
      { ...RENAMED, path: "add.ts/inner.ts" },
      file("add.ts/more.txt", {
        status: "added",
        added: [{ line: 1, text: "one" }],
      }),
    ],
  });
});

test("the files come out sorted by path, whatever order Git is told to use", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "a.txt": "a\n", "b.txt": "b\n" });
  const orderFile = join(repo.dir, ".git", "order");
  writeFileSync(orderFile, "b.txt\na.txt\n");
  repo.git("config", "diff.orderFile", orderFile);
  repo.writeFile("a.txt", "a2\n");
  repo.writeFile("b.txt", "b2\nb3\n");
  repo.commit("Change both");

  expect(readChange(repo.dir, mergeBase)).toEqual({
    files: [
      file("a.txt", { added: [{ line: 1, text: "a2" }], deleted: 1 }),
      file("b.txt", {
        added: [
          { line: 1, text: "b2" },
          { line: 2, text: "b3" },
        ],
        deleted: 1,
      }),
    ],
  });
});

test("inside a submodule, an edit counts and a file it does not track does not", () => {
  const repo = createRepo();
  repo.git("init", "--quiet", "--initial-branch=main", "sub");
  repo.writeFile("sub/a.txt", "one\n");
  repo.git("-C", "sub", "add", "--all");
  repo.git("-C", "sub", "commit", "--quiet", "--message", "First");
  const base = repo.commit("Add a submodule");
  repo.writeFile("sub/new.txt", "x\n");
  expect(readChange(repo.dir, base).files).toEqual([]);
  repo.writeFile("sub/a.txt", "two\n");
  expect(readChange(repo.dir, base).files).toEqual([
    file("sub", { binary: true, kind: "submodule" }),
  ]);
});

// With diff.submodule in "log" or "diff", Git writes a submodule in another
// form, which is not a section of the patch.
test.each(["log", "diff"])(
  "diff.submodule=%s does not change a change that moves a submodule",
  (mode) => {
    const repo = createRepo();
    repo.git("config", "diff.submodule", mode);
    repo.git("init", "--quiet", "--initial-branch=main", "sub");
    const inner = (...args: string[]): string => repo.git("-C", "sub", ...args);
    repo.writeFile("sub/inner.txt", "one\n");
    inner("add", "--all");
    inner("commit", "--quiet", "--message", "First");
    const mergeBase = prepare(repo, { "a.txt": "a\n", "z.txt": "z\n" });
    repo.writeFile("sub/inner.txt", "two\n");
    repo.writeFile("sub/other.txt", "new\n");
    inner("add", "--all");
    inner("commit", "--quiet", "--message", "Second");
    repo.writeFile("a.txt", "a2\n");
    repo.writeFile("z.txt", "z2\nz3\n");
    repo.commit("Move the submodule");

    expect(readChange(repo.dir, mergeBase)).toEqual({
      files: [
        file("a.txt", { added: [{ line: 1, text: "a2" }], deleted: 1 }),
        file("sub", { binary: true, kind: "submodule" }),
        file("z.txt", {
          added: [
            { line: 1, text: "z2" },
            { line: 2, text: "z3" },
          ],
          deleted: 1,
        }),
      ],
    });
  },
);

test("readChange counts what is staged and what is not staged", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "notes.txt": "one\n" });
  repo.writeFile("add.ts", ADD_CHANGED);
  repo.git("add", "add.ts");
  repo.writeFile("notes.txt", "one\ntwo\n");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("add.ts", { added: [CHANGED_LINE], deleted: 1 }),
    file("notes.txt", { added: [{ line: 2, text: "two" }] }),
  ]);
});

test("the marker of a file without a final newline is not a line", () => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { "tail.txt": "a\nb" });
  repo.writeFile("tail.txt", "a\nc");
  repo.commit("Change the last line");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("tail.txt", { added: [{ line: 2, text: "c" }], deleted: 1 }),
  ]);
});

test("a path with a space and an accent comes out as it is", () => {
  const repo = createRepo();
  const mergeBase = repo.git("rev-parse", "HEAD");
  repo.writeFile("docs/año nuevo.txt", "hola\n");
  repo.commit("Add a file");

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("docs/año nuevo.txt", {
      status: "added",
      added: [{ line: 1, text: "hola" }],
    }),
  ]);
});

test("the local configuration does not change a rename", () => {
  const repo = createRepo();
  setLocalSettings(repo);
  const mergeBase = renameWithOneLine(repo);

  expect(readChange(repo.dir, mergeBase).files).toEqual([RENAMED]);
});

test("the local configuration does not bring context lines", () => {
  const repo = createRepo();
  setLocalSettings(repo);
  const mergeBase = changeTwoOfSixLines(repo);

  expect(readChange(repo.dir, mergeBase).files).toEqual([SIX_LINES]);
});

test("GIT_DIFF_OPTS in the environment does not bring context lines", () => {
  const repo = createRepo();
  const mergeBase = changeTwoOfSixLines(repo);
  const saved = process.env.GIT_DIFF_OPTS;
  process.env.GIT_DIFF_OPTS = "--unified=3";

  try {
    expect(readChange(repo.dir, mergeBase).files).toEqual([SIX_LINES]);
  } finally {
    if (saved === undefined) delete process.env.GIT_DIFF_OPTS;
    else process.env.GIT_DIFF_OPTS = saved;
  }
});

test("an empty change has no files", () => {
  const repo = createRepo();

  expect(readChange(repo.dir, repo.git("rev-parse", "HEAD"))).toEqual({
    files: [],
  });
});

test("a merge base that looks like an option is not read as one", () => {
  const repo = createRepo();
  const target = join(repo.dir, "written.txt");
  const reading = (): unknown => readChange(repo.dir, `--output=${target}`);

  expect(reading).toThrow(GitError);
  expect(reading).toThrow("git diff failed with code 128");
  expect(existsSync(target)).toBe(false);
});

test("a merge base that is the name of a file is not read as a path", () => {
  const repo = createRepo();
  repo.writeFile("add.ts", ADD_CHANGED);
  const reading = (): unknown => readChange(repo.dir, "add.ts");

  expect(reading).toThrow(GitError);
  expect(reading).toThrow("git diff failed with code 128");
});

test("readChange throws outside a repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  tempDirs.push(dir);
  const reading = (): unknown => readChange(dir, "HEAD");

  expect(reading).toThrow(GitError);
  expect(reading).toThrow("git diff failed with code");
});

test("readChange throws when the merge base does not exist", () => {
  const repo = createRepo();
  const reading = (): unknown => readChange(repo.dir, "1".repeat(40));

  expect(reading).toThrow(GitError);
  expect(reading).toThrow("git diff failed with code 128");
});

test("a base that moved on adds nothing to the change", () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("add.ts", ADD_CHANGED);
  repo.commit("Change on the branch");
  repo.git("switch", "--quiet", "main");
  repo.writeFile("add.ts", `${ADD}// A line the base added later.\n`);
  repo.writeFile("other.txt", "from the base\n");
  repo.commit("Change on the base");
  repo.git("switch", "--quiet", "work");
  const { mergeBase } = resolveBase(repo.dir, { branch: "main" });

  expect(readChange(repo.dir, mergeBase).files).toEqual([
    file("add.ts", { added: [CHANGED_LINE], deleted: 1 }),
  ]);
});

const PATHS: Config["paths"] = {
  source: [],
  tests: ["*.test.ts", "*.snap"],
  docs: ["*.txt"],
  tasks: [],
  generated: [],
  lockfiles: [],
  manifests: [],
  migrations: [],
  snapshots: ["*.snap"],
  toolConfig: [],
};

/** The change on disk, after countRevealed. */
function readRevealed(repo: FixtureRepo, mergeBase: string): FileChange[] {
  return countRevealed(readChange(repo.dir, mergeBase), PATHS, (path) =>
    readWorktreeFile(repo.dir, path),
  ).files;
}

const TEN = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";

test.each([
  ["a document that becomes code", "notes.md", "code.ts"],
  ["one of paths.docs that becomes code", "notes.txt", "code.ts"],
  ["code that becomes a test", "code.ts", "code.test.ts"],
  ["a snapshot that becomes a test", "code.snap", "code.test.ts"],
  ["a document that becomes a test", "notes.md", "code.test.ts"],
])("%s has every line on disk as added, once", (_name, from, to) => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { [from]: TEN });
  repo.git("mv", from, to);
  // One line edited, with a "\r", one removed and no final line ending.
  repo.writeFile(to, "a\nB\r\nc\nd\ne\nf\ng\nh\ni");

  expect(readChange(repo.dir, mergeBase).files[0]?.deleted).toBeGreaterThan(0);
  expect(readRevealed(repo, mergeBase)).toEqual([
    file(to, {
      oldPath: from,
      status: "renamed",
      added: ["a", "B\r", "c", "d", "e", "f", "g", "h", "i"].map(
        (text, index) => ({ line: index + 1, text }),
      ),
    }),
  ]);
});

test.each([
  ["two documents", "notes.md", "guide.md"],
  ["a Markdown file and one of paths.docs", "notes.md", "guide.txt"],
  ["two files of code", "old.ts", "new.ts"],
  ["two tests", "old.test.ts", "new.test.ts"],
  ["code and a document", "old.ts", "guide.md"],
  ["a test and code", "old.test.ts", "new.ts"],
  ["code and a snapshot", "old.ts", "new.snap"],
])("a rename between %s stays as Git shows it", (_name, from, to) => {
  const repo = createRepo();
  const mergeBase = prepare(repo, { [from]: TEN });
  repo.git("mv", from, to);
  repo.writeFile(to, TEN.replace("b", "B"));

  expect(readRevealed(repo, mergeBase)).toEqual([
    file(to, {
      oldPath: from,
      status: "renamed",
      added: [{ line: 2, text: "B" }],
      deleted: 1,
    }),
  ]);
});

test("a binary document, a converted one and a link stay as they are", () => {
  const repo = createRepo();
  repo.writeFile("binary.md", `${TEN}\0`);
  repo.writeFile("converted.md", TEN.toUpperCase());
  symlinkSync("add.ts", join(repo.dir, "link.md"));
  const mergeBase = repo.commit("Prepare");
  for (const name of ["binary", "converted", "link"]) {
    repo.git("mv", `${name}.md`, `${name}.ts`);
  }
  repo.writeFile(".git/info/attributes", "converted.ts filter=none\n");

  const { files } = readChange(repo.dir, mergeBase);
  expect(files).toMatchObject([
    { oldPath: "binary.md", binary: true, added: [] },
    { oldPath: "converted.md", kind: "converted", added: [] },
    { oldPath: "link.md", kind: "link", added: [] },
  ]);
  expect(readRevealed(repo, mergeBase)).toEqual(files);
});

test("a file to count whole that is not on disk is an error", () => {
  const files = [file("code.ts", { oldPath: "notes.md", status: "renamed" })];
  expect(() => countRevealed({ files }, PATHS, () => null)).toThrow(
    new GitError("code.ts is in the change and not on disk"),
  );
});
