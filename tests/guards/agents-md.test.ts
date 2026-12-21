import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const FILE_URL = new URL("../../AGENTS.md", import.meta.url);

const NEVER_MERGE = "Never merge a pull request.";
const GUARDS_FOLDER = "`tests/guards/`";
const CONFIG_FILE = "`kletus.json`";
const MAX_LINES = 80;

function lineCount(text: string): number {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

function problems(text: string): string[] {
  const found: string[] = [];
  if (!text.includes(NEVER_MERGE)) {
    found.push(`the sentence "${NEVER_MERGE}" is missing`);
  }
  if (!text.includes(GUARDS_FOLDER)) {
    found.push(`the protected path ${GUARDS_FOLDER} is missing`);
  }
  if (!text.includes(CONFIG_FILE)) {
    found.push(`the protected path ${CONFIG_FILE} is missing`);
  }
  const count = lineCount(text);
  if (count > MAX_LINES) {
    found.push(
      `the file has ${String(count)} lines, more than ${String(MAX_LINES)}`,
    );
  }
  return found;
}

const text = readFileSync(FILE_URL, "utf8");

function sample(
  lines: number,
  sentence = NEVER_MERGE,
  folder = GUARDS_FOLDER,
  config = CONFIG_FILE,
): string {
  return [
    sentence,
    `Protected: ${folder} and ${config}.`,
    ...Array.from({ length: lines - 2 }, () => "A line."),
  ]
    .map((line) => `${line}\n`)
    .join("");
}

test("the instructions say the agent never merges, in 80 lines or fewer", () => {
  expect(problems(text)).toEqual([]);
});

test("a sample of exactly 80 lines has no problems", () => {
  expect(problems(sample(80))).toEqual([]);
});

test("a sample of 81 lines is reported", () => {
  expect(problems(sample(81))).toEqual(["the file has 81 lines, more than 80"]);
});

test.each(["never merge a pull request.", "Never merge a pull request", ""])(
  "the sentence written as %j is reported",
  (sentence) => {
    expect(problems(sample(10, sentence))).toEqual([
      'the sentence "Never merge a pull request." is missing',
    ]);
  },
);

test.each(["tests/guards/", "`tests/`", ""])(
  "the guards folder written as %j is reported",
  (folder) => {
    expect(problems(sample(10, NEVER_MERGE, folder))).toEqual([
      "the protected path `tests/guards/` is missing",
    ]);
  },
);

test.each(["kletus.json", "`kletus`", ""])(
  "the configuration file written as %j is reported",
  (config) => {
    expect(problems(sample(10, NEVER_MERGE, GUARDS_FOLDER, config))).toEqual([
      "the protected path `kletus.json` is missing",
    ]);
  },
);
