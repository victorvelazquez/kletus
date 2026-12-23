// Reads which packages a repository that uses npm or pnpm asks for: the direct
// dependencies of a package.json, a package-lock.json and a pnpm-lock.yaml. The
// text comes from the change, so whoever is judged writes it: a file that should
// be readable and is broken throws, and never counts as one without dependencies.

import { hash } from "node:crypto";
import { posix } from "node:path";
import { isScalar, parseAllDocuments, visit } from "yaml";
import type { Dependency, ReadFile } from "../core/extensions/index.js";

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

/** How pnpm starts the version of a package of the disk with another name. */
const OWN_NAME = /^(?:@[^/@]+\/)?[^/@]+@(?=file:)/;

/** The only registry whose packages count as known by name and version. */
const REGISTRY = "https://registry.npmjs.org";

/**
 * A path that goes through what gets installed. npm takes "\" as "/". Some disks
 * ignore the case, and take the long s, U+017F, as the common one: `u` does too.
 */
const INSTALLED = /(?:^|[/\\:])node_modules(?:[/\\]|$)/iu;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** The name that pnpm gives to a folder; pnpm 9 leaves "#" as it is. */
function folderOf(key: string, special: RegExp): string {
  const name = key.replace(special, "+");
  return name.includes("(")
    ? name.replace(/\)$/, "").replace(/\)\(|[()]/g, "_")
    : name;
}

/**
 * What pnpm 10 and pnpm 9 put at the end of the name of a folder, after a "_",
 * when they shorten it.
 */
