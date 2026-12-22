// C01: no secret in the lines a change adds, at every level. gitleaks reads
// those lines from standard input, in a folder outside the repository, with
// the rules of the base branch: nothing the change brings can loosen it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileAt } from "../git/index.js";
import type { Check, CheckFinding } from "./contract.js";
import { CommandError, runCommand } from "./run-command.js";

/** The exit code asked of gitleaks for "found something". */
const FOUND = 9;
const ARGS = [
  "stdin",
  "--no-banner",
  "--no-color",
  "--log-level",
  "error",
  "--redact",
  "--ignore-gitleaks-allow",
  "--exit-code",
  String(FOUND),
  "--report-format",
  "json",
  "--report-path",
  "-",
];
const FIX =
  "Remove the secret from the change and revoke it. If it is not a secret, allow it in .gitleaks.toml on the base branch.";

/** Where a row of the input comes from; null for the row between two files. */
type Row = { file: string; line: number } | null;

interface Match {
  file: string;
  line: number;
  rule: string;
}

function isEntry(
  value: unknown,
): value is { RuleID: string; StartLine: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "RuleID" in value &&
    typeof value.RuleID === "string" &&
    "StartLine" in value &&
    typeof value.StartLine === "number"
  );
}

// Only the rule and the row are read: the other fields of an entry can carry
// the text around the secret, even redacted.
function readReport(report: string, rows: readonly Row[]): Match[] {
  const unreadable = new Error("gitleaks wrote a report that cannot be read");
  let entries: unknown;
  try {
    entries = JSON.parse(report);
  } catch {
    throw unreadable;
  }
  if (!Array.isArray(entries) || entries.length === 0) throw unreadable;
  return entries.map((entry: unknown) => {
    // StartLine counts the rows of the input from 1.
    const row = isEntry(entry) ? rows[entry.StartLine - 1] : undefined;
    if (!isEntry(entry) || row === undefined || row === null) throw unreadable;
    return { ...row, rule: entry.RuleID };
  });
}

// Texts are compared as Array.prototype.sort does.
function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function order(a: Match, b: Match): number {
  return byText(a.file, b.file) || a.line - b.line || byText(a.rule, b.rule);
}

// A variable of the environment could point gitleaks to other rules.
function scannerEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("GITLEAKS_"),
    ),
  );
}

function lastLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .findLast((line) => line !== "") ?? ""
  );
}

/** C01, with the command that starts the scanner: by default, gitleaks. */
export function createSecrets(
  options: { command?: readonly string[] } = {},
): Check {
  const command = options.command ?? ["gitleaks"];
  return {
    id: "C01",
    name: "secrets",
    effects: ["block", "block", "block", "block"],
    async run({ root, base, change }, signal) {
      // The lines each file adds, with an empty row between two files. A
      // deleted file and one Git treats as binary add none.
      const rows: Row[] = [];
      let input = "";
      for (const file of change.files) {
        if (file.added.length === 0) continue;
        if (rows.length > 0) {
          rows.push(null);
          input += "\n";
        }
        for (const { line, text } of file.added) {
          rows.push({ file: file.path, line });
          input += `${text}\n`;
        }
      }
      if (rows.length === 0) return { status: "pass" };

      // The rules of the tip of the base branch, whatever is on disk. Without
      // the file, gitleaks uses its own.
      const rules = readFileAt(root, base.commit, ".gitleaks.toml");
      const dir = mkdtempSync(join(tmpdir(), "kletus-secrets-"));
      try {
        const args = [...command, ...ARGS];
        if (rules !== null) {
          const path = join(dir, "rules.toml");
          writeFileSync(path, rules);
          args.push("--config", path);
        }
        let result;
        try {
          result = await runCommand(args, {
            cwd: dir,
            signal,
            input,
            env: scannerEnv(),
          });
        } catch (error) {
          if (error instanceof CommandError && error.notFound) {
            return {
              status: "not-covered",
              message: "gitleaks is not installed",
            };
          }
          throw error;
        }
        if (result.code === 0) return { status: "pass" };
        if (result.code !== FOUND) {
          const reason = lastLine(result.stderr);
          throw new Error(
            `gitleaks ended with code ${String(result.code)}${reason === "" ? "" : `: ${reason}`}`,
          );
        }
        const matches = readReport(result.stdout, rows).sort(order);
        const findings: CheckFinding[] = matches
          .filter((match, index) => {
            const previous = matches[index - 1];
            return previous === undefined || order(previous, match) !== 0;
          })
          .map(({ file, line, rule }) => ({
            file,
            line,
            rule: "secret-found",
            message: `gitleaks rule \`${rule}\` matched this line.`,
            fix: FIX,
            patch: null,
          }));
        return { status: "fail", findings };
      } finally {
        rmSync(dir, { recursive: true });
      }
    },
  };
}

export const secrets = createSecrets();
