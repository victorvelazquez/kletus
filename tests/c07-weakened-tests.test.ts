import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import {
  type CheckContext,
  type CheckOutcome,
  createWeakenedTests,
  runChecks,
  weakenedTests,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { parseConfig } from "../src/core/config/index.js";
import type { FileChange } from "../src/core/git/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";
import { justification, marker, skipMarker } from "./helpers/markers.ts";

useCleanGitConfig();

const TODAY = "2027-03-31";
const SKIP = skipMarker();
const ONLY = marker(".on", "ly(");
const SKIPPED = `it${SKIP}"adds", () => {});`;
const VALID = `// ${justification("ana", TODAY, "the server is down")}`;
const EXPIRED = `// ${justification("ana", "2027-03-30", "the server is down")}`;

// The files of every case but the last ones are written in this repository.
const repo = createFixtureRepo("repo-ts");
const COMMIT = repo.git("rev-parse", "HEAD");
const open: FixtureRepo[] = [repo];

afterEach(() => {
  for (const other of open.splice(1)) other.cleanup();
});

afterAll(() => {
  repo.cleanup();
});

type Lists = Record<string, string[]>;

/** A context whose configuration declares the tests and their three lists of markers. */
function context(
  files: FileChange[],
  paths: Lists = {},
  markers: Lists = {},
): CheckContext {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      paths: {
        tests: ["**/*.test.ts", "**/*.snap"],
        snapshots: ["**/*.snap"],
        ...paths,
      },
      markers: {
        testCase: ["it(", "test("],
        testSkip: [SKIP, ONLY],
        assertion: ["expect("],
        ...markers,
      },
    }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return {
    root: repo.dir,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: result.config,
    change: { files },
  };
}

