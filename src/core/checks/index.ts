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
export { DEFAULT_TIMEOUT_MS, runChecks } from "./runner.js";

import { changeSize } from "./c09-change-size.js";
import type { Check } from "./contract.js";

export { changeSize };

/** The real checks, in the order they run. */
export const CHECKS: readonly Check[] = [changeSize];
