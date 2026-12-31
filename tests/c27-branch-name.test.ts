import { afterEach, expect, test } from "vitest";
import {
  branchName,
  type CheckContext,
  runChecks,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { runGate } from "../src/core/commands/gate.js";
import { parseConfig } from "../src/core/config/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

/** A repository on that branch, which is new unless it is main. */
function createRepo(branch: string): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  if (branch !== "main") {
    repo.git("switch", "--quiet", "--create", branch);
  }
  return repo;
}

function context(repo: FixtureRepo, exempt: string[] = []): CheckContext {
  const branches = { production: "main", exempt };
  const result = parseConfig(JSON.stringify({ branches }));
  if (!result.ok) throw new Error("the configuration is not valid");
  const commit = repo.git("rev-parse", "main");
  return {
    root: repo.dir,
    base: { ref: "main", commit, mergeBase: commit },
    config: result.config,
    change: { files: [] },
  };
}

function run(repo: FixtureRepo, exempt?: string[]): unknown {
  return branchName.run(context(repo, exempt), new AbortController().signal);
}

/** The result for a branch without the format, with its name as shown. */
function fail(shown: string): unknown {
  return {
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "branch-name-format",
        message: `The branch \`${shown}\` is not named \`t<milestone>-<number>-<short-name>\` or \`<type>-<short-name>\`.`,
        fix: "Rename it with `git branch -m <new-name>`.",
        patch: null,
      },
    ],
  };
}

test.each([
  "t1-16-branch-name",
  "t12-3-a",
  "t0-1-a1-b2",
  "t0-1-a-b-c",
  "t1-2-3",
  "feat-x",
  "fix-typo",
  "docs-readme-2",
  "test-x",
  "build-x",
  "ci-x",
  "chore-x",
  "refactor-x",
  "fix-2-a-b",
])("a branch with one of the formats passes: %s", (branch) => {
  expect(run(createRepo(branch))).toStrictEqual({ status: "pass" });
});

test.each([
  "work",
  "main",
  "fix/typo",
  "feature-x",
  "fix",
  "t1-16",
  "t1-16-",
  "t1-x",
  "t-1-2-x",
  "t1--x",
  "T1-16-x",
  "t1-16-X",
  "fix-Typo",
  "Fix-typo",
  "fix-",
  "fix--a",
  "fix-a--b",
  "t1-16-a--b",
  "fix-a_b",
  "fix-a-",
  "xt1-16-a",
  "hotfix-a",
  "t1-16-a_b",
  "t1-16-a-",
  "t1-16-a-b_c",
  "t1-16-a-B",
  "fix-a-b_c",
  "fix-a-B",
  "a/t1-16-a",
  "a/fix-a",
  "t1-16-a/b",
  "fix-a/b",
])("a branch without the formats blocks: %s", (branch) => {
  expect(run(createRepo(branch))).toStrictEqual(fail(branch));
});

test.each([
  ["work-\u009bx", "work-?x"],
  ["fix-a\u00f1o", "fix-a?o"],
  ["t1-16-a\u00f1o", "t1-16-a?o"],
])("the message shows only visible ASCII: %j", (branch, shown) => {
  expect(run(createRepo(branch))).toStrictEqual(fail(shown));
});

test.each([
  ["dependabot/npm/x", ["dependabot/**"], true],
  ["dependabot/npm/x", ["bot/**", "dependabot/**"], true],
  ["dependabot/npm/x", ["dependabot/**", "bot/**"], true],
  ["dependabot/npm/x", ["dependabot/*/x"], true],
  ["dependabot/npm/x", [], false],
  ["dependabot/npm/x", ["dependabot/*"], false],
  ["dependabot/npm/x", ["npm/**"], false],
  ["a/dependabot/x", ["dependabot/**"], false],
  ["dependabots/x", ["dependabot/**"], false],
  ["Dependabot/x", ["dependabot/**"], false],
  ["fix-typo", ["dependabot/**"], true],
])("the branch %s with %j exempt passes: %s", (branch, exempt, passes) => {
  expect(run(createRepo(branch), exempt)).toStrictEqual(
    passes ? { status: "pass" } : fail(branch),
  );
});

test("the name the gate gives is the one that is exempt", () => {
  const given = context(createRepo("work"), ["dependabot/**"]);
  const signal = new AbortController().signal;
  const judge = (branch: string): unknown =>
    branchName.run({ ...given, branch }, signal);
  expect(judge("dependabot/npm/x")).toStrictEqual({ status: "pass" });
  expect(judge("other/npm/x")).toStrictEqual(fail("other/npm/x"));
});

test("without a branch it is not covered", () => {
  const repo = createRepo("fix-typo");
  repo.git("switch", "--quiet", "--detach");
  expect(run(repo)).toStrictEqual({
    status: "not-covered",
    message: "HEAD is not on a branch",
  });
});

test("it runs at every level and blocks", async () => {
  const given = context(createRepo("fix-typo"));
  for (const level of [0, 1, 2, 3] as const) {
    expect(await runChecks([branchName], given, level)).toMatchObject([
      { id: "C27", name: "branch-name", effect: "block", status: "pass" },
    ]);
  }
});

test("a branch that cannot be read is an error", async () => {
  const repo = createRepo("fix-typo");
  const given = context(repo);
  repo.writeFile(".git/HEAD", "not a reference\n");
  expect(await runChecks([branchName], given, 0)).toMatchObject([
    { status: "error" },
  ]);
});

/** A repository on main whose configuration leaves C27 and C09. */
function createConfiguredRepo(exempt: string[] = []): FixtureRepo {
  const repo = createRepo("main");
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main", exempt },
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C27") },
    }),
  );
  repo.commit("Add the configuration");
  return repo;
}

test("check blocks a documentation change on a badly named branch", async () => {
  const repo = createConfiguredRepo();
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("README.md", "# Another title\n");
  repo.commit("Update the readme");

  const blocked = await runCheck({ cwd: repo.dir, base: null });
  expect(blocked.result).toBe("blocked");
  expect(blocked.risk?.level).toBe(0);
  expect(blocked.findings).toMatchObject([
    { check: "C27", rule: "branch-name-format" },
  ]);

  repo.git("branch", "-m", "fix-work");
  const passed = await runCheck({ cwd: repo.dir, base: null });
  expect(passed.result).toBe("pass");
  expect(passed.checks.map((check) => check.id)).toEqual(["C27"]);
});

test("check blocks a change made on the base branch", async () => {
  const repo = createConfiguredRepo();
  repo.writeFile("add.ts", "export const one = 1;\n");

  const report = await runCheck({ cwd: repo.dir, base: "main" });
  expect(report.result).toBe("blocked");
  expect(report.findings).toMatchObject([
    { check: "C27", rule: "branch-name-format" },
  ]);
});

test("a change cannot exempt its own branch: the base decides", async () => {
  const judge = async (exempt: string[]): Promise<unknown> => {
    const repo = createConfiguredRepo(exempt);
    repo.git("switch", "--quiet", "--create", "bot/x");
    const text = repo.git("show", "main:kletus.json");
    const config = JSON.parse(text) as { branches: object };
    const branches = { ...config.branches, exempt: ["bot/**"] };
    repo.writeFile("kletus.json", JSON.stringify({ ...config, branches }));
    repo.writeFile("README.md", "# Another title\n");
    const head = repo.commit("Exempt this branch");
    const report = await runGate({
      cwd: repo.dir,
      base: "main",
      branch: "bot/x",
    });
    expect(report.head).toBe(head);
    return report.result;
  };
  expect(await judge([])).toBe("blocked");
  expect(await judge(["bot/**"])).toBe("pass");
});
