import { afterEach, expect, test } from "vitest";
import {
  type CheckContext,
  format,
  runChecks,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { parseConfig } from "../src/core/config/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

// Fails, naming the file, when a .txt file of the root has a line that ends
// with a space.
const FORMATTER = `import { readdirSync, readFileSync } from "node:fs";
for (const name of readdirSync(".")) {
  if (!name.endsWith(".txt")) continue;
  if (readFileSync(name, "utf8").split("\\n").some((line) => line.endsWith(" "))) {
    console.log(name);
    process.exitCode = 1;
  }
}
`;

const COMMAND = [process.execPath, "format.mjs"];

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

/**
 * A copy of the fixture whose base declares the formatter and only C02 and
 * C09 as applicable, on a branch that adds a.txt with that content.
 */
function createRepo(content: string): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile("format.mjs", FORMATTER);
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      commands: { format: COMMAND },
      paths: { docs: ["**/*.txt"] },
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C02") },
    }),
  );
  repo.commit("Add the configuration and the formatter");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("a.txt", content);
  repo.commit("Add a text file");
  return repo;
}

test.each([0, 1, 2, 3] as const)(
  "C02 is the format check, and it blocks at level %i",
  async (level) => {
    const result = parseConfig(
      JSON.stringify({
        branches: { production: "main" },
        commands: { format: [process.execPath, "-e", "0"] },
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

    expect(await runChecks([format], context, level)).toEqual([
      {
        id: "C02",
        name: "format",
        effect: "block",
        status: "pass",
        message: null,
        output: null,
        findings: [],
      },
    ]);
    expect(format.timeoutMs).toBeUndefined();
  },
);

test("check blocks a badly formatted change, also one that only touches documentation", async () => {
  const report = await runCheck({
    cwd: createRepo("one \ntwo\n").dir,
    base: null,
  });

  expect(report).toMatchObject({ result: "blocked", risk: { level: 0 } });
  expect(report.checks).toEqual([
    {
      id: "C02",
      name: "format",
      effect: "block",
      status: "fail",
      message: null,
      output: "a.txt",
    },
  ]);
  expect(report.findings).toEqual([
    {
      check: "C02",
      effect: "block",
      file: null,
      line: null,
      rule: "format-failed",
      message: "The format command ended with code 1.",
      fix: `Run \`${COMMAND.join(" ")}\`, fix what it reports and run check again.`,
      patch: null,
    },
  ]);
});

test("check lets a well formatted change pass", async () => {
  const report = await runCheck({
    cwd: createRepo("one\ntwo\n").dir,
    base: null,
  });

  expect(report).toMatchObject({ result: "pass", risk: { level: 0 } });
  expect(report.checks).toMatchObject([{ id: "C02", status: "pass" }]);
});
