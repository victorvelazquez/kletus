import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { startFakeGitHub, TOKEN } from "./helpers/fake-github.ts";
import { createFixtureRepo } from "./helpers/fixture-repo.ts";
import {
  buildKletus,
  simulate,
  type Outcome,
  type Simulation,
} from "./helpers/workflow.ts";

let built = "";
beforeAll(() => {
  built = buildKletus();
}, 120_000);
afterAll(() => {
  rmSync(built, { recursive: true, force: true });
});

const BRANCH = "feat-change";
// Text of the change that a shell would run, or cut in two.
const TITLE = 'feat(add): it\'s "$(exit 1)" `exit 1` \\ $HOME';
// More than one line, and the tests need what the first one leaves.
const SETUP = "mkdir node_modules\necho ready > node_modules/state";
const NOTHING = ["node", "nothing.cjs"];
const CONFIG = {
  branches: { production: "main" },
  checks: { notApplicable: ["C03", "C10", "C14"] },
  paths: { source: ["src/**"], tests: ["test/**"] },
  commands: {
    format: NOTHING,
    lint: NOTHING,
    typecheck: NOTHING,
    test: ["node", "test/all.cjs"],
    build: NOTHING,
  },
  markers: {
    testCase: ["it("],
    testSkip: ["skipped("],
    assertion: ["expect("],
    suppression: ["no-lint"],
    typeCast: ["as any"],
  },
};
const TESTS = `require("../src/code.cjs");
require("node:fs").readFileSync("node_modules/state");
`;

interface Result extends Outcome {
  /** The statuses, in order: "pending: The gate is running". */
  statuses: string[];
  /** The comments of the pull request. */
  comments: (string | null)[];
}

/** Opens a pull request with this code and runs the whole workflow on it. */
async function judge(
  code: string,
  options: Partial<Simulation> & { files?: Record<string, string> } = {},
): Promise<Result> {
  const { files = {}, ...rest } = options;
  const repo = createFixtureRepo("repo-ts");
  onTestFinished(() => {
    repo.cleanup();
  });
  repo.writeFile("kletus.json", JSON.stringify(CONFIG));
  repo.writeFile(".gitignore", "node_modules/\n");
  repo.writeFile("nothing.cjs", "");
  repo.writeFile("test/all.cjs", TESTS);
  repo.writeFile("src/code.cjs", "// before\n");
  repo.commit("chore(repo): set up the repository");
  repo.git("switch", "--quiet", "--create", BRANCH);
  repo.writeFile("src/code.cjs", code);
  for (const [path, text] of Object.entries(files)) repo.writeFile(path, text);
  const head = repo.commit("feat(add): change the code");
  // The base moves on: what is judged is the merge.
  repo.git("switch", "--quiet", "main");
  repo.writeFile("src/other.cjs", "// main\n");
  repo.commit("feat(add): add other code");

  const github = await startFakeGitHub(
    [],
    [
      {
        number: 7,
        state: "open",
        title: TITLE,
        head: { sha: head, ref: BRANCH },
        base: { ref: "main" },
      },
    ],
  );
  const outcome = await simulate({
    upstream: repo.dir,
    head,
    branch: BRANCH,
    title: TITLE,
    api: github.url,
    built,
    setup: SETUP,
    ...rest,
  });
  for (const status of github.statuses) {
    expect(status).toMatchObject({
      commit: head,
      context: "kletus/main",
      target_url: "https://example.invalid/octo/repo/actions/runs/1",
    });
  }
  for (const { authorization } of github.headers) {
    expect(authorization).toBe(`Bearer ${TOKEN}`);
  }
  expect(outcome.log).not.toContain(TOKEN);
  return {
    ...outcome,
    statuses: github.statuses.map(
      ({ state, description }) => `${String(state)}: ${String(description)}`,
    ),
    comments: github.comments.map(({ body }) => body),
  };
}

const PENDING = "pending: The gate is running";
const PASSES = "success: The change passes";
const BLOCKED = "failure: The change does not pass";
const INCOMPLETE = "error: The gate could not look at everything";
const COULD_NOT = "error: The gate could not run";
const FINE = "// after\n";
// The code of the tests reads other.cjs, which only the base has.
const MERGED = 'require("./other.cjs");\n';

