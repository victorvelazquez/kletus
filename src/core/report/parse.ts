// Reads the report of one half of the gate back from its text. The one of the
// half that runs code can be written by the change itself: every field is
// looked at, and a report with a bad one is rejected whole, also when nobody
// would use that field.

import type { CheckStatus, Effect, Finding, Level } from "../checks/index.js";
import type { Base } from "../git/index.js";
import { SIGNALS } from "../risk/index.js";
import type { Risk, SignalName } from "../risk/index.js";
import { failureReport } from "./report.js";
import type { FailureKind, Half, Report, Result } from "./report.js";

/** The longest text that is read as a report, in characters. */
export const MAX_REPORT = 5_000_000;

/** The report of a half that ran its checks. */
export interface JudgedReport extends Report {
  error: null;
  base: Base;
  head: string;
  config: "base";
  risk: Risk;
}

/** The report of a half that could not start. */
export interface FailedReport extends Report {
  error: NonNullable<Report["error"]>;
}

export type ParsedReport =
  | { ok: true; report: JudgedReport | FailedReport }
  /** Why the text cannot be used, in one sentence. */
  | { ok: false; problem: string };

type Fields = Record<string, unknown>;
type CheckEntry = Report["checks"][number];

const LEVELS: readonly Level[] = [0, 1, 2, 3];
const EFFECTS: readonly Effect[] = ["block", "warn"];
const RESULTS: readonly Result[] = ["pass", "blocked", "incomplete"];
const KINDS: readonly FailureKind[] = ["config", "git", "internal"];
const STATUSES: readonly CheckStatus[] = [
  "pass",
  "fail",
  "error",
  "not-covered",
];
const SIGNAL_NAMES = Object.keys(SIGNALS) as SignalName[];

/** What is wrong with a text. It names a field and never says its value. */
class ReportError extends Error {}

function invalid(where: string): never {
  throw new ReportError(`${where} is not valid`);
}

/**
 * How to read the fields of an object. Object.hasOwn, so that a field that is
 * not there is not taken from the prototype.
 */
function reader(
  value: unknown,
  where: string,
): <T>(key: string, read: (value: unknown, where: string) => T) => T {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return invalid(where === "" ? "the report" : where);
  }
  const fields = value as Fields;
  return (key, read) => {
    const path = where === "" ? key : `${where}.${key}`;
    return Object.hasOwn(fields, key) ? read(fields[key], path) : invalid(path);
  };
}

function text(value: unknown, where: string): string {
  return typeof value === "string" ? value : invalid(where);
}

function textOrNull(value: unknown, where: string): string | null {
  return value === null ? null : text(value, where);
}

function onlyNull(value: unknown, where: string): null {
  return value === null ? null : invalid(where);
}

function lineOrNull(value: unknown, where: string): number | null {
  if (value === null) return null;
  return Number.isSafeInteger(value) ? (value as number) : invalid(where);
}

function oneOf<T extends string | number>(options: readonly T[]) {
  return (value: unknown, where: string): T =>
    options.find((option) => option === value) ?? invalid(where);
}

function listOf<T>(read: (value: unknown, where: string) => T) {
  return (value: unknown, where: string): T[] => {
    if (!Array.isArray(value)) return invalid(where);
    return value.map((item: unknown, index) =>
      read(item, `${where}[${String(index)}]`),
    );
  };
}

function emptyList(value: unknown, where: string): void {
  if (!Array.isArray(value) || value.length > 0) invalid(where);
}

function readBase(value: unknown, where: string): Base {
  const field = reader(value, where);
  return {
    ref: field("ref", text),
    commit: field("commit", text),
    mergeBase: field("mergeBase", text),
  };
}

function readRisk(value: unknown, where: string): Risk {
  const field = reader(value, where);
  return {
    level: field("level", oneOf(LEVELS)),
    signals: field(
      "signals",
      listOf((item, place) => {
        const signal = reader(item, place);
        return {
          name: signal("name", oneOf(SIGNAL_NAMES)),
          level: signal("level", oneOf(LEVELS)),
          files: signal("files", listOf(text)),
        };
      }),
    ),
  };
}

