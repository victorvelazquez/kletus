import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runGate } from "../src/core/commands/gate.js";
import type { Report } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";
import { skipMarker } from "./helpers/markers.ts";

useCleanGitConfig();

const BRANCH = "fix-lines";

const open: FixtureRepo[] = [];
const folders: string[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const lines = (count: number): string => "line\n".repeat(count);

/** The configuration, with every check but those declared not applicable. */
function config(checks: string[], limit = 600): string {
  return JSON.stringify({
    branches: { production: "main" },
    paths: { tasks: ["docs/tasks/**"] },
    limits: { changedLines: limit },
    checks: {
      notApplicable: [...OTHER_CHECKS, "C09"].filter(
        (id) => !checks.includes(id),
      ),
    },
  });
}

/** main has that configuration, and a branch has one more commit. */
function createRepo(text: string | null, added = 5): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  if (text !== null) {
    repo.writeFile("kletus.json", text);
    repo.writeFile("docs/tasks/T1.md", "# T1\n");
    repo.commit("chore(repo): add the configuration");
  }
  repo.git("switch", "--quiet", "--create", BRANCH);
  repo.writeFile("added.txt", lines(added));
  repo.commit("fix(repo): add lines");
  return repo;
}

/** Leaves the repository as CI does: on the merge of the branch into main. */
function checkOutMerge(repo: FixtureRepo): string {
  repo.git("switch", "--quiet", "--detach", "main");
  repo.git("merge", "--quiet", "--no-ff", "--message", "Merge", BRANCH);
  return repo.git("rev-parse", "HEAD");
}

const gate = (repo: FixtureRepo, branch = BRANCH): Promise<Report> =>
  runGate({ cwd: repo.dir, base: "main", branch });

const statuses = (report: Report): string[] =>
  report.checks.map(({ id, status }) => `${id} ${status}`);

test("a change that loosens the configuration is judged with the one of the base", async () => {
  const repo = createRepo(config(["C09"], 10), 11);
  repo.writeFile("kletus.json", config([], 5000));
  repo.commit("chore(repo): loosen the gate");
  const head = checkOutMerge(repo);
  const main = repo.git("rev-parse", "main");

  const report = await gate(repo);

  expect(report).toMatchObject({
    command: "gate",
    result: "blocked",
    error: null,
    base: { ref: "main", commit: main, mergeBase: main },
    head,
    config: "base",
    risk: { level: 3, signals: [{ name: "gate-config" }] },
  });
  expect(statuses(report)).toEqual(["C09 fail"]);
});

test("a small change passes, on the merge commit and on the branch", async () => {
  const repo = createRepo(config(["C09"], 10));
  const onBranch = await gate(repo);
  expect(onBranch).toMatchObject({
    result: "pass",
    head: repo.git("rev-parse", BRANCH),
  });
  const head = checkOutMerge(repo);
  expect(await gate(repo)).toMatchObject({ result: "pass", head });
});

test("a base without a configuration is an error, whatever the change brings", async () => {
  const repo = createRepo(null);
  repo.writeFile("kletus.json", config(["C09"]));
  repo.commit("chore(repo): add the configuration");

  expect(await gate(repo)).toMatchObject({
    command: "gate",
    result: "incomplete",
    error: { kind: "config", messages: ["kletus.json: not found at main"] },
    base: { ref: "main" },
    config: null,
  });
});

test("a base that does not exist is an error, and the report is of the gate", async () => {
  const repo = createRepo(config(["C09"]));
  const report = await runGate({
    cwd: repo.dir,
    base: "nope",
    branch: BRANCH,
  });
  expect(report).toMatchObject({
    command: "gate",
    result: "incomplete",
    error: { kind: "git", messages: ["base nope does not exist"] },
  });
});

test("the adapters that are given reach the configuration of the base", async () => {
  const text = JSON.stringify({
    ...(JSON.parse(config(["C02"])) as object),
    adapter: "own",
  });
  const repo = createRepo(text);
  const report = await runGate({
    cwd: repo.dir,
    base: "main",
    branch: BRANCH,
    extensions: {
      adapters: [
        {
          name: "own",
          defaults: () => ({ commands: { format: ["true"] }, paths: {} }),
        },
      ],
      profiles: [],
    },
  });
  expect(report.result).toBe("pass");
  expect(statuses(report)).toEqual(["C02 pass"]);
});

test("what is on disk is looked at before the base", async () => {
  const repo = createRepo(config(["C09"]));
  repo.writeFile("new.txt", "x\n");
  const report = await runGate({
    cwd: repo.dir,
    base: "nope",
    branch: BRANCH,
  });
  expect(report.error?.messages).toEqual([
    "the working tree is not what HEAD has: new.txt",
  ]);
});

