// What a language or a framework brings to the core. An adapter and a profile
// only complete the configuration of a repository: neither judges a change.

import type { CommandName, MarkerKind, PathGroup } from "../config/index.js";

/** The text of a file of the repository, or null when it does not exist. */
export type ReadFile = (path: string) => string | null;

export interface AdapterDefaults {
  commands: Partial<Record<CommandName, string[]>>;
  paths: Partial<Record<PathGroup, string[]>>;
  /** The texts the checks look for in a line; a profile gives none. */
  markers?: Partial<Record<MarkerKind, string[]>>;
}

/** A package that a manifest or a lockfile asks for. */
export interface Dependency {
  name: string;
  /** What the file writes for it: a version, a range or anything else. */
  spec: string;
  /** The exact version that installs; null when the file does not tell. */
  version: string | null;
  /**
   * What a lockfile fixes for it when that is not a version of the registry, such
   * as a commit; null otherwise. It is only compared, never shown or sent.
   */
  locked: string | null;
  /** True for code of the repository or of the disk: it is never looked up. */
  local: boolean;
}

/** What the registry says about a dependency. */
export interface DependencyFacts {
  /** False when the registry has no such package, or no such version. */
  found: boolean;
  /** When that version was published, in ISO 8601; null without a version. */
  published: string | null;
  /** One short text for each known vulnerability of that version. */
  vulnerabilities: string[];
}

export interface DependencySource {
  /**
   * The dependencies a file declares; null when the adapter does not read it.
   * `read` gives the other files of the repository, as they were with that text.
   */
  declared(path: string, text: string, read: ReadFile): Dependency[] | null;
  /** One answer for each dependency, in the same order. */
  lookup(
    dependencies: readonly Dependency[],
    signal: AbortSignal,
  ): Promise<DependencyFacts[]>;
}

export interface CommandSource {
  /** The files that say what a command does, such as its scripts. */
  files: readonly string[];
  /**
   * True when the commands do not do the same with the file of one version of
   * the repository as with the one of the other.
   */
  changed(path: string, before: ReadFile, after: ReadFile): boolean;
}

export interface Adapter {
  name: string;
  defaults(read: ReadFile): AdapterDefaults;
  /** How to read the dependencies of a file and ask a registry about them. */
  dependencies?: DependencySource;
  /** What tells that a change alters what the declared commands do. */
  commands?: CommandSource;
}

export interface Profile {
  name: string;
  /** Patterns relative to the folder the repository assigns the profile to. */
  paths: Partial<Record<PathGroup, string[]>>;
  risk: { level2: string[]; level3: string[] };
}

export interface Extensions {
  adapters: readonly Adapter[];
  profiles: readonly Profile[];
}

/** No adapter but the generic one, and no profile. */
export const NO_EXTENSIONS: Extensions = { adapters: [], profiles: [] };
