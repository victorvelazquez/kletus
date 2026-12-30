import { expect, test } from "vitest";
import type {
  CheckRun,
  CheckStatus,
  Effect,
  Finding,
} from "../src/core/checks/index.js";
import {
  buildReport,
  exitCode,
  EXIT,
  failureReport,
  renderJson,
  renderRiskJson,
  renderRiskText,
  renderText,
  riskReport,
} from "../src/core/report/index.js";
import type { Risk } from "../src/core/risk/index.js";
import {
  EXAMPLE_COMMIT,
  EXAMPLE_REPORT,
  EXAMPLE_RISK_REPORT,
} from "./helpers/report-example.ts";

const BASE = {
  ref: "upstream/main",
  commit: EXAMPLE_COMMIT,
  mergeBase: EXAMPLE_COMMIT,
};

const CODE: Risk = {
  level: 1,
  signals: [{ name: "code", level: 1, files: [] }],
};

const TWO_SIGNALS: Risk = {
  level: 2,
  signals: [
    { name: "change-too-large", level: 2, files: [] },
    { name: "unknown-file-type", level: 2, files: ["a.bin", "b.bin"] },
  ],
};

const EXAMPLE_JSON = `{
  "schema": 1,
  "command": "check",
  "only": null,
  "result": "blocked",
  "error": null,
  "base": {
    "ref": "upstream/main",
    "commit": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1",
    "mergeBase": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1"
  },
  "head": null,
  "config": "base",
  "risk": {
    "level": 2,
    "signals": [
      {
        "name": "change-too-large",
        "level": 2,
        "files": []
      }
    ]
  },
  "notApplicable": [],
  "checks": [
    {
      "id": "C09",
      "name": "change-size",
      "effect": "block",
      "status": "fail",
      "message": null,
      "output": null
    }
  ],
  "findings": [
    {
      "check": "C09",
      "effect": "block",
      "file": null,
      "line": null,
      "rule": "change-too-large",
      "message": "The change has 742 counted lines; the limit is 600.",
      "fix": "Split the change into smaller pull requests.",
      "patch": null
    }
  ]
}
`;

function finding(
  check: string,
  effect: Effect,
  rule: string,
  file: string | null,
  line: number | null,
): Finding {
  return {
    check,
    effect,
    file,
    line,
    rule,
    message: `Message of ${rule}.`,
    fix: `Fix of ${rule}.`,
    patch: null,
  };
}

function run(
  id: string,
  effect: Effect,
  status: CheckStatus,
  message: string | null = null,
  findings: Finding[] = [],
  output: string | null = null,
): CheckRun {
  if (status === "fail" && findings.length === 0) {
    findings = [finding(id, effect, "test-rule", null, null)];
  }
  return { id, name: `name-${id}`, effect, status, message, output, findings };
}

function report(runs: readonly CheckRun[]) {
  return buildReport({
    base: BASE,
    config: "base",
    risk: CODE,
    notApplicable: [],
    runs,
  });
}

// The runs that build the example report, as the runner returns them.
const EXAMPLE_RUNS: CheckRun[] = [
  {
    id: "C09",
    name: "change-size",
    effect: "block",
    status: "fail",
    message: null,
    output: null,
    findings: EXAMPLE_REPORT.findings,
  },
];

test.each<[string, CheckRun[], "pass" | "blocked" | "incomplete"]>([
  ["every check passes", [run("C01", "block", "pass")], "pass"],
  ["a blocking check fails", [run("C01", "block", "fail")], "blocked"],
  ["a warning check fails", [run("C01", "warn", "fail")], "pass"],
  [
    "an error and a failure",
    [run("C01", "block", "error", "boom"), run("C02", "block", "fail")],
    "incomplete",
  ],
  [
    "a failure and an error",
    [run("C01", "block", "fail"), run("C02", "block", "error", "boom")],
    "incomplete",
  ],
  [
    "a blocking check is not covered",
    [run("C01", "block", "not-covered", "no tool")],
    "incomplete",
  ],
  ["a warning check errors", [run("C01", "warn", "error", "boom")], "pass"],
  [
    "a warning check is not covered",
    [run("C01", "warn", "not-covered", "no tool")],
    "pass",
  ],
  [
    "a blocking failure and a warning error",
    [run("C01", "block", "fail"), run("C02", "warn", "error", "boom")],
    "blocked",
  ],
  ["there are no checks", [], "pass"],
])("the result when %s", (_name, runs, expected) => {
  expect(report(runs).result).toBe(expected);
});

