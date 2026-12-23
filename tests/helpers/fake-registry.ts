// A stand-in for the registry of npm, on this machine: no test uses the
// network. It has the packages it is given and answers 404 for the others.

import { createServer } from "node:http";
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
  /** What it received, in order: `GET /left-pad`. */
  requests: string[];
  /** The `accept` header of each request. */
  accepts: (string | undefined)[];
  stop(): Promise<void>;
}

/** Starts a registry on a free port. It stops when the test finishes. */
export async function startFakeRegistry(
  packages: Record<string, Answer> = {},
): Promise<FakeRegistry> {
  const requests: string[] = [];
  const accepts: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push(`${request.method ?? ""} ${path}`);
    accepts.push(request.headers.accept);
    const name = decodeURIComponent(path.slice(1));
    const answer: Answer = Object.hasOwn(packages, name)
      ? (packages[name] ?? {})
      : { status: 404, body: { error: "Not found" } };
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
    stop,
  };
}
