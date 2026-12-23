import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { declaredDependencies as declaredWith } from "../src/adapters/npm-files.js";
import type { Dependency } from "../src/core/extensions/index.js";

const LOCKFILE = "package-lock.json";
const OLD = `${LOCKFILE}: only lockfile versions 2 and 3 are read`;

/** What npm 11 writes for a workspace with the folder apps/api. */
const WORKSPACE = {
  "": { name: "root", devDependencies: { "left-pad": "^1.2.0" } },
  "apps/api": {
    version: "1.0.0",
    dependencies: {
      "is-odd": "3.0.1",
      isarray: "npm:isarray@^2.0.0",
      "root-sib": "file:../../sib",
    },
  },
  "node_modules/api": { resolved: "apps/api", link: true },
  "node_modules/is-number": { version: "6.0.0" },
  "node_modules/is-odd": {
    version: "3.0.1",
    dependencies: { "is-number": "^6.0.0" },
  },
  "node_modules/isarray": { version: "2.0.5" },
  "node_modules/left-pad": { version: "1.3.0" },
  "node_modules/root-sib": { resolved: "sib", link: true },
  sib: { name: "root-sib", version: "1.0.0" },
};

function dependency(
  name: string,
  spec: string,
  version: string | null,
  local = false,
): Dependency {
  return { name, spec, version, locked: null, local };
}

/** A dependency without a version, for which a lockfile fixes these values. */
function fixed(name: string, spec: string, ...values: unknown[]): Dependency {
  return { ...dependency(name, spec, null), locked: JSON.stringify(values) };
}

/** What a file declares, in a repository with these other files. */
function declaredDependencies(
  path: string,
  text: string,
  files: Record<string, unknown> = {},
): Dependency[] | null {
  return declaredWith(path, text, (other) =>
    Object.hasOwn(files, other) ? JSON.stringify(files[other]) : null,
  );
}

function manifest(content: unknown, path = "package.json"): unknown {
  return declaredDependencies(path, JSON.stringify(content));
}

function lockfile(packages: unknown, lockfileVersion: unknown = 3): unknown {
  return declaredDependencies(
    LOCKFILE,
    JSON.stringify({ lockfileVersion, packages }),
  );
}

/** What a manifest gives for one dependency with this spec. */
function one(spec: string): unknown {
  return manifest({ dependencies: { a: spec } });
}

test("a package.json gives its three sections, in a fixed order", () => {
  expect(
    manifest({
      optionalDependencies: { o: "1.0.0" },
      devDependencies: { d: "^2.0.0" },
      dependencies: { z: "3.0.0", b: "4.0.0" },
      peerDependencies: { p: "5.0.0" },
    }),
  ).toEqual([
    dependency("z", "3.0.0", "3.0.0"),
    dependency("b", "4.0.0", "4.0.0"),
    dependency("d", "^2.0.0", null),
    dependency("o", "1.0.0", "1.0.0"),
  ]);
});

test("a package.json without sections has no dependencies", () => {
  expect(manifest({ name: "x" })).toEqual([]);
});

test.each([
  "1.2.3",
  "10.20.30",
  "1.2.3-beta.1",
  "1.2.3-rc-1",
  "1.2.3+build.5",
  "1.2.3+build-5",
  "1.2.3-Beta.1+Build.5",
])("%s is an exact version", (spec) => {
  expect(one(spec)).toEqual([dependency("a", spec, spec)]);
});

test.each([
  "^1.2.3",
  "~1.2.3",
  ">=1",
  "1.x",
  "1.2",
  "1.2.3.4",
  "*",
  "latest",
  "=1.2.3",
  "v1.2.3",
  "1.2.3 ",
  "1.2.3 || 2.0.0",
  "1.2.3-",
  "1.2.3+",
  "1.2.3-a_b",
  "1.2.3+a_b",
  "1x2.3",
  "1.2x3",
  "",
])("the range '%s' does not tell the version", (spec) => {
  expect(one(spec)).toEqual([dependency("a", spec, null)]);
});

const ELSEWHERE = [
  "npm:other@1.2.3",
  "git+https://example.invalid/a.git",
  "github:a/b",
  "a/b",
  "https://example.invalid/a.tgz",
  "my-catalog:a",
];

const CATALOGS = ["catalog:", "catalog:react18"];

test.each([...ELSEWHERE, ...CATALOGS])(
  "%s has no version in a package.json",
  (spec) => {
    expect(one(spec)).toEqual([dependency("a", spec, null)]);
  },
);

test.each(ELSEWHERE)("%s has no version in a lockfile", (spec) => {
  expect(
    lockfile({
      "": { dependencies: { a: spec } },
      "node_modules/a": { version: "1.2.3" },
    }),
  ).toEqual([fixed("a", spec, null, "1.2.3", null, null)]);
});

test.each([
  [
    "the package, the version, the address and the hash",
    {
      license: "MIT",
      integrity: "sha512-x",
      resolved: "https://e.test/b.tgz",
      version: "1.2.3",
      name: "b",
      dev: true,
    },
    ["b", "1.2.3", "https://e.test/b.tgz", "sha512-x"],
  ],
  ["only a hash", { integrity: "sha512-x" }, [null, null, null, "sha512-x"]],
  ["nothing", {}, null],
])("package-lock.json fixes %s", (_name, entry, values) => {
  const spec = "npm:b@^1.0.0";
  expect(
    lockfile({ "": { dependencies: { a: spec } }, "node_modules/a": entry }),
  ).toEqual([
    values === null ? dependency("a", spec, null) : fixed("a", spec, ...values),
  ]);
});

const SITE = "https://registry.npmjs.org";

/** What package-lock.json gives for one dependency, with this entry. */
function entryOf(name: string, spec: string, entry: object): unknown {
  return lockfile({
    "": { dependencies: { [name]: spec } },
    [`node_modules/${name}`]: { version: "1.2.3", ...entry },
  });
}

test.each([
  ["a", {}],
  ["a", { resolved: `${SITE}/a/-/a-1.2.3.tgz`, name: "a" }],
  ["a", { resolved: `${SITE}/a/-/a-1.2.3.tgz`, _resolved: "x" }],
  ["@s/a", { resolved: `${SITE}/@s/a/-/a-1.2.3.tgz` }],
])("package-lock.json has the version of %s, with %j", (name, entry) => {
  expect(entryOf(name, "^1.0.0", entry)).toEqual([
    dependency(name, "^1.0.0", "1.2.3"),
  ]);
});

