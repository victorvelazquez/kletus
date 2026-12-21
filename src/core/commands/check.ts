// The check command: judges the change on disk against the base branch, with
// the configuration the base branch has. It decides; src/cli.ts reads the
// arguments and writes the output. The risk command takes the same steps
// through judge, with no checks.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHECKS, runChecks } from "../checks/index.js";
import type { Check } from "../checks/index.js";
import { CONFIG_FILE, parseConfig } from "../config/index.js";
import type { Config } from "../config/index.js";
import {
  findRoot,
  GitError,
  readChange,
  readFileAt,
  resolveBase,
} from "../git/index.js";
import type { Base } from "../git/index.js";
import { buildReport, failureReport } from "../report/index.js";
import type { Report } from "../report/index.js";
import { assessRisk } from "../risk/index.js";

class ConfigError extends Error {
  readonly messages: string[];

  constructor(messages: string[]) {
    super(messages.join("\n"));
    this.messages = messages;
  }
}

/** The text of the configuration file on disk, or null when there is none. */
function readWorktreeFile(root: string): string | null {
  try {
    return readFileSync(join(root, CONFIG_FILE), "utf8");
  } catch (error) {
    // Only a missing file is "none": anything else, such as a folder with
    // that name, is not something to fall back from.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** The configuration in a text. where says which file it is, for the messages. */
function parse(text: string, where: string): Config {
  const result = parseConfig(text);
  if (result.ok) return result.config;
  throw new ConfigError(
    result.problems.map((problem) =>
      problem.key === ""
        ? `${where}: ${problem.message}`
        : `${where}: ${problem.key}: ${problem.message}`,
    ),
  );
}

/**
 * Judges the change in the repository that contains cwd with these checks. A
 * null base is the branch the configuration on disk declares. Never throws
 * and never rejects: whatever stops it comes back as an incomplete report.
 */
export async function judge(
  options: { cwd: string; base: string | null },
  checks: readonly Check[],
): Promise<Report> {
  let base: Base | undefined;
  try {
    const root = findRoot(options.cwd);

    let worktree: Config | null = null;
    if (options.base === null) {
      const text = readWorktreeFile(root);
      if (text === null) {
        throw new ConfigError([
          `${CONFIG_FILE}: not found in the working tree`,
        ]);
      }
      worktree = parse(text, CONFIG_FILE);
      const { staging, production } = worktree.branches;
      base = resolveBase(root, { branch: staging ?? production });
    } else {
      base = resolveBase(root, { explicit: options.base });
    }

    // The change is judged with the configuration of the base, not with its
    // own: a change cannot raise its own limit.
    let config: Config;
    let source: "base" | "worktree";
    const atBase = readFileAt(root, base.commit, CONFIG_FILE);
    if (atBase !== null) {
      config = parse(atBase, `${CONFIG_FILE} at ${base.ref}`);
      source = "base";
    } else if (worktree !== null) {
      config = worktree;
      source = "worktree";
    } else {
      const text = readWorktreeFile(root);
      if (text === null) {
        throw new ConfigError([
          `${CONFIG_FILE}: not found in the base branch or in the working tree`,
        ]);
      }
      config = parse(text, CONFIG_FILE);
      source = "worktree";
    }

    // The root, never cwd: Git writes the paths of untracked files relative
    // to the folder it is given.
    const change = readChange(root, base.mergeBase);
    // The level decides which checks run. It comes from the same
    // configuration the checks get: a change cannot lower its own level.
    const risk = assessRisk(change, config);
    const runs = await runChecks(
      checks,
      { root, base, config, change },
      risk.level,
    );
    return buildReport({ base, config: source, risk, runs });
  } catch (error) {
    if (error instanceof ConfigError) {
      return failureReport("config", error.messages, base);
    }
    const message = error instanceof Error ? error.message : String(error);
    return failureReport(
      error instanceof GitError ? "git" : "internal",
      [message],
      base,
    );
  }
}

/** Runs the check command: judges the change with the real checks. */
export function runCheck(options: {
  cwd: string;
  base: string | null;
}): Promise<Report> {
  return judge(options, CHECKS);
}
