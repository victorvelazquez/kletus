import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { run } from "../src/cli.js";
import { runCheck } from "../src/core/commands/check.js";
import { runGate } from "../src/core/commands/gate.js";
import { runRisk } from "../src/core/commands/risk.js";
import {
  renderJson,
  renderRiskJson,
  renderRiskText,
  renderText,
} from "../src/core/report/index.js";
import { PROFILES } from "../src/profiles/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

const USAGE = `Usage: kletus check [--json] [--base <ref>]
       kletus risk [--json] [--base <ref>]
       kletus gate [--json] --base <ref> --branch <name> [--only read|run]
                   [--title <text>]
       kletus publish --read <file> --run <file>
       kletus --version
`;

const EXTENSIONS = { adapters: ADAPTERS, profiles: PROFILES };

// Only C09 runs: the other checks are declared not applicable.
const MINIMAL = {
  branches: { production: "main" },
  checks: { notApplicable: OTHER_CHECKS },
};

const open: FixtureRepo[] = [];
const folders: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const repo of open.splice(0)) repo.cleanup();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * A copy of the fixture where main has the configuration and a branch named
 * work has one more commit, which adds a file with that many lines.
 */
function createRepo(added: number): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile("kletus.json", `${JSON.stringify(MINIMAL)}\n`);
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile(
    "added.txt",
    Array.from({ length: added }, (_, i) => `line ${String(i + 1)}\n`).join(""),
  );
  repo.commit("Add lines");
  return repo;
}

test("--version prints only the version from package.json", async () => {
  expect(await run(["--version"])).toEqual({
    exitCode: 0,
    stdout: `${manifest.version}\n`,
    stderr: "",
  });
});

test("check ends with 1 for a change over the limit and 0 for a small one", async () => {
  const large = await run(["check", "--json"], { cwd: createRepo(601).dir });
  const small = await run(["check", "--json"], { cwd: createRepo(5).dir });

  expect(large.exitCode).toBe(1);
  expect(small.exitCode).toBe(0);
});

test("check ends with 2 outside a repository, with the report on standard output", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kletus-cli-"));
  folders.push(cwd);

  expect(await run(["check", "--json"], { cwd })).toEqual({
    exitCode: 2,
    stdout: renderJson(await runCheck({ cwd, base: null })),
    stderr: "",
  });
});

test("--json prints the report as JSON", async () => {
  const cwd = createRepo(601).dir;

  const result = await run(["check", "--json"], { cwd });

  expect(result.stdout).toBe(renderJson(await runCheck({ cwd, base: null })));
  expect(result.stderr).toBe("");
});

test("without --json, check prints the readable report", async () => {
  const cwd = createRepo(601).dir;

  const result = await run(["check"], { cwd });

  expect(result.stdout).toBe(renderText(await runCheck({ cwd, base: null })));
  expect(result.stdout.split("\n")[0]).toBe("kletus check: blocked");
  expect(result.stderr).toBe("");
});

test("--base reaches the command", async () => {
  const repo = createRepo(5);
  const commit = repo.git("rev-parse", "main");

  const result = await run(["check", "--json", "--base", commit], {
    cwd: repo.dir,
  });

  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ base: { ref: commit } });
});

test("when --base is repeated, the last one counts", async () => {
  const repo = createRepo(5);
  const commit = repo.git("rev-parse", "main");

  const result = await run(
    ["check", "--json", "--base", "missing", "--base", commit],
    { cwd: repo.dir },
  );

  expect(JSON.parse(result.stdout)).toMatchObject({ base: { ref: commit } });
});

test("without a folder, check runs in the current one", async () => {
  const cwd = createRepo(5).dir;
  vi.spyOn(process, "cwd").mockReturnValue(cwd);

  const result = await run(["check", "--json"]);

  expect(JSON.parse(result.stdout)).toMatchObject({ result: "pass" });
  expect(result.stdout).toBe(
    renderJson(await runCheck({ cwd, base: null, extensions: EXTENSIONS })),
  );
});

test("risk --json prints the result as JSON and ends with 0", async () => {
  const cwd = createRepo(5).dir;

  expect(await run(["risk", "--json"], { cwd })).toEqual({
    exitCode: 0,
    stdout: renderRiskJson(await runRisk({ cwd, base: null })),
    stderr: "",
  });
});

test("without --json, risk prints the readable result", async () => {
  const cwd = createRepo(5).dir;

  const result = await run(["risk"], { cwd });

  expect(result.stdout).toBe(
    renderRiskText(await runRisk({ cwd, base: null })),
  );
  expect(result.stdout.split("\n")[0]).toBe("kletus risk: level 2");
  expect(result.stderr).toBe("");
});