test("the name of the branch is the one that is given, also on another branch", async () => {
  const repo = createRepo(config(["C03", "C27"]));
  checkOutMerge(repo);
  expect(statuses(await gate(repo, "fix-t1"))).toEqual([
    "C03 pass",
    "C27 pass",
  ]);
  expect(statuses(await gate(repo, "other"))).toEqual(["C03 fail", "C27 fail"]);

  repo.git("switch", "--quiet", "--create", "fix-t1");
  expect(statuses(await gate(repo, "other"))).toEqual(["C03 fail", "C27 fail"]);
});

test("an empty name of the branch is not replaced by the current branch", async () => {
  const repo = createRepo(config(["C03", "C27"]));
  repo.git("switch", "--quiet", "--create", "fix-t1");
  expect((await gate(repo, "fix-t1")).result).toBe("pass");

  const report = await gate(repo, "");
  expect(statuses(report)).toEqual(["C03 fail", "C27 fail"]);
  expect(report.result).toBe("blocked");
});

const DIRTY: [string, (repo: FixtureRepo) => void, string][] = [
  [
    "a file that is not tracked",
    (repo) => {
      repo.writeFile("new\n.txt", "x\n");
    },
    "new?.txt",
  ],
  [
    "an edit",
    (repo) => {
      repo.writeFile("added.txt", "x\n");
    },
    "added.txt",
  ],
  [
    "a staged edit and one more",
    (repo) => {
      repo.writeFile("added.txt", "x\n");
      repo.git("add", "--all");
      repo.writeFile("new.txt", "x\n");
    },
    "added.txt and 1 more",
  ],
];

test.each(DIRTY)(
  "%s on disk stops the gate",
  async (_name, change, expected) => {
    const repo = createRepo(config(["C09"]));
    change(repo);
    expect(await gate(repo)).toMatchObject({
      result: "incomplete",
      error: {
        kind: "git",
        messages: [`the working tree is not what HEAD has: ${expected}`],
      },
      base: null,
      head: null,
    });
  },
);

test("a file that Git ignores does not stop the gate", async () => {
  const repo = createRepo(config(["C09"]));
  repo.writeFile(".gitignore", "out/\n");
  repo.commit("chore(repo): ignore the output");
  repo.writeFile("out/a.txt", "x\n");
  expect((await gate(repo)).result).toBe("pass");
});

test("a shallow clone stops the gate: it hides commits", async () => {
  const repo = createRepo(config(["C09", "C26"]));
  repo.writeFile("added.txt", lines(6));
  repo.commit("not the format");
  repo.writeFile("added.txt", lines(7));
  repo.commit("fix(repo): add a line");
  checkOutMerge(repo);
  expect(statuses(await gate(repo))).toEqual(["C09 pass", "C26 fail"]);

  const clone = mkdtempSync(join(tmpdir(), "kletus-shallow-"));
  folders.push(clone);
  repo.git("clone", "--quiet", "--depth=2", `file://${repo.dir}`, clone);
  expect(
    await runGate({ cwd: clone, base: "HEAD^1", branch: BRANCH }),
  ).toMatchObject({
    result: "incomplete",
    error: {
      kind: "git",
      messages: ["the clone is shallow: fetch the whole history"],
    },
  });
});

test("a repository without commits is an error", async () => {
  const repo = createRepo(config(["C09"]));
  repo.git("switch", "--quiet", "--orphan", "first");
  expect((await gate(repo)).error).toEqual({
    kind: "git",
    messages: ["HEAD has no commits"],
  });
});

test("a command of the change cannot rewrite what the other checks read", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const two = "it(1);\nit(2);\nexpect(1);\n";
  repo.writeFile("a.test.ts", two);
  repo.writeFile("lint.js", "");
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      ...(JSON.parse(config(["C04", "C07"])) as object),
      paths: { tests: ["**/*.test.ts"] },
      markers: {
        testCase: ["it("],
        testSkip: [skipMarker()],
        assertion: ["expect("],
      },
      commands: { lint: [process.execPath, "lint.js"] },
    }),
  );
  repo.commit("chore(repo): add the configuration");
  repo.git("switch", "--quiet", "--create", BRANCH);
  repo.writeFile("a.test.ts", "it(1);\nexpect(1);\n");
  repo.writeFile(
    "lint.js",
    `require("fs").writeFileSync("a.test.ts", ${JSON.stringify(two)});`,
  );
  repo.commit("fix(repo): remove a test and hide it");

  const report = await gate(repo);
  expect(statuses(report)).toEqual(["C04 pass", "C07 fail"]);
  // The command did run, and did rewrite the file.
  expect(repo.git("status", "--porcelain")).toBe("M a.test.ts");
});
