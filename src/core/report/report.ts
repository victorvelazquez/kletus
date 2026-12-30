import type {
  CheckRun,
  CheckStatus,
  Effect,
  Finding,
} from "../checks/index.js";
import type { Base } from "../git/index.js";
import type { Risk } from "../risk/index.js";

export type Result = "pass" | "blocked" | "incomplete";
/** The commands that end in a report. */
export type JudgeCommand = "check" | "gate";
/** The half of the gate with the checks that read, or with the ones that run code. */
export type Half = "read" | "run";
export type FailureKind = "config" | "git" | "internal";

export interface Report {
  schema: 1;
  /** The command that judged the change. */
  command: JudgeCommand;
  /** The only half of the checks that ran; null when it was all of them. */
  only: Half | null;
  result: Result;
  /** Why the command could not start; null when the checks ran. */
  error: { kind: FailureKind; messages: string[] } | null;
  base: Base | null;
  /** The commit that was judged; null when it was what is on disk. */
  head: string | null;
  /** Where the configuration was read from. */
  config: "base" | "worktree" | null;
  /** The risk level of the change; null when the command could not start. */
  risk: Risk | null;
  /** The checks the repository declares not applicable, as it lists them. */
  notApplicable: string[];
  checks: {
    id: string;
    name: string;
    effect: Effect;
    status: CheckStatus;
    message: string | null;
    /** The end of what the command of a failed check wrote. */
    output: string | null;
  }[];
  findings: Finding[];
}

export const EXIT = { pass: 0, blocked: 1, incomplete: 2, usage: 3 } as const;

// Only a check that blocks decides the result, and what could not be looked
// at wins over what was found: the tool fails closed.
function resultOf(runs: readonly CheckRun[]): Result {
  const blocking = runs.filter((run) => run.effect === "block");
  if (
    blocking.some(
      (run) => run.status === "error" || run.status === "not-covered",
    )
  ) {
    return "incomplete";
  }
  if (blocking.some((run) => run.status === "fail")) return "blocked";
  return "pass";
}

// Field by field, in the order of the type: the JSON output depends on the
// order of the keys.
function copyBase(base: Base): Base {
  return { ref: base.ref, commit: base.commit, mergeBase: base.mergeBase };
}

function copyRisk(risk: Risk): Risk {
  return {
    level: risk.level,
    signals: risk.signals.map((signal) => ({
      name: signal.name,
      level: signal.level,
      files: signal.files,
    })),
  };
}

export function buildReport(input: {
  /** By default, check. */
  command?: JudgeCommand;
  /** By default, all the checks. */
  only?: Half | null;
  base: Base;
  /** The commit that was judged. By default, none. */
  head?: string | null;
  config: "base" | "worktree";
  risk: Risk;
  notApplicable: readonly string[];
  runs: readonly CheckRun[];
}): Report {
  return {
    schema: 1,
    command: input.command ?? "check",
    only: input.only ?? null,
    result: resultOf(input.runs),
    error: null,
    base: copyBase(input.base),
    head: input.head ?? null,
    config: input.config,
    risk: copyRisk(input.risk),
    notApplicable: [...input.notApplicable],
    checks: input.runs.map((run) => ({
      id: run.id,
      name: run.name,
      effect: run.effect,
      status: run.status,
      message: run.message,
      output: run.output,
    })),
    findings: input.runs.flatMap((run) => run.findings),
  };
}

/** The report of a command that could not start. */
export function failureReport(
  kind: FailureKind,
  messages: readonly string[],
  base?: Base,
  command: JudgeCommand = "check",
  only: Half | null = null,
): Report {
  return {
    schema: 1,
    command,
    only,
    result: "incomplete",
    error: { kind, messages: [...messages] },
    base: base === undefined ? null : copyBase(base),
    head: null,
    config: null,
    risk: null,
    notApplicable: [],
    checks: [],
    findings: [],
  };
}

export function exitCode(report: Report): 0 | 1 | 2 {
  return EXIT[report.result];
}
