import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Check, CheckContext } from "../src/core/checks/index.js";
import { judge, runCheck } from "../src/core/commands/check.js";
import type {
  Adapter,
  DependencySource,
} from "../src/core/extensions/index.js";
import { exitCode } from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";
import { skipMarker, typeCastMarker } from "./helpers/markers.ts";

useCleanGitConfig();

// Only C09 runs: the other checks are declared not applicable.
const MINIMAL = {
  branches: { production: "main" },
  checks: { notApplicable: OTHER_CHECKS },
};

const open: FixtureRepo[] = [];
const folders: string[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function lines(count: number): string {
  return Array.from(
    { length: count },
    (_, i) => `line ${String(i + 1)}\n`,
  ).join("");
}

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

/** main declares a staging branch, develop, which is 400 lines ahead of it. */
function createStagingRepo(): FixtureRepo {
  const repo = createRepo({
    ...MINIMAL,
    branches: { production: "main", staging: "develop" },
  });
  repo.git("switch", "--quiet", "--create", "develop", "main");
  repo.writeFile("staged.txt", lines(400));
  repo.commit("Add 400 lines to develop");
  repo.git("switch", "--quiet", "--force-create", "work", "develop");
  repo.writeFile("small.txt", lines(300));
  repo.commit("Add 300 lines");
  return repo;
}

function finding(counted: number, limit = 600): unknown {
  return {
    check: "C09",
    effect: "block",
    file: null,
    line: null,
    rule: "change-too-large",
    message: `The change has ${String(counted)} counted lines; the limit is ${String(limit)}.`,
    fix: "Split the change into smaller pull requests.",
    patch: null,
  };
}

test("blocks a committed change above the limit", async () => {
  const repo = createRepo(MINIMAL);
  const main = repo.git("rev-parse", "main");
  repo.writeFile("big.txt", lines(601));
  repo.commit("Add 601 lines");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report).toEqual({
    schema: 1,
    command: "check",
    only: null,
    result: "blocked",
    error: null,
    base: { ref: "main", commit: main, mergeBase: main },
    head: null,
    config: "base",
    risk: {
      level: 2,
      signals: [
        { name: "change-too-large", level: 2, files: [] },
        { name: "unknown-file-type", level: 2, files: ["big.txt"] },
      ],
    },
    notApplicable: OTHER_CHECKS,
    checks: [
      {
        id: "C09",
        name: "change-size",
        effect: "block",
        status: "fail",
        message: null,
        output: null,
      },
    ],
    findings: [
      {
        check: "C09",
        effect: "block",
        file: null,
        line: null,
        rule: "change-too-large",
        message: "The change has 601 counted lines; the limit is 600.",
        fix: "Split the change into smaller pull requests.",
        patch: null,
      },
    ],
  });
  expect(exitCode(report)).toBe(1);
});

test("a change that only touches documentation does not run C09", async () => {
  const repo = createRepo(MINIMAL);
  repo.writeFile("notes.md", lines(601));
  repo.commit("Add 601 lines of notes");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("pass");
  expect(report.risk).toEqual({
    level: 0,
    signals: [{ name: "docs-only", level: 0, files: [] }],
  });
  expect(report.checks).toEqual([]);
  expect(report.findings).toEqual([]);
  expect(exitCode(report)).toBe(0);
});

test("a change cannot lower its own risk level", async () => {
  const repo = createRepo({ ...MINIMAL, risk: { level3: ["add.ts"] } });
  writeConfig(repo, MINIMAL);
  repo.writeFile("add.ts", "export const changed = true;\n");
  repo.commit("Change add.ts and stop declaring it");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.config).toBe("base");
  // With the configuration on disk, only gate-config would be raised.
  expect(report.risk).toEqual({
    level: 3,
    signals: [
      { name: "declared-level-3", level: 3, files: ["add.ts"] },
      { name: "gate-config", level: 3, files: ["kletus.json"] },
    ],
  });
});

test("a check the base declares not applicable does not run, whatever the change declares", async () => {
  const repo = createRepo({
    ...MINIMAL,
    checks: { notApplicable: [...OTHER_CHECKS, "C09"] },
  });
  writeConfig(repo, MINIMAL);
  repo.writeFile("big.txt", lines(601));
  repo.commit("Add 601 lines and stop declaring C09");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("pass");
  expect(report.config).toBe("base");
  expect(report.checks).toEqual([]);
  expect(report.notApplicable).toEqual([...OTHER_CHECKS, "C09"]);
});

