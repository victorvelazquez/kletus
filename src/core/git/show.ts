import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findCommit } from "./base.js";
import { decodeStrict, GitError, runGit } from "./git.js";

const BOM = "\uFEFF";

/**
 * The content of a file as a commit has it, whatever is on disk, without a
 * leading byte order mark. Returns null when the commit does not have the
 * file. A symbolic link is not followed: its content is the path it points to.
 */
export function readFileAt(
  root: string,
  commit: string,
  path: string,
): string | null {
  const id = findCommit(root, commit);
  if (id === null) {
    throw new GitError(`commit ${commit} does not exist`);
  }
  if (path === "" || path.endsWith("/")) {
    throw new GitError(`"${path}" is not the path of a file`);
  }
  const listing = decodeStrict(
    runGit(root, ["ls-tree", "-z", "--end-of-options", id, "--", path]),
  );
  if (listing === "") return null;

  // One entry: "<mode> <type> <object>\t<path>", ended by a null byte.
  const entries = listing.split("\0").filter((entry) => entry !== "");
  const match = /^\d+ (\w+) ([0-9a-f]+)\t(.*)$/su.exec(entries[0] ?? "");
  if (
    entries.length !== 1 ||
    match?.[1] !== "blob" ||
    match[2] === undefined ||
    match[3] !== path
  ) {
    throw new GitError(`${path} is not a file in commit ${commit}`);
  }
  const content = runGit(root, ["cat-file", "blob", match[2]]).toString("utf8");
  return content.startsWith(BOM) ? content.slice(BOM.length) : content;
}

/**
 * The path of every file of a commit, relative to the root of the repository,
 * whatever is on disk or in the index.
 */
export function listFilesAt(root: string, commit: string): string[] {
  const id = findCommit(root, commit);
  if (id === null) {
    throw new GitError(`commit ${commit} does not exist`);
  }
  const listing = decodeStrict(
    runGit(root, [
      "ls-tree",
      "-r",
      "-z",
      "--name-only",
      "--full-tree",
      "--end-of-options",
      id,
    ]),
  );
  return listing.split("\0").slice(0, -1);
}

/** The text of a file on disk, or null when there is none. */
export function readWorktreeFile(root: string, path: string): string | null {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch (error) {
    // Only a missing file is "none": anything else, such as a folder with
    // that name, is not something to fall back from.
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}
