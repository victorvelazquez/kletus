// What a change adds and removes: a commit compared with what is on disk, for
// the files Git tracks. That takes in what is committed, what is staged and
// what is not staged yet.

import { decodeStrict, GitError, runGit } from "./git.js";

export interface AddedLine {
  /** Line number in the new version of the file, starting at 1. */
  line: number;
  /** The text of the line, without its line ending. */
  text: string;
}

export interface FileChange {
  /** Path relative to the repository root, with "/". The new path of a rename. */
  path: string;
  /** The previous path of a renamed file; null otherwise. */
  oldPath: string | null;
  status: "added" | "modified" | "deleted" | "renamed";
  /** True when Git treats the content as binary. Then added is empty and deleted is 0. */
  binary: boolean;
  added: AddedLine[];
  /** Number of lines the change removes from the file. */
  deleted: number;
}

export interface Change {
  /** Sorted by path, comparing UTF-16 code units, as Array.prototype.sort does. */
  files: FileChange[];
}

// The options that keep the configuration of whoever runs the command from
// changing what a diff says.
const DIFF = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "-M",
  "--diff-algorithm=myers",
  "--inter-hunk-context=0",
];

const STATUSES: Record<string, FileChange["status"]> = {
  A: "added",
  M: "modified",
  T: "modified",
  D: "deleted",
  R: "renamed",
};

const SUBMODULE_MODE = "160000";

// "@@ -a,b +c,d @@": a count that is left out is 1, and text may follow.
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;

/** Runs one diff of the commit against the disk. paths limits it to them. */
function diff(
  root: string,
  mergeBase: string,
  options: readonly string[],
  paths: readonly string[] = [],
): Buffer {
  return runGit(root, [
    ...DIFF,
    ...options,
    "--end-of-options",
    mergeBase,
    "--",
    ...paths,
  ]);
}

/** Reads fields separated by null bytes, one after the other. */
function reader(output: Buffer): { done(): boolean; next(): string } {
  const fields = decodeStrict(output).split("\0");
  fields.pop();
  let position = 0;
  return {
    done: () => position >= fields.length,
    next() {
      const field = fields[position];
      if (field === undefined) {
        throw new GitError("git diff wrote a list of files that ends early");
      }
      position += 1;
      return field;
    },
  };
}

// One entry of --raw -z: ":<old mode> <new mode> <old id> <new id> <status>",
// then the path. A rename has a score after its letter and two paths, the old
// one and the new one.
function readFiles(output: Buffer): FileChange[] {
  const fields = reader(output);
  const files: FileChange[] = [];
  while (!fields.done()) {
    const [oldMode, newMode, , , code = ""] = fields.next().split(" ");
    const first = fields.next();
    const status = STATUSES[code.charAt(0)];
    if (code.startsWith("U")) {
      throw new GitError(`${first} has a conflict that is not resolved`);
    }
    if (status === undefined) {
      throw new GitError(`git diff reported the status "${code}" for ${first}`);
    }
    const renamed = status === "renamed";
    files.push({
      path: renamed ? fields.next() : first,
      oldPath: renamed ? first : null,
      status,
      binary: oldMode === `:${SUBMODULE_MODE}` || newMode === SUBMODULE_MODE,
      added: [],
      deleted: 0,
    });
  }
  return files;
}

// One entry of --numstat -z: "<added>\t<deleted>\t<path>". Both counts are
// "-" for a binary file. For a rename the path is empty and two more fields
// follow, the old path and the new one.
function readBinaryPaths(output: Buffer): Set<string> {
  const fields = reader(output);
  const binary = new Set<string>();
  while (!fields.done()) {
    const [added, , ...rest] = fields.next().split("\t");
    let path = rest.join("\t");
    if (path === "") {
      fields.next();
      path = fields.next();
    }
    if (added === "-") binary.add(path);
  }
  return binary;
}

// Reads the hunks by their headers: each one says how many old and new lines
// follow, and that many are taken. So an added line that starts with "++" is
// not read as a file header, and a context line does no harm. The output may
// hold more than one "diff --git" section: the search goes on to the end.
function readLines(patch: string): Pick<FileChange, "added" | "deleted"> {
  const added: AddedLine[] = [];
  let deleted = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  for (const text of patch.split("\n")) {
    if (oldLeft === 0 && newLeft === 0) {
      const header = HUNK.exec(text);
      if (header !== null) {
        oldLeft = Number(header[1] ?? 1);
        line = Number(header[2]);
        newLeft = Number(header[3] ?? 1);
      }
    } else if (text.startsWith("+")) {
      added.push({ line, text: text.slice(1) });
      line += 1;
      newLeft -= 1;
    } else if (text.startsWith("-")) {
      deleted += 1;
      oldLeft -= 1;
    } else if (!text.startsWith("\\")) {
      // Context, also when it is an empty line. "\ No newline at end of
      // file" is the only line that counts for neither side.
      line += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }
  return { added, deleted };
}

/**
 * The change between a commit and what is on disk, for the files Git tracks:
 * what is committed after it, what is staged and what is not staged.
 */
export function readChange(root: string, mergeBase: string): Change {
  const files = readFiles(diff(root, mergeBase, ["--raw", "-z"]));
  const binary = readBinaryPaths(diff(root, mergeBase, ["--numstat", "-z"]));
  for (const file of files) {
    if (binary.has(file.path)) file.binary = true;
    if (file.binary) continue;
    // A rename asked for by its new path alone comes back as a whole new file.
    const paths =
      file.oldPath === null ? [file.path] : [file.oldPath, file.path];
    const patch = diff(root, mergeBase, ["--unified=0"], paths).toString(
      "utf8",
    );
    Object.assign(file, readLines(patch));
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files };
}
