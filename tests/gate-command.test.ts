import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type Check,
  commandCheck,
  GATE_CHECKS,
} from "../src/core/checks/index.js";
import { judge, runCheck } from "../src/core/commands/check.js";
import { runGate } from "../src/core/commands/gate.js";
import { exitCode, type Report } from "../src/core/report/index.js";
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

const PASS = { status: "pass" } as const;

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

/** A check of the lint command, with a short time limit. */
const lint = commandCheck({
  id: "C04",
  name: "lint",
  effects: ["block", "block", "block", "block"],
  command: "lint",
  rule: "lint-failed",
  timeoutMs: 1000,
});

/** The gate with these checks, on a change that main judges with that lint. */
function gateWith(
  checks: Check[],
  command?: string[],
  notApplicable: string[] = [],
): Promise<Report> {
  const repo = createRepo(
    JSON.stringify({
      branches: { production: "main" },
      ...(command === undefined ? {} : { commands: { lint: command } }),
      checks: { notApplicable },
    }),
  );
  // What the change declares for itself does not count.
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      commands: { lint: [process.execPath, "--version"] },
      checks: { notApplicable: ["C04"] },
    }),
  );
  repo.commit("chore(repo): declare a lint that passes");
  return judge(
    { cwd: repo.dir, base: "main", gate: { branch: BRANCH } },
    checks,
  );
}

const HANGS = [process.execPath, "-e", "setInterval(() => {}, 1000)"];

test.each([
  ["hangs", HANGS, "error", "timed out after 1000 ms"],
  ["does not exist", ["kletus-no-such-tool"], "error", "could not run"],
  ["is not declared", undefined, "not-covered", "no lint command is declared"],
])(
  "a command that %s does not let the change pass",
  async (_name, command, status, message) => {
    const report = await gateWith([lint], command);
    expect(report).toMatchObject({
      command: "gate",
      result: "incomplete",
      checks: [{ id: "C04", status }],
    });
    expect(report.checks[0]?.message).toContain(message);
    expect(exitCode(report)).toBe(2);
  },
);

test("a check the base declares not applicable lets the change pass without it", async () => {
  const report = await gateWith([lint], undefined, ["C04"]);
  expect(report).toMatchObject({
    result: "pass",
    notApplicable: ["C04"],
    checks: [],
  });
});

const broken = (run: () => unknown): Check => ({
  id: "C50",
  name: "broken",
  effects: ["block", "block", "block", "block"],
  run: run as Check["run"],
});

test.each<[string, Check, string[], string | null]>([
  [
    "throws",
    broken(() => {
      throw new Error("boom");
    }),
    ["C50 error", "C51 pass"],
    "boom",
  ],
  [
    "rejects",
    broken(() => Promise.reject(new Error("boom"))),
    ["C50 error", "C51 pass"],
    "boom",
  ],
  [
    "fails without findings",
    broken(() => ({ status: "fail", findings: [] })),
    ["C50 error", "C51 pass"],
    "failed without findings",
  ],
  [
    "has a time limit that a timer cannot hold",
    { ...broken(() => new Promise(() => undefined)), timeoutMs: 2 ** 31 },
    ["C50 error", "C51 pass"],
    "timed out after 2147483648 ms",
  ],
  // It breaks the gate itself: no check is in the report.
  ["answers nothing", broken(() => undefined), [], null],
])(
  "a check that %s does not let the change pass",
  async (_name, check, expected, message) => {
    const after: Check = { ...broken(() => PASS), id: "C51" };
    const report = await gateWith([check, after]);
    expect(report).toMatchObject({ command: "gate", result: "incomplete" });
    expect(statuses(report)).toEqual(expected);
    expect(report.checks[0]?.message ?? null).toBe(message);
    expect(report.error?.kind ?? null).toBe(
      message === null ? "internal" : null,
    );
    expect(exitCode(report)).toBe(2);
  },
);

