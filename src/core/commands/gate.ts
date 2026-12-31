// The gate command: judges the commit of a pull request in CI. It takes the
// steps of check, and trusts less: the base is given, the configuration comes
// only from it, and what is judged is a commit and not what is on disk.

import { GATE_CHECKS } from "../checks/index.js";
import type { Extensions } from "../extensions/index.js";
import type { Half, Report } from "../report/index.js";
import { judge } from "./check.js";

export interface GateOptions {
  cwd: string;
  /** The commit or the ref the pull request goes into. */
  base: string;
  /** The name of the branch of the pull request. */
  branch: string;
  /**
   * Runs only the checks that read, or only the ones that run code of the
   * change. By default, all of them.
   */
  only?: Half | null;
  /** The title of the pull request. Without it, nobody looks at it. */
  title?: string;
  /** The adapters and the profiles that exist. By default, none. */
  extensions?: Extensions;
}

/**
 * Judges the commit HEAD points to in the repository that contains cwd. Never
 * throws and never rejects: whatever stops it comes back as an incomplete
 * report.
 */
export function runGate({
  branch,
  only = null,
  title,
  ...options
}: GateOptions): Promise<Report> {
  const checks = GATE_CHECKS.filter(
    ({ runsCode }) => only === null || (runsCode === true) === (only === "run"),
  );
  return judge(
    {
      ...options,
      gate: { branch, only, ...(title === undefined ? {} : { title }) },
    },
    checks,
  );
}