test("the exit code tells pass, blocked and incomplete apart", () => {
  expect(exitCode(report([run("C01", "block", "pass")]))).toBe(0);
  expect(exitCode(report([run("C01", "block", "fail")]))).toBe(1);
  expect(exitCode(report([run("C01", "block", "error", "boom")]))).toBe(2);
  expect(exitCode(failureReport("git", ["not a repository"]))).toBe(2);
  expect(EXIT).toEqual({ pass: 0, blocked: 1, incomplete: 2, usage: 3 });
});

test("the report carries every check and the findings in their order", () => {
  const first = finding("C01", "warn", "rule-a", "src/a.ts", 1);
  const second = finding("C03", "block", "rule-b", null, null);
  const built = buildReport({
    base: BASE,
    config: "worktree",
    risk: TWO_SIGNALS,
    notApplicable: [],
    runs: [
      run("C01", "warn", "fail", null, [first]),
      run("C02", "block", "not-covered", "no tool"),
      run("C03", "block", "fail", null, [second]),
    ],
  });

  expect(built).toEqual({
    schema: 1,
    command: "check",
    only: null,
    result: "incomplete",
    error: null,
    base: BASE,
    head: null,
    config: "worktree",
    risk: TWO_SIGNALS,
    notApplicable: [],
    checks: [
      {
        id: "C01",
        name: "name-C01",
        effect: "warn",
        status: "fail",
        message: null,
        output: null,
      },
      {
        id: "C02",
        name: "name-C02",
        effect: "block",
        status: "not-covered",
        message: "no tool",
        output: null,
      },
      {
        id: "C03",
        name: "name-C03",
        effect: "block",
        status: "fail",
        message: null,
        output: null,
      },
    ],
    findings: [first, second],
  });
});

test("a command that could not start gives an incomplete report", () => {
  expect(failureReport("internal", ["first", "second"])).toEqual({
    schema: 1,
    command: "check",
    only: null,
    result: "incomplete",
    error: { kind: "internal", messages: ["first", "second"] },
    base: null,
    head: null,
    config: null,
    risk: null,
    notApplicable: [],
    checks: [],
    findings: [],
  });
  expect(failureReport("config", ["bad"], BASE).base).toEqual(BASE);
});

test("the report lists the checks declared not applicable, as the repository lists them", () => {
  // C99 names no check, and it is listed all the same.
  const declared = ["C05", "C99"];
  const built = buildReport({
    base: BASE,
    config: "base",
    risk: CODE,
    notApplicable: declared,
    runs: [run("C09", "block", "pass")],
  });
  declared.push("C01");

  expect(built.notApplicable).toEqual(["C05", "C99"]);
  expect(Object.keys(built).slice(8, 11)).toEqual([
    "risk",
    "notApplicable",
    "checks",
  ]);
  expect(built.result).toBe("pass");
});

test("the JSON output is the example report, key by key", () => {
  expect(renderJson(EXAMPLE_REPORT)).toBe(EXAMPLE_JSON);
  expect(JSON.parse(EXAMPLE_JSON)).toEqual(EXAMPLE_REPORT);
});

test("the JSON output of a built report has the keys in the order of the type", () => {
  // The base arrives with its keys in another order.
  const base = {
    mergeBase: EXAMPLE_COMMIT,
    commit: EXAMPLE_COMMIT,
    ref: "upstream/main",
  };
  // And so does the risk, down to each signal.
  const risk: Risk = {
    signals: [{ files: [], level: 2, name: "change-too-large" }],
    level: 2,
  };
  const built = buildReport({
    base,
    config: "base",
    risk,
    notApplicable: [],
    runs: EXAMPLE_RUNS,
  });

  expect(renderJson(built)).toBe(EXAMPLE_JSON);
  expect(renderJson(failureReport("git", ["boom"], base))).toContain(
    `"base": {\n    "ref": "upstream/main",\n    "commit"`,
  );
});

test("the JSON output lists the checks that were not covered", () => {
  const parsed = JSON.parse(
    renderJson(
      report([
        run("C06", "block", "not-covered", "no test command is declared"),
        run("C07", "block", "not-covered", "no test files are declared"),
      ]),
    ),
  ) as { checks: unknown };

  expect(parsed.checks).toEqual([
    {
      id: "C06",
      name: "name-C06",
      effect: "block",
      status: "not-covered",
      message: "no test command is declared",
      output: null,
    },
    {
      id: "C07",
      name: "name-C07",
      effect: "block",
      status: "not-covered",
      message: "no test files are declared",
      output: null,
    },
  ]);
});

test("the text output of the example report", () => {
  expect(renderText(EXAMPLE_REPORT)).toBe(
    [
      "kletus check: blocked",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Risk: level 2 (change-too-large)",
      "C09 change-size: fail",
      "",
      "C09 change-too-large",
      "  The change has 742 counted lines; the limit is 600.",
      "  Fix: Split the change into smaller pull requests.",
      "",
    ].join("\n"),
  );
});

