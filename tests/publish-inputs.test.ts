import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { joinReports, MAX_REPORT } from "../src/core/report/index.js";
import type { HalfText } from "../src/core/report/index.js";
import {
  createGitHub,
  type Inputs,
  readInputs,
  type ReadInputs,
} from "../src/github/index.js";

const HEAD = "0123456789abcdef".repeat(3).slice(0, 40);
const ENV = {
  GITHUB_TOKEN: "token-of-the-test",
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_REPOSITORY: "octo/repo",
  GITHUB_RUN_ATTEMPT: "2",
  KLETUS_PR: "7",
  KLETUS_HEAD: HEAD,
  KLETUS_BASE_REF: "main",
  KLETUS_BRANCH: "feat-y",
  KLETUS_TITLE: "feat(x): y",
  KLETUS_RUN_URL: "https://github.com/octo/repo/actions/runs/1",
  KLETUS_READ_ATTEMPT: "2",
  KLETUS_RUN_ATTEMPT: "2",
};
type Env = Partial<Record<keyof typeof ENV, string | undefined>>;

const LEFT_NONE = (half: string): HalfText => ({
  missing: `The half "${half}" left no report: its job did not finish.`,
});
const NOT_A_FILE = {
  missing: 'The report of the half "run" is not a file of up to 5000000 bytes.',
};
const UNREADABLE = {
  missing: 'The report of the half "run" could not be read.',
};

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "kletus-inputs-"));
  onTestFinished(() => {
    rmSync(path, { recursive: true, force: true });
  });
  return path;
}

/** Two good files, and what `readInputs` gives with this environment. */
function inputs(env: Env = {}, change?: (run: string) => void): ReadInputs {
  const dir = folder();
  const read = join(dir, "read.json");
  const run = join(dir, "run.json");
  writeFileSync(read, "the first: ñ");
  writeFileSync(run, "the second");
  change?.(run);
  return readInputs({ read, run, env: { ...ENV, ...env } });
}

function good(env: Env = {}, change?: (run: string) => void): Inputs {
  const result = inputs(env, change);
  if (!result.ok) throw new Error(result.problem);
  return result.inputs;
}

test("each input comes from its variable and its file", () => {
  expect(inputs()).toEqual({
    ok: true,
    inputs: {
      github: {
        api: "https://api.github.com",
        token: "token-of-the-test",
        repository: "octo/repo",
      },
      judged: {
        number: 7,
        head: HEAD,
        base: "main",
        branch: "feat-y",
        title: "feat(x): y",
      },
      url: "https://github.com/octo/repo/actions/runs/1",
      read: "the first: ñ",
      run: "the second",
    },
  });
});

test.each(Object.keys(ENV))("without %s there are no inputs", (name) => {
  expect(inputs({ [name]: undefined })).toEqual({
    ok: false,
    problem: `The environment does not have a valid ${name}`,
  });
});

/** Every sign of ASCII that the address of the run cannot have. */
const SIGNS = Array.from("!\"#$%&'()*+,;<=>?@[\\]^`{|}~");
const LONG_URL = `https://${"a".repeat(500)}`;
const BAD: [keyof typeof ENV, string[]][] = [
  ["GITHUB_TOKEN", ["", "a b", "a\nb", "a\n", "tokeñ", "a\u007f"]],
  [
    "GITHUB_API_URL",
    [
      "",
      "api.github.com",
      "file:///x",
      "xhttps://a.test",
      "https://",
      "https://a.test/",
      "https://a.test/api/",
      "https://a.test//api",
      "https://a.test:x",
      "https://a.test:",
      "https://user@a.test",
      "https://a.test?x",
      "https://a.test#x",
      "https://a.test\n",
    ],
  ],
  [
    "GITHUB_REPOSITORY",
    [
      "",
      "octo",
      "octo/",
      "/repo",
      "octo/repo/x",
      "octo/..",
      "../repo",
      "./repo",
      "octo/re po",
      "octo/repo\n",
    ],
  ],
  ["GITHUB_RUN_ATTEMPT", ["", "0", "02", "x", "2\n"]],
  ["KLETUS_PR", ["", "0", "07", "-7", "7.5", "7/../8", "7\n", "1".repeat(16)]],
  [
    "KLETUS_HEAD",
    ["", "main", "a".repeat(39), "a".repeat(41), "A".repeat(40), `${HEAD}\n`],
  ],
  ["KLETUS_BASE_REF", [""]],
  ["KLETUS_BRANCH", [""]],
  ["KLETUS_TITLE", [""]],
  [
    "KLETUS_RUN_URL",
    [
      "",
      "http://a.test/1",
      "javascript:x",
      "xhttps://a.test/1",
      "https://",
      ...SIGNS.map((sign) => `https://a.test/x${sign}y`),
      "https://a.test/x y",
      "https://a.test/1\n",
      `${LONG_URL}a`,
    ],
  ],
];

test.each(
  BAD.flatMap(([name, values]) => values.map((v) => [name, v] as const)),
)(
  "with %s as %j there are no inputs, and the problem does not copy it",
  (name, value) => {
    // Compared whole: the value is not in it.
    expect(inputs({ [name]: value })).toEqual({
      ok: false,
      problem: `The environment does not have a valid ${name}`,
    });
  },
);

test("the problem names every bad variable", () => {
  expect(inputs({ GITHUB_TOKEN: "", KLETUS_PR: "x" })).toEqual({
    ok: false,
    problem: "The environment does not have a valid GITHUB_TOKEN, KLETUS_PR",
  });
});

