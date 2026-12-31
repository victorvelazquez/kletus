// What the last job of the gate does: joins the reports of the two halves,
// sets the status and leaves the comment. It runs no code of the change.

import { randomUUID } from "node:crypto";
import {
  EXIT,
  exitCode,
  joinReports,
  renderComment,
  renderText,
} from "../core/report/index.js";
import type { Report } from "../core/report/index.js";
import { createGitHub } from "./client.js";
import { readInputs } from "./inputs.js";
import type { InputOptions } from "./inputs.js";
import { finalState, statusContext } from "./state.js";

export interface PublishResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * The report for a person, for the log of the job. It has text of the change,
 * and GitHub takes a line that starts with :: as a command: nobody can guess
 * the key that turns the commands on again.
 */
function forLog(report: Report): string {
  const key = randomUUID();
  return `::stop-commands::${key}\n${renderText(report)}::${key}::\n`;
}

/** A pass that did not end as a success on GitHub, with the reason. */
function withoutSuccess(report: Report, reason: string): Report {
  return {
    ...report,
    result: "incomplete",
    error: { kind: "internal", messages: [reason] },
  };
}

/**
 * Publishes the result of the gate on the pull request. A request that fails
 * does not stop the ones that follow, and the code is then the one of an
 * incomplete report.
 */
export async function publish(options: InputOptions): Promise<PublishResult> {
  const start = readInputs(options);
  if (!start.ok) {
    return { exitCode: EXIT.usage, stdout: "", stderr: `${start.problem}\n` };
  }
  const { judged, url, read, run } = start.inputs;
  const github = createGitHub(start.inputs.github);
  const problems: string[] = [];
  /** What the request gives, or null after it writes down why it failed. */
  const attempt = async <T>(request: Promise<T>): Promise<T | null> => {
    try {
      return await request;
    } catch (error) {
      problems.push(`${String(error)}\n`);
      return null;
    }
  };

  let report = joinReports(read, run);
  const passes = report.result === "pass";
  // Only a success looks at the other pull requests.
  const open = passes
    ? await attempt(github.openPulls(judged.head, judged.base))
    : null;
  // Right before the status: the less time in between, the better.
  const current = await attempt(github.readPull(judged.number));
  const final = finalState(report, judged, current, open);
  // Before the comment: the status is what stops the change.
  const taken = await attempt(
    github
      .setStatus(judged.head, {
        ...final,
        context: statusContext(judged.base),
        url,
      })
      .then(() => true),
  );
  if (passes && final.state !== "success") {
    report = withoutSuccess(report, final.description);
  } else if (passes && taken === null) {
    report = withoutSuccess(report, "GitHub did not take the status");
  }
  // With a newer commit, the comment is of its own run.
  if (current === null || current.head === judged.head) {
    const body = renderComment(report, { link: url });
    await attempt(github.comment(judged.number, body));
  }
  return {
    exitCode: problems.length > 0 ? EXIT.incomplete : exitCode(report),
    stdout: forLog(report),
    stderr: problems.join(""),
  };
}
