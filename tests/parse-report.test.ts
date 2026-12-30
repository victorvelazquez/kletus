import { expect, test } from "vitest";
import {
  failureReport,
  type Half,
  MAX_REPORT,
  parseReport,
  renderJson,
  type Report,
} from "../src/core/report/index.js";
import { SIGNALS, type SignalName } from "../src/core/risk/index.js";
import { EXAMPLE_COMMIT, EXAMPLE_REPORT } from "./helpers/report-example.ts";

const BASE = {
  ref: "main",
  commit: EXAMPLE_COMMIT,
  mergeBase: "b".repeat(40),
};

type Entry = Report["checks"][number];
type Finding = Report["findings"][number];

const check = (
  id: string,
  status: Entry["status"],
  more: Partial<Entry> = {},
): Entry => ({
  id,
  name: "a-name",
  effect: "block",
  status,
  message: null,
  output: null,
  ...more,
});

const finding = (id: string, more: Partial<Finding> = {}): Finding => ({
  check: id,
  effect: "block",
  file: null,
  line: null,
  rule: "a-rule",
  message: "It failed.",
  fix: "Fix it.",
  patch: null,
  ...more,
});

/** Every status, and every field that can be null both ways. */
const RUN: Report = {
  schema: 1,
  command: "gate",
  only: "run",
  result: "incomplete",
  error: null,
  base: BASE,
  head: "c".repeat(40),
  config: "base",
  risk: {
    level: 2,
    signals: [
      { name: "change-too-large", level: 2, files: [] },
      { name: "unknown-file-type", level: 2, files: ["a.bin", "b.bin"] },
    ],
  },
  notApplicable: ["C03", "C14"],
  checks: [
    check("C02", "pass"),
    check("C04", "fail", { output: "bad" }),
    check("C05", "error", { message: "gone" }),
    check("C06", "not-covered", { message: "no command" }),
    check("C13", "pass", { effect: "warn", message: "a note" }),
    check("C15", "fail"),
  ],
  findings: [
    finding("C04"),
    finding("C15", { effect: "warn", file: "a.ts", line: 7, patch: "a diff" }),
    finding("C04", { file: "b.ts" }),
  ],
};
const FAILED = failureReport("git", ["one", "two"], BASE, "gate", "run");

type Path = (string | number)[];

/** The text of a report with one field changed, or taken out. */
function damage(report: Report, path: Path, value?: unknown): string {
  const copy: unknown = structuredClone(report);
  let place = copy as Record<string | number, unknown>;
  for (const step of path.slice(0, -1)) {
    place = place[step] as Record<string | number, unknown>;
  }
  // JSON leaves out a field that is undefined.
  place[path.at(-1) ?? ""] = value;
  return JSON.stringify(copy);
}

function problemOf(source: string, half: Half = "run"): string {
  const parsed = parseReport(source, half);
  return parsed.ok ? "none" : parsed.problem;
}

const cannot = (why: string, half: Half = "run"): string =>
  `The report of the half "${half}" cannot be used: ${why}.`;

test.each<[string, Report]>([
  ["that ran its checks", RUN],
  ["without checks", { ...RUN, result: "pass", checks: [], findings: [] }],
  ["of the other half", { ...RUN, only: "read", result: "blocked" }],
  ["that could not start", FAILED],
  [
    "of the other half that could not start",
    failureReport("internal", ["one"], BASE, "gate", "read"),
  ],
  [
    "that could not start without a base",
    failureReport("config", ["one"], undefined, "gate", "run"),
  ],
])("a report %s is the same after it is read", (_name, report) => {
  const parsed = parseReport(renderJson(report), report.only ?? "run");
  // As text, so that the order of the keys counts too.
  expect(parsed.ok && renderJson(parsed.report)).toBe(renderJson(report));
});

test.each([
  ...([0, 1, 2, 3] as const).map((level) => ["code", level] as const),
  ...Object.keys(SIGNALS).map((name) => [name as SignalName, 2] as const),
])("the signal %s at level %i is the same after it is read", (name, level) => {
  const risk = { level, signals: [{ name, level, files: [] }] };
  const report = { ...RUN, risk };
  expect(parseReport(renderJson(report), "run")).toEqual({ ok: true, report });
});

