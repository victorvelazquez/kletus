import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { typescript } from "../src/adapters/typescript.js";
import { GENERIC_ADAPTER } from "../src/core/config/index.js";
import { PROFILES } from "../src/profiles/index.js";
import { firstColumn, rowsOf, unquoted } from "./helpers/markdown.ts";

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

/** A row of the table for each list of a profile that is not empty. */
function profileRows(): string[][] {
  return PROFILES.flatMap((profile) =>
    [
      ...Object.entries(profile.paths).map(
        ([group, patterns]) => [`paths.${group}`, patterns] as const,
      ),
      ...Object.entries(profile.risk).map(
        ([level, patterns]) => [`risk.${level}`, patterns] as const,
      ),
    ]
      .filter(([, patterns]) => patterns.length > 0)
      .map(([list, patterns]) => [profile.name, list, patterns.join(", ")]),
  );
}

test("the document lists the patterns of each profile, in their order", () => {
  const rows = rowsOf(DOC, ["Profile", "List", "Patterns"]).map(
    ([profile = "", list = "", patterns = ""]) => [
      unquoted(profile),
      unquoted(list),
      patterns.split(", ").map(unquoted).join(", "),
    ],
  );

  expect(rows.sort()).toEqual(profileRows().sort());
});

test("the document lists the markers of the TypeScript adapter, in their order", () => {
  const rows = rowsOf(DOC, ["Markers", "Default"]).map(
    ([list = "", markers = ""]) => [
      unquoted(list),
      markers.split(", ").map(unquoted),
    ],
  );
  const given = typescript.defaults(() => null).markers ?? {};

  expect(rows).toEqual(
    Object.entries(given).map(([kind, markers]) => [
      `markers.${kind}`,
      markers,
    ]),
  );
});
