import { expect, onTestFinished, test, vi } from "vitest";
import { COMMENT_MARK } from "../src/core/report/index.js";
import { createGitHub, type GitHub } from "../src/github/index.js";
import {
  BOT,
  type Failure,
  type FakeComment,
  type FakeGitHub,
  type FakePull,
  REPOSITORY,
  startFakeGitHub,
  TOKEN,
} from "./helpers/fake-github.ts";

const client = (
  server: Pick<FakeGitHub, "url">,
  options: { repository?: string; timeoutMs?: number } = {},
): GitHub =>
  createGitHub({
    api: server.url,
    token: TOKEN,
    repository: REPOSITORY,
    ...options,
  });

const own = (id: number, text = "old"): FakeComment => ({
  id,
  user: BOT,
  body: `${COMMENT_MARK}\n${text}`,
});
const other = (id: number, user: FakeComment["user"] = null): FakeComment => ({
  id,
  user,
  body: "hello",
});
const others = (count: number): FakeComment[] =>
  Array.from({ length: count }, (_, i) => other(i + 1));

const NEW = `${COMMENT_MARK}\nnew`;

test("two runs leave a single comment", async () => {
  const server = await startFakeGitHub(others(2));
  await client(server).comment(7, `${COMMENT_MARK}\nfirst`);
  await client(server).comment(7, NEW);
  expect(server.comments).toEqual([
    ...others(2),
    { id: 1002, user: BOT, body: NEW },
  ]);
  expect(server.requests).toHaveLength(4);
  for (const headers of server.headers) {
    expect(headers).toMatchObject({
      accept: "application/vnd.github+json",
      authorization: `Bearer ${TOKEN}`,
      "user-agent": "kletus",
    });
  }
  expect(server.headers.map((item) => item["content-type"])).toEqual([
    undefined,
    "application/json",
    undefined,
    "application/json",
  ]);
});

test("the comment is found on the second page, and the search ends there", async () => {
  const server = await startFakeGitHub([
    ...others(100),
    own(500),
    ...others(99),
  ]);
  await client(server).comment(7, NEW);
  expect(server.comments).toHaveLength(200);
  expect(server.comments[100]).toEqual({ ...own(500), body: NEW });
  expect(server.requests).toEqual([
    "GET /issues/7/comments?per_page=100&page=1",
    "GET /issues/7/comments?per_page=100&page=2",
    "PATCH /issues/comments/500",
  ]);
});

test("a full last page asks for one more, and a page of 99 does not", async () => {
  for (const [count, pages] of [
    [99, 1],
    [100, 2],
  ] as const) {
    const server = await startFakeGitHub(others(count));
    await client(server).comment(7, NEW);
    expect(server.requests).toHaveLength(pages + 1);
    expect(server.requests.at(-1)).toBe("POST /issues/7/comments");
  }
});

test.each<[string, FakeComment]>([
  ["of a person", { ...own(1), user: { login: "octocat", type: "User" } }],
  ["of a person with that name", { ...own(1), user: { ...BOT, type: "User" } }],
  ["of another bot", { ...own(1), user: { ...BOT, login: "other[bot]" } }],
  ["of nobody", { ...own(1), user: null }],
  ["without a text", { ...own(1), body: null }],
  ["with the mark in the middle", { ...own(1), body: ` ${COMMENT_MARK}` }],
])("a comment %s is left as it is", async (_name, comment) => {
  const server = await startFakeGitHub([{ ...comment }]);
  await client(server).comment(7, NEW);
  expect(server.comments).toEqual([
    comment,
    { id: 1001, user: BOT, body: NEW },
  ]);
});

test("of two of its own, it writes the oldest", async () => {
  const server = await startFakeGitHub([other(1), own(2), own(3)]);
  await client(server).comment(7, NEW);
  expect(server.comments).toEqual([other(1), { ...own(2), body: NEW }, own(3)]);
});

const FAILURES: [Failure, string][] = [
  [401, "GitHub answered 401 to "],
  [403, "GitHub answered 403 to "],
  [404, "GitHub answered 404 to "],
  [500, "GitHub answered 500 to "],
  [{ body: "the answer, not JSON" }, "GitHub answered no JSON to "],
  ["redirect", "GitHub did not answer to "],
  ["silent", "GitHub did not answer to "],
  ["stuck", "GitHub did not answer to "],
  ["cut", "GitHub did not answer to "],
];

/** The whole error, also what is under it. */
async function errorOf(run: Promise<unknown>): Promise<string> {
  const error: unknown = await run.then(
    () => null,
    (reason: unknown) => reason,
  );
  if (!(error instanceof Error)) throw new Error("it did not fail");
  const all = `${error.message} ${String(error.stack)} ${String(error.cause)}`;
  expect(all).not.toContain(TOKEN);
  expect(all).not.toContain("the answer");
  return error.message;
}

