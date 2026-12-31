import { isValidPattern } from "../glob.js";

export const CONFIG_FILE = "kletus.json";

/** The adapter that adds nothing. It always exists. */
export const GENERIC_ADAPTER = "generic";

export type CommandName =
  | "format"
  | "lint"
  | "typecheck"
  | "test"
  | "build"
  | "testRelated"
  | "integration"
  | "databaseReady";
export type PathGroup =
  | "tests"
  | "manifests"
  | "lockfiles"
  | "generated"
  | "tasks"
  | "docs"
  | "source"
  | "migrations"
  | "toolConfig"
  | "snapshots";
/** What a marker tells a check that it found in a line. */
export type MarkerKind =
  "testCase" | "testSkip" | "assertion" | "suppression" | "typeCast";

export interface Config {
  branches: {
    production: string;
    staging: string | null;
    /** The patterns of the branches whose name C27 does not look at. */
    exempt: string[];
  };
  commands: Record<CommandName, string[] | null>;
  paths: Record<PathGroup, string[]>;
  limits: { changedLines: number; dependencyAge: number };
  risk: { level2: string[]; level3: string[] };
  /** The identifiers of the checks that do not apply to the repository. */
  checks: { notApplicable: string[] };
  markers: Record<MarkerKind, string[]>;
  adapter: string;
  /** Folder of the repository to the names of its profiles. */
  profiles: Record<string, string[]>;
}

/** The adapters and the profiles that exist, by name. */
export interface KnownNames {
  adapters: readonly string[];
  profiles: readonly string[];
}

export interface ConfigProblem {
  /** Dotted key, such as "limits.changedLines". Empty for the whole file. */
  key: string;
  message: string;
}

export type ConfigResult =
  { ok: true; config: Config } | { ok: false; problems: ConfigProblem[] };

interface KeySpec {
  required: boolean;
  /** The value of a key the file does not declare. */
  fallback: () => unknown;
  /** What is wrong with a declared value; empty when it is valid. */
  problems: (value: unknown) => string[];
}

