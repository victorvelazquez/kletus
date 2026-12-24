import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { typescript } from "../src/adapters/typescript.js";
import {
  type CheckContext,
  type CheckOutcome,
  createExceptions,
  exceptions,
  runChecks,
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
import {
  justification,
  marker,
  skipMarker,
  suppressionMarker,
  typeCastMarker,
} from "./helpers/markers.ts";

useCleanGitConfig();

const TODAY = "2027-03-31";
const DISABLE = suppressionMarker();
const IGNORE = marker("@ts", "-ignore");
const CAST = typeCastMarker();
const DOUBLE = marker("as unknown", " as");
const FILL = "const one = 1;";
const OFF = `// ${DISABLE}-next-line no-console`;
const FORCED = `const value = input ${CAST};`;
const BOTH = `${FORCED} // ${DISABLE}-line`;
const VALID = `// ${justification("ana", TODAY, "the library has no types")}`;
const EXPIRED = `// ${justification("ana", "2027-03-30", "the library has no types")}`;

// The files of every case but the last ones are written in this repository.
const repo = createFixtureRepo("repo-ts");
const open: FixtureRepo[] = [repo];

afterEach(() => {
  for (const other of open.splice(1)) other.cleanup();
});

afterAll(() => {
  repo.cleanup();
});

type Lists = Record<string, string[]>;

/** A context whose configuration declares two markers of each kind. */
function context(
  files: FileChange[],
  markers: Lists = {},
  root = repo.dir,
): CheckContext {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      paths: {
        docs: ["**/*.txt"],
        source: ["src/**"],
        tests: ["**/*.test.ts"],
      },
      markers: {
        testSkip: [skipMarker()],
        suppression: [DISABLE, IGNORE],
        typeCast: [CAST, DOUBLE],
        ...markers,
      },
    }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return {
    root,
    base: { ref: "main", commit: "0".repeat(40), mergeBase: "0".repeat(40) },
    config: result.config,
    change: { files },
  };
}