test("a change cannot declare a check not applicable for itself", async () => {
  const repo = createRepo(MINIMAL);
  writeConfig(repo, {
    ...MINIMAL,
    checks: { notApplicable: [...OTHER_CHECKS, "C09"] },
  });
  repo.writeFile("big.txt", lines(601));
  repo.commit("Add 601 lines and declare C09 not applicable");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("blocked");
  expect(report.notApplicable).toEqual(OTHER_CHECKS);
  expect(report.findings).toEqual([finding(603)]);
});

test("a command that could not start lists no check as not applicable", async () => {
  const repo = createRepo(MINIMAL);

  const report = await runCheck({ cwd: repo.dir, base: "missing" });

  expect(report.result).toBe("incomplete");
  expect(report.notApplicable).toEqual([]);
});

test("lets a small change pass", async () => {
  const repo = createRepo(MINIMAL);
  repo.writeFile("small.txt", lines(5));
  repo.commit("Add 5 lines");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("pass");
  expect(report.config).toBe("base");
  expect(report.checks.map((check) => check.status)).toEqual(["pass"]);
  expect(report.findings).toEqual([]);
  expect(exitCode(report)).toBe(0);
});

test("a change cannot raise its own limit", async () => {
  const repo = createRepo(MINIMAL);
  repo.writeFile("big.txt", lines(601));
  writeConfig(repo, { ...MINIMAL, limits: { changedLines: 100_000 } });
  repo.commit("Add 601 lines and raise the limit");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("blocked");
  expect(report.config).toBe("base");
  // The 601 lines, plus the line of kletus.json that was replaced.
  expect(report.findings).toEqual([finding(603)]);
});

test("counts what is not committed yet", async () => {
  const repo = createRepo(MINIMAL);
  repo.writeFile("big.txt", lines(601));

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([finding(601)]);
});

test("without a configuration in the base, uses the one on disk and says so", async () => {
  const repo = createRepo();
  writeConfig(repo, { ...MINIMAL, limits: { changedLines: 3 } });
  repo.writeFile("small.txt", lines(5));
  repo.commit("Add the configuration and 5 lines");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.config).toBe("worktree");
  expect(report.base?.ref).toBe("main");
  // The limit of 3 is the one on disk: the 5 lines and the one of kletus.json.
  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([finding(6, 3)]);
});

test("without a configuration on disk and without an explicit base, is incomplete", async () => {
  const repo = createRepo();

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("incomplete");
  expect(report.error).toEqual({
    kind: "config",
    messages: ["kletus.json: not found in the working tree"],
  });
  expect(report.base).toBeNull();
  expect(exitCode(report)).toBe(2);
});

test("without a configuration anywhere, an explicit base is incomplete", async () => {
  const repo = createRepo();
  const main = repo.git("rev-parse", "main");

  const report = await runCheck({ cwd: repo.dir, base: "main" });

  expect(report.result).toBe("incomplete");
  expect(report.error).toEqual({
    kind: "config",
    messages: [
      "kletus.json: not found in the base branch or in the working tree",
    ],
  });
  expect(report.base).toEqual({ ref: "main", commit: main, mergeBase: main });
});

test("an invalid configuration in the base is an error, whatever is on disk", async () => {
  const repo = createRepo({ ...MINIMAL, limits: { changedLine: 600 } });
  const main = repo.git("rev-parse", "main");
  writeConfig(repo, MINIMAL);
  repo.commit("Fix the configuration");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("incomplete");
  expect(report.error).toEqual({
    kind: "config",
    messages: ["kletus.json at main: limits.changedLine: unknown key"],
  });
  expect(report.base).toEqual({ ref: "main", commit: main, mergeBase: main });
  expect(report.config).toBeNull();
});

test("an invalid configuration on disk, without an explicit base, is an error", async () => {
  const repo = createRepo(MINIMAL);
  writeConfig(repo, { ...MINIMAL, limits: { changedLine: 600 } });

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("incomplete");
  expect(report.error).toEqual({
    kind: "config",
    messages: ["kletus.json: limits.changedLine: unknown key"],
  });
  expect(report.base).toBeNull();
});

