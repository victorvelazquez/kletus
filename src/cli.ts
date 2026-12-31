#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ADAPTERS } from "./adapters/index.js";
import { runCheck } from "./core/commands/check.js";
import { runGate } from "./core/commands/gate.js";
import { runRisk } from "./core/commands/risk.js";
import {
  EXIT,
  exitCode,
  renderJson,
  renderRiskJson,
  renderRiskText,
  renderText,
  riskExitCode,
} from "./core/report/index.js";
import type { Half, Report } from "./core/report/index.js";
import { publish } from "./github/index.js";
import { PROFILES } from "./profiles/index.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const USAGE = `Usage: kletus check [--json] [--base <ref>]
       kletus risk [--json] [--base <ref>]
       kletus gate [--json] --base <ref> --branch <name> [--only read|run]
                   [--title <text>]
       kletus publish --read <file> --run <file>
       kletus --version
`;

type Command =
  | { name: "version" }
  | { name: "check"; json: boolean; base: string | null }
  | { name: "risk"; json: boolean; base: string | null }
  | { name: "publish"; read: string; run: string }
  | {
      name: "gate";
      json: boolean;
      base: string;
      branch: string;
      only: Half | null;
      title: string | undefined;
    };

// Read at run time, relative to this file, so package.json stays outside the
// compilation root and the build emits dist/cli.js.
function readVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("version" in manifest) ||
    typeof manifest.version !== "string"
  ) {
    throw new Error("package.json has no version");
  }
  return manifest.version;
}

/** The command the arguments ask for, or null when they are not valid. */
function readCommand(args: readonly string[]): Command | null {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        version: { type: "boolean" },
        json: { type: "boolean" },
        base: { type: "string" },
        branch: { type: "string" },
        only: { type: "string" },
        title: { type: "string" },
        read: { type: "string" },
        run: { type: "string" },
      },
      strict: true,
      allowPositionals: true,
    });
  } catch {
    // An unknown option, or an option without its value.
    return null;
  }
  const { values, positionals } = parsed;
  const { read, run: runFile, ...others } = values;
  if (read !== undefined || runFile !== undefined) {
    // The two files, and nothing else.
    const alone =
      positionals.length === 1 &&
      positionals[0] === "publish" &&
      Object.keys(others).length === 0;
    return alone && read && runFile
      ? { name: "publish", read, run: runFile }
      : null;
  }

  if (values.version === true) {
    const alone =
      positionals.length === 0 &&
      values.json === undefined &&
      values.base === undefined &&
      values.branch === undefined &&
      values.only === undefined &&
      values.title === undefined;
    return alone ? { name: "version" } : null;
  }
  const [name] = positionals;
  if (positionals.length !== 1 || values.base === "") return null;
  const json = values.json === true;
  const { base, branch, only, title } = values;
  if (name === "gate") {
    // The gate guesses neither of them.
    if (base === undefined || branch === undefined || branch === "") {
      return null;
    }
    if (only !== undefined && only !== "read" && only !== "run") return null;
    return { name, json, base, branch, only: only ?? null, title };
  }
  if (
    (name !== "check" && name !== "risk") ||
    branch !== undefined ||
    only !== undefined ||
    title !== undefined
  ) {
    return null;
  }
  return { name, json, base: base ?? null };
}

function judged(report: Report, { json }: { json: boolean }): CliResult {
  return {
    exitCode: exitCode(report),
    stdout: json ? renderJson(report) : renderText(report),
    stderr: "",
  };
}

export async function run(
  args: readonly string[],
  options: { cwd?: string } = {},
): Promise<CliResult> {
  const command = readCommand(args);
  if (command === null) {
    return { exitCode: EXIT.usage, stdout: "", stderr: USAGE };
  }
  if (command.name === "version") {
    return { exitCode: EXIT.pass, stdout: `${readVersion()}\n`, stderr: "" };
  }
  if (command.name === "publish") {
    const { read, run: runFile } = command;
    return publish({ read, run: runFile, env: process.env });
  }
  // The report always goes to standard output, also when it is incomplete.
  const cwd = options.cwd ?? process.cwd();
  const extensions = { adapters: ADAPTERS, profiles: PROFILES };
  if (command.name === "gate") {
    const { base, branch, only, title } = command;
    const report = await runGate({
      cwd,
      base,
      branch,
      only,
      extensions,
      ...(title === undefined ? {} : { title }),
    });
    return judged(report, command);
  }
  const where = { cwd, base: command.base, extensions };
  if (command.name === "risk") {
    const result = await runRisk(where);
    return {
      exitCode: riskExitCode(result),
      stdout: command.json ? renderRiskJson(result) : renderRiskText(result),
      stderr: "",
    };
  }
  return judged(await runCheck(where), command);
}

if (import.meta.main) {
  const result = await run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
