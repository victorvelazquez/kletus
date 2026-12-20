import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse } from "yaml";
import {
  check,
  describe,
  findAll,
  fingerprint,
  hashWords,
  main,
  parseList,
  readFile,
  type Git,
  type Input,
  type Read,
} from "../../scripts/check-private-names.ts";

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

test("the list only holds fingerprints", () => {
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

// From here down: the check as a whole, with Git and the files replaced.

const LIST_PATH = "/lists/names";
const NOTES = join("/repo", "docs/notes.md");

function fakeGit(failing?: string, root = "/repo"): Git {
  return (_root, args) => {
    const [command] = args;
    const name =
      command === "rev-parse" && args.includes("--verify")
        ? "rev-parse --verify"
        : command;
    if (name === failing) return undefined;
    if (command === "rev-parse") {
      return args.includes("--show-toplevel") ? `${root}\n` : "abc1234\n";
    }
    if (command === "ls-files") return "docs/notes.md\0";
    if (command === "log") return "";
    return undefined;
  };
}

function fakeRead(files: Record<string, string | Error>): Read {
  return (path) => {
    const content = files[path];
    if (content instanceof Error) throw content;
    return content;
  };
}

function run(
  files: Record<string, string | Error>,
  failing?: string,
  list: string | undefined = LIST_PATH,
): number {
  return check(list, { git: fakeGit(failing), read: fakeRead(files) });
}

const GOOD_LIST = `${fingerprint(WORD)}\n`;

beforeEach(() => {
  for (const name of [
    "CI",
    "KLETUS_BASE_REF",
    "KLETUS_BRANCH",
    "KLETUS_PR_TITLE",
    "KLETUS_PR_BODY",
  ]) {
    vi.stubEnv(name, "");
  }
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the check passes a clean text and stops a private name", () => {
  expect(run({ [LIST_PATH]: GOOD_LIST, [NOTES]: "nothing here" })).toBe(0);
  expect(run({ [LIST_PATH]: GOOD_LIST, [NOTES]: `the ${WORD}` })).toBe(1);
});

test("a file that no longer exists counts as empty, and its path is checked", () => {
  expect(run({ [LIST_PATH]: GOOD_LIST })).toBe(0);
  expect(run({ [LIST_PATH]: `${fingerprint("notes")}\n` })).toBe(1);
});

/** Everything the check wrote, to the standard output and to the error one. */
function printed(): string {
  return [console.log, console.error]
    .flatMap((stream) => vi.mocked(stream).mock.calls)
    .map((call) => call.join(" "))
    .join("\n");
}

test.each([
  ["without a list", () => main([]), /^usage: /],
  [
    "with a list that does not exist",
    () => run({}),
    /cannot read \/lists\/names/,
  ],
  [
    "with a list that holds no fingerprint",
    () => run({ [LIST_PATH]: "" }),
    /\/lists\/names holds no fingerprint/,
  ],
  [
    "when git ls-files fails",
    () => run({ [LIST_PATH]: GOOD_LIST }, "ls-files"),
    /git ls-files failed/,
  ],
  [
    "when git log fails",
    () => run({ [LIST_PATH]: GOOD_LIST }, "log"),
    /git log failed/,
  ],
  [
    "when the base commit cannot be resolved, outside the CI too",
    () => run({ [LIST_PATH]: GOOD_LIST }, "rev-parse --verify"),
    /the base commit cannot be resolved/,
  ],
  [
    "when a file exists and cannot be read",
    () =>
      run({
        [LIST_PATH]: GOOD_LIST,
        [NOTES]: Object.assign(new Error("denied"), { code: "EACCES" }),
      }),
    /cannot read docs\/notes\.md/,
  ],
  [
    "when something unexpected throws",
    () => {
      vi.spyOn(process, "cwd").mockImplementation(() => {
        throw new Error("the working folder is gone");
      });
      return main(["--list", LIST_PATH]);
    },
    /unexpected error/,
  ],
])(
  "the check cannot run %s, and ends with code 2",
  (_case, attempt, message) => {
    expect(attempt()).toBe(2);
    expect(printed()).toMatch(message);
    expect(printed()).not.toMatch(/no match/);
  },
);

test("the real reader tells a missing file from one it cannot read", () => {
  const root = mkdtempSync(join(tmpdir(), "kletus-names-"));
  const list = join(root, "list");
  const notes = join(root, "docs/notes.md");
  const tools = { git: fakeGit(undefined, root), read: readFile };

  try {
    writeFileSync(list, GOOD_LIST);
    // docs/notes.md is in the index and not in the folder: it counts as empty.
    expect(readFile(notes)).toBeUndefined();
    expect(check(list, tools)).toBe(0);

    // The file exists and nobody may read it. The superuser reads anything.
    mkdirSync(join(root, "docs"));
    writeFileSync(notes, "nothing here");
    chmodSync(notes, 0o000);
    if (process.getuid?.() === 0) return;
    expect(() => readFile(notes)).toThrow();
    expect(check(list, tools)).toBe(2);
    expect(printed()).toMatch(/cannot read docs\/notes\.md/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a list with a line that is not a fingerprint fails the check", () => {
  expect(run({ [LIST_PATH]: `${GOOD_LIST}${WORD}\n` })).toBe(1);
});

test("the repository holds no list", () => {
  expect(
    existsSync(new URL("../../private-names.sha256", import.meta.url)),
  ).toBe(false);
});

test("npm run check does not run the private names check", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { scripts: Record<string, string> };

  expect(manifest.scripts.check).not.toMatch(/names/);
  expect(manifest.scripts["check:names"]).toBe(
    "node scripts/check-private-names.ts",
  );
});

test("the CI has no private names step and does not run again on an edit", () => {
  const workflow = parse(
    readFileSync(
      new URL("../../.github/workflows/ci.yml", import.meta.url),
      "utf8",
    ),
  ) as {
    on: { pull_request: { types?: string[] } | null };
    jobs: Record<string, { steps?: { run?: string }[] }>;
  };
  const commands = Object.values(workflow.jobs).flatMap((job) =>
    (job.steps ?? []).map((step) => step.run ?? ""),
  );

  expect(commands.join("\n")).not.toMatch(/check-private-names|check:names/);
  expect(workflow.on.pull_request?.types ?? []).not.toContain("edited");
});
