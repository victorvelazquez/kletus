import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runCheck } from "../src/core/commands/check.js";
import { runRisk } from "../src/core/commands/risk.js";
import type {
  Adapter,
  Extensions,
  Profile,
} from "../src/core/extensions/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// Only C09 runs: the other checks are declared not applicable.
const MINIMAL = {
  branches: { production: "main" },
  checks: { notApplicable: OTHER_CHECKS },
};

/** What a repository in Python declares by hand, with the generic adapter. */
const PYTHON = {
  ...MINIMAL,
  paths: { source: ["**/*.py"], tests: ["test_*.py"] },
  commands: { test: ["python3", "-m", "unittest"] },
};

/** Gives as generated files the patterns that marker.txt lists, one a line. */
const fake: Adapter = {
  name: "fake",
  defaults(read) {
    const lines = (read("marker.txt") ?? "").split("\n");
    return {
      commands: {},
      paths: {
        generated: lines
          .map((line) => line.trim())
          .filter((line) => line !== ""),
      },
    };
  },
};

const vault: Profile = {
  name: "vault",
  paths: {},
  risk: { level2: [], level3: ["secret/**"] },
};

const EXTENSIONS: Extensions = { adapters: [fake], profiles: [vault] };
const FAKE = { ...MINIMAL, adapter: "fake" };
const CODE = { level: 1, signals: [{ name: "code", level: 1, files: [] }] };

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

function lines(count: number): string {
  return "pass\n".repeat(count);
}

/**
 * A copy of the Python fixture on a branch named work. main has one more
 * commit with these files; a value that is not a text is written as JSON.
 */
function createRepo(files: Record<string, unknown> = {}): FixtureRepo {
  const repo = createFixtureRepo("repo-py");
  open.push(repo);
  for (const [path, content] of Object.entries(files)) {
    repo.writeFile(
      path,
      typeof content === "string" ? content : `${JSON.stringify(content)}\n`,
    );
  }
  if (Object.keys(files).length > 0) repo.commit("Add the files of main");
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

test("a repository in another language is judged with what it declares", async () => {
  const repo = createRepo({ "kletus.json": PYTHON });
  repo.writeFile("add.py", "def add(a, b):\n    return b + a\n");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report).toMatchObject({ result: "pass", config: "base", risk: CODE });
});

test("in that repository, a changed test raises the level", async () => {
  const repo = createRepo({ "kletus.json": PYTHON });
  repo.writeFile("test_add.py", "import unittest\n");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.risk).toEqual({
    level: 2,
    signals: [
      { name: "existing-test-changed", level: 2, files: ["test_add.py"] },
    ],
  });
});

test("in that repository, a change over the limit is blocked", async () => {
  const repo = createRepo({ "kletus.json": PYTHON });
  repo.writeFile("big.py", lines(601));

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.result).toBe("blocked");
  expect(report.findings.map((finding) => finding.rule)).toEqual([
    "change-too-large",
  ]);
});

test("a repository that declares nothing has its code at level 2", async () => {
  const repo = createRepo({ "kletus.json": MINIMAL });
  repo.writeFile("add.py", "def add(a, b):\n    return b + a\n");

  const report = await runCheck({ cwd: repo.dir, base: null });

  expect(report.risk).toEqual({
    level: 2,
    signals: [{ name: "unknown-file-type", level: 2, files: ["add.py"] }],
  });
});

test("the level comes from the configuration its adapter completes", async () => {
  const repo = createRepo({
    "kletus.json": FAKE,
    "marker.txt": "  **/*.py  \n\nmarker.txt\n",
  });
  repo.writeFile("add.py", "def add(a, b):\n    return b + a\n");

  const result = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(result.error).toBeNull();
  expect(result.risk).toEqual(CODE);
});

test("a profile adds its risk paths", async () => {
  const repo = createRepo({
    "kletus.json": { ...FAKE, profiles: { ".": ["vault"] } },
    "marker.txt": "**/*.py\n",
  });
  repo.writeFile("secret/key.py", "KEY = 1\n");

  const result = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(result.risk).toEqual({
    level: 3,
    signals: [{ name: "declared-level-3", level: 3, files: ["secret/key.py"] }],
  });
});