test("a configuration problem has one message each, and a problem of the whole file has no key", async () => {
  const repo = createRepo(MINIMAL);
  writeConfig(repo, { branches: { production: "main", x: 1 }, y: 2 });
  const several = await runCheck({ cwd: repo.dir, base: null });
  repo.writeFile("kletus.json", "{");
  const whole = await runCheck({ cwd: repo.dir, base: null });

  expect(several.error).toEqual({
    kind: "config",
    messages: [
      "kletus.json: branches.x: unknown key",
      "kletus.json: y: unknown key",
    ],
  });
  expect(whole.error).toEqual({
    kind: "config",
    messages: ["kletus.json: is not valid JSON"],
  });
});

test("with an explicit base that has no configuration, the one on disk is used", async () => {
  const repo = createRepo();
  writeConfig(repo, MINIMAL);
  const valid = await runCheck({ cwd: repo.dir, base: "main" });
  writeConfig(repo, { ...MINIMAL, limits: { changedLine: 600 } });
  const invalid = await runCheck({ cwd: repo.dir, base: "main" });

  expect(valid.result).toBe("pass");
  expect(valid.config).toBe("worktree");
  // The invalid file is the one on disk: the message does not name the base.
  expect(invalid.error).toEqual({
    kind: "config",
    messages: ["kletus.json: limits.changedLine: unknown key"],
  });
  expect(invalid.base?.ref).toBe("main");
});

test("compares against the staging branch when it is declared", async () => {
  const repo = createStagingRepo();

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.base).toEqual({
    ref: "develop",
    commit: repo.git("rev-parse", "develop"),
    mergeBase: repo.git("rev-parse", "develop"),
  });
  expect(report.result).toBe("pass");
});

test("a base that moved on gives its configuration and adds nothing to the change", async () => {
  const repo = createRepo(MINIMAL);
  const forkPoint = repo.git("rev-parse", "main");
  repo.writeFile("small.txt", lines(5));
  repo.commit("Add 5 lines");
  repo.git("switch", "--quiet", "main");
  repo.writeFile("big.txt", lines(601));
  writeConfig(repo, { ...MINIMAL, limits: { changedLines: 3 } });
  const main = repo.commit("Add 601 lines and lower the limit");
  repo.git("switch", "--quiet", "work");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.base).toEqual({
    ref: "main",
    commit: main,
    mergeBase: forkPoint,
  });
  // The limit is the one main has now; the lines are only the ones of work.
  expect(report.findings).toEqual([finding(5, 3)]);
});

test("an explicit base replaces the declared one", async () => {
  const repo = createStagingRepo();

  const report = await runCheck({ cwd: repo.dir, base: "main" });

  expect(report.base?.ref).toBe("main");
  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([finding(700)]);
});

test("an explicit base that has the configuration does not need one on disk", async () => {
  const repo = createRepo(MINIMAL);
  unlinkSync(join(repo.dir, "kletus.json"));

  const report = await runCheck({ cwd: repo.dir, base: "main" });

  expect(report.result).toBe("pass");
  expect(report.config).toBe("base");
});

test("outside a repository, is incomplete with a Git error", async () => {
  const folder = mkdtempSync(join(tmpdir(), "kletus-no-repo-"));
  folders.push(folder);

  const report = await runCheck({ cwd: folder, base: null });

  expect(report.result).toBe("incomplete");
  expect(report.error?.kind).toBe("git");
  expect(report.error?.messages).toHaveLength(1);
  expect(report.error?.messages[0]).toMatch(/^git rev-parse failed/);
  expect(report.base).toBeNull();
  expect(exitCode(report)).toBe(2);
});

test("a base that does not exist is a Git error", async () => {
  const repo = createRepo({
    ...MINIMAL,
    branches: { production: "release" },
  });
  const declared = await runCheck({ cwd: repo.dir, base: null });
  const explicit = await runCheck({ cwd: repo.dir, base: "missing" });

  expect(declared.result).toBe("incomplete");
  expect(declared.error).toEqual({
    kind: "git",
    messages: [
      "base branch release does not exist: looked for refs/remotes/upstream/release, refs/remotes/origin/release, refs/heads/release",
    ],
  });
  expect(explicit.error).toEqual({
    kind: "git",
    messages: ["base missing does not exist"],
  });
});

