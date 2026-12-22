import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import {
  affectedTests,
  type CheckContext,
  CommandError,
  runChecks,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { parseConfig } from "../src/core/config/index.js";
import type { FileChange } from "../src/core/git/index.js";
import type { Report } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// Every test starts a process.
vi.setConfig({ testTimeout: 15_000 });

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";
const MODULES = join(import.meta.dirname, "..", "node_modules");
const root = realpathSync(mkdtempSync(join(tmpdir(), "kletus-c06-")));

// Writes where it ran and the arguments it got to the file named first.
const RECORD =
  'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));';

let count = 0;
let log = "";

beforeEach(() => {
  count += 1;
  log = join(root, `${String(count)}.json`);
});

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The command that runs a script with this Node. */
function node(script: string, ...rest: string[]): string[] {
  return [process.execPath, "-e", script, ...rest];
}

/** A command that records its arguments and passes. */
function recorder(...rest: string[]): string[] {
  return node(RECORD, log, ...rest);
}

interface Commands {
  test?: string[] | null;
  testRelated?: string[] | null;
}

/** A context with that change; by default, both commands record what they got. */
function context(files: FileChange[], commands: Commands = {}): CheckContext {
  const declared = {
    test: recorder("all"),
    testRelated: recorder("related", "{files}"),
    ...commands,
  };
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      commands: Object.fromEntries(
        Object.entries(declared).filter(([, command]) => command !== null),
      ),
      paths: {
        source: ["**/*.ts"],
        tests: ["**/*.test.ts"],
        docs: ["**/*.txt"],
        manifests: ["package.json"],
        toolConfig: ["vitest.config.ts"],
        snapshots: ["snap.test.ts"],
      },
    }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return {
    root,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: result.config,
    change: { files },
  };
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

const renamed = (path: string, oldPath: string): FileChange =>
  file(path, { status: "renamed", oldPath });

const deleted = (path: string): FileChange => file(path, { status: "deleted" });

function runIt(files: FileChange[], commands: Commands = {}) {
  return affectedTests.run(
    context(files, commands),
    new AbortController().signal,
  );
}

/** What the command that ran got; null when none ran. */
function ran(): string[] | null {
  if (!existsSync(log)) return null;
  const { cwd, args } = JSON.parse(readFileSync(log, "utf8")) as {
    cwd: string;
    args: string[];
  };
  expect(cwd).toBe(root);
  return args;
}

function finding(command: string[], code: number): unknown {
  return {
    file: null,
    line: null,
    rule: "tests-failed",
    message: `The tests ended with code ${String(code)}.`,
    fix: `Run \`${command.join(" ")}\`, fix what it reports and run check again.`,
    patch: null,
  };
}

const A = file("src/a.ts");
const DOC = file("docs/guide.md");
const RELATED_A = ["related", "src/a.ts"];

test("C06 is the affected tests check: it blocks at levels 1 to 3 and does not run at level 0", async () => {
  const quiet = context([], { test: node("0"), testRelated: node("0") });

  expect(await runChecks([affectedTests], quiet, 0)).toEqual([]);
  for (const level of [1, 2, 3] as const) {
    expect(await runChecks([affectedTests], quiet, level)).toEqual([
      {
        id: "C06",
        name: "affected-tests",
        effect: "block",
        status: "pass",
        message: null,
        output: null,
        findings: [],
      },
    ]);
  }
  expect(affectedTests.timeoutMs).toBe(300_000);
});

test.each<[string, FileChange[], string[]]>([
  [
    "source and a test",
    [A, file("a.test.ts")],
    ["related", "src/a.ts", "a.test.ts"],
  ],
  ["documentation next to source", [A, file("README.md")], RELATED_A],
  ["a file of paths.docs", [A, file("notes.txt")], RELATED_A],
  ["renamed documentation", [A, renamed("b.md", "a.md")], RELATED_A],
  ["deleted documentation", [A, deleted("a.md")], RELATED_A],
  ["an added source file", [file("src/a.ts", { status: "added" })], RELATED_A],
])("with %s it runs the related tests", async (_name, files, expected) => {
  expect(await runIt(files)).toEqual({ status: "pass" });
  expect(ran()).toEqual(expected);
});

test.each<[string, FileChange[], Commands?]>([
  ["no command for the related tests", [A], { testRelated: null }],
  ["only documentation and no such command", [DOC], { testRelated: null }],
  ["a manifest", [A, file("package.json")]],
  ["a file in no group", [A, file("data.json")]],
  ["a file in no group, after one that is known", [A, file("b.bin"), A]],
  ["source that is also tool configuration", [file("vitest.config.ts")]],
  ["a test that is also a snapshot", [file("snap.test.ts")]],
  ["deleted source", [deleted("src/a.ts")]],
  ["a deleted test", [A, deleted("a.test.ts")]],
  ["renamed source", [renamed("src/b.ts", "src/a.ts")]],
  ["source renamed to documentation", [renamed("a.md", "src/a.ts")]],
  ["documentation renamed to source", [renamed("src/a.ts", "a.md")]],
  ["a file renamed from a path in no group", [renamed("a.md", "data.json")]],
])("with %s it runs the whole suite", async (_name, files, commands) => {
  expect(await runIt(files, commands)).toEqual({ status: "pass" });
  expect(ran()).toEqual(["all"]);
});

/** Source files that make the command of the related tests that many bytes long. */
function filesFor(bytes: number): FileChange[] {
  const fixed = [...recorder("related"), "ñ.ts"];
  const used = fixed.reduce(
    (sum, item) => sum + Buffer.byteLength(item) + 1,
    0,
  );
  const names = Array.from(
    { length: 2000 },
    (_, index) => `${String(index).padStart(37, "0")}.ts`,
  );
  // One more name takes the bytes that are left, with the one that ends it.
  const last = "x".repeat(bytes - used - names.length * 41 - 4) + ".ts";
  return ["ñ.ts", ...names, last].map((name) => file(name));
}

test("a command line of 100,000 bytes still runs the related tests", async () => {
  const files = filesFor(100_000);

  expect(await runIt(files)).toEqual({ status: "pass" });
  expect(ran()).toEqual(["related", ...files.map(({ path }) => path)]);
});

test("a command line of 100,001 bytes runs the whole suite", async () => {
  expect(await runIt(filesFor(100_001))).toEqual({ status: "pass" });
  expect(ran()).toEqual(["all"]);
});

test.each([
  [2000, "related"],
  [3000, "all"],
])("with %i files of 40 characters it runs %s", async (length, expected) => {
  const files = Array.from({ length }, (_, index) =>
    file(`${String(index).padStart(37, "0")}.ts`),
  );

  expect(await runIt(files)).toEqual({ status: "pass" });
  expect(ran()?.[0]).toBe(expected);
  expect(ran()).toHaveLength(expected === "all" ? 1 : 2001);
});

test("with no file to pass it passes and runs nothing", async () => {
  expect(await runIt([DOC])).toEqual({ status: "pass" });
  expect(ran()).toBeNull();
});

test.each<[string, FileChange[], Commands]>([
  ["a file in no group", [file("data.json")], { test: null }],
  ["no command at all", [A], { test: null, testRelated: null }],
])(
  "when the whole suite is needed and has no command, it could not look: %s",
  async (_name, files, commands) => {
    expect(await runIt(files, commands)).toEqual({
      status: "not-covered",
      message: "no test command is declared",
    });
    expect(ran()).toBeNull();
  },
);

test("the related tests run without a command for the whole suite", async () => {
  expect(await runIt([A], { test: null })).toEqual({ status: "pass" });
  expect(ran()).toEqual(RELATED_A);
});

test("related tests that fail block, with the last lines the command wrote", async () => {
  const script =
    "for (let n = 1; n <= 150; n += 1) console.log(`line ${n}`); process.exit(1);";
  const outcome = await runIt([A], {
    testRelated: node(script, "{files}"),
  });

  expect(outcome).toStrictEqual({
    status: "fail",
    findings: [finding(node(script, "src/a.ts"), 1)],
    output: Array.from(
      { length: 100 },
      (_, n) => `line ${String(n + 51)}`,
    ).join("\n"),
  });
});

test("a whole suite that fails blocks, and names its command and its code", async () => {
  const command = node("console.error('broken'); process.exit(3);");
  const outcome = await runIt([deleted("src/a.ts")], { test: command });

  expect(outcome).toStrictEqual({
    status: "fail",
    findings: [finding(command, 3)],
    output: "broken",
  });
});

test("a command that fails without writing leaves no output", async () => {
  const command = node("process.exit(2);");

  expect(await runIt([A], { testRelated: command })).toStrictEqual({
    status: "fail",
    findings: [finding(command, 2)],
  });
});

test("aborting the signal stops the command", async () => {
  const controller = new AbortController();
  const waiting = affectedTests.run(
    context([A], { testRelated: node("setTimeout(() => {}, 60_000);") }),
    controller.signal,
  );
  setTimeout(() => {
    controller.abort();
  }, 200);

  await expect(waiting).rejects.toThrow(CommandError);
});

// The cases below start Git and Vitest, the real ones.
const REAL = { timeout: 60_000 };
const VITEST = 'import { expect, test } from "vitest";\n';

function testOf(name: string, module: string, expected: number): string {
  return `${VITEST}import { value } from "./${module}";\ntest("${name}", () => {\n  expect(value).toBe(${String(expected)});\n});\n`;
}

/**
 * A copy of the fixture with the typescript adapter, Vitest in its
 * package.json and the modules of this repository, where C06 and C09 are
 * the only checks that apply, on a branch named work. b.test.ts fails on
 * purpose: it tells which tests ran.
 */
function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      adapter: "typescript",
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C06") },
    }),
  );
  repo.writeFile(
    "package.json",
    JSON.stringify({ devDependencies: { vitest: "5.1.2" } }),
  );
  repo.writeFile("package-lock.json", "{}\n");
  // Without a slash: the modules are a link, not a folder.
  repo.writeFile(".gitignore", "node_modules\n");
  for (const name of ["a", "b", "-c"]) {
    repo.writeFile(`${name}.ts`, "export const value = 1;\n");
  }
  repo.writeFile("a.test.ts", testOf("a", "a.ts", 1));
  repo.writeFile("b.test.ts", testOf("b", "b.ts", 2));
  repo.writeFile("c.test.ts", testOf("c", "-c.ts", 1));
  symlinkSync(MODULES, join(repo.dir, "node_modules"));
  repo.commit("Add the configuration, the modules and the tests");
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