test("a profile that does not exist is a configuration error", async () => {
  const repo = createRepo({
    "kletus.json": { ...MINIMAL, profiles: { ".": ["vault", "nope"] } },
  });

  const result = await runRisk({
    cwd: repo.dir,
    base: "main",
    extensions: EXTENSIONS,
  });

  expect(result.error).toEqual({
    kind: "config",
    messages: ["kletus.json at main: profiles: has an unknown profile: nope"],
  });
});

test("the adapter reads the base when the configuration comes from it", async () => {
  const repo = createRepo({
    "kletus.json": FAKE,
    "marker.txt": "**/*.py\nmarker.txt\n",
  });
  repo.writeFile("add.py", "def add(a, b):\n    return b + a\n");
  repo.writeFile("marker.txt", "none.x\n");
  repo.commit("Change the code and the marker");

  const result = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(result.config).toBe("base");
  expect(result.risk).toEqual(CODE);
});

test("the adapter reads the tip of the base, not the common ancestor", async () => {
  const repo = createRepo({ "kletus.json": FAKE, "marker.txt": "none.x\n" });
  repo.git("switch", "--quiet", "main");
  repo.writeFile("marker.txt", "**/*.py\n");
  repo.commit("Move main forward");
  repo.git("switch", "--quiet", "work");
  repo.writeFile("add.py", "def add(a, b):\n    return b + a\n");

  const result = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(result.config).toBe("base");
  expect(result.risk).toEqual(CODE);
});

test("the adapter reads the disk when the configuration comes from it", async () => {
  const repo = createRepo();
  repo.writeFile("kletus.json", `${JSON.stringify(FAKE)}\n`);
  repo.writeFile("marker.txt", "big.py\n");
  repo.writeFile("big.py", lines(601));

  const report = await runCheck({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(report).toMatchObject({ result: "pass", config: "worktree" });
});

test("on disk, the adapter reads from the root, whatever folder it runs in", async () => {
  const repo = createRepo();
  repo.writeFile("kletus.json", `${JSON.stringify(FAKE)}\n`);
  repo.writeFile("marker.txt", "big.py\n");
  repo.writeFile("big.py", lines(601));
  mkdirSync(join(repo.dir, "pkg"));

  const report = await runCheck({
    cwd: join(repo.dir, "pkg"),
    base: null,
    extensions: EXTENSIONS,
  });

  expect(report).toMatchObject({ result: "pass", config: "worktree" });
});

test("a file the adapter reads and is not on disk gives nothing", async () => {
  const repo = createRepo();
  repo.writeFile("kletus.json", `${JSON.stringify(FAKE)}\n`);
  repo.writeFile("big.py", lines(601));

  const report = await runCheck({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(report).toMatchObject({ result: "blocked", config: "worktree" });
});

test("a file the adapter cannot read leaves the report incomplete", async () => {
  const repo = createRepo({ "kletus.json": FAKE, "marker.txt/x": "x\n" });

  const report = await runCheck({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(report).toMatchObject({
    result: "incomplete",
    error: { kind: "git" },
  });
});

test("on disk, a folder where the adapter reads a file does the same", async () => {
  const repo = createRepo();
  repo.writeFile("kletus.json", `${JSON.stringify(FAKE)}\n`);
  mkdirSync(join(repo.dir, "marker.txt"));

  const report = await runCheck({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(report).toMatchObject({
    result: "incomplete",
    error: { kind: "internal" },
  });
});

test.each([
  ["main", "kletus.json at main"],
  [null, "kletus.json"],
])(
  "an adapter that does not exist is an error, with base %s",
  async (base, where) => {
    const repo = createRepo({
      "kletus.json": { ...MINIMAL, adapter: "python" },
    });

    const report = await runCheck({ cwd: repo.dir, base });

    expect(report.result).toBe("incomplete");
    expect(report.error).toEqual({
      kind: "config",
      messages: [`${where}: adapter: is not a known adapter: python`],
    });
  },
);

test("the names are checked too when only the disk has the configuration", async () => {
  const repo = createRepo();
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ ...MINIMAL, adapter: "python" })}\n`,
  );

  const report = await runCheck({ cwd: repo.dir, base: "main" });

  expect(report.error).toEqual({
    kind: "config",
    messages: ["kletus.json: adapter: is not a known adapter: python"],
  });
});
