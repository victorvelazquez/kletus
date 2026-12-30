import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import {
  type CheckContext,
  integration,
  runChecks,
} from "../src/core/checks/index.js";
import { runGate } from "../src/core/commands/gate.js";
import { parseConfig } from "../src/core/config/index.js";
import type { Report } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// Every test starts a process.
vi.setConfig({ testTimeout: 15_000 });

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";
const root = realpathSync(mkdtempSync(join(tmpdir(), "kletus-c14-")));

let count = 0;
let log = "";

beforeEach(() => {
  count += 1;
  log = join(root, `${String(count)}.log`);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A command that logs a line and its folder, and then runs that script. */
function logged(line: string, script = ""): string[] {
  const append = `require("node:fs").appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(line)} + " " + process.cwd() + "\\n");`;
  return [process.execPath, "-e", `${append} ${script}`];
}

/** What ran, in order; each one in the root. */
function ran(): string[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => line.replace(` ${root}`, ""));
}

function context(commands: object): CheckContext {
  const result = parseConfig(
    JSON.stringify({ branches: { production: "main" }, commands }),
  );
  if (!result.ok) throw new Error("the configuration is not valid");
  return {
    root,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: result.config,
    change: { files: [] },
  };
}

function runIt(commands: object) {
  return integration.run(context(commands), new AbortController().signal);
}

const FAILS = 'console.log("no answer"); process.exitCode = 1;';

test("C14 is the integration check: it blocks at levels 2 and 3 and does not run below", async () => {
  const commands = {
    databaseReady: logged("ready"),
    integration: logged("tests"),
  };
  expect(await runChecks([integration], context(commands), 0)).toEqual([]);
  expect(await runChecks([integration], context(commands), 1)).toEqual([]);
  expect(ran()).toEqual([]);
  for (const level of [2, 3] as const) {
    expect(await runChecks([integration], context(commands), level)).toEqual([
      {
        id: "C14",
        name: "integration",
        effect: "block",
        status: "pass",
        message: null,
        output: null,
        findings: [],
      },
    ]);
  }
  expect(ran()).toEqual(["ready", "tests", "ready", "tests"]);
  expect(integration.timeoutMs).toBe(300_000);
});

test("without a database it fails, and the tests do not run", async () => {
  const databaseReady = logged("ready", FAILS.replace("1", "2"));
  expect(
    await runIt({ databaseReady, integration: logged("tests") }),
  ).toStrictEqual({
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "database-unavailable",
        message:
          "The database is not there: the databaseReady command ended with code 2.",
        fix: `Start the database, until \`${databaseReady.join(" ")}\` ends with 0, and try again.`,
        patch: null,
      },
    ],
    output: "no answer",
  });
  expect(ran()).toEqual(["ready"]);
});

test("with a database, the code of the tests decides", async () => {
  const tests = logged("tests", FAILS);
  expect(
    await runIt({ databaseReady: logged("ready"), integration: tests }),
  ).toStrictEqual({
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "integration-failed",
        message: "The integration command ended with code 1.",
        fix: `Run \`${tests.join(" ")}\`, fix what it reports and try again.`,
        patch: null,
      },
    ],
    output: "no answer",
  });
});

test.each([
  ["databaseReady", ["integration"]],
  ["integration", ["databaseReady"]],
  ["databaseReady and no integration", []],
])("with no %s declared it could not look", async (names, declared) => {
  const commands = Object.fromEntries(
    declared.map((name) => [name, logged(name)]),
  );
  expect(await runIt(commands)).toEqual({
    status: "not-covered",
    message: `no ${names} command is declared`,
  });
  expect(ran()).toEqual([]);
});

const HANGS = "setInterval(() => {}, 1000);";

test.each<[string, object, string]>([
  [
    "databaseReady",
    { databaseReady: ["kletus-no-such-tool"] },
    "could not run",
  ],
  ["integration", { integration: ["kletus-no-such-tool"] }, "could not run"],
  [
    "databaseReady",
    { databaseReady: [process.execPath, "-e", HANGS] },
    "timed out after 1500 ms",
  ],
  [
    "integration",
    { integration: [process.execPath, "-e", HANGS] },
    "timed out after 1500 ms",
  ],
])("when %s cannot finish, it is an error: %j", async (_name, own, message) => {
  const commands = {
    databaseReady: logged("ready"),
    integration: logged("tests"),
    ...own,
  };
  const short = { ...integration, timeoutMs: 1500 };
  expect(await runChecks([short], context(commands), 2)).toMatchObject([
    { status: "error", message: expect.stringContaining(message) as unknown },
  ]);
  expect(ran()).not.toContain("tests");
});

test.each(["databaseReady", "integration"])(
  "aborting the signal stops the %s command",
  async (name) => {
    const controller = new AbortController();
    const pidFile = `${log}.pid`;
    const writePid = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`;
    const commands = {
      databaseReady: logged("ready"),
      integration: logged("tests"),
      [name]: logged(name, `${writePid} ${HANGS}`),
    };
    const waiting = integration.run(context(commands), controller.signal);
    const stopped = expect(waiting).rejects.toThrow("was stopped");
    const pid = await vi.waitFor(() => {
      const text = existsSync(pidFile) ? readFileSync(pidFile, "utf8") : "";
      expect(text).not.toBe("");
      return Number(text);
    }, 5000);
    controller.abort();
    await stopped;
    // Signal 0 sends nothing: it throws when the process is gone.
    await vi.waitFor(() => {
      expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    }, 5000);
    expect(ran()).not.toContain("tests");
  },
);

test("the gate passes with a database and blocks without it", async () => {
  // It answers whoever connects, as a database would.
  const server = createServer((socket) => socket.end("ready"));
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  onTestFinished(stop);
  const connect = [
    process.execPath,
    "-e",
    `require("node:net").connect(${String(port)}, "127.0.0.1").on("error", (error) => { console.error(error.code); process.exit(1); }).on("data", (data) => process.exit(String(data) === "ready" ? 0 : 2));`,
  ];

  const repo = createFixtureRepo("repo-ts");
  onTestFinished(() => {
    repo.cleanup();
  });
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      commands: { databaseReady: connect, integration: connect },
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C14") },
    }),
  );
  repo.commit("chore(repo): add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("added.txt", "line\n");
  repo.commit("feat(repo): add a line");
  const gate = (): Promise<Report> =>
    runGate({ cwd: repo.dir, base: "main", branch: "work" });

  expect(await gate()).toMatchObject({
    result: "pass",
    checks: [{ id: "C09" }, { id: "C14", status: "pass" }],
  });
  await stop();
  expect(await gate()).toMatchObject({
    result: "blocked",
    checks: [
      { id: "C09", status: "pass" },
      { id: "C14", status: "fail", output: "ECONNREFUSED" },
    ],
    findings: [{ check: "C14", rule: "database-unavailable" }],
  });
});
