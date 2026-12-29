import { afterEach, expect, test, vi } from "vitest";
import {
  type Check,
  type CheckContext,
  type CheckFinding,
  type CheckOutcome,
  DEFAULT_TIMEOUT_MS,
  runChecks,
} from "../src/core/checks/index.js";
import { type Config, parseConfig } from "../src/core/config/index.js";

function defaultConfig(): Config {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return result.config;
}

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

const CONTEXT: CheckContext = {
  root: "/repo",
  base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
  config: defaultConfig(),
  change: { files: [] },
};

const FINDING: CheckFinding = {
  file: "src/add.ts",
  line: 3,
  rule: "test-rule",
  message: "Something is wrong.",
  fix: "Fix it.",
  patch: null,
};

const PASS: CheckOutcome = { status: "pass" };

function check(
  id: string,
  run: Check["run"],
  rest: Partial<Omit<Check, "id" | "run">> = {},
): Check {
  return {
    id,
    name: `test-${id.toLowerCase()}`,
    effects: ["block", "block", "block", "block"],
    run,
    ...rest,
  };
}

function never(): Promise<CheckOutcome> {
  return new Promise<CheckOutcome>(() => undefined);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(() => {
  vi.useRealTimers();
});

test("a failing check produces a finding with every field, in the order of the type", async () => {
  // Written in another order on purpose.
  const shuffled: CheckFinding = {
    patch: null,
    fix: "Fix it.",
    message: "Something is wrong.",
    rule: "test-rule",
    line: 3,
    file: "src/add.ts",
  };
  const failing = check(
    "T01",
    () => ({ status: "fail", findings: [shuffled] }),
    { effects: [null, "warn", "block", "block"] },
  );

  const runs = await runChecks([failing], CONTEXT, 2);

  expect(runs).toEqual([
    {
      id: "T01",
      name: "test-t01",
      effect: "block",
      status: "fail",
      message: null,
      output: null,
      findings: [
        {
          check: "T01",
          effect: "block",
          file: "src/add.ts",
          line: 3,
          rule: "test-rule",
          message: "Something is wrong.",
          fix: "Fix it.",
          patch: null,
        },
      ],
    },
  ]);
  expect(Object.keys(runs[0]?.findings[0] ?? {})).toEqual([
    "check",
    "effect",
    "file",
    "line",
    "rule",
    "message",
    "fix",
    "patch",
  ]);
});

test("each check reports one of four states", async () => {
  const checks = [
    check("T01", () => PASS),
    check("T02", () => ({ status: "fail", findings: [FINDING] })),
    check("T03", () => ({ status: "error", message: "could not finish" })),
    check("T04", () => ({ status: "not-covered", message: "no scanner" })),
  ];

  const runs = await runChecks(checks, CONTEXT, 3);

  expect(runs.map((run) => [run.id, run.status, run.message])).toEqual([
    ["T01", "pass", null],
    ["T02", "fail", null],
    ["T03", "error", "could not finish"],
    ["T04", "not-covered", "no scanner"],
  ]);
  expect(runs.map((run) => run.findings.length)).toEqual([0, 1, 0, 0]);
});

test("a check that exceeds its time limit is an error, and the next one runs", async () => {
  let seen: AbortSignal | undefined;
  const stuck = check("T01", (_context, signal) => {
    seen = signal;
    return never();
  });
  const next = check("T02", () => PASS);

  const runs = await runChecks([stuck, next], CONTEXT, 3, {
    defaultTimeoutMs: 20,
  });

  expect(runs.map((run) => [run.id, run.status, run.message])).toEqual([
    ["T01", "error", "timed out after 20 ms"],
    ["T02", "pass", null],
  ]);
  expect(seen?.aborted).toBe(true);
});

test("the signal of a check that finishes in time is not aborted", async () => {
  let seen: AbortSignal | undefined;
  const quick = check("T01", (_context, signal) => {
    seen = signal;
    return PASS;
  });

  await runChecks([quick], CONTEXT, 3);

  expect(seen?.aborted).toBe(false);
});

test("the default time limit is 60 seconds", () => {
  expect(DEFAULT_TIMEOUT_MS).toBe(60_000);
});

test("a check can declare its own time limit", async () => {
  const stuck = check("T01", never, { timeoutMs: 20 });

  const runs = await runChecks([stuck], CONTEXT, 3, {
    defaultTimeoutMs: 600_000,
  });

  expect(runs[0]?.status).toBe("error");
  expect(runs[0]?.message).toBe("timed out after 20 ms");
});

test("what a check does after its time limit is ignored", async () => {
  const late = check("T01", async () => {
    await wait(30);
    throw new Error("too late");
  });

  const runs = await runChecks([late], CONTEXT, 3, { defaultTimeoutMs: 10 });
  // The late rejection must not surface as an unhandled one.
  await wait(40);

  expect(runs[0]?.message).toBe("timed out after 10 ms");
});

test.each<[string, Check["run"]]>([
  ["passes", () => PASS],
  [
    "throws",
    () => {
      throw new Error("it broke");
    },
  ],
  ["rejects", () => Promise.reject(new Error("it rejected"))],
])("a check that %s in time leaves no timer behind", async (_name, run) => {
  vi.useFakeTimers();

  await runChecks([check("T01", run)], CONTEXT, 3);

  expect(vi.getTimerCount()).toBe(0);
});

test("a check that throws is an error, and the others run", async () => {
  const text: unknown = "plain text";
  const checks = [
    check("T01", () => {
      throw new Error("it broke");
    }),
    check("T02", () => {
      throw text;
    }),
    check("T03", () => Promise.reject(new Error("it rejected"))),
    check("T04", async () => {
      await wait(1);
      throw text;
    }),
    check("T05", () => PASS),
  ];

  const runs = await runChecks(checks, CONTEXT, 3);

  expect(runs.map((run) => [run.id, run.status, run.message])).toEqual([
    ["T01", "error", "it broke"],
    ["T02", "error", "plain text"],
    ["T03", "error", "it rejected"],
    ["T04", "error", "plain text"],
    ["T05", "pass", null],
  ]);
});

test("a check that fails without findings is an error", async () => {
  const empty = check("T01", () => ({ status: "fail", findings: [] }));

  const runs = await runChecks([empty], CONTEXT, 3);

  expect(runs).toEqual([
    {
      id: "T01",
      name: "test-t01",
      effect: "block",
      status: "error",
      message: "failed without findings",
      output: null,
      findings: [],
    },
  ]);
});

test("what a failed check carries as output reaches its run", async () => {
  const loud = check("T01", () => ({
    status: "fail",
    findings: [FINDING],
    output: "bad.ts",
  }));
  const quiet = check("T02", () => ({ status: "fail", findings: [FINDING] }));

  const runs = await runChecks([loud, quiet], CONTEXT, 1);

  expect(runs.map((run) => run.output)).toEqual(["bad.ts", null]);
});

test("what a check that passes has to say reaches its run", async () => {
  const noted = check("T01", () => ({ status: "pass", message: "note" }));
  const quiet = check("T02", () => PASS);

  const runs = await runChecks([noted, quiet], CONTEXT, 1);

  expect(runs.map((run) => [run.status, run.message])).toEqual([
    ["pass", "note"],
    ["pass", null],
  ]);
});

test("only the checks of the level run", async () => {
  let calls = 0;
  const fromLevelOne = check(
    "T01",
    () => {
      calls += 1;
      return PASS;
    },
    { effects: [null, "block", "block", "block"] },
  );

  expect(await runChecks([fromLevelOne], CONTEXT, 0)).toEqual([]);
  expect(calls).toBe(0);

  const runs = await runChecks([fromLevelOne], CONTEXT, 1);

  expect(runs.map((run) => run.id)).toEqual(["T01"]);
  expect(calls).toBe(1);
});

test("a check the configuration declares not applicable does not run", async () => {
  const called: string[] = [];
  const checks = ["T01", "T02", "T03"].map((id) =>
    check(id, () => {
      called.push(id);
      return PASS;
    }),
  );
  // T02 is not an identifier the configuration file accepts: by hand.
  const config = defaultConfig();
  config.checks.notApplicable = ["T02"];

  const runs = await runChecks(checks, { ...CONTEXT, config }, 3);

  expect(runs.map((run) => run.id)).toEqual(["T01", "T03"]);
  expect(called).toEqual(["T01", "T03"]);
});

test("the effect comes from the check and the level", async () => {
  const failing = check(
    "T01",
    () => ({ status: "fail", findings: [FINDING] }),
    { effects: [null, "warn", "block", "block"] },
  );

  const atOne = await runChecks([failing], CONTEXT, 1);
  const atTwo = await runChecks([failing], CONTEXT, 2);

  expect([atOne[0]?.effect, atOne[0]?.findings[0]?.effect]).toEqual([
    "warn",
    "warn",
  ]);
  expect([atTwo[0]?.effect, atTwo[0]?.findings[0]?.effect]).toEqual([
    "block",
    "block",
  ]);
});

test("the checks run one at a time, in the order of the list", async () => {
  const events: string[] = [];
  const slow = (id: string): Check =>
    check(id, async () => {
      events.push(`${id} starts`);
      await wait(5);
      events.push(`${id} ends`);
      return PASS;
    });

  const runs = await runChecks([slow("T02"), slow("T01")], CONTEXT, 3);

  expect(events).toEqual(["T02 starts", "T02 ends", "T01 starts", "T01 ends"]);
  expect(runs.map((run) => run.id)).toEqual(["T02", "T01"]);
});

test("two checks with the same id are a programming error", async () => {
  let calls = 0;
  const counted = (effects: Check["effects"]): Check =>
    check(
      "C09",
      () => {
        calls += 1;
        return PASS;
      },
      { effects },
    );
  // The second one has no effect at the level: the whole list is looked at.
  const checks = [
    counted(["block", "block", "block", "block"]),
    counted([null, null, null, null]),
  ];

  await expect(runChecks(checks, CONTEXT, 0)).rejects.toThrow(
    "duplicate check id: C09",
  );
  expect(calls).toBe(0);
});

test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
  "a time limit of %s is a programming error",
  async (timeoutMs) => {
    let calls = 0;
    const first = check("T01", () => {
      calls += 1;
      return PASS;
    });
    const wrong = check("C09", () => PASS, { timeoutMs });

    await expect(runChecks([first, wrong], CONTEXT, 3)).rejects.toThrow(
      `invalid timeoutMs for C09: ${String(timeoutMs)}`,
    );
    await expect(
      runChecks([first], CONTEXT, 3, { defaultTimeoutMs: timeoutMs }),
    ).rejects.toThrow(`invalid defaultTimeoutMs: ${String(timeoutMs)}`);
    expect(calls).toBe(0);
  },
);

