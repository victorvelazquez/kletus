import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CHECKS } from "../src/core/checks/index.js";
import { CONFIG_KEYS } from "../src/core/config/index.js";
import { EXIT, renderJson } from "../src/core/report/index.js";
import {
  firstColumn,
  longestJsonBlock,
  rowsOf,
  unquoted,
} from "./helpers/markdown.ts";
import { EXAMPLE_REPORT } from "./helpers/report-example.ts";

const DOC = readFileSync(new URL("../docs/check.md", import.meta.url), "utf8");

/** The options of the command. Whoever adds one adds it here too. */
const OPTIONS = ["--json", "--base <ref>"];
/** What the result column says for the exit code that has no report. */
const NO_RESULT = "None";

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

test("the document has a section for every check", () => {
  const titles = DOC.split("\n").filter((line) => line.startsWith("## "));
  const missing = CHECKS.map(({ id }) => id).filter(
    (id) => !titles.some((title) => new RegExp(`\\b${id}\\b`, "u").test(title)),
  );
  expect(missing).toEqual([]);
});

test("the document does not call itself a first version", () => {
  expect(DOC).not.toMatch(/first\s+version/iu);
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
