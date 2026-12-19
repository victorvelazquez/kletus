import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  describe,
  findAll,
  fingerprint,
  hashWords,
  mergeLists,
  parseList,
  type Input,
} from "../scripts/check-private-names.ts";

// Invented words. No test uses a word of the real list.
const WORD = "quivandor";
const OTHER = "melustrix";
const LIST = new Set([fingerprint(WORD)]);

function file(content: string, path = "docs/notes.md"): Input {
  return { files: [{ path, content }] };
}

function report(input: Input, hashes: ReadonlySet<string> = LIST): string {
  return findAll(input, hashes).map(describe).join("\n");
}

const WRITTEN: [string, Input, string][] = [
  ["as it is", file(`first line\nthe ${WORD} service`), "docs/notes.md:2"],
  ["in uppercase", file("the QUIVANDOR service"), "docs/notes.md:1"],
  ["with an accent", file("the quivándor service"), "docs/notes.md:1"],
  ["joined with a hyphen", file("the quivandor-api"), "docs/notes.md:1"],
  ["joined in camelCase", file("const myQuivandorClient"), "docs/notes.md:1"],
  ["inside another word", file("the prequivandorish"), "docs/notes.md:1"],
  [
    "in a file name",
    file("", "docs/Quivándor-notes.md"),
    "path docs/***-notes.md",
  ],
  [
    "in a commit message",
    { commits: [{ id: "abc1234", message: "docs: add quivandor\n" }] },
    "message of commit abc1234",
  ],
  ["in the branch name", { branch: "docs-quivandor" }, "branch name"],
  ["in the title", { title: "docs(quivandor): x" }, "pull request title"],
  [
    "in the description",
    { description: "QuivandorApi" },
    "pull request description",
  ],
];

test.each(WRITTEN)(
  "a private name %s fails the check",
  (_case, input, expected) => {
    expect(report(input)).toBe(expected);
  },
);

test.each(WRITTEN)("the report never shows a name %s", (_case, input) => {
  expect(report(input).normalize("NFD").replace(/\p{M}/gu, "")).not.toMatch(
    /quivandor/i,
  );
});

test("a matching path stays covered in the report of its content", () => {
  expect(report(file(WORD, "src/quivandor/index.ts"))).toBe(
    "path src/***/index.ts\nsrc/***/index.ts:1",
  );
});

test("a text without private names passes", () => {
  const input: Input = {
    files: [{ path: "src/cli.ts", content: "const version = 1;\n" }],
    commits: [{ id: "abc1234", message: "feat(cli): print the version" }],
    branch: "t0-10-open-project",
    title: "feat(cli): print the version",
    description: "Nothing to see.",
  };

  expect(findAll(input, LIST)).toEqual([]);
  expect(findAll(file(`the ${WORD} service`), new Set())).toEqual([]);
});

test("package-lock.json is compared by whole pieces only", () => {
  expect(report(file("sha512-prequivandorish", "package-lock.json"))).toBe("");
  expect(report(file(`"${WORD}": {`, "package-lock.json"))).toBe(
    "package-lock.json:1",
  );
});

test("removing a fingerprint in a branch does not turn the check off", () => {
  const base = `${fingerprint(WORD)}\n${fingerprint(OTHER)}\n`;
  const branch = `${fingerprint("zantophel")}\n`;
  const hashes = mergeLists(base, branch);

  expect(report(file(`${WORD}\n${OTHER}\nzantophel`), hashes)).toBe(
    "docs/notes.md:1\ndocs/notes.md:2\ndocs/notes.md:3",
  );
});

test("the list only holds fingerprints", () => {
  const list = readFileSync(
    new URL("../private-names.sha256", import.meta.url),
    "utf8",
  );

  expect(parseList(list).badLines).toEqual([]);
  expect(parseList("").badLines).toEqual([]);
  expect(parseList(`${fingerprint(WORD)}\n`).hashes).toEqual(LIST);
  expect(
    parseList(`${fingerprint(WORD)}\n${WORD}\n\n${"A".repeat(64)}\n`).badLines,
  ).toEqual([2, 3, 4]);
});

test("--hash normalizes each word as the check does", () => {
  expect(hashWords("Quivándor\n")).toEqual({
    hashes: [fingerprint(WORD)],
    skipped: [],
  });
  expect(hashWords("ab QuivandorMelustrix")).toEqual({
    hashes: [fingerprint(WORD), fingerprint(OTHER)],
    skipped: [1],
  });
});

test("npm run check starts with the private names check", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { scripts: Record<string, string> };

  expect(manifest.scripts.check).toMatch(/^npm run check:names && /);
});
