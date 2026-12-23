// Reads which packages a repository that uses npm or pnpm asks for: the direct
// dependencies of a package.json, a package-lock.json and a pnpm-lock.yaml. The
// text comes from the change, so whoever is judged writes it: a file that should
// be readable and is broken throws, and never counts as one without dependencies.

import { parseAllDocuments } from "yaml";
import type { Dependency } from "../core/extensions/index.js";

type Fields = Record<string, unknown>;

/** A dependency as a section writes it: its name and what it asks for. */
type Wanted = readonly [name: string, spec: string];

/** peerDependencies is not here: it does not say what the repository installs. */
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

/** pnpm adds two: the packages that configure it, and pnpm itself. */
const PNPM_SECTIONS = [
  ...SECTIONS,
  "configDependencies",
  "packageManagerDependencies",
];

const LOCAL_PREFIXES = ["workspace:", "file:", "link:"];

/** How pnpm writes the version of a package that is a folder of the disk. */
const LINKED_VERSION = /^(?:link|file):/;

const EXACT_VERSION =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The documents of a file, one or more: each of them has to be an object. */
function parseObjects(
  path: string,
  format: "JSON" | "YAML",
  read: () => unknown[],
): Fields[] {
  let roots: unknown[];
  try {
    roots = read();
  } catch {
    throw new Error(`${path}: is not valid ${format}`);
  }
  if (roots.length === 0 || !roots.every(isObject)) {
    throw new Error(`${path}: is not an object`);
  }
  return roots;
}

function parseJson(path: string, text: string): Fields {
  const read = () => [JSON.parse(text) as unknown];
  return parseObjects(path, "JSON", read)[0] as Fields;
}

function parseYaml(path: string, text: string): Fields[] {
  // For pnpm a lone carriage return ends a line, also in a comment. For `yaml`
  // it does not, and what comes after it would be lost.
  const lines = text.replace(/\r\n?/g, "\n");
  return parseObjects(path, "YAML", () =>
    // pnpm obeys the merge key, `<<`: without the option, what it brings is lost.
    parseAllDocuments(lines, { merge: true })
      .map((document) => {
        // Unlike `parse`, this keeps the errors in the document.
        if (document.errors.length > 0) throw new Error("broken");
        return document.toJS() as unknown;
      })
      // `pnpm add --config` ends a new lockfile with an empty document.
      .filter((root) => root !== null),
  );
}

/**
 * What the sections of a manifest, or of a folder of a lockfile, hold.
 * `read` gives null for an entry that is broken.
 */
function entries<T>(
  path: string,
  manifest: Fields,
  sections: readonly string[],
  read: (name: string, entry: unknown) => T | null,
): T[] {
  return sections.flatMap((section) => {
    const list = Object.hasOwn(manifest, section) ? manifest[section] : {};
    const broken = `${path}: ${section} is not a list of dependencies`;
    if (!isObject(list)) {
      throw new Error(broken);
    }
    return Object.entries(list).map(([name, entry]) => {
      const result = read(name, entry);
      if (result === null) {
        throw new Error(broken);
      }
      return result;
    });
  });
}

function wanted(path: string, manifest: Fields): Wanted[] {
  return entries(path, manifest, SECTIONS, (name, spec) =>
    typeof spec === "string" ? [name, spec] : null,
  );
}

/** The dependency, with the version that some file gives for it, if any. */
function dependency(
  [name, spec]: Wanted,
  version: unknown,
  linked: boolean,
): Dependency {
  const local =
    linked || LOCAL_PREFIXES.some((prefix) => spec.startsWith(prefix));
  // An alias, an address of Git and a URL do not come from the registry by
  // name and version, even when the lockfile has a version for that name.
  const known =
    !local &&
    !/[:/]/.test(spec) &&
    typeof version === "string" &&
    EXACT_VERSION.test(version);
  return { name, spec, version: known ? version : null, local };
}

/** The entry of the package that a folder gets: the one of the nearest folder. */
function installed(packages: Fields, folder: string, name: string): Fields {
  const parts = folder === "" ? [] : folder.split("/");
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const key = [...parts.slice(0, depth), "node_modules", name].join("/");
    if (Object.hasOwn(packages, key)) {
      const entry = packages[key];
      return isObject(entry) ? entry : {};
    }
  }
  return {};
}

function readManifest(path: string, text: string): Dependency[] {
  return wanted(path, parseJson(path, text)).map((want) =>
    dependency(want, want[1], false),
  );
}

function readLockfile(path: string, text: string): Dependency[] {
  const { lockfileVersion, packages } = parseJson(path, text);
  if ((lockfileVersion !== 2 && lockfileVersion !== 3) || !isObject(packages)) {
    throw new Error(`${path}: only lockfile versions 2 and 3 are read`);
  }
  return Object.entries(packages).flatMap(([folder, content]) => {
    // The other keys are installed packages: what they ask for is transitive.
    if (folder.includes("node_modules/") || !isObject(content)) return [];
    return wanted(path, content).map((want) => {
      const entry = installed(packages, folder, want[0]);
      return dependency(want, entry.version, entry.link === true);
    });
  });
}

function pnpmDependency(name: string, entry: unknown): Dependency | null {
  if (!isObject(entry)) return null;
  const { specifier, version } = entry;
  if (typeof specifier !== "string" || typeof version !== "string") return null;
  // pnpm adds the peers it resolved, in parentheses: 10.0.1(eslint@10.10.0).
  const exact = version.split("(")[0];
  return dependency([name, specifier], exact, LINKED_VERSION.test(version));
}

/**
 * pnpm 11 and later can put two documents in the file: the first has pnpm itself
 * and the packages that configure it, and the second, what the repository
 * installs. All of them are read in the same way, so that nothing is in a place
 * where nobody looks.
 */
function readPnpmLockfile(path: string, text: string): Dependency[] {
  return parseYaml(path, text).flatMap(({ lockfileVersion, importers }) => {
    if (lockfileVersion !== "9.0") {
      throw new Error(`${path}: only lockfile version 9.0 is read`);
    }
    if (!isObject(importers)) {
      throw new Error(`${path}: importers is not an object`);
    }
    return Object.values(importers).flatMap((folder) => {
      if (folder === null) return [];
      if (!isObject(folder)) {
        throw new Error(`${path}: a folder of importers is not an object`);
      }
      return entries(path, folder, PNPM_SECTIONS, pnpmDependency);
    });
  });
}

/** The dependencies a file declares; null for a file of neither npm nor pnpm. */
export function declaredDependencies(
  path: string,
  text: string,
): Dependency[] | null {
  switch (path.slice(path.lastIndexOf("/") + 1)) {
    case "package.json":
      return readManifest(path, text);
    case "package-lock.json":
      return readLockfile(path, text);
    case "pnpm-lock.yaml":
      return readPnpmLockfile(path, text);
    default:
      return null;
  }
}
