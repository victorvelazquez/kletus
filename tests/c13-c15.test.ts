import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import {
  affectedTests,
  build,
  type Check,
  type CheckContext,
  runChecks,
  testSuite,
} from "../src/core/checks/index.js";
import { parseConfig } from "../src/core/config/index.js";

// Every test starts a process.
vi.setConfig({ testTimeout: 15_000 });

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";
const root = realpathSync(mkdtempSync(join(tmpdir(), "kletus-suite-")));

let count = 0;
let log = "";

beforeEach(() => {
  count += 1;
  log = join(root, `${String(count)}.log`);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A command that adds a line to the log and then runs that script. */
function logged(line: string, script = ""): string[] {
  const append = `require("node:fs").appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(`${line}\n`)});`;
  return [process.execPath, "-e", `${append} ${script}`];
}

/** What ran, in order. */
function ran(): string[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").trimEnd().split("\n");
}

/** A context whose change is that file, with those commands. */
function context(path: string, commands: object): CheckContext {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      paths: { source: ["**/*.ts"] },
      commands,
    }),
  );
  if (!result.ok) throw new Error("the configuration is not valid");
  return {
    root,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: result.config,
    change: {
      files: [
        {
          path,
          oldPath: null,
          status: "modified",
          binary: false,
          added: [],
          deleted: 0,
        },
      ],
    },
  };
}

/** A file of no group makes C06 run the whole suite; source does not. */
const NEEDS_ALL = "data.json";
const SOURCE = "a.ts";

test.each<[string, string, Check, string]>([
  ["C13", "test-suite", testSuite, "test"],
  ["C15", "build", build, "build"],
])(
  "%s is the %s check: it blocks at levels 2 and 3 and does not run below",
  async (id, name, check, command) => {
    const quiet = (): CheckContext =>
      context(SOURCE, { [command]: logged(command) });
    expect(await runChecks([check], quiet(), 0)).toEqual([]);
    expect(await runChecks([check], quiet(), 1)).toEqual([]);
    expect(ran()).toEqual([]);
    for (const level of [2, 3] as const) {
      expect(await runChecks([check], quiet(), level)).toEqual([
        {
          id,
          name,
          effect: "block",
          status: "pass",
          message: null,
          output: null,
          findings: [],
        },
      ]);
    }
    expect(ran()).toEqual([command, command]);
    expect(check.timeoutMs).toBe(300_000);
    expect(check.runsCode).toBe(true);
  },
);

test.each<[string, Check, string, string, string]>([
  ["C13", testSuite, "test", "suite-failed", "The whole suite"],
  ["C15", build, "build", "build-failed", "The build command"],
])(
  "%s blocks when its command fails, with what it wrote",
  async (_id, check, name, rule, what) => {
    const command = logged(name, 'console.log("bad"); process.exitCode = 3;');
    const outcome = await check.run(
      context(SOURCE, { [name]: command }),
      new AbortController().signal,
    );
    expect(outcome).toStrictEqual({
      status: "fail",
      findings: [
        {
          file: null,
          line: null,
          rule,
          message: `${what} ended with code 3.`,
          fix: `Run \`${command.join(" ")}\`, fix what it reports and try again.`,
          patch: null,
        },
      ],
      output: "bad",
    });
  },
);

test("without its command, neither of them could look", async () => {
  const runs = await runChecks([testSuite, build], context(SOURCE, {}), 2);
  expect(runs).toMatchObject([
    { status: "not-covered", message: "no test command is declared" },
    { status: "not-covered", message: "no build command is declared" },
  ]);
});

const BOTH = [affectedTests, testSuite];

test.each([
  [NEEDS_ALL, ["suite"]],
  [SOURCE, ["related", "suite"]],
])("with a change to %s, C06 and C13 run %j", async (path, expected) => {
  const commands = {
    test: logged("suite"),
    testRelated: logged("related", "// {files}"),
  };
  const runs = await runChecks(BOTH, context(path, commands), 2);
  expect(runs.map(({ status }) => status)).toEqual(["pass", "pass"]);
  expect(ran()).toEqual(expected);
});

test("another change runs the suite again", async () => {
  const commands = { test: logged("suite") };
  await runChecks(BOTH, context(SOURCE, commands), 2);
  await runChecks(BOTH, context(SOURCE, commands), 2);
  expect(ran()).toEqual(["suite", "suite"]);
});

test("a suite that fails fails both, and runs once", async () => {
  const commands = { test: logged("suite", "process.exitCode = 1;") };
  const runs = await runChecks(BOTH, context(NEEDS_ALL, commands), 2);
  expect(
    runs.map(({ status, findings }) => [status, findings.map((f) => f.rule)]),
  ).toEqual([
    ["fail", ["tests-failed"]],
    ["fail", ["suite-failed"]],
  ]);
  expect(ran()).toEqual(["suite"]);
});

test("a suite that C06 had to stop is an error of C13 too, at once", async () => {
  const commands = { test: logged("suite", "setInterval(() => {}, 1000);") };
  const short = { ...affectedTests, timeoutMs: 1500 };
  const start = performance.now();
  const runs = await runChecks(
    [short, testSuite],
    context(NEEDS_ALL, commands),
    2,
  );
  expect(performance.now() - start).toBeLessThan(5000);
  expect(runs).toMatchObject([
    { status: "error", message: "timed out after 1500 ms" },
    { status: "error", message: `${process.execPath} was stopped` },
  ]);
  expect(ran()).toEqual(["suite"]);
});

test("a suite that C13 started stops when C13 is stopped", async () => {
  // Without the signal, the suite ends well after three seconds.
  const commands = { test: logged("suite", "setTimeout(() => {}, 3000);") };
  const controller = new AbortController();
  const outcome = testSuite.run(context(SOURCE, commands), controller.signal);
  const stopped = expect(outcome).rejects.toThrow(
    `${process.execPath} was stopped`,
  );
  await vi.waitFor(() => {
    expect(ran()).toEqual(["suite"]);
  });
  const start = performance.now();
  controller.abort();
  await stopped;
  expect(performance.now() - start).toBeLessThan(1500);
});