test("a Git error after the base is resolved carries the base", async () => {
  const repo = createRepo();
  repo.git("switch", "--quiet", "main");
  repo.writeFile("kletus.json/inside.txt", "a folder, not a file\n");
  const main = repo.commit("Add a folder named kletus.json");

  const report = await runCheck({ cwd: repo.dir, base: "main" });

  expect(report.error).toEqual({
    kind: "git",
    messages: ["kletus.json is not a file in commit " + main],
  });
  expect(report.base).toEqual({ ref: "main", commit: main, mergeBase: main });
});

test("an unexpected error does not escape", async () => {
  const repo = createRepo();
  mkdirSync(join(repo.dir, "kletus.json"));

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("incomplete");
  expect(report.error?.kind).toBe("internal");
  expect(report.error?.messages).toHaveLength(1);
  expect(report.error?.messages[0]).toMatch(/^EISDIR/);
});

test("from a subfolder, reads the configuration and the paths from the root", async () => {
  const repo = createRepo({ ...MINIMAL, paths: { generated: ["out/**"] } });
  repo.writeFile("out/big.txt", lines(601));

  const report = await runCheck({ cwd: join(repo.dir, "out"), base: null });

  // Relative to the subfolder the file would be big.txt, and it would count.
  expect(report.result).toBe("pass");
  expect(report.config).toBe("base");
});

test("does not change the repository", async () => {
  const repo = createRepo(MINIMAL);
  repo.writeFile("committed.txt", lines(5));
  repo.commit("Add 5 lines");
  repo.writeFile("staged.txt", lines(5));
  repo.git("add", "staged.txt");
  repo.writeFile("add.ts", "export const changed = true;\n");
  repo.writeFile("untracked.txt", lines(5));
  const snapshot = (): unknown => ({
    status: repo.git("status", "--porcelain"),
    head: repo.git("rev-parse", "HEAD"),
    objects: readdirSync(join(repo.dir, ".git", "objects"), {
      recursive: true,
    }).sort(),
  });
  const before = snapshot();

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("pass");
  expect(snapshot()).toEqual(before);
});

/** A source of dependencies that no other one is equal to. */
function source(): DependencySource {
  return { declared: () => null, lookup: () => Promise.resolve([]) };
}

function adapter(name: string, dependencies?: DependencySource): Adapter {
  return {
    name,
    defaults: () => ({ commands: {}, paths: {} }),
    ...(dependencies === undefined ? {} : { dependencies }),
  };
}

/** The context a check gets in a repository, with these adapters. */
async function contextOf(
  repo: FixtureRepo,
  adapters: Adapter[],
  base: string | null = null,
): Promise<CheckContext> {
  const seen: CheckContext[] = [];
  const spy: Check = {
    id: "C90",
    name: "spy",
    effects: ["block", "block", "block", "block"],
    run(context) {
      seen.push(context);
      return { status: "pass" };
    },
  };

  const report = await judge(
    { cwd: repo.dir, base, extensions: { adapters, profiles: [] } },
    [spy],
  );

  expect(report.error).toBeNull();
  expect(report.result).toBe("pass");
  const [context] = seen;
  if (context === undefined) throw new Error("the check did not run");
  return context;
}

test("a check gets the source of dependencies of the adapter", async () => {
  const repo = createRepo({ ...MINIMAL, adapter: "a" });
  const own = source();

  const context = await contextOf(repo, [adapter("a", own)]);

  expect(context.dependencies).toBe(own);
});

test.each(["generic", "plain"])(
  "with the adapter %s, which brings no source, the context has none",
  async (name) => {
    const repo = createRepo({ ...MINIMAL, adapter: name });

    const context = await contextOf(repo, [
      adapter("other", source()),
      adapter("plain"),
    ]);

    expect(context).not.toHaveProperty("dependencies");
  },
);

test.each([null, "main"])(
  "a change cannot choose the source of its dependencies, with the base %s",
  async (base) => {
    const repo = createRepo({ ...MINIMAL, adapter: "a" });
    writeConfig(repo, { ...MINIMAL, adapter: "b" });
    const own = source();
    const adapters = [adapter("b", source()), adapter("a", own)];

    const context = await contextOf(repo, adapters, base);

    expect(context.dependencies).toBe(own);
  },
);

