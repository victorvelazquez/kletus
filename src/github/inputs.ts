// What the last job of the gate starts from: its environment, and the files
// with the reports of the two halves. Both are looked at before anything is
// sent to GitHub.

import { lstatSync, readFileSync } from "node:fs";
import { MAX_REPORT } from "../core/report/index.js";
import type { Half, HalfText } from "../core/report/index.js";
import { REPOSITORY_NAME } from "./client.js";
import type { GitHubOptions, Pull } from "./client.js";

export interface InputOptions {
  /** The files with the reports of the two halves. */
  read: string;
  run: string;
  env: Readonly<Record<string, string | undefined>>;
}

export interface Inputs {
  github: GitHubOptions;
  /** The pull request as it was when the gate started. */
  judged: Pull;
  /** The address of the run. It is safe as the target of a Markdown link. */
  url: string;
  read: HalfText;
  run: HalfText;
}

export type ReadInputs =
  | { ok: true; inputs: Inputs }
  /** One sentence. It names the variables and never says their values. */
  | { ok: false; problem: string };

const NUMBER = /^[1-9]\d{0,14}$/;
/** Text of the pull request: whatever it says, only the empty one is bad. */
const SOME = /[^]/;
const ANY = /^/;

/** What the environment has to have, and the shape of each one. */
const VARIABLES = {
  GITHUB_TOKEN: /^[\x21-\x7e]+$/,
  // With no slash at the end: the paths that go after it start with one.
  GITHUB_API_URL: /^https?:\/\/[\w.-]+(?::\d+)?(?:\/[\w.-]+)*$/,
  GITHUB_REPOSITORY: REPOSITORY_NAME,
  GITHUB_RUN_ATTEMPT: NUMBER,
  KLETUS_PR: NUMBER,
  // The last commit of the pull request, not the merge commit of the reports.
  KLETUS_HEAD: /^[0-9a-f]{40}$/,
  KLETUS_BASE_REF: SOME,
  KLETUS_BRANCH: SOME,
  KLETUS_TITLE: SOME,
  KLETUS_RUN_URL: /^https:\/\/[\w.:/-]{1,500}$/,
  // Not looked at here: the one of "run" comes from the job that runs code of
  // the change, and a bad one has to end in a report, like a missing file.
  KLETUS_READ_ATTEMPT: ANY,
  KLETUS_RUN_ATTEMPT: ANY,
} as const;

type Name = keyof typeof VARIABLES;

/** The text of the report of a half, or in one sentence why there is none. */
function readHalf(
  path: string,
  half: Half,
  attempt: string,
  current: string,
): HalfText {
  const missing = `The half "${half}" left no report: its job did not finish.`;
  // Its job did not get to say it. A file would be of nobody knows when.
  if (attempt === "") return { missing };
  if (attempt !== current) {
    return {
      missing: `The half "${half}" is of another attempt: use "Re-run all jobs".`,
    };
  }
  try {
    // Not stat: a link would be read as the file it points to.
    const file = lstatSync(path);
    if (!file.isFile() || file.size > MAX_REPORT) {
      return {
        missing: `The report of the half "${half}" is not a file of up to ${String(MAX_REPORT)} bytes.`,
      };
    }
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { missing };
    return { missing: `The report of the half "${half}" could not be read.` };
  }
}

/**
 * Reads the environment and the two files. A bad environment is a problem of
 * the workflow, and there is nowhere to publish; a report that is not there is
 * not: it says why, for joinReports.
 */
export function readInputs({ read, run, env }: InputOptions): ReadInputs {
  const names = Object.keys(VARIABLES) as Name[];
  const wrong = names.filter((name) => {
    const value = env[name];
    return value === undefined || !VARIABLES[name].test(value);
  });
  if (wrong.length > 0) {
    const problem = `The environment does not have a valid ${wrong.join(", ")}`;
    return { ok: false, problem };
  }

  const get = (name: Name): string => env[name] ?? "";
  const current = get("GITHUB_RUN_ATTEMPT");
  return {
    ok: true,
    inputs: {
      github: {
        api: get("GITHUB_API_URL"),
        token: get("GITHUB_TOKEN"),
        repository: get("GITHUB_REPOSITORY"),
      },
      judged: {
        number: Number(get("KLETUS_PR")),
        head: get("KLETUS_HEAD"),
        base: get("KLETUS_BASE_REF"),
        branch: get("KLETUS_BRANCH"),
        title: get("KLETUS_TITLE"),
      },
      url: get("KLETUS_RUN_URL"),
      read: readHalf(read, "read", get("KLETUS_READ_ATTEMPT"), current),
      run: readHalf(run, "run", get("KLETUS_RUN_ATTEMPT"), current),
    },
  };
}
