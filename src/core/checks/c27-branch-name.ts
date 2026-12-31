// C27: the branch of the change is named t<milestone>-<number>-<short-name>,
// for a task of a plan, or <type>-<short-name>, at every level. A branch the
// configuration exempts passes with any name.

import { currentBranch } from "../git/index.js";
import { matches } from "../glob.js";
import { TYPES } from "./c26-commit-message.js";
import type { Check } from "./contract.js";
import { printable } from "./printable.js";

const TASK = /^t\d+-\d+-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OTHER = new RegExp(`^(?:${TYPES.join("|")})-[a-z0-9]+(?:-[a-z0-9]+)*$`);

export const branchName: Check = {
  id: "C27",
  name: "branch-name",
  effects: ["block", "block", "block", "block"],
  run({ root, config, branch: given }) {
    const branch = given ?? currentBranch(root);
    if (branch === null) {
      return { status: "not-covered", message: "HEAD is not on a branch" };
    }
    if (config.branches.exempt.some((pattern) => matches(branch, pattern))) {
      return { status: "pass" };
    }
    if (TASK.test(branch) || OTHER.test(branch)) return { status: "pass" };
    return {
      status: "fail",
      findings: [
        {
          file: null,
          line: null,
          rule: "branch-name-format",
          message: `The branch \`${printable(branch)}\` is not named \`t<milestone>-<number>-<short-name>\` or \`<type>-<short-name>\`.`,
          fix: "Rename it with `git branch -m <new-name>`.",
          patch: null,
        },
      ],
    };
  },
};