/** The report of check on a change that adds a comment to that file. */
function check(repo: FixtureRepo, path: string): Promise<Report> {
  repo.writeFile(path, "export const value = 1;\n// A note.\n");
  repo.commit("Change a file");
  return runCheck({
    cwd: repo.dir,
    base: null,
    extensions: { adapters: ADAPTERS, profiles: [] },
  });
}

const c06 = (report: Report): unknown =>
  report.checks.find((entry) => entry.id === "C06");

test("a change to a file runs only its tests, with Vitest", REAL, async () => {
  const report = await check(createRepo(), "a.ts");

  expect(report).toMatchObject({ result: "pass", risk: { level: 1 } });
  expect(c06(report)).toMatchObject({ status: "pass", output: null });
});

test(
  "a change to a file whose test fails is blocked, with Vitest",
  REAL,
  async () => {
    const report = await check(createRepo(), "b.ts");

    expect(report.result).toBe("blocked");
    expect(c06(report)).toMatchObject({
      status: "fail",
      output: expect.stringContaining("b.test.ts") as unknown,
    });
    expect(report.findings).toMatchObject([
      {
        check: "C06",
        rule: "tests-failed",
        message: "The tests ended with code 1.",
      },
    ]);
  },
);

test(
  "a file that starts with a hyphen runs its test, with Vitest",
  REAL,
  async () => {
    const report = await check(createRepo(), "-c.ts");

    expect(report.result).toBe("pass");
    expect(c06(report)).toMatchObject({ status: "pass" });
  },
);
