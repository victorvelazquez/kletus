import { expect, test } from "vitest";
import { CONFIG_KEYS, parseConfig } from "../src/core/config/index.js";
import type { ConfigProblem } from "../src/core/config/index.js";

const MINIMAL = '{ "branches": { "production": "main" } }';

function problemsOf(value: unknown): ConfigProblem[] {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const result = parseConfig(text);
  if (result.ok) {
    throw new Error("the configuration is valid");
  }
  return result.problems;
}

/** A valid file with one more section, or with another `branches`. */
function withSection(name: string, section: unknown): unknown {
  return { branches: { production: "main" }, [name]: section };
}

test.each([
  ["limit", { branches: { production: "main" }, limit: 1 }],
  ["limits.changedLine", withSection("limits", { changedLine: 1 })],
  ["commands.tests", withSection("commands", { tests: ["npm", "test"] })],
  ["paths.test", withSection("paths", { test: [] })],
  ["branches.main", { branches: { production: "main", main: "main" } }],
  ["risk.level4", withSection("risk", { level4: [] })],
  ["risk.nivel3", withSection("risk", { nivel3: [] })],
])("the unknown key %s is named", (key, value) => {
  expect(problemsOf(value)).toEqual([{ key, message: "unknown key" }]);
});

test("__proto__ in the file is an unknown key and nothing else", () => {
  const text = '{ "branches": { "production": "main" }, "__proto__": {} }';

  expect(problemsOf(text)).toEqual([
    { key: "__proto__", message: "unknown key" },
  ]);
});

test("a missing required section is named, not its keys", () => {
  expect(problemsOf({})).toEqual([{ key: "branches", message: "missing key" }]);
});

test("a missing required key is named", () => {
  expect(problemsOf({ branches: {} })).toEqual([
    { key: "branches.production", message: "missing key" },
  ]);
});

const INTEGER = "must be an integer greater than zero";
const COMMAND = "must be a list of strings with at least one item";
const COMMAND_ITEM = "must be a list of non-empty strings";
const PATTERNS = "must be a list of patterns";
const BRANCH = "must be a valid branch name";
const OBJECT = "must be an object";

test.each([
  ["limits.changedLines", '{ "changedLines": 0 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": -1 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": 1.5 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": "600" }', INTEGER],
  ["limits.changedLines", '{ "changedLines": 1e21 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": null }', INTEGER],
  ["commands.lint", '{ "lint": "npm run lint" }', COMMAND],
  ["commands.lint", '{ "lint": [] }', COMMAND],
  ["commands.lint", '{ "lint": null }', COMMAND],
  ["commands.lint", '{ "lint": ["npm", ""] }', COMMAND_ITEM],
  ["commands.lint", '{ "lint": ["npm", 1] }', COMMAND_ITEM],
  ["paths.tests", '{ "tests": "tests/**" }', PATTERNS],
  ["paths.tests", '{ "tests": [1] }', PATTERNS],
  ["paths.tests", '{ "tests": ["**.ts"] }', "has an invalid pattern: **.ts"],
  ["paths.toolConfig", '{ "toolConfig": "tsconfig.json" }', PATTERNS],
  [
    "paths.toolConfig",
    '{ "toolConfig": ["a**"] }',
    "has an invalid pattern: a**",
  ],
  ["risk.level3", '{ "level3": "deploy/**" }', PATTERNS],
  ["risk.level3", '{ "level3": ["a**"] }', "has an invalid pattern: a**"],
  ["risk", '"deploy/**"', OBJECT],
  ["branches.production", '{ "production": "" }', BRANCH],
  ["branches.production", '{ "production": "my branch" }', BRANCH],
  ["branches.production", '{ "production": "-main" }', BRANCH],
  ["branches.production", '{ "production": "main~1" }', BRANCH],
  ["branches.production", '{ "production": "a..b" }', BRANCH],
  ["branches.production", '{ "production": "main@{1}" }', BRANCH],
  ["branches.production", '{ "production": "a\\u0007b" }', BRANCH],
  ["branches.production", '{ "production": 1 }', BRANCH],
  ["branches.staging", '{ "production": "main", "staging": null }', BRANCH],
  ["limits", "1", OBJECT],
  ["commands", "[]", OBJECT],
  ["paths", '"tests/**"', OBJECT],
  ["branches", "null", OBJECT],
])("a wrong value names its key: %s as %s", (key, json, message) => {
  const section = key.split(".")[0] ?? "";
  const value = withSection(section, JSON.parse(json));

  expect(problemsOf(value)).toEqual([{ key, message }]);
});

test("each bad item of a list is a problem with the key of the list", () => {
  const value = {
    branches: { production: "main" },
    commands: { test: ["", "npm", 2] },
    paths: { tests: ["a//b", "tests/**", "!a"] },
  };

  expect(problemsOf(value)).toEqual([
    { key: "commands.test", message: COMMAND_ITEM },
    { key: "commands.test", message: COMMAND_ITEM },
    { key: "paths.tests", message: "has an invalid pattern: a//b" },
    { key: "paths.tests", message: "has an invalid pattern: !a" },
  ]);
});