test("the source is the one the tip of the base declares, not the fork point", async () => {
  const repo = createRepo({ ...MINIMAL, adapter: "b" });
  repo.git("switch", "--quiet", "main");
  writeConfig(repo, { ...MINIMAL, adapter: "a" });
  repo.commit("Change the adapter");
  repo.git("switch", "--quiet", "work");
  const own = source();

  const context = await contextOf(repo, [
    adapter("b", source()),
    adapter("a", own),
  ]);

  expect(context.dependencies).toBe(own);
});

test("without a configuration in the base, the source is the one the disk declares", async () => {
  const repo = createRepo();
  writeConfig(repo, { ...MINIMAL, adapter: "a" });
  const own = source();

  const context = await contextOf(repo, [
    adapter("b", source()),
    adapter("a", own),
  ]);

  expect(context.dependencies).toBe(own);
});

const CASTS = `const x = y ${typeCastMarker()};\n`.repeat(50);

/** Only these checks run, with a limit of 5 lines. */
function strict(ids: string[], paths: Record<string, string[]> = {}): unknown {
  return {
    ...MINIMAL,
    adapter: "own",
    paths: { source: ["**/*.ts"], ...paths },
    limits: { changedLines: 5 },
    markers: {
      typeCast: [typeCastMarker()],
      testSkip: [skipMarker()],
      testCase: ["test("],
      assertion: ["expect("],
    },
    checks: { notApplicable: OTHER_CHECKS.filter((id) => !ids.includes(id)) },
  };
}

/** The base has the file, and the change renames it, with no commit. */
function createRename(
  config: unknown,
  from: string,
  to: string,
  content: string,
): FixtureRepo {
  const repo = createRepo(config);
  repo.git("switch", "--quiet", "main");
  repo.writeFile(from, content);
  repo.commit("Add the file");
  repo.git("switch", "--quiet", "--create", "rename");
  repo.git("mv", from, to);
  return repo;
}

/** An adapter named own that gives these documents. */
function withDocs(docs: string[]): Adapter {
  return { name: "own", defaults: () => ({ commands: {}, paths: { docs } }) };
}

test.each([
  ["a Markdown file", "notes.md", [], []],
  ["one of paths.docs", "notes.txt", ["notes.txt"], []],
  ["one the adapter gives", "notes.txt", [], ["notes.txt"]],
])(
  "a document renamed to code counts as new: %s",
  async (_name, notes, declared, given) => {
    const config = strict(["C08"], { docs: declared });
    const repo = createRename(config, notes, "code.ts", CASTS);

    const report = await runCheck({
      cwd: repo.dir,
      base: null,
      extensions: { adapters: [withDocs(given)], profiles: [] },
    });

    expect(report.result).toBe("blocked");
    // The level counts the same lines as the checks.
    expect(report.risk?.signals.map(({ name }) => name)).toContain(
      "change-too-large",
    );
    expect(report.findings.map(({ check, line }) => [check, line])).toEqual([
      ...Array.from({ length: 50 }, (_, index) => ["C08", index + 1]),
      ["C09", null],
    ]);
  },
);

test.each([
  ["code", "helper.ts"],
  ["a snapshot that paths.tests names too", "helper.snap"],
])("a file that becomes a test counts as new: %s", async (_name, from) => {
  const config = strict(["C07", "C08"], {
    tests: ["**/*.test.ts", "**/*.snap"],
    snapshots: ["**/*.snap"],
  });
  const skipped = `test${skipMarker()}"adds", () => {\n  expect(1);\n});\n`;
  const repo = createRename(config, from, "helper.test.ts", skipped);

  const report = await runCheck({
    cwd: repo.dir,
    base: null,
    extensions: { adapters: [withDocs([])], profiles: [] },
  });

  expect(report.result).toBe("blocked");
  expect(
    report.findings.map(({ check, rule, file, line }) => [
      check,
      rule,
      file,
      line,
    ]),
  ).toEqual([["C07", "test-skipped", "helper.test.ts", 1]]);
});

test("the level still looks at the path a document had", async () => {
  const config = { ...MINIMAL, paths: { source: ["**/*.ts"] } };
  const repo = createRename(config, "AGENTS.md", "agents.ts", lines(10));

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.risk).toEqual({
    level: 3,
    signals: [{ name: "agent-instructions", level: 3, files: ["AGENTS.md"] }],
  });
});
