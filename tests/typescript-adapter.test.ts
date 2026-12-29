import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { declaredDependencies } from "../src/adapters/npm-files.js";
import { createTypescript, typescript } from "../src/adapters/typescript.js";
import { relatedTests } from "../src/core/checks/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import {
  applyExtensions,
  type ReadFile,
} from "../src/core/extensions/index.js";
import { type Change, groupsOf } from "../src/core/git/index.js";
import { isValidPattern } from "../src/core/glob.js";
import { assessRisk } from "../src/core/risk/index.js";
import { createFixtureRepo, type FixtureRepo } from "./helpers/fixture-repo.ts";
import { startFakeRegistry } from "./helpers/fake-registry.ts";
import { marker } from "./helpers/markers.ts";

const PROJECT_MODULES = join(import.meta.dirname, "..", "node_modules");
const ENDINGS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];
const SCRIPTS = ["lint", "typecheck", "test", "build", "format:check"];
const RELATED = ["vitest", "related", "--run", "--passWithNoTests", "{files}"];

type Files = Record<string, string>;

/** What makes npm, or pnpm, the package manager of a repository. */
const NPM: Files = { "package-lock.json": "{}" };
const PNPM: Files = { "pnpm-lock.yaml": "" };

/** A package.json with this content. */
function manifest(content: unknown): Files {
  return { "package.json": JSON.stringify(content) };
}

/** A package.json with these scripts. */
function scripts(...names: string[]): Files {
  return manifest({
    scripts: Object.fromEntries(names.map((name) => [name, "run it"])),
  });
}

const VITEST = manifest({ devDependencies: { vitest: "5.1.2" } });

/** Reads a repository that has only these files. */
function reader(files: Files): ReadFile {
  return (path) => files[path] ?? null;
}

/** The commands the adapter gives in a repository with these files. */
function commands(...files: Files[]): unknown {
  return typescript.defaults(reader(Object.assign({}, ...files) as Files))
    .commands;
}

/** A minimal configuration with the adapter, completed with these files. */
function configured(read: ReadFile = reader({})): Config {
  const result = parseConfig(
    JSON.stringify({ branches: { production: "main" }, adapter: "typescript" }),
    { adapters: ADAPTERS.map((adapter) => adapter.name), profiles: [] },
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return applyExtensions(
    result.config,
    { adapters: ADAPTERS, profiles: [] },
    read,
  );
}

/** A change that modifies this file. */
function changeTo(path: string): Change {
  return {
    files: [
      {
        path,
        oldPath: null,
        status: "modified",
        binary: false,
        added: [],
        deleted: 0,
      },
    ],
  };
}

/** The groups of the path, at the root and inside a folder. */
function groupsAnywhere(path: string): string[][] {
  const { paths } = configured();
  return [groupsOf(path, paths), groupsOf(`packages/one/${path}`, paths)];
}

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

test("the only adapter is typescript", () => {
  expect(ADAPTERS.map((adapter) => adapter.name)).toEqual(["typescript"]);
});

test("a change to a file selects only its tests", { timeout: 60_000 }, () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const vitest = 'import { expect, test } from "vitest";\n';
  repo.writeFile("a.ts", "export const a = 1;\n");
  repo.writeFile("b.ts", "export const b = 1;\n");
  repo.writeFile(
    "a.test.ts",
    `${vitest}import { a } from "./a.ts";\ntest("a", () => {\n  expect(a).toBe(1);\n});\n`,
  );
  // Fails on purpose: it tells which of the two tests ran.
  repo.writeFile(
    "b.test.ts",
    `${vitest}import { b } from "./b.ts";\ntest("b", () => {\n  expect(b).toBe(2);\n});\n`,
  );
  repo.writeFile("package.json", VITEST["package.json"] ?? "");
  repo.writeFile("package-lock.json", "{}\n");
  symlinkSync(PROJECT_MODULES, join(repo.dir, "node_modules"));
  const config = configured((path) => {
    const file = join(repo.dir, path);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  });

  const statusOf = (path: string): number | null => {
    const related = relatedTests(config, changeTo(path));
    if (related.run !== "related") {
      throw new Error("the change has no related tests to run");
    }
    const [program = "", ...args] = related.command;
    return spawnSync(program, args, { cwd: repo.dir }).status;
  };

  expect(statusOf("a.ts")).toBe(0);
  expect(statusOf("b.ts")).toBe(1);

  // Deleting the copy deletes the link, not the folder it points to.
  repo.cleanup();
  expect(existsSync(join(PROJECT_MODULES, "vitest"))).toBe(true);
});