test("a check that does not declare a time limit has no such key", () => {
  expect("timeoutMs" in check("T01", () => PASS)).toBe(false);
});

test("the checks that run code of the change go last, and the runs keep the order of the list", async () => {
  const order: string[] = [];
  const noted = (id: string, rest: Partial<Check> = {}): Check =>
    check(
      id,
      () => {
        order.push(id);
        return PASS;
      },
      rest,
    );
  const checks = [
    noted("T04", { runsCode: true }),
    noted("T02"),
    noted("T03", { runsCode: true }),
    noted("T01"),
  ];

  const runs = await runChecks(checks, CONTEXT, 3);

  expect(order).toEqual(["T02", "T01", "T04", "T03"]);
  expect(runs.map(({ id }) => id)).toEqual(["T04", "T02", "T03", "T01"]);
});

test("a check without an effect at the level does not stop the ones after it", async () => {
  const skipped = { effects: [null, null, null, null] } as const;
  const checks = [
    check("T01", () => PASS, { ...skipped, runsCode: true }),
    check("T02", () => PASS, { runsCode: true }),
    check("T03", () => PASS, skipped),
    check("T04", () => PASS),
  ];
  const runs = await runChecks(checks, CONTEXT, 3);
  expect(runs.map(({ id }) => id)).toEqual(["T02", "T04"]);
});
