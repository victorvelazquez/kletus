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
  const catalog = json({ catalog: { a: "1" } });
  for (const list of [
    { catalog: { a: version } },
    { catalogs: { x: { a: version } } },
  ]) {
    const now = json(list);
    expect(changes("pnpm-workspace.yaml", catalog, now)).toBe(expected);
  }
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

const PACKAGES = "packages: [a]\n";
const SHELL = "scriptShell: /bin/true\n";

test.each<[string, string | null, string | null, boolean]>([
  ["a setting", PACKAGES, PACKAGES + SHELL, true],
  [
    "a setting after a lone return",
    "a: 1 # x\n",
    `a: 1 # x\r# y\r${SHELL}`,
    true,
  ],
  ["other ends of line", "a: |\n  b\n", "a: |\r\n  b\r\n", false],
  ["the packages", PACKAGES, "packages: []\n", true],
  ["a file that was a link", "a.yaml", "catalog: { a: 1.0.0 }\n", true],
  ["a file with only a text", "catalog: { a: 1.0.0 }\n", "a.yaml", true],
  [
    "a merge key in a catalog",
    PACKAGES,
    `${PACKAGES}catalog: { <<: { a: ./a } }\n`,
    true,
  ],
  [
    "a merge key in the catalogs",
    PACKAGES,
    `${PACKAGES}catalogs: { <<: { x: { a: ./a } } }\n`,
    true,
  ],
  ["a new catalog", PACKAGES, `${PACKAGES}catalog: { a: 1.0.0 }\n`, false],
  ["a new file with a setting", null, SHELL, true],
  ["a new file without settings", null, "catalog: { a: 1.0.0 }\n", false],
  ["a file without settings that goes away", "catalog: {}\n", null, false],
  ["a file that goes away", PACKAGES, null, true],
  ["a broken file", PACKAGES, "a: [", true],
])("pnpm-workspace.yaml: %s", (_name, before, after, expected) => {
  for (const path of ["pnpm-workspace.yaml", "a/pnpm-workspace.yaml"]) {
    expect(changes(path, before, after)).toBe(expected);
  }
});

/** A package-lock.json where the package "a" is that entry. */
const lock = (a: object, more: object = {}): string =>
  json({
    lockfileVersion: 3,
    packages: {
      "": { devDependencies: { a: "^1.0.0" } },
      "node_modules/a": a,
      ...more,
    },
  });
const FROM_REGISTRY = lock({ version: "1.0.0" });
const LINKED = lock({ resolved: "tools/a", link: true }, { "tools/a": {} });
const pnpm = (version: string): string =>
  `lockfileVersion: "9.0"\nimporters:\n  .:\n    devDependencies:\n      a: { specifier: ^1.0.0, version: "${version}" }\n`;

const NPM = "package-lock.json";

test.each<[string, string, string | null, string | null, boolean]>([
  ["a folder", NPM, FROM_REGISTRY, LINKED, true],
  ["a folder", "a/b/package-lock.json", FROM_REGISTRY, LINKED, true],
  ["a folder", "npm-shrinkwrap.json", FROM_REGISTRY, LINKED, true],
  ["a folder", "pnpm-lock.yaml", pnpm("1.0.0"), pnpm("link:tools/a"), true],
  ["a folder it had", NPM, LINKED, `${LINKED}\n`, false],
  ["the registry", NPM, LINKED, FROM_REGISTRY, false],
  ["another version", NPM, FROM_REGISTRY, lock({ version: "1.0.1" }), false],
  ["a folder, in a new file", NPM, null, LINKED, false],
  ["no file", NPM, LINKED, null, false],
  ["a broken file", NPM, FROM_REGISTRY, "{", true],
  ["a file that was broken", NPM, "{", FROM_REGISTRY, true],
])(
  "a lockfile that takes a package from %s: %s",
  (_name, path, before, after, expected) => {
    expect(changes(path, before, after)).toBe(expected);
  },
);

test("a lockfile is read with the package.json of its own version", () => {
  const bare = (a: object): string =>
    json({ lockfileVersion: 3, packages: { "node_modules/a": a } });
  const reader = (lockfile: string, manifest: object) => (asked: string) =>
    ({ [NPM]: lockfile, "package.json": json(manifest) })[asked] ?? null;
  const wants = { devDependencies: { a: "^1.0.0" } };
  const linked = bare({ resolved: "tools/a", link: true });
  const old = bare({ version: "1.0.0" });
  const answer = (before: object, after: object): boolean =>
    changesCommands(NPM, reader(old, before), reader(linked, after));
  expect(answer(wants, wants)).toBe(true);
  expect(answer({}, wants)).toBe(false);
  expect(answer(wants, {})).toBe(false);
});

test("a package that another folder already took from the repository does not count", () => {
  const text = (version: string, name = "a"): string =>
    `${pnpm(version)}  b:\n    devDependencies:\n      ${name}: { specifier: "link:../a", version: "link:../a" }\n`;
  const answer = (name: string): boolean =>
    changes("pnpm-lock.yaml", text("1.0.0", name), text("link:a", name));
  expect(answer("a")).toBe(false);
  expect(answer("c")).toBe(true);
});

test.each<[string, string, string, boolean]>([
  // npm reads npm-shrinkwrap.json and leaves package-lock.json out.
  ["x/npm-shrinkwrap.json", "x/package-lock.json", LINKED, true],
  ["x/package-lock.json", "x/npm-shrinkwrap.json", LINKED, true],
  ["x/pnpm-lock.yaml", "x/package-lock.json", pnpm("link:tools/a"), true],
  ["x/npm-shrinkwrap.json", "x/package-lock.json", FROM_REGISTRY, false],
  ["x/pnpm-lock.yaml", "x/package-lock.json", pnpm("1.0.0"), false],
  ["x/npm-shrinkwrap.json", "package-lock.json", LINKED, false],
])("a new %s in a repository with %s", (path, had, text, expected) => {
  const before = (asked: string) => (asked === had ? FROM_REGISTRY : null);
  const after = (asked: string) => (asked === path ? text : before(asked));
  expect(changesCommands(path, before, after)).toBe(expected);
});

test("a new lockfile is compared with the pnpm-lock.yaml of its folder", () => {
  const before = (asked: string) =>
    asked === "pnpm-lock.yaml" ? pnpm("1.0.0") : null;
  const after = (asked: string) => (asked === NPM ? LINKED : null);
  expect(changesCommands(NPM, before, after)).toBe(true);
});

test.each([NPM, "npm-shrinkwrap.json"])(
  "%s is compared with itself before any other of its folder",
  (path) => {
    const before = (asked: string) =>
      asked === path ? FROM_REGISTRY : asked.endsWith(".json") ? LINKED : null;
    const after = (asked: string) => (asked === path ? LINKED : before(asked));
    expect(changesCommands(path, before, after)).toBe(true);
  },
);

test("a file that neither npm nor pnpm reads does not count", () => {
  expect(changes("a.json", json(LINT), null)).toBe(false);
  expect(changes("a.yaml", PACKAGES, null)).toBe(false);
});
