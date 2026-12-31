import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { expect, test } from "vitest";
import { parse } from "yaml";

interface Step {
  name?: string;
  uses?: string;
  run?: string;
}

interface Job {
  if?: string;
  needs?: string[];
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

/** The file that calls the gate on the pull requests of this repository. */
const loadCaller = (): Workflow =>
  parse(
    readFileSync(
      new URL("../../.github/workflows/gate.yml", import.meta.url),
      "utf8",
    ),
  ) as Workflow;

const PULL = "github.event.pull_request";
const MERGED = "steps.merge.outputs.merged == 'yes'";

/** The permissions of each job, whole. */
const PERMISSIONS: Record<string, unknown> = {
  start: { statuses: "write" },
  read: { contents: "read" },
  run: {},
  verdict: { "pull-requests": "write", statuses: "write" },
};
const LIMITS: Record<string, unknown> = {
  start: 5,
  read: "${{ inputs.read-timeout }}",
  run: "${{ inputs.run-timeout }}",
  verdict: 5,
};
/** What each job waits for, and when it runs. */
const ORDER: Record<string, [needs?: string[], condition?: string]> = {
  start: [],
  read: [],
  run: [["read"], "needs.read.outputs.change != ''"],
  verdict: [["start", "read", "run"], "${{ !cancelled() }}"],
};
/** Another job gets an artifact by its number, never by its name. */
const ATTEMPT = "${{ github.run_attempt }}";
const REPORT = "${{ steps.report.outputs.artifact-id }}";
const OUTPUTS: Record<string, unknown> = {
  read: {
    attempt: ATTEMPT,
    kletus: "${{ steps.kletus.outputs.artifact-id }}",
    report: REPORT,
    change: "${{ steps.change.outputs.artifact-id }}",
  },
  run: { attempt: ATTEMPT, report: REPORT },
};
/** Every setting a job may have. Only `read` has an environment. */
const SETTINGS =
  /^(?:start|read|run|verdict)\.(?:name|needs|if|runs-on|timeout-minutes|permissions|outputs|steps)$|^read\.env$/;
const WITH_TOKEN = ["start", "verdict"];

const HEAD = `\${{ ${PULL}.head.sha }}`;
const BASE = `\${{ ${PULL}.base.ref }}`;
const TITLES = {
  KLETUS_BASE_REF: BASE,
  KLETUS_BRANCH: `\${{ ${PULL}.head.ref }}`,
  KLETUS_TITLE: `\${{ ${PULL}.title }}`,
};
const STATUS = {
  env: {
    GITHUB_TOKEN: "${{ github.token }}",
    KLETUS_HEAD: HEAD,
    KLETUS_BASE_REF: BASE,
    KLETUS_RUN_URL:
      "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}",
  },
};
const NODE = {
  uses: "actions/setup-node",
  with: {
    "node-version": "${{ inputs.node-version }}",
    "package-manager-cache": false,
  },
};
const upload = (id: string, name: string, path: string): object => ({
  id,
  uses: "actions/upload-artifact",
  with: { name, path, "if-no-files-found": "error", "retention-days": 1 },
});
/** By its number, and to a folder of its own. */
const download = (id: string, folder: string): object => ({
  uses: "actions/download-artifact",
  with: {
    "artifact-ids": `\${{ steps.ids.outputs.${id} }}`,
    path: `\${{ runner.temp }}/${folder}`,
  },
});
/** A report that does not arrive is an answer: the result is incomplete. */
const downloadReport = (id: string): object => ({
  if: `steps.ids.outputs.${id} != ''`,
  "continue-on-error": true,
  ...download(id, `report-${id}`),
});
const REPORT_FILE = "${{ runner.temp }}/report/report.json";

/**
 * The steps of each job, in order, each one whole but for its script and the
 * commit of its action. In `read`, Kletus is on its way before anything of
 * the change is on the machine.
 */
const STEPS: Record<string, Record<string, object>> = {
  start: { "Set the status to pending": STATUS },
  read: {
    "Get Kletus, at the commit of this file": {
      uses: "actions/checkout",
      with: {
        repository: "${{ job.workflow_repository }}",
        ref: "${{ job.workflow_sha }}",
        path: "kletus",
        "persist-credentials": false,
      },
    },
    "Install Node": NODE,
    "Build Kletus": { "working-directory": "kletus" },
    "Install gitleaks": { "working-directory": "${{ runner.temp }}" },
    "Keep the built Kletus": upload(
      "kletus",
      "kletus",
      "kletus/dist\nkletus/package.json\nkletus/node_modules\n",
    ),
    "Get the change, as data": {
      uses: "actions/checkout",
      with: {
        repository: "${{ github.repository }}",
        ref: HEAD,
        path: "change",
        "fetch-depth": 0,
        "persist-credentials": false,
        "allow-unsafe-pr-checkout": true,
      },
    },
    "Merge the change into its base": {
      id: "merge",
      "working-directory": "change",
      env: {
        KLETUS_HEAD: HEAD,
        KLETUS_BASE_REF: BASE,
        GIT_LFS_SKIP_SMUDGE: "1",
        GIT_AUTHOR_NAME: "Kletus",
        GIT_AUTHOR_EMAIL: "kletus@example.invalid",
        GIT_COMMITTER_NAME: "Kletus",
        GIT_COMMITTER_EMAIL: "kletus@example.invalid",
      },
    },
    "Run the checks that only read": {
      if: MERGED,
      "working-directory": "change",
      env: TITLES,
    },
    "Keep the report": upload("report", "report-read", REPORT_FILE),
    "Pack the merged change": { if: MERGED },
    "Keep the merged change": {
      if: MERGED,
      ...upload("change", "change", "${{ runner.temp }}/change.tar"),
    },
  },
  run: {
    "Check the numbers of Kletus and the change": {
      id: "ids",
      env: {
        KLETUS_ID: "${{ needs.read.outputs.kletus }}",
        CHANGE_ID: "${{ needs.read.outputs.change }}",
      },
    },
    "Install Node": NODE,
    "Get Kletus": download("kletus", "kletus"),
    "Get the merged change": download("change", "change"),
    "Unpack the merged change": {},
    "Prepare the repository": {
      "working-directory": "change",
      env: { KLETUS_SETUP: "${{ inputs.setup }}" },
    },
    "Run the checks that run code": {
      "working-directory": "change",
      env: TITLES,
    },
    "Keep the report of the code": upload("report", "report-run", REPORT_FILE),
  },
  verdict: {
    "Check the numbers of Kletus and the reports": {
      id: "ids",
      env: {
        KLETUS_ID: "${{ needs.read.outputs.kletus }}",
        READ_ID: "${{ needs.read.outputs.report }}",
        RUN_ID: "${{ needs.run.outputs.report }}",
      },
    },
    "Install Node": NODE,
    "Get the report of the code": downloadReport("run"),
    "Get the report of the reading": downloadReport("read"),
    "Get Kletus": download("kletus", "kletus"),
    "Publish the result": {
      id: "publish",
      env: {
        ...STATUS.env,
        ...TITLES,
        KLETUS_PR: `\${{ ${PULL}.number }}`,
        KLETUS_READ_ATTEMPT: "${{ needs.read.outputs.attempt }}",
        KLETUS_RUN_ATTEMPT: "${{ needs.run.outputs.attempt }}",
      },
    },
    "Say that the gate could not run": {
      if: "${{ !cancelled() && steps.publish.outputs.answered != 'yes' }}",
      ...STATUS,
    },
  },
};

const COULD_NOT = "Say that the gate could not run";
const NUMBERS_RUN = "Check the numbers of Kletus and the change";
const NUMBERS_VERDICT = "Check the numbers of Kletus and the reports";
/** What the script of a step cannot lose. */
const KEPT: [step: string, text: string][] = [
  [COULD_NOT, '"kletus/${KLETUS_BASE_REF}"'],
  [COULD_NOT, "--fail "],
  [COULD_NOT, "/statuses/${KLETUS_HEAD}"],
  [COULD_NOT, 'state: "error"'],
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
  ["Run the checks that only read", 'test "${code}" -le 2\n'],
  ["Build Kletus", "npm prune --omit=dev --ignore-scripts"],
  [NUMBERS_RUN, '[[ "${KLETUS_ID}" =~ ^[0-9]+$ ]] || exit 1'],
  [NUMBERS_RUN, '[[ "${CHANGE_ID}" =~ ^[0-9]+$ ]] || exit 1'],
  ["Unpack the merged change", 'tar -xf "${RUNNER_TEMP}/change/change.tar"'],
  ["Prepare the repository", 'bash -euo pipefail "${RUNNER_TEMP}/setup.sh"'],
  ["Run the checks that run code", 'cli.js" gate --only=run --json'],
  ["Run the checks that run code", '"--base=refs/remotes/origin/${KLETUS_BASE'],
  ["Run the checks that run code", '"--branch=${KLETUS_BRANCH}"'],
  ["Run the checks that run code", '"--title=${KLETUS_TITLE}"'],
  ["Run the checks that run code", 'test "${code}" -le 2\n'],
  [NUMBERS_VERDICT, '[[ "${KLETUS_ID}" =~ ^[0-9]+$ ]] || exit 1'],
  [NUMBERS_VERDICT, 'if [[ "${READ_ID}" =~ ^[0-9]+$ ]]; then'],
  [NUMBERS_VERDICT, 'if [[ "${RUN_ID}" =~ ^[0-9]+$ ]]; then'],
  ["Publish the result", '"--read=${RUNNER_TEMP}/report-read/report.json"'],
  ["Publish the result", '"--run=${RUNNER_TEMP}/report-run/report.json"'],
  ["Publish the result", "if grep --quiet '^kletus gate: '"],
  ["Publish the result", 'exit "${code}"\n'],
];

const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;

/** The whole of what an expression may name. `toJSON(github)` has the token. */
const NAMES =
  /^(?:github\.(?:token|repository|server_url|run_id|run_attempt|event\.pull_request\.(?:number|title|head\.sha|head\.ref|base\.ref))|job\.workflow_(?:repository|sha)|runner\.temp|inputs\.(?:setup|node-version|read-timeout|run-timeout)|steps\.(?:kletus|report|change)\.outputs\.artifact-id|steps\.ids\.outputs\.(?:kletus|change|read|run)|needs\.read\.outputs\.(?:attempt|kletus|report|change)|needs\.run\.outputs\.(?:attempt|report)|!cancelled\(\)(?: && steps\.publish\.outputs\.answered != 'yes')?)$/;

const same = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

/** Every expression of a part of the workflow, without its braces. */
const expressions = (part: unknown): string[] =>
  [...JSON.stringify([part]).matchAll(/\$\{\{(.*?)\}\}/g)].map((match) =>
    (match[1] ?? "").trim(),
  );

const stepsOf = (workflow: Workflow): Step[] =>
  Object.values(workflow.jobs).flatMap(({ steps }) => steps);

function stepProblems(id: string, step: Step, place: number): string[] {
  const found: string[] = [];
  const { name = "", uses, run, ...rest } = step;
  const action = uses?.split("@")[0];
  const whole = action === undefined ? rest : { ...rest, uses: action };
  if (!same(whole, STEPS[id]?.[name])) {
    found.push(`${id}: other step ${String(place)}`);
  }
  for (const [owner, text] of KEPT) {
    if (owner === name && run?.includes(text) !== true) {
      found.push(`${name}: lost ${text}`);
    }
  }
  if (uses !== undefined && !PINNED.test(uses)) {
    found.push(`${id}: ${uses} is not pinned to a commit`);
  }
  if (run?.includes("${{") === true) {
    found.push(`${id}: an expression inside a script`);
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
    if (!same([job.needs, job.if], [ORDER[id]?.[0], ORDER[id]?.[1]])) {
      found.push(`${id}: other order`);
    }
    if (!Object.keys(job).every((key) => SETTINGS.test(`${id}.${key}`))) {
      found.push(`${id}: other settings`);
    }
    if (!same(job.outputs, OUTPUTS[id])) found.push(`${id}: other outputs`);
    if (!WITH_TOKEN.includes(id) && expressions(job).includes("github.token")) {
      found.push(`${id}: gets the token`);
    }
    if (job["runs-on"] !== "ubuntu-26.04") found.push(`${id}: other runner`);
    if (job["timeout-minutes"] !== LIMITS[id]) {
      found.push(`${id}: other time limit`);
    }
    const names = job.steps.map(({ name }) => name);
    if (!same(names, Object.keys(STEPS[id] ?? {}))) {
      found.push(`${id}: other steps`);
    }
    found.push(...job.steps.flatMap((step, i) => stepProblems(id, step, i)));
  }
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

/** Puts the value in that place of the file. */
function damage(workflow: Workflow, path: string, value: unknown): void {
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  let place: object = workflow;
  for (const key of keys) {
    if (!Reflect.has(place, key)) Reflect.set(place, key, {});
    place = Reflect.get(place, key) as object;
  }
  Reflect.set(place, last, value);
}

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
  ["jobs.read.steps.11", { run: "npm ci" }, "read: other steps"],
  [
    "jobs.read.steps.1.uses",
    "a/b@v7",
    "read: a/b@v7 is not pinned to a commit",
  ],
  ["jobs.read.steps.2.run", TOKEN, "read: an expression inside a script"],
  ["jobs.read.steps.7.if", undefined, "read: other step 7"],
  ["jobs.read.steps.7.continue-on-error", true, "read: other step 7"],
  ["jobs.read.steps.6.working-directory", undefined, "read: other step 6"],
  ["jobs.read.steps.6.env.GIT_LFS_SKIP_SMUDGE", "0", "read: other step 6"],
  ["jobs.read.steps.5.with.repository", undefined, "read: other step 5"],
  ["jobs.read.steps.5.with.persist-credentials", true, "read: other step 5"],
  ["jobs.run.permissions", undefined, "run: other permissions"],
  ["jobs.run.permissions.contents", "read", "run: other permissions"],
  ["jobs.run.env.A", TOKEN, "run: gets the token"],
  ["jobs.run.needs", [], "run: other order"],
  ["jobs.run.if", undefined, "run: other order"],
  ["jobs.run.env.A", "a", "run: other settings"],
  ["jobs.run.steps.3.uses", "actions/checkout@v7", "run: other step 3"],
  ["jobs.verdict.permissions.contents", "write", "verdict: other permissions"],
  ["jobs.verdict.needs", ["read", "run"], "verdict: other order"],
  ["jobs.verdict.continue-on-error", true, "verdict: other settings"],
  ["jobs.verdict.if", "always()", "verdict: other order"],
  ["jobs.verdict.steps.2.if", undefined, "verdict: other step 2"],
  ["jobs.verdict.steps.2.continue-on-error", false, "verdict: other step 2"],
  ["jobs.verdict.steps.2.with.path", "kletus", "verdict: other step 2"],
  ["jobs.verdict.steps.4.with.name", "kletus", "verdict: other step 4"],
  ["jobs.verdict.steps.5.env.KLETUS_RUN_ATTEMPT", "1", "verdict: other step 5"],
  ["jobs.verdict.steps.6.if", "failure()", "verdict: other step 6"],
])("the check catches %s as %j", (path, value, problem) => {
  const workflow = load();
  damage(workflow, path, value);
  expect(problems(workflow)).toContain(problem);
});

