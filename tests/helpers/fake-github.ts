// A stand-in for the API of GitHub, on this machine: no test uses the
// network. It keeps the comments, the pull requests and the statuses of one
// repository, and answers with them.

import { createServer } from "node:http";
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { text as readText } from "node:stream/consumers";
import { onTestFinished } from "vitest";

export const REPOSITORY = "octo/repo";
export const TOKEN = "token-of-the-test";

export interface FakeComment {
  id: number;
  user: { login: string; type: string } | null;
  body: string | null;
}

/** A pull request, as GitHub writes it. */
export interface FakePull {
  number: number;
  state: "open" | "closed";
  title: string;
  head: { sha: string; ref: string };
  base: { ref: string };
}

/**
 * How a request goes wrong. A number is the status of the answer, and `body`
 * is a whole answer with a good status. `silent` never starts, `stuck` stops
 * in the middle of the body without ending, and `cut` closes the connection
 * there.
 */
export type Failure =
  number | { body: string } | "redirect" | "silent" | "stuck" | "cut";

export interface FakeGitHub {
  url: string;
  /** What it received, in order: "GET /issues/7/comments?page=1". */
  requests: string[];
  /** The headers of each request. */
  headers: IncomingHttpHeaders[];
  comments: FakeComment[];
  /** The statuses it received, each with its commit. */
  statuses: Record<string, unknown>[];
  /** Makes the requests that start like this one fail: "GET /issues". */
  failures: Map<string, Failure>;
  stop(): Promise<void>;
}

export const BOT = { login: "github-actions[bot]", type: "Bot" };

/** Starts a server on a free port. It stops when the test finishes. */
export async function startFakeGitHub(
  comments: FakeComment[] = [],
  pulls: FakePull[] = [],
): Promise<FakeGitHub> {
  const requests: string[] = [];
  const headers: IncomingHttpHeaders[] = [];
  const statuses: Record<string, unknown>[] = [];
  const failures = new Map<string, Failure>();

  const answerTo = (
    method: string,
    url: URL,
    sent: Record<string, unknown>,
  ): unknown => {
    const path = url.pathname.replace(`/repos/${REPOSITORY}`, "");
    const body = String(sent["body"]);
    const query = url.searchParams;
    const page = (list: unknown[]): unknown[] => {
      const size = Number(query.get("per_page"));
      const start = (Number(query.get("page")) - 1) * size;
      return list.slice(start, start + size);
    };
    if (path === "/pulls" && method === "GET") {
      return page(
        pulls.filter(
          ({ state, base }) =>
            state === query.get("state") && base.ref === query.get("base"),
        ),
      );
    }
    const [, kind, key] = path.split("/");
    if (kind === "pulls" && method === "GET") {
      return pulls.find(({ number }) => String(number) === key);
    }
    if (kind === "statuses" && method === "POST") {
      statuses.push({ commit: key, ...sent });
      return { id: statuses.length };
    }
    if (path === "/issues/7/comments" && method === "GET") {
      return page(comments);
    }
    if (path === "/issues/7/comments" && method === "POST") {
      const id = 1000 + comments.length;
      comments.push({ id, user: BOT, body });
      return { id };
    }
    const id = /^\/issues\/comments\/(\d+)$/.exec(path)?.[1];
    const comment = comments.find((item) => String(item.id) === id);
    if (comment === undefined || method !== "PATCH") return undefined;
    comment.body = body;
    return { id: comment.id };
  };

  const respond = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const { method = "", url: path = "" } = request;
    const url = new URL(path, "http://127.0.0.1");
    const text = await readText(request);
    const short = `${method} ${path.replace(`/repos/${REPOSITORY}`, "")}`;
    requests.push(short);
    headers.push(request.headers);
    const failure = [...failures].find(([start]) =>
      short.startsWith(start),
    )?.[1];
    if (failure === "silent") return;
    if (typeof failure === "object") {
      response.end(failure.body);
      return;
    }
    if (failure === "stuck" || failure === "cut") {
      response.write('["the answer"', () => {
        if (failure === "cut") response.destroy();
      });
      return;
    }
    if (failure === "redirect") {
      response.writeHead(307, { location: "/elsewhere" }).end();
      return;
    }
    if (failure !== undefined) {
      response.writeHead(failure).end('{"message":"the answer"}');
      return;
    }
    const sent = text === "" ? {} : (JSON.parse(text) as object);
    const answer = answerTo(method, url, sent as Record<string, unknown>);
    response.writeHead(answer === undefined ? 404 : 200);
    response.end(JSON.stringify(answer ?? { message: "Not Found" }));
  };
  const server = createServer((request, response) => {
    void respond(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeAllConnections();
    });
  onTestFinished(stop);
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    headers,
    comments,
    statuses,
    failures,
    stop,
  };
}
