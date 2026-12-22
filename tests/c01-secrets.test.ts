import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type CheckContext,
  type CheckOutcome,
  createSecrets,
  runChecks,
  secrets,
} from "../src/core/checks/index.js";
import { parseConfig } from "../src/core/config/index.js";
import type { FileChange } from "../src/core/git/index.js";

// Every test that reaches the scanner starts a process.
vi.setConfig({ testTimeout: 15_000 });

const SCANNER = [
  process.execPath,
  join(import.meta.dirname, "helpers", "fake-scanner.ts"),
];
const ARGS = [
  "stdin",
  "--no-banner",
  "--no-color",
  "--log-level",
  "error",
  "--redact",
  "--ignore-gitleaks-allow",
  "--exit-code",
  "9",
  "--report-format",
  "json",
  "--report-path",
  "-",
];
const FIX =
  "Remove the secret from the change and revoke it. If it is not a secret, allow it in .gitleaks.toml on the base branch.";

// The folder the check makes its own in, and the one of the log and the tools.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "kletus-c01-tmp-")));
const tools = realpathSync(mkdtempSync(join(tmpdir(), "kletus-c01-tools-")));
const logPath = join(tools, "log.json");

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
  rmSync(tools, { recursive: true, force: true });
});

beforeEach(() => {
  rmSync(logPath, { force: true });
  vi.stubEnv("TMPDIR", scratch);
  vi.stubEnv("FAKE_SCANNER_LOG", logPath);
});

// No case leaves a file behind, whether the check returns or throws.
afterEach(() => {
  vi.unstubAllEnvs();
  expect(readdirSync(scratch)).toEqual([]);
});

interface Log {
  args: string[];
  cwd: string;
  env: string[];
  input: string;
  config: string | null;
}

/** What the scanner received; null when it was not called. */
function log(): Log | null {
  if (!existsSync(logPath)) return null;
  return JSON.parse(readFileSync(logPath, "utf8")) as Log;
}

function file(
  path: string,
  added: [number, string][],
  rest: Partial<FileChange> = {},
): FileChange {
  return {
    path,
    oldPath: null,
    status: "modified",
    binary: false,
    added: added.map(([line, text]) => ({ line, text })),
    deleted: 0,
    ...rest,
  };
}

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

function context(files: FileChange[]): CheckContext {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) throw new Error("the configuration is not valid");
  return {
    root: tools,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: result.config,
    change: { files },
  };
}

async function run(
  files: FileChange[],
  check = createSecrets({ command: SCANNER }),
  signal = new AbortController().signal,
): Promise<CheckOutcome> {
  return await check.run(context(files), signal);
}

function finding(path: string, line: number, rule = "fake-rule"): unknown {
  return {
    file: path,
    line,
    rule: "secret-found",
    message: `gitleaks rule \`${rule}\` matched this line.`,
    fix: FIX,
    patch: null,
  };
}

test("a secret in an added line blocks, with its file and its line", async () => {
  const added: [number, string][] = [
    [6, "name: api"],
    [7, "key: LEAK"],
  ];
  expect(await run([file("config.yml", added)])).toEqual({
    status: "fail",
    findings: [finding("config.yml", 7)],
  });
  // The scanner gets the added lines and nothing else of the file.
  expect(log()?.input).toBe("name: api\nkey: LEAK\n");
});

test("the lines of two files do not mix", async () => {
  const a: [number, string][] = [
    [1, "a1"],
    [2, "a2"],
    [3, "a3"],
  ];
  const b: [number, string][] = [
    [10, "b10"],
    [11, "b11 LEAK"],
  ];
  // A file that adds no line, between the two, adds no row.
  const gone = file("a2.txt", [], { status: "deleted", deleted: 1 });
  expect(await run([file("a.txt", a), gone, file("b.txt", b)])).toEqual({
    status: "fail",
    findings: [finding("b.txt", 11)],
  });
  expect(log()?.input).toBe("a1\na2\na3\n\nb10\nb11 LEAK\n");
});

test("the findings come out in order and without repeats", async () => {
  // The scanner reports the last row first, and for one row, the second rule
  // last. "B.txt" sorts before "a.txt" by code unit, and 9 before 10 by number.
  const outcome = await run([
    file("a.txt", [[2, "LEAK"]]),
    file("B.txt", [
      [9, "LEAK2"],
      [10, "TWICE"],
    ]),
  ]);
  expect(outcome).toEqual({
    status: "fail",
    findings: [
      finding("B.txt", 9),
      finding("B.txt", 9, "other-rule"),
      finding("B.txt", 10),
      finding("a.txt", 2),
    ],
  });
});

