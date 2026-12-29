import { expect, test } from "vitest";
import type { Level } from "../src/core/checks/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import type { FileChange } from "../src/core/git/index.js";
import {
  type Risk,
  SIGNALS,
  type SignalName,
  assessRisk,
} from "../src/core/risk/index.js";

/** What a repository declares besides its production branch. */
type Declared = Record<string, unknown>;

const SOURCE: Declared = { paths: { source: ["**/*.ts"] } };

function config(declared: Declared): Config {
  const result = parseConfig(
    JSON.stringify({ branches: { production: "main" }, ...declared }),
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return result.config;
}

function file(
  path: string,
  status: FileChange["status"] = "modified",
  added = 1,
): FileChange {
  return {
    path,
    oldPath: null,
    status,
    binary: false,
    added: Array.from({ length: added }, (_, index) => ({
      line: index + 1,
      text: `line ${String(index + 1)}`,
    })),
    deleted: 0,
  };
}

function renamed(oldPath: string, path: string): FileChange {
  return { ...file(path, "renamed"), oldPath };
}

function risk(files: FileChange[], declared: Declared = {}): Risk {
  return assessRisk({ files }, config(declared));
}

/** A risk whose signals are each a name followed by the files that raised it. */
function expected(level: Level, ...signals: [SignalName, ...string[]][]): Risk {
  return {
    level,
    signals: signals.map(([name, ...files]) => ({ name, level, files })),
  };
}

const CASES: [SignalName, Level, FileChange[], Declared, string[]][] = [
  ["empty-change", 0, [], {}, []],
  ["docs-only", 0, [file("README.md")], {}, []],
  ["code", 1, [file("a.ts")], SOURCE, []],
  ["change-too-large", 2, [file("a.ts", "modified", 601)], SOURCE, []],
  [
    "declared-level-2",
    2,
    [file("a.ts")],
    { ...SOURCE, risk: { level2: ["a.ts"] } },
    ["a.ts"],
  ],
  [
    "dependency-change",
    2,
    [file("package.json")],
    { paths: { manifests: ["package.json"] } },
    ["package.json"],
  ],
  [
    "existing-test-changed",
    2,
    [file("a.test.ts")],
    { paths: { tests: ["*.test.ts"] } },
    ["a.test.ts"],
  ],
  ["unknown-file-type", 2, [file("data.bin")], {}, ["data.bin"]],
  ["agent-instructions", 3, [file("AGENTS.md")], {}, ["AGENTS.md"]],
  [
    "check-config",
    3,
    [file("lint.json")],
    { paths: { toolConfig: ["lint.json"] } },
    ["lint.json"],
  ],
  [
    "ci-workflow",
    3,
    [file(".github/workflows/ci.yml")],
    {},
    [".github/workflows/ci.yml"],
  ],
  ["code-owners", 3, [file("CODEOWNERS")], {}, ["CODEOWNERS"]],
  [
    "declared-level-3",
    3,
    [file("a.ts")],
    { ...SOURCE, risk: { level3: ["a.ts"] } },
    ["a.ts"],
  ],
  ["gate-config", 3, [file("kletus.json")], {}, ["kletus.json"]],
  [
    "migration",
    3,
    [file("db/1.sql")],
    { paths: { migrations: ["db/**"] } },
    ["db/1.sql"],
  ],
];

test.each(CASES)(
  "a change that raises only %s is level %i",
  (name, level, files, declared, raisedBy) => {
    expect(risk(files, declared)).toEqual(expected(level, [name, ...raisedBy]));
  },
);

test("the cases cover every signal that a path or a size raises", () => {
  expect(CASES.map(([name]) => name)).toEqual(
    Object.keys(SIGNALS).filter((name) => name !== "command-changed"),
  );
});

test("the signals are the sixteen that exist, each with its level", () => {
  expect(SIGNALS).toEqual({
    "empty-change": 0,
    "docs-only": 0,
    code: 1,
    "change-too-large": 2,
    "declared-level-2": 2,
    "dependency-change": 2,
    "existing-test-changed": 2,
    "unknown-file-type": 2,
    "agent-instructions": 3,
    "check-config": 3,
    "ci-workflow": 3,
    "code-owners": 3,
    "command-changed": 3,
    "declared-level-3": 3,
    "gate-config": 3,
    migration: 3,
  });
});

test("a changed manifest and a changed lockfile are both a dependency change", () => {
  const declared = {
    paths: { manifests: ["package.json"], lockfiles: ["package-lock.json"] },
  };
  for (const path of ["package.json", "package-lock.json"]) {
    expect(risk([file(path)], declared)).toEqual(
      expected(2, ["dependency-change", path]),
    );
  }
});

test("the highest level wins, and only its signals are listed", () => {
  const declared = {
    paths: {
      source: ["**/*.ts"],
      manifests: ["package.json"],
      migrations: ["db/**"],
    },
  };
  expect(
    risk([file("a.ts"), file("db/1.sql"), file("package.json")], declared),
  ).toEqual(expected(3, ["migration", "db/1.sql"]));
});

test("a change to the lint, types or tests configuration is level 3", () => {
  const toolConfig = ["eslint.config.js", "tsconfig.json", "vitest.config.ts"];
  for (const path of toolConfig) {
    expect(risk([file(path)], { paths: { toolConfig } })).toEqual(
      expected(3, ["check-config", path]),
    );
  }
});

test("a renamed file counts under both of its names", () => {
  const declared = { ...SOURCE, risk: { level3: ["pay/**"] } };
  expect(risk([renamed("pay/a.ts", "lib/a.ts")], declared)).toEqual(
    expected(3, ["declared-level-3", "pay/a.ts"]),
  );
  expect(risk([renamed("lib/a.ts", "pay/a.ts")], declared)).toEqual(
    expected(3, ["declared-level-3", "pay/a.ts"]),
  );
  // Not documentation alone: the file was code before.
  expect(risk([renamed("a.ts", "a.md")], SOURCE)).toEqual(
    expected(1, ["code"]),
  );
  expect(risk([renamed(".github/workflows/ci.yml", "old.txt")])).toEqual(
    expected(3, ["ci-workflow", ".github/workflows/ci.yml"]),
  );
});

test("documentation alone is level 0, whatever its size", () => {
  const declared = { paths: { docs: ["**/*.txt"] } };
  const docs = (lines: number): FileChange[] => [
    file("README.md", "modified", lines),
    file("docs/guide.md", "added"),
    file("notes.txt"),
  ];
  expect(risk(docs(1), declared)).toEqual(expected(0, ["docs-only"]));
  expect(risk(docs(5000), declared)).toEqual(expected(0, ["docs-only"]));
});

test("a documentation file can raise a signal", () => {
  expect(risk([file("docs/AGENTS.md")])).toEqual(
    expected(3, ["agent-instructions", "docs/AGENTS.md"]),
  );
  expect(risk([file("agents.md")])).toEqual(expected(0, ["docs-only"]));
  expect(risk([file("AGENTS.md.bak")])).toEqual(
    expected(2, ["unknown-file-type", "AGENTS.md.bak"]),
  );
  expect(
    risk([file("docs/api.md")], { risk: { level2: ["docs/**"] } }),
  ).toEqual(expected(2, ["declared-level-2", "docs/api.md"]));
});

test("a change over the size limit is level 2", () => {
  expect(risk([file("a.ts", "modified", 600)], SOURCE)).toEqual(
    expected(1, ["code"]),
  );
  expect(risk([file("a.ts", "modified", 601)], SOURCE)).toEqual(
    expected(2, ["change-too-large"]),
  );
  // The lines of documentation count when the change has code too.
  expect(
    risk([file("a.ts", "modified", 10), file("b.md", "modified", 700)], SOURCE),
  ).toEqual(expected(2, ["change-too-large"]));
  // The lines of a generated file do not count, as in C09.
  expect(
    risk([file("a.ts", "modified", 10), file("gen/big.ts", "modified", 700)], {
      paths: { source: ["**/*.ts"], generated: ["gen/**"] },
    }),
  ).toEqual(expected(1, ["code"]));
  expect(
    risk([file("a.ts", "modified", 11)], {
      ...SOURCE,
      limits: { changedLines: 10 },
    }),
  ).toEqual(expected(2, ["change-too-large"]));
});

test("a new test is not an existing test", () => {
  const declared = { paths: { tests: ["tests/**"], source: ["**/*.ts"] } };
  const test = "tests/a.test.ts";
  expect(risk([file(test, "added")], declared)).toEqual(expected(1, ["code"]));
  for (const status of ["modified", "deleted"] as const) {
    expect(risk([file(test, status)], declared)).toEqual(
      expected(2, ["existing-test-changed", test]),
    );
  }
  expect(risk([renamed(test, "tests/b.test.ts")], declared)).toEqual(
    expected(2, ["existing-test-changed", test, "tests/b.test.ts"]),
  );
  // Accepted: a source file moved into the tests is not a new file.
  expect(risk([renamed("src/a.ts", test)], declared)).toEqual(
    expected(2, ["existing-test-changed", test]),
  );
});

test("a file that no list of paths names is level 2", () => {
  const unknown = expected(2, ["unknown-file-type", "data.bin"]);
  expect(risk([file("data.bin")])).toEqual(unknown);
  for (const group of ["source", "generated"]) {
    expect(risk([file("data.bin")], { paths: { [group]: ["*.bin"] } })).toEqual(
      expected(1, ["code"]),
    );
  }
  expect(risk([file("data.bin")], { risk: { level2: ["*.bin"] } })).toEqual(
    expected(
      2,
      ["declared-level-2", "data.bin"],
      ["unknown-file-type", "data.bin"],
    ),
  );
});

test("a file that is only a snapshot is not of an unknown type", () => {
  const declared = { paths: { snapshots: ["**/*.snap"] } };

  expect(risk([file("a.snap")], declared)).toEqual(expected(1, ["code"]));
  expect(risk([file("a.snapshot")], declared)).toEqual(
    expected(2, ["unknown-file-type", "a.snapshot"]),
  );
});

test("the engine knows the files that matter in every repository", () => {
  const fixed: [SignalName, string][] = [
    ["gate-config", "kletus.json"],
    ["ci-workflow", ".github/workflows/ci.yml"],
    ["ci-workflow", ".github/workflows/sub/deploy.yml"],
    ["code-owners", "CODEOWNERS"],
    ["code-owners", ".github/CODEOWNERS"],
    ["code-owners", "docs/CODEOWNERS"],
  ];
  for (const [name, path] of fixed) {
    expect(risk([file(path)])).toEqual(expected(3, [name, path]));
  }
  for (const path of [
    "sub/kletus.json",
    ".github/dependabot.yml",
    "src/CODEOWNERS",
  ]) {
    expect(risk([file(path)])).toEqual(
      expected(2, ["unknown-file-type", path]),
    );
  }
});

test("a change without files is level 0", () => {
  expect(risk([], SOURCE)).toEqual(expected(0, ["empty-change"]));
});

test("the result is stable", () => {
  const declared = {
    paths: { manifests: ["*.ts"] },
    risk: { level2: ["*.ts"] },
  };
  const result = risk([file("a.ts"), file("B.ts")], declared);
  expect(JSON.stringify(result)).toBe(
    JSON.stringify({
      level: 2,
      signals: [
        { name: "declared-level-2", level: 2, files: ["B.ts", "a.ts"] },
        { name: "dependency-change", level: 2, files: ["B.ts", "a.ts"] },
      ],
    }),
  );
  expect(risk([file("data.bin", "added", 601)])).toEqual(
    expected(2, ["change-too-large"], ["unknown-file-type", "data.bin"]),
  );
  // Two files that swap names give two paths, not four.
  expect(
    risk([renamed("a.ts", "b.ts"), renamed("b.ts", "a.ts")], declared),
  ).toEqual(
    expected(
      2,
      ["declared-level-2", "a.ts", "b.ts"],
      ["dependency-change", "a.ts", "b.ts"],
    ),
  );
});

test.each<[SignalName, string]>([
  ["agent-instructions", "AGENTS.md AGENTS.override.md CLAUDE.md GEMINI.md"],
  ["agent-instructions", "a/b/AGENTS.md a/b/AGENTS.override.md a/b/CLAUDE.md"],
  ["agent-instructions", "a/b/GEMINI.md .cursorrules a/b/.cursorrules"],
  ["agent-instructions", ".mcp.json a/b/.mcp.json"],
  ["agent-instructions", ".agents .claude .cursor"],
  ["agent-instructions", "a/b/.agents a/b/.claude a/b/.cursor"],
  ["agent-instructions", ".agents/a .agents/a/b.md .claude/a.json"],
  ["agent-instructions", ".cursor/a/b.mdc"],
  ["agent-instructions", "a/b/.agents/c a/b/.claude/c/d.md a/b/.cursor/c"],
  ["agent-instructions", ".github/copilot-instructions.md"],
  ["agent-instructions", ".github/agents/a.md .github/agents/a/b.md"],
  ["agent-instructions", ".github/instructions/a.md"],
  ["agent-instructions", ".github/instructions/a/b.md"],
  ["agent-instructions", ".github/prompts/a.md .github/prompts/a/b.md"],
  ["ci-workflow", ".github .github/actions .github/workflows"],
  ["ci-workflow", ".github/actions/a/action.yml .github/actions/a"],
  ["gate-config", ".gitleaks.toml .gitattributes a/b/.gitattributes"],
])("%s is raised by each of: %s", (name, paths) => {
  for (const path of paths.split(" ")) {
    expect(risk([file(path)])).toEqual(expected(3, [name, path]));
  }
});

test.each([
  "AGENTS.md AGENTS.override.md CLAUDE.md GEMINI.md .cursorrules .mcp.json",
  ".agents .claude .cursor .gitattributes .gitleaks.toml kletus.json",
  ".github .github/actions .github/workflows .github/copilot-instructions.md",
])("a path with one more letter is not one of those: %s", (paths) => {
  for (const path of paths.split(" ")) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const folder = path.slice(0, path.length - name.length);
    for (const near of [`${folder}x${name}`, `${path}x`]) {
      expect(risk([file(near)]).level).toBeLessThan(3);
      // A folder with that name.
      expect(risk([file(`${near}/a`)]).level).toBeLessThan(3);
    }
  }
});

test.each([
  "a/kletus.json a/.gitleaks.toml a/.github a/.github/actions/x.yml",
  "a/.github/actions a/.github/workflows",
  "a/.github/workflows/x.yml a/.github/prompts/x a/.github/agents/x",
  "a/.github/instructions/x a/.github/copilot-instructions.md",
  ".github/agents .github/instructions .github/prompts .github/x",
  ".github/xagents/a .github/agentsx/a .github/xprompts/a .github/promptsx/a",
  ".github/xinstructions/a .github/instructionsx/a",
])(
  "a path that is only fixed at the root is not one elsewhere: %s",
  (paths) => {
    for (const path of paths.split(" ")) {
      expect(risk([file(path)]).level).toBeLessThan(3);
    }
  },
);

test("the paths that alter a command raise level 3, sorted", () => {
  const change = { files: [file("b/package.json"), file("a/package.json")] };
  const judged = config({ paths: { manifests: ["**/package.json"] } });
  expect(
    assessRisk(change, judged, ["b/package.json", "a/package.json"]),
  ).toEqual(
    expected(3, ["command-changed", "a/package.json", "b/package.json"]),
  );
});