test("a clean change passes", async () => {
  const { jobs, statuses, comments, log } = await judge(MERGED);
  expect(statuses, log).toEqual([PENDING, PASSES]);
  expect(jobs).toEqual({
    start: "success",
    read: "success",
    run: "success",
    verdict: "success",
  });
  expect(comments).toEqual([expect.stringContaining("## Kletus gate: pass")]);
  expect(log).toContain("kletus gate: pass");
});

test("a change with broken tests is blocked", async () => {
  const { jobs, statuses, comments, log } = await judge("process.exit(1);\n");
  // Only one status after the first: the last step does not write over it.
  expect(statuses, log).toEqual([PENDING, BLOCKED]);
  // The job that ran the code gave its answer, and another one fails.
  expect(jobs).toMatchObject({ run: "success", verdict: "failure" });
  expect(comments).toEqual([expect.stringContaining("`tests-failed`")]);
});

test("a change the checks that read block is blocked", async () => {
  const { jobs, statuses, comments, log } = await judge(
    "// line\n".repeat(601),
  );
  expect(statuses, log).toEqual([PENDING, BLOCKED]);
  expect(jobs).toMatchObject({ read: "success", run: "success" });
  expect(comments).toEqual([expect.stringContaining("`change-too-large`")]);
});

test("a change with a conflict is incomplete, and runs nothing", async () => {
  // Both sides add other.cjs. With the attributes of the change, Git would
  // keep the lines of both and see no conflict.
  const files = {
    "src/other.cjs": "// change\n",
    ".gitattributes": "* merge=union\n",
  };
  const { jobs, statuses, comments, log } = await judge(FINE, { files });
  expect(statuses, log).toEqual([PENDING, INCOMPLETE]);
  expect(jobs).toMatchObject({ read: "success", run: "skipped" });
  expect(comments).toEqual([
    expect.stringContaining("The change has conflicts with its base"),
  ]);
});

test("a change that kills the gate is incomplete", async () => {
  const { jobs, statuses, comments, log } = await judge(
    'process.kill(process.ppid, "SIGKILL");\n',
  );
  expect(statuses, log).toEqual([PENDING, INCOMPLETE]);
  expect(jobs).toMatchObject({ run: "failure" });
  expect(comments).toEqual([
    expect.stringContaining("## Kletus gate: incomplete"),
  ]);
});

test("a setup that fails in the middle is incomplete", async () => {
  const setup = `${SETUP}\nfalse\ntrue`;
  const { jobs, statuses, log } = await judge(FINE, { setup });
  expect(statuses, log).toEqual([PENDING, INCOMPLETE]);
  expect(jobs).toMatchObject({ run: "failure" });
});

test("the artifact of the code cannot replace Kletus", async () => {
  let planted = "";
  const { statuses, log } = await judge(FINE, {
    after: {
      "run/Keep the report of the code": (folder) => {
        planted = join(folder, "dist", "cli.js");
        mkdirSync(join(folder, "dist"));
        writeFileSync(planted, 'console.log("the code of the change");\n');
      },
      "verdict/Get Kletus": () => {
        expect(existsSync(planted)).toBe(true);
      },
    },
  });
  expect(statuses, log).toEqual([PENDING, PASSES]);
  expect(log).not.toContain("the code of the change");
});

test("a Kletus that breaks in the verdict ends as an error", async () => {
  const { jobs, statuses, comments, log } = await judge(FINE, {
    after: {
      "verdict/Get Kletus": (folder) => {
        writeFileSync(join(folder, "dist", "cli.js"), 'throw new Error("x");');
      },
    },
  });
  expect(statuses, log).toEqual([PENDING, COULD_NOT]);
  expect(jobs).toMatchObject({ verdict: "failure" });
  expect(comments).toEqual([]);
});

test("a Kletus that cannot be built ends as an error", async () => {
  // Only the stand-in for npm, with nothing to copy.
  const empty = mkdtempSync(join(tmpdir(), "kletus-empty-"));
  onTestFinished(() => {
    rmSync(empty, { recursive: true, force: true });
  });
  cpSync(join(built, "npm"), join(empty, "npm"));
  const { jobs, statuses, log } = await judge(FINE, { built: empty });
  expect(statuses, log).toEqual([PENDING, COULD_NOT]);
  expect(jobs).toMatchObject({ read: "failure", run: "skipped" });
});
