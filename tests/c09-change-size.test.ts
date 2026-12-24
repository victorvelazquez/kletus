import { expect, test } from "vitest";
import {
  type CheckContext,
  type CheckOutcome,
  changeSize,
  countedLines,
  runChecks,
} from "../src/core/checks/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import type { FileChange } from "../src/core/git/index.js";

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

function config(
  changedLines = 600,
  paths: Partial<Config["paths"]> = {},
): Config {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return {
    ...result.config,
    paths: { ...result.config.paths, ...paths },
    limits: { ...result.config.limits, changedLines },
  };
}

function file(
  path: string,
  added: number,
  rest: Partial<FileChange> = {},
): FileChange {
  return {
    path,
    oldPath: null,
    status: "modified",
    binary: false,
    added: Array.from({ length: added }, (_, index) => ({
      line: index + 1,
      text: `line ${String(index + 1)}`,
    })),
    deleted: 0,
    ...rest,
  };
}

function context(files: FileChange[], judgedWith: Config): CheckContext {
  return {
    root: "/repo",
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: judgedWith,
    change: { files },
  };
}

function run(
  files: FileChange[],
  judgedWith: Config = config(),
): CheckOutcome | Promise<CheckOutcome> {
  return changeSize.run(
    context(files, judgedWith),
    new AbortController().signal,
  );
}

function tooLarge(lines: number, limit: number): CheckOutcome {
  return {
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "change-too-large",
        message: `The change has ${String(lines)} counted lines; the limit is ${String(limit)}.`,
        fix: "Split the change into smaller pull requests.",
        patch: null,
      },
    ],
  };
}

const PASS: CheckOutcome = { status: "pass" };

const GROUPS: Partial<Config["paths"]> = {
  tests: ["tests/**"],
  lockfiles: ["package-lock.json"],
  generated: ["dist/**"],
  tasks: ["docs/tasks/**"],
};

test("a change above the limit blocks, with one finding about the whole change", () => {
  expect(run([file("src/big.ts", 601)])).toEqual({
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "change-too-large",
        message: "The change has 601 counted lines; the limit is 600.",
        fix: "Split the change into smaller pull requests.",
        patch: null,
      },
    ],
  });
});

test("a change exactly at the limit passes", () => {
  expect(run([file("src/big.ts", 600)])).toEqual(PASS);
});

test("an empty change passes", () => {
  expect(run([])).toEqual(PASS);
});

test("the added and the deleted lines both count", () => {
  const files = [
    file("src/new.ts", 400, { status: "added" }),
    file("src/old.ts", 0, { status: "deleted", deleted: 201 }),
  ];

  expect(run(files)).toEqual(tooLarge(601, 600));
});

test("lockfiles, generated files and tests do not count", () => {
  const files = [
    file("dist/cli.js", 1500, { deleted: 200 }),
    file("package-lock.json", 1600),
    file("src/add.ts", 7, { deleted: 3 }),
    file("tests/add.test.ts", 1700),
  ];

  expect(run(files, config(600, GROUPS))).toEqual(PASS);
  expect(run(files, config(9, GROUPS))).toEqual(tooLarge(10, 9));
});

test.each(["tests", "lockfiles", "generated"] as const)(
  "the files of paths.%s alone do not count",
  (group) => {
    const files = [file("src/add.ts", 10), file("some/file.txt", 5000)];
    const paths = { [group]: ["some/**"] };

    expect(run(files, config(9, paths))).toEqual(tooLarge(10, 9));
  },
);

test("countedLines gives the count C09 compares with the limit", () => {
  const files = [file("src/add.ts", 10), file("package-lock.json", 5000)];

  expect(countedLines({ files }, config(600, GROUPS))).toBe(10);
});

test("a manifest counts", () => {
  const paths = { manifests: ["package.json"] };

  expect(run([file("package.json", 601)], config(600, paths))).toEqual(
    tooLarge(601, 600),
  );
});

test("a task description does not count", () => {
  const files = [file("docs/tasks/t1-12.md", 5000, { status: "added" })];

  expect(run(files, config(600, GROUPS))).toEqual(PASS);
});

test("code put in a tasks folder counts", () => {
  const files = [file("docs/tasks/helper.ts", 601, { status: "added" })];

  expect(run(files, config(600, GROUPS))).toEqual(tooLarge(601, 600));
});

test.each(["notes.MD", "notes.mdx", "notes.markdown", "md"])(
  "%s in a tasks folder counts: only a lower case .md is a description",
  (name) => {
    const files = [file(`docs/tasks/${name}`, 601)];

    expect(run(files, config(600, GROUPS))).toEqual(tooLarge(601, 600));
  },
);

test("a .md file outside the tasks folders counts", () => {
  expect(run([file("docs/guide.md", 601)], config(600, GROUPS))).toEqual(
    tooLarge(601, 600),
  );
});

test("a binary file adds nothing", () => {
  const files = [
    file("img/logo.png", 0, { status: "added", binary: true }),
    file("src/add.ts", 600),
  ];

  expect(run(files)).toEqual(PASS);
});

test("the limit comes from the configuration the check receives", () => {
  const files = [file("src/add.ts", 50)];

  expect(run(files, config(600))).toEqual(PASS);
  expect(run(files, config(49))).toEqual(tooLarge(50, 49));
});

test("a renamed file is classified by its new path and counts only its changed lines", () => {
  const intoTests = file("tests/add.test.ts", 400, {
    oldPath: "src/add.ts",
    status: "renamed",
    deleted: 400,
  });
  const outOfTests = file("src/add.ts", 4, {
    oldPath: "tests/add.test.ts",
    status: "renamed",
    deleted: 2,
  });

  expect(run([intoTests], config(5, GROUPS))).toEqual(PASS);
  expect(run([outOfTests], config(5, GROUPS))).toEqual(tooLarge(6, 5));
});

test("a deleted test file does not count", () => {
  const files = [
    file("tests/old.test.ts", 0, { status: "deleted", deleted: 601 }),
  ];

  expect(run(files, config(600, GROUPS))).toEqual(PASS);
});

test("it does not run at level 0", async () => {
  const large = context([file("src/big.ts", 601)], config());

  expect(await runChecks([changeSize], large, 0)).toEqual([]);
});

test.each([1, 2, 3] as const)("it blocks at level %i", async (level) => {
  const large = context([file("src/big.ts", 601)], config());

  const runs = await runChecks([changeSize], large, level);

  expect(runs).toEqual([
    {
      id: "C09",
      name: "change-size",
      effect: "block",
      status: "fail",
      message: null,
      output: null,
      findings: [
        {
          check: "C09",
          effect: "block",
          file: null,
          line: null,
          rule: "change-too-large",
          message: "The change has 601 counted lines; the limit is 600.",
          fix: "Split the change into smaller pull requests.",
          patch: null,
        },
      ],
    },
  ]);
});

test("a file whose lines Git does not give is not covered, also without groups", () => {
  const binary = (path: string) => file(path, 0, { binary: true });

  for (const path of ["a.ts", "a", "a.yml"]) {
    expect(run([binary(path)], config(600))).toMatchObject({
      status: "not-covered",
    });
  }
  expect(run([binary("a.png")], config(600))).toEqual(PASS);
});
