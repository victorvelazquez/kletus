import { expect, test } from "vitest";
import { isValidPattern, matches } from "../src/core/glob.js";

test.each([
  ["src/a.ts", "src/a.ts"],
  ["src/*.ts", "src/a.ts"],
  ["src/a*", "src/a"],
  ["*", "README.md"],
  ["**/a.ts", "a.ts"],
  ["**/a.ts", "src/core/a.ts"],
  ["tests/**", "tests/a.ts"],
  ["tests/**", "tests/a/b.ts"],
  ["src/**/a.ts", "src/a.ts"],
  ["src/**/a.ts", "src/x/y/a.ts"],
  ["src/**/**/a.ts", "src/x/a.ts"],
  ["**", "README.md"],
  ["**", ".github/workflows/ci.yml"],
  ["*/workflows/*", ".github/workflows/ci.yml"],
  ["src/?.ts", "src/a.ts"],
  ["src/?.ts", "src/😀.ts"],
  ["app/?id?/page.tsx", "app/[id]/page.tsx"],
  ["a+b/(c).d$", "a+b/(c).d$"],
])("%s matches %s", (pattern, path) => {
  expect(matches(path, pattern)).toBe(true);
});

test.each([
  ["src/a.ts", "src/a.tsx"],
  ["src/a.ts", "x/src/a.ts"],
  ["a.ts", "src/a.ts"],
  ["src/*.ts", "src/core/a.ts"],
  ["*", "src/a.ts"],
  ["tests/**", "tests"],
  ["tests/**", "src/tests/a.ts"],
  ["**/a.ts", "src/b.ts"],
  ["src/**/a.ts", "src/xa.ts"],
  ["src/?.ts", "src/.ts"],
  ["src/?.ts", "src/ab.ts"],
  ["src?a.ts", "src/a.ts"],
  ["src/A.ts", "src/a.ts"],
  ["src/a.ts", "src/axts"],
])("%s does not match %s", (pattern, path) => {
  expect(matches(path, pattern)).toBe(false);
});

const INVALID = [
  "",
  "/a",
  "a/",
  "a//b",
  "./a",
  "a/../b",
  "a**",
  "**.ts",
  "***",
  "a[b]",
  "{a,b}",
  "!a",
  "a\\b",
];

test.each(INVALID)("the pattern %j is invalid", (pattern) => {
  expect(isValidPattern(pattern)).toBe(false);
  expect(() => matches("a", pattern)).toThrow("invalid pattern");
});
