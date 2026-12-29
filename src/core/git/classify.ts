// Which groups of paths a file belongs to. A group is a list of patterns that
// a repository declares, such as its tests or its lockfiles. touched classifies
// a file by its new path, never by the one it had before a rename; groupsOf
// classifies the path it receives, and so do isDocumentation and isTest.

import type { Config, PathGroup } from "../config/index.js";
import { matches } from "../glob.js";
import type { Change, FileChange } from "./diff.js";

/** Documentation in every repository. */
const MARKDOWN = "**/*.md";

/** Images, fonts, sound, video, office documents and archives. */
const MEDIA =
  /\.(?:avif|bmp|docx|eot|gif|gz|ico|jpe?g|mov|mp[34]|og[gv]|otf|pdf|png|pptx|tgz|tiff?|ttf|wav|webm|webp|woff2?|xlsx|zip)$/iu;

/** The groups of files that nobody reads line by line. */
const NOT_READ: readonly PathGroup[] = ["generated", "lockfiles", "snapshots"];

function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matches(path, pattern));
}

/** True when the path is a Markdown file or matches a pattern of paths.docs. */
export function isDocumentation(
  path: string,
  paths: { readonly docs: readonly string[] },
): boolean {
  return matches(path, MARKDOWN) || matchesAny(path, paths.docs);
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

/** A snapshot is not a test file, also when paths.tests names it. */
export function isTest(path: string, paths: Config["paths"]): boolean {
  const groups = groupsOf(path, paths);
  return groups.includes("tests") && !groups.includes("snapshots");
}

/** The files of the change whose path matches one of the patterns. */
export function touched(
  change: Change,
  patterns: readonly string[],
): FileChange[] {
  return change.files.filter((file) => matchesAny(file.path, patterns));
}

/**
 * The files whose lines the change does not show, by path: Git treats them
 * as binary, which a null byte in a comment is enough for, or converts them.
 * With "tests", only the files of that group, and also a symbolic link: its
 * only line is the path of the file that has the tests.
 *
 * Not in the list: a deleted file, a submodule, documentation, a file whose
 * ending says that it has no lines, and one of a group that nobody reads line
 * by line, unless it is source.
 */
export function unreadFiles(
  change: Change,
  paths: Config["paths"],
  only?: "tests",
): string[] {
  return change.files
    .filter(({ path, status, binary, kind }) => {
      if (status === "deleted" || kind === "submodule") return false;
      const groups = groupsOf(path, paths);
      if (only !== undefined && !groups.includes(only)) return false;
      if (kind === "link") return only !== undefined;
      if (!binary && kind !== "converted") return false;
      if (MEDIA.test(path) || isDocumentation(path, paths)) return false;
      return (
        groups.includes("source") ||
        !NOT_READ.some((group) => groups.includes(group))
      );
    })
    .map(({ path }) => path);
}
