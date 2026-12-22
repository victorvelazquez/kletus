import { expect, test } from "vitest";
import { printable } from "../src/core/checks/index.js";

test.each([
  ["an ASCII text", "feat/AP_11 x", "feat/AP_11 x"],
  ["the first and the last visible characters", " !}~", " !}~"],
  ["the neighbours of that range", "a\x1fb\x7fc", "a?b?c"],
  ["a control character of C1", "work-\u009bx", "work-?x"],
  ["a letter with a tilde", "a\u00f1o", "a?o"],
  ["a line break", "a\nb", "a?b"],
  ["an escape character", "\x1b[31m", "?[31m"],
  ["an emoji, which is one character", "a\u{1f600}b", "a?b"],
  ["two in a row", "a\n\nb", "a??b"],
])("printable: %s", (_name, text, expected) => {
  expect(printable(text)).toBe(expected);
});