test("the result does not carry the secret", async () => {
  const outcome = await run([file("a.txt", [[1, "LEAK hunter2"]])]);
  expect(outcome.status).toBe("fail");
  expect(JSON.stringify(outcome)).not.toContain("hunter2");
});

test("a renamed file with a new line is reported with its new path", async () => {
  const renamed = file("new.txt", [[4, "LEAK"]], {
    oldPath: "old.txt",
    status: "renamed",
  });
  expect(await run([renamed])).toEqual({
    status: "fail",
    findings: [finding("new.txt", 4)],
  });
});

test.each<[string, FileChange[]]>([
  ["an empty change", []],
  ["a change that only deletes lines", [file("a.txt", [], { deleted: 3 })]],
  [
    "a file moved without changes",
    [file("b.txt", [], { oldPath: "a.txt", status: "renamed" })],
  ],
  ["a binary file", [file("a.png", [], { status: "added", binary: true })]],
  ["a deleted file", [file("a.txt", [], { status: "deleted", deleted: 2 })]],
])("with %s it passes without calling the scanner", async (_name, files) => {
  expect(await run(files)).toEqual({ status: "pass" });
  expect(log()).toBeNull();
});

test("added lines with nothing in them pass", async () => {
  expect(await run([file("a.txt", [[1, "clean"]])])).toEqual({
    status: "pass",
  });
  expect(log()?.input).toBe("clean\n");
});

test("without gitleaks it could not look", async () => {
  const check = createSecrets({ command: ["kletus-no-such-program"] });
  expect(await run([file("a.txt", [[1, "LEAK"]])], check)).toEqual({
    status: "not-covered",
    message: "gitleaks is not installed",
  });
});

test("secrets is C01 and runs gitleaks at every level", async () => {
  expect(secrets.id).toBe("C01");
  expect(secrets.name).toBe("secrets");
  for (const level of [0, 1, 2, 3] as const) {
    const [first] = await runChecks([secrets], context([]), level);
    expect(first?.effect).toBe("block");
  }
  // A program called gitleaks, alone in the PATH, that finds nothing.
  writeFileSync(join(tools, "gitleaks"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(tools, "gitleaks"), 0o755);
  vi.stubEnv("PATH", tools);
  expect(await run([file("a.txt", [[1, "LEAK"]])], secrets)).toEqual({
    status: "pass",
  });
});

test("whoever writes the change cannot loosen it", async () => {
  vi.stubEnv("GITLEAKS_CONFIG", join(tools, ".gitleaks.toml"));
  vi.stubEnv("GITLEAKS_OTHER", "1");
  await run([file("a.txt", [[1, "clean"]])]);
  const { args, cwd = "", env = [] } = log() ?? {};
  expect(args).toEqual(ARGS);
  // It runs in a folder of its own, outside the repository.
  expect(dirname(cwd)).toBe(scratch);
  expect(env.filter((name) => name.startsWith("GITLEAKS_"))).toEqual([]);
  expect(env).toContain("FAKE_SCANNER_LOG");
});

test.each([
  ["EXIT 1 bad config", "gitleaks ended with code 1: bad config"],
  ["EXIT 1", "gitleaks ended with code 1"],
])("an unexpected exit code is an error: %s", async (row, message) => {
  const files = [file("a.txt", [[1, row]])];
  await expect(run(files)).rejects.toThrow(new Error(message));
});

test.each([
  "not JSON",
  "[]",
  "{}",
  "[null]",
  "[5]",
  '[{"StartLine":1}]',
  '[{"RuleID":7,"StartLine":1}]',
  '[{"RuleID":"r"}]',
  '[{"RuleID":"r","StartLine":"1"}]',
  // Row 0 does not exist, row 2 is the one between the files, and row 4 is
  // past the end.
  '[{"RuleID":"r","StartLine":0}]',
  '[{"RuleID":"r","StartLine":2}]',
  '[{"RuleID":"r","StartLine":4}]',
  '[{"RuleID":"r","StartLine":1},{"RuleID":"r","StartLine":1.5}]',
])("a report that cannot be read is an error: %s", async (report) => {
  const files = [
    file("a.txt", [[1, `REPORT ${report}`]]),
    file("b.txt", [[1, "b"]]),
  ];
  await expect(run(files)).rejects.toThrow(
    new Error("gitleaks wrote a report that cannot be read"),
  );
});

test("a scanner that is stopped is an error, not a missing gitleaks", async () => {
  const files = [file("a.txt", [[1, "LEAK"]])];
  await expect(run(files, undefined, AbortSignal.abort())).rejects.toThrow(
    `${process.execPath} was stopped`,
  );
});
