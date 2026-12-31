// Runs the jobs of the workflow of the gate on this machine: the script of
// each step as it is in the file, and a stand-in for each action. Nothing uses
// the network: "npm" is a script that puts a Kletus built before the tests.

import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { text as readText } from "node:stream/consumers";
import { onTestFinished } from "vitest";
import { parse } from "yaml";
import { REPOSITORY, TOKEN } from "./fake-github.ts";

interface Step {
  id?: string;
  name: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  "working-directory"?: string;
  "continue-on-error"?: boolean;
}

interface Job {
  if?: string;
  needs?: string[];
  env?: Record<string, string>;
  outputs?: Record<string, string>;
  steps: Step[];
}

export interface Simulation {
  /** The folder of the repository the pull request goes into. */
  upstream: string;
  head: string;
  branch: string;
  title: string;
  /** The address of the API. */
  api: string;
  /** The folder buildKletus made. */
  built: string;
  setup: string;
  /**
   * What happens after a step, by "job/step". It receives the folder of the
   * artifact, or for a script the temporary folder of the job.
   */
  after?: Record<string, (folder: string) => void>;
}

export interface Outcome {
  /** How each job ended. */
  jobs: Record<string, string>;
  /** What every step printed. */
  log: string;
}

const ROOT = join(import.meta.dirname, "..", "..");
const NPM = `#!/bin/bash
built="$(dirname "$0")"
case "$*" in
  "ci --ignore-scripts") cp -R "$built/node_modules" . ;;
  "run build") cp -R "$built/dist" . ;;
  "prune --omit=dev --ignore-scripts") ;;
  *) echo "npm $*: not expected"; exit 1 ;;
esac
`;

/**
 * Builds Kletus in a new folder, with a stand-in for npm that copies it. Not
 * in dist/, which another test file writes at the same time.
 */
export function buildKletus(): string {
  const built = mkdtempSync(join(tmpdir(), "kletus-built-"));
  const tsc = join(ROOT, "node_modules", ".bin", "tsc");
  const args = ["-p", "tsconfig.build.json", "--outDir", join(built, "dist")];
  const build = spawnSync(tsc, args, { cwd: ROOT, encoding: "utf8" });
  if (build.status !== 0) throw new Error(`no build:\n${build.stdout}`);
  const yaml = join("node_modules", "yaml");
  cpSync(join(ROOT, yaml), join(built, yaml), { recursive: true });
  writeFileSync(join(built, "npm"), NPM);
  chmodSync(join(built, "npm"), 0o755);
  return built;
}

const words = (list: string): string[] => list.split("\n").filter(Boolean);

