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

export interface Adapter {
  name: string;
  defaults(read: ReadFile): AdapterDefaults;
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
