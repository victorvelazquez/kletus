// Reads which packages a repository that uses npm asks for: the direct
// dependencies of a package.json and of a package-lock.json. The text comes
// from the change, so whoever is judged writes it: a file that should be
// readable and is broken throws, and never counts as one without dependencies.

import type { Dependency } from "../core/extensions/index.js";

type Fields = Record<string, unknown>;

/** A dependency as a section writes it: its name and what it asks for. */
type Wanted = readonly [name: string, spec: string];

/** peerDependencies is not here: it does not say what the repository installs. */
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

const LOCAL_PREFIXES = ["workspace:", "file:", "link:"];

const EXACT_VERSION =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(path: string, text: string): Fields {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new Error(`${path}: is not valid JSON`);
  }
  if (!isObject(root)) {
    throw new Error(`${path}: is not an object`);
  }
  return root;
}

/** What the three sections of a manifest, or of a folder of a lockfile, ask. */
function wanted(path: string, manifest: Fields): Wanted[] {
  return SECTIONS.flatMap((section) => {
    const list = Object.hasOwn(manifest, section) ? manifest[section] : {};
    const broken = `${path}: ${section} is not a list of dependencies`;
    if (!isObject(list)) {
      throw new Error(broken);
    }
    return Object.entries(list).map(([name, spec]): Wanted => {
      if (typeof spec !== "string") {
        throw new Error(broken);
      }
      return [name, spec];
    });
  });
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
  return wanted(path, parseObject(path, text)).map((want) =>
    dependency(want, want[1], false),
  );
}

function readLockfile(path: string, text: string): Dependency[] {
  const { lockfileVersion, packages } = parseObject(path, text);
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

/** The dependencies a file declares; null when it is not a file of npm. */
export function declaredDependencies(
  path: string,
  text: string,
): Dependency[] | null {
  switch (path.slice(path.lastIndexOf("/") + 1)) {
    case "package.json":
      return readManifest(path, text);
    case "package-lock.json":
      return readLockfile(path, text);
    default:
      return null;
  }
}
