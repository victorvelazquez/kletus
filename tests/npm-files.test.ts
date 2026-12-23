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
  return { name, spec, version, local };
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
  "catalog:",
];

test.each(ELSEWHERE)("%s has no version in a package.json", (spec) => {
  expect(one(spec)).toEqual([dependency("a", spec, null)]);
});

test.each(ELSEWHERE)("%s has no version in a lockfile", (spec) => {
  expect(
    lockfile({
      "": { dependencies: { a: spec } },
      "node_modules/a": { version: "1.2.3" },
    }),
  ).toEqual([dependency("a", spec, null)]);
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
  "pnpm-lock.yaml",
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
    dependency("isarray", "npm:isarray@^2.0.0", null),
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
  ["a version that is not a text", { "node_modules/y": { version: 1 } }],
  ["a version in a list", { "node_modules/y": { version: ["1.0.0"] } }],
  ["a version that is not exact", { "node_modules/y": { version: "^1.0.0" } }],
])("a dependency with %s has no version", (_name, entries) => {
  expect(
    lockfile({ "": { dependencies: { y: "1.0.0" } }, ...entries }),
  ).toEqual([dependency("y", "1.0.0", null)]);
});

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
