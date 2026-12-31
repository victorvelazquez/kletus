import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { text as readText } from "node:stream/consumers";
import { afterEach, beforeAll, expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { run } from "../src/cli.js";
import { runCheck } from "../src/core/commands/check.js";
import { renderJson } from "../src/core/report/index.js";
import { PROFILES } from "../src/profiles/index.js";
import {
  createTypescriptRepo,
  skipTypescriptTest,
} from "./helpers/complete-repo.ts";
import { OTHER_CHECKS } from "./helpers/config.ts";
import { REPOSITORY, startFakeGitHub, TOKEN } from "./helpers/fake-github.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const projectRoot = join(import.meta.dirname, "..");

// npm run check runs the tests before the build, so dist/ may not exist yet:
// this file builds it itself, once.
beforeAll(() => {
  const build = spawnSync(
    join(projectRoot, "node_modules", ".bin", "tsc"),
    ["-p", "tsconfig.build.json"],
    { cwd: projectRoot, encoding: "utf8" },
  );
  if (build.error) throw build.error;
  if (build.status !== 0) {
    throw new Error(`the build failed:\n${build.stdout}${build.stderr}`);
  }
}, 120_000);

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

test("the built command prints the same text and ends with the same code as run", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ branches: { production: "main" }, checks: { notApplicable: OTHER_CHECKS } })}\n`,
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("added.txt", "line\n".repeat(601));
  repo.commit("Add 601 lines");

  const built = spawnSync(
    process.execPath,
    [join(projectRoot, "dist", "cli.js"), "check", "--json"],
    { cwd: repo.dir, encoding: "utf8" },
  );
  const expected = await run(["check", "--json"], { cwd: repo.dir });

  expect(expected.exitCode).toBe(1);
  expect({
    exitCode: built.status,
    stdout: built.stdout,
    stderr: built.stderr,
  }).toEqual(expected);
});

test(
  "the built command prints the report of runCheck, with every check and the real tools",
  { timeout: 150_000 },
  async () => {
    const repo = createTypescriptRepo();
    skipTypescriptTest(repo);

    const built = spawnSync(
      process.execPath,
      [join(projectRoot, "dist", "cli.js"), "check", "--json"],
      { cwd: repo.dir, encoding: "utf8" },
    );
    const report = await runCheck({
      cwd: repo.dir,
      base: null,
      extensions: { adapters: ADAPTERS, profiles: PROFILES },
    });

    expect(report.checks).toHaveLength(12);
    expect(built.stdout).toBe(renderJson(report));
    expect(built.stderr).toBe("");
    expect(built.status).toBe(1);
  },
);

test("the built risk command prints the same text and ends with the same code as run", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ branches: { production: "main" } })}\n`,
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("added.txt", "line\n");

  const built = spawnSync(
    process.execPath,
    [join(projectRoot, "dist", "cli.js"), "risk", "--json"],
    { cwd: repo.dir, encoding: "utf8" },
  );
  const expected = await run(["risk", "--json"], { cwd: repo.dir });

  expect(expected.exitCode).toBe(0);
  expect(expected.stdout).toContain('"command": "risk"');
  expect({
    exitCode: built.status,
    stdout: built.stdout,
    stderr: built.stderr,
  }).toEqual(expected);
});

test("the built command writes a usage error to standard error", async () => {
  const built = spawnSync(
    process.execPath,
    [join(projectRoot, "dist", "cli.js"), "chekc"],
    { encoding: "utf8" },
  );
  const expected = await run(["chekc"]);

  expect(expected.exitCode).toBe(3);
  expect({
    exitCode: built.status,
    stdout: built.stdout,
    stderr: built.stderr,
  }).toEqual(expected);
});

test("the built publish command takes its environment from the process", async () => {
  const server = await startFakeGitHub();
  // Not spawnSync: the server is in this process.
  const publish = (env: NodeJS.ProcessEnv): Promise<unknown[]> => {
    const child = spawn(
      process.execPath,
      [
        join(projectRoot, "dist", "cli.js"),
        "publish",
        `--read=${join(projectRoot, "package.json")}`,
        "--run=nothing",
      ],
      { env },
    );
    const code = new Promise((resolve) => child.on("close", resolve));
    return Promise.all([code, readText(child.stdout), readText(child.stderr)]);
  };
  const env = {
    GITHUB_TOKEN: TOKEN,
    GITHUB_API_URL: server.url,
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_RUN_ATTEMPT: "1",
    KLETUS_PR: "7",
    KLETUS_HEAD: "a".repeat(40),
    KLETUS_BASE_REF: "main",
    KLETUS_BRANCH: "a",
    KLETUS_TITLE: "a",
    KLETUS_RUN_URL: "https://example.invalid/run",
    KLETUS_READ_ATTEMPT: "1",
  };

  expect(await publish(env)).toEqual([
    3,
    "",
    "The environment does not have a valid KLETUS_RUN_ATTEMPT\n",
  ]);
  expect(server.requests).toEqual([]);

  const [code, stdout] = await publish({ ...env, KLETUS_RUN_ATTEMPT: "" });
  expect(code).toBe(2);
  // The file of each half is its own: only the one of "read" is there.
  expect(stdout).toContain(
    'The report of the half "read" cannot be used: schema is not valid.',
  );
  expect(server.statuses).toMatchObject([{ state: "error" }]);
});