test.each([
  "src/a.test.ts",
  "src/a.spec.tsx",
  "a.test.mjs",
  "src/__tests__/a.ts",
  "src/__snapshots__/a.snap",
  ...ENDINGS.flatMap((ending) => [`a.test.${ending}`, `a.spec.${ending}`]),
])("%s is a test", (path) => {
  for (const groups of groupsAnywhere(path)) {
    expect(groups).toContain("tests");
  }
});

test.each(["src/a.ts", "src/test.ts"])("%s is not a test", (path) => {
  for (const groups of groupsAnywhere(path)) {
    expect(groups).toEqual(["source"]);
  }
});

test.each([
  ...ENDINGS.map((ending) => [`a.${ending}`, "source"]),
  ["package.json", "manifests"],
  ["pnpm-workspace.yaml", "manifests"],
  ["package-lock.json", "lockfiles"],
  ["npm-shrinkwrap.json", "lockfiles"],
  ["pnpm-lock.yaml", "lockfiles"],
  ["tsconfig.json", "toolConfig"],
  ["tsconfig.build.json", "toolConfig"],
  ["eslint.config.js", "toolConfig"],
  ["eslint.config.js", "source"],
  [".eslintrc.json", "toolConfig"],
  [".prettierrc.json", "toolConfig"],
  ["prettier.config.mjs", "toolConfig"],
  ["vitest.config.ts", "toolConfig"],
  ["vitest.workspace.ts", "toolConfig"],
  ["turbo.json", "toolConfig"],
])("%s is in %s, in any folder", (path, group) => {
  for (const groups of groupsAnywhere(path)) {
    expect(groups).toContain(group);
  }
});

test("a file of another kind is in no group", () => {
  expect(groupsAnywhere("styles.css")).toEqual([[], []]);
});

