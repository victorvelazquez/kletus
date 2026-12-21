import type { Base } from "../git/index.js";
import type { Risk } from "../risk/index.js";
import { contextLines } from "./render.js";
import { EXIT } from "./report.js";
import type { FailureKind, Report } from "./report.js";

/** What the risk command says: the level of a change, and no verdict. */
export interface RiskReport {
  schema: 1;
  command: "risk";
  /** Why the command could not start; null when it computed the level. */
  error: { kind: FailureKind; messages: string[] } | null;
  base: Base | null;
  config: "base" | "worktree" | null;
  risk: Risk | null;
}

/** The part of a report the risk command shows, in the order of the type. */
export function riskReport(report: Report): RiskReport {
  return {
    schema: 1,
    command: "risk",
    error: report.error,
    base: report.base,
    config: report.config,
    risk: report.risk,
  };
}

// The level never changes the code: the code says whether the command could
// do its work.
export function riskExitCode(report: RiskReport): 0 | 2 {
  return report.error === null ? EXIT.pass : EXIT.incomplete;
}

export function renderRiskJson(report: RiskReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** The same result for a person: one line per signal, one per file under it. */
export function renderRiskText(report: RiskReport): string {
  const level =
    report.risk === null ? "incomplete" : `level ${String(report.risk.level)}`;
  const lines = [`kletus risk: ${level}`, ...contextLines(report)];
  for (const signal of report.risk?.signals ?? []) {
    lines.push(signal.name, ...signal.files.map((file) => `  ${file}`));
  }
  return `${lines.join("\n")}\n`;
}