test.each(["pass", "blocked"])(
  "a report that could not start is incomplete, also when it says %s",
  (result) => {
    const parsed = parseReport(damage(FAILED, ["result"], result), "run");
    expect(parsed).toEqual({ ok: true, report: FAILED });
  },
);

test("an error that is not about the text is not hidden", () => {
  expect(() => parseReport(null as never, "run")).toThrow(TypeError);
});

const INVALID: [string, Path, unknown?][] = [
  ["schema", ["schema"]],
  ["schema", ["schema"], 2],
  ["schema", ["schema"], "1"],
  ["command", ["command"]],
  ["command", ["command"], "check"],
  ["only", ["only"]],
  ["only", ["only"], null],
  ["only", ["only"], "read"],
  ["result", ["result"]],
  ["result", ["result"], "good"],
  ["error", ["error"]],
  ["error", ["error"], "text"],
  ["error", ["error"], []],
  ["base", ["base"]],
  ["base", ["base"], null],
  ["base", ["base"], "main"],
  ["base.ref", ["base", "ref"], 1],
  ["base.commit", ["base", "commit"], 1],
  ["base.mergeBase", ["base", "mergeBase"], null],
  ["head", ["head"]],
  ["head", ["head"], null],
  ["config", ["config"]],
  ["config", ["config"], null],
  ["config", ["config"], "worktree"],
  ["risk", ["risk"]],
  ["risk", ["risk"], null],
  ["risk.level", ["risk", "level"], 4],
  ["risk.level", ["risk", "level"], "2"],
  ["risk.signals", ["risk", "signals"], {}],
  ["risk.signals[1]", ["risk", "signals", 1], "code"],
  ["risk.signals[1].name", ["risk", "signals", 1, "name"], "toString"],
  ["risk.signals[1].level", ["risk", "signals", 1, "level"], -1],
  ["risk.signals[1].files", ["risk", "signals", 1, "files"], "a.bin"],
  ["risk.signals[1].files[1]", ["risk", "signals", 1, "files", 1], 1],
  ["notApplicable", ["notApplicable"]],
  ["notApplicable", ["notApplicable"], "C04"],
  ["notApplicable[1]", ["notApplicable", 1], ["C14"]],
  ["checks", ["checks"]],
  ["checks", ["checks"], {}],
  ["checks[1]", ["checks", 1], []],
  ["checks[1].id", ["checks", 1, "id"], ["C04"]],
  ["checks[1].name", ["checks", 1, "name"], 1],
  ["checks[1].effect", ["checks", 1, "effect"], "none"],
  ["checks[1].status", ["checks", 1, "status"], "FAIL"],
  ["checks[1].status", ["checks", 1, "status"], ["fail"]],
  ["checks[1].message", ["checks", 1, "message"]],
  ["checks[1].message", ["checks", 1, "message"], 1],
  ["checks[1].output", ["checks", 1, "output"], {}],
  ["findings", ["findings"]],
  ["findings", ["findings"], null],
  ["findings[1]", ["findings", 1], "text"],
  ["findings[1].check", ["findings", 1, "check"], null],
  ["findings[1].effect", ["findings", 1, "effect"], "none"],
  ["findings[1].file", ["findings", 1, "file"], 1],
  ["findings[1].line", ["findings", 1, "line"], 1.5],
  ["findings[1].line", ["findings", 1, "line"], "7"],
  ["findings[1].rule", ["findings", 1, "rule"], null],
  ["findings[1].message", ["findings", 1, "message"], null],
  ["findings[1].fix", ["findings", 1, "fix"], null],
  ["findings[1].patch", ["findings", 1, "patch"], 1],
  // One of a check that this half did not run, such as one that reads.
  ["findings[1].check", ["findings", 1, "check"], "C07"],
];

test.each(INVALID)("a report with a bad %s: %j %j", (where, path, value) => {
  expect(problemOf(damage(RUN, path, value))).toBe(
    cannot(`${where} is not valid`),
  );
});

