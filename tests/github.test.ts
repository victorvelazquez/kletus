import { expect, onTestFinished, test, vi } from "vitest";
import { COMMENT_MARK } from "../src/core/report/index.js";
import { createGitHub, type GitHub } from "../src/github/index.js";
import {
  BOT,
  type Failure,
  type FakeComment,
  type FakeGitHub,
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
