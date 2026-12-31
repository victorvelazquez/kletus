// The few calls the gate makes to GitHub, with the fetch of Node.

import { COMMENT_MARK } from "../core/report/index.js";

/** The account that writes with the token of a workflow. */
const AUTHOR = "github-actions[bot]";
const PAGE = 100;
const TIMEOUT_MS = 30_000;
/** The longest description of a status that GitHub takes, in characters. */
const MAX_DESCRIPTION = 140;
/** "owner/name". A name of dots would climb in an address. */
export const REPOSITORY_NAME = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/;

export interface GitHubOptions {
  /** The address of the API: GITHUB_API_URL. */
  api: string;
  token: string;
  /** "owner/name" */
  repository: string;
  /** The time limit of each request. By default, 30 seconds. */
  timeoutMs?: number;
}

export interface GitHub {
  /**
   * Leaves this comment on a pull request, in place of the one it had. The
   * body has to start with COMMENT_MARK: the next run finds it by that.
   */
  comment(pull: number, body: string): Promise<void>;
  /** What a pull request is now. */
  readPull(pull: number): Promise<Pull>;
  /** The open pull requests into this branch that end in this commit. */
  openPulls(commit: string, base: string): Promise<Pull[]>;
  /** A long description is cut. */
  setStatus(commit: string, status: Status): Promise<void>;
}

/** What the gate looks at of a pull request. */
export interface Pull {
  number: number;
  /** The last commit of its branch. */
  head: string;
  /** The name of the branch it goes into. */
  base: string;
  /** The name of its own branch. */
  branch: string;
  title: string;
}

export interface Status {
  context: string;
  state: "success" | "failure" | "error";
  description: string;
  /** Where the details are. */
  url: string;
}

/** A request that failed. Its text never has the token or the answer. */
export class GitHubError extends Error {}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Anyone can write the mark, so the author counts too. */
function isOwn({ user, body }: Fields): boolean {
  return (
    isFields(user) &&
    user["login"] === AUTHOR &&
    user["type"] === "Bot" &&
    typeof body === "string" &&
    body.startsWith(COMMENT_MARK)
  );
}

/** A number as it goes in an address. */
function idOf(value: unknown, what: string): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new GitHubError(`the number of the ${what} is not valid`);
  }
  return String(value);
}

/** A commit as it goes in an address. */
function checkCommit(commit: string): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new GitHubError("the commit is not valid");
  }
  return commit;
}

function toPull(value: unknown): Pull {
  if (isFields(value) && isFields(value["head"]) && isFields(value["base"])) {
    const { number, title, head, base } = value;
    const { sha, ref: branch } = head;
    const { ref } = base;
    if (
      typeof number === "number" &&
      typeof title === "string" &&
      typeof sha === "string" &&
      typeof branch === "string" &&
      typeof ref === "string"
    ) {
      return { number, head: sha, base: ref, branch, title };
    }
  }
  throw new GitHubError("GitHub answered no pull request");
}

export function createGitHub(options: GitHubOptions): GitHub {
  const { api, token, repository, timeoutMs = TIMEOUT_MS } = options;
  // Before any address is made with it.
  if (!REPOSITORY_NAME.test(repository)) {
    throw new GitHubError("the name of the repository is not valid");
  }

  async function request(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const what = `${method} /repos/${repository}${path}`;
    let answer: Response;
    let text: string;
    try {
      answer = await fetch(`${api}/repos/${repository}${path}`, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "kletus",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // The token does not go anywhere else.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await answer.text();
    } catch {
      // The reason of fetch can carry the address and the headers.
      throw new GitHubError(`GitHub did not answer to ${what}`);
    }
    if (!answer.ok) {
      throw new GitHubError(
        `GitHub answered ${String(answer.status)} to ${what}`,
      );
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new GitHubError(`GitHub answered no JSON to ${what}`);
    }
  }

  /** Each item of a list, page by page, until one page is not full. */
  async function* items(
    path: string,
    filter: Record<string, string> = {},
  ): AsyncGenerator<Fields> {
    for (let page = 1; ; page += 1) {
      const query = new URLSearchParams({
        ...filter,
        per_page: String(PAGE),
        page: String(page),
      });
      const list = await request("GET", `${path}?${query.toString()}`);
      if (!Array.isArray(list) || !list.every(isFields)) {
        throw new GitHubError(`GitHub answered no list to GET ${path}`);
      }
      yield* list;
      if (list.length < PAGE) return;
    }
  }

  return {
    async comment(pull, body) {
      const path = `/issues/${idOf(pull, "pull request")}/comments`;
      // GitHub gives the oldest first.
      for await (const item of items(path)) {
        if (isOwn(item)) {
          const id = idOf(item["id"], "comment");
          await request("PATCH", `/issues/comments/${id}`, { body });
          return;
        }
      }
      await request("POST", path, { body });
    },

    async readPull(pull) {
      const path = `/pulls/${idOf(pull, "pull request")}`;
      return toPull(await request("GET", path));
    },

    async openPulls(commit, base) {
      const head = checkCommit(commit);
      const pulls: Pull[] = [];
      // Not the list of the commit: GitHub promises the open ones there only
      // when the commit is not in the default branch.
      for await (const item of items("/pulls", { state: "open", base })) {
        const pull = toPull(item);
        if (pull.head === head) pulls.push(pull);
      }
      return pulls;
    },

    async setStatus(commit, { context, state, description, url }) {
      await request("POST", `/statuses/${checkCommit(commit)}`, {
        context,
        state,
        description: description.slice(0, MAX_DESCRIPTION),
        target_url: url,
      });
    },
  };
}
