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

const ONE = [
  'it("one", () => {',
  "  expect(1).toBe(1);",
  "  expect(2).toBe(2);",
  "});",
];
const TWO = ['it("two", () => {', "  expect(3).toBe(3);", "});"];
const THREE = ['it("three", () => {', "  expect(4).toBe(4);", "});"];
const FOUR = ['it("four", () => {', "  expect(5).toBe(5);", "});"];
const BEFORE = [...ONE, ...TWO, ...THREE];
const text = (lines: string[]): string => `${lines.join("\n")}\n`;

// The files of every case but the last ones are written in this repository.
// The branch left the base at FORK, with three tests and four assertions in
// three.test.ts and one test in one.test.ts; the base went on to TIP, where
// three.test.ts has one test more.
const repo = createFixtureRepo("repo-ts");
repo.writeFile("three.test.ts", text(BEFORE));
// With Windows line endings, and a test inside a comment that ends its line.
repo.writeFile(
  "one.test.ts",
  [...ONE, '/* it("no", () => {}); */', ""].join("\r\n"),
);
const FORK = repo.commit("Add two test files");
repo.writeFile("three.test.ts", text([...BEFORE, ...FOUR]));
const TIP = repo.commit("Add a test");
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
    base: { ref: "main", commit: TIP, mergeBase: FORK },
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

const compared =
  (rule: string, what: string, fix: string) =>
  (had: number, has: number, path = "three.test.ts"): unknown => ({
    file: path,
    line: null,
    rule,
    message: `${what} in the file: ${String(had)} before, ${String(has)} now.`,
    fix,
    patch: null,
  });

const removed = compared(
  "test-removed",
  "Tests",
  "Restore the test that was removed.",
);

const fewer = compared(
  "fewer-assertions",
  "Assertions",
  "Restore the assertions that were removed.",
);

/** three.test.ts with those lines on disk, and no line counted as added. */
const three = (lines: string[]): FileChange =>
  written("three.test.ts", lines, []);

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
  ["a binary snapshot", () => unread("a.snap", true)],
  ["a binary file that is not a test", () => unread("src/a.ts", true)],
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

test("a test taken out of a file blocks", async () => {
  // The assertion of the third test moves to the second one.
  const merged = [...ONE, ...TWO.slice(0, 2), ...THREE.slice(1)];

  expect(await run([three(merged)])).toStrictEqual(fail(removed(3, 2)));
});

test("a test with fewer assertions blocks", async () => {
  const lines = BEFORE.filter((line) => line !== ONE[2]);

  expect(await run([three(lines)])).toStrictEqual(fail(fewer(4, 3)));
});

test.each<[string, string[]]>([
  ["taken out", [...ONE, ...TWO]],
  ["turned into comments", [...ONE, ...TWO, ...THREE.map((l) => `// ${l}`)]],
])("a whole test %s gives the two findings", async (_name, lines) => {
  expect(await run([three(lines)])).toStrictEqual(
    fail(removed(3, 2), fewer(4, 3)),
  );
});

test("what another file gains does not make up for it", async () => {
  expect(
    await run([
      { ...written("new.test.ts", THREE, []), status: "added" },
      written("one.test.ts", [...ONE, ...THREE], []),
      three([...ONE, ...TWO]),
    ]),
  ).toStrictEqual(fail(removed(3, 2), fewer(4, 3)));
});

test.each<[string, () => FileChange]>([
  ["more tests and more assertions", () => three([...BEFORE, ...FOUR])],
  [
    "a file that had Windows line endings and a test in a comment",
    () => written("one.test.ts", ONE, []),
  ],
  // The base has a fourth test since the branch left it.
  ["a comment more and nothing less", () => three([...BEFORE, "// A note."])],
  [
    "a new file at a path the base has",
    () => ({ ...three([]), status: "added" }),
  ],
])("%s passes", async (_name, change) => {
  expect(await run([change()])).toStrictEqual(PASS);
});

test("a test file that Git treats as binary is not covered", async () => {
  const files = [unread("b.test.ts", true), unread("a.snap", true)];
  expect(await run(files)).toStrictEqual({
    status: "not-covered",
    message:
      "no lines to read, because Git treats it as binary, converts it or stores a link: b.test.ts",
  });
});

test("a renamed file is compared with the file it was", async () => {
  const moved = {
    ...written("moved.test.ts", [...ONE, ...TWO], []),
    status: "renamed" as const,
    oldPath: "three.test.ts",
  };

  expect(await run([moved])).toStrictEqual(
    fail(removed(3, 2, "moved.test.ts"), fewer(4, 3, "moved.test.ts")),
  );
});

test.each([
  ["with its marker", `it${SKIP}"three", () => {`],
  ["with another name", `${marker("xi", "t(")}"three", () => {`],
])("a test skipped %s is not a removed test as well", async (_name, line) => {
  const lines = [...ONE, ...TWO, VALID, line, ...THREE.slice(1)];
  const lists = {
    testCase: ["it(", "it.", marker("xi", "t(")],
    testSkip: [SKIP, marker("xi", "t(")],
  };

  expect(
    await run([written("three.test.ts", lines, [9])], TODAY, {}, lists),
  ).toStrictEqual({ status: "pass", message: "1 justified exception" });
});

test("in a file, the tests and the assertions it lost go before a skipped test", async () => {
  const lines = [SKIPPED, ...ONE, ...TWO];

  expect(
    await run([
      ...BULK,
      written("three.test.ts", lines, [1]),
      deleted("old.test.ts"),
    ]),
  ).toStrictEqual(
    fail(
      gone("old.test.ts"),
      removed(3, 2),
      fewer(4, 3),
      skipped(1, "", "three.test.ts"),
      bulk(6),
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
  [
    "no markers of a test",
    {},
    { testCase: [] },
    "no markers.testCase are declared",
  ],
  [
    "no markers of an assertion",
    {},
    { assertion: [] },
    "no markers.assertion are declared",
  ],
  [
    "no markers of a skipped test nor of a test",
    {},
    { testSkip: [], testCase: [] },
    "no markers.testSkip are declared",
  ],
  [
    "no markers of a test nor of an assertion",
    {},
    { testCase: [], assertion: [] },
    "no markers.testCase are declared",
  ],
])("with %s it could not look", async (_name, paths, markers, message) => {
  expect(
    await run([deleted("a.test.ts")], TODAY, paths, markers),
  ).toStrictEqual({ status: "not-covered", message });
});

/**
 * The report of check on a change that adds that line to the test of the
 * fixture, after keeping only its first lines when a number is given.
 */
async function check(line: string, kept?: number) {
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
  const start = before.split("\n").slice(0, kept).join("\n");
  other.writeFile("add.test.ts", `${start}${line}\n`);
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

test("check blocks a change that takes the only test out of a file", async () => {
  const report = await check("", 4);

  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C07", file: "add.test.ts", line: null, rule: "test-removed" },
    { check: "C07", file: "add.test.ts", line: null, rule: "fewer-assertions" },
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
