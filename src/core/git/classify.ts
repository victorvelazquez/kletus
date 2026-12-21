// Which groups of paths a file belongs to. A group is a list of patterns that
// a repository declares, such as its tests or its lockfiles. touched classifies
// a file by its new path, never by the one it had before a rename; groupsOf
// classifies the path it receives.

import { matches } from "../glob.js";
import type { Change, FileChange } from "./diff.js";

function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matches(path, pattern));
}

/** The names of the groups with a pattern that matches the path, sorted. */
export function groupsOf(
  path: string,
  groups: Record<string, readonly string[]>,
): string[] {
  return Object.entries(groups)
    .filter(([, patterns]) => matchesAny(path, patterns))
    .map(([name]) => name)
    .sort();
}

/** The files of the change whose path matches one of the patterns. */
export function touched(
  change: Change,
  patterns: readonly string[],
): FileChange[] {
  return change.files.filter((file) => matchesAny(file.path, patterns));
}
