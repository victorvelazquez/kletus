// Some lines are not looked at because of the name of their file: the ones of
// a document are not read as code, and the ones of a file that is not a test
// are not read as tests. When a change gives such a file another name, Git
// shows only the lines it edits, and what was already there would arrive
// without anyone looking at it.

import type { Config } from "../config/index.js";
import { isDocumentation, isTest } from "./classify.js";
import type { Change, FileChange } from "./diff.js";
import { GitError } from "./git.js";
import { splitLines } from "./untracked.js";

/**
 * The change with every line on disk as an added line, and none removed, in
 * each renamed file that stops being documentation or becomes a test. The
 * file is still a renamed one, with the path it had. read gives the text of
 * a file on disk, or null when there is none.
 */
export function countRevealed(
  change: Change,
  paths: Config["paths"],
  read: (path: string) => string | null,
): Change {
  const reveal = (file: FileChange): FileChange => {
    const { path, oldPath, kind, binary } = file;
    if (oldPath === null || kind !== undefined || binary) return file;
    const revealed =
      (isDocumentation(oldPath, paths) && !isDocumentation(path, paths)) ||
      (!isTest(oldPath, paths) && isTest(path, paths));
    if (!revealed) return file;
    const text = read(path);
    if (text === null) {
      throw new GitError(`${path} is in the change and not on disk`);
    }
    return { ...file, added: splitLines(text), deleted: 0 };
  };
  return { files: change.files.map(reveal) };
}
