import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type CheckContext,
  linkedTask,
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

const TASK = "docs/tasks/T1.12.md";
const C1 = "\u009b";

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

function addTasks(repo: FixtureRepo, tasks: string[]): void {
  for (const path of tasks) repo.writeFile(path, "# A task\n");
}

/** A repository with those files in main, on a new branch with that name. */
function createRepo(tasks: string[], branch: string): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  addTasks(repo, ["docs/readme.txt", ...tasks]);
  repo.commit("Add the tasks");
  repo.git("switch", "--quiet", "--create", branch);
  return repo;
}

function context(
  repo: FixtureRepo,
  folders: string[] = ["docs/tasks/**"],
): CheckContext {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      paths: { tasks: folders },
    }),
  );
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

function run(repo: FixtureRepo, folders?: string[]): unknown {
  return linkedTask.run(context(repo, folders), new AbortController().signal);
}

function pass(task: string): unknown {
  return { status: "pass", message: `task ${task}` };
}

function fail(rule: string, message: string, fix: string): unknown {
  return {
    status: "fail",
    findings: [{ file: null, line: null, rule, message, fix, patch: null }],
  };
}

function noTask(branch: string): unknown {
  return fail(
    "no-linked-task",
    `The branch \`${branch}\` names no task of the base branch.`,
    "Name the branch after the file of its task, without .md; the task has to be in the base branch.",
  );
}

function ambiguous(branch: string, tasks: string[]): unknown {
  return fail(
    "ambiguous-task",
    `The branch \`${branch}\` names ${String(tasks.length)} tasks: ${tasks.join(", ")}.`,
    "Rename the branch so that it names one task.",
  );
}

test.each([
  ["at the start", "t1-12-linked-task", [TASK], TASK],
  ["the whole name", "t1-12", [TASK], TASK],
  ["at the end", "feat-t1-12", [TASK], TASK],
  ["in the middle", "feat-t1-12-x", [TASK], TASK],
  ["not a shorter one", "t1-12-x", ["docs/tasks/T1.1.md", TASK], TASK],
  [
    "upper case in the branch",
    "feat/AP_11-thing",
    ["docs/tasks/ap-11.md"],
    "docs/tasks/ap-11.md",
  ],
  [
    "upper case in both",
    "feat/AP_11-thing",
    ["docs/tasks/AP.11.md"],
    "docs/tasks/AP.11.md",
  ],
  ["separators in a row in the branch", "t1--12", [TASK], TASK],
  [
    "separators in a row in the identifier",
    "t1-12",
    ["docs/tasks/T1._12.md"],
    "docs/tasks/T1._12.md",
  ],
  [
    "separators at both ends of the identifier",
    "t2",
    ["docs/tasks/_T2_.md"],
    "docs/tasks/_T2_.md",
  ],
])("a branch names its task: %s", (_name, branch, tasks, task) => {
  expect(run(createRepo(tasks, branch))).toStrictEqual(pass(task));
});

test.each([
  ["another name", "fix-typo", [TASK]],
  ["a longer number", "t1-123-x", ["docs/tasks/T1.1.md", TASK]],
  ["a longer start", "at1-12", [TASK]],
  ["only the folder", "docs-tasks", [TASK]],
  ["another extension", "t3-x", ["docs/tasks/T3.ts"]],
  ["another extension, named whole", "t3-ts-x", ["docs/tasks/T3.ts"]],
  ["the extension in upper case", "t3-x", ["docs/tasks/T3.MD"]],
  ["another folder", "t3-x", ["docs/other/T3.md"]],
  ["an empty identifier", "fix-typo", ["docs/tasks/---.md"]],
  ["an empty identifier and an empty branch", "_", ["docs/tasks/---.md"]],
])("a branch that names no task blocks: %s", (_name, branch, tasks) => {
  expect(run(createRepo(tasks, branch))).toStrictEqual(noTask(branch));
});

