// The comment the gate leaves on a pull request. Whoever writes the change
// also writes part of what the report says: paths, the output of the tests
// and, in the half that runs code, any message. All of that goes inside code,
// where Markdown reads nothing.

import { printable } from "../checks/index.js";
import type { Finding } from "../checks/index.js";
import type { Risk } from "../risk/index.js";
import type { Report } from "./report.js";

/** The first line of the comment. It says that the comment is of the gate. */
export const COMMENT_MARK = "<!-- kletus:gate -->";

/** The longest comment. GitHub takes 65,536 characters. */
export const MAX_COMMENT = 65_000;

/** The longest text that goes in a line of code, in characters. */
const MAX_TEXT = 500;
/** How many lines a list of reasons or of paths has, and their total length. */
const MAX_LINES = 20;
const MAX_LIST = 12_000;
/** The room for the titles, for the last notice and for the one of the mode. */
const RESERVED = 1_000;

/** One backtick more than the longest run of them in the text, or at least. */
function fence(text: string, least: number): string {
  const runs = text.match(/`+/g) ?? [];
  const longest = runs.reduce((most, run) => Math.max(most, run.length), 0);
  return "`".repeat(Math.max(least, longest + 1));
}

/** A text as code in a line. A long one is cut first, and it says so. */
export function inlineCode(text: string): string {
  if (text === "") return "(empty)";
  const cut = printable(text.slice(0, MAX_TEXT));
  const mark = fence(cut, 1);
  // Markdown takes out one space of each side when both have one.
  const pad = /^[` ]|[` ]$/.test(cut) ? " " : "";
  const notice = text.length > MAX_TEXT ? " (cut)" : "";
  return `${mark}${pad}${cut}${pad}${mark}${notice}`;
}

/** A text of many lines as a block of code. */
export function codeBlock(text: string): string {
  const body = text.split("\n").map(printable).join("\n");
  const mark = fence(body, 3);
  return `${mark}text\n${body}\n${mark}`;
}

/** The length of these texts, each with a separator of two characters. */
const lengthOf = (texts: readonly string[]): number =>
  texts.reduce((sum, text) => sum + text.length + 2, 0);

/** How many of these texts, from the first one, fit in the room. */
function fitting(texts: readonly string[], room: number): number {
  let used = 0;
  const end = texts.findIndex((text) => (used += text.length + 2) > room);
  return end === -1 ? texts.length : end;
}

/** The first lines of a list, and how many more there are. */
function shortList(lines: readonly string[], indent = ""): string[] {
  const count = fitting(lines.slice(0, MAX_LINES), MAX_LIST);
  const rest = lines.length - count;
  return [
    ...lines.slice(0, count),
    ...(rest > 0 ? [`${indent}- and ${String(rest)} more`] : []),
  ];
}

function riskLines({ level, signals }: Risk): string[] {
  const names = signals.map((signal) => signal.name).join(", ");
  const files = signals.flatMap((signal) =>
    signal.files.map((file) => `  - ${signal.name}: ${inlineCode(file)}`),
  );
  return [
    `- Risk: level ${String(level)} (${names})`,
    ...shortList(files, "  "),
  ];
}

function describe(finding: Finding): string {
  const line = finding.line === null ? "" : `, line ${String(finding.line)}`;
  const place =
    finding.file === null ? "" : ` in ${inlineCode(finding.file)}${line}`;
  const warning = finding.effect === "warn" ? " (warning)" : "";
  return [
    `- ${inlineCode(finding.check)} ${inlineCode(finding.rule)}${place}${warning}`,
    `  - ${inlineCode(finding.message)}`,
    `  - Fix: ${inlineCode(finding.fix)}`,
  ].join("\n");
}

/** What is always in the comment: the result, why, and every check. */
function summary(report: Report, link: string): string[] {
  const parts = [COMMENT_MARK, `## Kletus gate: ${report.result}`];
  if (report.error !== null) {
    const { kind, messages } = report.error;
    parts.push(
      `The gate could not judge the change (${kind}):`,
      shortList(messages.map((text) => `- ${inlineCode(text)}`)).join("\n"),
    );
  }
  const facts = report.risk === null ? [] : riskLines(report.risk);
  if (report.head !== null) facts.push(`- Commit: ${inlineCode(report.head)}`);
  if (report.base !== null) {
    const { ref, commit } = report.base;
    facts.push(`- Base: ${inlineCode(ref)} at ${inlineCode(commit)}`);
  }
  facts.push(`- [Log of this run](${link})`);
  parts.push(facts.join("\n"));
  if (report.checks.length > 0) {
    const lines = report.checks.map((check) => {
      const warning = check.effect === "warn" ? " (warning)" : "";
      const message =
        check.message === null ? "" : `: ${inlineCode(check.message)}`;
      return `- ${check.id} ${check.name}: **${check.status}**${warning}${message}`;
    });
    parts.push("### Checks", lines.join("\n"));
  }
  if (report.notApplicable.length > 0) {
    const ids = [...new Set(report.notApplicable)];
    parts.push(`Not applicable: ${inlineCode(ids.join(", "))}`);
  }
  return parts;
}

/**
 * The findings that fit, in their order. Each check loses its last ones
 * first: one that runs code of the change can write thousands, and they do
 * not push out the ones of the other checks.
 */
function shownFindings(findings: readonly Finding[], room: number): string[] {
  const seen = new Map<string, number>();
  const ranked = findings.map((finding, index) => {
    const rank = seen.get(finding.check) ?? 0;
    seen.set(finding.check, rank + 1);
    return { index, rank, text: describe(finding) };
  });
  ranked.sort((a, b) => a.rank - b.rank);
  const count = fitting(
    ranked.map(({ text }) => text),
    room,
  );
  return ranked
    .slice(0, count)
    .sort((a, b) => a.index - b.index)
    .map(({ text }) => text);
}

/**
 * The report of the whole gate as a comment, in Markdown. The link is the one
 * of the log. The names of the checks go as they are: they have to be the
 * ones of the gate, as in the report of joinReports. When the comment does
 * not fit, the last outputs go first, and then findings.
 */
export function renderComment(
  report: Report,
  { link }: { link: string },
): string {
  const always = summary(report, link);
  const room = MAX_COMMENT - RESERVED - lengthOf(always);
  const findings = shownFindings(report.findings, room);
  const findingsLeft = report.findings.length - findings.length;

  const outputs = report.checks.flatMap(({ id, name, output }) =>
    output === null
      ? []
      : [
          `<details><summary>Output of ${id} ${name}</summary>\n\n${codeBlock(output)}\n\n</details>`,
        ],
  );
  const open =
    findingsLeft > 0 ? 0 : fitting(outputs, room - lengthOf(findings));
  const outputsLeft = outputs.length - open;

  const parts = [...always];
  if (findings.length > 0) parts.push("### Findings", findings.join("\n"));
  parts.push(...outputs.slice(0, open));
  if (findingsLeft + outputsLeft > 0) {
    parts.push(
      `This comment is not complete. Findings left out: ${String(findingsLeft)}. Outputs left out: ${String(outputsLeft)}.`,
    );
  }
  return `${parts.join("\n\n")}\n`;
}
