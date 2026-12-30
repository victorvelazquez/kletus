import type { Report, RiskReport } from "../../src/core/report/index.js";

export const EXAMPLE_COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";

/** The report the documentation shows: a change that is over the size limit. */
export const EXAMPLE_REPORT: Report = {
  schema: 1,
  command: "check",
  only: null,
  result: "blocked",
  error: null,
  base: {
    ref: "upstream/main",
    commit: EXAMPLE_COMMIT,
    mergeBase: EXAMPLE_COMMIT,
  },
  head: null,
  config: "base",
  risk: {
    level: 2,
    signals: [{ name: "change-too-large", level: 2, files: [] }],
  },
  notApplicable: [],
  checks: [
    {
      id: "C09",
      name: "change-size",
      effect: "block",
      status: "fail",
      message: null,
      output: null,
    },
  ],
  findings: [
    {
      check: "C09",
      effect: "block",
      file: null,
      line: null,
      rule: "change-too-large",
      message: "The change has 742 counted lines; the limit is 600.",
      fix: "Split the change into smaller pull requests.",
      patch: null,
    },
  ],
};

/** The result the documentation shows: a change to the dependencies. */
export const EXAMPLE_RISK_REPORT: RiskReport = {
  schema: 1,
  command: "risk",
  error: null,
  base: EXAMPLE_REPORT.base,
  config: "base",
  risk: {
    level: 2,
    signals: [
      {
        name: "dependency-change",
        level: 2,
        files: ["package-lock.json", "package.json"],
      },
    ],
  },
};
