import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  run?: string;
}

interface Job {
  "runs-on"?: string;
  "timeout-minutes"?: unknown;
  permissions?: unknown;
  env?: Record<string, string>;
  outputs?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: unknown;
  env?: Record<string, string>;
  concurrency?: unknown;
  defaults?: unknown;
  jobs: Record<string, Job>;
}

const TEXT = readFileSync(
  new URL("../../.github/workflows/kletus.yml", import.meta.url),
  "utf8",
);
const load = (): Workflow => parse(TEXT) as Workflow;

const PULL = "github.event.pull_request";
const MERGED = "steps.merge.outputs.merged == 'yes'";

/** The permissions of each job, whole. */
const PERMISSIONS: Record<string, unknown> = {
  start: { statuses: "write" },
  read: { contents: "read" },
};
const LIMITS: Record<string, unknown> = {
  start: 5,
  read: "${{ inputs.read-timeout }}",
};
/** Another job gets an artifact by its number, never by its name. */
const OUTPUTS = {
  attempt: "${{ github.run_attempt }}",
  kletus: "${{ steps.kletus.outputs.artifact-id }}",
  report: "${{ steps.report.outputs.artifact-id }}",
  change: "${{ steps.change.outputs.artifact-id }}",
};
const WITH_TOKEN = ["start"];

/**
 * The steps of each job, in order, with their conditions. Kletus is on its
 * way before anything of the change is on the machine.
 */
const STEPS: Record<string, [name: string, condition?: string][]> = {
  start: [["Set the status to pending"]],
  read: [
    ["Get Kletus, at the commit of this file"],
    ["Install Node"],
    ["Build Kletus"],
    ["Install gitleaks"],
    ["Keep the built Kletus"],
    ["Get the change, as data"],
    ["Merge the change into its base"],
    ["Run the checks that only read", MERGED],
    ["Keep the report"],
    ["Pack the merged change", MERGED],
    ["Keep the merged change", MERGED],
  ],
};

/** What each checkout gets, whole. */
const CHECKOUTS = [
  {
    repository: "${{ job.workflow_repository }}",
    ref: "${{ job.workflow_sha }}",
    path: "kletus",
    "persist-credentials": false,
  },
  {
    repository: "${{ github.repository }}",
    ref: "${{ github.event.pull_request.head.sha }}",
    path: "change",
    "fetch-depth": 0,
    "persist-credentials": false,
    "allow-unsafe-pr-checkout": true,
  },
];

const HEAD = `\${{ ${PULL}.head.sha }}`;
const BASE = `\${{ ${PULL}.base.ref }}`;
/** The environment of each step that has one, whole. */
const ENVIRONMENTS: Record<string, Record<string, string>> = {
  "Set the status to pending": {
    GITHUB_TOKEN: "${{ github.token }}",
    KLETUS_HEAD: HEAD,
    KLETUS_BASE_REF: BASE,
    KLETUS_RUN_URL:
      "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
  },
  "Merge the change into its base": {
    KLETUS_HEAD: HEAD,
    KLETUS_BASE_REF: BASE,
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_AUTHOR_NAME: "Kletus",
    GIT_AUTHOR_EMAIL: "kletus@example.invalid",
    GIT_COMMITTER_NAME: "Kletus",
    GIT_COMMITTER_EMAIL: "kletus@example.invalid",
  },
  "Run the checks that only read": {
    KLETUS_BASE_REF: BASE,
    KLETUS_BRANCH: `\${{ ${PULL}.head.ref }}`,
    KLETUS_TITLE: `\${{ ${PULL}.title }}`,
  },
};

/** What the script of a step cannot lose. */
const KEPT: [step: string, text: string][] = [
  ["Set the status to pending", '"kletus/${KLETUS_BASE_REF}"'],
  ["Set the status to pending", 'state: "pending"'],
  ["Set the status to pending", "--fail "],
  ["Set the status to pending", "/statuses/${KLETUS_HEAD}"],
  ["Build Kletus", "npm ci --ignore-scripts"],
  ["Install gitleaks", "| sha256sum --check"],
  ["Merge the change into its base", "git checkout --quiet --force --detach"],
  ["Merge the change into its base", '_REF}" > /dev/null 2>&1'],
  ["Merge the change into its base", "git merge --no-ff --quiet --no-stat"],
  ["Merge the change into its base", '_HEAD}" > /dev/null 2>&1 || code=$?'],
  ["Merge the change into its base", '[ -n "$(git ls-files --unmerged)" ]'],
  ["Merge the change into its base", "exit 1\nfi"],
  ["Run the checks that only read", "gate --only=read --json"],
  [
    "Run the checks that only read",
    '"--base=refs/remotes/origin/${KLETUS_BASE',
  ],
  ["Run the checks that only read", '"--branch=${KLETUS_BRANCH}"'],
  ["Run the checks that only read", '"--title=${KLETUS_TITLE}"'],
  ["Run the checks that only read", 'test "${code}" -le 2'],
];

