import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { declaredDependencies } from "../src/adapters/npm-files.js";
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

test("the version comes from the nearest folder", () => {
  const x = { dependencies: { x: "*" } };
  expect(
    lockfile({
      "": x,
      "apps/api": x,
      "apps/web": x,
      "libs/ui": x,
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

test("a package of the workspace is local", () => {
  expect(
    lockfile({
      "": { dependencies: { api: "*", web: "*" } },
      "node_modules/api": { link: true, version: "1.0.0" },
      "node_modules/web": { link: "true", version: "1.0.0" },
    }),
  ).toEqual([
    dependency("api", "*", null, true),
    dependency("web", "*", "1.0.0"),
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
    }),
  ).toEqual([dependency("z", "*", "1.0.0")]);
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

  is-number@6.0.0:
    resolution: {integrity: sha512-example}
`;

function pnpm(text: string, path = PNPM): unknown {
  return declaredDependencies(path, text);
}

/** A lockfile of pnpm with these importers, written in one line. */
function importers(text: string): string {
  return `lockfileVersion: '9.0'\nimporters: ${text}\n`;
}

/** What a lockfile of pnpm gives for one dependency. */
function locked(specifier: string, version: string): unknown {
  const entry = JSON.stringify({ specifier, version });
  return pnpm(importers(`{ .: { dependencies: { a: ${entry} } } }`));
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
  expect(locked("^1.0.0", version)).toEqual([dependency("a", "^1.0.0", exact)]);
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
  expect(locked(specifier, "1.2.3(b@1.0.0)")).toEqual([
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
  return `${importers(`{ .: { dependencies: { a: ${entry} } } }`)}packages: ${packages}\n`;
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
  ["workspace:*", "link:../../packages/shared"],
  ["workspace:*", "1.0.0"],
  ["file:../../sib", "1.0.0"],
  ["^1.0.0", "link:../x"],
  ["^1.0.0", "file:x"],
])("%s that installs %s is local", (specifier, version) => {
  expect(locked(specifier, version)).toEqual([
    dependency("a", specifier, null, true),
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

test("a folder of pnpm-lock.yaml gives its five sections, in order", () => {
  const section = (name: string) =>
    `{ ${name}: { specifier: 1.0.0, version: 1.0.0 } }`;
  expect(
    pnpm(
      importers(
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

  '@pnpm/exe.linux-x64@12.30.1':
    resolution: {integrity: sha512-example}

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
    importers(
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
  expect(pnpm(importers(text))).toEqual(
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
    pnpm(importers(`{ .: null, x: {}, y: { dependencies: ${list} } }`)),
  ).toEqual([dependency("a", "1.0.0", "1.0.0")]);
});

test("a merge key of pnpm-lock.yaml brings its dependencies", () => {
  const list = "{ a: { specifier: ^1.0.0, version: 1.2.0 } }";
  expect(pnpm(importers(`{ .: { <<: { dependencies: ${list} } } }`))).toEqual([
    dependency("a", "^1.0.0", "1.2.0"),
  ]);
});

test("a name of the prototype is one more name in pnpm-lock.yaml", () => {
  const list = "{ __proto__: { specifier: 1.0.0, version: 1.0.0 } }";
  expect(pnpm(importers(`{ __proto__: { dependencies: ${list} } }`))).toEqual([
    dependency("__proto__", "1.0.0", "1.0.0"),
  ]);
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
