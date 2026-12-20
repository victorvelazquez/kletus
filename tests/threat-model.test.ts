import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const FILE_URL = new URL("../docs/threat-model.md", import.meta.url);

const THREAT_HEADER = ["Threat", "What stops it", "Tasks", "Status"];
const THREAT_ROWS = 12;
const GAPS_HEADING = "## Open gaps";
const GAP_ROWS = 2;
const TASK_ID = /^(?:T|SA)\d+\.\d+$/;
const STATUSES = new Set(["pending", "partial", "done"]);

function cells(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return undefined;
  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparator(row: string[]): boolean {
  return row.every((cell) => /^:?-+:?$/.test(cell));
}

/** The body rows of the first table at or after `start`, without its header. */
function tableRows(lines: string[], start: number): string[][] {
  const rows: string[][] = [];
  let inTable = false;
  for (const line of lines.slice(start)) {
    const row = cells(line);
    if (row === undefined) {
      if (inTable) break;
      continue;
    }
    if (!inTable) {
      inTable = true;
      continue;
    }
    if (!isSeparator(row)) rows.push(row);
  }
  return rows;
}

function sameCells(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((cell, i) => cell === b[i]);
}

function problems(text: string): string[] {
  const found: string[] = [];
  const lines = text.split("\n");

  const header = lines.findIndex((line) => {
    const row = cells(line);
    return row !== undefined && sameCells(row, THREAT_HEADER);
  });
  if (header === -1) {
    found.push("the threat table is missing");
  } else {
    const rows = tableRows(lines, header);
    if (rows.length !== THREAT_ROWS) {
      found.push(
        `the threat table has ${String(rows.length)} rows, not ${String(THREAT_ROWS)}`,
      );
    }
    rows.forEach((row, index) => {
      const where = `threat row ${String(index + 1)}`;
      if (row.length !== THREAT_HEADER.length) {
        found.push(`${where}: wrong number of columns`);
        return;
      }
      const tasks = row[2] ?? "";
      const status = row[3] ?? "";
      if (!tasks.split(",").every((id) => TASK_ID.test(id.trim()))) {
        found.push(`${where}: the tasks are not a list of task identifiers`);
      }
      if (!STATUSES.has(status)) {
        found.push(`${where}: the status is not pending, partial or done`);
      }
    });
  }

  const gaps = lines.findIndex((line) => line.trim() === GAPS_HEADING);
  if (gaps === -1) {
    found.push("the open gaps section is missing");
  } else {
    const next = lines.findIndex(
      (line, index) => index > gaps && line.startsWith("## "),
    );
    const section = lines.slice(gaps + 1, next === -1 ? undefined : next);
    const rows = tableRows(section, 0);
    if (rows.length !== GAP_ROWS) {
      found.push(
        `the open gaps table has ${String(rows.length)} rows, not ${String(GAP_ROWS)}`,
      );
    }
  }

  return found;
}

const text = readFileSync(FILE_URL, "utf8");

function threatRow(tasks: string, status: string): string {
  return `| A threat | Something | ${tasks} | ${status} |`;
}

function sample(threats: string[], gaps: number): string {
  return [
    "# Threat model",
    "",
    `| ${THREAT_HEADER.join(" | ")} |`,
    "| --- | --- | --- | --- |",
    ...threats,
    "",
    GAPS_HEADING,
    "",
    "| Open gap | What is missing | Until then |",
    "| --- | --- | --- |",
    ...Array.from({ length: gaps }, () => "| A gap | Something | Something |"),
    "",
  ].join("\n");
}

function twelve(first: string): string[] {
  return [
    first,
    ...Array.from({ length: THREAT_ROWS - 1 }, () =>
      threatRow("T2.1, SA3.4", "pending"),
    ),
  ];
}

test("the threat model has twelve valid threats and two open gaps", () => {
  expect(problems(text)).toEqual([]);
});

test("a well-formed sample has no problems", () => {
  expect(problems(sample(twelve(threatRow("T0.5", "done")), 2))).toEqual([]);
});

test("a missing threat row is reported", () => {
  const rows = twelve(threatRow("T0.5", "done")).slice(1);
  expect(problems(sample(rows, 2))).toEqual([
    "the threat table has 11 rows, not 12",
  ]);
});

test.each(["", "T2", "T2.1, soon", "T2.1,", "TBD", "X1.2"])(
  "tasks written as %j are reported",
  (tasks) => {
    expect(problems(sample(twelve(threatRow(tasks, "pending")), 2))).toEqual([
      "threat row 1: the tasks are not a list of task identifiers",
    ]);
  },
);

test.each(["", "open", "Pending", "done?"])(
  "a status written as %j is reported",
  (status) => {
    expect(problems(sample(twelve(threatRow("T2.1", status)), 2))).toEqual([
      "threat row 1: the status is not pending, partial or done",
    ]);
  },
);

test("a missing open gap is reported", () => {
  expect(problems(sample(twelve(threatRow("T0.5", "done")), 1))).toEqual([
    "the open gaps table has 1 rows, not 2",
  ]);
});

test("a missing threat table or open gaps section is reported", () => {
  expect(problems("# Threat model\n")).toEqual([
    "the threat table is missing",
    "the open gaps section is missing",
  ]);
});
