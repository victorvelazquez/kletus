// C26: the subject of each commit that the change adds is
// type(scope): result, at every level. A merge commit is not read: Git writes
// its subject.

import { readCommits } from "../git/index.js";
import type { Check } from "./contract.js";

/** What a commit, or a branch that is not of a task, may say it does. */
export const TYPES = [
  "feat",
  "fix",
  "docs",
  "test",
  "build",
  "ci",
  "chore",
  "refactor",
] as const;

const SUBJECT = new RegExp(`^(?:${TYPES.join("|")})\\([^()\\s]+\\): \\S`, "u");

export const commitMessage: Check = {
  id: "C26",
  name: "commit-message",
  effects: ["block", "block", "block", "block"],
  run({ root, base }) {
    // Not from base.mergeBase: with two common ancestors, that range has
    // commits that are already in the base.
    const findings = readCommits(root, base.commit)
      .filter(
        ({ parents, subject }) => parents.length < 2 && !SUBJECT.test(subject),
      )
      .reverse()
      .map(({ id }) => ({
        file: null,
        line: null,
        rule: "commit-message-format",
        // Without the subject: it is free text, and it would reach a terminal.
        message: `Commit \`${id.slice(0, 7)}\` does not have a subject of the form \`type(scope): result\`.`,
        fix: "Reword it with one of the types feat, fix, docs, test, build, ci, chore and refactor.",
        patch: null,
      }));
    return findings.length === 0
      ? { status: "pass" }
      : { status: "fail", findings };
  },
};