function readCheck(value: unknown, where: string): CheckEntry {
  const field = reader(value, where);
  return {
    id: field("id", text),
    name: field("name", text),
    effect: field("effect", oneOf(EFFECTS)),
    status: field("status", oneOf(STATUSES)),
    message: field("message", textOrNull),
    output: field("output", textOrNull),
  };
}

function readFinding(value: unknown, where: string): Finding {
  const field = reader(value, where);
  return {
    check: field("check", text),
    effect: field("effect", oneOf(EFFECTS)),
    file: field("file", textOrNull),
    line: field("line", lineOrNull),
    rule: field("rule", text),
    message: field("message", text),
    fix: field("fix", text),
    patch: field("patch", textOrNull),
  };
}

function readError(value: unknown, where: string): FailedReport["error"] {
  const field = reader(value, where);
  return {
    kind: field("kind", oneOf(KINDS)),
    messages: field("messages", listOf(text)),
  };
}

/**
 * Looks that the checks and the findings tell the same story, the one the
 * runner writes: each check once, findings and output only in one that fails,
 * and a reason in one that could not look.
 */
function agree(checks: CheckEntry[], findings: Finding[]): void {
  const ids = new Set(checks.map((check) => check.id));
  if (ids.size !== checks.length) {
    throw new ReportError("checks has the same check twice");
  }
  for (const [index, finding] of findings.entries()) {
    if (!ids.has(finding.check)) invalid(`findings[${String(index)}].check`);
  }
  const found = new Set(findings.map((finding) => finding.check));
  for (const [index, check] of checks.entries()) {
    const { id, status, message, output } = check;
    const agrees =
      status === "fail"
        ? found.has(id) && message === null
        : !found.has(id) &&
          output === null &&
          (status === "pass" || message !== null);
    if (!agrees) {
      throw new ReportError(`checks[${String(index)}] contradicts itself`);
    }
  }
}

function readReport(source: string, half: Half): JudgedReport | FailedReport {
  if (source.length > MAX_REPORT) throw new ReportError("it is too long");
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new ReportError("it is not JSON");
  }
  const field = reader(value, "");
  field("schema", oneOf([1]));
  field("command", oneOf(["gate"]));
  field("only", oneOf([half]));
  const result = field("result", oneOf(RESULTS));
  const error = field("error", (item, where) =>
    item === null ? null : readError(item, where),
  );
  if (error !== null) {
    const base = field("base", (item, where) =>
      item === null ? undefined : readBase(item, where),
    );
    for (const key of ["head", "config", "risk"]) field(key, onlyNull);
    for (const key of ["notApplicable", "checks", "findings"]) {
      field(key, emptyList);
    }
    return {
      ...failureReport(error.kind, error.messages, base, "gate", half),
      error,
    };
  }
  const report: JudgedReport = {
    schema: 1,
    command: "gate",
    only: half,
    result,
    error,
    base: field("base", readBase),
    head: field("head", text),
    config: field("config", oneOf(["base"])),
    risk: field("risk", readRisk),
    notApplicable: field("notApplicable", listOf(text)),
    checks: field("checks", listOf(readCheck)),
    findings: field("findings", listOf(readFinding)),
  };
  agree(report.checks, report.findings);
  return report;
}

/**
 * The report of a half of the gate, from the JSON that half wrote, or why the
 * text cannot be used. Never throws because of the text. That the report is
 * well formed does not make it true: its result, for one, is not compared
 * with its checks.
 */
export function parseReport(source: string, half: Half): ParsedReport {
  try {
    return { ok: true, report: readReport(source, half) };
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    return {
      ok: false,
      problem: `The report of the half "${half}" cannot be used: ${error.message}.`,
    };
  }
}
