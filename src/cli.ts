#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { EXIT } from "./core/report/index.js";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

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

export function run(args: readonly string[]): CliResult {
  if (args.length === 1 && args[0] === "--version") {
    return { exitCode: 0, stdout: `${readVersion()}\n`, stderr: "" };
  }
  return {
    exitCode: EXIT.usage,
    stdout: "",
    stderr: "Usage: kletus --version\n",
  };
}

if (import.meta.main) {
  const result = run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