test.each(FAILURES)("a failure is a failure: %s", async (failure, message) => {
  for (const [method, path] of [
    ["GET", "/issues/7/comments"],
    ["POST", "/issues/7/comments"],
    ["PATCH", "/issues/comments/1"],
  ] as const) {
    const server = await startFakeGitHub(method === "PATCH" ? [own(1)] : []);
    server.failures.set(method, failure);
    // Only what never ends waits for the limit: a slow machine needs more.
    const endless = failure === "silent" || failure === "stuck";
    const run = client(server, endless ? { timeoutMs: 200 } : {}).comment(
      7,
      NEW,
    );
    expect(await errorOf(run)).toContain(
      `${message}${method} /repos/octo/repo${path}`,
    );
    expect(server.requests.join()).not.toContain("elsewhere");
  }
});

test("without a server, it fails", async () => {
  const server = await startFakeGitHub();
  await server.stop();
  expect(await errorOf(client(server).comment(7, NEW))).toContain(
    "GitHub did not answer to GET ",
  );
});

test.each([
  "",
  "octo",
  "octo/",
  "/repo",
  "octo/repo/x",
  "/octo/repo",
  "octo/.",
  "octo/..",
  "../repo",
  "octo/...",
  ".../repo",
  "o/r?x",
  "o/r\n",
])("%j is not the name of a repository", (repository) => {
  expect(() => client({ url: "http://127.0.0.1" }, { repository })).toThrow(
    "the name of the repository is not valid",
  );
});

test.each(["octo/.github", "o-1/a_b.c-D", "o./r."])(
  "%s is one",
  (repository) => {
    expect(() => client({ url: "" }, { repository })).not.toThrow();
  },
);

test.each([
  ["an object", "{}"],
  ["a list of texts", '["the answer"]'],
  ["a list of lists", '[["the answer"]]'],
])("%s is not a list of comments", async (_name, body) => {
  const server = await startFakeGitHub();
  server.failures.set("GET", { body });
  expect(await errorOf(client(server).comment(7, NEW))).toBe(
    "GitHub answered no list to GET /issues/7/comments",
  );
  expect(server.requests).toHaveLength(1);
});

test("its own comment without a valid number is a failure, not a second one", async () => {
  const server = await startFakeGitHub([own(0)]);
  expect(await errorOf(client(server).comment(7, NEW))).toBe(
    "the number of the comment is not valid",
  );
  expect(server.requests).toHaveLength(1);
});

test("a token that does not fit in a header is not in the error", async () => {
  const server = await startFakeGitHub();
  const github = createGitHub({
    api: server.url,
    token: `${TOKEN}\nx`,
    repository: REPOSITORY,
  });
  expect(await errorOf(github.comment(7, NEW))).toContain(
    "GitHub did not answer to GET ",
  );
});

test("each request has 30 seconds of its own", async () => {
  const server = await startFakeGitHub();
  const timeout = vi.spyOn(AbortSignal, "timeout");
  onTestFinished(() => {
    timeout.mockRestore();
  });
  await client(server).comment(7, NEW);
  expect(timeout.mock.calls).toEqual([[30_000], [30_000]]);
});

test.each([0, -1, 1.5, NaN])("%s is not a pull request", async (pull) => {
  const server = await startFakeGitHub();
  expect(await errorOf(client(server).comment(pull, NEW))).toBe(
    "the number of the pull request is not valid",
  );
  expect(server.requests).toEqual([]);
});

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);

const pull = (number: number, changes: Partial<FakePull> = {}): FakePull => ({
  number,
  state: "open",
  title: "feat(x): y",
  head: { sha: HEAD, ref: "feat-y" },
  base: { ref: "main" },
  ...changes,
});
const READ = {
  number: 7,
  head: HEAD,
  base: "main",
  branch: "feat-y",
  title: "feat(x): y",
};
const STATUS = {
  context: "kletus/main",
  state: "failure",
  description: "x",
  url: "https://example.invalid/run",
} as const;

test("a status has its commit, its name and its link", async () => {
  const server = await startFakeGitHub();
  for (const state of ["success", "failure", "error"] as const) {
    await client(server).setStatus(HEAD, { ...STATUS, state });
  }
  expect(server.statuses).toEqual(
    ["success", "failure", "error"].map((state) => ({
      commit: HEAD,
      context: "kletus/main",
      state,
      description: "x",
      target_url: "https://example.invalid/run",
    })),
  );
});