test.each([
  ["another package", { name: "b" }],
  ["another name, at its address", { name: "b", resolved: "/a/-/a-1.2.3.tgz" }],
  ["the address of another package", { resolved: "/b/-/b-1.2.3.tgz" }],
  ["the address of another version", { resolved: "/a/-/a-1.2.4.tgz" }],
  ["an address that goes up", { resolved: "/a/-/../../b/-/b-1.2.3.tgz" }],
  ["something after the address", { resolved: "/a/-/a-1.2.3.tgz?x" }],
  ["another server", { resolved: "https://e.test/a/-/a-1.2.3.tgz" }],
  [
    "another protocol",
    { resolved: `${SITE.replace("s:", ":")}/a/-/a-1.2.3.tgz` },
  ],
  ["a file of the disk", { resolved: "file:a.tgz" }],
  ["an address in a list", { resolved: [`${SITE}/a/-/a-1.2.3.tgz`] }],
  ["an address that is null", { resolved: null }],
  ["a link that is not true", { link: 1 }],
  ["the other field with an address", { _resolved: "https://e.test/b.tgz" }],
])("package-lock.json does not give a version for %s", (_name, entry) => {
  const { name = null, resolved = null } = entry as Record<string, unknown>;
  const address =
    typeof resolved === "string" && resolved.startsWith("/")
      ? SITE + resolved
      : resolved;
  const given = "resolved" in entry ? { ...entry, resolved: address } : entry;
  const { _resolved: other = address } = entry as Record<string, unknown>;
  expect(entryOf("a", "^1.0.0", given)).toEqual([
    fixed("a", "^1.0.0", name, "1.2.3", other, null),
  ]);
});

test.each([
  ["file:x.tgz", { resolved: "file:x.tgz" }, true],
  ["file:x", { link: true, resolved: "x" }, true],
  ["file:x", {}, false],
  ["file:x", { resolved: "https://e.test/file:x" }, false],
  ["file:x", { resolved: ["file:x"] }, false],
])("%s with the entry %j is local: %s", (spec, entry, local) => {
  const { resolved = null } = entry as Record<string, unknown>;
  expect(entryOf("a", spec, entry)).toEqual([
    local
      ? dependency("a", spec, null, true)
      : fixed("a", spec, null, "1.2.3", resolved, null),
  ]);
});

test.each(["workspace:*", "file:../a", "link:../a"])("%s is local", (spec) => {
  expect(one(spec)).toEqual([dependency("a", spec, null, true)]);
});

test.each(["my-workspace:a", "my-file:a", "my-link:a"])(
  "%s is not local",
  (spec) => {
    expect(one(spec)).toEqual([dependency("a", spec, null)]);
  },
);

test("the files of npm are read in any folder", () => {
  const content = { dependencies: { a: "1.0.0" } };
  const expected = [dependency("a", "1.0.0", "1.0.0")];
  expect(manifest(content, "apps/api/package.json")).toEqual(expected);
  expect(
    declaredDependencies(
      "apps/api/package-lock.json",
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": content, "node_modules/a": { version: "1.0.0" } },
      }),
    ),
  ).toEqual(expected);
});

test.each([
  "package.json5",
  "my-package.json",
  "package.json/a",
  "my-package-lock.json",
  "my-pnpm-lock.yaml",
  "pnpm-lock.yml",
  "pnpm-workspace.yaml",
  "yarn.lock",
])("%s is not read", (path) => {
  expect(declaredDependencies(path, "{}")).toBeNull();
});

test.each(["apps/api/package.json", "apps/api/package-lock.json"])(
  "%s throws when it is not an object in JSON",
  (path) => {
    const read = (text: string) => () => declaredDependencies(path, text);
    expect(read("{")).toThrow(new Error(`${path}: is not valid JSON`));
    for (const text of ["[]", "null", '"a"']) {
      expect(read(text)).toThrow(new Error(`${path}: is not an object`));
    }
  },
);

test.each([
  ["a list", ["a"]],
  ["null", null],
  ["a text", "a"],
  ["a dependency that is not a text", { a: "1.0.0", b: 1 }],
])("a section that is %s throws", (_name, section) => {
  const broken = "devDependencies is not a list of dependencies";
  expect(() => manifest({ devDependencies: section })).toThrow(
    new Error(`package.json: ${broken}`),
  );
  expect(() => lockfile({ "apps/api": { devDependencies: section } })).toThrow(
    new Error(`${LOCKFILE}: ${broken}`),
  );
});

test.each([2, 3])("a lockfile of version %i gives what installs", (version) => {
  expect(lockfile(WORKSPACE, version)).toEqual([
    dependency("left-pad", "^1.2.0", "1.3.0"),
    dependency("is-odd", "3.0.1", "3.0.1"),
    fixed("isarray", "npm:isarray@^2.0.0", null, "2.0.5", null, null),
    dependency("root-sib", "file:../../sib", null, true),
  ]);
});

const X = { x: "*" };
const ALL = ["3.0.0", "2.0.0", "1.0.0"];

test("the version comes from the nearest folder", () => {
  const x = { dependencies: { x: "*" } };
  expect(
    lockfile({
      "": x,
      "apps/api": x,
      "apps/web": x,
      "libs/ui": x,
      apps: {},
      "apps/api/node_modules/x": { version: "2.0.0" },
      "apps/node_modules/x": { version: "3.0.0" },
      "node_modules/x": { version: "1.0.0" },
    }),
  ).toEqual(
    ["1.0.0", "2.0.0", "3.0.0", "1.0.0"].map((version) =>
      dependency("x", "*", version),
    ),
  );
});

test("an entry inside a folder that the lockfile does not have is ignored", () => {
  expect(
    lockfile({
      "apps/api": { dependencies: { x: "*" } },
      "apps/node_modules/x": { version: "3.0.0" },
      "constructor/api": { dependencies: { x: "*" } },
      "constructor/node_modules/x": { version: "3.0.0" },
      "node_modules/x": { version: "1.0.0" },
    }),
  ).toEqual([dependency("x", "*", "1.0.0"), dependency("x", "*", "1.0.0")]);
});

