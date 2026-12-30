import { expect, test } from "vitest";
import { CHECKS, GATE_CHECKS } from "../src/core/checks/index.js";

test("the real checks, in the order of the report", () => {
  expect(CHECKS.map((check) => check.id)).toEqual([
    "C01",
    "C02",
    "C03",
    "C04",
    "C05",
    "C06",
    "C07",
    "C08",
    "C09",
    "C10",
    "C26",
    "C27",
  ]);
});

test("the gate runs the same checks, and the ones that take longer", () => {
  expect(GATE_CHECKS.map((check) => check.id)).toEqual([
    "C01",
    "C02",
    "C03",
    "C04",
    "C05",
    "C06",
    "C07",
    "C08",
    "C09",
    "C10",
    "C13",
    "C14",
    "C15",
    "C26",
    "C27",
  ]);
  expect(
    GATE_CHECKS.filter((check) => !["C13", "C14", "C15"].includes(check.id)),
  ).toEqual(CHECKS);
});

test("the checks that run a command of the repository say so", () => {
  const runners = GATE_CHECKS.filter((check) => check.runsCode === true);
  expect(runners.map((check) => check.id)).toEqual([
    "C02",
    "C04",
    "C05",
    "C06",
    "C13",
    "C14",
    "C15",
  ]);
});
