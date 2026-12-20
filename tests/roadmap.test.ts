import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { hasHeader, tables } from "./helpers/markdown.ts";

const TASK_HEADER = ["ID", "Task", "Status"];
/** The rows of each task table, in order of appearance. */
const TASK_ROWS = [12, 16, 9, 15, 8, 11, 10, 13, 4];
const MILESTONE_HEADER = ["Milestone", "Delivers", "Status"];
const MILESTONE_ROWS = 6;
const TASK_ID = /^(?:T|SA)\d+\.\d+$/;
const TASK_ID_IN_TEXT = /\b(?:T|SA)\d+\.\d+\b/g;
const STATUSES = new Set(["pending", "partial", "done"]);
const BAD_STATUS = "the status is not pending, partial or done";

function problems(roadmap: string, others: Record<string, string>): string[] {
  const found: string[] = [];
  const all = tables(roadmap);
  const ids = new Set<string>();

  const taskTables = all.filter((table) => hasHeader(table, TASK_HEADER));
  if (taskTables.length !== TASK_ROWS.length) {
    found.push(
      `the roadmap has ${String(taskTables.length)} task tables, not ${String(TASK_ROWS.length)}`,
    );
  }
  taskTables.forEach((table, index) => {
    const where = `task table ${String(index + 1)}`;
    const expected = TASK_ROWS[index];
    if (expected !== undefined && table.rows.length !== expected) {
      found.push(
        `${where} has ${String(table.rows.length)} rows, not ${String(expected)}`,
      );
    }
    table.rows.forEach((row, rowIndex) => {
      const at = `${where}, row ${String(rowIndex + 1)}`;
      if (row.length !== TASK_HEADER.length) {
        found.push(`${at}: wrong number of columns`);
        return;
      }
      const [id = "", task = "", status = ""] = row;
      if (!TASK_ID.test(id)) {
        found.push(`${at}: the identifier is not a task identifier`);
      } else if (ids.has(id)) {
        found.push(`${at}: the identifier ${id} is repeated`);
      }
      ids.add(id);
      if (task === "") found.push(`${at}: the description is empty`);
      if (!STATUSES.has(status)) found.push(`${at}: ${BAD_STATUS}`);
    });
  });

  const milestones = all.find((table) => hasHeader(table, MILESTONE_HEADER));
  if (milestones === undefined) {
    found.push("the milestone table is missing");
  } else {
    if (milestones.rows.length !== MILESTONE_ROWS) {
      found.push(
        `the milestone table has ${String(milestones.rows.length)} rows, not ${String(MILESTONE_ROWS)}`,
      );
    }
    milestones.rows.forEach((row, rowIndex) => {
      const at = `milestone row ${String(rowIndex + 1)}`;
      if (row.length !== MILESTONE_HEADER.length) {
        found.push(`${at}: wrong number of columns`);
      } else if (!STATUSES.has(row[2] ?? "")) {
        found.push(`${at}: ${BAD_STATUS}`);
      }
    });
  }

  for (const [name, text] of Object.entries(others)) {
    const named = new Set(text.match(TASK_ID_IN_TEXT) ?? []);
    if (named.size === 0) found.push(`${name} names no task`);
    for (const id of named) {
      if (!ids.has(id)) {
        found.push(`${name} names ${id}, which the roadmap does not have`);
      }
    }
  }

  return found;
}

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function taskRow(id: string, status = "pending"): string {
  return `| ${id} | A task | ${status} |`;
}

/** A roadmap with valid tables; `first` replaces the rows of the first one. */
function sample(first?: string[], milestones = MILESTONE_ROWS): string {
  const taskTables = TASK_ROWS.map((count, table) => [
    `| ${TASK_HEADER.join(" | ")} |`,
    "| --- | --- | --- |",
    ...(table === 0 && first !== undefined
      ? first
      : Array.from({ length: count }, (_, row) =>
          taskRow(`T${String(table)}.${String(row + 1)}`),
        )),
    "",
  ]);
  return [
    "# Roadmap",
    "",
    ...taskTables.flat(),
    `| ${MILESTONE_HEADER.join(" | ")} |`,
    "| --- | --- | --- |",
    ...Array.from({ length: milestones }, () => "| 5 | Something | pending |"),
    "",
  ].join("\n");
}

/** Twelve valid rows for the first table, the first one replaced. */
function twelve(first: string): string[] {
  return [
    first,
    ...Array.from({ length: 11 }, (_, row) => taskRow(`T0.${String(row + 2)}`)),
  ];
}

const OTHERS = { "a document": "See T1.1 and T8.4." };

test("the roadmap is valid and has every task the other documents name", () => {
  expect(
    problems(read("docs/roadmap.md"), {
      "docs/threat-model.md": read("docs/threat-model.md"),
      "docs/modes.md": read("docs/modes.md"),
    }),
  ).toEqual([]);
});

test("a well-formed sample has no problems", () => {
  expect(problems(sample(), OTHERS)).toEqual([]);
});

test("a status that is not one of the three is reported", () => {
  expect(problems(sample(twelve(taskRow("T0.1", "finished"))), {})).toEqual([
    `task table 1, row 1: ${BAD_STATUS}`,
  ]);
});

test("a repeated identifier is reported", () => {
  expect(problems(sample(twelve(taskRow("T0.2"))), {})).toEqual([
    "task table 1, row 2: the identifier T0.2 is repeated",
  ]);
});

test.each(["T1-1", "T1", "X1.1", ""])(
  "an identifier written as %j is reported",
  (id) => {
    expect(problems(sample(twelve(`| ${id} | A task | done |`)), {})).toEqual([
      "task table 1, row 1: the identifier is not a task identifier",
    ]);
  },
);

test("an empty description is reported", () => {
  expect(problems(sample(twelve("| T0.1 |  | done |")), {})).toEqual([
    "task table 1, row 1: the description is empty",
  ]);
});

test("a missing task row is reported", () => {
  expect(problems(sample(twelve(taskRow("T0.1")).slice(1)), {})).toEqual([
    "task table 1 has 11 rows, not 12",
  ]);
});

test("a missing or invalid milestone row is reported", () => {
  expect(problems(sample(undefined, 5), {})).toEqual([
    "the milestone table has 5 rows, not 6",
  ]);
  expect(
    problems(
      sample().replace("| 5 | Something | pending |", "| 5 | S | |"),
      {},
    ),
  ).toEqual([`milestone row 1: ${BAD_STATUS}`]);
});

test("a roadmap without tables is reported", () => {
  expect(problems("# Roadmap\n", {})).toEqual([
    "the roadmap has 0 task tables, not 9",
    "the milestone table is missing",
  ]);
});

test("a task the roadmap does not have is reported", () => {
  expect(problems(sample(), { "a document": "T1.1, then T9.9." })).toEqual([
    "a document names T9.9, which the roadmap does not have",
  ]);
});

test("a document that names no task is reported", () => {
  expect(problems(sample(), { "a document": "No task here." })).toEqual([
    "a document names no task",
  ]);
});
