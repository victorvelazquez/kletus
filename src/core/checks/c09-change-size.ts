// C09: a change that adds and removes more lines than the limit is too large
// to review. Files that a person does not review line by line do not count.

import type { Config, PathGroup } from "../config/index.js";
import { groupsOf } from "../git/index.js";
import type { Change } from "../git/index.js";
import type { Check } from "./contract.js";
import { unreadLines } from "./unread.js";

/** The groups whose files never count. */
const NOT_COUNTED: readonly PathGroup[] = ["generated", "lockfiles", "tests"];

function counts(path: string, config: Config): boolean {
  const groups = groupsOf(path, config.paths);
  if (NOT_COUNTED.some((group) => groups.includes(group))) return false;
  // A task description does not count; code put in a tasks folder does.
  return !(groups.includes("tasks") && path.endsWith(".md"));
}

/** The lines a change adds and removes in the files that count. */
export function countedLines(change: Change, config: Config): number {
  return change.files
    .filter((file) => counts(file.path, config))
    .reduce((sum, file) => sum + file.added.length + file.deleted, 0);
}

export const changeSize: Check = {
  id: "C09",
  name: "change-size",
  effects: [null, "block", "block", "block"],
  run({ change, config }) {
    const unread = unreadLines(change, config);
    if (unread !== null) return unread;
    const limit = config.limits.changedLines;
    const lines = countedLines(change, config);
    if (lines <= limit) return { status: "pass" };
    return {
      status: "fail",
      findings: [
        {
          file: null,
          line: null,
          rule: "change-too-large",
          message: `The change has ${String(lines)} counted lines; the limit is ${String(limit)}.`,
          fix: "Split the change into smaller pull requests.",
          patch: null,
        },
      ],
    };
  },
};
