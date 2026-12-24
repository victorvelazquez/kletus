// C03: a change comes from a task, at levels 1 to 3. A task is a Markdown file
// in a folder of paths.tasks, and the change names it in the name of its
// branch. The tasks are read from the tip of the base branch: one that the
// change adds does not count. The check does not read what the task says.

import { currentBranch, groupsOf, listFilesAt } from "../git/index.js";
import type { Check } from "./contract.js";
import { printable } from "./printable.js";

const EXTENSION = ".md";

/** Lower case, with one hyphen for each run of anything but a-z and 0-9. */
function normalize(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** True when the identifier of the task is a whole part of the branch name. */
function names(branch: string, task: string): boolean {
  const file = task.slice(task.lastIndexOf("/") + 1);
  const identifier = normalize(file.slice(0, -EXTENSION.length));
  return (
    identifier !== "" && `-${normalize(branch)}-`.includes(`-${identifier}-`)
  );
}

export const linkedTask: Check = {
  id: "C03",
  name: "linked-task",
  effects: [null, "block", "block", "block"],
  run({ root, base, config, branch: given }) {
    if (config.paths.tasks.length === 0) {
      return {
        status: "not-covered",
        message: "no task folders are declared",
      };
    }
    const branch = given ?? currentBranch(root);
    if (branch === null) {
      return { status: "not-covered", message: "HEAD is not on a branch" };
    }

    const tasks = listFilesAt(root, base.commit).filter(
      (path) =>
        path.endsWith(EXTENSION) &&
        groupsOf(path, config.paths).includes("tasks") &&
        names(branch, path),
    );
    if (tasks.length === 1) {
      return { status: "pass", message: `task ${tasks.join(", ")}` };
    }
    const shown = printable(branch);
    const problem =
      tasks.length === 0
        ? {
            rule: "no-linked-task",
            message: `The branch \`${shown}\` names no task of the base branch.`,
            fix: "Name the branch after the file of its task, without .md; the task has to be in the base branch.",
          }
        : {
            rule: "ambiguous-task",
            message: `The branch \`${shown}\` names ${String(tasks.length)} tasks: ${tasks.join(", ")}.`,
            fix: "Rename the branch so that it names one task.",
          };
    return {
      status: "fail",
      findings: [{ file: null, line: null, ...problem, patch: null }],
    };
  },
};