// Async, so that a check that throws rejects.
async function run(
  files: FileChange[],
  markers: Lists = {},
  root?: string,
): Promise<CheckOutcome> {
  return createExceptions({ today: () => TODAY }).run(
    context(files, markers, root),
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

const adding = (lines: string[], added: number[]): FileChange["added"] =>
  added.map((line) => ({ line, text: lines[line - 1] ?? "" }));

/** Writes the file and returns the change that adds the lines with those numbers. */
function written(
  path: string,
  lines: string[],
  added: number[],
  rest: Partial<FileChange> = {},
  ending = "\n",
): FileChange {
  repo.writeFile(path, lines.join(ending) + ending);
  return file(path, { added: adding(lines, added), ...rest });
}

/** The lines of a file whose fourth line is the first one given. */
const body = (...tail: string[]): string[] => [FILL, FILL, FILL, ...tail];

function bare(
  line: number,
  found: string,
  path = "src/a.ts",
  why = "no justification",
): unknown {
  return {
    file: path,
    line,
    rule: "exception-without-justification",
    message: `The line has \`${found}\` and ${why}.`,
    fix: `Remove it, or justify it on the same line or on the line above: ${justification("<author>", "<YYYY-MM-DD>", "<reason>")}.`,
    patch: null,
  };
}

const expired = (line: number): unknown => ({
  file: "src/a.ts",
  line,
  rule: "exception-expired",
  message: "The justification expired on 2027-03-30.",
  fix: "Remove the exception, or renew its justification with a new date and reason.",
  patch: null,
});

const fail = (...findings: unknown[]): unknown => ({
  status: "fail",
  findings,
});

const PASS = { status: "pass" };
const ONE = { status: "pass", message: "1 justified exception" };

test("C08 is the exceptions check: it blocks at levels 1 to 3 and does not run at level 0", async () => {
  expect(await runChecks([exceptions], context([]), 0)).toEqual([]);
  for (const level of [1, 2, 3] as const) {
    expect(await runChecks([exceptions], context([]), level)).toEqual([
      {
        id: "C08",
        name: "exceptions",
        effect: "block",
        status: "pass",
        message: null,
        output: null,
        findings: [],
      },
    ]);
  }
  expect(exceptions.timeoutMs).toBeUndefined();
});

test.each<[string, string[], number[], unknown]>([
  [
    "a disabled rule, after an added line with nothing",
    body(FILL, OFF),
    [4, 5],
    fail(bare(5, DISABLE)),
  ],
  ["a forced type", body(FILL, FORCED), [4, 5], fail(bare(5, CAST))],
  [
    "the second marker of each list",
    body(`// ${IGNORE}`, `const value = input ${DOUBLE} string;`),
    [4, 5],
    fail(bare(4, IGNORE), bare(5, DOUBLE)),
  ],
  [
    "a forced type in a line that only holds a comment",
    body(`// the value ${CAST}`),
    [4],
    fail(bare(4, CAST)),
  ],
  [
    "a disabled rule on the second line of a block comment",
    body("/*", ` * ${DISABLE} no-console`, " */"),
    [5],
    fail(bare(5, DISABLE)),
  ],
  [
    "a justification with a day the calendar does not have",
    body(`// ${justification("ana", "2027-02-30", "no such day")}`, OFF),
    [5],
    fail(bare(5, DISABLE, "src/a.ts", "its justification is not valid")),
  ],
  [
    "two markers in one line: one finding, with the one that disables a rule",
    body(BOTH),
    [4],
    fail(bare(4, DISABLE)),
  ],
  [
    "an added exception whose justification, above, expired: one finding",
    body(EXPIRED, OFF),
    [4, 5],
    fail(expired(4)),
  ],
  [
    "an added exception whose justification, on its line, expired",
    body(`${FORCED} ${EXPIRED}`),
    [4],
    fail(expired(4)),
  ],
  [
    "an old expired justification, when the change adds another line",
    [FILL, FILL, `${FORCED} ${EXPIRED}`, FILL, FILL, FILL, FILL],
    [7],
    fail(expired(3)),
  ],
  [
    "an expired justification with no exception beside it",
    body(EXPIRED),
    [],
    fail(expired(4)),
  ],
  [
    "the findings of a file in the order of its lines",
    [FILL, EXPIRED, FILL, FILL, FILL, OFF],
    [6],
    fail(expired(2), bare(6, DISABLE)),
  ],
  [
    "a disabled rule with no blank after the start of the comment",
    body(`//${DISABLE}-next-line no-console`),
    [4],
    fail(bare(4, DISABLE)),
  ],
  ["a justification on the same line", body(`${FORCED} ${VALID}`), [4], ONE],
  ["a justification on the line above", body(VALID, OFF), [5], ONE],
  [
    "two justified exceptions",
    body(VALID, OFF, `${FORCED} ${VALID}`),
    [5, 6],
    { status: "pass", message: "2 justified exceptions" },
  ],
  [
    "two markers in one justified line: one exception",
    body(VALID, BOTH),
    [5],
    ONE,
  ],
  [
    "an old exception with no justification, when the change adds another line",
    body(OFF, FILL, FILL),
    [6],
    PASS,
  ],
  [
    "a marker written inside a quoted text",
    body(`const rule = "${DISABLE}";`),
    [4],
    PASS,
  ],
  ["a justification that holds, with no exception", body(VALID), [4], PASS],
  [
    "a marker that disables a rule, in code with no comment before it",
    body(`const rule = ${DISABLE};`),
    [4],
    PASS,
  ],
  ["a line with no marker", body(FILL), [4], PASS],
])("%s", async (_name, lines, added, expected) => {
  expect(await run([written("src/a.ts", lines, added)])).toStrictEqual(
    expected,
  );
});

test("a justification holds in a file with Windows line endings", async () => {
  const change = written("src/a.ts", body(VALID, OFF), [5], {}, "\r\n");

  expect(await run([change])).toStrictEqual(ONE);
});

test("an added file and a renamed one are read, and the findings go by file", async () => {
  const renamed = written("src/c.ts", body(OFF), [4], {
    status: "renamed",
    oldPath: "src/old.ts",
  });
  const added = written("src/b.ts", body(FORCED), [4], { status: "added" });

  expect(await run([renamed, added])).toStrictEqual(
    fail(bare(4, CAST, "src/b.ts"), bare(4, DISABLE, "src/c.ts")),
  );
});

test("a file whose lines Git does not give is not covered", async () => {
  const files = [
    file("other/a\n", { binary: true }),
    file("src/a.ts", { kind: "converted" }),
    file("test/b.test.ts", { binary: true }),
    file("logo.png", { binary: true }),
  ];
  expect(await run(files)).toStrictEqual({
    status: "not-covered",
    message:
      "no lines to read, because Git treats it as binary, converts it or stores a link: other/a?, src/a.ts, test/b.test.ts",
  });
});

test("a deleted file, a binary one and documentation are not read", async () => {
  // None of them is on disk: reading one would throw.
  const added = adding([OFF], [1]);

  expect(
    await run([
      file("src/gone.ts", { status: "deleted" }),
      file("logo.png", { binary: true, added }),
      file("docs/guide.md", { added }),
      file("notes/rules.txt", { added }),
    ]),
  ).toStrictEqual(PASS);
});

test("an expired justification in a file the change does not touch does not block", async () => {
  repo.writeFile("src/untouched.ts", `${body(EXPIRED, OFF).join("\n")}\n`);

  expect(await run([written("src/a.ts", body(FILL), [4])])).toStrictEqual(PASS);
});

test("a file that cannot be read makes the check throw", async () => {
  await expect(run([file("src/missing.ts")])).rejects.toThrow(/ENOENT/u);
});

test("a skipped test is not an exception of C08; a disabled rule in a test file is", async () => {
  const lines = body(`it${skipMarker()}"later", () => {});`, OFF);

  expect(await run([written("a.test.ts", lines, [4, 5])])).toStrictEqual(
    fail(bare(5, DISABLE, "a.test.ts")),
  );
});

test("without markers of exceptions the check could not look", async () => {
  const change = written("src/a.ts", body(OFF, FORCED), [4, 5]);

  expect(await run([change], { suppression: [], typeCast: [] })).toStrictEqual({
    status: "not-covered",
    message: "no exception markers are declared",
  });
  expect(await run([change], { suppression: [] })).toStrictEqual(
    fail(bare(5, CAST)),
  );
  expect(await run([change], { typeCast: [] })).toStrictEqual(
    fail(bare(4, DISABLE)),
  );
});

test("the adapter that lists the markers is not an exception itself", async () => {
  const path = "src/adapters/typescript.ts";
  const lines = readFileSync(path, "utf8").split("\n");
  const { markers } = typescript.defaults(() => null);
  const added = lines.map((_text, index) => index + 1);

  expect(markers?.suppression).not.toHaveLength(0);
  expect(markers?.typeCast).not.toHaveLength(0);
  expect(
    await run(
      [file(path, { status: "added", added: adding(lines, added) })],
      markers,
      process.cwd(),
    ),
  ).toStrictEqual(PASS);
});

/** The report of check on a change that adds that line to the code of the fixture. */
async function check(line: string) {
  const other = createFixtureRepo("repo-ts");
  open.push(other);
  other.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      adapter: "typescript",
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C08") },
    }),
  );
  other.commit("Add the configuration");
  other.git("switch", "--quiet", "--create", "work");
  const before = readFileSync(join(other.dir, "add.ts"), "utf8");
  other.writeFile("add.ts", `${before}${line}\n`);
  const report = await runCheck({
    cwd: other.dir,
    base: null,
    extensions: { adapters: ADAPTERS, profiles: [] },
  });
  return { report, line: before.split("\n").length };
}

test("check blocks a change that adds a forced type", async () => {
  const { report, line } = await check(`export const forced = 1 ${CAST};`);

  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    {
      check: "C08",
      file: "add.ts",
      line,
      rule: "exception-without-justification",
    },
  ]);
});

// It reads the clock: the justification holds until 2099.
test("check passes a change that adds a justified forced type", async () => {
  const { report } = await check(
    `export const forced = 1 ${CAST}; // ${justification("ana", "2099-12-31", "the library has no types")}`,
  );

  expect(report.result).toBe("pass");
  expect(
    report.checks.map((entry) => [entry.id, entry.status, entry.message]),
  ).toEqual([
    ["C08", "pass", "1 justified exception"],
    ["C09", "pass", null],
  ]);
});
