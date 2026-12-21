// The risk command: shows the level of the change on disk and the signals
// that decided it. It runs no checks.

import { riskReport } from "../report/index.js";
import type { RiskReport } from "../report/index.js";
import { judge } from "./check.js";
import type { JudgeOptions } from "./check.js";

/**
 * Runs the risk command in the repository that contains cwd. It resolves the
 * base, the configuration and the change as check does. Never throws and
 * never rejects.
 */
export async function runRisk(options: JudgeOptions): Promise<RiskReport> {
  return riskReport(await judge(options, []));
}
