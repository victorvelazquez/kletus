import type { Report } from "./report.js";

const CONFIG_SOURCE = {
  base: ", configuration from the base branch",
  worktree: ", configuration from the working tree",
} as const;

/** The report as JSON, with the keys in the order of the type. */
export function renderJson(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * The lines every command writes after its first one: why it could not
 * start, and the base it compared against.
 */
export function contextLines(
  report: Pick<Report, "error" | "base" | "config">,
): string[] {
  const lines: string[] = [];
  if (report.error !== null) {
    for (const message of report.error.messages) {
      lines.push(`Error (${report.error.kind}): ${message}`);
    }
  }
  if (report.base !== null) {
    const source = report.config === null ? "" : CONFIG_SOURCE[report.config];
    const commit = report.base.commit.slice(0, 7);
    lines.push(`Base: ${report.base.ref} (${commit})${source}`);
  }
  return lines;
}

/**
 * The same report for a person: one line per check, one block per finding
 * and one per output.
 */
export function renderText(report: Report): string {
  // A half does not speak for the other one.
  const half = report.only === null ? "" : ` (${report.only})`;
  const lines = [
    `kletus ${report.command}${half}: ${report.result}`,
    ...contextLines(report),
    ...(report.head === null ? [] : [`Commit: ${report.head.slice(0, 7)}`]),
  ];
  if (report.risk !== null) {
    const signals = report.risk.signals.map((signal) => signal.name);
    lines.push(
      `Risk: level ${String(report.risk.level)} (${signals.join(", ")})`,
    );
  }
  for (const check of report.checks) {
    const warning = check.effect === "warn" ? " (warning)" : "";
    const message = check.message === null ? "" : ` - ${check.message}`;
    lines.push(
      `${check.id} ${check.name}: ${check.status}${warning}${message}`,
    );
  }
  const notCovered = report.checks.filter(
    (check) => check.status === "not-covered",
  );
  if (notCovered.length > 0) {
    lines.push(
      `Not covered: ${notCovered.map((check) => check.id).join(", ")}`,
    );
  }
  if (report.notApplicable.length > 0) {
    lines.push(`Not applicable: ${report.notApplicable.join(", ")}`);
  }
  for (const finding of report.findings) {
    let place = "";
    if (finding.file !== null) {
      const line = finding.line === null ? "" : `:${String(finding.line)}`;
      place = ` ${finding.file}${line}`;
    }
    lines.push(
      "",
      `${finding.check} ${finding.rule}${place}`,
      `  ${finding.message}`,
      `  Fix: ${finding.fix}`,
    );
  }
  for (const check of report.checks) {
    if (check.output === null) continue;
    lines.push("", `${check.id} ${check.name} output:`);
    for (const line of check.output.split("\n")) lines.push(`  ${line}`);
  }
  return `${lines.join("\n")}\n`;
}
