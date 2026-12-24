import { printable } from "../checks/printable.js";
import { findCommit } from "./base.js";
import { readChange } from "./diff.js";
import { decodeStrict, GitError, runGit, tryGit } from "./git.js";

const BRANCHES = "refs/heads/";

export interface Commit {
  id: string;
  /** The ids of its parents: none for a root, two or more for a merge. */
  parents: string[];
  /** The first paragraph of the message, in one line. */
  subject: string;
}

/**
 * The name of the current branch, also when it has no commits yet. Returns
 * null when HEAD is not on a branch.
 */
export function currentBranch(root: string): string | null {
  // Without --short: with a tag of the same name it writes "heads/<name>".
  const result = tryGit(root, ["symbolic-ref", "--quiet", "HEAD"]);
  if (result.status === 1) return null;
  if (result.status !== 0) {
    throw new GitError(
      `git symbolic-ref failed with code ${String(result.status)}: ${result.stderr.trim()}`,
    );
  }
  const ref = decodeStrict(result.stdout).replace(/\n$/, "");
  return ref.startsWith(BRANCHES) ? ref.slice(BRANCHES.length) : null;
}

/** The commits that HEAD has and from does not, the newest first. */
export function readCommits(root: string, from: string): Commit[] {
  const output = runGit(root, [
    "rev-list",
    "--no-commit-header",
    "--encoding=UTF-8",
    "--format=%H%x09%P%x09%s",
    "--end-of-options",
    `${from}..HEAD`,
  ]);
  // Not decoded strictly: a subject may carry bytes that are not UTF-8.
  const lines = output.toString("utf8").split("\n").slice(0, -1);
  return lines.map((line) => {
    // The subject may have tabs of its own.
    const [id = "", parents = "", ...subject] = line.split("\t");
    return {
      id,
      parents: parents.split(" ").filter((parent) => parent !== ""),
      subject: subject.join("\t"),
    };
  });
}

/**
 * The commit HEAD points to, when it is all there is to judge: the clone has
 * the whole history, and what is on disk is what the commit has. Throws when
 * it is not.
 */
export function readCleanHead(root: string): string {
  // A shallow clone can hide commits of the change without an error.
  const shallow = decodeStrict(
    runGit(root, ["rev-parse", "--is-shallow-repository"]),
  );
  if (shallow !== "false\n") {
    throw new GitError("the clone is shallow: fetch the whole history");
  }
  const head = findCommit(root, "HEAD");
  if (head === null) throw new GitError("HEAD has no commits");
  const [first, ...rest] = readChange(root, head).files;
  if (first !== undefined) {
    const more = rest.length === 0 ? "" : ` and ${String(rest.length)} more`;
    throw new GitError(
      `the working tree is not what HEAD has: ${printable(first.path)}${more}`,
    );
  }
  return head;
}
