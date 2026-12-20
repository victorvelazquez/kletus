import { ESLint } from "eslint";
import { describe, expect, test } from "vitest";
import tseslint from "typescript-eslint";
import boundaries from "../../eslint.boundaries.js";

// Only the boundary rules and the TypeScript parser, without the type-aware
// rules, so the snippets below do not have to exist as project files.
const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: [
    { files: ["**/*.ts"], languageOptions: { parser: tseslint.parser } },
    ...boundaries,
  ],
});

async function ruleIds(filePath: string, code: string): Promise<string[]> {
  const results = await eslint.lintText(code, { filePath });
  return results.flatMap((result) =>
    result.messages.map((message) => message.ruleId ?? "fatal"),
  );
}

const IMPORTS = ["no-restricted-imports"];
const SYNTAX = ["no-restricted-syntax"];

describe("the core layer", () => {
  test.each([
    ["adapters", 'import { a } from "../adapters/index.js";'],
    ["profiles", 'import { a } from "../profiles/index.js";'],
    ["github", 'import { a } from "../github/index.js";'],
    ["cli.ts", 'import { run } from "../cli.js";'],
  ])("cannot import from %s", async (_target, code) => {
    expect(await ruleIds("src/core/example.ts", code)).toEqual(IMPORTS);
  });

  test.each([
    ["import type", 'import type { A } from "../adapters/index.js";'],
    ["export … from", 'export { a } from "../adapters/index.js";'],
    ["export * from", 'export * from "../adapters/index.js";'],
  ])("cannot get around the rule with %s", async (_form, code) => {
    expect(await ruleIds("src/core/example.ts", code)).toEqual(IMPORTS);
  });

  test("cannot get around the rule with a path that climbs two folders", async () => {
    expect(
      await ruleIds(
        "src/core/nested/example.ts",
        'import { a } from "../../adapters/index.js";',
      ),
    ).toEqual(IMPORTS);
  });

  test.each([
    ["a dynamic import() of a layer", 'await import("../adapters/index.js");'],
    ["a dynamic import() of a package", 'await import("node:fs");'],
    ["a computed dynamic import()", "await import(name);"],
    ["require", 'const fs = require("node:fs");'],
    ["import = require", 'import fs = require("node:fs");'],
  ])("cannot load code with %s", async (_form, code) => {
    expect(await ruleIds("src/core/example.ts", code)).toEqual(SYNTAX);
  });

  test("can import from itself, from Node and from npm packages", async () => {
    const code = [
      'import { a } from "./other.js";',
      'import { b } from "../index.js";',
      'import { readFileSync } from "node:fs";',
      'import { c } from "github";',
      'import { d } from "some-package/adapters/index.js";',
    ].join("\n");

    expect(await ruleIds("src/core/nested/example.ts", code)).toEqual([]);
  });
});

describe("the language layer", () => {
  test.each([
    ["adapters", "github", 'import { a } from "../github/index.js";'],
    ["profiles", "github", 'import { a } from "../github/index.js";'],
    ["adapters", "cli.ts", 'import { run } from "../cli.js";'],
  ])("%s cannot import from %s", async (folder, _target, code) => {
    expect(await ruleIds(`src/${folder}/example.ts`, code)).toEqual(IMPORTS);
  });

  test.each([
    ["import type", 'import type { A } from "../github/index.js";'],
    ["export … from", 'export { a } from "../github/index.js";'],
    ["two folders up", 'import { a } from "../../github/index.js";'],
  ])("cannot get around the rule with %s", async (_form, code) => {
    expect(await ruleIds("src/adapters/nested/example.ts", code)).toEqual(
      IMPORTS,
    );
  });

  test("can import from the core and from its sibling folder", async () => {
    const code = [
      'import { a } from "../core/index.js";',
      'import { b } from "../profiles/index.js";',
      'const c = await import("../core/index.js");',
    ].join("\n");

    expect(await ruleIds("src/adapters/example.ts", code)).toEqual([]);
  });
});

describe("the edge layer", () => {
  test("can import from every other layer", async () => {
    const code = [
      'import { a } from "../core/index.js";',
      'import { b } from "../adapters/index.js";',
      'import { c } from "../profiles/index.js";',
      'import { run } from "../cli.js";',
    ].join("\n");

    expect(await ruleIds("src/github/example.ts", code)).toEqual([]);
    expect(
      await ruleIds("src/cli.ts", 'import { a } from "./github/index.js";'),
    ).toEqual([]);
  });
});