test("the report carries the output of a check, and the text writes it after the findings", () => {
  const built = report([
    run("C02", "block", "fail", null, [], "bad.ts\n\n  worse.ts"),
    run("C09", "block", "pass"),
  ]);

  expect(built.checks).toEqual([
    {
      id: "C02",
      name: "name-C02",
      effect: "block",
      status: "fail",
      message: null,
      output: "bad.ts\n\n  worse.ts",
    },
    {
      id: "C09",
      name: "name-C09",
      effect: "block",
      status: "pass",
      message: null,
      output: null,
    },
  ]);
  expect(renderText(built)).toBe(
    [
      "kletus check: blocked",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Risk: level 1 (code)",
      "C02 name-C02: fail",
      "C09 name-C09: pass",
      "",
      "C02 test-rule",
      "  Message of test-rule.",
      "  Fix: Fix of test-rule.",
      "",
      "C02 name-C02 output:",
      "  bad.ts",
      "  ",
      "    worse.ts",
      "",
    ].join("\n"),
  );
});

test("the text writes one block per output, in the order of the checks", () => {
  const built = report([
    run("C02", "block", "pass"),
    run("C04", "block", "fail", null, [], "a.js"),
    run("C05", "block", "pass"),
    run("C06", "warn", "fail", null, [], "b.ts\nc.ts"),
  ]);

  expect(renderText(built)).toBe(
    [
      "kletus check: blocked",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Risk: level 1 (code)",
      "C02 name-C02: pass",
      "C04 name-C04: fail",
      "C05 name-C05: pass",
      "C06 name-C06: fail (warning)",
      "",
      "C04 test-rule",
      "  Message of test-rule.",
      "  Fix: Fix of test-rule.",
      "",
      "C06 test-rule",
      "  Message of test-rule.",
      "  Fix: Fix of test-rule.",
      "",
      "C04 name-C04 output:",
      "  a.js",
      "",
      "C06 name-C06 output:",
      "  b.ts",
      "  c.ts",
      "",
    ].join("\n"),
  );
});

test("the text output of a command that could not start", () => {
  const base = { ref: "main", commit: EXAMPLE_COMMIT, mergeBase: "" };
  const failed = failureReport(
    "config",
    ["kletus.json at main: limits.changedLine: unknown key"],
    base,
  );

  expect(renderText(failed)).toBe(
    [
      "kletus check: incomplete",
      "Error (config): kletus.json at main: limits.changedLine: unknown key",
      "Base: main (3f2a9c1)",
      "",
    ].join("\n"),
  );
});

test("the text output of the gate names the command and the commit", () => {
  const gate = buildReport({
    command: "gate",
    base: BASE,
    head: "9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a39281706",
    config: "base",
    risk: CODE,
    notApplicable: [],
    runs: [],
  });

  expect(renderText(gate)).toBe(
    [
      "kletus gate: pass",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Commit: 9d8c7b6",
      "Risk: level 1 (code)",
      "",
    ].join("\n"),
  );
  expect(renderText(failureReport("git", ["first"], undefined, "gate"))).toBe(
    "kletus gate: incomplete\nError (git): first\n",
  );
});

test("the text output shows one line per error message, and no base without one", () => {
  expect(renderText(failureReport("git", ["first", "second"]))).toBe(
    "kletus check: incomplete\nError (git): first\nError (git): second\n",
  );
});

test("the text output lists the checks that were not covered, with their reason", () => {
  const text = renderText(
    report([
      run("C05", "block", "pass"),
      run("C06", "block", "not-covered", "no test command is declared"),
      run("C07", "warn", "not-covered", "no test files are declared"),
    ]),
  );

  expect(text).toBe(
    [
      "kletus check: incomplete",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Risk: level 1 (code)",
      "C05 name-C05: pass",
      "C06 name-C06: not-covered - no test command is declared",
      "C07 name-C07: not-covered (warning) - no test files are declared",
      "Not covered: C06, C07",
      "",
    ].join("\n"),
  );
});

test("the text output lists the checks declared not applicable, after the ones not covered", () => {
  const built = buildReport({
    base: BASE,
    config: "base",
    risk: CODE,
    notApplicable: ["C05", "C99"],
    runs: [
      run("C06", "block", "not-covered", "no test command is declared"),
      run("C09", "block", "fail"),
    ],
  });

  expect(renderText(built)).toBe(
    [
      "kletus check: incomplete",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "Risk: level 1 (code)",
      "C06 name-C06: not-covered - no test command is declared",
      "C09 name-C09: fail",
      "Not covered: C06",
      "Not applicable: C05, C99",
      "",
      "C09 test-rule",
      "  Message of test-rule.",
      "  Fix: Fix of test-rule.",
      "",
    ].join("\n"),
  );
});