// Async, so that a check that throws rejects.
async function run(
  files: FileChange[],
  today = TODAY,
  paths: Lists = {},
  markers: Lists = {},
): Promise<CheckOutcome> {
  return createWeakenedTests({ today: () => today }).run(
    context(files, paths, markers),
    new AbortController().signal,
  );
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

const deleted = (path: string): FileChange => file(path, { status: "deleted" });

const renamed = (path: string, oldPath: string): FileChange =>
  file(path, { status: "renamed", oldPath });

/** Writes the file and returns the change that adds the lines with those numbers. */
function written(
  path: string,
  lines: string[],
  added: number[],
  ending = "\n",
): FileChange {
  repo.writeFile(path, lines.join(ending) + ending);
  return file(path, {
    added: added.map((line) => ({ line, text: lines[line - 1] ?? "" })),
  });
}

/** A test file that ends with those two lines, the 11th and the 12th. */
function ending(
  above: string,
  last: string,
  added = [12],
  path = "a.test.ts",
): FileChange {
  const filler = Array.from({ length: 10 }, () => "const one = 1;");
  return written(path, [...filler, above, last], added);
}

function finding(file: string, line: number | null, message: string): unknown {
  const fix =
    line === null
      ? "Restore the test file."
      : "Remove it, or justify it on the same line or on the line above: kletus-exception(<author>, <YYYY-MM-DD>): <reason>.";
  const rule = line === null ? "test-file-deleted" : "test-skipped";
  return { file, line, rule, message, fix, patch: null };
}

const RENAMED = "The change renames a test file to a path that is not a test.";

const gone = (path: string): unknown =>
  finding(path, null, "The change deletes a test file.");

function skipped(line: number, rest = "", path = "a.test.ts", found = SKIP) {
  const message = `The line adds \`${found}\`, which keeps tests from running.${rest}`;
  return finding(path, line, message);
}

const fail = (...findings: unknown[]): unknown => ({
  status: "fail",
  findings,
});

const PASS = { status: "pass" };

test("C07 is the weakened tests check: it blocks at levels 1 to 3 and does not run at level 0", async () => {
  expect(await runChecks([weakenedTests], context([]), 0)).toEqual([]);
  for (const level of [1, 2, 3] as const) {
    expect(await runChecks([weakenedTests], context([]), level)).toEqual([
      {
        id: "C07",
        name: "weakened-tests",
        effect: "block",
        status: "pass",
        message: null,
        output: null,
        findings: [],
      },
    ]);
  }
  expect(weakenedTests.timeoutMs).toBeUndefined();
});

test("a deleted test file blocks", async () => {
  // It is not on disk: a deleted file is not read.
  expect(await run([deleted("old.test.ts")])).toStrictEqual(
    fail(gone("old.test.ts")),
  );
});

test("a test file renamed to a path that is not a test blocks, with the path it had", async () => {
  expect(await run([renamed("a.test.ts.off", "a.test.ts")])).toStrictEqual(
    fail(finding("a.test.ts", null, RENAMED)),
  );
  expect(await run([renamed("a.snap", "a.test.ts")])).toStrictEqual(
    fail(finding("a.test.ts", null, RENAMED)),
  );
});

/** A line that skips a test, added to a file that is not on disk. */
const unread = (path: string, binary = false): FileChange =>
  file(path, { binary, added: [{ line: 1, text: SKIPPED }] });

test.each<[string, () => FileChange]>([
  ["a deleted file that is not a test", () => deleted("src/a.ts")],
  ["a deleted snapshot that paths.tests names", () => deleted("a.snap")],
  [
    "a test file renamed to another test",
    () => renamed(written("b.test.ts", [""], []).path, "a.test.ts"),
  ],
  [
    "a file renamed to a test",
    () => renamed(written("b.test.ts", [""], []).path, "a.test.ts.off"),
  ],
  ["a snapshot renamed to another path", () => renamed("a.txt", "a.snap")],
  ["a test that is not skipped", () => ending("", 'it("adds", () => {});')],
  ["a skipped test in a comment", () => ending("", `// ${SKIPPED}`)],
  ["a skipped test outside the test files", () => unread("src/a.ts")],
  ["a skipped test in a snapshot", () => unread("a.snap")],
  ["a skipped test in a binary test file", () => unread("b.test.ts", true)],
])("%s passes, with nothing to say", async (_name, change) => {
  expect(await run([change()])).toStrictEqual(PASS);
});

test("a line that skips a test blocks, on its line", async () => {
  expect(await run([ending("", SKIPPED)])).toStrictEqual(fail(skipped(12)));
});

test.each<[string, () => FileChange, string]>([
  [
    "a new test file",
    () => ({ ...ending("", SKIPPED), status: "added" }),
    "a.test.ts",
  ],
  [
    "a renamed test file, with its new path",
    () => ({
      ...ending("", SKIPPED, [12], "b.test.ts"),
      status: "renamed",
      oldPath: "a.test.ts",
    }),
    "b.test.ts",
  ],
  [
    "a line after an added one that skips nothing",
    () => ending("const two = 2;", SKIPPED, [11, 12]),
    "a.test.ts",
  ],
])("a skipped test blocks in %s", async (_name, change, path) => {
  expect(await run([change()])).toStrictEqual(fail(skipped(12, "", path)));
});

test("a line with two markers gives one finding, with the first of the list", async () => {
  const line = `it${ONLY}"a", () => {}); it${SKIP}"b", () => {});`;

  expect(await run([ending("", line)])).toStrictEqual(fail(skipped(12)));
  expect(
    await run([ending("", line)], TODAY, {}, { testSkip: [ONLY, SKIP] }),
  ).toStrictEqual(fail(skipped(12, "", "a.test.ts", ONLY)));
});

test.each([
  ["on the same line", "", `${SKIPPED} ${VALID}`, [12]],
  ["on the line above", VALID, SKIPPED, [11, 12]],
  ["on a line above that the change does not add", VALID, SKIPPED, [12]],
])(
  "a skipped test with a justification %s passes",
  async (_name, above, last, added) => {
    expect(await run([ending(above, last, added)])).toStrictEqual({
      status: "pass",
      message: "1 justified exception",
    });
  },
);

test("the justified lines are counted, in every file", async () => {
  const twice = `${SKIPPED} ${VALID}`;

  expect(
    await run([
      ending(twice, twice, [11, 12]),
      ending(VALID, SKIPPED, [12], "b.test.ts"),
    ]),
  ).toStrictEqual({ status: "pass", message: "3 justified exceptions" });
});

test("a justification holds on its last day and not on the next one", async () => {
  expect(await run([ending(EXPIRED, SKIPPED)], "2027-03-30")).toMatchObject(
    PASS,
  );
  expect(await run([ending(EXPIRED, SKIPPED)])).toStrictEqual(
    fail(skipped(12, " Its justification expired on 2027-03-30.")),
  );
});

test("a badly written justification is not valid", async () => {
  const change = ending("", `${SKIPPED} ${VALID.replace(",", "")}`);

  expect(await run([change])).toStrictEqual(
    fail(skipped(12, " Its justification is not valid.")),
  );
});

test("a justification holds in a file with Windows line endings", async () => {
  const change = written("a.test.ts", [VALID, SKIPPED], [2], "\r\n");

  expect(await run([change])).toMatchObject({
    message: "1 justified exception",
  });
});

test("a test file of the change that is not on disk makes the check throw", async () => {
  await expect(run([file("gone.test.ts")])).rejects.toThrow("ENOENT");
});

test("the findings go by file, and by line in a file", async () => {
  const two = written("b.test.ts", [SKIPPED, "", SKIPPED], [1, 3]);

  expect(
    await run([two, renamed("c.txt", "c.test.ts"), deleted("a.test.ts")]),
  ).toStrictEqual(
    fail(
      gone("a.test.ts"),
      skipped(1, "", "b.test.ts"),
      skipped(3, "", "b.test.ts"),
      finding("c.test.ts", null, RENAMED),
    ),
  );
});

// None is on disk: a snapshot is not read.
const BULK = [
  file("s1.snap"),
  file("s2.snap"),
  deleted("s3.snap"),
  deleted("s4.snap"),
  renamed("s5.snap", "s5.txt"),
  renamed("s6.txt", "s6.snap"),
];

const bulk = (count: number): unknown => ({
  file: null,
  line: null,
  rule: "snapshots-updated-in-bulk",
  message: `The change updates ${String(count)} snapshot files; more than 5 at once are not reviewed one by one.`,
  fix: "Update only the snapshots the change needs, in smaller changes.",
  patch: null,
});

test("a bulk update of snapshots blocks, and a snapshot renamed to another counts once", async () => {
  expect(await run(BULK)).toStrictEqual(fail(bulk(6)));
  expect(await run([...BULK, renamed("s7.snap", "s0.snap")])).toStrictEqual(
    fail(bulk(7)),
  );
});

test.each(BULK.map((change, index) => [change.status, change.path, index]))(
  "five snapshots pass with a new one and another file, without the %s %s",
  async (_status, _path, index) => {
    const others = [
      file("new.snap", { status: "added" }),
      file("src/a.ts"),
      written("b.test.ts", [""], []),
    ];

    expect(
      await run([...others, ...BULK.filter((_, at) => at !== index)]),
    ).toStrictEqual(PASS);
  },
);

test("the finding of the snapshots goes last", async () => {
  expect(
    await run([...BULK, deleted("old.test.ts"), ending("", SKIPPED)]),
  ).toStrictEqual(fail(skipped(12), gone("old.test.ts"), bulk(6)));
});

test("with no test files it could not look at the snapshots either", async () => {
  expect(await run(BULK, TODAY, { tests: [] })).toStrictEqual({
    status: "not-covered",
    message: "no test files are declared",
  });
});

test.each([
  ["no test files", { tests: [] }, {}, "no test files are declared"],
  [
    "no markers of a skipped test",
    {},
    { testSkip: [] },
    "no markers.testSkip are declared",
  ],
  ["neither", { tests: [] }, { testSkip: [] }, "no test files are declared"],
])("with %s it could not look", async (_name, paths, markers, message) => {
  expect(
    await run([deleted("a.test.ts")], TODAY, paths, markers),
  ).toStrictEqual({ status: "not-covered", message });
});

/** The report of check on a change that adds that line to the test of the fixture. */
async function check(line: string) {
  const other = createFixtureRepo("repo-ts");
  open.push(other);
  other.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      adapter: "typescript",
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C07") },
    }),
  );
  other.commit("Add the configuration");
  other.git("switch", "--quiet", "--create", "work");
  const before = readFileSync(join(other.dir, "add.test.ts"), "utf8");
  other.writeFile("add.test.ts", `${before}${line}\n`);
  return runCheck({
    cwd: other.dir,
    base: null,
    extensions: { adapters: ADAPTERS, profiles: [] },
  });
}

test("check blocks a change that adds a skipped test", async () => {
  const report = await check(`test${SKIP}"later", () => {});`);

  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C07", file: "add.test.ts", line: 8, rule: "test-skipped" },
  ]);
});

// The second one reads the clock: its justification holds until 2099.
test.each([
  ["a test", 'test("later", () => {});', null],
  [
    "a justified skipped test",
    `test${SKIP}"later", () => {}); // ${justification("ana", "2099-12-31", "the server is down")}`,
    "1 justified exception",
  ],
])("check passes a change that adds %s", async (_name, line, message) => {
  const report = await check(line);

  expect(report.result).toBe("pass");
  expect(
    report.checks.map((entry) => [entry.id, entry.status, entry.message]),
  ).toEqual([
    ["C07", "pass", message],
    ["C09", "pass", null],
  ]);
});