test.each([
  "http://127.0.0.1:8080",
  "https://git-hub.a.test/api/v3",
  "https://a.test/my-api/v3.1",
  "https://a",
])("the address %s is good", (api) => {
  expect(good({ GITHUB_API_URL: api }).github.api).toBe(api);
});

test.each(["o-1/a_b.c-D", "octo/.github", "o./r.", ".o/..r"])(
  "the repository %s is good, also for the client",
  (repository) => {
    const { github } = good({ GITHUB_REPOSITORY: repository });
    expect(github.repository).toBe(repository);
    expect(() => createGitHub(github)).not.toThrow();
  },
);

test("a token can have the first and the last sign of the range", () => {
  expect(good({ GITHUB_TOKEN: "!a~" }).github.token).toBe("!a~");
});

test.each(["1", "10"])("the number %s is good", (number) => {
  const { judged, read, run } = good({
    KLETUS_PR: number,
    GITHUB_RUN_ATTEMPT: number,
    KLETUS_READ_ATTEMPT: number,
    KLETUS_RUN_ATTEMPT: number,
  });
  expect(judged.number).toBe(Number(number));
  expect([read, run]).toEqual(["the first: ñ", "the second"]);
});

test("the address of a run can have a dash, a port and a low line", () => {
  const url = "https://git-hub.a.test:8443/o/my-repo_x/actions/runs/1";
  expect(good({ KLETUS_RUN_URL: url }).url).toBe(url);
});

test("the longest number and the longest address of the run are good", () => {
  const { judged, url } = good({
    KLETUS_PR: "9".repeat(15),
    KLETUS_RUN_URL: LONG_URL,
  });
  expect(judged.number).toBe(999_999_999_999_999);
  expect(url).toBe(LONG_URL);
});

test.each([" ", "\n", "\u2028", "ñ `x`\n::error::", "0"])(
  "the text %j of the pull request is kept as it is",
  (text) => {
    const { judged } = good({
      KLETUS_BASE_REF: text,
      KLETUS_BRANCH: text,
      KLETUS_TITLE: text,
    });
    expect(judged).toMatchObject({ base: text, branch: text, title: text });
  },
);

test.each(["read", "run"] as const)(
  'a half "%s" of another attempt is not used',
  (half) => {
    const name = half === "read" ? "KLETUS_READ_ATTEMPT" : "KLETUS_RUN_ATTEMPT";
    // The one of "run" can be anything: the change can write it.
    for (const attempt of ["1", "3", "22", "02", "2\n", "x"]) {
      const both = good({ [name]: attempt });
      expect(both[half]).toEqual({
        missing: `The half "${half}" is of another attempt: use "Re-run all jobs".`,
      });
      expect(both[half === "read" ? "run" : "read"]).toBeTypeOf("string");
    }
  },
);

test.each(["read", "run"] as const)(
  'a half "%s" that does not say its attempt left no report',
  (half) => {
    const name = half === "read" ? "KLETUS_READ_ATTEMPT" : "KLETUS_RUN_ATTEMPT";
    // Its file is there, and it is not used.
    expect(good({ [name]: "" })[half]).toEqual(LEFT_NONE(half));
  },
);

test("without the files, the reason of each half reaches the report", () => {
  const dir = folder();
  const result = readInputs({
    read: join(dir, "a"),
    run: join(dir, "b"),
    env: ENV,
  });
  if (!result.ok) throw new Error(result.problem);
  const { read, run } = result.inputs;
  expect([read, run]).toEqual([LEFT_NONE("read"), LEFT_NONE("run")]);
  expect(joinReports(read, run)).toMatchObject({
    result: "incomplete",
    error: {
      messages: ['The half "read" left no report: its job did not finish.'],
    },
  });
});

test("a link is not read, whatever it points to", () => {
  const { run } = good({}, (path) => {
    rmSync(path);
    symlinkSync(join(path, "..", "read.json"), path);
  });
  expect(run).toEqual(NOT_A_FILE);
});

test("a folder is not read", () => {
  const { run } = good({}, (path) => {
    rmSync(path);
    mkdirSync(path);
  });
  expect(run).toEqual(NOT_A_FILE);
});

test("the limit of a file is in bytes, and the limit itself is good", () => {
  const exact = "a".repeat(MAX_REPORT);
  const write = (text: string) => (path: string) => {
    writeFileSync(path, text);
  };
  expect(good({}, write(exact)).run === exact).toBe(true);
  expect(good({}, write(`${exact}a`)).run).toEqual(NOT_A_FILE);
  const wide = "ñ".repeat(MAX_REPORT / 2 + 1);
  expect(good({}, write(wide)).run).toEqual(NOT_A_FILE);
});

test("a path that cannot be looked at says so", () => {
  const dir = folder();
  writeFileSync(join(dir, "file"), "x");
  const result = readInputs({
    read: join(dir, "file"),
    run: join(dir, "file", "run.json"),
    env: ENV,
  });
  expect(result).toMatchObject({ inputs: { read: "x", run: UNREADABLE } });
});

test("a file without permission to read says so", () => {
  const { run } = good({}, (path) => {
    chmodSync(path, 0o000);
  });
  // Root reads it all the same.
  expect(run).toEqual(process.getuid?.() === 0 ? "the second" : UNREADABLE);
});
