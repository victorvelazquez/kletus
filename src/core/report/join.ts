// Joins the reports of the two halves of the gate. The one of the half that
// reads comes from a job that runs no code of the change. The other one can be
// written by that code: it only says how the checks of its half ended. The
// level, the base, the configuration and which checks had to run come from the
// half that reads.

import { GATE_CHECKS } from "../checks/index.js";
import type { Check, CheckRun, Effect } from "../checks/index.js";
import type { Base } from "../git/index.js";
import { parseReport } from "./parse.js";
import type { FailedReport, JudgedReport } from "./parse.js";
import { buildReport, failureReport } from "./report.js";
import type { FailureKind, Half, Report } from "./report.js";

/** The text of the report of a half, or in one sentence why there is none. */
export type HalfText = string | { missing: string };

/** A check that had to run, with its effect at the level of the change. */
interface DueCheck {
  id: string;
  name: string;
  effect: Effect;
  runsCode: boolean;
}

/** The report of a half, or in one sentence why it cannot be used. */
function open(
  source: HalfText,
  half: Half,
): JudgedReport | FailedReport | string {
  if (typeof source !== "string") return source.missing;
  const parsed = parseReport(source, half);
  return parsed.ok ? parsed.report : parsed.problem;
}

/** The checks the gate runs on the change that the half that reads judged. */
function dueChecks(
  { risk, notApplicable }: JudgedReport,
  checks: readonly Check[],
): DueCheck[] {
  return checks.flatMap(({ id, name, effects, runsCode }) => {
    const effect = effects[risk.level];
    if (effect === null || notApplicable.includes(id)) return [];
    return [{ id, name, effect, runsCode: runsCode === true }];
  });
}

/**
 * How each of these checks ended, or null when the report does not have them
 * all or has another one. The name and the effect are never the ones of the
 * report.
 */
function runsOf(
  report: JudgedReport,
  due: readonly DueCheck[],
): CheckRun[] | null {
  const runs = due.flatMap(({ id, name, effect }) =>
    report.checks
      .filter((check) => check.id === id)
      .map(({ status, message, output }) => ({
        id,
        name,
        effect,
        status,
        message,
        output,
        findings: report.findings
          .filter((finding) => finding.check === id)
          .map((finding) => ({ ...finding, effect })),
      })),
  );
  const same =
    runs.length === due.length && report.checks.length === due.length;
  return same ? runs : null;
}

/**
 * How the checks of the half that runs code ended, or in one sentence why its
 * report is not the other half of `read`.
 */
function otherHalf(
  source: HalfText,
  read: JudgedReport,
  due: readonly DueCheck[],
): CheckRun[] | string {
  const run = open(source, "run");
  if (typeof run === "string") return run;
  if (run.error !== null) {
    return `The half "run" could not start: ${run.error.messages.join("; ")}`;
  }
  if (
    run.head !== read.head ||
    run.base.commit !== read.base.commit ||
    run.base.mergeBase !== read.base.mergeBase
  ) {
    return "The two halves did not judge the same commits.";
  }
  return (
    runsOf(run, due) ??
    'The half "run" does not have the checks that had to run.'
  );
}

/**
 * The report of the whole gate, from the texts of its two halves. Never throws
 * because of the texts: whatever is missing, is left over or is not well
 * formed ends as incomplete. By default, the checks are the ones of the gate.
 */
export function joinReports(
  readText: HalfText,
  runText: HalfText,
  checks: readonly Check[] = GATE_CHECKS,
): Report {
  const fail = (kind: FailureKind, messages: string[], base?: Base): Report =>
    failureReport(kind, messages, base, "gate");

  const read = open(readText, "read");
  if (typeof read === "string") return fail("internal", [read]);
  if (read.error !== null) {
    return fail(read.error.kind, read.error.messages, read.base ?? undefined);
  }
  const { base, head, risk, notApplicable } = read;
  const due = dueChecks(read, checks);
  const readers = runsOf(
    read,
    due.filter((check) => !check.runsCode),
  );
  if (readers === null) {
    const message = 'The half "read" does not have the checks that had to run.';
    return fail("internal", [message], base);
  }

  const dueRunners = due.filter((check) => check.runsCode);
  const other = otherHalf(runText, read, dueRunners);
  const problem = typeof other === "string" ? other : null;
  const runners =
    typeof other === "string"
      ? dueRunners.map(({ id, name, effect }) => ({
          id,
          name,
          effect,
          status: "error" as const,
          message: other,
          output: null,
          findings: [],
        }))
      : other;

  const all: CheckRun[] = [...readers, ...runners];
  const report = buildReport({
    command: "gate",
    base,
    head,
    config: "base",
    risk,
    notApplicable,
    // In the order of the list, like the whole gate.
    runs: due.flatMap(({ id }) => all.filter((run) => run.id === id)),
  });
  // Without a check that blocks to carry the problem, the report itself does.
  return problem === null || dueRunners.some(({ effect }) => effect === "block")
    ? report
    : {
        ...report,
        result: "incomplete",
        error: { kind: "internal", messages: [problem] },
      };
}
