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
import { delimiter, dirname, join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type Check,
  type CheckContext,
  type CheckOutcome,
  createSecrets,
  runChecks,
  secrets,
} from "../src/core/checks/index.js";
import { parseConfig } from "../src/core/config/index.js";
import { GitError } from "../src/core/git/index.js";
import type { Base, FileChange } from "../src/core/git/index.js";
import {
  createFixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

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

// A repository whose main branch got its rules in the second commit and
// emptied them in the third, with other rules on disk.
const repo = createFixtureRepo("repo-ts");
const first = repo.git("rev-parse", "HEAD");
repo.writeFile(".gitleaks.toml", "base rules\n");
const second = repo.commit("Add the rules");
repo.writeFile(".gitleaks.toml", "");
const third = repo.commit("Empty the rules");
repo.writeFile(".gitleaks.toml", "disk rules\n");

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

// Each base has, where the branch left it, what its tip does not.
const NO_RULES: Base = { ref: "main", commit: first, mergeBase: second };
const RULES: Base = { ref: "main", commit: second, mergeBase: first };
const EMPTY_RULES: Base = { ref: "main", commit: third, mergeBase: second };
const MISSING: Base = { ref: "main", commit: COMMIT, mergeBase: second };

afterAll(() => {
  repo.cleanup();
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

function context(files: FileChange[], base = NO_RULES): CheckContext {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) throw new Error("the configuration is not valid");
  return {
    root: repo.dir,
    base,
    config: result.config,
    change: { files },
  };
}

async function run(
  files: FileChange[],
  options: { check?: Check; signal?: AbortSignal; base?: Base } = {},
): Promise<CheckOutcome> {
  const check = options.check ?? createSecrets({ command: SCANNER });
  const signal = options.signal ?? new AbortController().signal;
  return await check.run(context(files, options.base), signal);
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
  // Nor does it read the base: one that does not exist is not an error.
  for (const base of [RULES, MISSING]) {
    expect(await run(files, { base })).toEqual({ status: "pass" });
    expect(log()).toBeNull();
  }
});

test("added lines with nothing in them pass", async () => {
  expect(await run([file("a.txt", [[1, "clean"]])])).toEqual({
    status: "pass",
  });
  expect(log()?.input).toBe("clean\n");
});

test("without gitleaks it could not look", async () => {
  const check = createSecrets({ command: ["kletus-no-such-program"] });
  expect(await run([file("a.txt", [[1, "LEAK"]])], { check })).toEqual({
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
  // A program called gitleaks, first in the PATH, that finds nothing and
  // leaves a file to say that it ran. Git is further on in the PATH.
  writeFileSync(join(tools, "gitleaks"), '#!/bin/sh\ntouch "$0.ran"\n');
  chmodSync(join(tools, "gitleaks"), 0o755);
  vi.stubEnv("PATH", `${tools}${delimiter}${process.env["PATH"] ?? ""}`);
  const files = [file("a.txt", [[1, "LEAK"]])];
  expect(await run(files, { check: secrets })).toEqual({ status: "pass" });
  expect(existsSync(join(tools, "gitleaks.ran"))).toBe(true);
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

// The scanner writes the reason with blanks around it, and a report that
// could be read: only the code says that it is an error.
test.each([
  ["EXIT 1 bad config", "gitleaks ended with code 1: bad config"],
  ["EXIT 1", "gitleaks ended with code 1"],
  ["EXIT 126", "gitleaks ended with code 126"],
])("an unexpected exit code is an error: %s", async (row, message) => {
  const files = [file("a.txt", [[1, row]])];
  // With rules, the file of the rules is written by then: it is not left.
  await expect(run(files, { base: RULES })).rejects.toThrow(new Error(message));
});

test("the rules are those of the tip of the base branch", async () => {
  await run([file("a.txt", [[1, "clean"]])], { base: RULES });
  const { args = [], cwd, config } = log() ?? {};
  expect(args.slice(0, -2)).toEqual(ARGS);
  expect(args.at(-2)).toBe("--config");
  // The file is in the folder of the scanner, with what the base has.
  expect(dirname(args.at(-1) ?? "")).toBe(cwd);
  expect(config).toBe("base rules\n");
});

test("rules with nothing in them are still the rules", async () => {
  await run([file("a.txt", [[1, "clean"]])], { base: EMPTY_RULES });
  expect(log()?.args.at(-2)).toBe("--config");
  expect(log()?.config).toBe("");
});

test("a base that does not exist is an error", async () => {
  const files = [file("a.txt", [[1, "LEAK"]])];
  await expect(run(files, { base: MISSING })).rejects.toThrow(
    new GitError(`commit ${COMMIT} does not exist`),
  );
  expect(log()).toBeNull();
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
  await expect(run(files, { signal: AbortSignal.abort() })).rejects.toThrow(
    `${process.execPath} was stopped`,
  );
});
