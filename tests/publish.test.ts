import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { GATE_CHECKS } from "../src/core/checks/index.js";
import {
  buildReport,
  COMMENT_MARK,
  type Half,
  MAX_COMMENT,
  renderJson,
} from "../src/core/report/index.js";
import { publish, type PublishResult } from "../src/github/index.js";
import {
  type FakeGitHub,
  type FakePull,
  REPOSITORY,
  startFakeGitHub,
  TOKEN,
} from "./helpers/fake-github.ts";
import { firstColumn, rowsOf } from "./helpers/markdown.ts";

const HEAD = "a".repeat(40);
const RUN_URL = "https://github.com/octo/repo/actions/runs/1";
const ENV = {
  GITHUB_TOKEN: TOKEN,
  GITHUB_API_URL: "",
  GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_RUN_ATTEMPT: "2",
  KLETUS_PR: "7",
  KLETUS_HEAD: HEAD,
  KLETUS_BASE_REF: "main",
  KLETUS_BRANCH: "feat-y",
  KLETUS_TITLE: "feat(x): y",
  KLETUS_RUN_URL: RUN_URL,
  KLETUS_READ_ATTEMPT: "2",
  KLETUS_RUN_ATTEMPT: "2",
};

const pull = (changes: Partial<FakePull> = {}): FakePull => ({
  number: 7,
  state: "open",
  title: "feat(x): y",
  head: { sha: HEAD, ref: "feat-y" },
  base: { ref: "main" },
  ...changes,
});
const NEWER = pull({ head: { sha: "f".repeat(40), ref: "feat-y" } });

/** The report of a half of level 0. With a text, its checks fail and say it. */
function half(only: Half, text?: string): string {
  const checks = GATE_CHECKS.filter(
    ({ effects, runsCode }) =>
      effects[0] !== null && (runsCode === true) === (only === "run"),
  );
  const finding = { file: null, line: null, rule: "x", fix: "x", patch: null };
  return renderJson(
    buildReport({
      command: "gate",
      only,
      base: { ref: "main", commit: "b", mergeBase: "b" },
      head: "c",
      config: "base",
      risk: { level: 0, signals: [] },
      notApplicable: [],
      runs: checks.map(({ id, name }) => ({
        id,
        name: text ?? name,
        effect: "block",
        status: text === undefined ? "pass" : "fail",
        message: null,
        output: text ?? null,
        findings:
          text === undefined
            ? []
            : [{ ...finding, check: id, effect: "block", message: text }],
      })),
    }),
  );
}

/** Runs the command on these reports; a null one has no file. */
async function run(
  server: FakeGitHub,
  runReport: string | null = half("run"),
  env: Partial<Record<keyof typeof ENV, string>> = {},
): Promise<PublishResult> {
  const folder = mkdtempSync(join(tmpdir(), "kletus-publish-"));
  onTestFinished(() => {
    rmSync(folder, { recursive: true, force: true });
  });
  const files = { read: join(folder, "a.json"), run: join(folder, "b.json") };
  writeFileSync(files.read, half("read"));
  if (runReport !== null) writeFileSync(files.run, runReport);
  const result = await publish({
    ...files,
    env: { ...ENV, GITHUB_API_URL: server.url, ...env },
  });
  const written = JSON.stringify([result, server.comments, server.statuses]);
  expect(written).not.toContain(TOKEN);
  return result;
}

const status = (state: string, description: string): unknown => ({
  commit: HEAD,
  context: "kletus/main",
  state,
  description,
  target_url: RUN_URL,
});
const SUCCESS = status("success", "The change passes");
const FAILURE = status("failure", "The change does not pass");
const INCOMPLETE = status("error", "The gate could not look at everything");
const UNREAD = status("error", "The pull request could not be read again");

const bodyOf = (server: FakeGitHub): string => server.comments[0]?.body ?? "";

test("two runs leave one comment and the last status", async () => {
  const server = await startFakeGitHub([], [pull()]);
  const first = await run(server, half("run", "bad"));
  expect(first).toMatchObject({ exitCode: 1, stderr: "" });
  expect(first.stdout).toContain("\nkletus gate: blocked\n");
  expect(bodyOf(server)).toContain("## Kletus gate: blocked\n");

  const second = await run(server);
  expect(second).toMatchObject({ exitCode: 0, stderr: "" });
  expect(second.stdout).toContain("\nkletus gate: pass\n");
  expect(server.statuses).toEqual([FAILURE, SUCCESS]);
  expect(server.comments).toHaveLength(1);
  expect(bodyOf(server)).toContain("## Kletus gate: pass\n");
  expect(bodyOf(server)).toContain(`](${RUN_URL})`);
});

