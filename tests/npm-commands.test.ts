import { expect, test } from "vitest";
import { changesCommands } from "../src/adapters/npm-commands.js";

const json = (value: unknown): string => JSON.stringify(value);
const LINT = { scripts: { lint: "eslint .", test: "vitest" } };

/** The answer for one file, with nothing else in the repository. */
function changes(
  path: string,
  before: string | null,
  after: string | null,
): boolean {
  const only = (text: string | null) => (asked: string) =>
    asked === path ? text : null;
  return changesCommands(path, only(before), only(after));
}

test.each<[string, string | null, string | null, boolean]>([
  ["the same text", json(LINT), json(LINT), false],
  ["a script", json(LINT), json({ scripts: { lint: "true" } }), true],
  [
    "the order of the scripts",
    json(LINT),
    json({ scripts: { test: "vitest", lint: "eslint ." } }),
    false,
  ],
  ["a new package", null, json(LINT), false],
  ["a new package with a program", null, json({ bin: "a.js" }), true],
  [
    "a new package with a folder of programs",
    null,
    json({ directories: { bin: "a" } }),
    true,
  ],
  ["an empty package that goes away", "{}", null, true],
  ["a package that goes away", json(LINT), null, true],
  ["a broken file", json(LINT), "{", true],
  ["a file that was broken", "{", json(LINT), true],
  ["an empty value", "{}", "null", false],
  ["a value that is not an object", "{}", '"a"', true],
  ["a value that was not an object", '"a"', "{}", true],
])("package.json: %s", (_name, before, after, expected) => {
  for (const path of ["package.json", "a/b/package.json"]) {
    expect(changes(path, before, after)).toBe(expected);
  }
});

test("any field of a package.json counts, but the ones that only describe", () => {
  const raises = (name: string): boolean =>
    changes("package.json", json(LINT), json({ ...LINT, [name]: "x" }));
  const harmless =
    "author bugs contributors description funding homepage keywords license repository version";
  expect(harmless.split(" ").filter(raises)).toEqual([]);
  const others =
    "bin directories eslintConfig jest name overrides packageManager pnpm prettier type workspaces other";
  expect(others.split(" ").filter((name) => !raises(name))).toEqual([]);
});

const LISTS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const ELSEWHERE = [
  "file:tools/a",
  "link:tools/a",
  "portal:tools/a",
  "./tools/a",
  "../a",
  "/tools/a",
  "~/a",
  "tools/x/a",
  "a.tgz",
  "A.TGZ",
  "a.tar",
  "a.tar.gz",
  ".a",
  "git+https://example.com/a.git",
];

test.each<readonly [string, boolean]>([
  ...ELSEWHERE.map((version) => [version, true] as const),
  ...[
    "^9.1.0",
    "~9.1.0",
    ">=1 <2 || 3.x",
    "1.0.0-a.1+b",
    "*",
    "",
    "next",
    "a.tar.b",
  ].map((version) => [version, false] as const),
  ["npm:b@9", false],
  ["catalog:", false],
])("a package from %s: %s", (version, expected) => {
  for (const list of LISTS) {
    const now = json({ [list]: { a: version } });
    // From another list, from the same one, and new.
    for (const before of [
      { devDependencies: { a: "^9.0.0" } },
      { [list]: { a: "^9.0.0" } },
      {},
    ]) {
      expect(changes("package.json", json(before), now)).toBe(expected);
    }
    expect(changes("package.json", now, now)).toBe(false);
  }
});

test("a version in one list does not hide the one in another", () => {
  const lists = (a: unknown, peer = "1"): string =>
    json({ dependencies: { a }, peerDependencies: { a: peer } });
  expect(changes("package.json", lists("1"), lists("1", "./a"))).toBe(true);
  expect(changes("package.json", lists("1"), lists("./a"))).toBe(true);
  expect(changes("package.json", lists("./a"), lists("./a"))).toBe(false);
  // Nobody can tell what something that is not a text installs.
  expect(changes("package.json", lists("1"), lists({}))).toBe(true);
  expect(changes("package.json", lists({}), lists({}))).toBe(false);
});

test("a package of the same repository counts only in the place of another", () => {
  const now = json({ dependencies: { a: "workspace:*" } });
  const before = json({ dependencies: { a: "1.0.0" } });
  expect(changes("package.json", "{}", now)).toBe(false);
  expect(changes("package.json", before, now)).toBe(true);
});

test("a file that is not a package.json does not count", () => {
  expect(changes("a.json", json(LINT), null)).toBe(false);
});
