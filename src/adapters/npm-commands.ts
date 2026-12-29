// Whether a change to a package.json changes what the commands of the
// repository do. The gate takes `npm run lint` from the base, and npm takes
// what that does from the files of the change: the script, its settings and
// the package that has the program.

import { isDeepStrictEqual } from "node:util";
import type { ReadFile } from "../core/extensions/index.js";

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
 * The fields of a whole file. One that is a text or a number throws: nobody
 * can tell what it does.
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
      // Nobody can tell what something that is not a text installs.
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
    if (path.slice(path.lastIndexOf("/") + 1) !== "package.json") return false;
    const now = after(path);
    return now === null || manifestChanged(before(path), now);
  } catch {
    return true;
  }
}