test.each<[string, object, object, object, string[]]>([
  ["nothing", { dependencies: X }, {}, {}, ["3.0.0"]],
  [
    "the entry",
    { dependencies: X },
    {},
    { optional: true },
    ["3.0.0", "2.0.0"],
  ],
  ["its list", { optionalDependencies: X }, {}, {}, ALL],
  [
    "a mark of development",
    { dependencies: X },
    {},
    { dev: true },
    ["3.0.0", "2.0.0"],
  ],
  [
    "a mark of a peer",
    { devDependencies: X },
    {},
    { peer: true },
    ["3.0.0", "2.0.0"],
  ],
  [
    "a mark of both",
    { dependencies: X },
    {},
    { devOptional: true },
    ["3.0.0", "2.0.0"],
  ],
  [
    "a mark that is not true",
    { dependencies: X },
    {},
    { optional: 1 },
    ["3.0.0", "2.0.0"],
  ],
  [
    "a mark that one list denies",
    { devDependencies: X },
    { dependencies: X },
    { dev: true },
    ["3.0.0", "2.0.0"],
  ],
  [
    "a mark in the other list",
    { dependencies: X },
    { devDependencies: X },
    { dev: true },
    ["3.0.0", "2.0.0"],
  ],
  [
    "no false mark",
    { devDependencies: X },
    {},
    { dev: true, devOptional: true },
    ["3.0.0"],
  ],
  ["package.json", { dependencies: X }, { optionalDependencies: X }, {}, ALL],
])(
  "one that npm can leave out gives the ones above too: %s says so",
  (_name, list, manifest, entry, versions) => {
    const packages = {
      "apps/api": list,
      apps: {},
      "apps/api/node_modules/x": { version: "3.0.0", ...entry },
      "apps/node_modules/x": { version: "2.0.0" },
      "node_modules/x": { version: "1.0.0" },
    };
    expect(beside({ "apps/api/package.json": manifest }, packages)).toEqual(
      versions.map((version) => dependency("x", "*", version)),
    );
  },
);

test("a package of the workspace is local", () => {
  expect(
    lockfile({
      "": { dependencies: { api: "*", web: "*" } },
      "node_modules/api": { link: true, version: "1.0.0" },
      "node_modules/web": { link: "true", version: "1.0.0" },
    }),
  ).toEqual([
    dependency("api", "*", null, true),
    fixed("web", "*", null, "1.0.0", null, null),
  ]);
});

test.each([
  ["no entry", {}],
  ["an entry that is null", { "node_modules/y": null }],
  ["an entry without a version", { "node_modules/y": {} }],
])("a dependency with %s has no version", (_name, entries) => {
  expect(
    lockfile({ "": { dependencies: { y: "1.0.0" } }, ...entries }),
  ).toEqual([dependency("y", "1.0.0", null)]);
});

test.each([1, ["1.0.0"], "^1.0.0"])(
  "the version %j of package-lock.json is only compared",
  (version) => {
    expect(
      lockfile({
        "": { dependencies: { y: "1.0.0" } },
        "node_modules/y": { version },
      }),
    ).toEqual([fixed("y", "1.0.0", null, version, null, null)]);
  },
);

test("a nearest entry that is broken hides the ones above", () => {
  expect(
    lockfile({
      "apps/api": { dependencies: { y: "*" } },
      "apps/api/node_modules/y": null,
      "node_modules/y": { version: "1.0.0" },
    }),
  ).toEqual([dependency("y", "*", null)]);
});

test("a folder that is not an object is skipped", () => {
  expect(
    lockfile({
      a: null,
      b: { dependencies: { y: "*" } },
    }),
  ).toEqual([dependency("y", "*", null)]);
});

test("a folder with a name like node_modules counts", () => {
  expect(
    lockfile({
      node_modules_old: { dependencies: { z: "*" } },
      "node_modules_old/node_modules/z": { version: "1.0.0" },
      "old_node_modules/a": { dependencies: { y: "1.0.0" } },
      "Node_Modules/b": { dependencies: { w: "1.0.0" } },
    }),
  ).toEqual([
    dependency("z", "*", "1.0.0"),
    dependency("y", "1.0.0", null),
    dependency("w", "1.0.0", null),
  ]);
});

test("a package installed inside a folder is not a folder", () => {
  expect(
    lockfile({ "apps/api/node_modules/a": { dependencies: { b: "1.0.0" } } }),
  ).toEqual([]);
});

test.each([
  ["version 1", { lockfileVersion: 1, packages: {} }],
  ["version 4", { lockfileVersion: 4, packages: {} }],
  ["a version in a text", { lockfileVersion: "3", packages: {} }],
  ["no version", { packages: {} }],
  ["no packages", { lockfileVersion: 3 }],
  ["a list of packages", { lockfileVersion: 3, packages: [] }],
])("a lockfile with %s throws", (_name, content) => {
  expect(() => declaredDependencies(LOCKFILE, JSON.stringify(content))).toThrow(
    new Error(OLD),
  );
});

test("a name of the prototype of an object is one more name", () => {
  // Written as text: in a literal, __proto__ would set the prototype.
  const section = '{"dependencies":{"__proto__":"1.0.0","constructor":"*"}}';
  expect(declaredDependencies("package.json", section)).toEqual([
    dependency("__proto__", "1.0.0", "1.0.0"),
    dependency("constructor", "*", null),
  ]);
  expect(
    declaredDependencies(
      LOCKFILE,
      `{"lockfileVersion":3,"packages":{"":${section}}}`,
    ),
  ).toEqual([
    dependency("__proto__", "1.0.0", null),
    dependency("constructor", "*", null),
  ]);
});

/** What a lockfile gives in a repository with these other files. */
function beside(
  files: Record<string, unknown>,
  packages: unknown,
  path = LOCKFILE,
): unknown {
  const text = JSON.stringify({ lockfileVersion: 3, packages });
  return declaredDependencies(path, text, files);
}

const ASKS = { dependencies: { a: "^1.0.0" } };
const ODD_A = { version: "1.0.0", resolved: "https://e.test/b.tgz" };
const FIXED_A = fixed(
  "a",
  "^1.0.0",
  null,
  "1.0.0",
  "https://e.test/b.tgz",
  null,
);

test.each<[string, string, Record<string, unknown>, unknown]>([
  ["the root without a list", LOCKFILE, { "package.json": ASKS }, { "": {} }],
  ["no root", LOCKFILE, { "package.json": ASKS }, {}],
  ["a root that is null", LOCKFILE, { "package.json": ASKS }, { "": null }],
  ["a folder", LOCKFILE, { "apps/x/package.json": ASKS }, { "apps/x": {} }],
  [
    "a lockfile in a folder",
    `web/${LOCKFILE}`,
    { "web/package.json": ASKS },
    {},
  ],
  [
    "a folder above that of the lockfile",
    `web/${LOCKFILE}`,
    { "lib/package.json": ASKS },
    { "../lib": {} },
  ],
  ["npm-shrinkwrap.json", "npm-shrinkwrap.json", { "package.json": ASKS }, {}],
])(
  "what a list leaves out comes from package.json: %s",
  (_name, path, files, packages) => {
    const all = { ...(packages as object), "node_modules/a": ODD_A };
    expect(beside(files, all, path)).toEqual([FIXED_A]);
  },
);

test("a dependency is repeated only when the two files ask for something else", () => {
  const files = {
    "package.json": {
      dependencies: { a: "^1.0.0", b: "2.0.0", d: "^1.0.0" },
      peerDependencies: { c: "1.0.0" },
      optionalDependencies: { a: "^1.0.0" },
    },
  };
  const root = { dependencies: { a: "^1.0.0", b: "1.0.0" } };
  const packages = { "": root, "node_modules/a": { version: "1.2.0" } };
  expect(beside(files, packages)).toEqual([
    dependency("a", "^1.0.0", "1.2.0"),
    dependency("b", "1.0.0", null),
    dependency("b", "2.0.0", null),
    dependency("d", "^1.0.0", null),
  ]);
});