export async function simulate(options: Simulation): Promise<Outcome> {
  const file = join(ROOT, ".github", "workflows", "kletus.yml");
  const workflow = parse(readFileSync(file, "utf8")) as {
    jobs: Record<string, Job>;
  };
  const root = mkdtempSync(join(tmpdir(), "kletus-jobs-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  let artifacts = 0;
  const outcome: Outcome = { jobs: {}, log: "" };
  /** What the expressions of every job may name. */
  const shared = new Map([
    ["github.token", TOKEN],
    ["github.repository", REPOSITORY],
    ["github.server_url", "https://example.invalid"],
    ["github.run_id", "1"],
    ["github.run_attempt", "1"],
    ["github.event.pull_request.number", "7"],
    ["github.event.pull_request.title", options.title],
    ["github.event.pull_request.head.sha", options.head],
    ["github.event.pull_request.head.ref", options.branch],
    ["github.event.pull_request.base.ref", "main"],
    ["job.workflow_repository", "kletus"],
    ["inputs.setup", options.setup],
  ]);

  const runJob = async (id: string, job: Job): Promise<boolean> => {
    const temp = join(root, id, "temp");
    const workspace = join(root, id, "workspace");
    mkdirSync(temp, { recursive: true });
    mkdirSync(workspace);
    const values = new Map([...shared, ["runner.temp", temp]]);
    const fill = (text: unknown): string =>
      String(text).replace(
        /\$\{\{(.*?)\}\}/g,
        (_, name: string) => values.get(name.trim()) ?? "",
      );
    const inWorkspace = (path: string): string =>
      isAbsolute(path) ? path : join(workspace, path);
    let failed = false;

    const script = async (step: Step, text: string): Promise<boolean> => {
      const path = join(root, id, "step.sh");
      const output = join(root, id, "output");
      writeFileSync(path, text);
      writeFileSync(output, "");
      const env: NodeJS.ProcessEnv = {
        PATH: `${options.built}:${process.env["PATH"] ?? ""}`,
        HOME: root,
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_NOSYSTEM: "1",
        RUNNER_TEMP: temp,
        GITHUB_WORKSPACE: workspace,
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_API_URL: options.api,
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_OUTPUT: output,
      };
      for (const [name, value] of Object.entries({ ...job.env, ...step.env })) {
        env[name] = fill(value);
      }
      const cwd = inWorkspace(fill(step["working-directory"] ?? "."));
      // As GitHub does it for "shell: bash". Not spawnSync: the server that
      // stands in for GitHub is in this process.
      const args = ["--noprofile", "--norc", "-eo", "pipefail", path];
      const child = spawn("bash", args, { cwd, env });
      const [code, stdout, stderr] = await Promise.all([
        new Promise((resolve) => child.on("close", resolve)),
        readText(child.stdout),
        readText(child.stderr),
      ]);
      outcome.log += `${stdout}${stderr}`;
      for (const line of words(readFileSync(output, "utf8"))) {
        const at = line.indexOf("=");
        const name = `steps.${step.id ?? ""}.outputs.${line.slice(0, at)}`;
        values.set(name, line.slice(at + 1));
      }
      options.after?.[`${id}/${step.name}`]?.(temp);
      return code === 0;
    };

    const action = (step: Step, uses: string): boolean => {
      const input = (name: string): string => fill(step.with?.[name] ?? "");
      const path = input("path");
      const name = uses.split("@")[0];
      if (name === "actions/setup-node") return true;
      if (name === "actions/checkout") {
        const target = join(workspace, path);
        if (input("repository") === "kletus") {
          mkdirSync(target);
          cpSync(join(ROOT, "package.json"), join(target, "package.json"));
          return true;
        }
        const git = (...args: string[]): boolean =>
          spawnSync("git", args).status === 0;
        return (
          git("clone", "--quiet", "--no-checkout", options.upstream, target) &&
          git("-C", target, "checkout", "--quiet", "--detach", input("ref"))
        );
      }
      if (name === "actions/upload-artifact") {
        const files = words(path).map(inWorkspace);
        if (!files.every((item) => existsSync(item))) return false;
        artifacts += 1;
        const folder = join(root, "artifacts", String(artifacts));
        for (const item of files) {
          cpSync(item, join(folder, basename(item)), { recursive: true });
        }
        values.set(
          `steps.${step.id ?? ""}.outputs.artifact-id`,
          String(artifacts),
        );
        options.after?.[`${id}/${step.name}`]?.(folder);
        return true;
      }
      if (name === "actions/download-artifact") {
        const number = input("artifact-ids");
        const folder = join(root, "artifacts", number);
        if (number === "" || !existsSync(folder)) return false;
        cpSync(folder, path, { recursive: true });
        options.after?.[`${id}/${step.name}`]?.(path);
        return true;
      }
      throw new Error(`no stand-in for ${uses}`);
    };

    for (const step of job.steps) {
      if (!applies(step.if, failed, values)) continue;
      // It downloads a program: the tests use the gitleaks of the machine.
      if (step.name === "Install gitleaks") continue;
      const ok =
        step.uses === undefined
          ? await script(step, step.run ?? "")
          : action(step, step.uses);
      if (!ok && step["continue-on-error"] !== true) failed = true;
    }
    for (const [name, value] of Object.entries(job.outputs ?? {})) {
      shared.set(`needs.${id}.outputs.${name}`, fill(value));
    }
    return !failed;
  };

  for (const [id, job] of Object.entries(workflow.jobs)) {
    const failed = (job.needs ?? []).some(
      (name) => outcome.jobs[name] !== "success",
    );
    if (!applies(job.if, failed, shared)) outcome.jobs[id] = "skipped";
    else outcome.jobs[id] = (await runJob(id, job)) ? "success" : "failure";
  }
  return outcome;
}

/** Whether a condition of the workflow holds. It knows only what the file uses. */
function applies(
  condition: string | undefined,
  failed: boolean,
  values: Map<string, string>,
): boolean {
  const terms = (condition ?? "success()")
    .replace(/^\$\{\{(.*)\}\}$/, "$1")
    .split("&&")
    .map((term) => term.trim());
  const holds = terms.every((term) => {
    if (term === "success()") return !failed;
    if (term === "!cancelled()") return true;
    const [, name, sign, value] = /^(\S+) ([!=]=) '(.*)'$/.exec(term) ?? [];
    if (name === undefined) throw new Error(`cannot read ${term}`);
    return ((values.get(name) ?? "") === value) === (sign === "==");
  });
  return holds && (!failed || terms.includes("!cancelled()"));
}
