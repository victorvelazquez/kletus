import type {
  Check,
  CheckContext,
  CheckOutcome,
  CheckRun,
  Effect,
  Finding,
  Level,
} from "./contract.js";

export const DEFAULT_TIMEOUT_MS = 60_000;

function isTimeout(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

// A mistake in the list of checks is a mistake of whoever wrote it, not a
// result: it stops the run before any check starts.
function validate(checks: readonly Check[], defaultTimeoutMs: number): void {
  if (!isTimeout(defaultTimeoutMs)) {
    throw new Error(`invalid defaultTimeoutMs: ${String(defaultTimeoutMs)}`);
  }
  const seen = new Set<string>();
  for (const check of checks) {
    if (seen.has(check.id)) {
      throw new Error(`duplicate check id: ${check.id}`);
    }
    seen.add(check.id);
    if (check.timeoutMs !== undefined && !isTimeout(check.timeoutMs)) {
      throw new Error(
        `invalid timeoutMs for ${check.id}: ${String(check.timeoutMs)}`,
      );
    }
  }
}

function failure(thrown: unknown): CheckOutcome {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  return { status: "error", message };
}

// Waits for the check or for its time limit, whichever comes first. It never
// rejects, and it does not wait for a check that does not answer: what that
// check does after the limit, also a late rejection, is ignored.
function runOne(
  check: Check,
  context: CheckContext,
  timeoutMs: number,
): Promise<CheckOutcome> {
  const controller = new AbortController();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      controller.abort();
      resolve({
        status: "error",
        message: `timed out after ${String(timeoutMs)} ms`,
      });
    }, timeoutMs);
    const settle = (outcome: CheckOutcome): void => {
      clearTimeout(timer);
      resolve(outcome);
    };
    const fail = (thrown: unknown): void => {
      settle(failure(thrown));
    };
    try {
      Promise.resolve(check.run(context, controller.signal)).then(settle, fail);
    } catch (thrown) {
      fail(thrown);
    }
  });
}

function toRun(check: Check, effect: Effect, outcome: CheckOutcome): CheckRun {
  let status = outcome.status;
  let message: string | null = null;
  let output: string | null = null;
  let findings: Finding[] = [];
  if (outcome.status === "fail") {
    if (outcome.findings.length === 0) {
      status = "error";
      message = "failed without findings";
    } else {
      output = outcome.output ?? null;
      // Field by field, in the order of the type: the JSON output depends on
      // the order of the keys.
      findings = outcome.findings.map((finding) => ({
        check: check.id,
        effect,
        file: finding.file,
        line: finding.line,
        rule: finding.rule,
        message: finding.message,
        fix: finding.fix,
        patch: finding.patch,
      }));
    }
  } else {
    message = outcome.message ?? null;
  }
  return {
    id: check.id,
    name: check.name,
    effect,
    status,
    message,
    output,
    findings,
  };
}

/**
 * Runs the checks that have an effect at the level, one at a time: first the
 * ones that only read, then the ones that run code of the change, which could
 * rewrite what the others read. The runs come in the order of the list. The
 * effect of a run comes from the check and the level, never from what the
 * check returns. A check the configuration declares not applicable does not
 * run and leaves no run.
 */
export async function runChecks(
  checks: readonly Check[],
  context: CheckContext,
  level: Level,
  options: { defaultTimeoutMs?: number } = {},
): Promise<CheckRun[]> {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  validate(checks, defaultTimeoutMs);
  const { notApplicable } = context.config.checks;
  const runs = new Map<Check, CheckRun>();
  const readers = checks.filter((check) => check.runsCode !== true);
  const runners = checks.filter((check) => check.runsCode === true);
  for (const check of [...readers, ...runners]) {
    const effect = check.effects[level];
    if (effect === null) continue;
    if (notApplicable.includes(check.id)) continue;
    const timeoutMs = check.timeoutMs ?? defaultTimeoutMs;
    const outcome = await runOne(check, context, timeoutMs);
    runs.set(check, toRun(check, effect, outcome));
  }
  return checks.flatMap((check) => runs.get(check) ?? []);
}
