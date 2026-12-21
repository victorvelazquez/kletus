import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runRisk } from "../src/core/commands/risk.js";
import { riskExitCode } from "../src/core/report/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const SOURCE = {
  branches: { production: "main" },
  paths: { source: ["**/*.ts"] },
};

const open: FixtureRepo[] = [];
const folders: string[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function writeConfig(repo: FixtureRepo, config: unknown): void {
  repo.writeFile("kletus.json", `${JSON.stringify(config)}\n`);
}

/**
 * A copy of the fixture on a branch named work. With a configuration, main
 * has one more commit that adds it as kletus.json.
 */
function createRepo(config?: unknown): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  if (config !== undefined) {
    writeConfig(repo, config);
    repo.commit("Add the configuration");
  }
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

test("shows the level of a change and the signal that decided it", async () => {
  const repo = createRepo(SOURCE);
  const main = repo.git("rev-parse", "main");
  repo.writeFile("add.ts", "export const one = 1;\n");
  repo.commit("Change the code");

  const result = await runRisk({ cwd: repo.dir, base: null });

  expect(result).toEqual({
    schema: 1,
    command: "risk",
    error: null,
    base: { ref: "main", commit: main, mergeBase: main },
    config: "base",
    risk: { level: 1, signals: [{ name: "code", level: 1, files: [] }] },
  });
  expect(riskExitCode(result)).toBe(0);
});

test("a change to the configuration of the gate is level 3", async () => {
  const repo = createRepo(SOURCE);
  writeConfig(repo, { ...SOURCE, limits: { changedLines: 9000 } });

  const result = await runRisk({ cwd: repo.dir, base: null });

  expect(result.risk).toEqual({
    level: 3,
    signals: [{ name: "gate-config", level: 3, files: ["kletus.json"] }],
  });
});

test("the risk paths are the ones the base declares", async () => {
  const repo = createRepo({ ...SOURCE, risk: { level3: ["add.ts"] } });
  writeConfig(repo, SOURCE);
  repo.writeFile("add.ts", "export const one = 1;\n");
  repo.commit("Take the path out and change the file");

  const result = await runRisk({ cwd: repo.dir, base: null });

  expect(result.config).toBe("base");
  expect(result.risk).toEqual({
    level: 3,
    signals: [
      { name: "declared-level-3", level: 3, files: ["add.ts"] },
      { name: "gate-config", level: 3, files: ["kletus.json"] },
    ],
  });
});

test("outside a repository, says that Git stopped it", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kletus-risk-"));
  folders.push(cwd);

  const result = await runRisk({ cwd, base: null });

  expect(result).toMatchObject({
    schema: 1,
    command: "risk",
    error: { kind: "git" },
    base: null,
    config: null,
    risk: null,
  });
  expect(riskExitCode(result)).toBe(2);
});

test("without a configuration, says that the configuration stopped it", async () => {
  const repo = createRepo();

  const result = await runRisk({ cwd: repo.dir, base: null });

  expect(result.error).toEqual({
    kind: "config",
    messages: ["kletus.json: not found in the working tree"],
  });
  expect(result.risk).toBeNull();
  expect(riskExitCode(result)).toBe(2);
});
