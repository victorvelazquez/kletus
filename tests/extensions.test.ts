import { expect, test, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import {
  type Adapter,
  type Extensions,
  NO_EXTENSIONS,
  type Profile,
  type ReadFile,
  applyExtensions,
} from "../src/core/extensions/index.js";
import { marker } from "./helpers/markers.ts";

/** What a repository declares besides its production branch. */
type Declared = Record<string, unknown>;

function config(declared: Declared = {}): Config {
  const result = parseConfig(
    JSON.stringify({ branches: { production: "main" }, ...declared }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return result.config;
}

const noFile: ReadFile = () => null;

function profile(name: string, gives: Partial<Profile> = {}): Profile {
  return { name, paths: {}, risk: { level2: [], level3: [] }, ...gives };
}

/** An adapter that gives two commands and two patterns of tests. */
const fake: Adapter = {
  name: "fake",
  defaults: () => ({
    commands: { lint: ["fake", "lint"], test: ["fake", "test"] },
    paths: { tests: ["spec/**", "**/*.spec.x"] },
  }),
};

/** An adapter that reads the name of its runner from a file. */
const reader: Adapter = {
  name: "reader",
  defaults: (read) => {
    const runner = read("package.json");
    return {
      commands: runner === null ? {} : { test: [runner.trim(), "test"] },
      paths: {},
    };
  },
};

const vault = profile("vault", {
  risk: { level2: [], level3: ["db/**"] },
});

function extensions(...profiles: Profile[]): Extensions {
  return { adapters: [fake, reader], profiles };
}

test("a declared command wins over the one of the adapter", () => {
  const result = applyExtensions(
    config({
      adapter: "fake",
      commands: {
        lint: ["own", "lint"],
        integration: ["own", "it"],
        databaseReady: ["own", "db"],
      },
    }),
    extensions(),
    noFile,
  );

  expect(result.commands).toEqual({
    format: null,
    lint: ["own", "lint"],
    typecheck: null,
    test: ["fake", "test"],
    build: null,
    testRelated: null,
    integration: ["own", "it"],
    databaseReady: ["own", "db"],
  });
});

// Whether a script of that name needs a database is for the repository to say.
test.each(ADAPTERS.map(({ name }) => name))(
  "the adapter %s does not give the commands of the integration tests",
  (adapter) => {
    const run = "node run.js";
    const files: Record<string, string> = {
      "package.json": JSON.stringify({
        scripts: { test: run, integration: run, databaseReady: run },
      }),
      "package-lock.json": "{}",
    };
    const result = applyExtensions(
      config({ adapter }),
      { adapters: ADAPTERS, profiles: [] },
      (path) => files[path] ?? null,
    );

    // The adapter did read the scripts.
    expect(result.commands.test).toEqual(["npm", "run", "test"]);
    expect(result.commands.integration).toBeNull();
    expect(result.commands.databaseReady).toBeNull();
  },
);

test("a list is the one of the adapter, of the profiles and of the repository, without repeats", () => {
  const e2e = profile("e2e", { paths: { tests: ["e2e/**"] } });

  const result = applyExtensions(
    config({
      adapter: "fake",
      profiles: { ".": ["e2e"] },
      paths: { tests: ["own/**", "spec/**"] },
    }),
    extensions(e2e),
    noFile,
  );

  expect(result.paths.tests).toEqual([
    "spec/**",
    "**/*.spec.x",
    "e2e/**",
    "own/**",
  ]);
  expect(result.paths.source).toEqual([]);
});

test("an adapter gives the snapshots like any other list of paths", () => {
  const snapper: Adapter = {
    name: "snapper",
    defaults: () => ({ commands: {}, paths: { snapshots: ["snap/**"] } }),
  };

  const result = applyExtensions(
    config({ adapter: "snapper", paths: { snapshots: ["own.snap"] } }),
    { adapters: [snapper], profiles: [] },
    noFile,
  );

  expect(result.paths.snapshots).toEqual(["snap/**", "own.snap"]);
});

test("a list of markers is the one of the adapter and then the one of the repository, without repeats", () => {
  const skip = marker(".sk", "ip(");
  const marked: Adapter = {
    name: "marked",
    defaults: () => ({
      commands: {},
      paths: {},
      markers: { testSkip: [skip] },
    }),
  };
  const declared = config({
    adapter: "marked",
    markers: {
      testCase: ["@Test"],
      testSkip: ["@Disabled", skip],
      assertion: ["assertThat("],
      suppression: ["NOLINT"],
      typeCast: ["@Cast"],
    },
  });

  const result = applyExtensions(
    declared,
    { adapters: [marked], profiles: [] },
    noFile,
  );

  expect(result.markers).toEqual({
    testCase: ["@Test"],
    testSkip: [skip, "@Disabled"],
    assertion: ["assertThat("],
    suppression: ["NOLINT"],
    typeCast: ["@Cast"],
  });
});

test.each([
  ["a folder", { "apps/api": ["vault"] }, ["apps/api/db/**"]],
  ["the root", { ".": ["vault"] }, ["db/**"]],
  [
    "two folders",
    { "apps/api": ["vault"], "apps/web": ["vault"] },
    ["apps/api/db/**", "apps/web/db/**"],
  ],
])(
  "the patterns of a profile assigned to %s carry the folder",
  (_title, profiles, level3) => {
    const result = applyExtensions(
      config({ profiles }),
      extensions(vault),
      noFile,
    );

    expect(result.risk.level3).toEqual(level3);
  },
);

test("a folder named __proto__ is one more folder", () => {
  // JSON.parse, because an object literal would set the prototype instead.
  const declared = JSON.parse(
    '{ "profiles": { "__proto__": ["vault"] } }',
  ) as Declared;

  const result = applyExtensions(config(declared), extensions(vault), noFile);

  expect(result.risk.level3).toEqual(["__proto__/db/**"]);
});

test("a profile adds to the paths and to the risk", () => {
  const orm = profile("orm", {
    paths: { migrations: ["migrations/**"] },
    risk: { level2: ["models/**"], level3: [] },
  });

  const result = applyExtensions(
    config({ profiles: { "apps/api": ["orm"] } }),
    extensions(orm),
    noFile,
  );

  expect(result.paths.migrations).toEqual(["apps/api/migrations/**"]);
  expect(result.risk).toEqual({
    level2: ["apps/api/models/**"],
    level3: [],
  });
});

test("a list of risk is the one of the profiles and then the one of the repository, without repeats", () => {
  const keys = profile("keys", {
    risk: { level2: ["lib/**"], level3: ["db/**", "keys/**"] },
  });

  const result = applyExtensions(
    config({
      profiles: { ".": ["keys"] },
      risk: { level2: ["shared/**", "lib/**"], level3: ["deploy/**", "db/**"] },
    }),
    extensions(keys),
    noFile,
  );

  expect(result.risk).toEqual({
    level2: ["lib/**", "shared/**"],
    level3: ["db/**", "keys/**", "deploy/**"],
  });
});

test("the profiles go in the order the repository declares them", () => {
  const one = profile("one", { paths: { tests: ["t1/**"] } });
  const two = profile("two", { paths: { tests: ["t2/**"] } });

  const result = applyExtensions(
    config({ profiles: { b: ["two", "one"], a: ["one"] } }),
    extensions(one, two),
    noFile,
  );

  expect(result.paths.tests).toEqual(["b/t2/**", "b/t1/**", "a/t1/**"]);
});

test("the adapter reads files through the function it is given", () => {
  const declared = config({ adapter: "reader" });
  const read = vi.fn<ReadFile>(() => "runner\n");

  const found = applyExtensions(declared, extensions(), read);
  const missing = applyExtensions(declared, extensions(), noFile);

  expect(read.mock.calls).toEqual([["package.json"]]);
  expect(found.commands.test).toEqual(["runner", "test"]);
  expect(missing.commands.test).toBeNull();
});

test("the generic adapter adds nothing", () => {
  const declared = config({
    commands: { lint: ["own", "lint"] },
    paths: { tests: ["own/**"], source: ["**/*.x"] },
    risk: { level3: ["deploy/**"] },
    markers: { testSkip: ["@Disabled"], typeCast: ["@Cast"] },
  });
  const read = vi.fn<ReadFile>(() => "runner\n");

  expect(applyExtensions(declared, NO_EXTENSIONS, read)).toEqual(declared);
  expect(read).not.toHaveBeenCalled();
});

test("the rest of the configuration does not change", () => {
  const declared = config({
    branches: { production: "main", staging: "develop", exempt: ["bot/**"] },
    limits: { changedLines: 100 },
    adapter: "fake",
    profiles: { "apps/api": ["vault"] },
    paths: { tests: ["own/**"] },
    checks: { notApplicable: ["C05"] },
    markers: { testSkip: ["@Disabled"] },
  });
  const before = structuredClone(declared);

  const result = applyExtensions(declared, extensions(vault), noFile);

  expect(result).not.toBe(declared);
  expect(result.branches).toEqual(before.branches);
  expect(result.branches.exempt).toEqual(["bot/**"]);
  expect(result.limits).toEqual({ changedLines: 100, dependencyAge: 7 });
  expect(result.adapter).toBe("fake");
  expect(result.profiles).toEqual({ "apps/api": ["vault"] });
  expect(result.checks).toEqual({ notApplicable: ["C05"] });
  expect(result.markers).toEqual(before.markers);
  expect(result.markers.testSkip).toEqual(["@Disabled"]);
  expect(declared).toEqual(before);
});

test("an adapter that the extensions do not have is an error", () => {
  expect(() =>
    applyExtensions(config({ adapter: "python" }), extensions(), noFile),
  ).toThrow(new Error("unknown adapter: python"));
});

test("a profile that the extensions do not have is an error", () => {
  expect(() =>
    applyExtensions(
      config({ profiles: { ".": ["rails"] } }),
      extensions(vault),
      noFile,
    ),
  ).toThrow(new Error("unknown profile: rails"));
});