const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;

/** The whole of what an expression may name. `toJSON(github)` has the token. */
const NAMES =
  /^(?:github\.(?:token|repository|server_url|run_id|run_attempt|event\.pull_request\.(?:title|head\.sha|head\.ref|base\.ref))|job\.workflow_(?:repository|sha)|runner\.temp|inputs\.(?:node-version|read-timeout)|steps\.(?:kletus|report|change)\.outputs\.artifact-id)$/;

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** Every expression of a part of the workflow, without its braces. */
const expressions = (part: unknown): string[] =>
  [...JSON.stringify([part]).matchAll(/\$\{\{(.*?)\}\}/g)].map((match) =>
    (match[1] ?? "").trim(),
  );

const isAction = (step: Step, name: string): boolean =>
  step.uses?.startsWith(`actions/${name}@`) === true;

const stepsOf = (workflow: Workflow): Step[] =>
  Object.values(workflow.jobs).flatMap(({ steps }) => steps);

function stepProblems(id: string, step: Step): string[] {
  const found: string[] = [];
  const { name = "", uses, run = "", with: given = {} } = step;
  if (!same(step.env, ENVIRONMENTS[name])) {
    found.push(`${id}: other environment in ${name}`);
  }
  for (const [owner, text] of KEPT) {
    if (owner === name && !run.includes(text)) {
      found.push(`${name}: lost ${text}`);
    }
  }
  if (uses !== undefined && !PINNED.test(uses)) {
    found.push(`${id}: ${uses} is not pinned to a commit`);
  }
  if (run.includes("${{")) found.push(`${id}: an expression inside a script`);
  if (uses?.includes("/cache") === true) found.push(`${id}: uses the cache`);
  if (
    isAction(step, "setup-node") &&
    given["package-manager-cache"] !== false
  ) {
    found.push(`${id}: setup-node may use the cache`);
  }
  if (isAction(step, "upload-artifact")) {
    if (given["if-no-files-found"] !== "error") {
      found.push(`${id}: may keep nothing`);
    }
    if (given["retention-days"] !== 1) {
      found.push(`${id}: keeps an artifact for more than a day`);
    }
  }
  return found;
}

function problems(workflow: Workflow): string[] {
  const found: string[] = [];
  const { jobs } = workflow;
  if (!same(Object.keys(workflow.on), ["workflow_call"])) {
    found.push("something else than a workflow can start it");
  }
  if (!same(workflow.permissions, {})) {
    found.push("top-level permissions are not empty");
  }
  const concurrency = {
    group: `kletus-gate-\${{ ${PULL}.head.sha }}-\${{ ${PULL}.base.ref }}`,
    "cancel-in-progress": true,
  };
  if (!same(workflow.concurrency, concurrency)) {
    found.push("an old run may write over a new one");
  }
  // GitHub adds pipefail only when the shell is named.
  if (!same(workflow.defaults, { run: { shell: "bash" } })) {
    found.push("a script may hide an error");
  }
  if (!same(jobs["read"]?.outputs, OUTPUTS)) {
    found.push("read: other outputs");
  }
  if (!same(Object.keys(jobs), Object.keys(PERMISSIONS))) {
    found.push("the jobs are not the ones of the gate");
  }
  const all = JSON.stringify(workflow);
  if (/secrets/i.test(all)) found.push("names a secret");
  if (all.includes("cache-mode")) found.push("sets a cache mode");
  for (const name of expressions(workflow)) {
    if (!NAMES.test(name)) found.push(`an expression names ${name}`);
  }
  if (expressions([workflow.on, workflow.env]).length > 0) {
    found.push("an expression for every job");
  }

  for (const [id, job] of Object.entries(jobs)) {
    if (!same(job.permissions, PERMISSIONS[id])) {
      found.push(`${id}: other permissions`);
    }
    if (!WITH_TOKEN.includes(id) && expressions(job).includes("github.token")) {
      found.push(`${id}: gets the token`);
    }
    if (job["runs-on"] !== "ubuntu-26.04") found.push(`${id}: other runner`);
    if (job["timeout-minutes"] !== LIMITS[id]) {
      found.push(`${id}: other time limit`);
    }
    const steps = job.steps.map((step) => [step.name, step.if]);
    const expected = STEPS[id]?.map(([name, condition]) => [name, condition]);
    if (!same(steps, expected)) found.push(`${id}: other steps`);
    found.push(...job.steps.flatMap((step) => stepProblems(id, step)));
  }

  const checkouts = stepsOf(workflow)
    .filter((step) => isAction(step, "checkout"))
    .map((step) => step.with);
  if (!same(checkouts, CHECKOUTS)) found.push("a checkout gets something else");
  return found;
}