test("a package.json out of the repository is not read", () => {
  const files = { "../lib/package.json": ASKS, "../package.json": ASKS };
  expect(beside(files, { "../lib": {}, "..": {} })).toEqual([]);
});

test.each([
  [[], "is not an object"],
  [{ dependencies: [] }, "dependencies is not a list of dependencies"],
])("it is an error when a package.json beside is %j", (content, message) => {
  expect(() => beside({ "x/package.json": content }, { x: {} })).toThrow(
    new Error(`x/package.json: ${message}`),
  );
});

test("it is an error when a package.json beside cannot be read", () => {
  const text = JSON.stringify({ lockfileVersion: 3, packages: {} });
  const read = () => {
    throw new Error("no access");
  };
  expect(() => declaredWith(LOCKFILE, text, read)).toThrow("no access");
});

test("a byte order mark at the start is not part of the JSON", () => {
  const text = `\uFEFF${JSON.stringify(ASKS)}`;
  const a = dependency("a", "^1.0.0", null);
  expect(declaredDependencies("package.json", text)).toEqual([a]);
});

const BAD_KEY = "a folder of packages is not as npm writes it";
const BAD_FOLDER = "two packages can have the same folder";
const BAD_LINK = "a link points to an installed package";

test.each([
  ["./node_modules/a", LOCKFILE],
  ["node_modules/a/", LOCKFILE],
  ["node_modules//a", LOCKFILE],
  ["node_modules/b/../a", LOCKFILE],
  ["/repo/node_modules/a", LOCKFILE],
  ["./", LOCKFILE],
  [".", LOCKFILE],
  ["../repo/node_modules/a", LOCKFILE],
  ["../x/../lib", LOCKFILE],
  ["../repo/Node_Modules/a", LOCKFILE],
  ["../web/node_modules/a", `web/${LOCKFILE}`],
  ["../../repo/web/node_modules/a", `web/${LOCKFILE}`],
])("the key %s of %s is not one that npm writes", (key, path) => {
  const packages = { "": ASKS, "node_modules/a": { version: "1.0.0" } };
  expect(() => beside({}, { ...packages, [key]: ODD_A }, path)).toThrow(
    new Error(`${path}: ${BAD_KEY}`),
  );
});

test("a folder with a name that starts with two dots is of the repository", () => {
  expect(lockfile({ "": {}, "..x/node_modules/b": {} })).toEqual([]);
});

test("the keys that npm writes for other folders are read", () => {
  const packages = {
    "": ASKS,
    "../lib": {},
    "../lib/node_modules/b": { version: "1.0.0" },
    "../../out": {},
    "node_modules/a": { version: "1.0.0" },
    "node_modules/a/node_modules/@s/b": { version: "1.0.0" },
  };
  expect(beside({}, packages, `web/${LOCKFILE}`)).toEqual([
    dependency("a", "^1.0.0", "1.0.0"),
  ]);
});

test.each<[unknown, unknown]>([
  [true, "node_modules/z"],
  [true, "apps/x/node_modules/z"],
  [true, "apps/../node_modules/z"],
  [true, "Node_Modules/z"],
  [true, "node_module\u017f/z"],
  [true, "node_modules"],
  [true, "node_modules\\z"],
  [true, "libs\\z\\node_modules\\z"],
  [true, "file:node_modules/z"],
  [true, ["node_modules/z"]],
  [1, "node_modules/z"],
])("a link %j to %j is not one that npm writes", (link, resolved) => {
  const packages = { "": ASKS, "node_modules/a": { link, resolved } };
  expect(() => lockfile(packages)).toThrow(
    new Error(`${LOCKFILE}: ${BAD_LINK}`),
  );
});

test("an address with node_modules is not a link", () => {
  const resolved = "https://e.test/node_modules/b.tgz";
  const packages = { "": ASKS, "node_modules/a": { resolved } };
  expect(lockfile(packages)).toEqual([
    fixed("a", "^1.0.0", null, null, resolved, null),
  ]);
});

test.each(["old_node_modules/z", "node_modules_old/z"])(
  "a link to %s is local",
  (resolved) => {
    const packages = { "": ASKS, "node_modules/a": { link: true, resolved } };
    expect(lockfile(packages)).toEqual([dependency("a", "^1.0.0", null, true)]);
  },
);

const PNPM = "pnpm-lock.yaml";

/** What pnpm 12 writes for a workspace with the folder apps/api. */
const PNPM_WORKSPACE = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      left-pad:
        specifier: ^1.2.0
        version: 1.3.0

  apps/api:
    dependencies:
      is-odd:
        specifier: 3.0.1
        version: 3.0.1
      isarray:
        specifier: npm:isarray@^2.0.0
        version: 2.0.5
      root-sib:
        specifier: file:../../sib
        version: file:sib

packages:

  is-odd@3.0.1:
    resolution: {integrity: sha512-example}
  left-pad@1.3.0:
    resolution: {integrity: sha512-example}
  root-sib@file:sib:
    resolution: {directory: sib, type: directory}

snapshots:

  is-odd@3.0.1: {}
  left-pad@1.3.0: {}
  root-sib@file:sib: {}