function hashesOf(key: string): string[] {
  const md5 = hash("md5", folderOf(key, /[\\/:*?"<>|]/g), "buffer");
  const bits = [...md5].map((byte) => byte.toString(2).padStart(8, "0"));
  const digits = bits.join("").match(/.{1,5}/g) ?? [];
  return [
    hash("sha256", folderOf(key, /[\\/:*?"<>|#]/g)).slice(0, 32),
    digits.map((five) => BASE32[parseInt(five.padEnd(5, "0"), 2)]).join(""),
  ];
}

/** A name that is one folder, or one inside a scope. */
const ONE_FOLDER = /^(?:@[^/\\]+\/)?[^./\\][^/\\]*$/;

/** Some disks take two texts that differ in case or in accents as one name. */
function onDisk(text: string): string {
  // Both: the capital of "\u00df" has two letters only from the small one.
  return text.normalize("NFC").toLowerCase().toUpperCase();
}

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
  // npm reads a file that starts with a byte order mark.
  const read = () => [JSON.parse(text.replace(/^\uFEFF/, "")) as unknown];
  return parseObjects(path, "JSON", read)[0] as Fields;
}

function parseYaml(path: string, text: string): Fields[] {
  // For pnpm a lone carriage return ends a line, also in a comment. For `yaml`
  // it does not, and what comes after it would be lost.
  const lines = text.replace(/\r\n?/g, "\n");
  return parseObjects(path, "YAML", () => {
    // When pnpm cannot read a file with the marks of a conflict of Git, it takes
    // lines out until it can: what it installs is not what is read here.
    if (lines.includes("<<<<<<<")) throw new Error("broken");
    return (
      // pnpm obeys the merge key, `<<`: without the option, what it brings is lost.
      parseAllDocuments(lines, { merge: true })
        .map((document) => {
          // Unlike `parse`, this keeps the errors in the document.
          if (document.errors.length > 0) throw new Error("broken");
          // The reader of pnpm gives another name to these keys, or merges what
          // `yaml` does not, and pnpm 10 writes on what an alias shares. pnpm
          // writes none of them.
          visit(document, {
            Alias() {
              throw new Error("broken");
            },
            Pair(_, { key }) {
              const isText =
                isScalar(key) &&
                key.tag === undefined &&
                (typeof key.value === "string" || key.source === "<<") &&
                key.value !== "__proto__";
              if (!isText) throw new Error("broken");
            },
          });
          return document.toJS() as unknown;
        })
        // `pnpm add --config` ends a new lockfile with an empty document.
        .filter((root) => root !== null)
    );
  });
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

/** What a file says of where a package comes from. */
type Origin = "disk" | "registry" | "elsewhere";

function asksForDisk(spec: string): boolean {
  return LOCAL_PREFIXES.some((prefix) => spec.startsWith(prefix));
}

/**
 * True for the address of that version in the registry, letter by letter, and
 * for none: whoever installs then asks the registry for the name and version.
 */
function isOfRegistry(address: unknown, name: string, version: unknown) {
  const file = `${name.slice(name.lastIndexOf("/") + 1)}-${String(version)}.tgz`;
  return address === undefined || address === `${REGISTRY}/${name}/-/${file}`;
}

/**
 * The dependency, with the version that some file gives for it, if any. `fixed`
 * is what a lockfile says of the package, to compare when there is no version.
 */
function dependency(
  [name, spec]: Wanted,
  version: unknown,
  origin: Origin,
  fixed: readonly unknown[] = [],
): Dependency {
  const local = origin === "disk";
  // An alias, an address of Git and a URL do not come from the registry by
  // name and version, even when the lockfile has a version for that name. What
  // a catalog of pnpm gives does, unless it is one of those.
  const known =
    origin === "registry" &&
    (spec.startsWith("catalog:") || !/[:/]/.test(spec)) &&
    typeof version === "string" &&
    EXACT_VERSION.test(version);
  const compared =
    !local && !known && fixed.some((value) => value !== undefined);
  return {
    name,
    spec,
    version: known ? version : null,
    locked: compared ? JSON.stringify(fixed) : null,
    local,
  };
}

/**
 * The entries of the package that a folder gets: the one of the nearest folder
 * and, when npm can leave that one out, the ones above. npm ignores an entry
 * inside a folder that the lockfile does not have.
 */
function installed(
  packages: Fields,
  folder: string,
  name: string,
  sections: ReadonlySet<string>,
): Fields[] {
  const parts = folder === "" ? [] : folder.split("/");
  const found: Fields[] = [];
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const above = parts.slice(0, depth);
    const key = [...above, "node_modules", name].join("/");
    const isThere = depth === 0 || Object.hasOwn(packages, above.join("/"));
    if (!isThere || !Object.hasOwn(packages, key)) continue;
    const entry = isObject(packages[key]) ? packages[key] : {};
    found.push(entry);
    const { optional, peer, dev, devOptional } = entry;
    // A mark of development that no list gives to it is not to be believed.
    const canGo =
      optional ||
      peer ||
      ((dev || devOptional) && sections.has("dependencies"));
    if (!canGo && !sections.has("optionalDependencies")) break;
  }
  return found.length === 0 ? [{}] : found;
}

function readManifest(path: string, text: string): Dependency[] {
  return wanted(path, parseJson(path, text)).map((want) =>
    dependency(want, want[1], asksForDisk(want[1]) ? "disk" : "registry"),
  );
}

/** The address of an entry: npm obeys `_resolved` when there is no other. */
function addressOf({ resolved, _resolved }: Fields): unknown {
  return resolved === undefined ? _resolved : resolved;
}

/** Where npm takes a package from: what it asks for is not enough to tell. */
function npmOrigin([name, spec]: Wanted, entry: Fields): Origin {
  const { link, name: real = name, version, resolved } = entry;
  const file = typeof resolved === "string" && resolved.startsWith("file:");
  if (link === true || (file && asksForDisk(spec))) return "disk";
  return link === undefined &&
    real === name &&
    isOfRegistry(addressOf(entry), name, version)
    ? "registry"
    : "elsewhere";
}

/**
 * npm takes a key of `packages` as a path, so two keys can be one folder, and the
 * last one wins. It writes each one in its shortest form, none that is out of the
 * repository and installed, and no link to what gets installed.
 */
function checkFolder(path: string, key: string, content: unknown): void {
  const parent = posix.dirname(path);
  const folder = posix.join(parent, key);
  const isOutside = folder.startsWith("../");
  const shortest = isOutside
    ? posix.normalize(key)
    : posix.relative(parent, folder);
  if (key !== shortest || (isOutside && INSTALLED.test(key))) {
    throw new Error(`${path}: a folder of packages is not as npm writes it`);
  }
  if (!isObject(content) || content.link === undefined) return;
  if (INSTALLED.test(String(content.resolved))) {
    throw new Error(`${path}: a link points to an installed package`);
  }
}

/**
 * What a folder asks for: the list of the lockfile, and what its package.json has
 * and that list does not. npm installs what the lockfile has for those too. Each
 * one has the sections where any of the two files writes its name.
 */
function wantedIn(
  path: string,
  folder: string,
  content: unknown,
  read: ReadFile,
): { want: Wanted; sections: Set<string> }[] {
  const wants = new Map<string, Wanted>();
  const sections = new Map<string, Set<string>>();
  const add = (from: string, list: Fields) => {
    for (const want of wanted(from, list))
      wants.set(JSON.stringify(want), want);
    for (const section of SECTIONS) {
      for (const name of Object.keys(list[section] ?? {})) {
        sections.set(name, (sections.get(name) ?? new Set()).add(section));
      }
    }
  };
  if (isObject(content)) add(path, content);
  const manifest = posix.join(posix.dirname(path), folder, "package.json");
  const text = manifest.startsWith("../") ? null : read(manifest);
  if (text !== null) add(manifest, parseJson(manifest, text));
  return [...wants.values()].map((want) => ({
    want,
    sections: sections.get(want[0]) ?? new Set(),
  }));
}

function readLockfile(
  path: string,
  text: string,
  read: ReadFile,
): Dependency[] {
  const { lockfileVersion, packages } = parseJson(path, text);
  if ((lockfileVersion !== 2 && lockfileVersion !== 3) || !isObject(packages)) {
    throw new Error(`${path}: only lockfile versions 2 and 3 are read`);
  }
  for (const [key, content] of Object.entries(packages)) {
    checkFolder(path, key, content);
  }
  // The root goes in even when the lockfile does not have it.
  const folders = Object.entries({ "": {}, ...packages });
  return folders.flatMap(([folder, content]) => {
    // The other keys are installed packages: what they ask for is transitive.
    if (/(?:^|\/)node_modules\//.test(folder)) return [];
    return wantedIn(path, folder, content, read).flatMap(({ want, sections }) =>
      installed(packages, folder, want[0], sections).map((entry) => {
        const { name, version, integrity } = entry;
        // Not the whole entry: the rest can change while the package does not.
        const fixed = [name, version, addressOf(entry), integrity];
        return dependency(want, version, npmOrigin(want, entry), fixed);
      }),
    );
  });
}

/**
 * The version without the peers that pnpm adds in parentheses at the end:
 * 10.0.1(eslint@10.10.0(jiti@1.21.7)). They are taken from the end because a URL
 * can have parentheses of its own.
 */
function withoutPeers(version: string): string {
  let end = version.length;
  let depth = 0;
  for (let index = end - 1; index >= 0; index -= 1) {
    if (version[index] === ")") {
      depth += 1;
    } else if (depth === 0) {
      break;
    } else if (version[index] === "(") {
      depth -= 1;
      if (depth === 0) end = index;
    }
  }
  return version.slice(0, end);
}

/** What `packages` or `snapshots` has for a key; empty if it has nothing. */
function entryOf(list: unknown, key: string): Fields {
  const entry = isObject(list) ? list[key] : null;
  return isObject(entry) ? entry : {};
}

/** Where `packages` says that a package comes from; null if not told. */
function resolutionOf(packages: unknown, key: string): Fields | null {
  const { resolution } = entryOf(packages, key);
  return isObject(resolution) ? resolution : null;
}

/** A resolution as a list in a fixed order, to compare it. */
function listed(resolution: Fields | null): unknown {
  if (resolution === null) return null;
  return (
    Object.entries(resolution)
      // Some versions of pnpm write it and others do not, for the same package.
      .filter(([field]) => field !== "gitHosted")
      .sort(([a], [b]) => (a < b ? -1 : 1))
  );
}

/**
 * Where pnpm takes a package from. Without a resolution in `packages` it is not
 * told: pnpm always writes it there, and some versions obey one that is only in
 * `snapshots`. The entries of the package in both lists can also change what it
 * is: pnpm obeys an `id`, a `name` or a `version` before their key.
 */
function pnpmOrigin(
  name: string,
  version: string,
  resolution: Fields | null,
  entries: readonly Fields[],
): Origin {
  const says = (field: string) =>
    entries.some((entry) => entry[field] !== undefined);
  if (version.startsWith("link:")) return "disk";
  if (resolution === null || says("id")) return "elsewhere";
  const { type, tarball, directory } = resolution;
  if (version.startsWith("file:")) {
    return (type === "directory" && `file:${String(directory)}` === version) ||
      (type === undefined && tarball === version)
      ? "disk"
      : "elsewhere";
  }
  const plain = Object.keys(resolution).every(
    (field) => field === "integrity" || field === "tarball",
  );
  return plain &&
    !says("name") &&
    !says("version") &&
    isOfRegistry(tarball, name, version)
    ? "registry"
    : "elsewhere";
}

function pnpmDependency(
  { packages, snapshots }: Fields,
  name: string,
  entry: unknown,
): Dependency | null {
  if (!isObject(entry)) return null;
  const { specifier, version } = entry;
  if (typeof specifier !== "string" || typeof version !== "string") return null;
  const exact = withoutPeers(version);
  const byName = resolutionOf(packages, `${name}@${exact}`);
  const byVersion = resolutionOf(packages, exact);
  // A package of the disk with a name of its own: its version is its key.
  const [own = ""] = OWN_NAME.exec(exact) ?? [];
  const start = own === "" ? `${name}@` : "";
  const origin = pnpmOrigin(
    name,
    exact.slice(own.length),
    own === "" ? byName : byVersion,
    // The keys of `snapshots` have the peers.
    [entryOf(packages, start + exact), entryOf(snapshots, start + version)],
  );
  return dependency([name, specifier], exact, origin, [
    exact,
    // The key of an alias is its version. Both go in: with only one of them, an
    // entry that pnpm does not use could hide a change in the other.
    listed(byName),
    listed(byVersion),
  ]);
}

/**
 * What a package asks for is in `snapshots`. pnpm obeys it in `packages` too, and
 * without `snapshots` pnpm 9 reads the keys of `packages` in another way.
 */
function checkPackages(path: string, { packages, snapshots }: Fields): void {
  if (!isObject(packages)) return;
  const asks = Object.keys(packages).some((key) => {
    const entry = entryOf(packages, key);
    return "dependencies" in entry || "optionalDependencies" in entry;
  });
  if (asks || !isObject(snapshots)) {
    throw new Error(
      `${path}: packages and snapshots are not as pnpm writes them`,
    );
  }
}

/**
 * pnpm gives each key of `snapshots` a folder, and two keys can have the same one:
 * the last wins. It changes some characters of the key, and shortens a long one
 * with a hash. What a package asks for goes next to it, by its name.
 */
function checkSnapshots(path: string, snapshots: unknown): void {
  const seen = new Set<string>();
  const keys = Object.keys(isObject(snapshots) ? snapshots : {});
  const hashes = new Set(keys.flatMap(hashesOf));
  for (const key of keys) {
    const plain = folderOf(key, /[\\/:*?"<>|#]/g);
    // pnpm adds a hash to a name with capitals: only the same one is the same.
    const folder = plain === plain.toLowerCase() ? onDisk(plain) : plain;
    const end = folder.slice(folder.lastIndexOf("_") + 1);
    if (seen.has(folder) || hashes.has(end.toLowerCase())) {
      throw new Error(`${path}: two packages can have the same folder`);
    }
    seen.add(folder);
    // What a package asks for goes next to it: it cannot take its place.
    const name = key.slice(0, key.indexOf("@", 1));
    const { dependencies, optionalDependencies } = entryOf(snapshots, key);
    const asked = [dependencies, optionalDependencies].flatMap((list) =>
      isObject(list) ? Object.keys(list) : [],
    );
    if (
      !ONE_FOLDER.test(name) ||
      asked.some(
        (other) =>
          !ONE_FOLDER.test(other) ||
          (other !== name && onDisk(other) === onDisk(name)),
      )
    ) {
      throw new Error(`${path}: two packages can have the same folder`);
    }
  }
}

/**
 * pnpm 11 and later can put two documents in the file: the first has pnpm itself
 * and the packages that configure it, and the second, what the repository
 * installs. All of them are read in the same way, so that nothing is in a place
 * where nobody looks.
 */
function readPnpmLockfile(path: string, text: string): Dependency[] {
  return parseYaml(path, text).flatMap((document) => {
    const { lockfileVersion, importers } = document;
    if (lockfileVersion !== "9.0") {
      throw new Error(`${path}: only lockfile version 9.0 is read`);
    }
    if (!isObject(importers)) {
      throw new Error(`${path}: importers is not an object`);
    }
    checkPackages(path, document);
    checkSnapshots(path, document.snapshots);
    return Object.values(importers).flatMap((folder) => {
      if (folder === null) return [];
      if (!isObject(folder)) {
        throw new Error(`${path}: a folder of importers is not an object`);
      }
      return entries(path, folder, PNPM_SECTIONS, (name, entry) => {
        const result = pnpmDependency(document, name, entry);
        if (
          result?.local &&
          INSTALLED.test(String((entry as Fields).version))
        ) {
          throw new Error(`${path}: a link points to an installed package`);
        }
        return result;
      });
    });
  });
}

/** The dependencies a file declares; null for a file of neither npm nor pnpm. */
export function declaredDependencies(
  path: string,
  text: string,
  read: ReadFile,
): Dependency[] | null {
  switch (path.slice(path.lastIndexOf("/") + 1)) {
    case "package.json":
      return readManifest(path, text);
    case "npm-shrinkwrap.json":
    case "package-lock.json":
      return readLockfile(path, text, read);
    case "pnpm-lock.yaml":
      return readPnpmLockfile(path, text);
    default:
      return null;
  }
}
