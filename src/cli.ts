#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { ADAPTERS } from "./adapters/index.js";
import { runCheck } from "./core/commands/check.js";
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
import { PROFILES } from "./profiles/index.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const USAGE = `Usage: kletus check [--json] [--base <ref>]
       kletus risk [--json] [--base <ref>]
       kletus --version
`;

type Command =
  | { name: "version" }
  | { name: "check"; json: boolean; base: string | null }
  | { name: "risk"; json: boolean; base: string | null };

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
      },
      strict: true,
      allowPositionals: true,
    });
  } catch {
    // An unknown option, or an option without its value.
    return null;
  }
  const { values, positionals } = parsed;

  if (values.version === true) {
    const alone =
      positionals.length === 0 &&
      values.json === undefined &&
      values.base === undefined;
    return alone ? { name: "version" } : null;
  }
  const [name] = positionals;
  if (positionals.length !== 1 || (name !== "check" && name !== "risk")) {
    return null;
  }
  if (values.base === "") return null;
  return {
    name,
    json: values.json === true,
    base: values.base ?? null,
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
  // The report always goes to standard output, also when it is incomplete.
  const where = {
    cwd: options.cwd ?? process.cwd(),
    base: command.base,
    extensions: { adapters: ADAPTERS, profiles: PROFILES },
  };
  if (command.name === "risk") {
    const result = await runRisk(where);
    return {
      exitCode: riskExitCode(result),
      stdout: command.json ? renderRiskJson(result) : renderRiskText(result),
      stderr: "",
    };
  }
  const report = await runCheck(where);
  return {
    exitCode: exitCode(report),
    stdout: command.json ? renderJson(report) : renderText(report),
    stderr: "",
  };
}

if (import.meta.main) {
  const result = await run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