`;

function pnpm(text: string, path = PNPM): unknown {
  return declaredDependencies(path, text);
}

/** A lockfile of pnpm with these importers, written in one line. */
function importers(text: string): string {
  return `lockfileVersion: '9.0'\nimporters: ${text}\n`;
}

/** The same, with a package of the registry, in 1.0.0, for each name. */
function installs(names: string[], text: string): string {
  const packages = names.map((name) => [
    `${name}@1.0.0`,
    { resolution: { integrity: "x" } },
  ]);
  return `${importers(text)}packages: ${JSON.stringify(Object.fromEntries(packages))}\nsnapshots: {}\n`;
}

/** What a lockfile of pnpm gives for one dependency, with these packages. */
function locked(
  specifier: string,
  version: string,
  packages: object = {},
  name = "a",
): unknown {
  const entry = JSON.stringify({ [name]: { specifier, version } });
  const text = importers(`{ .: { dependencies: ${entry} } }`);
  return pnpm(`${text}packages: ${JSON.stringify(packages)}\nsnapshots: {}\n`);
}

test.each([PNPM, `apps/${PNPM}`])("%s gives what installs", (path) => {
  expect(pnpm(PNPM_WORKSPACE, path)).toEqual([
    dependency("left-pad", "^1.2.0", "1.3.0"),
    dependency("is-odd", "3.0.1", "3.0.1"),
    fixed("isarray", "npm:isarray@^2.0.0", "2.0.5", null, null),
    dependency("root-sib", "file:../../sib", null, true),
  ]);
});

test.each([
  ["10.0.1(eslint@10.10.0(jiti@1.21.7))", "10.0.1"],
  ["1.2.3-beta.1(a@1.0.0)(b@2.0.0)", "1.2.3-beta.1"],
])("the version '%s' of pnpm-lock.yaml gives %s", (version, exact) => {
  const packages = { [`a@${exact}`]: { resolution: { integrity: "x" } } };
  expect(locked("^1.0.0", version, packages)).toEqual([
    dependency("a", "^1.0.0", exact),
  ]);
});

test.each([
  ["https://e.test/a/tar.gz/abc", "https://e.test/a/tar.gz/abc"],
  ["https://e.test/a(b@1.0.0(c@2.0.0))(d@1.0.0)", "https://e.test/a"],
  ["https://e.test/a(1)/b.tgz", "https://e.test/a(1)/b.tgz"],
  ["https://e.test/a(1)/b(c@1.0.0)", "https://e.test/a(1)/b"],
  ["b@1.0.0(c@2.0.0)", "b@1.0.0"],
  ["1.0.0(a", "1.0.0(a"],
  ["1.0.0(", "1.0.0("],
  ["1.0.0(a))", "1.0.0(a))"],
  ["1.0.0(a))(", "1.0.0(a))("],
  ["1.0.0)", "1.0.0)"],
  ["^1.0.0", "^1.0.0"],
  ["", ""],
])("the version '%s' of pnpm-lock.yaml fixes '%s'", (version, value) => {
  expect(locked("^1.0.0", version)).toEqual([
    fixed("a", "^1.0.0", value, null, null),
  ]);
});

test.each(CATALOGS)("%s has the version of pnpm-lock.yaml", (specifier) => {
  const packages = { "a@1.2.3": { resolution: { integrity: "x" } } };
  expect(locked(specifier, "1.2.3(b@1.0.0)", packages)).toEqual([
    dependency("a", specifier, "1.2.3"),
  ]);
  expect(locked(specifier, "b@1.2.3")).toEqual([
    fixed("a", specifier, "b@1.2.3", null, null),
  ]);
});

const ALIAS = "npm:b@^1.0.0";

/** A lockfile of pnpm with the alias a of b, and these packages. */
function alias(packages: string): string {
  const entry = `{ specifier: "${ALIAS}", version: b@1.2.3(c@1.0.0) }`;
  return `${importers(`{ .: { dependencies: { a: ${entry} } } }`)}packages: ${packages}\nsnapshots: {}\n`;
}

const HASH = "{ resolution: { integrity: x }, engines: { node: '>=1' } }";
const TARBALL =
  "{ resolution: { tarball: t, gitHosted: true, integrity: y }, engines: {} }";
const HASH_FIXED = [["integrity", "x"]];
const TARBALL_FIXED = [
  ["integrity", "y"],
  ["tarball", "t"],
];

test.each([
  ["the version", `{ b@1.2.3: ${HASH} }`, null, HASH_FIXED],
  ["the name", `{ a@b@1.2.3: ${TARBALL} }`, TARBALL_FIXED, null],
  [
    "both",
    `{ b@1.2.3: ${HASH}, a@b@1.2.3: ${TARBALL} }`,
    TARBALL_FIXED,
    HASH_FIXED,
  ],
  ["the peers", `{ b@1.2.3(c@1.0.0): ${HASH} }`, null, null],
  ["a null entry", "{ b@1.2.3: null }", null, null],
  ["an empty entry", "{ b@1.2.3: {} }", null, null],
  ["a resolution in a text", "{ b@1.2.3: { resolution: x } }", null, null],
  ["no packages", "null", null, null],
  ["packages in a list", "[]", null, null],
])(
  "pnpm-lock.yaml fixes where a package comes from: %s",
  (_name, packages, byName, byVersion) => {
    expect(pnpm(alias(packages))).toEqual([
      fixed("a", ALIAS, "b@1.2.3", byName, byVersion),
    ]);
  },
);

test("each document of pnpm-lock.yaml has its own packages", () => {
  const text = (hash: string) =>
    alias(`{ b@1.2.3: { resolution: { integrity: ${hash} } } }`);
  expect(pnpm(`${text("x")}---\n${text("y")}`)).toEqual(
    ["x", "y"].map((hash) =>
      fixed("a", ALIAS, "b@1.2.3", null, [["integrity", hash]]),
    ),
  );
});

test.each([
  ["a", { integrity: "x" }],
  ["a", { integrity: "x", tarball: `${SITE}/a/-/a-1.2.3.tgz` }],
  ["@s/a", { tarball: `${SITE}/@s/a/-/a-1.2.3.tgz` }],
])("pnpm-lock.yaml has the version of %s, with %j", (name, resolution) => {
  const packages = { [`${name}@1.2.3`]: { resolution } };
  expect(locked("^1.0.0", "1.2.3", packages, name)).toEqual([
    dependency(name, "^1.0.0", "1.2.3"),
  ]);
});

test.each<[string, Record<string, unknown>]>([
  ["another server", { tarball: "https://e.test/a/-/a-1.2.3.tgz" }],
  ["another package", { tarball: `${SITE}/b/-/b-1.2.3.tgz` }],
  ["a file of the disk", { tarball: "file:a.tgz" }],
  ["a type", { type: "git" }],
  ["a field that is not known", { integrity: "x", path: "y" }],
])("pnpm-lock.yaml does not give a version for %s", (_name, resolution) => {
  const packages = { "a@1.2.3": { resolution } };
  expect(locked("^1.0.0", "1.2.3", packages)).toEqual([
    fixed("a", "^1.0.0", "1.2.3", Object.entries(resolution), null),
  ]);
});

test.each([
  ["packages", "a@1.2.3", { version: "1.0.0" }],
  ["packages", "a@1.2.3", { name: "b" }],
  ["packages", "a@1.2.3", { id: "b@1.0.0" }],
  ["snapshots", "a@1.2.3(b@1.0.0)", { version: "1.0.0" }],
])("%s of pnpm-lock.yaml cannot say that %s is %j", (list, key, more) => {
  const from = { resolution: { integrity: "x" } };
  const packages = { "a@1.2.3": from };
  const text = JSON.stringify({
    lockfileVersion: "9.0",
    importers: {
      ".": {
        dependencies: { a: { specifier: "*", version: "1.2.3(b@1.0.0)" } },
      },
    },
    packages,
    snapshots: {},
    [list]: { [key]: { ...(list === "packages" ? from : {}), ...more } },
  });
  expect(pnpm(text)).toEqual([
    fixed("a", "*", "1.2.3", [["integrity", "x"]], null),
  ]);
});

test("a resolution that is only in snapshots does not count", () => {
  const entry = "{ specifier: ^1.0.0, version: 1.2.3 }";
  const text = importers(`{ .: { dependencies: { a: ${entry} } } }`);
  const snapshots = "snapshots: { a@1.2.3: { resolution: { integrity: x } } }";
  expect(pnpm(`${text}packages: { a@1.2.3: {} }\n${snapshots}\n`)).toEqual([
    fixed("a", "^1.0.0", "1.2.3", null, null),
  ]);
});

const FOLDER = { directory: "x", type: "directory" };

test.each<[string, string, object]>([
  ["workspace:*", "link:../../packages/shared", {}],
  ["^1.0.0", "link:../x", {}],
  ["workspace:*", "file:x(b@1.0.0)", FOLDER],
  ["^1.0.0", "file:x", FOLDER],
  ["file:x", "file:x", { integrity: "x", tarball: "file:x" }],
])(
  "%s that installs %s, with %j, is local",
  (specifier, version, resolution) => {
    expect(locked(specifier, version, { "a@file:x": { resolution } })).toEqual([
      dependency("a", specifier, null, true),
    ]);
  },
);

test.each<[string, string, Record<string, unknown>]>([
  ["workspace:*", "1.0.0", { integrity: "x" }],
  ["file:x", "b@1.0.0", { integrity: "x" }],
  ["github:a/b", "file:x", { repo: "r", type: "git" }],
  ["^1.0.0", "file:x", { tarball: "https://e.test/file:x" }],
  ["file:x", "file:x", { tarball: ["file:x"] }],
  ["file:x", "file:x", { tarball: "file:x", type: "git" }],
  ["^1.0.0", "my-file:x", FOLDER],
  ["^1.0.0", "b@link:x", FOLDER],
])("%s that installs %s, with %j, is not local", (specifier, version, from) => {
  const packages = { [`a@${version}`]: { resolution: from } };
  expect(locked(specifier, version, packages)).toEqual([
    fixed("a", specifier, version, Object.entries(from), null),
  ]);
});

test.each(["b@file:x", "@s/b@file:x", "@s/b@file:x(c@1.0.0)"])(
  "%s is local, with a name of its own",
  (version) => {
    const key = version.replace("(c@1.0.0)", "");
    const packages = { [key]: { resolution: FOLDER } };
    expect(locked("file:x", version, packages)).toEqual([
      dependency("a", "file:x", null, true),
    ]);
    const other = {
      [key]: { resolution: { type: "git" } },
      [`a@${key}`]: { resolution: FOLDER },
    };
    expect(locked("file:x", version, other)).toEqual([
      fixed("a", "file:x", key, Object.entries(FOLDER), [["type", "git"]]),
    ]);
    const alone = { [`a@${key}`]: { resolution: FOLDER } };
    expect(locked("file:x", version, alone)).toEqual([
      fixed("a", "file:x", key, Object.entries(FOLDER), null),
    ]);
  },
);

test.each(["packages", "snapshots"])(
  "a file of the disk with an id in %s is not local",
  (list) => {
    const from = { tarball: "file:x" };
    const key = "b@file:x";
    const text = JSON.stringify({
      lockfileVersion: "9.0",
      importers: {
        ".": { dependencies: { a: { specifier: "file:x", version: key } } },
      },
      packages: { [key]: { resolution: from, version: "1.0.0" } },
      snapshots: { [key]: {} },
    });
    expect(pnpm(text)).toEqual([dependency("a", "file:x", null, true)]);
    const lists = JSON.parse(text) as Record<string, Record<string, object>>;
    lists[list] = { [key]: { ...lists[list]?.[key], id: "c@1.0.0" } };
    expect(pnpm(JSON.stringify(lists))).toEqual([
      fixed("a", "file:x", key, null, [["tarball", "file:x"]]),
    ]);
  },
);

test("the resolution of another key does not make up for a bad one or none", () => {
  const packages = {
    "a@1.2.3": { resolution: { type: "git" } },
    "1.2.3": { resolution: { integrity: "x" } },
  };
  expect(locked("^1.0.0", "1.2.3", packages)).toEqual([
    fixed("a", "^1.0.0", "1.2.3", [["type", "git"]], [["integrity", "x"]]),
  ]);
  const alone = { "1.2.3": packages["1.2.3"] };
  expect(locked("^1.0.0", "1.2.3", alone)).toEqual([
    fixed("a", "^1.0.0", "1.2.3", null, [["integrity", "x"]]),
  ]);
});

test("a file of the disk that packages does not have is not local", () => {
  expect(locked("file:x", "file:x")).toEqual([
    fixed("a", "file:x", "file:x", null, null),
  ]);
});

test.each(["my-link:x", "my-file:x", "linkx", "filex"])(
  "%s is not a link",
  (version) => {
    expect(locked("^1.0.0", version)).toEqual([
      fixed("a", "^1.0.0", version, null, null),
    ]);
  },
);

test.each(ELSEWHERE)("%s has no version in pnpm-lock.yaml", (specifier) => {
  expect(locked(specifier, "1.2.3")).toEqual([
    fixed("a", specifier, "1.2.3", null, null),
  ]);
});

test.each([
  "link:node_modules/.pnpm/b@1.0.0/node_modules/b",
  "link:../node_modules/b",
  "link:Node_Modules/b",
  "file:node_modules/b",
])("the version %s of pnpm-lock.yaml is of an installed package", (version) => {
  const directory = version.slice("file:".length);
  const folder = { resolution: { directory, type: "directory" } };
  expect(() => locked("^1.0.0", version, { [`a@${version}`]: folder })).toThrow(
    new Error(`${PNPM}: ${BAD_LINK}`),
  );
});

test("an alias with node_modules in its version is not a link", () => {
  const version = "https://e.test/node_modules/b.tgz";
  expect(locked("^1.0.0", version)).toEqual([
    fixed("a", "^1.0.0", version, null, null),
  ]);
});

test.each<object>([
  { type: "directory", directory: "y" },
  { type: "directory" },
  { directory: "x" },
  { tarball: "file:y" },
])("file:x is not of the disk with the resolution %j", (resolution) => {
  const values = Object.entries(resolution).sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  expect(locked("file:x", "file:x", { "a@file:x": { resolution } })).toEqual([
    fixed("a", "file:x", "file:x", values, null),
  ]);
});

/** What a lockfile of pnpm with these snapshots gives. */
function snapshots(list: Record<string, object>): unknown {
  return pnpm(`${importers("{}")}snapshots: ${JSON.stringify(list)}\n`);
}

function keys(...names: string[]): Record<string, object> {
  return Object.fromEntries(names.map((name) => [name, {}]));
}

const LONG = `a@1.0.0(${"b".repeat(120)}@1.0.0#)`;
// The first letters of the name, and the hash that pnpm 10 and pnpm 9 add.
const SHORT_10 = "a@1.0.0_bbb_1692558cc76104f32e0199e5faaea021";
const SHORT_9 = "a@1.0.0_bbb_ifhmazasxiseplbyzqskirqlh4";

test.each([
  ["a@1.0.0(b@1.0.0)", "a@1.0.0_b@1.0.0"],
  ["a@1.0.0(b@1.0.0)", "c@1.0.0", "a@1.0.0(b@1.0.0"],
  ["a@1.0.0(b@1.0.0)(c@1.0.0)", "a@1.0.0_b@1.0.0_c@1.0.0"],
  ["a@1.0.0(b@1.0.0(c@1.0.0))(d@1.0.0)", "a@1.0.0_b@1.0.0_c@1.0.0__d@1.0.0"],
  ["a@1.0.0(b\u00e9@1.0.0)", "a@1.0.0_be\u0301@1.0.0"],
  ["a@1.0.0(s@1.0.0)", "a@1.0.0_\u017f@1.0.0"],
  ["A@1.0.0(b@1.0.0)", "A@1.0.0_b@1.0.0"],
  [LONG, SHORT_10],
  [LONG, SHORT_9],
  [LONG, SHORT_9.toUpperCase()],
  [SHORT_10.replace(/_([^_]*)$/, "($1)"), LONG],
  ...Array.from('\\/:*?"<>|#').map((sign) => [`a@1${sign}${sign}0`, "a@1++0"]),
])(
  "two packages of pnpm-lock.yaml have the same folder: %s and %s",
  (...names) => {
    expect(() => snapshots(keys(...names))).toThrow(
      new Error(`${PNPM}: ${BAD_FOLDER}`),
    );
  },
);

test.each<[string, object]>([
  ["a@1.0.0", { dependencies: { A: "b@1.0.0" } }],
  ["a@1.0.0", { optionalDependencies: { A: "b@1.0.0" } }],
  ["a@1.0.0", { dependencies: { b: "1.0.0", A: "b@1.0.0", c: "1.0.0" } }],
  ["a@1.0.0(b@1.0.0)", { dependencies: { A: "b@1.0.0" } }],
  ["@s/be\u0301@1.0.0", { dependencies: { "@s/b\u00e9": "b@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "../../a@1.0.0/node_modules/a": "c@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "@s/../a": "c@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "..": "c@1.0.0" } }],
  ["ass@1.0.0", { dependencies: { "a\u1e9e": "b@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "/a": "c@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "\\a": "c@1.0.0" } }],
  ["b@1.0.0", { dependencies: { "@s\\x/a": "c@1.0.0" } }],
  ["b\\c@1.0.0", {}],
  ["/a@1.0.0", {}],
  ["../a@1.0.0", {}],
  ["b/c@1.0.0", {}],
])(
  "%s of pnpm-lock.yaml takes the place of another with %j",
  (key, content) => {
    expect(() => snapshots({ [key]: content })).toThrow(
      new Error(`${PNPM}: ${BAD_FOLDER}`),
    );
  },
);

const HEX = "0123456789abcdef".repeat(2);

test("the keys that pnpm writes in snapshots have their own folders", () => {
  const names = [
    "a@1.0.0",
    "a@1.0.0(b@1.0.0)",
    "a@1.0.0)",
    "a@1.0.0(b@1.0.0)(c@1.0.0)",
    "a@1.0.0(b@1.0.0(c@1.0.0))",
    "@s/a@1.0.0",
    "Aa@1.0.0",
    "aA@1.0.0",
    LONG,
    `a@1.0.0(patch_hash=${HEX}${HEX})`,
    `a@1.0.0(${HEX})`,
    "a@1.0.0(abcdefghijklmnopqrstuvwxyz)",
    `a@https://codeload.github.com/o/a/tar.gz/${HEX}01234567`,
  ];
  const asks = { dependencies: { b: "1.0.0", "@s/c": "1.0.0", a: "0.1.0" } };
  expect(snapshots({ ...keys(...names), "a@2.0.0": asks })).toEqual([]);
});

test.each([
  ["packages: { a@1.0.0: { dependencies: { b: 1.0.0 } } }", "snapshots: {}"],
  ["packages: { a@1.0.0: { optionalDependencies: {} } }", "snapshots: {}"],
  ["packages: { b@1.0.0: {}, a@1.0.0: { dependencies: {} } }", "snapshots: {}"],
  ["packages: {}", ""],
  ["packages: {}", "snapshots: []"],
])("pnpm does not write %s with %s", (packages, rest) => {
  expect(() => pnpm(`${importers("{}")}${packages}\n${rest}\n`)).toThrow(
    new Error(`${PNPM}: packages and snapshots are not as pnpm writes them`),
  );
});

test("each document of pnpm-lock.yaml has its own folders", () => {
  const one = `${importers("{}")}snapshots: { a@1.0.0: {} }\n`;
  expect(pnpm(`---\n${one}---\n${one}`)).toEqual([]);
});

test("a folder of pnpm-lock.yaml gives its five sections, in order", () => {
  const section = (name: string) =>
    `{ ${name}: { specifier: 1.0.0, version: 1.0.0 } }`;
  expect(
    pnpm(
      installs(
        ["p", "d", "o", "c", "m"],
        `{ .: { optionalDependencies: ${section("o")}, ` +
          `devDependencies: ${section("d")}, ` +
          `packageManagerDependencies: ${section("m")}, ` +
          `configDependencies: ${section("c")}, ` +
          `dependencies: ${section("p")} } }`,
      ),
    ),
  ).toEqual(
    ["p", "d", "o", "c", "m"].map((name) => dependency(name, "1.0.0", "1.0.0")),
  );
});

/** What pnpm 12 writes first when the repository sets pnpm and its packages. */
const PNPM_OWN = `---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies:
      is-number:
        specifier: 7.0.0
        version: 7.0.0
    packageManagerDependencies:
      pnpm:
        specifier: ^12.0.0
        version: 12.30.1

packages:

  is-number@7.0.0:
    resolution: {integrity: sha512-example}
  pnpm@12.30.1:
    resolution: {integrity: sha512-example}

snapshots:

  is-number@7.0.0: {}
  pnpm@12.30.1: {}

---
`;

const OWN = [
  dependency("is-number", "7.0.0", "7.0.0"),
  dependency("pnpm", "^12.0.0", "12.30.1"),
];

test("a pnpm-lock.yaml with two documents gives what the two declare", () => {
  expect(pnpm(PNPM_OWN + PNPM_WORKSPACE)).toEqual([
    ...OWN,
    ...(pnpm(PNPM_WORKSPACE) as unknown[]),
  ]);
});

test("each document of pnpm-lock.yaml is read, wherever it is", () => {
  const list = (name: string) =>
    installs(
      [name],
      `{ .: { dependencies: { ${name}: { specifier: 1.0.0, version: 1.0.0 } } } }`,
    );
  expect(pnpm(`${list("a")}${PNPM_OWN}${list("b")}`)).toEqual([
    dependency("a", "1.0.0", "1.0.0"),
    ...OWN,
    dependency("b", "1.0.0", "1.0.0"),
  ]);
});

test("an empty document of pnpm-lock.yaml declares nothing", () => {
  // What `pnpm add --config` writes in a repository without a lockfile.
  expect(pnpm(PNPM_OWN)).toEqual(OWN);
  expect(pnpm(`---\n${PNPM_OWN}`)).toEqual(OWN);
});

test("a lone carriage return ends a line of pnpm-lock.yaml", () => {
  const entry = (name: string) =>
    `      ${name}: { specifier: 1.0.0, version: 1.0.0 }`;
  const text =
    `\n  .:\n    dependencies:\n${entry("a")}\n` +
    `      # x\r${entry("b")}\r      # y\r${entry("c")}`;
  expect(pnpm(installs(["a", "b", "c"], text))).toEqual(
    ["a", "b", "c"].map((name) => dependency(name, "1.0.0", "1.0.0")),
  );
});

test("a package.json has no sections of pnpm", () => {
  const text = JSON.stringify({
    configDependencies: { a: "1.0.0" },
    packageManagerDependencies: { b: "1.0.0" },
  });
  expect(declaredDependencies("package.json", text)).toEqual([]);
});

test.each(["{ .: {} }", "\n  .:", "{}"])(
  "a pnpm-lock.yaml with the importers '%s' has no dependencies",
  (text) => {
    expect(pnpm(importers(text))).toEqual([]);
  },
);

test("an empty folder does not hide the ones after it", () => {
  const list = "{ a: { specifier: 1.0.0, version: 1.0.0 } }";
  expect(
    pnpm(installs(["a"], `{ .: null, x: {}, y: { dependencies: ${list} } }`)),
  ).toEqual([dependency("a", "1.0.0", "1.0.0")]);
});

test("a merge key of pnpm-lock.yaml brings its dependencies", () => {
  const list = "{ a: { specifier: ^1.0.0, version: 1.0.0 } }";
  expect(
    pnpm(installs(["a"], `{ .: { <<: { dependencies: ${list} } } }`)),
  ).toEqual([dependency("a", "^1.0.0", "1.0.0")]);
});

test("a name of the prototype is one more name in pnpm-lock.yaml", () => {
  const list = "{ constructor: { specifier: 1.0.0, version: 1.0.0 } }";
  expect(
    pnpm(
      installs(["constructor"], `{ constructor: { dependencies: ${list} } }`),
    ),
  ).toEqual([dependency("constructor", "1.0.0", "1.0.0")]);
});

const ONLY_9 = "only lockfile version 9.0 is read";
const NOT_YAML = "is not valid YAML";
const NOT_OBJECT = "is not an object";
const NO_IMPORTERS = "importers is not an object";
const NO_FOLDER = "a folder of importers is not an object";
const NO_LIST = "devDependencies is not a list of dependencies";

test.each([
  ["version 6.0", "lockfileVersion: '6.0'\nimporters: {}", ONLY_9],
  ["a version in a number", "lockfileVersion: 9.0\nimporters: {}", ONLY_9],
  ["no version", "importers: {}", ONLY_9],
  ["broken YAML", "a: [", NOT_YAML],
  ["a repeated key", "a: 1\na: 2", NOT_YAML],
  ["a key in a list", "a: { ? [b] : 1 }", NOT_YAML],
  ["a key in an alias", "a: &a b\n? *a\n: 1", NOT_YAML],
  ["a key with a tag", "a: { !!str <<: { b: 1 } }", NOT_YAML],
  ["an alias", "a: &a b\nc: *a", NOT_YAML],
  ["a key that is not a text", "%YAML 1.1\n---\na: { no: 1 }", NOT_YAML],
  ["the marks of a conflict", `a: "<<<<<<< b"`, NOT_YAML],
  ["the prototype as a key", "a: { __proto__: { b: 1 } }", NOT_YAML],
  ...[
    ["broken YAML", "a: [", NOT_YAML],
    ["too many aliases", `x: &a 1\ny: [${"*a, ".repeat(200)}]`, NOT_YAML],
    ["a broken nothing", "&a &b", NOT_YAML],
    ["a text", "just text", NOT_OBJECT],
    ["a false", "false", NOT_OBJECT],
    ["another version", "lockfileVersion: '6.0'\nimporters: {}", ONLY_9],
    ["no importers", "lockfileVersion: '9.0'", NO_IMPORTERS],
  ].flatMap(([name = "", text = "", message = ""]) => [
    [`${name} first`, `---\n${text}\n---\n${importers("{}")}`, message],
    [`${name} last`, `${importers("{}")}---\n${text}`, message],
  ]),
  ["only a comment", "# nothing", NOT_OBJECT],
  ["only empty documents", "---\n---\n", NOT_OBJECT],
  ["too many aliases", `x: &a 1\ny: [${"*a, ".repeat(200)}]`, NOT_YAML],
  ["a text", "just text", NOT_OBJECT],
  ["nothing", "", NOT_OBJECT],
  ["a list", "[]", NOT_OBJECT],
  ["no importers", "lockfileVersion: '9.0'", NO_IMPORTERS],
  ["importers in a list", importers("[]"), NO_IMPORTERS],
  ["a folder in a text", importers("{ .: a }"), NO_FOLDER],
  ["a folder in a list", importers("{ .: [] }"), NO_FOLDER],
  ...[
    "null",
    "[]",
    "{ a: 1.0.0 }",
    "{ a: null }",
    "{ a: { version: 1.0.0 } }",
    "{ a: { specifier: 1.0.0 } }",
    "{ a: { specifier: 1, version: 1.0.0 } }",
    "{ a: { specifier: 1.0.0, version: 1 } }",
  ].map((list) => [
    `the section ${list}`,
    importers(`{ .: { devDependencies: ${list} } }`),
    NO_LIST,
  ]),
])("a pnpm-lock.yaml with %s throws", (_name, text, message) => {
  const path = `apps/api/${PNPM}`;
  expect(() => pnpm(text, path)).toThrow(new Error(`${path}: ${message}`));
});

test("yaml is a dependency that Kletus needs to run", () => {
  const own = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as Record<string, unknown>;
  expect(own.dependencies).toHaveProperty("yaml");
  expect(own.devDependencies).not.toHaveProperty("yaml");
});
