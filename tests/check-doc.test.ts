import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CONFIG_KEYS } from "../src/core/config/index.js";
import { EXIT, renderJson } from "../src/core/report/index.js";
import { hasHeader, tables } from "./helpers/markdown.ts";
import { EXAMPLE_REPORT } from "./helpers/report-example.ts";

const DOC = readFileSync(new URL("../docs/check.md", import.meta.url), "utf8");

/** The options of the command. Whoever adds one adds it here too. */
const OPTIONS = ["--json", "--base <ref>"];
/** What the result column says for the exit code that has no report. */
const NO_RESULT = "None";
const JSON_BLOCK = /^```json\n([\s\S]*?)\n```$/gm;

/** The rows of the only table of a text that has this header. */
function rowsOf(text: string, header: string[]): string[][] {
  const [found, ...others] = tables(text).filter((table) =>
    hasHeader(table, header),
  );
  if (found === undefined || others.length > 0) {
    throw new Error(`expected one table with ${header.join(", ")}`);
  }
  return found.rows;
}

/** The first cell of each row, without its backticks. */
function firstColumn(rows: string[][]): string[] {
  return rows.map((row) => unquoted(row[0] ?? ""));
}

function unquoted(cell: string): string {
  return cell.replace(/^`(.*)`$/, "$1");
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The configuration keys a text documents, sorted. */
function documentedKeys(text: string): string[] {
  const rows = rowsOf(text, ["Key", "Value", "Default", "Meaning"]);
  return firstColumn(rows).sort(byName);
}

/** Each result a text documents with its exit code, sorted by result. */
function documentedExits(text: string): [string, number][] {
  return rowsOf(text, ["Result", "Meaning", "Exit code"])
    .map((row): [string, number] => [
      unquoted(row[0] ?? ""),
      Number(row.at(-1)),
    ])
    .sort(([a], [b]) => byName(a, b));
}

function documentedOptions(text: string): string[] {
  return firstColumn(rowsOf(text, ["Option", "Effect"]));
}

/** The longest `json` block of a text, without its fences. */
function longestJsonBlock(text: string): string {
  const blocks = [...text.matchAll(JSON_BLOCK)].map((match) => match[1] ?? "");
  return blocks.reduce(
    (longest, block) => (block.length > longest.length ? block : longest),
    "",
  );
}

test("the document names every configuration key and no other", () => {
  expect(documentedKeys(DOC)).toEqual([...CONFIG_KEYS].sort(byName));
});

test("the document gives every result its exit code", () => {
  const expected = Object.entries(EXIT)
    .map(([result, code]) => [result === "usage" ? NO_RESULT : result, code])
    .sort(([a], [b]) => byName(String(a), String(b)));
  expect(documentedExits(DOC)).toEqual(expected);
});

test("the document lists the options of the command", () => {
  expect(documentedOptions(DOC)).toEqual(OPTIONS);
});

test("the report the document shows is the one the code renders", () => {
  expect(`${longestJsonBlock(DOC)}\n`).toBe(renderJson(EXAMPLE_REPORT));
});

test("the order of the rows does not matter", () => {
  const keys =
    "| Key | Value | Default | Meaning |\n| `b.b` | x | x | x |\n| `a.a` | x | x | x |";
  expect(documentedKeys(keys)).toEqual(["a.a", "b.b"]);
  const exits =
    "| Result | Meaning | Exit code |\n| `pass` | x | 0 |\n| `blocked` | x | 1 |";
  expect(documentedExits(exits)).toEqual([
    ["blocked", 1],
    ["pass", 0],
  ]);
});

test("a table that is missing or repeated is an error", () => {
  expect(() => documentedOptions("")).toThrow("expected one table");
  expect(() => documentedOptions(`${DOC}\n${DOC}`)).toThrow(
    "expected one table",
  );
});
