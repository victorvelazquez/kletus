import type { Config } from "../config/index.js";
import type { DependencySource } from "../extensions/index.js";
import type { Base, Change } from "../git/index.js";

export type Level = 0 | 1 | 2 | 3;
export type Effect = "block" | "warn";
export type CheckStatus = "pass" | "fail" | "error" | "not-covered";

export interface Finding {
  /** The id of the check: "C09". */
  check: string;
  /** Set by the runner, from the effects of the check and the level. */
  effect: Effect;
  /** Path relative to the repository root; null when it is about the whole change. */
  file: string | null;
  /** Line in the new version of the file. */
  line: number | null;
  /** Short fixed name of what failed, lower case with hyphens: "change-too-large". */
  rule: string;
  /** What happened, in one sentence. */
  message: string;
  /** What to do, in one sentence. */
  fix: string;
  /** A diff that can be applied, when the check can write one. */
  patch: string | null;
}

/** What a check returns for each finding: the runner adds check and effect. */
export type CheckFinding = Omit<Finding, "check" | "effect">;

export type CheckOutcome =
  | {
      status: "pass";
      /** What a check that passes has to say, such as what it let through. */
      message?: string;
    }
  | {
      status: "fail";
      findings: CheckFinding[];
      /** What a command wrote, when the check ran one. */
      output?: string;
    }
  | { status: "error"; message: string }
  | { status: "not-covered"; message: string };

export interface CheckContext {
  root: string;
  base: Base;
  config: Config;
  change: Change;
  /**
   * The name of the branch of the change, when the command was given one. HEAD
   * is not on a branch in CI. Without it, a check reads the current branch.
   */
  branch?: string;
  /** The title of the pull request, when the command was given one. */
  title?: string;
  /** From the adapter the repository declares, when it brings one. */
  dependencies?: DependencySource;
}

export interface Check {
  /** "C09" */
  id: string;
  /** Short fixed name, lower case with hyphens: "change-size". */
  name: string;
  /** The effect at levels 0 to 3, in that order. null: the check does not run. */
  effects: readonly [
    Effect | null,
    Effect | null,
    Effect | null,
    Effect | null,
  ];
  /**
   * True when it runs a command of the repository, and so code of the change.
   * It runs after every check that only reads.
   */
  runsCode?: true;
  /** Overrides the default time limit. */
  timeoutMs?: number;
  /**
   * The time limit can only cut a check that yields: a check that starts a
   * process does it without blocking, and ends it when the signal aborts.
   */
  run(
    context: CheckContext,
    signal: AbortSignal,
  ): CheckOutcome | Promise<CheckOutcome>;
}

export interface CheckRun {
  id: string;
  name: string;
  effect: Effect;
  status: CheckStatus;
  /** The reason of an error or of a not-covered, or the note of a pass. */
  message: string | null;
  /** What the command of a failed check wrote; null otherwise. */
  output: string | null;
  findings: Finding[];
}