/** Paths, separated by spaces, and the groups each one is in, exactly. */
const EXACT: [groups: string[], paths: string][] = [
  [["source"], "a.ts atest.ts a.tests.ts aspec.ts a.specs.ts tests/a.ts"],
  [["source"], "__tests__x/a.ts x__tests__/a.ts __test__/a.ts"],
  [["source"], "xeslint.config.js eslint.configs.js eslint.js"],
  [["source"], "xprettier.config.js prettier.configs.js prettier.js"],
  [["source"], "xvitest.config.ts vitest.configs.ts vitest.setup.ts"],
  [["source"], "xvitest.workspace.ts vitest.workspaces.ts"],
  [["source", "tests"], "a.test.ts a.spec.ts __tests__/a.ts"],
  [["tests"], "__tests__/a.css __tests__/deep/a.css __tests__/README"],
  [["snapshots", "tests"], "__snapshots__/a.snap __snapshots__/deep/a.snap"],
  [["snapshots", "tests"], "__snapshots__/README __snapshots__/a.css"],
  [["snapshots", "tests"], "a.snap b.snap snapshots/a.snap src/deep/a.snap"],
  [["snapshots", "tests"], "__snapshots__x/a.snap x__snapshots__/a.snap"],
  [["toolConfig"], "vitest.workspace.json tsconfig-base.json .prettierrc.yaml"],
  [
    ["toolConfig"],
    "eslint.config.json prettier.config.json vitest.config.json",
  ],
  [["source", "toolConfig"], "eslint.config.mjs prettier.config.ts"],
  [["source", "toolConfig"], "vitest.config.mts .eslintrc.cjs"],
  [[], "a.test.css a.spec.css a.snapshot a.snapx a.snap.bak asnap"],
  [[], "__snapshots__x/a.css x__snapshots__/a.css __snapshot__/a.css"],
  [["source"], "snap/a.ts a.snap.ts __snapshots__x/a.ts"],
  [["manifests"], "package.json pnpm-workspace.yaml"],
  [[], "package.json5 xpackage.json package.yaml packages.json"],
  [[], "pnpm-workspace.yml pnpm-workspace.yaml.bak xpnpm-workspace.yaml"],
  [["lockfiles"], "package-lock.json npm-shrinkwrap.json pnpm-lock.yaml"],
  [[], "package-lock.json.bak xpackage-lock.json package-lock.yaml"],
  [[], "npm-shrinkwrap.json.bak xnpm-shrinkwrap.json npm-shrinkwrap.yaml"],
  [[], "pnpm-lock.yml pnpm-lock.yaml.bak xpnpm-lock.yaml yarn.lock"],
  [["toolConfig"], "tsconfig.json tsconfig.build.json turbo.json"],
  [["toolConfig"], ".eslintrc .eslintrc.json .prettierrc .prettierrc.json"],
  [["source", "toolConfig"], "eslint.config.js prettier.config.mjs"],
  [["source", "toolConfig"], "vitest.config.ts vitest.workspace.ts"],
  [[], "tsconfig.json.bak xtsconfig.json tsconfig.yaml tsconfig"],
  [[], "x.eslintrc eslintrc.json"],
  [[], "x.prettierrc prettierrc.json"],
  [["toolConfig"], ".eslintignore .prettierignore .npmrc jest.config.json"],
  [["source", "toolConfig"], "vite.config.ts vite.config.mjs jest.config.js"],
  [["toolConfig"], ".editorconfig .pnp.data.json node_modules/.bin/eslint"],
  [["toolConfig"], "node_modules/a"],
  [["source", "toolConfig"], ".pnp.cjs .pnp.loader.mjs node_modules/a/b.js"],
  [[], "x.editorconfig .editorconfigx node_modulesx/a xnode_modules/a"],
  [[], "x.pnp.json .pnpx.json jest.configs.json biome.jsoncx xbiome.jsonc"],
  [[], ".eslintignorex .prettierignorex .npmrcx x.oxlintrc.json"],
  [[], ".pnpmfile.cjsx .pnpmfile.mjsx"],
  [["source"], "x.pnpmfile.cjs x.pnpmfile.mjs .pnpmfilex.cjs vitex.config.ts"],
  [["toolConfig"], "biome.json biome.jsonc .oxlintrc.json"],
  [[], "xbiome.json biome.json5 oxlintrc.json .oxlintrc.json5"],
  [["source", "toolConfig"], ".pnpmfile.cjs .pnpmfile.mjs"],
  [["source"], "xvite.config.ts vite.configs.ts xjest.config.js .pnpmfile.js"],
  [[], "x.eslintignore x.prettierignore x.npmrc .npmrc.bak"],
  [[], "turbo.jsonc xturbo.json turbo.yaml"],
];

test.each([
  ...EXACT.flatMap(([groups, paths]) =>
    paths.split(" ").map((path) => [path, groups] as const),
  ),
  ...ENDINGS.flatMap((ending) => [
    [`a.${ending}`, ["source"]] as const,
    [`a.test.${ending}`, ["source", "tests"]] as const,
    [`a.spec.${ending}`, ["source", "tests"]] as const,
    // Other names, which only the wildcard reaches.
    [`b.${ending}`, ["source"]] as const,
    [`one.test.${ending}`, ["source", "tests"]] as const,
    [`one.spec.${ending}`, ["source", "tests"]] as const,
    // The neighbours of each ending, which are in no group.
    [`a.${ending}.bak`, []] as const,
    [`a.test.${ending}.bak`, []] as const,
    [`a.spec.${ending}.bak`, []] as const,
    [`a${ending}`, []] as const,
  ]),
])("%s is in exactly %j, in any folder", (path, groups) => {
  expect(groupsAnywhere(path)).toEqual([groups, groups]);
});

test("a change to the configuration of a tool is level 3 without declaring it", () => {
  expect(assessRisk(changeTo("tsconfig.json"), configured())).toEqual({
    level: 3,
    signals: [{ name: "check-config", level: 3, files: ["tsconfig.json"] }],
  });
});

