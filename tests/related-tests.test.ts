import { expect, test } from "vitest";
import { relatedTests } from "../src/core/checks/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import type { Change, FileChange } from "../src/core/git/index.js";

const WITH_FILES = ["runner", "related", "{files}"];

function config(
  testRelated: string[] | null,
  paths: Partial<Config["paths"]> = {},
): Config {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      commands: testRelated === null ? {} : { testRelated },
      paths,
    }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return result.config;
}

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

/** A change with these files, in this order. */
function change(...files: FileChange[]): Change {
  return { files };
}

test("the command carries the files of the change", () => {
  const result = relatedTests(
    config(WITH_FILES, { source: ["**/*.ts"] }),
    change(file("src/a.ts"), file("src/b.ts")),
  );

  expect(result).toEqual({
    run: "related",
    command: ["runner", "related", "src/a.ts", "src/b.ts"],
  });
});

test("only the source and test files that still exist go, in the order of the change", () => {
  const result = relatedTests(
    config(WITH_FILES, {
      source: ["a.ts", "old.ts", "new.ts", "was.ts"],
      tests: ["a.test.ts"],
    }),
    change(
      file("data.bin", { binary: true }),
      file("a.ts"),
      file("old.ts", { status: "deleted" }),
      file("README.md"),
      file("a.test.ts", { status: "added" }),
      file("new.ts", { status: "renamed", oldPath: "was.ts" }),
    ),
  );

  expect(result).toEqual({
    run: "related",
    command: ["runner", "related", "a.ts", "a.test.ts", "new.ts"],
  });
});

test("a file that starts with a hyphen is not read as an option", () => {
  const result = relatedTests(
    config(WITH_FILES, { source: ["**/*.ts"] }),
    change(file("-a.ts"), file("src/-b.ts"), file("a-.ts")),
  );

  expect(result).toEqual({
    run: "related",
    command: ["runner", "related", "./-a.ts", "src/-b.ts", "a-.ts"],
  });
});

test("the files go where the place for them is", () => {
  const result = relatedTests(
    config(["runner", "{files}", "--run"], { source: ["**/*.ts"] }),
    change(file("a.ts"), file("b.ts")),
  );

  expect(result).toEqual({
    run: "related",
    command: ["runner", "a.ts", "b.ts", "--run"],
  });
});

test("without a file to pass there is nothing to run", () => {
  const result = relatedTests(
    config(WITH_FILES, { source: ["**/*.ts"] }),
    change(file("README.md")),
  );

  expect(result).toEqual({ run: "none" });
});

test.each(["src/a.ts", "README.md"])(
  "without the place for the files the command goes as it is: %s",
  (path) => {
    const result = relatedTests(
      config(["runner", "affected"], { source: ["**/*.ts"] }),
      change(file(path)),
    );

    expect(result).toEqual({ run: "related", command: ["runner", "affected"] });
  },
);

test("without a declared command the whole suite runs", () => {
  const result = relatedTests(
    config(null, { source: ["**/*.ts"] }),
    change(file("src/a.ts")),
  );

  expect(result).toEqual({ run: "all" });
});

test("{files} is replaced only when it is the whole item", () => {
  const result = relatedTests(
    config(["runner", "--files={files}"], { source: ["**/*.ts"] }),
    change(file("src/a.ts")),
  );

  expect(result).toEqual({
    run: "related",
    command: ["runner", "--files={files}"],
  });
});
