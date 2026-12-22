import { expect, test } from "vitest";
import {
  type Change,
  type FileChange,
  groupsOf,
  isDocumentation,
  touched,
} from "../src/core/git/index.js";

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

const GROUPS = {
  tests: ["**/*.test.ts"],
  manifests: ["package.json"],
  lockfiles: ["package-lock.json"],
};

const CHANGE: Change = {
  files: [file("add.test.ts"), file("add.ts"), file("package.json")],
};

test("touched reports the tests a change touches", () => {
  expect(touched(CHANGE, GROUPS.tests)).toEqual([file("add.test.ts")]);
});

test("touched reports the dependency files a change touches", () => {
  const patterns = [...GROUPS.manifests, ...GROUPS.lockfiles];

  expect(touched(CHANGE, patterns)).toEqual([file("package.json")]);
});

test("touched keeps the order of the change and returns its own files", () => {
  const found = touched(CHANGE, ["**"]);

  expect(found).toEqual(CHANGE.files);
  expect(found[0]).toBe(CHANGE.files[0]);
});

test("touched finds nothing without patterns", () => {
  expect(touched(CHANGE, [])).toEqual([]);
});

test("a file can be in several groups, sorted by name, or in none", () => {
  const groups = { tests: ["tests/**"], generated: ["**/*.snap"] };

  expect(groupsOf("tests/a.snap", groups)).toEqual(["generated", "tests"]);
  expect(groupsOf("tests/a.ts", groups)).toEqual(["tests"]);
  expect(groupsOf("README.md", groups)).toEqual([]);
});

test("a group without patterns has no files", () => {
  expect(groupsOf("a.ts", { tests: [], other: ["*.ts"] })).toEqual(["other"]);
});

test("a renamed file is classified by its new path", () => {
  const groups = { tests: ["tests/**"], source: ["src/**"] };
  const renamed = file("tests/a.ts", {
    oldPath: "src/a.ts",
    status: "renamed",
  });

  expect(groupsOf(renamed.path, groups)).toEqual(["tests"]);
  expect(touched({ files: [renamed] }, groups.tests)).toEqual([renamed]);
  expect(touched({ files: [renamed] }, groups.source)).toEqual([]);
});

test("documentation is a Markdown file or a file of paths.docs", () => {
  const paths = { docs: ["**/*.txt", "LICENSE"] };

  for (const path of ["a.md", "docs/deep/a.md", "docs/a.txt", "LICENSE"]) {
    expect(isDocumentation(path, paths)).toBe(true);
  }
  for (const path of ["a.ts", "a.mdx", "md", "docs/LICENSE", "a.txt.ts"]) {
    expect(isDocumentation(path, paths)).toBe(false);
  }
  expect(isDocumentation("a.md", { docs: [] })).toBe(true);
  expect(isDocumentation("a.txt", { docs: [] })).toBe(false);
});

test("an invalid pattern throws", () => {
  expect(() => groupsOf("a.ts", { tests: ["**.ts"] })).toThrow(
    "invalid pattern: **.ts",
  );
});