test.each([
  ["npm", NPM],
  ["pnpm", PNPM],
])("with %s, the commands come from the scripts", (manager, lockfile) => {
  expect(commands(scripts(...SCRIPTS), lockfile)).toEqual({
    lint: [manager, "run", "lint"],
    typecheck: [manager, "run", "typecheck"],
    test: [manager, "run", "test"],
    build: [manager, "run", "build"],
    format: [manager, "run", "format:check"],
  });
});

test("a script that is missing leaves its command out", () => {
  expect(commands(scripts("lint", "format"), NPM)).toEqual({
    lint: ["npm", "run", "lint"],
  });
});

test.each(["devDependencies", "dependencies"])(
  "the related tests command comes from vitest in %s",
  (list) => {
    const uses = manifest({ [list]: { vitest: "5.1.2" } });

    expect(commands(uses, NPM)).toEqual({
      testRelated: ["npx", "--no-install", ...RELATED],
    });
    expect(commands(uses, PNPM)).toEqual({
      testRelated: ["pnpm", "exec", ...RELATED],
    });
  },
);

test("without vitest there is no related tests command", () => {
  const other = manifest({ devDependencies: { jest: "30.0.0" } });

  expect(commands(other, NPM)).toEqual({});
});

test("without a known package manager there are no commands", () => {
  const files = { ...scripts(...SCRIPTS), "yarn.lock": "" };
  const defaults = typescript.defaults(reader(files));

  expect(defaults.commands).toEqual({});
  expect(defaults.paths).toEqual(typescript.defaults(reader(NPM)).paths);
});

test("with the two lockfiles, pnpm wins", () => {
  expect(commands(scripts("lint"), NPM, PNPM)).toEqual({
    lint: ["pnpm", "run", "lint"],
  });
});

test.each([
  ["is missing", {}],
  ["is not JSON", { "package.json": "{ not json" }],
  ["is a list", manifest([])],
  ["is null", manifest(null)],
  ["is a text", manifest("lint")],
])("a package.json that %s gives no commands", (_, files) => {
  const defaults = typescript.defaults(reader({ ...files, ...NPM }));

  expect(defaults.commands).toEqual({});
  expect(defaults.paths).toEqual(typescript.defaults(reader({})).paths);
});

test.each([["a text"], [null], [["lint"]]])(
  "with scripts that are %j, the rest of package.json still counts",
  (broken) => {
    const files = manifest({
      scripts: broken,
      devDependencies: { vitest: "5.1.2" },
    });

    expect(commands(files, NPM)).toEqual({
      testRelated: ["npx", "--no-install", ...RELATED],
    });
  },
);

test.each([["vitest"], [null], [["vitest"]]])(
  "with dependencies that are %j, the scripts still count",
  (broken) => {
    const files = manifest({
      scripts: { lint: "eslint ." },
      devDependencies: broken,
      dependencies: broken,
    });

    expect(commands(files, NPM)).toEqual({ lint: ["npm", "run", "lint"] });
  },
);

test("a script whose value is not a text gives no command", () => {
  const files = manifest({ scripts: { lint: ["eslint"], test: "vitest" } });

  expect(commands(files, NPM)).toEqual({ test: ["npm", "run", "test"] });
});

test.each([[1], [null], [{ run: "eslint" }]])(
  "a script whose value is %j gives no command",
  (value) => {
    const files = manifest({ scripts: { lint: value, test: "vitest" } });

    expect(commands(files, NPM)).toEqual({ test: ["npm", "run", "test"] });
  },
);

test("an empty package-lock.json still makes npm the package manager", () => {
  expect(commands(scripts("lint"), { "package-lock.json": "" })).toEqual({
    lint: ["npm", "run", "lint"],
  });
});

test.each(["pnpm-lock.yaml", "package-lock.json", "package.json"])(
  "an error of the reader for %s is not caught",
  (failing) => {
    const error = new Error(`cannot read ${failing}`);
    const read: ReadFile = (path) => {
      if (path === failing) throw error;
      return reader(NPM)(path);
    };

    expect(() => typescript.defaults(read)).toThrow(error);
  },
);

