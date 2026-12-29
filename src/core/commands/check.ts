// The check command: judges the change on disk against the base branch, with
// the configuration the base branch has. It decides; src/cli.ts reads the
// arguments and writes the output. The risk command takes the same steps
// through judge, with no checks, and so does the gate, on a commit.

import { CHECKS, runChecks } from "../checks/index.js";
import type { Check, CheckContext } from "../checks/index.js";
import { CONFIG_FILE, parseConfig } from "../config/index.js";
import type { Config, KnownNames } from "../config/index.js";
import { applyExtensions, NO_EXTENSIONS } from "../extensions/index.js";
import type { Extensions, ReadFile } from "../extensions/index.js";
import {
  findRoot,
  GitError,
  readCleanHead,
  readChange,
  readFileAt,
  readWorktreeFile,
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

/** What a command needs to know to judge a change. */
export interface JudgeOptions {
  cwd: string;
  /** A null base is the branch the configuration on disk declares. */
  base: string | null;
  /** The adapters and the profiles that exist. By default, none. */
  extensions?: Extensions;
  /**
   * Set by the gate, which judges a commit and trusts only the base: the name
   * of the branch of the change, which HEAD does not tell in CI.
   */
  gate?: { branch: string };
}

/** The configuration in a text. where says which file it is, for the messages. */
function parse(text: string, where: string, known: KnownNames): Config {
  const result = parseConfig(text, known);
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
 * Judges the change in the repository that contains cwd with these checks.
 * Never throws and never rejects: whatever stops it comes back as an
 * incomplete report.
 */
export async function judge(
  options: JudgeOptions,
  checks: readonly Check[],
): Promise<Report> {
  const extensions = options.extensions ?? NO_EXTENSIONS;
  const known: KnownNames = {
    adapters: extensions.adapters.map((adapter) => adapter.name),
    profiles: extensions.profiles.map((profile) => profile.name),
  };
  const { gate } = options;
  const command = gate === undefined ? "check" : "gate";
  let base: Base | undefined;
  try {
    const root = findRoot(options.cwd);
    const head = gate === undefined ? null : readCleanHead(root);

    let worktree: Config | null = null;
    if (options.base === null) {
      const text = readWorktreeFile(root, CONFIG_FILE);
      if (text === null) {
        throw new ConfigError([
          `${CONFIG_FILE}: not found in the working tree`,
        ]);
      }
      worktree = parse(text, CONFIG_FILE, known);
      const { staging, production } = worktree.branches;
      base = resolveBase(root, { branch: staging ?? production });
    } else {
      base = resolveBase(root, { explicit: options.base });
    }

    // The change is judged with the configuration of the base, not with its
    // own: a change cannot raise its own limit.
    let declared: Config;
    let source: "base" | "worktree";
    const { commit } = base;
    const atBase = readFileAt(root, commit, CONFIG_FILE);
    if (atBase !== null) {
      declared = parse(atBase, `${CONFIG_FILE} at ${base.ref}`, known);
      source = "base";
    } else if (gate !== undefined) {
      // The one on disk is the one of the change.
      throw new ConfigError([`${CONFIG_FILE}: not found at ${base.ref}`]);
    } else if (worktree !== null) {
      declared = worktree;
      source = "worktree";
    } else {
      const text = readWorktreeFile(root, CONFIG_FILE);
      if (text === null) {
        throw new ConfigError([
          `${CONFIG_FILE}: not found in the base branch or in the working tree`,
        ]);
      }
      declared = parse(text, CONFIG_FILE, known);
      source = "worktree";
    }

    // An adapter reads the repository where the configuration comes from, so
    // a change cannot choose what its adapter sees.
    const read: ReadFile =
      source === "base"
        ? (path) => readFileAt(root, commit, path)
        : (path) => readWorktreeFile(root, path);
    const config = applyExtensions(declared, extensions, read);

    // The root, never cwd: Git writes the paths of untracked files relative
    // to the folder it is given.
    const change = readChange(root, base.mergeBase);
    // The level decides which checks run. It comes from the same
    // configuration the checks get: a change cannot lower its own level.
    const risk = assessRisk(change, config);
    const context: CheckContext = { root, base, config, change };
    if (gate !== undefined) context.branch = gate.branch;
    // From the adapter of that configuration too: a change cannot choose who
    // looks at its dependencies.
    const dependencies = extensions.adapters.find(
      (adapter) => adapter.name === declared.adapter,
    )?.dependencies;
    if (dependencies !== undefined) context.dependencies = dependencies;
    const runs = await runChecks(checks, context, risk.level);
    return buildReport({
      command,
      base,
      head,
      config: source,
      risk,
      notApplicable: config.checks.notApplicable,
      runs,
    });
  } catch (error) {
    if (error instanceof ConfigError) {
      return failureReport("config", error.messages, base, command);
    }
    const message = error instanceof Error ? error.message : String(error);
    return failureReport(
      error instanceof GitError ? "git" : "internal",
      [message],
      base,
      command,
    );
  }
}

/** Runs the check command: judges the change with the real checks. */
export function runCheck(options: JudgeOptions): Promise<Report> {
  return judge(options, CHECKS);
}
