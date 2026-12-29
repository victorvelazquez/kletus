// The new files of a change that Git does not track yet and does not ignore.
// Git has no diff for them, so they are read from disk: every line of each
// one is an added line.

import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import type { AddedLine, FileChange } from "./diff.js";
import { decodeStrict, GitError, runGit } from "./git.js";

/** Git calls a file binary when it has a null byte this early. */
const BINARY_PROBE_BYTES = 8000;

// What Git would store for the path. A symbolic link is not followed: its
// content is the path it points to.
function readContent(
  root: string,
  path: string,
): { content: Buffer; link: boolean } {
  const target = join(root, path);
  let content: Buffer | null = null;
  let link = false;
  try {
    const stats = lstatSync(target);
    if (stats.isSymbolicLink()) {
      link = true;
      content = readlinkSync(target, { encoding: "buffer" });
    } else if (stats.isFile()) {
      content = readFileSync(target);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GitError(
      `${path} is not tracked and could not be read: ${reason}`,
    );
  }
  // Git lists only files and links, so this takes a path that changed after
  // the list was written. Reading a pipe would never end.
  if (content === null) {
    throw new GitError(
      `${path} is not tracked and is not a file or a symbolic link`,
    );
  }
  return { content, link };
}

// A final line ending does not add an empty line, and a "\r" before it is
// kept, as in the lines of a tracked file.
export function splitLines(content: string): AddedLine[] {
  const texts = content.split("\n");
  if (texts.at(-1) === "") texts.pop();
  return texts.map((text, index) => ({ line: index + 1, text }));
}

/**
 * The files Git does not track and does not ignore, each one as an added
 * file. A path in `tracked` is left out: the change already has it.
 */
export function readUntracked(
  root: string,
  tracked: ReadonlySet<string>,
): FileChange[] {
  const paths = decodeStrict(
    runGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ).split("\0");
  paths.pop();
  const files: FileChange[] = [];
  for (const path of paths) {
    // Git lists a repository inside this one as its folder, and nothing
    // under it. Counting it as no lines would make it a place to hide code.
    if (path.endsWith("/")) {
      throw new GitError(
        `${path} is a repository inside this one that Git does not ignore: ignore it or remove it`,
      );
    }
    if (tracked.has(path)) continue;
    const { content, link } = readContent(root, path);
    const binary = content.subarray(0, BINARY_PROBE_BYTES).includes(0);
    files.push({
      path,
      oldPath: null,
      status: "added",
      binary,
      added: binary ? [] : splitLines(content.toString("utf8")),
      deleted: 0,
      ...(link ? { kind: "link" } : {}),
    });
  }
  return files;
}