const INVALID_FAILURE: [string, Path, unknown?][] = [
  ["error.kind", ["error", "kind"], "other"],
  ["error.messages", ["error", "messages"], "one"],
  ["error.messages[1]", ["error", "messages", 1], null],
  ["base", ["base"]],
  ["base.commit", ["base", "commit"], 1],
  ["head", ["head"], "c"],
  ["config", ["config"], "base"],
  ["risk", ["risk"], RUN.risk],
  ["notApplicable", ["notApplicable"], ["C03"]],
  ["checks", ["checks"], RUN.checks],
  ["findings", ["findings"], RUN.findings],
  ["findings", ["findings"], ""],
];

test.each(INVALID_FAILURE)(
  "a report that could not start with a bad %s: %j %j",
  (where, path, value) => {
    expect(problemOf(damage(FAILED, path, value))).toBe(
      cannot(`${where} is not valid`),
    );
  },
);

test("a text that is not a report says why", () => {
  expect(problemOf("")).toBe(cannot("it is not JSON"));
  expect(problemOf("pass")).toBe(cannot("it is not JSON"));
  expect(problemOf(`${renderJson(RUN)}{}`)).toBe(cannot("it is not JSON"));
  for (const source of ["null", "[]", '"pass"']) {
    expect(problemOf(source)).toBe(cannot("the report is not valid"));
  }
  expect(problemOf(renderJson(EXAMPLE_REPORT))).toBe(
    cannot("command is not valid"),
  );
});

test("a half is not read as the other one", () => {
  const read = renderJson({ ...RUN, only: "read" });
  expect(problemOf(read, "read")).toBe("none");
  expect(problemOf(read, "run")).toBe(cannot("only is not valid"));
  expect(problemOf(renderJson(RUN), "read")).toBe(
    cannot("only is not valid", "read"),
  );
});

test("a field is not taken from the prototype", () => {
  const source = renderJson(RUN).replace(
    '"head":',
    '"__proto__": { "head": "x" }, "other":',
  );
  expect(problemOf(source)).toBe(cannot("head is not valid"));
  const prototype = Object.prototype as { head?: string };
  prototype.head = "x";
  try {
    expect(problemOf(source)).toBe(cannot("head is not valid"));
  } finally {
    delete prototype.head;
  }
});

test("a field that a report does not have is left out", () => {
  const parsed = parseReport(damage(RUN, ["checks", 0, "extra"], 1), "run");
  expect(parsed).toEqual({ ok: true, report: RUN });
});

test("a check twice is not a report, also in place of another", () => {
  const [first, ...others] = RUN.checks;
  for (const checks of [
    [first, ...others, first],
    [first, first, ...others.slice(1)],
  ]) {
    expect(
      problemOf(damage({ ...RUN, findings: [] }, ["checks"], checks)),
    ).toBe(cannot("checks has the same check twice"));
  }
});

const CONTRADICTIONS: [string, number, Entry][] = [
  ["fails without findings", 0, check("C02", "fail")],
  ["fails with a message", 1, check("C04", "fail", { message: "x" })],
  ["passes with findings", 1, check("C04", "pass")],
  ["is an error with findings", 1, check("C04", "error", { message: "x" })],
  ["passes with an output", 0, check("C02", "pass", { output: "" })],
  ["is an error without a message", 2, check("C05", "error")],
  ["is not covered without a message", 3, check("C06", "not-covered")],
  ["passes with findings, the last of the list,", 5, check("C15", "pass")],
];

test.each(CONTRADICTIONS)(
  "a check that %s is not a report",
  (_name, index, entry) => {
    expect(problemOf(damage(RUN, ["checks", index], entry))).toBe(
      cannot(`checks[${String(index)}] contradicts itself`),
    );
  },
);

test("a well-formed lie is still a report", () => {
  const parsed = parseReport(damage(RUN, ["result"], "pass"), "run");
  expect(parsed).toEqual({ ok: true, report: { ...RUN, result: "pass" } });
});

test("a text over the limit is not read", () => {
  const padded = renderJson(RUN).padEnd(MAX_REPORT, " ");
  expect(MAX_REPORT).toBe(5_000_000);
  expect(problemOf(padded)).toBe("none");
  expect(problemOf(`${padded} `)).toBe(cannot("it is too long"));
});
