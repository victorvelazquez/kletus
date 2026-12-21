import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { GENERIC_ADAPTER } from "../src/core/config/index.js";
import { firstColumn, rowsOf } from "./helpers/markdown.ts";

const DOC = readFileSync(
  new URL("../docs/adapters.md", import.meta.url),
  "utf8",
);

/** The adapters a text has a section for, by the title of the section. */
function documentedAdapters(text: string): string[] {
  return [...text.matchAll(/^## The (.+) adapter$/gm)].map((match) =>
    (match[1] ?? "").toLowerCase(),
  );
}

test("the document has a section for each adapter, and for no other", () => {
  const names = [GENERIC_ADAPTER, ...ADAPTERS.map((adapter) => adapter.name)];
  expect(documentedAdapters(DOC).sort()).toEqual(names.sort());
});

test("the name of an adapter is read from its title, in lower case", () => {
  const text = "## The TypeScript adapter\n### The inner adapter\n## The end";
  expect(documentedAdapters(text)).toEqual(["typescript"]);
});

test("the document lists the two keys a repository declares", () => {
  const rows = rowsOf(DOC, ["Key", "Value", "Default", "Meaning"]);
  expect(firstColumn(rows)).toEqual(["adapter", "profiles"]);
});
