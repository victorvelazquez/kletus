// The check command: judges the change on disk against the base branch, with
// the configuration the base branch has. It decides; src/cli.ts reads the
// arguments and writes the output. The risk command takes the same steps
// through judge, with no checks, and so does the gate, on a commit.

import { CHECKS, runChecks } from "../checks/index.js";
import type { Check, CheckContext } from "../checks/index.js";
import { CONFIG_FILE, parseConfig } from "../config/index.js";
import type { Config, KnownNames } from "../config/index.js";
import { applyExtensions, NO_EXTENSIONS } from "../extensions/index.js";
import type {
  CommandSource,
  Extensions,
  ReadFile,
} from "../extensions/index.js";
import {
  countRevealed,
  findRoot,
  GitError,
  readCleanHead,
  readChange,
  readFileAt,
  readWorktreeFile,
  resolveBase,
} from "../git/index.js";
import type { Base, Change } from "../git/index.js";
import { matches } from "../glob.js";
import { buildReport, failureReport } from "../report/index.js";
import type { Half, Report } from "../report/index.js";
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
   * of the branch of the change, which HEAD does not tell in CI, the half the
   * checks are, for the report, and the title of the pull request.
   */
  gate?: { branch: string; only?: Half | null; title?: string };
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
 * The paths of the change that alter what a declared command does. A renamed
 * file is one that goes away and one that arrives.
 */
function rewired(
  root: string,
  mergeBase: string,
  change: Change,
  source: CommandSource | undefined,
): string[] {
  if (source === undefined) return [];
  const before: ReadFile = (path) => readFileAt(root, mergeBase, path);
  const after: ReadFile = (path) => readWorktreeFile(root, path);
  const read = (path: string): boolean =>
    source.files.some((pattern) => matches(path, pattern));
  // The disk can still answer for a path that went away, such as one under a
  // folder that is now a link to another folder.
  const goneAlters = (path: string): boolean =>
    read(path) && source.changed(path, before, () => null);
  return change.files.flatMap(({ path, oldPath, status, kind, binary }) => {
    // A link can say something else later, when only its target changes, and
    // nobody sees the lines of a binary file.
    const unseen = kind !== undefined || binary;
    const alters =
      status === "deleted"
        ? goneAlters(path)
        : read(path) && (unseen || source.changed(path, before, after));
    return [
      ...(alters ? [path] : []),
      ...(oldPath !== null && goneAlters(oldPath) ? [oldPath] : []),
    ];
  });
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
  const only = gate?.only ?? null;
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
    const change = countRevealed(
      readChange(root, base.mergeBase),
      config.paths,
      (path) => readWorktreeFile(root, path),
    );
    // The level decides which checks run. It comes from the same
    // configuration the checks get: a change cannot lower its own level.
    const adapter = extensions.adapters.find(
      (item) => item.name === declared.adapter,
    );
    const risk = assessRisk(
      change,
      config,
      rewired(root, base.mergeBase, change, adapter?.commands),
    );
    const context: CheckContext = { root, base, config, change };
    if (gate !== undefined) context.branch = gate.branch;
    if (gate?.title !== undefined) context.title = gate.title;
    // From the adapter of that configuration too: a change cannot choose who
    // looks at its dependencies.
    if (adapter?.dependencies !== undefined) {
      context.dependencies = adapter.dependencies;
    }
    const runs = await runChecks(checks, context, risk.level);
    return buildReport({
      command,
      only,
      base,
      head,
      config: source,
      risk,
      notApplicable: config.checks.notApplicable,
      runs,
    });
  } catch (error) {
    if (error instanceof ConfigError) {
      return failureReport("config", error.messages, base, command, only);
    }
    const message = error instanceof Error ? error.message : String(error);
    return failureReport(
      error instanceof GitError ? "git" : "internal",
      [message],
      base,
      command,
      only,
    );
  }
}

/** Runs the check command: judges the change with the real checks. */
export function runCheck(options: JudgeOptions): Promise<Report> {
  return judge(options, CHECKS);
}
