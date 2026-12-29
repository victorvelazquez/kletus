// The risk level of a change, from 0 to 3. Each file raises signals, by its
// path and, when it was renamed, by the path it had before: moving a file out
// of a risk path does not lower the level. The highest signal wins.

import { countedLines } from "../checks/index.js";
import type { Level } from "../checks/index.js";
import { CONFIG_FILE } from "../config/index.js";
import type { Config } from "../config/index.js";
import { groupsOf, isDocumentation } from "../git/index.js";
import type { Change, FileChange } from "../git/index.js";
import { matches } from "../glob.js";

export type SignalName =
  | "empty-change"
  | "docs-only"
  | "code"
  | "change-too-large"
  | "declared-level-2"
  | "dependency-change"
  | "existing-test-changed"
  | "unknown-file-type"
  | "agent-instructions"
  | "check-config"
  | "ci-workflow"
  | "code-owners"
  | "command-changed"
  | "declared-level-3"
  | "gate-config"
  | "migration";

export interface Signal {
  name: SignalName;
  level: Level;
  /** The paths that raised it, sorted. Empty when it is about the whole change. */
  files: string[];
}

export interface Risk {
  level: Level;
  /** The signals at that level, sorted by name. */
  signals: Signal[];
}

/** The level of each signal. */
export const SIGNALS: Readonly<Record<SignalName, Level>> = {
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
};

// The paths that mean the same in every repository.
const AGENT_INSTRUCTIONS = [
  "**/AGENTS.md",
  "**/AGENTS.override.md",
  "**/CLAUDE.md",
  "**/GEMINI.md",
  "**/.cursorrules",
  "**/.mcp.json",
  // The folder itself too: a link or a submodule has no path under it.
  "**/.agents",
  "**/.agents/**",
  "**/.claude",
  "**/.claude/**",
  "**/.cursor",
  "**/.cursor/**",
  ".github/copilot-instructions.md",
  ".github/agents/**",
  ".github/instructions/**",
  ".github/prompts/**",
];
// A workflow runs the actions of its own repository from the change.
const CI_WORKFLOWS = [
  ".github",
  ".github/actions",
  ".github/actions/**",
  ".github/workflows",
  ".github/workflows/**",
];
const CODE_OWNERS = ["CODEOWNERS", ".github/CODEOWNERS", "docs/CODEOWNERS"];
// The rules of C01, and which files have lines to read, are judged by the
// base: a change to them decides how the next ones are judged.
const GATE_CONFIG = [CONFIG_FILE, ".gitleaks.toml", "**/.gitattributes"];

function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matches(path, pattern));
}

/** The signals that one path of a file raises, and whether it is documentation. */
function assessPath(
  path: string,
  status: FileChange["status"],
  config: Config,
): { docs: boolean; names: SignalName[] } {
  const groups = groupsOf(path, config.paths);
  const docs = isDocumentation(path, config.paths);
  const signals: [SignalName, boolean][] = [
    ["declared-level-2", matchesAny(path, config.risk.level2)],
    [
      "dependency-change",
      groups.includes("manifests") || groups.includes("lockfiles"),
    ],
    ["existing-test-changed", groups.includes("tests") && status !== "added"],
    ["unknown-file-type", !docs && groups.length === 0],
    ["agent-instructions", matchesAny(path, AGENT_INSTRUCTIONS)],
    ["check-config", groups.includes("toolConfig")],
    ["ci-workflow", matchesAny(path, CI_WORKFLOWS)],
    ["code-owners", matchesAny(path, CODE_OWNERS)],
    ["declared-level-3", matchesAny(path, config.risk.level3)],
    ["gate-config", matchesAny(path, GATE_CONFIG)],
    ["migration", groups.includes("migrations")],
  ];
  const names = signals.filter(([, raised]) => raised).map(([name]) => name);
  return { docs, names };
}

/**
 * The level of the change. rewired are the paths that alter what a declared
 * command does: their content tells, and not their name.
 */
export function assessRisk(
  change: Change,
  config: Config,
  rewired: readonly string[] = [],
): Risk {
  const raised = new Map<SignalName, Set<string>>();
  if (rewired.length > 0) raised.set("command-changed", new Set(rewired));
  let docsOnly = true;
  for (const file of change.files) {
    for (const path of [file.path, file.oldPath]) {
      if (path === null) continue;
      const { docs, names } = assessPath(path, file.status, config);
      docsOnly &&= docs;
      for (const name of names) {
        raised.set(name, (raised.get(name) ?? new Set()).add(path));
      }
    }
  }

  if (change.files.length === 0) {
    raised.set("empty-change", new Set());
  } else if (docsOnly) {
    raised.set("docs-only", new Set());
  } else {
    raised.set("code", new Set());
    if (countedLines(change, config) > config.limits.changedLines) {
      raised.set("change-too-large", new Set());
    }
  }

  const names = [...raised.keys()].sort();
  const level = names.reduce<Level>(
    (highest, name) => (SIGNALS[name] > highest ? SIGNALS[name] : highest),
    0,
  );
  return {
    level,
    signals: names
      .filter((name) => SIGNALS[name] === level)
      .map((name) => ({
        name,
        level,
        files: [...(raised.get(name) ?? [])].sort(),
      })),
  };
}