test("a build that breaks blocks the gate, and check does not run it", async () => {
  const text = JSON.stringify({
    ...(JSON.parse(config(["C09", "C13", "C15"])) as object),
    commands: {
      test: [process.execPath, "-e", "0"],
      build: [process.execPath, "-e", "process.exitCode = 1"],
    },
  });
  const repo = createRepo(text);

  const report = await gate(repo);
  expect(report).toMatchObject({ result: "blocked", risk: { level: 2 } });
  expect(statuses(report)).toEqual(["C09 pass", "C13 pass", "C15 fail"]);

  const same = await runCheck({ cwd: repo.dir, base: null });
  expect(same).toMatchObject({ result: "pass", risk: { level: 2 } });
  expect(statuses(same)).toEqual(["C09 pass"]);
});

/** A program that leaves a file with that name in the repository. */
const leaves = (name: string): string[] => [
  process.execPath,
  "-e",
  `require("fs").writeFileSync("ran-${name}", "")`,
];

test("each half has its own checks, and both have them all", async () => {
  const all = GATE_CHECKS.map(({ id }) => id);
  const runners = ["C02", "C04", "C05", "C06", "C13", "C14", "C15"];
  const names = [
    "build",
    "databaseReady",
    "format",
    "integration",
    "lint",
    "test",
    "typecheck",
  ];
  const repo = createRepo(
    JSON.stringify({
      ...(JSON.parse(config(all)) as object),
      commands: Object.fromEntries(names.map((name) => [name, leaves(name)])),
    }),
  );
  const half = (only: "read" | "run" | null): Promise<Report> =>
    runGate({ cwd: repo.dir, base: "main", branch: BRANCH, only });
  const ids = (report: Report): string[] => report.checks.map(({ id }) => id);

  const read = await half("read");
  expect(read).toMatchObject({ only: "read", risk: { level: 2 } });
  expect(ids(read)).toEqual(all.filter((id) => !runners.includes(id)));
  // No command of the repository ran.
  expect(repo.git("status", "--porcelain")).toBe("");

  const code = await half("run");
  expect(code).toMatchObject({ only: "run", risk: read.risk });
  expect(statuses(code)).toEqual(runners.map((id) => `${id} pass`));
  expect(repo.git("status", "--porcelain").split("\n")).toEqual(
    names.map((name) => `?? ran-${name}`),
  );

  for (const run of [() => half(null), () => gate(repo)]) {
    repo.git("clean", "--quiet", "--force");
    const whole = await run();
    expect(whole.only).toBeNull();
    expect(ids(whole)).toEqual(all);
  }
});

test("the result of a half speaks only for that half", async () => {
  const format = [process.execPath, "-e", "process.exit(1)"];
  const text = (limit: number): string =>
    JSON.stringify({
      ...(JSON.parse(config(["C02", "C09"], limit)) as object),
      commands: { format },
    });
  const half = (repo: FixtureRepo, only: "read" | "run"): Promise<Report> =>
    runGate({ cwd: repo.dir, base: "main", branch: BRANCH, only });

  const small = createRepo(text(10));
  expect(await half(small, "read")).toMatchObject({ result: "pass" });
  const code = await half(small, "run");
  expect(code.result).toBe("blocked");
  expect(code.findings.map(({ check }) => check)).toEqual(["C02"]);

  const large = await half(createRepo(text(1)), "read");
  expect(large.result).toBe("blocked");
  expect(large.findings.map(({ check }) => check)).toEqual(["C09"]);
});

test.each([
  ["main", "config"],
  ["nope", "git"],
])(
  "a half that cannot start says which one it is: base %s",
  async (base, kind) => {
    const repo = createRepo(null);
    const report = await runGate({
      cwd: repo.dir,
      base,
      branch: BRANCH,
      only: "run",
    });
    expect(report).toMatchObject({
      only: "run",
      result: "incomplete",
      error: { kind },
    });
  },
);
