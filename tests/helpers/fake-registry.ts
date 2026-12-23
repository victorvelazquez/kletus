// A stand-in for the registry of npm, on this machine: no test uses the
// network. It has the packages it is given and answers 404 for the others. It
// has the advisories it is given, by package, and answers `{}` for the others.

import { createServer } from "node:http";
import { text as readText } from "node:stream/consumers";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { onTestFinished } from "vitest";

export interface Answer {
  /** 200 by default. */
  status?: number;
  headers?: Record<string, string>;
  /** Written as it is when it is a text, and as JSON when it is not. */
  body?: unknown;
  /**
   * How the answer goes wrong: `silent` never starts, `stuck` stops after the
   * body without ending, and `cut` closes the connection there.
   */
  failure?: "silent" | "stuck" | "cut";
}

export interface FakeRegistry {
  url: string;
  /** What it received, in order: `GET /left-pad`, or `POST <path> <body>`. */
  requests: string[];
  /** The `accept` header of each request. */
  accepts: (string | undefined)[];
  /** The `content-type` header of each `POST`. */
  contentTypes: (string | undefined)[];
  stop(): Promise<void>;
}

export const ADVISORIES_PATH = "/-/npm/v1/security/advisories/bulk";

/** Starts a registry on a free port. It stops when the test finishes. */
export async function startFakeRegistry(
  packages: Record<string, Answer> = {},
  advisories: Record<string, Answer> = {},
): Promise<FakeRegistry> {
  const requests: string[] = [];
  const accepts: (string | undefined)[] = [];
  const contentTypes: (string | undefined)[] = [];

  const answerTo = (path: string, sent: string | null): Answer => {
    if (sent === null) {
      const name = decodeURIComponent(path.slice(1));
      return Object.hasOwn(packages, name)
        ? (packages[name] ?? {})
        : { status: 404, body: { error: "Not found" } };
    }
    if (path !== ADVISORIES_PATH) return { status: 404 };
    const [name = ""] = Object.keys(JSON.parse(sent) as object);
    return Object.hasOwn(advisories, name)
      ? (advisories[name] ?? {})
      : { body: {} };
  };

  const respond = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    const path = request.url ?? "";
    const isPost = request.method === "POST";
    const sent = isPost ? await readText(request) : null;
    requests.push(
      `${request.method ?? ""} ${path}${sent === null ? "" : ` ${sent}`}`,
    );
    accepts.push(request.headers.accept);
    if (isPost) contentTypes.push(request.headers["content-type"]);
    const answer = answerTo(path, sent);
    if (answer.failure === "silent") return;
    const { body = "" } = answer;
    response.writeHead(answer.status ?? 200, answer.headers);
    const text = typeof body === "string" ? body : JSON.stringify(body);
    if (answer.failure === undefined) {
      response.end(text);
      return;
    }
    response.write(text, () => {
      if (answer.failure === "cut") response.destroy();
    });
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
      // The callback gets an error when it is already stopped: that is fine.
      server.close(() => {
        resolve();
      });
      server.closeAllConnections();
    });
  onTestFinished(stop);
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    accepts,
    contentTypes,
    stop,
  };
}