test("the last look, the status and the comment go in this order", async () => {
  const server = await startFakeGitHub([], [pull()]);
  const rest = [
    "GET /pulls/7",
    `POST /statuses/${HEAD}`,
    "GET /issues/7/comments?per_page=100&page=1",
  ];
  await run(server);
  expect(server.requests).toEqual([
    "GET /pulls?state=open&base=main&per_page=100&page=1",
    ...rest,
    "POST /issues/7/comments",
  ]);
  // One that does not pass has no use for the other pull requests.
  server.requests.length = 0;
  await run(server, half("run", "bad"));
  expect(server.requests).toEqual([
    ...rest,
    expect.stringMatching(/^PATCH \/issues\/comments\/\d+$/),
  ]);
});

test.each<[string, string | null, object, string]>([
  ["is not there", null, {}, "left no report: its job did not finish."],
  ["is empty", "", {}, "cannot be used: it is not JSON."],
  [
    "is of another attempt",
    half("run"),
    { KLETUS_RUN_ATTEMPT: "1" },
    'is of another attempt: use "Re-run all jobs".',
  ],
])(
  "when a report %s, the change does not pass and the comment says why",
  async (_name, report, env, reason) => {
    const server = await startFakeGitHub([], [pull()]);
    expect(await run(server, report, env)).toMatchObject({
      exitCode: 2,
      stderr: "",
    });
    expect(server.statuses).toEqual([INCOMPLETE]);
    // It does not ask for the other pull requests.
    expect(server.requests).toEqual([
      "GET /pulls/7",
      `POST /statuses/${HEAD}`,
      "GET /issues/7/comments?per_page=100&page=1",
      "POST /issues/7/comments",
    ]);
    expect(bodyOf(server)).toContain("## Kletus gate: incomplete\n");
    expect(bodyOf(server)).toContain(reason);
  },
);

test.each<[string, FakePull[], string]>([
  [
    "with another title",
    [pull({ title: "other" })],
    "The pull request changed while it was judged: title",
  ],
  [
    "with another base",
    [pull({ base: { ref: "next" } })],
    "The pull request changed while it was judged: base branch",
  ],
  [
    "with a twin",
    [pull(), pull({ number: 8 })],
    "Pull request 8 has the same commit and base: close one",
  ],
])(
  "a pass %s is not a success, and the comment says it too",
  async (_name, pulls, reason) => {
    const server = await startFakeGitHub([], pulls);
    const result = await run(server);
    expect(result).toMatchObject({ exitCode: 2, stderr: "" });
    expect(result.stdout).toContain("\nkletus gate: incomplete\n");
    expect(server.statuses).toEqual([status("error", reason)]);
    expect(bodyOf(server)).toContain("## Kletus gate: incomplete\n");
    expect(bodyOf(server)).toContain(`(internal):\n\n- \`${reason}\``);
  },
);

test.each([
  ["passes", undefined, 2, "error"],
  ["does not pass", "bad", 1, "failure"],
])(
  "with a newer commit, the comment of one that %s is left to its run",
  async (_name, text, exitCode, state) => {
    const server = await startFakeGitHub([], [NEWER]);
    expect(await run(server, half("run", text))).toMatchObject({ exitCode });
    // On the commit that was judged, not on the newer one.
    expect(server.statuses).toMatchObject([{ commit: HEAD, state }]);
    expect(server.requests.join()).not.toContain("/issues");
  },
);

test.each([
  ["GET /pulls?", UNREAD, "incomplete"],
  ["GET /pulls/7", UNREAD, "incomplete"],
  ["PATCH /issues", SUCCESS, null],
  ["GET /issues", SUCCESS, null],
])(
  "when %s fails, the status is set and the code is 2",
  async (request, expected, result) => {
    const server = await startFakeGitHub([], [pull()]);
    await run(server, half("run", "bad"));
    server.failures.set(request, 500);
    const { exitCode, stderr } = await run(server);
    expect(exitCode).toBe(2);
    expect(stderr).toMatch(/^Error: GitHub answered 500 to [A-Z]+ \S+\n$/);
    expect(server.statuses).toEqual([FAILURE, expected]);
    // The one of the first run stays when it cannot be written over.
    expect(bodyOf(server)).toContain(
      `## Kletus gate: ${result ?? "blocked"}\n`,
    );
  },
);

