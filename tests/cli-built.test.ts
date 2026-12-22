import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, beforeAll, expect, test } from "vitest";
import { run } from "../src/cli.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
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