/** The whole file but for its setup. */
const CALLER = {
  name: "Gate",
  on: {
    pull_request_target: {
      branches: ["main"],
      types: ["opened", "synchronize", "reopened", "edited"],
    },
  },
  permissions: {},
  jobs: {
    gate: {
      name: "gate",
      if: "github.event.action != 'edited' || github.event.changes.title || github.event.changes.base",
      permissions: {
        contents: "read",
        "pull-requests": "write",
        statuses: "write",
      },
      uses: "./.github/workflows/kletus.yml",
      with: {},
    },
  },
};

/** The commands that prepare this repository, with the gitleaks of `read`. */
function expectedSetup(): string {
  const { GITLEAKS_VERSION: version = "", GITLEAKS_SHA256: hash = "" } =
    load().jobs.read?.env ?? {};
  expect(version).not.toBe("");
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  return `(
  cd "\${RUNNER_TEMP}"
  curl --fail --silent --show-error --location --output gitleaks.tar.gz \\
    "https://github.com/gitleaks/gitleaks/releases/download/v${version}/gitleaks_${version}_linux_x64.tar.gz"
  echo "${hash}  gitleaks.tar.gz" | sha256sum --check
  mkdir gitleaks
  tar -xzf gitleaks.tar.gz -C gitleaks gitleaks
  echo "\${RUNNER_TEMP}/gitleaks" >> "\${GITHUB_PATH}"
)
npm ci
`;
}

function expectedCaller(): object {
  const expected = structuredClone(CALLER);
  Reflect.set(expected.jobs.gate.with, "setup", expectedSetup());
  return expected;
}

test("the file that calls the gate is the expected one", () => {
  expect(loadCaller()).toStrictEqual(expectedCaller());
});

test.each<[path: string, value: unknown]>([
  ["on.pull_request", {}],
  ["on.pull_request_target.branches", undefined],
  ["on.pull_request_target.types", ["opened", "synchronize", "reopened"]],
  ["permissions", undefined],
  ["env.A", "a"],
  ["concurrency", "gate"],
  ["jobs.more", { steps: [] }],
  ["jobs.gate.if", undefined],
  ["jobs.gate.permissions", "write-all"],
  ["jobs.gate.permissions.contents", "write"],
  ["jobs.gate.uses", "a/b/.github/workflows/kletus.yml@main"],
  ["jobs.gate.secrets", "inherit"],
  ["jobs.gate.with.setup", "npm ci\n"],
  ["jobs.gate.with.run-timeout", 60],
])("the check catches the caller with %s as %j", (path, value) => {
  const caller = loadCaller();
  damage(caller, path, value);
  expect(caller).not.toEqual(expectedCaller());
});