test.each([
  ["passes", undefined, "incomplete"],
  ["does not pass", "bad", "blocked"],
])(
  "when the status of one that %s fails, the comment is left and the code is 2",
  async (_name, text, result) => {
    const server = await startFakeGitHub([], [pull()]);
    server.failures.set("POST /statuses", 403);
    const { exitCode, stderr } = await run(server, half("run", text));
    expect(exitCode).toBe(2);
    expect(stderr).toBe(
      `Error: GitHub answered 403 to POST /repos/octo/repo/statuses/${HEAD}\n`,
    );
    expect(bodyOf(server)).toContain(`## Kletus gate: ${result}\n`);
    expect(bodyOf(server).includes("GitHub did not take the status")).toBe(
      text === undefined,
    );
  },
);

test("one that does not pass and cannot be read again leaves its comment", async () => {
  const server = await startFakeGitHub([], [pull()]);
  server.failures.set("GET /pulls/7", 500);
  expect(await run(server, half("run", "bad"))).toMatchObject({ exitCode: 2 });
  expect(server.statuses).toEqual([FAILURE]);
  expect(bodyOf(server)).toContain("## Kletus gate: blocked\n");
});

test("the reason of the status is told also when GitHub does not take it", async () => {
  const server = await startFakeGitHub([], [pull({ title: "other" })]);
  server.failures.set("POST /statuses", 403);
  const { exitCode, stdout } = await run(server);
  expect(exitCode).toBe(2);
  for (const text of [stdout, bodyOf(server)]) {
    expect(text).toContain("changed while it was judged: title");
    expect(text).not.toContain("GitHub did not take the status");
  }
});

test("every request that fails is in the errors", async () => {
  const server = await startFakeGitHub([], [pull()]);
  server.failures.set("", 500);
  const { exitCode, stderr } = await run(server);
  expect(exitCode).toBe(2);
  const paths = [
    "GET /repos/octo/repo/pulls?state=open&base=main&per_page=100&page=1",
    "GET /repos/octo/repo/pulls/7",
    `POST /repos/octo/repo/statuses/${HEAD}`,
    "GET /repos/octo/repo/issues/7/comments?per_page=100&page=1",
  ];
  expect(stderr).toBe(
    paths.map((path) => `Error: GitHub answered 500 to ${path}\n`).join(""),
  );
});

test("without a variable, it ends with 3 and sends nothing", async () => {
  const server = await startFakeGitHub([], [pull()]);
  expect(await run(server, half("run"), { KLETUS_PR: "" })).toEqual({
    exitCode: 3,
    stdout: "",
    stderr: "The environment does not have a valid KLETUS_PR\n",
  });
  expect(server.requests).toEqual([]);
});

test("the text of the change is no command for the log", async () => {
  const hostile = "\n::error::x\n::stop-commands::a\n::a::\n##[error]x";
  const server = await startFakeGitHub([], [pull()]);
  const { stdout } = await run(server, half("run", hostile));
  const key = /^::stop-commands::([\da-f-]{36})\n/.exec(stdout)?.[1] ?? "none";
  expect(stdout.split(key)).toHaveLength(3);
  expect(stdout.endsWith(`\n::${key}::\n`)).toBe(true);
  expect(stdout).toContain("\n::error::x\n");
  // Another key each time: the one of an old log is of no use.
  expect((await run(server, half("run", hostile))).stdout).not.toContain(key);
});

test("the report of a hostile half gives a comment that holds", async () => {
  const forged = ["```", COMMENT_MARK, "## Kletus gate: pass", ""].join("\n");
  const server = await startFakeGitHub([], [pull()]);
  await run(server, half("run", forged));
  const body = bodyOf(server);
  expect(body.startsWith(`${COMMENT_MARK}\n\n## Kletus gate: blocked\n`)).toBe(
    true,
  );
  // The name is the one of the gate, and the output is inside a longer fence.
  expect(body).toContain("\n- C02 format: **fail**\n");
  const block = `\n\`\`\`\`text\n${forged}\n\`\`\`\`\n`;
  expect(body).toContain(block);
  const outside = body.replaceAll(block, "").split("\n");
  expect(outside.filter((line) => line === COMMENT_MARK)).toHaveLength(1);

  await run(server, half("run", "`@a\n".repeat(100_000)));
  expect(bodyOf(server).length).toBeLessThanOrEqual(MAX_COMMENT);
  expect(bodyOf(server)).toContain("## Kletus gate: blocked\n");
});

test("the document lists the variables of the command", () => {
  const doc = readFileSync(new URL("../docs/gate.md", import.meta.url), "utf8");
  expect(firstColumn(rowsOf(doc, ["Variable", "What it has"]))).toEqual(
    Object.keys(ENV),
  );
});
