// Which status a report deserves. A status is of a commit, and the title and
// the branch are of the pull request: a success also asks that nothing has
// changed since the gate looked.

import type { Report } from "../core/report/index.js";
import type { Pull, Status } from "./client.js";

export type FinalState = Pick<Status, "state" | "description">;

const FIELDS = [
  ["head", "last commit"],
  ["base", "base branch"],
  ["branch", "branch"],
  ["title", "title"],
] as const;

const error = (description: string): FinalState => ({
  state: "error",
  description,
});

/**
 * The status for the report of a pull request. `current` is that pull request
 * read again, and `open` the open ones with its commit and its base, itself
 * among them; a null is one that could not be read.
 */
export function finalState(
  report: Report,
  judged: Pull,
  current: Pull | null,
  open: readonly Pull[] | null,
): FinalState {
  if (report.result === "blocked") {
    return { state: "failure", description: "The change does not pass" };
  }
  if (report.result === "incomplete") {
    return error("The gate could not look at everything");
  }
  if (current === null || open === null) {
    return error("The pull request could not be read again");
  }
  const changed = FIELDS.filter(([field]) => current[field] !== judged[field]);
  if (changed.length > 0) {
    const names = changed.map(([, name]) => name).join(", ");
    return error(`The pull request changed while it was judged: ${names}`);
  }
  // Closed by now, or a list that cannot be trusted.
  if (!open.some(({ number }) => number === judged.number)) {
    return error("The pull request is not in the list of the open ones");
  }
  const twin = open.find(
    ({ number, head, base }) =>
      number !== judged.number && head === judged.head && base === judged.base,
  );
  return twin === undefined
    ? { state: "success", description: "The change passes" }
    : error(
        `Pull request ${String(twin.number)} has the same commit and base: close one`,
      );
}

/** The name of the status of the pull requests into a branch. */
export function statusContext(base: string): string {
  return `kletus/${base}`;
}