// A branch name must not be a Git expression that points somewhere else,
// such as "main~1". Whether the branch exists is for Git to say.
const BRANCH_FORBIDDEN = /[\s\p{Cc}~^:?*[\\]/u;

function isBranchName(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value !== "" &&
    !value.startsWith("-") &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !BRANCH_FORBIDDEN.test(value)
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asList(value: unknown): unknown[] | null {
  return Array.isArray(value) ? (value as unknown[]) : null;
}

function branch(required: boolean): KeySpec {
  return {
    required,
    fallback: () => null,
    problems: (value) =>
      isBranchName(value) ? [] : ["must be a valid branch name"],
  };
}

const COMMAND: KeySpec = {
  required: false,
  fallback: () => null,
  problems: (value) => {
    const items = asList(value);
    if (items === null || items.length === 0) {
      return ["must be a list of strings with at least one item"];
    }
    return items
      .filter((item) => typeof item !== "string" || item === "")
      .map(() => "must be a list of non-empty strings");
  },
};

// The item of the related tests command that stands for the files of a change.
const FILES = "{files}";

const RELATED_COMMAND: KeySpec = {
  ...COMMAND,
  problems: (value) => {
    const problems = COMMAND.problems(value);
    const places = (asList(value) ?? []).filter((item) => item === FILES);
    return places.length > 1
      ? [...problems, `must have at most one "${FILES}" item`]
      : problems;
  },
};

const PATTERNS: KeySpec = {
  required: false,
  fallback: () => [],
  problems: (value) => {
    const items = asList(value);
    if (items === null) {
      return ["must be a list of patterns"];
    }
    return items.flatMap((item) => {
      if (typeof item !== "string") {
        return ["must be a list of patterns"];
      }
      return isValidPattern(item) ? [] : [`has an invalid pattern: ${item}`];
    });
  },
};

function limit(fallback: number): KeySpec {
  return {
    required: false,
    fallback: () => fallback,
    problems: (value) =>
      typeof value === "number" && Number.isSafeInteger(value) && value > 0
        ? []
        : ["must be an integer greater than zero"],
  };
}

// Whether a check with that identifier exists is not looked at: a
// configuration written for a version with more checks is still valid.
const CHECK_ID = /^C\d{2}$/;

const CHECK_IDS: KeySpec = {
  required: false,
  fallback: () => [],
  problems: (value) => {
    const message = 'must be a list of check identifiers, such as "C05"';
    const items = asList(value);
    if (items === null) {
      return [message];
    }
    return items
      .filter((item) => typeof item !== "string" || !CHECK_ID.test(item))
      .map(() => message);
  },
};

/** A marker is one line of text, compared as it is written. */
function isMarker(value: string): boolean {
  return value !== "" && !/[\n\r]/.test(value) && value === value.trim();
}

const MARKERS: KeySpec = {
  required: false,
  fallback: () => [],
  problems: (value) => {
    const items = asList(value);
    if (items === null) {
      return ["must be a list of markers"];
    }
    return items.flatMap((item) => {
      if (typeof item !== "string") {
        return ["must be a list of markers"];
      }
      return isMarker(item)
        ? []
        : [`has an invalid marker: ${JSON.stringify(item)}`];
    });
  },
};

// The schema: sections, and the keys of each one. A new key is a new entry
// here and a new field in Config.
const SCHEMA: Record<string, Record<string, KeySpec>> = {
  branches: {
    production: branch(true),
    staging: branch(false),
    exempt: PATTERNS,
  },
  commands: {
    format: COMMAND,
    lint: COMMAND,
    typecheck: COMMAND,
    test: COMMAND,
    build: COMMAND,
    testRelated: RELATED_COMMAND,
    integration: COMMAND,
    databaseReady: COMMAND,
  },
  paths: {
    tests: PATTERNS,
    manifests: PATTERNS,
    lockfiles: PATTERNS,
    generated: PATTERNS,
    tasks: PATTERNS,
    docs: PATTERNS,
    source: PATTERNS,
    migrations: PATTERNS,
    toolConfig: PATTERNS,
    snapshots: PATTERNS,
  },
  limits: { changedLines: limit(600), dependencyAge: limit(7) },
  risk: { level2: PATTERNS, level3: PATTERNS },
  checks: { notApplicable: CHECK_IDS },
  markers: {
    testCase: MARKERS,
    testSkip: MARKERS,
    assertion: MARKERS,
    suppression: MARKERS,
    typeCast: MARKERS,
  },
};

/** A folder is "." for the root, or a path without symbols. */
function isFolder(value: string): boolean {
  return value === "." || (isValidPattern(value) && !/[*?]/.test(value));
}

function adapterProblems(value: unknown, known?: KnownNames): string[] {
  if (typeof value !== "string" || value === "") {
    return ["must be a non-empty string"];
  }
  return known === undefined ||
    value === GENERIC_ADAPTER ||
    known.adapters.includes(value)
    ? []
    : [`is not a known adapter: ${value}`];
}

function profilesProblems(value: unknown, known?: KnownNames): string[] {
  if (!isObject(value)) {
    return ["must be an object"];
  }
  const shape = "must map each folder to a list of profile names";
  // Object.keys, so that "__proto__" is one more folder.
  return Object.keys(value).flatMap((folder) => {
    if (!isFolder(folder)) {
      return [`has an invalid folder: ${folder}`];
    }
    const names = asList(value[folder]);
    if (names === null) {
      return [shape];
    }
    return names.flatMap((name) => {
      if (typeof name !== "string" || name === "") {
        return [shape];
      }
      return known === undefined || known.profiles.includes(name)
        ? []
        : [`has an unknown profile: ${name}`];
    });
  });
}

interface RootKeySpec {
  fallback: () => unknown;
  problems: (value: unknown, known?: KnownNames) => string[];
}

// The keys of the root that are not a section.
const ROOT_KEYS: Record<string, RootKeySpec> = {
  adapter: { fallback: () => GENERIC_ADAPTER, problems: adapterProblems },
  profiles: { fallback: () => ({}), problems: profilesProblems },
};

/** Every key of the schema, dotted, and then the keys of the root. */
export const CONFIG_KEYS: readonly string[] = [
  ...Object.entries(SCHEMA).flatMap(([section, keys]) =>
    Object.keys(keys).map((key) => `${section}.${key}`),
  ),
  ...Object.keys(ROOT_KEYS),
];

function failure(problems: ConfigProblem[]): ConfigResult {
  // Stable, and by UTF-16 code units, as Array.prototype.sort does by default.
  problems.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { ok: false, problems };
}

/**
 * Validates the text of a configuration file. Never throws: every problem
 * comes back in the list, with the key that causes it. With `known`, the
 * name of an adapter or of a profile that does not exist is a problem.
 */
export function parseConfig(text: string, known?: KnownNames): ConfigResult {
  let root: unknown;
  try {
    root = JSON.parse(text.startsWith("\uFEFF") ? text.slice(1) : text);
  } catch {
    return failure([{ key: "", message: "is not valid JSON" }]);
  }
  if (!isObject(root)) {
    return failure([{ key: "", message: "must be a JSON object" }]);
  }

  const problems: ConfigProblem[] = [];
  const config: Record<string, Record<string, unknown>> = {};

  // Object.keys, so that "__proto__" in the file is one more unknown key.
  for (const key of Object.keys(root)) {
    if (!Object.hasOwn(SCHEMA, key) && !Object.hasOwn(ROOT_KEYS, key)) {
      problems.push({ key, message: "unknown key" });
    }
  }

  for (const [name, keys] of Object.entries(SCHEMA)) {
    const declared = Object.hasOwn(root, name);
    if (!declared && Object.values(keys).some((spec) => spec.required)) {
      problems.push({ key: name, message: "missing key" });
      continue;
    }
    const section = declared ? root[name] : {};
    if (!isObject(section)) {
      problems.push({ key: name, message: "must be an object" });
      continue;
    }
    for (const key of Object.keys(section)) {
      if (!Object.hasOwn(keys, key)) {
        problems.push({ key: `${name}.${key}`, message: "unknown key" });
      }
    }
    const values: Record<string, unknown> = {};
    for (const [key, spec] of Object.entries(keys)) {
      const dotted = `${name}.${key}`;
      if (!Object.hasOwn(section, key)) {
        if (spec.required) {
          problems.push({ key: dotted, message: "missing key" });
        }
        values[key] = spec.fallback();
        continue;
      }
      for (const message of spec.problems(section[key])) {
        problems.push({ key: dotted, message });
      }
      values[key] = section[key];
    }
    config[name] = values;
  }

  const rootValues: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(ROOT_KEYS)) {
    if (!Object.hasOwn(root, key)) {
      rootValues[key] = spec.fallback();
      continue;
    }
    for (const message of spec.problems(root[key], known)) {
      problems.push({ key, message });
    }
    rootValues[key] = root[key];
  }

  const branches = config.branches;
  if (
    branches !== undefined &&
    branches.staging !== null &&
    branches.staging === branches.production &&
    !problems.some((problem) => problem.key.startsWith("branches"))
  ) {
    problems.push({
      key: "branches.staging",
      message: "must be different from branches.production",
    });
  }

  if (problems.length > 0) {
    return failure(problems);
  }
  // Every key was checked against the schema and the root keys above.
  return {
    ok: true,
    config: { ...config, ...rootValues } as unknown as Config,
  };
}
