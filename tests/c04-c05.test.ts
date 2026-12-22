import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import {
  type Check,
  type CheckContext,
  lint,
  runChecks,
  types,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { parseConfig } from "../src/core/config/index.js";
import type { Report } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// The cases that run check start Git and ESLint or tsc, the real ones.
vi.setConfig({ testTimeout: 30_000 });

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";
const MODULES = join(import.meta.dirname, "..", "node_modules");

// The tools this repository has installed, by their path: the commands
// depend neither on PATH nor on npx.
const LINT = [
  process.execPath,
  join(MODULES, "eslint", "bin", "eslint.js"),
  "--no-config-lookup",
  "--rule",
  "no-empty: error",
  "guard.js",
];
const TYPECHECK = [
  process.execPath,
  join(MODULES, "typescript", "bin", "tsc"),
  "--noEmit",
];

const guard = (body: string): string =>
  `export function guard(run) {\n  try {\n    run();\n  } catch {${body}}\n}\n`;
const EMPTY = guard("\n  ");
const FULL = guard("\n    console.log(1);\n  ");

const ADD =
  "export function add(a: number, b: number): number {\n  return a + b;\n}\n";

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

/**
 * A copy of the fixture whose base has that configuration, and those checks
 * and C09 as the only ones that apply, and that guard.js, on a branch named
 * work.
 */
function createRepo(
  config: object,
  applicable: string[],
  baseGuard: string,
): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      checks: {
        notApplicable: OTHER_CHECKS.filter((id) => !applicable.includes(id)),
      },
      ...config,
    }),
  );
  repo.writeFile("guard.js", baseGuard);
  repo.commit("Add the configuration and the guard");
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

/** The report of check on a change that leaves that file with that content. */
function check(
  repo: FixtureRepo,
  path: string,
  content: string,
): Promise<Report> {
  repo.writeFile(path, content);
  repo.commit("Change a file");
  return runCheck({ cwd: repo.dir, base: null });
}

const run = (report: Report, id: string): unknown =>
  report.checks.find((entry) => entry.id === id);

function finding(command: string, rule: string, line: string[]): object {
  return {
    check: rule === "lint-failed" ? "C04" : "C05",
    effect: "block",
    file: null,
    line: null,
    rule,
    message: `The ${command} command ended with code ${rule === "lint-failed" ? "1" : "2"}.`,
    fix: `Run \`${line.join(" ")}\`, fix what it reports and run check again.`,
    patch: null,
  };
}

test.each([
  ["C04", "lint", lint],
  ["C05", "types", types],
] as [string, string, Check][])(
  "%s is the %s check: it blocks at levels 1 to 3 and does not run at level 0",
  async (id, name, check) => {
    const result = parseConfig(
      JSON.stringify({
        branches: { production: "main" },
        commands: {
          lint: [process.execPath, "-e", "0"],
          typecheck: [process.execPath, "-e", "0"],
        },
      }),
    );
    if (!result.ok) {
      throw new Error("the configuration is not valid");
    }
    const context: CheckContext = {
      root: process.cwd(),
      base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
      config: result.config,
      change: { files: [] },
    };

    expect(await runChecks([check], context, 0)).toEqual([]);
    for (const level of [1, 2, 3] as const) {
      expect(await runChecks([check], context, level)).toEqual([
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
    expect(check.timeoutMs).toBe(120_000);
  },
);

test("C04 blocks a change that adds an empty catch", async () => {
  const repo = createRepo({ commands: { lint: LINT } }, ["C04"], FULL);
  const report = await check(
    repo,
    "guard.js",
    `${FULL}\n${EMPTY.replace("guard", "other")}`,
  );

  expect(report.result).toBe("blocked");
  expect(run(report, "C04")).toEqual({
    id: "C04",
    name: "lint",
    effect: "block",
    status: "fail",
    message: null,
    output: expect.stringMatching(/guard\.js[^]*no-empty/u) as unknown,
  });
  expect(report.findings).toEqual([finding("lint", "lint-failed", LINT)]);
});

test("C04 lets a change with a full catch pass", async () => {
  const repo = createRepo({ commands: { lint: LINT } }, ["C04"], FULL);
  const report = await check(
    repo,
    "guard.js",
    `${FULL}\n${FULL.replace("guard", "other")}`,
  );

  expect(report.result).toBe("pass");
  expect(run(report, "C04")).toMatchObject({ status: "pass", output: null });
});

test("C04 blocks a change that empties a block by deleting its only line", async () => {
  const repo = createRepo({ commands: { lint: LINT } }, ["C04"], FULL);
  const report = await check(repo, "guard.js", EMPTY);

  expect(repo.git("diff", "--numstat", "main", "HEAD")).toBe("0\t1\tguard.js");
  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([finding("lint", "lint-failed", LINT)]);
});

test("C05 blocks a change that assigns a text to a number", async () => {
  const repo = createRepo({ commands: { typecheck: TYPECHECK } }, ["C05"], "");
  const report = await check(
    repo,
    "add.ts",
    `${ADD}export const wrong: number = "text";\n`,
  );

  expect(report.result).toBe("blocked");
  expect(run(report, "C05")).toEqual({
    id: "C05",
    name: "types",
    effect: "block",
    status: "fail",
    message: null,
    output: expect.stringContaining("add.ts") as unknown,
  });
  expect(report.findings).toEqual([
    finding("typecheck", "types-failed", TYPECHECK),
  ]);
});

test("C05 lets a change with the right types pass", async () => {
  const repo = createRepo({ commands: { typecheck: TYPECHECK } }, ["C05"], "");
  const report = await check(
    repo,
    "add.ts",
    `${ADD}export const right: number = 1;\n`,
  );

  expect(report.result).toBe("pass");
  expect(run(report, "C05")).toMatchObject({ status: "pass", output: null });
});

test("with no command declared, C04 and C05 could not look", async () => {
  const repo = createRepo(
    { paths: { source: ["**/*.ts"] } },
    ["C04", "C05"],
    "",
  );
  const report = await check(repo, "add.ts", `${ADD}// A note.\n`);

  expect(report).toMatchObject({ result: "incomplete", risk: { level: 1 } });
  expect(run(report, "C04")).toMatchObject({
    status: "not-covered",
    message: "no lint command is declared",
  });
  expect(run(report, "C05")).toMatchObject({
    status: "not-covered",
    message: "no typecheck command is declared",
  });
});
