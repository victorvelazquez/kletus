import { expect, test } from "vitest";
import type { Report } from "../src/core/report/index.js";
import {
  finalState,
  type FinalState,
  type Pull,
  statusContext,
} from "../src/github/index.js";
import { EXAMPLE_REPORT } from "./helpers/report-example.ts";

const JUDGED: Pull = {
  number: 7,
  head: "a".repeat(40),
  base: "main",
  branch: "feat-y",
  title: "feat(x): y",
};
const CHANGED: Pull = {
  number: 7,
  head: "b".repeat(40),
  base: "staging",
  branch: "feat-z",
  title: "bad",
};
const PASS: Report = { ...EXAMPLE_REPORT, result: "pass" };
const SUCCESS = { state: "success", description: "The change passes" };
const failed = (description: string): FinalState => ({
  state: "error",
  description,
});

test("the name of the status has the base", () => {
  expect(statusContext("main")).toBe("kletus/main");
  expect(statusContext("release/1")).toBe("kletus/release/1");
});

test.each([
  ["pass", SUCCESS],
  ["blocked", { state: "failure", description: "The change does not pass" }],
  ["incomplete", failed("The gate could not look at everything")],
] as const)("the state of %s", (result, state) => {
  const report: Report = { ...PASS, result };
  expect(finalState(report, JUDGED, { ...JUDGED }, [JUDGED])).toEqual(state);
});

test.each([
  ["head", "last commit"],
  ["base", "base branch"],
  ["branch", "branch"],
  ["title", "title"],
] as const)("a pass with another %s is an error", (field, name) => {
  const current = { ...JUDGED, [field]: CHANGED[field] };
  expect(finalState(PASS, JUDGED, current, [JUDGED])).toEqual(
    failed(`The pull request changed while it was judged: ${name}`),
  );
});

test("it says everything that changed", () => {
  expect(finalState(PASS, JUDGED, CHANGED, [JUDGED])).toEqual(
    failed(
      "The pull request changed while it was judged: last commit, base branch, branch, title",
    ),
  );
});

test("another open pull request with the same commit and base stops a pass", () => {
  const twin = { ...CHANGED, number: 8, head: JUDGED.head, base: JUDGED.base };
  for (const open of [
    [twin, JUDGED],
    [JUDGED, twin],
  ]) {
    expect(finalState(PASS, JUDGED, JUDGED, open)).toEqual(
      failed("Pull request 8 has the same commit and base: close one"),
    );
  }
  for (const other of [
    { ...twin, base: "staging" },
    { ...twin, head: CHANGED.head },
  ]) {
    expect(finalState(PASS, JUDGED, JUDGED, [other, JUDGED])).toEqual(SUCCESS);
  }
});

test("a pull request that is not among the open ones does not pass", () => {
  for (const open of [[], [{ ...JUDGED, number: 8 }]]) {
    expect(finalState(PASS, JUDGED, JUDGED, open)).toEqual(
      failed("The pull request is not in the list of the open ones"),
    );
  }
});

test("a blocked change does not need anything read again", () => {
  const blocked: Report = { ...PASS, result: "blocked" };
  for (const [current, open] of [
    [null, null],
    [CHANGED, []],
  ] as const) {
    expect(finalState(blocked, JUDGED, current, open).state).toBe("failure");
  }
});

test("what could not be read again is not a pass", () => {
  for (const [current, open] of [
    [null, [JUDGED]],
    [JUDGED, null],
  ] as const) {
    expect(finalState(PASS, JUDGED, current, open)).toEqual(
      failed("The pull request could not be read again"),
    );
  }
});
