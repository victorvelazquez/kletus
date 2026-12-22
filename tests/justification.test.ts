import { afterEach, expect, test, vi } from "vitest";
import {
  findJustification,
  justified,
  utcToday,
} from "../src/core/checks/index.js";
import { EXCEPTION_TAG, justification } from "./helpers/markers.ts";

const REASON = "the types of the library are wrong";
const WRITTEN = justification("ana", "2027-03-31", REASON);
const FOUND = { author: "ana", expires: "2027-03-31", reason: REASON };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("a justification has an author, a last day and a reason", () => {
  expect(findJustification(`// ${WRITTEN}`)).toEqual(FOUND);
});

test.each([
  `# ${WRITTEN}`,
  `/* ${WRITTEN} */`,
  `/* ${WRITTEN}*/ \t`,
  `<!-- ${WRITTEN} -->`,
  `const a = 1; // ${WRITTEN}  `,
])("it holds in any comment: %j", (line) => {
  expect(findJustification(line)).toEqual(FOUND);
});

test("only the end of the comment leaves the reason", () => {
  expect(
    findJustification(`${EXCEPTION_TAG}(ana, 2027-03-31): a */ b --> c`),
  ).toEqual({ ...FOUND, reason: "a */ b --> c" });
  expect(
    findJustification(`${EXCEPTION_TAG}(ana, 2027-03-31): a --> */`),
  ).toEqual({ ...FOUND, reason: "a -->" });
});

test("the blanks inside do not matter", () => {
  expect(
    findJustification(`${EXCEPTION_TAG}( ana ,2027-03-31 ):the reason`),
  ).toEqual({ ...FOUND, reason: "the reason" });
  expect(
    findJustification(`${EXCEPTION_TAG}(ana b,\t2027-03-31)\t:\tthe reason`),
  ).toEqual({ author: "ana b", expires: "2027-03-31", reason: "the reason" });
});

test("a line without the tag carries no justification", () => {
  expect(findJustification("// exception(ana, 2027-03-31): a")).toBeNull();
  expect(findJustification("")).toBeNull();
});

test.each([
  ["no author", "(, 2027-03-31): a"],
  ["an author of blanks", "(  , 2027-03-31): a"],
  ["no date", "(ana): a"],
  ["a day the month does not have", "(ana, 2027-02-30): a"],
  ["a day past the end of a short month", "(ana, 2027-04-31): a"],
  ["the 29th of February of a common year", "(ana, 2027-02-29): a"],
  ["day zero", "(ana, 2027-03-00): a"],
  ["month zero", "(ana, 2027-00-10): a"],
  ["month thirteen", "(ana, 2027-13-01): a"],
  ["a year of two digits written with four", "(ana, 0099-12-31): a"],
  ["a short date", "(ana, 27-3-31): a"],
  ["a date with something after it", "(ana, 2027-03-31 x): a"],
  ["no reason", "(ana, 2027-03-31):"],
  ["a reason of blanks", "(ana, 2027-03-31):  \t"],
  ["only the end of a comment as the reason", "(ana, 2027-03-31): */"],
  ["only the end of a markup comment as the reason", "(ana, 2027-03-31): -->"],
  ["a line separator in the reason", "(ana, 2027-03-31): a\u2028b"],
  ["no colon", "(ana, 2027-03-31) a"],
  ["no parentheses", " ana, 2027-03-31: a"],
  ["a parenthesis in the author", "(ana (b), 2027-03-31): a"],
])("a justification with %s is not valid", (_title, rest) => {
  expect(findJustification(`// ${EXCEPTION_TAG}${rest}`)).toBe("invalid");
});

test("a line of more than 1,000 characters is not read", () => {
  const padded = (length: number, end: string): string =>
    " ".repeat(length - end.length) + end;

  expect(findJustification(padded(1000, `// ${WRITTEN}`))).toEqual(FOUND);
  expect(findJustification(padded(1001, `// ${WRITTEN}`))).toBe("invalid");
  expect(findJustification(padded(1001, "const a = 1;"))).toBeNull();
});

test("the 29th of February of a leap year is a date", () => {
  expect(findJustification(`${EXCEPTION_TAG}(ana, 2028-02-29): a`)).toEqual({
    author: "ana",
    expires: "2028-02-29",
    reason: "a",
  });
});

test("a line is justified on itself or on the line above", () => {
  const lines = ["a", "b", "c", `// ${WRITTEN}`, "e", "f"];
  expect(justified(lines, 4, "2027-01-01")).toEqual({ state: "valid" });
  expect(justified(lines, 5, "2027-01-01")).toEqual({ state: "valid" });
  expect(justified(lines, 6, "2027-01-01")).toEqual({ state: "none" });
  expect(justified(lines, 3, "2027-01-01")).toEqual({ state: "none" });
});

test("the first line has no line above", () => {
  expect(justified(["a", `// ${WRITTEN}`], 1, "2027-01-01")).toEqual({
    state: "none",
  });
  expect(justified([`a // ${WRITTEN}`], 1, "2027-01-01")).toEqual({
    state: "valid",
  });
});

test("the line itself decides before the line above", () => {
  const expired = justification("ana", "2026-12-31", "a");
  const broken = `${EXCEPTION_TAG}(ana): a`;
  expect(
    justified(["a", `// ${WRITTEN}`, `b // ${expired}`], 3, "2027-01-01"),
  ).toEqual({ state: "expired", expires: "2026-12-31" });
  expect(
    justified(["a", `// ${WRITTEN}`, `b // ${broken}`], 3, "2027-01-01"),
  ).toEqual({ state: "invalid" });
  expect(
    justified(["a", `// ${expired}`, `b // ${WRITTEN}`], 3, "2027-01-01"),
  ).toEqual({ state: "valid" });
});

test("a badly written justification on the line above is not valid", () => {
  expect(
    justified(["a", `// ${EXCEPTION_TAG}(ana): a`, "b"], 3, "2027-01-01"),
  ).toEqual({ state: "invalid" });
});

test.each([
  ["2027-03-30", { state: "valid" }],
  ["2027-03-31", { state: "valid" }],
  ["2027-04-01", { state: "expired", expires: "2027-03-31" }],
  ["2028-01-01", { state: "expired", expires: "2027-03-31" }],
])("on %s, one that holds until 2027-03-31 is %j", (today, expected) => {
  expect(justified([`a // ${WRITTEN}`], 1, today)).toEqual(expected);
});

test("today is the day in UTC, not the local one", () => {
  // At noon in UTC, the islands fourteen hours ahead are in the next day.
  vi.stubEnv("TZ", "Pacific/Kiritimati");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-03-31T12:00:00Z"));
  expect(new Date().getDate()).toBe(1);
  expect(utcToday()).toBe("2027-03-31");
});
