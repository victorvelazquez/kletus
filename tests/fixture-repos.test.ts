import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFixtureRepo,
  type FixtureName,
  type FixtureRepo,
} from "./helpers/fixture-repo.ts";

const projectRoot = join(import.meta.dirname, "..");
const timeout = 60_000;

interface FixtureCase {
  name: FixtureName;
  file: string;
  before: string;
  after: string;
}

const cases: FixtureCase[] = [
  {
    name: "repo-ts",
    file: "add.ts",
    before: "return a + b;",
    after: "return b + a;",
  },
  {
    name: "repo-py",
    file: "add.py",
    before: "return a + b",
    after: "return b + a",
  },
];

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
}

function changeOneLine(repo: FixtureRepo, fixture: FixtureCase): void {
  const source = readFileSync(join(repo.dir, fixture.file), "utf8");
  expect(source).toContain(fixture.before);
  repo.writeFile(fixture.file, source.replace(fixture.before, fixture.after));
}

// Only what Git tracks or would track: ignored folders such as dist/ and
// caches do not take part in the comparison.
function snapshot(): { status: string; head: string } {
  return {
    status: git(projectRoot, "status", "--porcelain"),
    head: git(projectRoot, "rev-parse", "HEAD"),
  };
}

// Taken when the file loads, before any fixture repo exists, so a change made
// by any test in this file shows up in the comparison.
const before = snapshot();

const open: FixtureRepo[] = [];

function createRepo(name: FixtureName): FixtureRepo {
  const repo = createFixtureRepo(name);
  open.push(repo);
  return repo;
}

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

describe.each(cases)("fixture $name", (fixture) => {
  it("runs its test and check commands", { timeout }, () => {
    const repo = createRepo(fixture.name);

    for (const command of ["test", "check"] as const) {
      const result = repo.run(command);
      expect(result.status, result.stdout + result.stderr).toBe(0);
    }
  });

  it("is a real Git repository", { timeout }, () => {
    const repo = createRepo(fixture.name);

    changeOneLine(repo, fixture);
    repo.commit("Change one line");

    const numstat = git(repo.dir, "diff", "--numstat", "HEAD~1", "HEAD");
    expect(numstat.trim()).toBe(`1\t1\t${fixture.file}`);
  });
});

describe("the real repository", () => {
  it("is not touched by the fixture repos", { timeout }, () => {
    for (const fixture of cases) {
      const repo = createRepo(fixture.name);
      changeOneLine(repo, fixture);
      repo.commit("Change one line");
      repo.run("test");
      repo.run("check");
      repo.cleanup();
    }

    expect(snapshot()).toEqual(before);
  });
});
