// Asks the registry of npm whether a package and a version exist, and since
// when. Only the name goes out. Whatever is not a clear answer throws: a
// failure to ask never counts as a package that does not exist.

import type {
  Dependency,
  DependencyFacts,
  DependencySource,
} from "../core/extensions/index.js";

type Fields = Record<string, unknown>;

/** What the registry has for a package: its versions and their dates. */
interface Package {
  versions: Fields;
  time: unknown;
}

const MAX_NAME_LENGTH = 214;

/** Old packages have capitals. The name goes in a URL: nothing else fits. */
const NAME =
  /^(?:@[A-Za-z0-9~-][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*$/;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && NAME.test(name);
}

function badAnswer(name: string): Error {
  return new Error(`the registry sent an answer it should not for ${name}`);
}

/** The status and the whole body: a body that is cut is no answer. */
async function get(
  registry: string,
  name: string,
  signal: AbortSignal,
): Promise<{ status: number; body: string }> {
  try {
    const response = await fetch(`${registry}/${encodeURIComponent(name)}`, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal,
    });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    // Whoever aborts chooses the error, so its name does not tell.
    if (signal.aborted) throw error;
    const { origin } = new URL(registry);
    throw new Error(`could not reach the registry at ${origin}`, {
      cause: error,
    });
  }
}

/** The package; null when the registry does not have it. */
async function findPackage(
  registry: string,
  name: string,
  signal: AbortSignal,
): Promise<Package | null> {
  const { status, body } = await get(registry, name, signal);
  if (status === 404) return null;
  if (status !== 200) {
    throw new Error(`the registry answered ${String(status)} for ${name}`);
  }
  let root: unknown;
  try {
    root = JSON.parse(body);
  } catch {
    throw badAnswer(name);
  }
  if (!isObject(root) || !isObject(root.versions)) throw badAnswer(name);
  return { versions: root.versions, time: root.time };
}

function factsOf(
  { name, version }: Dependency,
  found: Package | null,
): DependencyFacts {
  // `time` has keys that are not versions, such as `created`: only `versions`
  // tells whether one exists.
  if (
    found === null ||
    (version !== null && !Object.hasOwn(found.versions, version))
  ) {
    return { found: false, published: null, vulnerabilities: [] };
  }
  if (version === null) {
    return { found: true, published: null, vulnerabilities: [] };
  }
  const published = isObject(found.time) ? found.time[version] : undefined;
  if (typeof published !== "string") throw badAnswer(name);
  return { found: true, published, vulnerabilities: [] };
}

/** `registry` is an address without a slash at the end. */
export function createNpmLookup(registry: string): DependencySource["lookup"] {
  return async (dependencies, signal) => {
    if (dependencies.some(({ local }) => local)) {
      throw new Error("a local dependency is never looked up");
    }
    const packages = new Map<string, Package | null>();
    const facts: DependencyFacts[] = [];
    for (const dependency of dependencies) {
      const { name } = dependency;
      let found = packages.get(name);
      if (found === undefined) {
        found = isValidName(name)
          ? await findPackage(registry, name, signal)
          : null;
        packages.set(name, found);
      }
      facts.push(factsOf(dependency, found));
    }
    return facts;
  };
}
