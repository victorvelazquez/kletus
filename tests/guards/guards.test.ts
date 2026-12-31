import { existsSync } from "node:fs";
import { expect, test } from "vitest";

const TESTS_URL = new URL("../", import.meta.url);

/**
 * The tests that watch a rule of the repository. A new one goes in this
 * folder and adds its name here.
 */
const GUARD_TESTS = [
  "agents-md.test.ts",
  "architecture.test.ts",
  "codeowners.test.ts",
  "docs-links.test.ts",
  "gate-workflow.test.ts",
  "kletus-config.test.ts",
  "pinned-versions.test.ts",
  "private-names.test.ts",
  "workflow.test.ts",
];

function existsInTests(path: string): boolean {
  return existsSync(new URL(path, TESTS_URL));
}

function problems(exists: (path: string) => boolean = existsInTests): string[] {
  const found: string[] = [];
  for (const name of GUARD_TESTS) {
    if (!exists(`guards/${name}`)) {
      found.push(`${name}: not in tests/guards/`);
    }
    if (exists(name)) found.push(`${name}: also in tests/`);
  }
  return found;
}

function only(paths: string[]): (path: string) => boolean {
  return (path) => paths.includes(path);
}

const IN_GUARDS = GUARD_TESTS.map((name) => `guards/${name}`);

test("there are nine guard tests", () => {
  expect(GUARD_TESTS).toHaveLength(9);
});

test("every guard test is in tests/guards/ and none is in tests/", () => {
  expect(problems()).toEqual([]);
});

test("a well-formed sample has no problems", () => {
  expect(problems(only(IN_GUARDS))).toEqual([]);
});

test.each(GUARD_TESTS)("a missing %s is reported", (name) => {
  const rest = IN_GUARDS.filter((path) => path !== `guards/${name}`);
  expect(problems(only(rest))).toEqual([`${name}: not in tests/guards/`]);
});

test.each(GUARD_TESTS)("a copy of %s in tests/ is reported", (name) => {
  expect(problems(only([...IN_GUARDS, name]))).toEqual([
    `${name}: also in tests/`,
  ]);
});

test("another test in tests/ is not reported", () => {
  expect(problems(only([...IN_GUARDS, "cli.test.ts"]))).toEqual([]);
});