test("--base reaches the risk command", async () => {
  const repo = createRepo(5);
  const commit = repo.git("rev-parse", "main");

  const result = await run(["risk", "--json", "--base", commit], {
    cwd: repo.dir,
  });

  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ base: { ref: commit } });
});

test("risk ends with 2 outside a repository, with the result on standard output", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "kletus-cli-"));
  folders.push(cwd);

  expect(await run(["risk", "--json"], { cwd })).toEqual({
    exitCode: 2,
    stdout: renderRiskJson(await runRisk({ cwd, base: null })),
    stderr: "",
  });
});

test("risk ends with 0 for a change of level 3, and for one check blocks", async () => {
  const level3 = createRepo(5);
  level3.writeFile(
    "kletus.json",
    `${JSON.stringify({ branches: { production: "main" }, limits: {} })}\n`,
  );
  const large = createRepo(601).dir;

  const result = await run(["risk", "--json"], { cwd: level3.dir });

  expect(JSON.parse(result.stdout)).toMatchObject({ risk: { level: 3 } });
  expect(result.exitCode).toBe(0);
  expect((await run(["risk"], { cwd: large })).exitCode).toBe(0);
});

test("the commands judge with the adapters that exist", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ ...MINIMAL, adapter: "typescript" })}\n`,
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile(
    "add.ts",
    "export const add = (a: number, b: number) => b + a;\n",
  );
  const risk = { level: 1, signals: [{ name: "code", level: 1, files: [] }] };

  const judged = await run(["risk", "--json"], { cwd: repo.dir });
  const checked = await run(["check", "--json"], { cwd: repo.dir });

  expect(JSON.parse(judged.stdout)).toMatchObject({ risk });
  expect(JSON.parse(checked.stdout)).toMatchObject({ risk });
});

test("the commands judge with the profiles that exist", async () => {
  const migration = "prisma/migrations/20261201000000_init/migration.sql";
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ branches: { production: "main" }, adapter: "typescript", profiles: { ".": ["prisma"] } })}\n`,
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile(migration, "-- one\n");

  const judged = await run(["risk", "--json"], { cwd: repo.dir });

  expect(JSON.parse(judged.stdout)).toMatchObject({
    risk: {
      level: 3,
      signals: [{ name: "migration", level: 3, files: [migration] }],
    },
  });
  expect(judged.exitCode).toBe(0);
});

const GATE = ["gate", "--base", "main", "--branch"];

test("gate ends with 1 for a change over the limit and 0 for a small one", async () => {
  const over = await run([...GATE, "work"], { cwd: createRepo(601).dir });
  expect(over).toMatchObject({ exitCode: 1, stderr: "" });
  const small = await run([...GATE, "work"], { cwd: createRepo(5).dir });
  expect(small).toMatchObject({ exitCode: 0, stderr: "" });
});

test("gate ends with 2 outside a repository, with the report on standard output", async () => {
  const folder = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  folders.push(folder);
  const result = await run([...GATE, "work"], { cwd: folder });
  expect(result).toMatchObject({ exitCode: 2, stderr: "" });
  expect(result.stdout).toContain("kletus gate: incomplete\nError (git): ");
});

test("gate --json prints its report, and without it the readable one, with the commit", async () => {
  const repo = createRepo(5);
  const report = await runGate({
    cwd: repo.dir,
    base: "main",
    branch: "work",
    extensions: EXTENSIONS,
  });
  const json = await run([...GATE, "work", "--json"], { cwd: repo.dir });
  expect(json.stdout).toBe(renderJson(report));
  const { stdout } = await run([...GATE, "work"], { cwd: repo.dir });
  const short = (ref: string): string => repo.git("rev-parse", ref).slice(0, 7);
  expect(stdout.split("\n").slice(0, 3)).toEqual([
    "kletus gate: pass",
    `Base: main (${short("main")}), configuration from the base branch`,
    `Commit: ${short("work")}`,
  ]);
});

test.each(["read", "run"] as const)(
  "--only %s reaches the gate",
  async (only) => {
    const repo = createRepo(5);
    const args = [...GATE, "work", "--only", only];
    const { exitCode, stdout } = await run(args, { cwd: repo.dir });
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`kletus gate (${only}): pass\n`);
    const json = await run([...args, "--json"], { cwd: repo.dir });
    expect(JSON.parse(json.stdout)).toMatchObject({ only });
  },
);

test("--base reaches the gate", async () => {
  const repo = createRepo(5);
  const commit = repo.git("rev-parse", "main");
  const result = await run(
    ["gate", "--json", "--base", commit, "--branch", "work"],
    { cwd: repo.dir },
  );
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ base: { ref: commit } });
});

