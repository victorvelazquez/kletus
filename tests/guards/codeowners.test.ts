import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const ROOT_URL = new URL("../../", import.meta.url);
const FILE_URL = new URL(".github/CODEOWNERS", ROOT_URL);

const PROTECTED_PATHS = [
  ".github/",
  "AGENTS.md",
  "eslint.config.js",
  "eslint.boundaries.js",
  "tsconfig.json",
  "tsconfig.build.json",
  "vitest.config.ts",
  ".prettierrc.json",
  "package.json",
  "package-lock.json",
  ".npmrc",
  ".nvmrc",
  ".gitleaks.toml",
  "scripts/",
  "LICENSE",
  "SECURITY.md",
  "tests/guards/",
  "kletus.json",
];

const OWNER = /^@[\w-]+(?:\/[\w-]+)?$/;

function existsInRepo(path: string): boolean {
  return existsSync(new URL(path, ROOT_URL));
}

/** The paths the file declares, without the leading slash, with their owners. */
function entries(text: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    const [pattern, ...owners] = line.replace(/#.*$/, "").trim().split(/\s+/);
    if (pattern === undefined || pattern === "") continue;
    found.set(pattern.replace(/^\//, ""), owners);
  }
  return found;
}

function problems(
  text: string,
  exists: (path: string) => boolean = existsInRepo,
): string[] {
  const found: string[] = [];
  const declared = entries(text);

  for (const path of PROTECTED_PATHS) {
    if (!declared.has(path)) found.push(`${path}: not declared`);
  }
  for (const [path, owners] of declared) {
    if (owners.length === 0 || !owners.every((owner) => OWNER.test(owner))) {
      found.push(`${path}: no valid owner`);
    }
    if (!exists(path)) found.push(`${path}: does not exist in the repository`);
  }

  return found;
}

const text = readFileSync(FILE_URL, "utf8");

function sample(paths: string[], owner = "@someone"): string {
  return [
    "# A comment",
    "",
    ...paths.map((path) => `/${path} ${owner}`.trimEnd()),
    "",
  ].join("\n");
}

test("there are eighteen protected paths", () => {
  expect(PROTECTED_PATHS).toHaveLength(18);
});

test("every protected path has an owner and exists", () => {
  expect(problems(text)).toEqual([]);
});

test("a well-formed sample has no problems", () => {
  expect(problems(sample(PROTECTED_PATHS), () => true)).toEqual([]);
});

test.each(PROTECTED_PATHS)("a missing %s is reported", (path) => {
  const rest = PROTECTED_PATHS.filter((other) => other !== path);
  expect(problems(sample(rest), () => true)).toEqual([`${path}: not declared`]);
});

test("a path that does not exist is reported", () => {
  const paths = [...PROTECTED_PATHS, "missing.config.js"];
  expect(
    problems(sample(paths), (path) => path !== "missing.config.js"),
  ).toEqual(["missing.config.js: does not exist in the repository"]);
});

test.each(["", "someone", "someone@example.com"])(
  "an owner written as %j is reported",
  (owner) => {
    expect(problems(sample(["LICENSE"], owner), () => true)).toContain(
      "LICENSE: no valid owner",
    );
  },
);
