import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { firstColumn, rowsOf } from "./helpers/markdown.ts";

const DOC = readFileSync(new URL("../docs/gate.md", import.meta.url), "utf8");

/** The options of the command. Whoever adds one adds it here too. */
const OPTIONS = ["--json", "--base <ref>", "--branch <name>"];

test("the document lists the options of the command", () => {
  expect(firstColumn(rowsOf(DOC, ["Option", "Effect"]))).toEqual(OPTIONS);
});
