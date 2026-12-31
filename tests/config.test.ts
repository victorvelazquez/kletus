import { expect, test } from "vitest";
import { CONFIG_KEYS, parseConfig } from "../src/core/config/index.js";
import type { ConfigProblem, KnownNames } from "../src/core/config/index.js";

const MINIMAL = '{ "branches": { "production": "main" } }';

function problemsOf(value: unknown, known?: KnownNames): ConfigProblem[] {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const result = parseConfig(text, known);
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
  ["checks.x", withSection("checks", { x: [] })],
  ["markers.x", withSection("markers", { x: [] })],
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
const CHECK_IDS = 'must be a list of check identifiers, such as "C05"';
const MARKERS = "must be a list of markers";

test.each([
  ["limits.changedLines", '{ "changedLines": 0 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": -1 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": 1.5 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": "600" }', INTEGER],
  ["limits.changedLines", '{ "changedLines": 1e21 }', INTEGER],
  ["limits.changedLines", '{ "changedLines": null }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": 0 }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": -1 }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": 1.5 }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": "7" }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": 1e21 }', INTEGER],
  ["limits.dependencyAge", '{ "dependencyAge": null }', INTEGER],
  ["commands.lint", '{ "lint": "npm run lint" }', COMMAND],
  ["commands.lint", '{ "lint": [] }', COMMAND],
  ["commands.lint", '{ "lint": null }', COMMAND],
  ["commands.lint", '{ "lint": ["npm", ""] }', COMMAND_ITEM],
  ["commands.lint", '{ "lint": ["npm", 1] }', COMMAND_ITEM],
  ["commands.testRelated", '{ "testRelated": [] }', COMMAND],
  ["commands.testRelated", '{ "testRelated": "runner related" }', COMMAND],
  ["commands.testRelated", '{ "testRelated": ["runner", ""] }', COMMAND_ITEM],
  [
    "commands.testRelated",
    '{ "testRelated": ["runner", "{files}", "{files}"] }',
    'must have at most one "{files}" item',
  ],
  ["commands.integration", '{ "integration": [] }', COMMAND],
  ["commands.integration", '{ "integration": ["npm", ""] }', COMMAND_ITEM],
  ["commands.databaseReady", '{ "databaseReady": "pg_isready" }', COMMAND],
  ["commands.databaseReady", '{ "databaseReady": [1] }', COMMAND_ITEM],
  ["paths.tests", '{ "tests": "tests/**" }', PATTERNS],
  ["paths.tests", '{ "tests": [1] }', PATTERNS],
  ["paths.tests", '{ "tests": ["**.ts"] }', "has an invalid pattern: **.ts"],
  ["paths.toolConfig", '{ "toolConfig": "tsconfig.json" }', PATTERNS],
  [
    "paths.toolConfig",
    '{ "toolConfig": ["a**"] }',
    "has an invalid pattern: a**",
  ],
  ["paths.snapshots", '{ "snapshots": "**/*.snap" }', PATTERNS],
  [
    "paths.snapshots",
    '{ "snapshots": ["a**"] }',
    "has an invalid pattern: a**",
  ],
  ["checks.notApplicable", '{ "notApplicable": "C05" }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": [5] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": ["c05"] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": ["C5"] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": ["C005"] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": ["XC05"] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": [""] }', CHECK_IDS],
  ["checks.notApplicable", '{ "notApplicable": [["C05"]] }', CHECK_IDS],
  ["checks", '["C05"]', OBJECT],
  ["markers.testSkip", '{ "testSkip": "@Disabled" }', MARKERS],
  ["markers.testSkip", '{ "testSkip": [1] }', MARKERS],
  ["markers.testSkip", '{ "testSkip": [""] }', 'has an invalid marker: ""'],
  ["markers.testSkip", '{ "testSkip": [" x"] }', 'has an invalid marker: " x"'],
  ["markers.testSkip", '{ "testSkip": ["x "] }', 'has an invalid marker: "x "'],
  [
    "markers.testSkip",
    '{ "testSkip": ["a\\nb"] }',
    'has an invalid marker: "a\\nb"',
  ],
  [
    "markers.testSkip",
    '{ "testSkip": ["a\\rb"] }',
    'has an invalid marker: "a\\rb"',
  ],
  ["markers", '["@Disabled"]', OBJECT],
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

test("each bad check identifier is a problem", () => {
  const value = withSection("checks", { notApplicable: [5, "C05", "c05"] });

  expect(problemsOf(value)).toEqual([
    { key: "checks.notApplicable", message: CHECK_IDS },
    { key: "checks.notApplicable", message: CHECK_IDS },
  ]);
});

test("a list of markers that breaks two rules gets both problems", () => {
  const value = withSection("markers", { typeCast: ["", 1] });

  expect(problemsOf(value)).toEqual([
    { key: "markers.typeCast", message: 'has an invalid marker: ""' },
    { key: "markers.typeCast", message: MARKERS },
  ]);
});

const MARKER_KINDS = [
  "testCase",
  "testSkip",
  "assertion",
  "suppression",
  "typeCast",
] as const;

test.each(MARKER_KINDS)("markers.%s is a list of markers", (kind) => {
  expect(problemsOf(withSection("markers", { [kind]: ["x\t"] }))).toEqual([
    { key: `markers.${kind}`, message: 'has an invalid marker: "x\\t"' },
  ]);
});

test("a related tests command that breaks two rules gets both problems", () => {
  const value = withSection("commands", {
    testRelated: ["{files}", "{files}", ""],
  });

  expect(problemsOf(value)).toEqual([
    { key: "commands.testRelated", message: COMMAND_ITEM },
    {
      key: "commands.testRelated",
      message: 'must have at most one "{files}" item',
    },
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
    "branches.exempt",
    "commands.format",
    "commands.lint",
    "commands.typecheck",
    "commands.test",
    "commands.build",
    "commands.testRelated",
    "commands.integration",
    "commands.databaseReady",
    "paths.tests",
    "paths.manifests",
    "paths.lockfiles",
    "paths.generated",
    "paths.tasks",
    "paths.docs",
    "paths.source",
    "paths.migrations",
    "paths.toolConfig",
    "paths.snapshots",
    "limits.changedLines",
    "limits.dependencyAge",
    "risk.level2",
    "risk.level3",
    "checks.notApplicable",
    "markers.testCase",
    "markers.testSkip",
    "markers.assertion",
    "markers.suppression",
    "markers.typeCast",
    "adapter",
    "profiles",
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
  branches: { production: "main", staging: null, exempt: [] },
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
  risk: { level2: [], level3: [] },
  checks: { notApplicable: [] },
  markers: {
    testCase: [],
    testSkip: [],
    assertion: [],
    suppression: [],
    typeCast: [],
  },
  adapter: "generic",
  profiles: {},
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
  first.config.markers.testSkip.push("@Disabled");
  first.config.checks.notApplicable.push("C05");

  expect(second.config.paths.tests).toEqual([]);
  expect(second.config.markers.testSkip).toEqual([]);
  expect(second.config.checks.notApplicable).toEqual([]);
});

test("a byte order mark at the start changes nothing", () => {
  expect(parseConfig(`\uFEFF${MINIMAL}`)).toEqual({
    ok: true,
    config: MINIMAL_CONFIG,
  });
});

test.each([
  [["runner", "related", "{files}"]],
  [["runner", "affected"]],
  [["runner", "--files={files}", "--also={files}"]],
])("the related tests command %j is valid", (testRelated) => {
  const value = withSection("commands", { testRelated });

  expect(parseConfig(JSON.stringify(value))).toEqual({
    ok: true,
    config: {
      ...MINIMAL_CONFIG,
      commands: { ...MINIMAL_CONFIG.commands, testRelated },
    },
  });
});

// They are not the related tests command: "{files}" is one more argument.
test.each(["integration", "databaseReady"])(
  "commands.%s comes out as declared, with any number of {files}",
  (name) => {
    const command = ["runner", "{files}", "{files}"];
    const value = withSection("commands", { [name]: command });

    expect(parseConfig(JSON.stringify(value))).toEqual({
      ok: true,
      config: {
        ...MINIMAL_CONFIG,
        commands: { ...MINIMAL_CONFIG.commands, [name]: command },
      },
    });
  },
);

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

test("the exempt branches come out as declared", () => {
  const branches = { production: "main", exempt: ["bot/**", "sync-?"] };

  expect(parseConfig(JSON.stringify({ branches }))).toEqual({
    ok: true,
    config: { ...MINIMAL_CONFIG, branches: { ...branches, staging: null } },
  });
});

test.each([
  ["bot/**", PATTERNS],
  [[1], PATTERNS],
  [["bot/[a]"], "has an invalid pattern: bot/[a]"],
])("the exempt branches cannot be %j", (exempt, message) => {
  expect(problemsOf({ branches: { production: "main", exempt } })).toEqual([
    { key: "branches.exempt", message },
  ]);
});

test("the keys of the fast checks come out as declared", () => {
  const value = {
    branches: { production: "main" },
    paths: { snapshots: ["**/*.snap"] },
    // C99 names no check, and that is accepted.
    checks: { notApplicable: ["C05", "C01", "C99"] },
    markers: {
      testCase: ["@Test"],
      testSkip: ["@Disabled", "two words"],
      assertion: ["assertThat("],
      suppression: ["noqa"],
      typeCast: ["as dynamic"],
    },
  };

  expect(parseConfig(JSON.stringify(value))).toEqual({
    ok: true,
    config: {
      ...MINIMAL_CONFIG,
      paths: { ...MINIMAL_CONFIG.paths, ...value.paths },
      checks: value.checks,
      markers: value.markers,
    },
  });
});

test.each([
  [{ changedLines: 100 }, { changedLines: 100, dependencyAge: 7 }],
  [{ dependencyAge: 30 }, { changedLines: 600, dependencyAge: 30 }],
  [{ dependencyAge: 1 }, { changedLines: 600, dependencyAge: 1 }],
  [
    { changedLines: 100, dependencyAge: 30 },
    { changedLines: 100, dependencyAge: 30 },
  ],
])("each limit has its own default: %j", (limits, expected) => {
  const value = { branches: { production: "main" }, limits };

  expect(parseConfig(JSON.stringify(value))).toEqual({
    ok: true,
    config: { ...MINIMAL_CONFIG, limits: expected },
  });
});

test("the two limits report their problems separately", () => {
  expect(
    problemsOf(
      JSON.stringify({
        branches: { production: "main" },
        limits: { dependencyAge: 0, changedLines: 0 },
      }),
    ),
  ).toEqual([
    { key: "limits.changedLines", message: INTEGER },
    { key: "limits.dependencyAge", message: INTEGER },
  ]);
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
      branches: { production: "main", staging: "develop", exempt: [] },
      commands: {
        format: null,
        lint: ["npm", "run", "lint"],
        typecheck: null,
        test: ["npm", "test"],
        build: null,
        testRelated: null,
        integration: null,
        databaseReady: null,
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
        snapshots: [],
      },
      limits: { changedLines: 600, dependencyAge: 7 },
      risk: { level2: [], level3: [] },
      checks: { notApplicable: [] },
      markers: {
        testCase: [],
        testSkip: [],
        assertion: [],
        suppression: [],
        typeCast: [],
      },
      adapter: "generic",
      profiles: {},
    },
  });
});

const ADAPTER = "must be a non-empty string";
const PROFILES = "must map each folder to a list of profile names";
const KNOWN: KnownNames = { adapters: ["typescript"], profiles: ["prisma"] };

test.each([1, "", null])("the adapter %j is not a name", (adapter) => {
  expect(problemsOf(withSection("adapter", adapter))).toEqual([
    { key: "adapter", message: ADAPTER },
  ]);
});

test.each([[["prisma"]], [null], ["prisma"]])(
  "profiles as %j is not an object",
  (profiles) => {
    expect(problemsOf(withSection("profiles", profiles))).toEqual([
      { key: "profiles", message: OBJECT },
    ]);
  },
);

test.each(["prisma", null, { prisma: true }, [1], [""]])(
  "the profiles of a folder as %j are not a list of names",
  (names) => {
    expect(problemsOf(withSection("profiles", { ".": names }))).toEqual([
      { key: "profiles", message: PROFILES },
    ]);
  },
);

test.each(["", "/apps", "apps/", "apps/*", "a/../b", "a?"])(
  "the folder %j is named, and its value is not looked at",
  (folder) => {
    expect(problemsOf(withSection("profiles", { [folder]: 1 }))).toEqual([
      { key: "profiles", message: `has an invalid folder: ${folder}` },
    ]);
  },
);

test("each bad folder, item and name of profiles is a problem", () => {
  const profiles = {
    "apps/": ["rails"],
    ".": ["", "rails", "prisma", "nope", 2],
    "apps/api": "prisma",
  };

  expect(problemsOf(withSection("profiles", profiles), KNOWN)).toEqual([
    { key: "profiles", message: "has an invalid folder: apps/" },
    { key: "profiles", message: PROFILES },
    { key: "profiles", message: "has an unknown profile: rails" },
    { key: "profiles", message: "has an unknown profile: nope" },
    { key: "profiles", message: PROFILES },
    { key: "profiles", message: PROFILES },
  ]);
});

test("a name that does not exist is a problem when the names are given", () => {
  const value = {
    branches: { production: "main" },
    adapter: "python",
    profiles: { ".": ["rails"] },
  };

  expect(problemsOf(value, KNOWN)).toEqual([
    { key: "adapter", message: "is not a known adapter: python" },
    { key: "profiles", message: "has an unknown profile: rails" },
  ]);
  expect(parseConfig(JSON.stringify(value))).toMatchObject({ ok: true });
});

test.each(["generic", "typescript"])(
  "the adapter %s is valid when the names are given",
  (adapter) => {
    const text = JSON.stringify(withSection("adapter", adapter));

    expect(parseConfig(text, KNOWN)).toEqual({
      ok: true,
      config: { ...MINIMAL_CONFIG, adapter },
    });
  },
);

test("generic is not a profile unless the names say so", () => {
  const value = withSection("profiles", { ".": ["generic"] });

  expect(problemsOf(value, KNOWN)).toEqual([
    { key: "profiles", message: "has an unknown profile: generic" },
  ]);
});

test("the adapter and the profiles come out as declared", () => {
  const value = {
    branches: { production: "main" },
    adapter: "typescript",
    profiles: { ".": [], "apps/api": ["nestjs", "prisma"], "a.b/c-d": ["x"] },
  };

  expect(parseConfig(JSON.stringify(value))).toEqual({
    ok: true,
    config: {
      ...MINIMAL_CONFIG,
      adapter: "typescript",
      profiles: value.profiles,
    },
  });
});

test("__proto__ is a folder like any other", () => {
  const text =
    '{ "branches": { "production": "main" }, "profiles": { "__proto__": ["prisma", "rails"] } }';

  expect(problemsOf(text, KNOWN)).toEqual([
    { key: "profiles", message: "has an unknown profile: rails" },
  ]);

  const result = parseConfig(text);
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  expect(Object.keys(result.config.profiles)).toEqual(["__proto__"]);
  expect(Object.getPrototypeOf(result.config.profiles)).toBe(Object.prototype);
});

test("two results do not share their default profiles", () => {
  const first = parseConfig(MINIMAL);
  const second = parseConfig(MINIMAL);
  if (!first.ok || !second.ok) {
    throw new Error("the configuration is not valid");
  }

  first.config.profiles["."] = ["prisma"];

  expect(second.config.profiles).toEqual({});
});
