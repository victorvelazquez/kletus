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
export { findJustification, justified, utcToday } from "./justification.js";
export type { Justification, Justified } from "./justification.js";
export {
  codeMarkers,
  commentMarkers,
  countMarkers,
  isCommentLine,
  wordMarkers,
} from "./markers.js";
export { printable } from "./printable.js";
export { relatedTests } from "./related-tests.js";
export type { RelatedTests } from "./related-tests.js";
export { CommandError, runCommand } from "./run-command.js";
export type { CommandResult } from "./run-command.js";
export { DEFAULT_TIMEOUT_MS, runChecks } from "./runner.js";

import { createSecrets, secrets } from "./c01-secrets.js";
import { format } from "./c02-format.js";
import { linkedTask } from "./c03-linked-task.js";
import { lint } from "./c04-lint.js";
import { types } from "./c05-types.js";
import { affectedTests } from "./c06-affected-tests.js";
import { createWeakenedTests, weakenedTests } from "./c07-weakened-tests.js";
import { createExceptions, exceptions } from "./c08-exceptions.js";
import { changeSize, countedLines } from "./c09-change-size.js";
import {
  createNewDependencies,
  newDependencies,
} from "./c10-new-dependencies.js";
import { testSuite } from "./c13-suite.js";
import { integration } from "./c14-integration.js";
import { build } from "./c15-build.js";
import { commitMessage, TYPES } from "./c26-commit-message.js";
import { branchName } from "./c27-branch-name.js";
import type { Check } from "./contract.js";

export {
  affectedTests,
  branchName,
  build,
  changeSize,
  commitMessage,
  countedLines,
  createExceptions,
  createNewDependencies,
  createSecrets,
  createWeakenedTests,
  exceptions,
  format,
  integration,
  linkedTask,
  lint,
  newDependencies,
  secrets,
  testSuite,
  types,
  TYPES,
  weakenedTests,
};

const FAST: readonly Check[] = [
  secrets,
  format,
  linkedTask,
  lint,
  types,
  affectedTests,
  weakenedTests,
  exceptions,
  changeSize,
  newDependencies,
];
const NAMES: readonly Check[] = [commitMessage, branchName];

/** The checks of the check command, in the order of the report. */
export const CHECKS: readonly Check[] = [...FAST, ...NAMES];

/** The checks of the gate: the same ones, and the ones that take longer. */
export const GATE_CHECKS: readonly Check[] = [
  ...FAST,
  testSuite,
  integration,
  build,
  ...NAMES,
];
