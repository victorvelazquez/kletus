// Whether a change to a file of npm or of pnpm changes what the commands of
// the repository do. The gate takes `npm run lint` from the base, and npm
// takes what that does from the files of the change: the script, its
// settings and the package that has the program.

import { isDeepStrictEqual } from "node:util";
import { parse } from "yaml";
import type { ReadFile } from "../core/extensions/index.js";
import { declaredDependencies } from "./npm-files.js";

/** The lists of dependencies of a package.json. */
const DEPENDENCIES = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/** What a package.json says and no command reads. */
const HARMLESS = [
  "author",
  "bugs",
  "contributors",
  "description",
  "funding",
  "homepage",
  "keywords",
  "license",
  "repository",
  "version",
];

/** The lockfiles of a folder. npm reads the first one before the second. */
const LOCKFILES = [
  "npm-shrinkwrap.json",
  "package-lock.json",
  "pnpm-lock.yaml",
];

/**
 * A version, a range or a tag of the registry, or a name of a catalog. npm
 * takes for a file what has a slash, starts with a dot or ends in ".tgz".
 */
const OF_REGISTRY =
  /^(?:npm:|catalog:|(?!\.|.*\.(?:tgz|tar|tar\.gz)$)[\w.*^~<>=|+ -]*$)/iu;

type Fields = Record<string, unknown>;

/** The value as an object; one that is not an object counts as empty. */
function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null ? (value as Fields) : {};
}

/**
 * The fields of a whole file. An empty one has none. One that is a text or a
 * number throws: nobody can tell what it does.
 */
function wholeFile(value: unknown): Fields {
  if (value !== null && typeof value !== "object") {
    throw new TypeError("not an object");
  }
  return fields(value);
}

/** The versions that those lists give to each package. */
function versionsOf(lists: readonly unknown[]): Map<string, unknown[]> {
  const versions = new Map<string, unknown[]>();
  for (const list of lists) {
    for (const [name, version] of Object.entries(fields(list))) {
      versions.set(name, [...(versions.get(name) ?? []), version]);
    }
  }
  return versions;
}

/** True when a package comes now from a place that is not the registry. */
function moved(before: readonly unknown[], after: readonly unknown[]): boolean {
  const old = versionsOf(before);
  return [...versionsOf(after)].some(([name, versions]) =>
    versions.some((version) => {
      const had = old.get(name);
      if (had?.some((other) => isDeepStrictEqual(other, version))) return false;
      // Such as the "<<" of YAML, which brings the packages of another list.
      if (typeof version !== "string") return true;
      if (OF_REGISTRY.test(version)) return false;
      // A new package of the same repository is a common change.
      return had !== undefined || !version.startsWith("workspace:");
    }),
  );
}

function without(from: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(
    Object.entries(from).filter(([name]) => !names.includes(name)),
  );
}

function manifestChanged(before: string | null, after: string): boolean {
  const now = wholeFile(JSON.parse(after));
  // A new package takes no script from the others, but it can take a name in
  // node_modules/.bin: with "bin", or with the "bin" of "directories".
  if (before === null) {
    return Object.hasOwn(now, "bin") || Object.hasOwn(now, "directories");
  }
  const old = wholeFile(JSON.parse(before));
  const ignored = [...DEPENDENCIES, ...HARMLESS];
  return (
    !isDeepStrictEqual(without(old, ignored), without(now, ignored)) ||
    moved(
      DEPENDENCIES.map((list) => old[list]),
      DEPENDENCIES.map((list) => now[list]),
    )
  );
}

function parseWorkspace(text: string): Fields {
  // For pnpm a lone carriage return ends a line, also in a comment. For `yaml`
  // it does not, and the setting that comes after it would not be seen.
  return wholeFile(parse(text.replace(/\r\n?/g, "\n")));
}

function workspaceChanged(before: string, after: string): boolean {
  const [old, now] = [parseWorkspace(before), parseWorkspace(after)];
  const ignored = ["catalog", "catalogs"];
  const lists = ({ catalog, catalogs }: Fields): unknown[] => [
    catalog,
    ...Object.values(fields(catalogs)),
  ];
  return (
    !isDeepStrictEqual(without(old, ignored), without(now, ignored)) ||
    moved(lists(old), lists(now))
  );
}

/** True when a package of the lockfile comes now from the repository. */
function lockfileChanged(
  path: string,
  before: ReadFile,
  after: ReadFile,
): boolean {
  const names = (from: string, read: ReadFile, local: boolean): string[] => {
    const text = read(from);
    const all = text === null ? [] : declaredDependencies(from, text, read);
    return (all ?? [])
      .filter((one) => one.local === local)
      .map(({ name }) => name);
  };
  // A new lockfile can take the place of another one of its folder.
  const folder = path.slice(0, path.lastIndexOf("/") + 1);
  const old =
    [path, ...LOCKFILES.map((name) => folder + name)].find(
      (one) => before(one) !== null,
    ) ?? path;
  const locals = new Set(names(old, before, true));
  const others = new Set(names(old, before, false));
  return names(path, after, true).some(
    (name) => others.has(name) && !locals.has(name),
  );
}

/**
 * True when the file does not run the same commands in one version of the
 * repository as in the other. A file that cannot be read is a change: nobody
 * can tell what it does.
 */
export function changesCommands(
  path: string,
  before: ReadFile,
  after: ReadFile,
): boolean {
  try {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (LOCKFILES.includes(name)) return lockfileChanged(path, before, after);
    if (name === "pnpm-workspace.yaml") {
      return workspaceChanged(before(path) ?? "", after(path) ?? "");
    }
    if (name !== "package.json") return false;
    const now = after(path);
    return now === null || manifestChanged(before(path), now);
  } catch {
    return true;
  }
}