test("every pattern of the adapter is valid", () => {
  const patterns = Object.values(typescript.defaults(reader({})).paths).flat();

  expect(patterns).toHaveLength(55);
  expect(patterns.filter((pattern) => !isValidPattern(pattern))).toEqual([]);
});

test("each call gives its own lists", () => {
  // With a package manager and without one.
  for (const files of [NPM, {}]) {
    typescript.defaults(reader(files)).paths.source?.push("**/*.vue");
    typescript.defaults(reader(files)).markers?.typeCast?.push("@Cast");

    expect(typescript.defaults(reader(files)).paths.source).toHaveLength(8);
    expect(typescript.defaults(reader(files)).markers?.typeCast).toHaveLength(
      2,
    );
  }
});

const X_IT = marker("x", "it(");
const X_TEST = marker("x", "test(");

/** The markers the adapter gives: each list whole and in its order. */
const MARKERS = {
  testCase: ["it(", "it.", "test(", "test.", X_IT, X_TEST],
  testSkip: [
    marker(".sk", "ip("),
    marker(".sk", "ip."),
    marker(".sk", "ipIf("),
    marker(".to", "do("),
    marker(".on", "ly("),
    X_IT,
    X_TEST,
    marker("x", "describe("),
  ],
  assertion: [
    "expect(",
    "expect.",
    "assert(",
    "assert.",
    "expectTypeOf(",
    "assertType(",
  ],
  suppression: [
    marker("eslint", "-disable"),
    marker("oxlint", "-disable"),
    marker("biome", "-ignore"),
    marker("prettier", "-ignore"),
    marker("@ts", "-ignore"),
    marker("@ts", "-expect-error"),
    marker("@ts", "-nocheck"),
  ],
  typeCast: [marker("as", " any"), marker("as", " unknown as")],
};

test.each([
  ["with a package manager", NPM],
  ["without a package.json", {}],
])("the adapter gives its markers and its snapshots, %s", (_title, files) => {
  const defaults = typescript.defaults(reader(files));

  expect(defaults.markers).toEqual(MARKERS);
  expect(defaults.paths.snapshots).toEqual([
    "**/__snapshots__/**",
    "**/*.snap",
  ]);
});

test("a repository adds its markers after the ones of the adapter", () => {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      adapter: "typescript",
      markers: { testSkip: ["@Disabled", X_IT] },
    }),
    { adapters: ["typescript"], profiles: [] },
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }

  const { markers } = applyExtensions(
    result.config,
    { adapters: ADAPTERS, profiles: [] },
    reader({}),
  );

  expect(markers).toEqual({
    ...MARKERS,
    testSkip: [...MARKERS.testSkip, "@Disabled"],
  });
});

const LEFT_PAD = {
  name: "left-pad",
  spec: "1.3.0",
  version: "1.3.0",
  locked: null,
  local: false,
};

test("the adapter brings the source of its dependencies", async () => {
  const published = "2018-04-09T01:10:45.796Z";
  const { url, requests } = await startFakeRegistry({
    "left-pad": {
      body: { versions: { "1.3.0": {} }, time: { "1.3.0": published } },
    },
  });
  const { signal } = new AbortController();
  const adapter = createTypescript({ registry: url });

  expect(typescript.dependencies).toHaveProperty(
    "declared",
    declaredDependencies,
  );
  expect(adapter.dependencies).toHaveProperty("declared", declaredDependencies);
  expect(await adapter.dependencies?.lookup([LEFT_PAD], signal)).toEqual([
    { found: true, published, vulnerabilities: [] },
  ]);
  expect(requests).toHaveLength(2);
});

test("without another registry, the adapter asks the public one", async () => {
  const asked = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("", { status: 404 }));
  onTestFinished(() => {
    asked.mockRestore();
  });
  const { signal } = new AbortController();

  expect(await typescript.dependencies?.lookup([LEFT_PAD], signal)).toEqual([
    { found: false, published: null, vulnerabilities: [] },
  ]);
  expect(asked.mock.calls.map(([address]) => address)).toEqual([
    "https://registry.npmjs.org/left-pad",
  ]);
});