test("the text output shows errors, warnings and where each finding is", () => {
  const built = buildReport({
    base: BASE,
    config: "worktree",
    risk: TWO_SIGNALS,
    notApplicable: [],
    runs: [
      run("C04", "warn", "fail", null, [
        finding("C04", "warn", "no-console", "src/a.ts", 12),
        finding("C04", "warn", "no-debugger", "src/b.ts", null),
        finding("C04", "warn", "no-todo", null, 7),
      ]),
      run("C05", "block", "error", "timed out after 60000 ms"),
    ],
  });

  expect(renderText(built)).toBe(
    [
      "kletus check: incomplete",
      "Base: upstream/main (3f2a9c1), configuration from the working tree",
      "Risk: level 2 (change-too-large, unknown-file-type)",
      "C04 name-C04: fail (warning)",
      "C05 name-C05: error - timed out after 60000 ms",
      "",
      "C04 no-console src/a.ts:12",
      "  Message of no-console.",
      "  Fix: Fix of no-console.",
      "",
      "C04 no-debugger src/b.ts",
      "  Message of no-debugger.",
      "  Fix: Fix of no-debugger.",
      "",
      "C04 no-todo",
      "  Message of no-todo.",
      "  Fix: Fix of no-todo.",
      "",
    ].join("\n"),
  );
});

const EXAMPLE_RISK_JSON = `{
  "schema": 1,
  "command": "risk",
  "error": null,
  "base": {
    "ref": "upstream/main",
    "commit": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1",
    "mergeBase": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1"
  },
  "config": "base",
  "risk": {
    "level": 2,
    "signals": [
      {
        "name": "dependency-change",
        "level": 2,
        "files": [
          "package-lock.json",
          "package.json"
        ]
      }
    ]
  }
}
`;

test("the JSON output of risk is the example result, key by key", () => {
  expect(renderRiskJson(EXAMPLE_RISK_REPORT)).toBe(EXAMPLE_RISK_JSON);
  expect(JSON.parse(EXAMPLE_RISK_JSON)).toEqual(EXAMPLE_RISK_REPORT);
});

test("the result of risk is the report without its verdict, in the order of the type", () => {
  const built = buildReport({
    base: BASE,
    config: "base",
    risk: EXAMPLE_RISK_REPORT.risk ?? CODE,
    notApplicable: [],
    runs: [run("C09", "block", "fail")],
  });

  expect(renderRiskJson(riskReport(built))).toBe(EXAMPLE_RISK_JSON);
});

test("the text output of risk for the example result", () => {
  expect(renderRiskText(EXAMPLE_RISK_REPORT)).toBe(
    [
      "kletus risk: level 2",
      "Base: upstream/main (3f2a9c1), configuration from the base branch",
      "dependency-change",
      "  package-lock.json",
      "  package.json",
      "",
    ].join("\n"),
  );
});

test("the text output of risk has one line per signal, with or without files", () => {
  const built = buildReport({
    base: BASE,
    config: "worktree",
    risk: TWO_SIGNALS,
    notApplicable: [],
    runs: [],
  });

  expect(renderRiskText(riskReport(built))).toBe(
    [
      "kletus risk: level 2",
      "Base: upstream/main (3f2a9c1), configuration from the working tree",
      "change-too-large",
      "unknown-file-type",
      "  a.bin",
      "  b.bin",
      "",
    ].join("\n"),
  );
});

test("the text output of a risk command that could not start", () => {
  expect(
    renderRiskText(riskReport(failureReport("git", ["first", "second"]))),
  ).toBe("kletus risk: incomplete\nError (git): first\nError (git): second\n");
});

test("the text output of a risk command that stopped after the base", () => {
  const base = { ref: "main", commit: EXAMPLE_COMMIT, mergeBase: "" };
  const failed = riskReport(
    failureReport(
      "config",
      ["kletus.json at main: risk.level4: unknown key"],
      base,
    ),
  );

  expect(failed).toEqual({
    schema: 1,
    command: "risk",
    error: {
      kind: "config",
      messages: ["kletus.json at main: risk.level4: unknown key"],
    },
    base,
    config: null,
    risk: null,
  });
  expect(renderRiskText(failed)).toBe(
    [
      "kletus risk: incomplete",
      "Error (config): kletus.json at main: risk.level4: unknown key",
      "Base: main (3f2a9c1)",
      "",
    ].join("\n"),
  );
});
