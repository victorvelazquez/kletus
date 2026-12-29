import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import type { Adapter } from "../src/core/extensions/index.js";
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

/** The signals of a change to a repository with the typescript adapter. */
async function signals(
  before: Record<string, string>,
  change: (repo: FixtureRepo) => void,
  adapters: readonly Adapter[] = ADAPTERS,
): Promise<unknown> {
  const repo = createRepo({
    branches: { production: "main" },
    adapter: "typescript",
  });
  repo.git("switch", "--quiet", "main");
  for (const [path, text] of Object.entries(before)) repo.writeFile(path, text);
  repo.commit("Add the files");
  repo.git("switch", "--quiet", "--force-create", "work");
  change(repo);
  const { risk } = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: { adapters, profiles: [] },
  });
  return risk?.signals.map(({ name, files }) => [name, ...files]);
}

const LINT = JSON.stringify({ scripts: { lint: "eslint ." } });

test("a change to a script is level 3, and one to a dependency is not", async () => {
  expect(
    await signals({ "package.json": LINT }, (repo) => {
      repo.writeFile("package.json", '{ "scripts": { "lint": "true" } }');
    }),
  ).toEqual([["command-changed", "package.json"]]);
  expect(
    await signals({ "package.json": LINT }, (repo) => {
      repo.writeFile("package.json", LINT.replace("{", '{"dependencies":{},'));
    }),
  ).toEqual([["dependency-change", "package.json"]]);
});

test("a package.json that goes away, also by a rename, is level 3", async () => {
  expect(
    await signals({ "a/package.json": LINT }, (repo) => {
      repo.git("mv", "a/package.json", "a/old.json");
    }),
  ).toEqual([["command-changed", "a/package.json"]]);
});

test("a file in the place of the folder of a package.json is level 3", async () => {
  expect(
    await signals({ "a/package.json": LINT }, (repo) => {
      repo.git("rm", "--quiet", "a/package.json");
      repo.writeFile("a", "x\n");
    }),
  ).toEqual([["command-changed", "a/package.json"]]);
});

test("a renamed file is looked at in both places", async () => {
  expect(
    await signals({ "a/package.json": LINT }, (repo) => {
      repo.git("mv", "a/package.json", "old.json");
      rmSync(join(repo.dir, "a"), { recursive: true });
      repo.writeFile("a", "x\n");
    }),
  ).toEqual([["command-changed", "a/package.json"]]);
  expect(
    await signals({ "a.json": '{"bin":"a.js"}' }, (repo) => {
      repo.git("mv", "a.json", "package.json");
    }),
  ).toEqual([["command-changed", "package.json"]]);
  expect(
    await signals({ "a.yaml": "scriptShell: /bin/true\n" }, (repo) => {
      repo.git("mv", "a.yaml", "pnpm-workspace.yaml");
    }),
  ).toEqual([["command-changed", "pnpm-workspace.yaml"]]);
});

test("a package.json that becomes a link with the same text is level 3", async () => {
  expect(
    await signals({ "package.json": LINT }, (repo) => {
      repo.writeFile("a.json", LINT);
      rmSync(join(repo.dir, "package.json"));
      symlinkSync("a.json", join(repo.dir, "package.json"));
    }),
  ).toEqual([["command-changed", "package.json"]]);
});

test("a folder that becomes a link to one with the same package.json is level 3", async () => {
  expect(
    await signals(
      { "a/package.json": LINT, "b/package.json": LINT },
      (repo) => {
        rmSync(join(repo.dir, "a"), { recursive: true });
        symlinkSync("b", join(repo.dir, "a"));
      },
    ),
  ).toEqual([["command-changed", "a/package.json"]]);
});

test("a package.json that Git treats as binary is level 3, and another file is not", async () => {
  const files = {
    ".gitattributes": "*.json -diff\n",
    "a.json": "{}",
    "package.json": LINT,
  };
  expect(
    await signals(files, (repo) => {
      repo.writeFile("a.json", "{ }");
      repo.writeFile("package.json", `${LINT}\n`);
    }),
  ).toEqual([["command-changed", "package.json"]]);
});

test("a script that only the base changed later is not of the change", async () => {
  expect(
    await signals({ "package.json": LINT }, (repo) => {
      repo.writeFile("package.json", LINT.replace("{", '{"dependencies":{},'));
      repo.commit("Add the list");
      repo.git("switch", "--quiet", "main");
      repo.writeFile("package.json", LINT.replace("eslint .", "eslint src"));
      repo.commit("Change the script");
      repo.git("switch", "--quiet", "work");
    }),
  ).toEqual([["dependency-change", "package.json"]]);
});

test("each file that says what a command does is looked at, in any folder", async () => {
  const names = [
    "npm-shrinkwrap.json",
    "package-lock.json",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
  ];
  const paths = ["a/b/", "a/", ""].flatMap((folder) =>
    names.map((name) => folder + name),
  );
  const files = Object.fromEntries(paths.map((path) => [path, LINT]));
  expect(
    await signals(files, (repo) => {
      for (const path of paths) repo.writeFile(path, "{");
    }),
  ).toEqual([["command-changed", ...paths]]);
});

test("without an adapter that knows the commands, a script is a file like any other", async () => {
  const repo = createRepo({ branches: { production: "main" } });
  repo.writeFile("package.json", LINT);
  const { risk } = await runRisk({ cwd: repo.dir, base: null });
  expect(risk?.level).toBe(2);
});

test("only the declared adapter is asked, and only about its files", async () => {
  const adapter = (name: string, files: string[]): Adapter => ({
    name,
    defaults: () => ({ commands: {}, paths: {} }),
    commands: { files, changed: () => true },
  });
  expect(
    await signals(
      { "a.json": "{}" },
      (repo) => repo.git("mv", "a.json", "b.json"),
      [adapter("other", ["**"]), adapter("typescript", ["*.yaml", "b.json"])],
    ),
  ).toEqual([["command-changed", "b.json"]]);
});
