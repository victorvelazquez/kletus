import { afterEach, expect, test } from "vitest";
import {
  type CheckContext,
  commitMessage,
  runChecks,
} from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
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

/** A repository on a new branch, work, without commits of its own. */
function createRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

/** Adds a commit without changes and returns its id. */
function commit(repo: FixtureRepo, message: string): string {
  repo.git("commit", "--quiet", "--allow-empty", `--message=${message}`);
  return repo.git("rev-parse", "HEAD");
}

function merge(repo: FixtureRepo, commitOrBranch: string): void {
  repo.git("merge", "--quiet", "--no-ff", "--no-edit", commitOrBranch);
}

function context(repo: FixtureRepo): CheckContext {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) throw new Error("the configuration is not valid");
  return {
    root: repo.dir,
    base: {
      ref: "main",
      commit: repo.git("rev-parse", "main"),
      mergeBase: repo.git("merge-base", "main", "HEAD"),
    },
    config: result.config,
    change: { files: [] },
  };
}

function run(repo: FixtureRepo): unknown {
  return commitMessage.run(context(repo), new AbortController().signal);
}

const PASS = { status: "pass" };

function fail(...commits: string[]): unknown {
  return {
    status: "fail",
    findings: commits.map((id) => ({
      file: null,
      line: null,
      rule: "commit-message-format",
      message: `Commit \`${id.slice(0, 7)}\` does not have a subject of the form \`type(scope): result\`.`,
      fix: "Reword it with one of the types feat, fix, docs, test, build, ci, chore and refactor.",
      patch: null,
    })),
  };
}

test.each([
  "feat(x): y",
  "fix(x): y",
  "docs(x): y",
  "test(x): y",
  "build(x): y",
  "ci(x): y",
  "chore(x): y",
  "refactor(x): y",
  "build(deps-dev): y",
  "feat(core/git.show): y",
])("a subject with the format passes: %s", (subject) => {
  const repo = createRepo();
  commit(repo, subject);
  expect(run(repo)).toStrictEqual(PASS);
});

test.each([
  "Change a file",
  "feature(x): y",
  "Feat(x): y",
  "feat: y",
  "feat(): y",
  "feat(a b): y",
  "feat(a\tb): y",
  "feat(a\u00a0b): y",
  "feat((a)): y",
  "feat(a(b): y",
  "feat(a)b): y",
  "feat(x):y",
  "feat(x):  y",
  "feat(x):\ty",
  "feat(x): \u00a0y",
  "feat(x):",
  " feat(x): y",
  "feat(x) y",
  'Revert "feat(x): y"',
  "fixup! feat(x): y",
])("a subject without the format blocks: %s", (subject) => {
  const repo = createRepo();
  const id = commit(repo, subject);
  // Git may clean a message: the case has to be the one that it says.
  expect(repo.git("log", "-1", "--format=[%s]")).toBe(`[${subject}]`);
  expect(run(repo)).toStrictEqual(fail(id));
});

test("a merge commit is not read", () => {
  const repo = createRepo();
  commit(repo, "feat(x): y");
  repo.git("switch", "--quiet", "main");
  commit(repo, "Advance main");
  repo.git("switch", "--quiet", "work");
  merge(repo, "main");

  expect(repo.git("log", "-1", "--format=%s")).toMatch(/^Merge branch/);
  expect(run(repo)).toStrictEqual(PASS);
});

test("a merge of three branches is not read, and a root commit is", () => {
  const repo = createRepo();
  for (const branch of ["one", "two"]) {
    repo.git("switch", "--quiet", "--create", branch, "main");
    commit(repo, `feat(${branch}): y`);
  }
  repo.git("switch", "--quiet", "work");
  commit(repo, "feat(x): y");
  repo.git("merge", "--quiet", "--no-edit", "one", "two");
  expect(repo.git("log", "-1", "--format=%P").split(" ")).toHaveLength(3);
  expect(run(repo)).toStrictEqual(PASS);

  const tree = repo.git("rev-parse", "HEAD^{tree}");
  const root = repo.git("commit-tree", tree, "-m", "Another root");
  repo.git(
    "merge",
    "--quiet",
    "--no-edit",
    "--allow-unrelated-histories",
    root,
  );
  expect(run(repo)).toStrictEqual(fail(root));
});

test("there is one finding for each commit, the oldest first", () => {
  const repo = createRepo();
  const first = commit(repo, "First");
  commit(repo, "feat(x): y");
  const third = commit(repo, "Third");

  expect(run(repo)).toStrictEqual(fail(first, third));
});

test("the commits of the base are not read", () => {
  const repo = createRepo();
  commit(repo, "feat(x): y");

  expect(repo.git("log", "-1", "--format=%s", "main")).toBe("Initial commit");
  expect(run(repo)).toStrictEqual(PASS);
});