test("the workflow of the gate keeps its rules", () => {
  expect(problems(load())).toEqual([]);
});

test.each(KEPT)("the check catches %s without %s", (name, text) => {
  const workflow = load();
  const step = stepsOf(workflow).find((item) => item.name === name);
  if (step?.run === undefined) throw new Error(`no script in ${name}`);
  step.run = step.run.replace(text, "");
  expect(problems(workflow)).toEqual([`${name}: lost ${text}`]);
});

const CHECKOUT = "a checkout gets something else";
const TOKEN = "${{ github.token }}";

/** Each damage is a path of the file, with what goes there instead. */
test.each<[path: string, value: unknown, problem: string]>([
  ["on.push", {}, "something else than a workflow can start it"],
  ["permissions", undefined, "top-level permissions are not empty"],
  ["permissions.contents", "read", "top-level permissions are not empty"],
  ["concurrency", undefined, "an old run may write over a new one"],
  ["concurrency.group", "kletus", "an old run may write over a new one"],
  ["defaults", undefined, "a script may hide an error"],
  ["jobs.read.outputs.report", "report-read", "read: other outputs"],
  ["jobs.more", { steps: [] }, "the jobs are not the ones of the gate"],
  ["jobs.start.permissions.contents", "read", "start: other permissions"],
  ["jobs.read.permissions", undefined, "read: other permissions"],
  ["jobs.read.env.A", "${{ secrets.A }}", "names a secret"],
  ["jobs.read.cache-mode", "write", "sets a cache mode"],
  ["jobs.read.env.A", TOKEN, "read: gets the token"],
  ["env.A", TOKEN, "an expression for every job"],
  [
    "jobs.read.env.A",
    "${{ toJSON(github) }}",
    "an expression names toJSON(github)",
  ],
  ["jobs.start.runs-on", "ubuntu-latest", "start: other runner"],
  ["jobs.read.timeout-minutes", undefined, "read: other time limit"],
  ["jobs.read.steps.7.if", undefined, "read: other steps"],
  ["jobs.read.steps.11", { run: "npm ci" }, "read: other steps"],
  [
    "jobs.read.steps.1.uses",
    "a/b@v7",
    "read: a/b@v7 is not pinned to a commit",
  ],
  ["jobs.read.steps.2.run", TOKEN, "read: an expression inside a script"],
  ["jobs.read.steps.2.uses", "actions/cache@v5", "read: uses the cache"],
  ["jobs.read.steps.1.with", {}, "read: setup-node may use the cache"],
  [
    "jobs.read.steps.4.with.if-no-files-found",
    "warn",
    "read: may keep nothing",
  ],
  [
    "jobs.read.steps.10.with.retention-days",
    undefined,
    "read: keeps an artifact for more than a day",
  ],
  ["jobs.read.steps.0.with.ref", "main", CHECKOUT],
  ["jobs.read.steps.0.with.persist-credentials", undefined, CHECKOUT],
  ["jobs.read.steps.5.with.repository", undefined, CHECKOUT],
  ["jobs.read.steps.5.with.ref", "refs/pull/1/merge", CHECKOUT],
  ["jobs.read.steps.5.with.fetch-depth", undefined, CHECKOUT],
  ["jobs.read.steps.5.with.persist-credentials", undefined, CHECKOUT],
  [
    "jobs.read.steps.6.env.GIT_LFS_SKIP_SMUDGE",
    undefined,
    "read: other environment in Merge the change into its base",
  ],
  [
    "jobs.read.steps.7.env.KLETUS_TITLE",
    undefined,
    "read: other environment in Run the checks that only read",
  ],
])("the check catches %s as %j", (path, value, problem) => {
  const workflow = load();
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  let place: object = workflow;
  for (const key of keys) {
    if (!Reflect.has(place, key)) Reflect.set(place, key, {});
    place = Reflect.get(place, key) as object;
  }
  Reflect.set(place, last, value);
  expect(problems(workflow)).toContain(problem);
});
