import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { renderRiskJson } from "../src/core/report/index.js";
import { SIGNALS } from "../src/core/risk/index.js";
import {
  firstColumn,
  longestJsonBlock,
  rowsOf,
  unquoted,
} from "./helpers/markdown.ts";
import { EXAMPLE_RISK_REPORT } from "./helpers/report-example.ts";

const DOC = readFileSync(new URL("../docs/risk.md", import.meta.url), "utf8");

/** The options of the command. Whoever adds one adds it here too. */
const OPTIONS = ["--json", "--base <ref>"];

/** Each signal a text documents, with its level. */
function documentedSignals(text: string): Record<string, number> {
  const signals: Record<string, number> = {};
  for (const row of rowsOf(text, ["Signal", "Level", "Raised when"])) {
    const name = unquoted(row[0] ?? "");
    if (Object.hasOwn(signals, name)) {
      throw new Error(`the signal ${name} is documented twice`);
    }
    signals[name] = Number(row[1]);
  }
  return signals;
}

test("the document names every signal with its level, and no other", () => {
  expect(documentedSignals(DOC)).toEqual(SIGNALS);
});

test("a signal that is documented twice is an error", () => {
  const twice =
    "| Signal | Level | Raised when |\n| `code` | 1 | x |\n| `code` | 1 | x |";
  expect(() => documentedSignals(twice)).toThrow(
    "the signal code is documented twice",
  );
});

test("the document lists the options of the command", () => {
  expect(firstColumn(rowsOf(DOC, ["Option", "Effect"]))).toEqual(OPTIONS);
});

test("the result the document shows is the one the code renders", () => {
  expect(`${longestJsonBlock(DOC)}\n`).toBe(
    renderRiskJson(EXAMPLE_RISK_REPORT),
  );
});