test("nor are they with two common ancestors", () => {
  const repo = createRepo();
  // Whichever ancestor Git picks as the merge base, the other one is a commit
  // without the format that is already in the base.
  const first = commit(repo, "First of work");
  repo.git("switch", "--quiet", "main");
  const advance = commit(repo, "Advance main");
  merge(repo, "work");
  repo.git("switch", "--quiet", "work");
  merge(repo, advance);
  commit(repo, "feat(x): y");

  const ancestors = repo.git("merge-base", "--all", "main", "HEAD").split("\n");
  expect(ancestors.sort()).toEqual([first, advance].sort());
  expect(run(repo)).toStrictEqual(PASS);
});

test("a change without commits passes", () => {
  const repo = createRepo();
  repo.writeFile("add.ts", "export const one = 1;\n");
  expect(run(repo)).toStrictEqual(PASS);
});

test("the body is not read", () => {
  const repo = createRepo();
  commit(repo, "feat(x): y\n\nAny text\nfeat: at all");
  const id = commit(repo, "Any text\n\nfeat(x): y");
  expect(run(repo)).toStrictEqual(fail(id));
});

test("it runs at every level and blocks", async () => {
  const given = context(createRepo());
  for (const level of [0, 1, 2, 3] as const) {
    expect(await runChecks([commitMessage], given, level)).toMatchObject([
      { id: "C26", name: "commit-message", effect: "block", status: "pass" },
    ]);
  }
});

test("a base that cannot be read is an error", async () => {
  const given = context(createRepo());
  given.base.commit = "0".repeat(40);
  expect(await runChecks([commitMessage], given, 0)).toMatchObject([
    { status: "error" },
  ]);
});

test("check blocks a documentation change with a bad subject", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C26") },
    }),
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("README.md", "# Another title\n");
  repo.commit("Update the readme");

  const blocked = await runCheck({ cwd: repo.dir, base: null });
  expect(blocked.result).toBe("blocked");
  expect(blocked.risk?.level).toBe(0);
  expect(blocked.findings).toMatchObject([
    { check: "C26", rule: "commit-message-format" },
  ]);

  repo.git("commit", "--quiet", "--amend", "--message=docs(readme): update it");
  const passed = await runCheck({ cwd: repo.dir, base: null });
  expect(passed.result).toBe("pass");
  expect(passed.risk?.level).toBe(0);
  expect(passed.checks.map((check) => check.id)).toEqual(["C26"]);
});

function runTitled(repo: FixtureRepo, title: string): unknown {
  return commitMessage.run(
    { ...context(repo), title },
    new AbortController().signal,
  );
}

const BAD_TITLE = {
  file: null,
  line: null,
  rule: "title-format",
  message:
    "The title of the pull request does not have the form `type(scope): result`.",
  fix: "Edit it, in one line and without invisible characters, with one of the types feat, fix, docs, test, build, ci, chore and refactor.",
  patch: null,
};

test.each([
  "feat(add): add two numbers (#12)",
  "docs(es): añadir «números» \u{1f600}",
  "feat(add): add\u00a0two",
])("the title %j passes", (title) => {
  const repo = createRepo();
  commit(repo, "fix(add): add");
  expect(runTitled(repo, title)).toStrictEqual(PASS);
});

test.each([
  "",
  " ",
  "Add two numbers",
  " feat(add): add",
  "feat(add):  add",
  'Revert "feat(add): add"',
  "feat(add): add\nmore",
  "feat(add): add\rmore",
  "feat(add): add\n",
  "\nfeat(add): add",
  "Add\nfeat(add): add",
  "feat(add): add\tmore",
  "feat(add): add\u001b[2J",
  "feat(add): add\u009b2J",
  "feat(add): add\u202emore",
  "feat(add): add\u200b",
  "feat(add): \u200badd",
  "feat(a\u200bdd): add",
  "feat(add): add\u2028more",
  "feat(add): add\u2029more",
])("the title %j does not pass, and the finding does not copy it", (title) => {
  const repo = createRepo();
  commit(repo, "fix(add): add");
  expect(runTitled(repo, title)).toStrictEqual({
    status: "fail",
    findings: [BAD_TITLE],
  });
});

test("a bad commit and a bad title are two findings", () => {
  const repo = createRepo();
  const id = commit(repo, "Add");
  const alone = fail(id) as { findings: unknown[] };
  expect(runTitled(repo, "Add")).toStrictEqual({
    status: "fail",
    findings: [...alone.findings, BAD_TITLE],
  });
  expect(runTitled(repo, "feat(add): add")).toStrictEqual(alone);
});

test("a title is looked at without any commit", () => {
  expect(runTitled(createRepo(), "Add")).toStrictEqual({
    status: "fail",
    findings: [BAD_TITLE],
  });
});
