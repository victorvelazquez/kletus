// C10 inside the check command, with the real adapter and a stand-in for the
// registry: no test uses the network.

import { afterEach, expect, test } from "vitest";
import { createTypescript } from "../src/adapters/typescript.js";
import { runCheck } from "../src/core/commands/check.js";
import type { Report } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  ADVISORIES_PATH,
  type Answer,
  type FakeRegistry,
  startFakeRegistry,
} from "./helpers/fake-registry.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const OLD_DATE = "2018-04-09T01:10:45.796Z";
const DAY_MS = 86_400_000;
const ADVISORY = "https://github.com/advisories/GHSA-35jh-r3h4-6jhm";

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

function config(adapter: string): string {
  return JSON.stringify({
    branches: { production: "main" },
    adapter,
    checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C10") },
  });
}

/** Writes both files, as npm does. A null version leaves the lockfile as is. */
function writeDependencies(
  repo: FixtureRepo,
  dependencies: Record<string, string>,
  version: string | null = null,
): void {
  const root = { name: "sample", version: "1.0.0", dependencies };
  repo.writeFile("package.json", JSON.stringify(root));
  if (version === null) return;
  const packages = Object.fromEntries(
    Object.keys(dependencies).map((name) => [
      `node_modules/${name}`,
      {
        version,
        resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
      },
    ]),
  );
  repo.writeFile(
    "package-lock.json",
    JSON.stringify({ lockfileVersion: 3, packages: { "": root, ...packages } }),
  );
}

/** A repository without dependencies, on a branch of its own. */
function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile("kletus.json", config("typescript"));
  writeDependencies(repo, {}, "1.0.0");
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

function check(repo: FixtureRepo, { url }: FakeRegistry): Promise<Report> {
  return runCheck({
    cwd: repo.dir,
    base: null,
    extensions: {
      adapters: [createTypescript({ registry: url })],
      profiles: [],
    },
  });
}

/** `good-pkg`, with the version 1.2.0 published on that date. */
function goodPackage(published: string): Record<string, Answer> {
  return {
    "good-pkg": {
      body: { versions: { "1.2.0": {} }, time: { "1.2.0": published } },
    },
  };
}

test("check blocks a dependency that does not exist", async () => {
  const repo = createRepo();
  writeDependencies(repo, { "ghost-pkg": "1.0.0" });

  const report = await check(repo, await startFakeRegistry());
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C10", rule: "dependency-not-found", file: "package.json" },
  ]);
});

test("check lets a healthy dependency pass", async () => {
  const repo = createRepo();
  writeDependencies(repo, { "good-pkg": "^1.0.0" }, "1.2.0");

  const registry = await startFakeRegistry(goodPackage(OLD_DATE));
  const report = await check(repo, registry);
  expect(report.result).toBe("pass");
  expect(report.checks).toMatchObject([
    { id: "C09", status: "pass" },
    { id: "C10", status: "pass" },
  ]);
  expect(registry.requests).toEqual([
    "GET /good-pkg",
    `POST ${ADVISORIES_PATH} {"good-pkg":["1.2.0"]}`,
  ]);
});

test("check blocks a version published yesterday", async () => {
  const repo = createRepo();
  writeDependencies(repo, { "good-pkg": "^1.0.0" }, "1.2.0");

  // The command has no clock to set: this is the real one.
  const yesterday = new Date(Date.now() - DAY_MS).toISOString();
  const registry = await startFakeRegistry(goodPackage(yesterday));
  const report = await check(repo, registry);
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C10", rule: "dependency-too-new", file: "package.json" },
  ]);
});

test("check blocks a version with a known vulnerability", async () => {
  const repo = createRepo();
  writeDependencies(repo, { "good-pkg": "^1.0.0" }, "1.2.0");

  const registry = await startFakeRegistry(goodPackage(OLD_DATE), {
    "good-pkg": { body: { "good-pkg": [{ id: 1, url: ADVISORY }] } },
  });
  const report = await check(repo, registry);
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C10", rule: "dependency-vulnerable", file: "package.json" },
  ]);
  expect(report.findings[0]?.message).toContain(ADVISORY);
});

test("without the registry a new dependency does not pass", async () => {
  const repo = createRepo();
  writeDependencies(repo, { "ghost-pkg": "1.0.0" });

  const registry = await startFakeRegistry();
  await registry.stop();
  const report = await check(repo, registry);
  expect(report.result).toBe("incomplete");
  expect(report.checks).toMatchObject([
    { id: "C09", status: "pass" },
    {
      id: "C10",
      status: "error",
      message: `could not reach the registry at ${registry.url}`,
    },
  ]);
});

test("without new dependencies the registry is not needed", async () => {
  const repo = createRepo();
  repo.writeFile("extra.ts", "export const one = 1;\n");

  const registry = await startFakeRegistry();
  await registry.stop();
  const report = await check(repo, registry);
  expect(report.result).toBe("pass");
  expect(report.checks).toMatchObject([
    { id: "C09", status: "pass" },
    { id: "C10", status: "pass" },
  ]);
});

test("a change cannot choose another adapter for itself", async () => {
  const repo = createRepo();
  repo.writeFile("kletus.json", config("generic"));
  writeDependencies(repo, { "ghost-pkg": "1.0.0" });

  const report = await check(repo, await startFakeRegistry());
  expect(report.config).toBe("base");
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C10", rule: "dependency-not-found" },
  ]);
});
