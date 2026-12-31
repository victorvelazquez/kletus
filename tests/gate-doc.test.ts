import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CHECKS, GATE_CHECKS } from "../src/core/checks/index.js";
import { firstColumn, rowsOf } from "./helpers/markdown.ts";

const DOC = readFileSync(new URL("../docs/gate.md", import.meta.url), "utf8");

/** The options of the command. Whoever adds one adds it here too. */
const OPTIONS = [
  "--json",
  "--base <ref>",
  "--branch <name>",
  "--only <half>",
  "--title <text>",
];

test("the document lists the options of the command", () => {
  expect(firstColumn(rowsOf(DOC, ["Option", "Effect"]))).toEqual(OPTIONS);
});

test("the document has a section for every check that only the gate runs", () => {
  const titles = DOC.split("\n").filter((line) => line.startsWith("## "));
  const own = GATE_CHECKS.filter((check) => !CHECKS.includes(check));
  expect(own.length).toBeGreaterThan(0);
  const missing = own
    .map(({ id }) => id)
    .filter((id) => !titles.some((title) => title.includes(id)));
  expect(missing).toEqual([]);
});