test.each([
  ["a shorter one too", "t1-12-linked-task", [TASK, "docs/tasks/t1.md"]],
  ["two folders", "t2", ["docs/tasks/a/T2.md", "docs/tasks/b/T2.md"]],
  [
    "three tasks",
    "t1-t2-t3",
    ["docs/tasks/T1.md", "docs/tasks/T2.md", "docs/tasks/T3.md"],
  ],
])("a branch that names several tasks blocks: %s", (_name, branch, tasks) => {
  expect(run(createRepo(tasks, branch))).toStrictEqual(
    ambiguous(branch, tasks),
  );
});

test("the messages carry no control characters", () => {
  const repo = createRepo([TASK, "docs/tasks/T1.md"], `work-${C1}x`);
  expect(run(repo)).toStrictEqual(noTask("work-?x"));

  repo.git("switch", "--quiet", "--create", `t1-12-${C1}x`);
  expect(run(repo)).toStrictEqual(
    ambiguous("t1-12-?x", [TASK, "docs/tasks/T1.md"]),
  );
});

test("a task that the change adds does not count", () => {
  const repo = createRepo([], "t1-12-x");
  addTasks(repo, [TASK]);
  expect(run(repo)).toStrictEqual(noTask("t1-12-x"));

  repo.commit("Add the task");
  expect(run(repo)).toStrictEqual(noTask("t1-12-x"));
});

test("a task that the base got after the branch was cut counts", () => {
  const repo = createRepo([], "t1-12-x");
  repo.git("switch", "--quiet", "main");
  addTasks(repo, [TASK]);
  repo.commit("Add the task");
  repo.git("switch", "--quiet", "t1-12-x");

  expect(run(repo)).toStrictEqual(pass(TASK));
});

test("a task that the change deletes counts", () => {
  const repo = createRepo([TASK], "t1-12-x");
  rmSync(join(repo.dir, TASK));
  repo.commit("Delete the task");

  expect(run(repo)).toStrictEqual(pass(TASK));
});

test("it is not covered without task folders or without a branch", () => {
  const repo = createRepo([TASK], "t1-12-x");
  const noFolders = {
    status: "not-covered",
    message: "no task folders are declared",
  };
  expect(run(repo, [])).toStrictEqual(noFolders);

  repo.git("checkout", "--quiet", "--detach");
  expect(run(repo, [])).toStrictEqual(noFolders);
  expect(run(repo)).toStrictEqual({
    status: "not-covered",
    message: "HEAD is not on a branch",
  });
});

test("it runs at levels 1 to 3 and blocks", async () => {
  const given = context(createRepo([TASK], "t1-12-x"));

  expect(await runChecks([linkedTask], given, 0)).toEqual([]);
  for (const level of [1, 2, 3] as const) {
    expect(await runChecks([linkedTask], given, level)).toMatchObject([
      { id: "C03", name: "linked-task", effect: "block", status: "pass" },
    ]);
  }
});

test("a base that cannot be read is an error", async () => {
  const given = context(createRepo([TASK], "t1-12-x"));
  given.base.commit = "0".repeat(40);

  expect(await runChecks([linkedTask], given, 1)).toMatchObject([
    { status: "error", message: `commit ${"0".repeat(40)} does not exist` },
  ]);
});

test("check blocks a change without a task and passes one with it", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      paths: { tasks: ["docs/tasks/**"] },
      checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C03") },
    }),
  );
  addTasks(repo, ["docs/tasks/T1.1.md"]);
  repo.commit("Add the configuration and a task");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("add.ts", "export const one = 1;\n");

  const blocked = await runCheck({ cwd: repo.dir, base: null });
  expect(blocked.result).toBe("blocked");
  expect(blocked.findings).toMatchObject([
    { check: "C03", rule: "no-linked-task" },
  ]);

  repo.git("switch", "--quiet", "--create", "t1-1-work");
  const passed = await runCheck({ cwd: repo.dir, base: null });
  expect(passed.result).toBe("pass");
  expect(passed.checks.map((check) => check.id)).toEqual(["C03", "C09"]);
});
