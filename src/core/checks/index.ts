export type {
  Check,
  CheckContext,
  CheckFinding,
  CheckOutcome,
  CheckRun,
  CheckStatus,
  Effect,
  Finding,
  Level,
} from "./contract.js";
export { commandCheck, lastLines } from "./command-check.js";
export { relatedTests } from "./related-tests.js";
export type { RelatedTests } from "./related-tests.js";
export { CommandError, runCommand } from "./run-command.js";
export type { CommandResult } from "./run-command.js";
export { DEFAULT_TIMEOUT_MS, runChecks } from "./runner.js";

import { createSecrets, secrets } from "./c01-secrets.js";
import { format } from "./c02-format.js";
import { changeSize, countedLines } from "./c09-change-size.js";
import type { Check } from "./contract.js";

export { changeSize, countedLines, createSecrets, format, secrets };

/** The real checks, in the order they run. */
export const CHECKS: readonly Check[] = [secrets, format, changeSize];