test("the two branches cannot be the same", () => {
  const value = { branches: { production: "main", staging: "main" } };

  expect(problemsOf(value)).toEqual([
    {
      key: "branches.staging",
      message: "must be different from branches.production",
    },
  ]);
});

test("the list of keys is the one of the schema", () => {
  expect(CONFIG_KEYS).toEqual([
    "branches.production",
    "branches.staging",
    "commands.format",
    "commands.lint",
    "commands.typecheck",
    "commands.test",
    "commands.build",
    "paths.tests",
    "paths.manifests",
    "paths.lockfiles",
    "paths.generated",
    "paths.tasks",
    "paths.docs",
    "paths.source",
    "paths.migrations",
    "paths.toolConfig",
    "limits.changedLines",
    "risk.level2",
    "risk.level3",
  ]);
});

test("every problem comes out, sorted by key", () => {
  const value = {
    paths: { tests: "tests" },
    Zeta: 1,
    limits: { changedLines: 0, extra: 1 },
  };

  expect(problemsOf(value)).toEqual([
    { key: "Zeta", message: "unknown key" },
    { key: "branches", message: "missing key" },
    { key: "limits.changedLines", message: INTEGER },
    { key: "limits.extra", message: "unknown key" },
    { key: "paths.tests", message: PATTERNS },
  ]);
});

test.each(["", "{", '{ "branches": }', "{ branches: 1 }"])(
  "the text %j is not valid JSON",
  (text) => {
    expect(problemsOf(text)).toEqual([
      { key: "", message: "is not valid JSON" },
    ]);
  },
);

test.each(["[]", "null", "600", '"main"'])(
  "the text %s is not a JSON object",
  (text) => {
    expect(problemsOf(text)).toEqual([
      { key: "", message: "must be a JSON object" },
    ]);
  },
);

const MINIMAL_CONFIG = {
  branches: { production: "main", staging: null },
  commands: {
    format: null,
    lint: null,
    typecheck: null,
    test: null,
    build: null,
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
  },
  limits: { changedLines: 600 },
  risk: { level2: [], level3: [] },
};

test("the smallest file comes out with its default values", () => {
  expect(parseConfig(MINIMAL)).toEqual({ ok: true, config: MINIMAL_CONFIG });
});

test("two results do not share their default lists", () => {
  const first = parseConfig(MINIMAL);
  const second = parseConfig(MINIMAL);
  if (!first.ok || !second.ok) {
    throw new Error("the configuration is not valid");
  }

  first.config.paths.tests.push("tests/**");

  expect(second.config.paths.tests).toEqual([]);
});

test("a byte order mark at the start changes nothing", () => {
  expect(parseConfig(`\uFEFF${MINIMAL}`)).toEqual({
    ok: true,
    config: MINIMAL_CONFIG,
  });
});

test("the risk paths and the four newer path groups come out as declared", () => {
  const value = {
    branches: { production: "main" },
    paths: {
      docs: ["**/*.txt"],
      source: ["src/**"],
      migrations: ["db/**"],
      toolConfig: ["tsconfig.json"],
    },
    risk: { level2: ["packages/shared/**"], level3: ["deploy/**"] },
  };

  expect(parseConfig(JSON.stringify(value))).toEqual({
    ok: true,
    config: {
      ...MINIMAL_CONFIG,
      paths: { ...MINIMAL_CONFIG.paths, ...value.paths },
      risk: value.risk,
    },
  });
});

test("the complete example is valid", () => {
  const text = `{
  "branches": { "production": "main", "staging": "develop" },
  "commands": {
    "lint": ["npm", "run", "lint"],
    "test": ["npm", "test"]
  },
  "paths": {
    "tests": ["tests/**", "**/*.test.ts"],
    "manifests": ["package.json"],
    "lockfiles": ["package-lock.json"],
    "generated": ["dist/**"],
    "tasks": ["docs/tasks/**"]
  },
  "limits": { "changedLines": 600 }
}
`;

  expect(parseConfig(text)).toEqual({
    ok: true,
    config: {
      branches: { production: "main", staging: "develop" },
      commands: {
        format: null,
        lint: ["npm", "run", "lint"],
        typecheck: null,
        test: ["npm", "test"],
        build: null,
      },
      paths: {
        tests: ["tests/**", "**/*.test.ts"],
        manifests: ["package.json"],
        lockfiles: ["package-lock.json"],
        generated: ["dist/**"],
        tasks: ["docs/tasks/**"],
        docs: [],
        source: [],
        migrations: [],
        toolConfig: [],
      },
      limits: { changedLines: 600 },
      risk: { level2: [], level3: [] },
    },
  });
});
