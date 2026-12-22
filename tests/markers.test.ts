import { expect, test } from "vitest";
import {
  codeMarkers,
  commentMarkers,
  countMarkers,
  isCommentLine,
  wordMarkers,
} from "../src/core/checks/index.js";
import {
  skipMarker,
  suppressionMarker,
  typeCastMarker,
} from "./helpers/markers.ts";

const SKIP = skipMarker();
const DISABLE = suppressionMarker();
const CAST = typeCastMarker();

test.each([
  ['it("a", () => {})', true],
  ["  it(", true],
  ["\tit(", true],
  ["(it(", true],
  ["submit(", false],
  ["_it(", false],
  ["$it(", false],
  ["9it(", false],
  ["Zit(", false],
  ["x.it(", false],
  ["x-it(", true],
  ["éit(", true],
  ["it (", false],
  ["submit(a); it(b)", true],
])("a marker that starts with a letter, in %j: %j", (line, counts) => {
  expect(wordMarkers(line, ["it("])).toEqual(counts ? ["it("] : []);
});

test("a marker that does not start like a word counts anywhere", () => {
  expect(wordMarkers(`it${SKIP}"a")`, [SKIP])).toEqual([SKIP]);
  expect(wordMarkers(`x${SKIP}`, [SKIP])).toEqual([SKIP]);
  expect(wordMarkers("a@b", ["@b"])).toEqual(["@b"]);
});

test("the markers come in the order of the list, without repeats", () => {
  expect(
    wordMarkers('it("a"); test("b")', ["test(", "it(", "test(", "each("]),
  ).toEqual(["test(", "it("]);
});

test.each([
  [`// ${DISABLE}-next-line`, true],
  [`//${DISABLE}`, true],
  [`/*\t${DISABLE} */`, true],
  [`/** ${DISABLE} */`, true],
  [`x = 1; // ${DISABLE}-line`, true],
  [`# ${DISABLE}`, true],
  [`-- ${DISABLE}`, true],
  [`<!-- ${DISABLE} -->`, true],
  [`"${DISABLE}",`, false],
  [`// see ${DISABLE}`, false],
  [`/ ${DISABLE}`, false],
  [`- ${DISABLE}`, false],
  [`<!- ${DISABLE}`, false],
  [`//\u00a0${DISABLE}`, false],
  [`// see ${DISABLE} // ${DISABLE}`, true],
])("a marker of a comment, in %j: %j", (line, counts) => {
  expect(commentMarkers(line, [DISABLE])).toEqual(counts ? [DISABLE] : []);
});

test.each([
  [`${DISABLE} no-console */`, true],
  [`  \t${DISABLE} */`, true],
  [` * ${DISABLE}`, true],
  [`*${DISABLE}`, true],
  [`\t** ${DISABLE} */`, true],
  [`x * ${DISABLE}`, false],
  [`* x ${DISABLE}`, false],
  [`x ${DISABLE}`, false],
  [`\u00a0${DISABLE}`, false],
])("a marker at the start of a line, in %j: %j", (line, counts) => {
  expect(commentMarkers(line, [DISABLE])).toEqual(counts ? [DISABLE] : []);
});

test.each([
  [`const a = b ${CAST};`, true],
  [`b\t${CAST}`, true],
  [`(b ${CAST})`, true],
  [`b ${CAST}`, true],
  [`"${CAST}"`, false],
  [`h${CAST}one`, false],
  [`ali${CAST}`, false],
  [`${CAST};`, false],
  [`b ${CAST}thing`, false],
  [`b ${CAST}_`, false],
  [`b ${CAST}$`, false],
  [`b ${CAST}9`, false],
  [`b\u00a0${CAST};`, false],
  [`h${CAST}one ${CAST};`, true],
])("a marker of code, in %j: %j", (line, counts) => {
  expect(codeMarkers(line, [CAST])).toEqual(counts ? [CAST] : []);
});

test("each kind of marker keeps the order of its list", () => {
  expect(
    commentMarkers(`// ${DISABLE} @b`, ["@b", DISABLE, "@b", "@c"]),
  ).toEqual([DISABLE]);
  expect(codeMarkers(`a ${CAST} to b`, ["to", CAST, "to", "b"])).toEqual([
    "to",
    CAST,
    "b",
  ]);
});

test.each([
  ["// a", true],
  ["  # a", true],
  ["\t// a", true],
  ["-- a", true],
  ["<!-- a -->", true],
  ["/* a", true],
  ["/* a */", true],
  ["/* a */ \t", true],
  ["/** a", true],
  [" * a", true],
  ["*/", true],
  ["a // b", false],
  ["/* a */ b", false],
  ['/**/ it("a")', false],
  ["* a */ b", false],
  ['/* a */ it("b") /* c */', false],
  ["\u00a0// a", false],
  ["/* a */\u00a0", false],
  ["", false],
  ["a", false],
  ["/ a", false],
  ["- a", false],
  ["<!- a", false],
])("whether %j holds only a comment: %j", (line, expected) => {
  expect(isCommentLine(line)).toBe(expected);
});

test.each([
  [["expect(a).toBe(1); expect(b).toBe(2);"], 2],
  [["expect(x).toEqual(expect.any(String))"], 2],
  [["// expect(a).toBe(1);"], 0],
  [["// expect(a)", "expect(a)", " * expect(b)", "expect(b)"], 2],
  [["unexpect(a); x.expect(b)"], 0],
  [[], 0],
])("the appearances in %j are %d", (lines, expected) => {
  expect(countMarkers(lines, ["expect(", "expect."])).toBe(expected);
});

test("two markers at one position count once", () => {
  expect(countMarkers(["expect(a)"], ["expect(", "expect"])).toBe(1);
});

test("the appearances of a marker can overlap", () => {
  expect(countMarkers(["a!!!"], ["!!"])).toBe(2);
});