test("--branch reaches the gate, and a name that starts with a hyphen goes after =", async () => {
  const repo = createRepo(5);
  repo.git("switch", "--quiet", "main");
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      ...MINIMAL,
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C27") },
    }),
  );
  repo.commit("Judge the name of the branch");
  const gate = (...branch: string[]) =>
    run(["gate", "--base", "main", ...branch], { cwd: repo.dir });
  expect((await gate("--branch", "fix-a")).exitCode).toBe(0);
  const bad = await gate("--branch=-a");
  expect(bad.exitCode).toBe(1);
  expect(bad.stdout).toContain("The branch `-a` is not named");
});

test("--title reaches the gate, also when it is empty", async () => {
  const repo = createRepo(5);
  repo.git("switch", "--quiet", "main");
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      ...MINIMAL,
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C26") },
    }),
  );
  repo.commit("Judge the messages");
  repo.git("switch", "--quiet", "--create", "clean");
  repo.writeFile("small.txt", "line\n");
  repo.commit("fix(repo): add a line");
  const gate = (...title: string[]) =>
    run([...GATE, "clean", ...title], { cwd: repo.dir });
  expect((await gate()).exitCode).toBe(0);
  expect((await gate("--title=fix(repo): add a line")).exitCode).toBe(0);
  for (const title of ["", "-a", "no format"]) {
    const bad = await gate(`--title=${title}`);
    expect(bad.exitCode).toBe(1);
    expect(bad.stdout).toContain("C26 title-format");
  }
  // C26 is one of the checks that read.
  expect((await gate("--title=Add", "--only", "read")).exitCode).toBe(1);
  expect((await gate("--title=Add", "--only", "run")).exitCode).toBe(0);
});

test("the gate judges with the adapters and the profiles that exist", async () => {
  const repo = createRepo(5);
  repo.git("switch", "--quiet", "main");
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      ...MINIMAL,
      adapter: "typescript",
      profiles: { ".": ["prisma"] },
    }),
  );
  repo.commit("Declare an adapter and a profile");
  expect((await run([...GATE, "work"], { cwd: repo.dir })).exitCode).toBe(0);
});

test.each([
  [["gate"]],
  [["gate", "--base", "main"]],
  [["gate", "--branch", "work"]],
  [["gate", "--base", "main", "--branch", ""]],
  [["gate", "--base", "", "--branch", "work"]],
  [["gate", "--base", "main", "--branch", "-a"]],
  [["gate", "extra", "--base", "main", "--branch", "work"]],
  [[...GATE, "work", "--only", "both"]],
  [[...GATE, "work", "--only="]],
  [["check", "--title", "fix(a): b"]],
  [["check", "--title="]],
  [["risk", "--title="]],
  [["--version", "--title="]],
  [[...GATE, "work", "--title", "-a"]],
  [["risk", "--title", "fix(a): b"]],
  [["--version", "--title", "fix(a): b"]],
  [[...GATE, "work", "--title"]],
  [["check", "--only", "read"]],
  [["risk", "--only", "run"]],
  [["--version", "--only", "read"]],
  [["publish"]],
  [["publish", "--read", "a"]],
  [["publish", "--run", "b"]],
  [["publish", "--read=", "--run", "b"]],
  [["publish", "--read", "a", "--run="]],
  [["publish", "extra", "--read", "a", "--run", "b"]],
  [["publish", "--read", "a", "--run", "b", "--json"]],
  [["publish", "--read", "a", "--run", "b", "--title="]],
  [["publish", "--read", "a", "--run", "b", "--version"]],
  [["--read", "a", "--run", "b"]],
  [["check", "--read", "a", "--run", "b"]],
  [["risk", "--read="]],
  [[...GATE, "work", "--run", "b"]],
  [["--version", "--run="]],
  [["check", "--branch", "work"]],
  [["risk", "--branch", "work"]],
  [["--version", "--branch", "work"]],
  [["check", "--branch", ""]],
  [["--version", "--branch", ""]],
  [["risk", "extra"]],
  [["risk", "--jsno"]],
  [["risk", "--version"]],
  [["risk", "--base", ""]],
  [["check", "risk"]],
  [["check", "--jsno"]],
  [["check", "--base"]],
  [["check", "--base", ""]],
  [["check", "extra"]],
  [["chekc"]],
  [["--json"]],
  [["check", "--version"]],
  [["--version", "check"]],
  [[]],
  [["--version", "--json"]],
  [["--version", "--base", "main"]],
  [["--versoin"]],
])("%j is a usage error, with its own exit code", async (args) => {
  expect(await run(args, { cwd: createRepo(5).dir })).toEqual({
    exitCode: 3,
    stdout: "",
    stderr: USAGE,
  });
});