test("the description of a status is cut at 140 characters", async () => {
  const server = await startFakeGitHub();
  const start = `1${"x".repeat(138)}2`;
  for (const description of [start, `${start}3`]) {
    await client(server).setStatus(HEAD, { ...STATUS, description });
  }
  expect(server.statuses.map((item) => item["description"])).toEqual([
    start,
    start,
  ]);
});

test("it reads the pull request it is asked for", async () => {
  const server = await startFakeGitHub(
    [],
    [pull(1, { title: "other" }), pull(7)],
  );
  expect(await client(server).readPull(7)).toEqual(READ);
  expect(server.requests).toEqual(["GET /pulls/7"]);
});

test("it finds the open pull requests of a commit into a branch, on every page", async () => {
  const head = { sha: OTHER, ref: "feat-y" };
  const server = await startFakeGitHub(
    [],
    [
      pull(1, { state: "closed" }),
      pull(2, { base: { ref: "staging" } }),
      pull(7),
      ...Array.from({ length: 99 }, (_, i) => pull(i + 100, { head })),
      pull(8),
    ],
  );
  expect(await client(server).openPulls(HEAD, "main")).toEqual([
    READ,
    { ...READ, number: 8 },
  ]);
  expect(server.requests).toEqual([
    "GET /pulls?state=open&base=main&per_page=100&page=1",
    "GET /pulls?state=open&base=main&per_page=100&page=2",
  ]);
});

test("the name of a branch does not change the request", async () => {
  const base = "a&state=closed#é+/b";
  const server = await startFakeGitHub([], [pull(7, { base: { ref: base } })]);
  expect(await client(server).openPulls(HEAD, base)).toEqual([
    { ...READ, base },
  ]);
});

test.each<[string, unknown]>([
  ["nothing", null],
  ["a list", []],
  ["no head", { ...pull(7), head: null }],
  ["no base", { ...pull(7), base: null }],
  ["a number that is a text", { ...pull(7), number: "7" }],
  ["no title", { ...pull(7), title: null }],
  ["no commit", { ...pull(7), head: { ref: "a" } }],
  ["no branch", { ...pull(7), head: { sha: HEAD } }],
  ["no base branch", { ...pull(7), base: {} }],
])("a pull request with %s is a failure", async (_name, answer) => {
  const server = await startFakeGitHub();
  server.failures.set("GET /pulls/7", { body: JSON.stringify(answer) });
  expect(await errorOf(client(server).readPull(7))).toBe(
    "GitHub answered no pull request",
  );
});

test("a list with something else is a failure, not a shorter list", async () => {
  const server = await startFakeGitHub();
  for (const [answer, message] of [
    [{}, "GitHub answered no list to GET /pulls"],
    [[pull(7), {}], "GitHub answered no pull request"],
  ] as const) {
    server.failures.set("GET /pulls", { body: JSON.stringify(answer) });
    expect(await errorOf(client(server).openPulls(HEAD, "main"))).toBe(message);
  }
});

test("a request that GitHub rejects is a failure in each method", async () => {
  const server = await startFakeGitHub([], [pull(7)]);
  server.failures.set("", 403);
  const github = client(server);
  for (const [run, path] of [
    [github.readPull(7), "GET /repos/octo/repo/pulls/7"],
    [github.openPulls(HEAD, "main"), "GET /repos/octo/repo/pulls?"],
    [github.setStatus(HEAD, STATUS), `POST /repos/octo/repo/statuses/${HEAD}`],
  ] as const) {
    expect(await errorOf(run)).toContain(`GitHub answered 403 to ${path}`);
  }
});

test.each([
  "",
  "main",
  "a".repeat(39),
  "a".repeat(41),
  "A".repeat(40),
  "g".repeat(40),
  `${HEAD}\n`,
])("%j is not a commit", async (commit) => {
  const server = await startFakeGitHub();
  const github = client(server);
  for (const run of [
    github.setStatus(commit, STATUS),
    github.openPulls(commit, "main"),
  ]) {
    expect(await errorOf(run)).toBe("the commit is not valid");
  }
  expect(server.requests).toEqual([]);
});

test("a commit can have any digit", async () => {
  const commit = "0123456789abcdef".repeat(3).slice(0, 40);
  const server = await startFakeGitHub();
  await client(server).setStatus(commit, STATUS);
  expect(server.statuses).toMatchObject([{ commit }]);
});

test("only a valid number is read", async () => {
  const server = await startFakeGitHub();
  expect(await errorOf(client(server).readPull(0))).toBe(
    "the number of the pull request is not valid",
  );
  expect(server.requests).toEqual([]);
});
