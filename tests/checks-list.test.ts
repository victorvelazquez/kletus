import { expect, test } from "vitest";
import { CHECKS } from "../src/core/checks/index.js";

test("the real checks, in the order they run", () => {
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
