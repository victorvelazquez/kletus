import { isValidPattern } from "../glob.js";

export const CONFIG_FILE = "kletus.json";

export type CommandName = "format" | "lint" | "typecheck" | "test" | "build";
export type PathGroup =
  | "tests"
  | "manifests"
  | "lockfiles"
  | "generated"
  | "tasks"
  | "docs"
  | "source"
  | "migrations"
  | "toolConfig";

export interface Config {
  branches: { production: string; staging: string | null };
  commands: Record<CommandName, string[] | null>;
  paths: Record<PathGroup, string[]>;
  limits: { changedLines: number };
  risk: { level2: string[]; level3: string[] };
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

const CHANGED_LINES: KeySpec = {
  required: false,
  fallback: () => 600,
  problems: (value) =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0
      ? []
      : ["must be an integer greater than zero"],
};

// The schema: sections, and the keys of each one. A new key is a new entry
// here and a new field in Config.
const SCHEMA: Record<string, Record<string, KeySpec>> = {
  branches: { production: branch(true), staging: branch(false) },
  commands: {
    format: COMMAND,
    lint: COMMAND,
    typecheck: COMMAND,
    test: COMMAND,
    build: COMMAND,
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
  },
  limits: { changedLines: CHANGED_LINES },
  risk: { level2: PATTERNS, level3: PATTERNS },
};

/** Every key of the schema, dotted. */
export const CONFIG_KEYS: readonly string[] = Object.entries(SCHEMA).flatMap(
  ([section, keys]) => Object.keys(keys).map((key) => `${section}.${key}`),
);

function failure(problems: ConfigProblem[]): ConfigResult {
  // Stable, and by UTF-16 code units, as Array.prototype.sort does by default.
  problems.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { ok: false, problems };
}

/**
 * Validates the text of a configuration file. Never throws: every problem
 * comes back in the list, with the key that causes it.
 */
export function parseConfig(text: string): ConfigResult {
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
    if (!Object.hasOwn(SCHEMA, key)) {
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
  // Every section was checked key by key against the schema above.
  return { ok: true, config: config as unknown as Config };
}
