import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ADAPTERS } from "../../src/adapters/index.js";
import { type Config, parseConfig } from "../../src/core/config/index.js";
import { applyExtensions } from "../../src/core/extensions/index.js";
import type { FileChange } from "../../src/core/git/index.js";
import { assessRisk } from "../../src/core/risk/index.js";
import { PROFILES } from "../../src/profiles/index.js";

const ROOT_URL = new URL("../../", import.meta.url);
const EXTENSIONS = { adapters: ADAPTERS, profiles: PROFILES };

/** The pattern of each protected path, and a file of the repository in it. */
const PROTECTED = [
  [".github/**", ".github/dependabot.yml"],
  ["AGENTS.md", "AGENTS.md"],
  ["eslint.config.js", "eslint.config.js"],
  ["eslint.boundaries.js", "eslint.boundaries.js"],
  ["tsconfig.json", "tsconfig.json"],
  ["tsconfig.build.json", "tsconfig.build.json"],
  ["vitest.config.ts", "vitest.config.ts"],
  [".prettierrc.json", ".prettierrc.json"],
  ["package.json", "package.json"],
  ["package-lock.json", "package-lock.json"],
  [".npmrc", ".npmrc"],
  [".nvmrc", ".nvmrc"],
  [".gitleaks.toml", ".gitleaks.toml"],
  ["scripts/**", "scripts/check-private-names.ts"],
  ["LICENSE", "LICENSE"],
  ["SECURITY.md", "SECURITY.md"],
  ["tests/guards/**", "tests/guards/guards.test.ts"],
  ["kletus.json", "kletus.json"],
] as const;

function read(path: string): string {
  return readFileSync(new URL(path, ROOT_URL), "utf8");
}

/** What kletus.json declares, with the names of the adapters that exist. */
function declared(): Config {
  const result = parseConfig(read("kletus.json"), {
    adapters: ADAPTERS.map((adapter) => adapter.name),
    profiles: PROFILES.map((profile) => profile.name),
  });
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.config;
}

/** The level of a change to one file, with the adapter applied. */
function risk(path: string): unknown {
  // The lists of paths of the adapter do not depend on what it reads.
  const config = applyExtensions(declared(), EXTENSIONS, () => null);
  const file: FileChange = {
    path,
    oldPath: null,
    status: "modified",
    binary: false,
    added: [],
    deleted: 0,
  };
  return assessRisk({ files: [file] }, config);
}

test("the configuration of this repository is valid and is the expected one", () => {
  expect(declared()).toEqual({
    branches: { production: "main", staging: null, exempt: ["dependabot/**"] },
    commands: {
      format: null,
      lint: null,
      typecheck: null,
      test: null,
      build: null,
      testRelated: null,
      integration: null,
      databaseReady: null,
    },
    paths: {
      tests: [],
      manifests: [],
      lockfiles: [],
      generated: [],
      tasks: [],
      docs: [],
      source: [],
      migrations: [],
      toolConfig: [],
      snapshots: [],
    },
    limits: { changedLines: 600, dependencyAge: 7 },
    risk: { level2: [], level3: PROTECTED.map(([pattern]) => pattern) },
    checks: { notApplicable: ["C03", "C14"] },
    markers: {
      testCase: [],
      testSkip: [],
      assertion: [],
      suppression: [],
      typeCast: [],
    },
    adapter: "typescript",
    profiles: {},
  });
});

test("the paths of level 3 are the ones that have an owner", () => {
  const owned = read(".github/CODEOWNERS")
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim().split(/\s+/)[0] ?? "")
    .filter((path) => path !== "")
    .map((path) => path.replace(/^\//, ""))
    .map((path) => (path.endsWith("/") ? `${path}**` : path));

  expect(declared().risk.level3).toEqual(owned);
});

test.each(PROTECTED)("%s is declared as level 3: %s", (_pattern, path) => {
  expect(existsSync(new URL(path, ROOT_URL))).toBe(true);
  expect(risk(path)).toMatchObject({
    level: 3,
    signals: expect.arrayContaining([
      { name: "declared-level-3", level: 3, files: [path] },
    ]) as unknown,
  });
});

test("the adapter tells the code of this repository from its tests", () => {
  expect(risk("src/core/glob.ts")).toEqual({
    level: 1,
    signals: [{ name: "code", level: 1, files: [] }],
  });
  expect(risk("tests/glob.test.ts")).toEqual({
    level: 2,
    signals: [
      {
        name: "existing-test-changed",
        level: 2,
        files: ["tests/glob.test.ts"],
      },
    ],
  });
});
