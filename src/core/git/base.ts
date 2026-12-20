import { decodeStrict, GitError, runGit, tryGit } from "./git.js";

export interface Base {
  /** What was compared against, as given or as found: "upstream/main". */
  ref: string;
  /** The commit of the base. */
  commit: string;
  /** The common ancestor of the base and HEAD. */
  mergeBase: string;
}

// Where a branch name is looked for, in order. A clone that works from a fork
// compares against the original repository first.
const BRANCH_PLACES = [
  { prefix: "refs/remotes/upstream/", shown: "upstream/" },
  { prefix: "refs/remotes/origin/", shown: "origin/" },
  { prefix: "refs/heads/", shown: "" },
];

function firstLine(output: Buffer): string {
  return decodeStrict(output).replace(/\n$/, "");
}

/** The root of the repository that contains cwd. */
export function findRoot(cwd: string): string {
  return firstLine(runGit(cwd, ["rev-parse", "--show-toplevel"]));
}

/** The commit a ref points to, or null when the ref does not exist. */
export function findCommit(root: string, ref: string): string | null {
  const result = tryGit(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`,
  ]);
  if (result.status === 0) return firstLine(result.stdout);
  if (result.status === 1) return null;
  throw new GitError(
    `git rev-parse failed with code ${String(result.status)}: ${result.stderr.trim()}`,
  );
}

function findBase(
  root: string,
  target: { explicit: string } | { branch: string },
): { ref: string; commit: string } {
  if ("explicit" in target) {
    const commit = findCommit(root, target.explicit);
    if (commit === null) {
      throw new GitError(`base ${target.explicit} does not exist`);
    }
    return { ref: target.explicit, commit };
  }
  for (const place of BRANCH_PLACES) {
    const commit = findCommit(root, place.prefix + target.branch);
    if (commit !== null) return { ref: place.shown + target.branch, commit };
  }
  const tried = BRANCH_PLACES.map((place) => place.prefix + target.branch);
  throw new GitError(
    `base branch ${target.branch} does not exist: looked for ${tried.join(", ")}`,
  );
}

/**
 * Finds the base of the change. An explicit base is any commit or ref, read
 * by Git as it is. A branch is looked for in upstream, then in origin, then
 * among the local branches. Nothing is fetched from the network.
 */
export function resolveBase(
  root: string,
  target: { explicit: string } | { branch: string },
): Base {
  const { ref, commit } = findBase(root, target);
  const result = tryGit(root, [
    "merge-base",
    "--end-of-options",
    commit,
    "HEAD",
  ]);
  if (result.status === 1) {
    throw new GitError(`no common ancestor between ${ref} and HEAD`);
  }
  if (result.status !== 0) {
    throw new GitError(
      `git merge-base failed with code ${String(result.status)}: ${result.stderr.trim()}`,
    );
  }
  return { ref, commit, mergeBase: firstLine(result.stdout) };
}
