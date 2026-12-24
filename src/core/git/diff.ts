// What a change adds and removes: a commit compared with what is on disk.
// That takes in what is committed, what is staged, what is not staged yet and
// the new files Git does not track and does not ignore.

import { decodeStrict, GitError, runGit } from "./git.js";
import { readUntracked } from "./untracked.js";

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
  /**
   * What the path is when it is not a plain file. "submodule" is one that was
   * never a file on either side of the change. "converted" is a file that Git
   * writes on disk in another form than the one it stores.
   */
  kind?: "submodule" | "link" | "converted";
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
  "--submodule=short",
  // What Git does by default. A line in .gitmodules can hide a submodule.
  "--ignore-submodules=untracked",
];

const STATUSES: Record<string, FileChange["status"]> = {
  A: "added",
  M: "modified",
  T: "modified",
  D: "deleted",
  R: "renamed",
};

const SUBMODULE_MODE = "160000";
const LINK_MODE = "120000";
const NO_MODE = "000000";

/** The attributes that make a file on disk differ from the stored one. */
const CONVERSIONS = ["filter", "working-tree-encoding"];
const NO_CONVERSION = ["unspecified", "unset"];

// "@@ -a,b +c,d @@": a count that is left out is 1, and text may follow.
const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;

/** Runs one diff of the commit against the disk, for the whole change. */
function diff(
  root: string,
  mergeBase: string,
  options: readonly string[],
): Buffer {
  return runGit(root, [
    ...DIFF,
    ...options,
    "--end-of-options",
    mergeBase,
    "--",
  ]);
}

/** A file of the change and how many sections of the patch are its own. */
interface Entry {
  file: FileChange;
  sections: number;
}

type Lines = Pick<FileChange, "added" | "deleted">;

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
        throw new GitError("git wrote a list of files that ends early");
      }
      position += 1;
      return field;
    },
  };
}

// One entry of --raw -z: ":<old mode> <new mode> <old id> <new id> <status>",
// then the path. A rename has a score after its letter and two paths, the old
// one and the new one. In the patch every entry has one section, except a
// change of type, which has two: the old file removed and the new one added.
function readFiles(output: Buffer): Entry[] {
  const fields = reader(output);
  const entries: Entry[] = [];
  while (!fields.done()) {
    const [oldMode, newMode, , , code = ""] = fields.next().slice(1).split(" ");
    const first = fields.next();
    const status = STATUSES[code.charAt(0)];
    if (code.startsWith("U")) {
      throw new GitError(`${first} has a conflict that is not resolved`);
    }
    if (status === undefined) {
      throw new GitError(`git diff reported the status "${code}" for ${first}`);
    }
    const renamed = status === "renamed";
    const modes = [oldMode, newMode];
    const file: FileChange = {
      path: renamed ? fields.next() : first,
      oldPath: renamed ? first : null,
      status,
      binary: modes.includes(SUBMODULE_MODE),
      added: [],
      deleted: 0,
    };
    // A file that becomes a submodule, or the other way round, is not one: the
    // lines it had or has are not in the change.
    if (modes.every((mode) => mode === SUBMODULE_MODE || mode === NO_MODE)) {
      file.kind = "submodule";
    } else if (newMode === LINK_MODE) {
      file.kind = "link";
    }
    entries.push({ file, sections: code.startsWith("T") ? 2 : 1 });
  }
  return entries;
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

// Reads the patch of the whole change, one entry per "diff --git" section.
// The hunks are read by their headers: each one says how many old and new
// lines follow, and that many are taken. So an added line that starts with
// "++" is not read as a file header, and a context line does no harm.
function readSections(patch: string): Lines[] {
  const sections: Lines[] = [];
  let current: Lines = { added: [], deleted: 0 };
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
      } else if (text.startsWith("diff --git ")) {
        current = { added: [], deleted: 0 };
        sections.push(current);
      }
    } else if (text.startsWith("+")) {
      current.added.push({ line, text: text.slice(1) });
      line += 1;
      newLeft -= 1;
    } else if (text.startsWith("-")) {
      current.deleted += 1;
      oldLeft -= 1;
    } else if (!text.startsWith("\\")) {
      // Context, also when it is an empty line. "\ No newline at end of
      // file" is the only line that counts for neither side.
      line += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }
  return sections;
}

// The paths that Git converts between the disk and what it stores: a
// .gitattributes file of the change can ask for that, and then the lines of
// the diff are not the ones on disk.
function readConverted(root: string, paths: readonly string[]): Set<string> {
  const fields = reader(
    runGit(
      root,
      ["check-attr", "-z", "--stdin", ...CONVERSIONS],
      paths.map((path) => `${path}\0`).join(""),
    ),
  );
  const converted = new Set<string>();
  while (!fields.done()) {
    const path = fields.next();
    fields.next();
    if (!NO_CONVERSION.includes(fields.next())) converted.add(path);
  }
  return converted;
}

/**
 * The change between a commit and what is on disk: what is committed after
 * it, what is staged, what is not staged and the files Git does not track and
 * does not ignore.
 */
export function readChange(root: string, mergeBase: string): Change {
  const entries = readFiles(diff(root, mergeBase, ["--raw", "-z"]));
  const binary = readBinaryPaths(diff(root, mergeBase, ["--numstat", "-z"]));
  // One patch for the whole change, not one per path: a path that is a file
  // on one side and a folder on the other would bring the files under it too.
  // Git writes the sections in the order of the list of files, so each file
  // takes the next ones.
  const sections = readSections(
    diff(root, mergeBase, ["--unified=0"]).toString("utf8"),
  );
  const expected = entries.reduce((sum, entry) => sum + entry.sections, 0);
  if (sections.length !== expected) {
    throw new GitError(
      `git diff wrote ${String(sections.length)} sections for a change that needs ${String(expected)}`,
    );
  }
  let position = 0;
  const files = entries.map(({ file, sections: count }) => {
    const own = sections.slice(position, position + count);
    position += count;
    if (binary.has(file.path)) file.binary = true;
    if (file.binary) return file;
    for (const section of own) {
      file.added = file.added.concat(section.added);
      file.deleted += section.deleted;
    }
    return file;
  });
  // A path can be in both lists, such as a file removed from the index that
  // is still on disk. The entry of the diff stays.
  const tracked = new Set(files.map((file) => file.path));
  files.push(...readUntracked(root, tracked));
  const plain = files.filter((file) => file.kind === undefined);
  const converted = readConverted(
    root,
    plain.map((file) => file.path),
  );
  for (const file of plain) {
    if (converted.has(file.path)) file.kind = "converted";
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files };
}
