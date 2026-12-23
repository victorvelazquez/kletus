// Asks the registry of npm whether a package and a version exist, since when,
// and which known vulnerabilities the version has. Only the name and the
// version go out. Whatever is not a clear answer throws: a failure to ask
// never counts as a package that does not exist, nor as one without
// vulnerabilities.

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

const ADVISORIES = "/-/npm/v1/security/advisories/bulk";

/** The only address of an advisory that is copied: it ends in a message. */
const ADVISORY_URL =
  /^https:\/\/github\.com\/advisories\/GHSA(?:-[0-9a-z]{4}){3}$/;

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

function badStatus(status: number, subject: string): Error {
  return new Error(`the registry answered ${String(status)} for ${subject}`);
}

function badAnswer(subject: string): Error {
  return new Error(`the registry sent an answer it should not for ${subject}`);
}

/** The body as an object; what is not one is no answer. */
function parseObject(body: string, subject: string): Fields {
  let root: unknown;
  try {
    root = JSON.parse(body);
  } catch {
    throw badAnswer(subject);
  }
  if (!isObject(root)) throw badAnswer(subject);
  return root;
}

/** The status and the whole body: a body that is cut is no answer. */
async function ask(
  registry: string,
  path: string,
  request: RequestInit,
  signal: AbortSignal,
): Promise<{ status: number; body: string }> {
  try {
    const response = await fetch(`${registry}${path}`, {
      ...request,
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
  const { status, body } = await ask(
    registry,
    `/${encodeURIComponent(name)}`,
    { headers: { accept: "application/json" } },
    signal,
  );
  if (status === 404) return null;
  if (status !== 200) throw badStatus(status, name);
  const { versions, time } = parseObject(body, name);
  if (!isObject(versions)) throw badAnswer(name);
  return { versions, time };
}

/** What an advisory says in a message: never a text the registry chooses. */
function advisoryText(advisory: unknown): string {
  if (isObject(advisory)) {
    const { id, url } = advisory;
    if (typeof url === "string" && ADVISORY_URL.test(url)) return url;
    if (Number.isSafeInteger(id)) return `advisory ${String(id)}`;
  }
  return "an advisory";
}

/** The known vulnerabilities of a version that exists. */
async function findVulnerabilities(
  registry: string,
  name: string,
  version: string,
  signal: AbortSignal,
): Promise<string[]> {
  const subject = `the advisories of ${name}`;
  const { status, body } = await ask(
    registry,
    ADVISORIES,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ [name]: [version] }),
    },
    signal,
  );
  // A 404 here is not a package without advisories: that one gives 200.
  if (status !== 200) throw badStatus(status, subject);
  const root = parseObject(body, subject);
  // A package may have the name of a key every object inherits.
  if (!Object.hasOwn(root, name)) return [];
  const advisories = root[name];
  if (!Array.isArray(advisories)) throw badAnswer(subject);
  return advisories.map(advisoryText);
}

/** What the package tells, still without the vulnerabilities. */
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
      const fact = factsOf(dependency, found);
      if (fact.found && dependency.version !== null) {
        fact.vulnerabilities = await findVulnerabilities(
          registry,
          name,
          dependency.version,
          signal,
        );
      }
      facts.push(fact);
    }
    return facts;
  };
}
