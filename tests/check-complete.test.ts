// check from end to end on both fixture repositories, with all its checks and
// the real tools. No case uses the network.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { createTypescript } from "../src/adapters/typescript.js";
import { runCheck } from "../src/core/commands/check.js";
import { runRisk } from "../src/core/commands/risk.js";
import type { Extensions } from "../src/core/extensions/index.js";
import type { Report } from "../src/core/report/index.js";
import { PROFILES } from "../src/profiles/index.js";
import {
  createPythonRepo,
  createTypescriptRepo,
  skipTypescriptTest,
} from "./helpers/complete-repo.ts";
import {
  type FakeRegistry,
  startFakeRegistry,
} from "./helpers/fake-registry.ts";
import { type FixtureRepo, useCleanGitConfig } from "./helpers/fixture-repo.ts";
import { skipMarker } from "./helpers/markers.ts";

useCleanGitConfig();

/** What check may take, in milliseconds. */
const LIMIT = 120_000;
// Longer than the limit: the comparison fails, not the timeout of the test.
vi.setConfig({ testTimeout: 150_000 });

const ALL = "C01 C02 C03 C04 C05 C06 C07 C08 C09 C10 C26 C27".split(" ");
const IN_PYTHON = ALL.filter((id) => !["C02", "C04", "C05"].includes(id));

const REAL: Extensions = { adapters: ADAPTERS, profiles: PROFILES };

function withRegistry({ url }: FakeRegistry): Extensions {
  return {
    adapters: [createTypescript({ registry: url })],
    profiles: PROFILES,
  };
}

/** The report of check, which has to arrive within the limit. */
async function timedCheck(
  repo: FixtureRepo,
  extensions: Extensions,
): Promise<Report> {
  const start = performance.now();
  const report = await runCheck({ cwd: repo.dir, base: null, extensions });
  expect(performance.now() - start).toBeLessThan(LIMIT);
  return report;
}

/** Commits a comment at the end of that file. */
function addNote(repo: FixtureRepo, path: string, note: string): void {
  const text = readFileSync(join(repo.dir, path), "utf8");
  repo.writeFile(path, `${text}${note}\n`);
  repo.commit("feat(add): add a note");
}

/** The status of each check that ran, in order. */
const statuses = (report: Report): string[] =>
  report.checks.map(({ id, status }) => `${id} ${status}`);

/** Every one of those checks passes, except the one that fails. */
const expected = (ids: string[], failing?: string): string[] =>
  ids.map((id) => `${id} ${id === failing ? "fail" : "pass"}`);

test("a clean change to the TypeScript repository passes every check", async () => {
  const repo = createTypescriptRepo();
  addNote(repo, "add.ts", "// A note.");
  const registry = await startFakeRegistry();
  const extensions = withRegistry(registry);

  const report = await timedCheck(repo, extensions);
  expect(statuses(report)).toEqual(expected(ALL));
  expect(report).toMatchObject({
    result: "pass",
    config: "base",
    risk: { level: 1 },
    notApplicable: [],
    findings: [],
  });
  expect(registry.requests).toEqual([]);

  const risk = await runRisk({ cwd: repo.dir, base: null, extensions });
  expect(risk).toMatchObject({ error: null, risk: { level: 1 } });
});

test("a skipped test in the TypeScript repository is blocked by C07 alone", async () => {
  const repo = createTypescriptRepo();
  skipTypescriptTest(repo);
  const registry = await startFakeRegistry();

  const report = await timedCheck(repo, withRegistry(registry));
  expect(statuses(report)).toEqual(expected(ALL, "C07"));
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C07", rule: "test-skipped", file: "add.test.ts", line: 4 },
  ]);
  expect(registry.requests).toEqual([]);
});

test("a clean change to the Python repository passes the checks that apply", async () => {
  const repo = createPythonRepo();
  addNote(repo, "add.py", "# A note.");

  const report = await timedCheck(repo, REAL);
  expect(statuses(report)).toEqual(expected(IN_PYTHON));
  expect(report).toMatchObject({
    result: "pass",
    risk: { level: 1 },
    notApplicable: ["C02", "C04", "C05"],
    findings: [],
  });

  const risk = await runRisk({ cwd: repo.dir, base: null, extensions: REAL });
  expect(risk).toMatchObject({ error: null, risk: { level: 1 } });
});

test("a skipped test in the Python repository is blocked by C07 alone", async () => {
  const repo = createPythonRepo();
  const path = "test_add.py";
  const text = readFileSync(join(repo.dir, path), "utf8");
  const skip = `    @unittest${skipMarker()}"later")\n`;
  repo.writeFile(path, text.replace("    def test_", `${skip}    def test_`));
  repo.commit("test(add): skip a test");

  const report = await timedCheck(repo, REAL);
  expect(statuses(report)).toEqual(expected(IN_PYTHON, "C07"));
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C07", rule: "test-skipped", file: path, line: 7 },
  ]);
});
