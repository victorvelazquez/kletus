// The checks that run a command the repository declares: the command decides,
// and the check reads only its exit code.

import type { CommandName } from "../config/index.js";
import type { Check } from "./contract.js";
import { runCommand } from "./run-command.js";

const MAX_LINES = 100;
const MAX_CHARACTERS = 20_000;

/** The last 100 lines of a text, and at most its last 20,000 characters. */
export function lastLines(text: string): string {
  const body = text.endsWith("\n") ? text.slice(0, -1) : text;
  return body.split("\n").slice(-MAX_LINES).join("\n").slice(-MAX_CHARACTERS);
}

/**
 * A check that runs a declared command in the root of the repository and
 * fails when it ends with a code other than 0. A command that cannot run
 * rejects, and the runner reports the check as an error.
 */
export function commandCheck(spec: {
  id: string;
  name: string;
  effects: Check["effects"];
  /** The declared command it runs. */
  command: CommandName;
  /** The rule of its finding: "format-failed". */
  rule: string;
  timeoutMs?: number;
}): Check {
  const check: Check = {
    id: spec.id,
    name: spec.name,
    effects: spec.effects,
    runsCode: true,
    async run({ config, root }, signal) {
      const command = config.commands[spec.command];
      if (command === null) {
        return {
          status: "not-covered",
          message: `no ${spec.command} command is declared`,
        };
      }
      const result = await runCommand(command, { cwd: root, signal });
      if (result.code === 0) return { status: "pass" };
      const output = lastLines(result.output);
      return {
        status: "fail",
        findings: [
          {
            file: null,
            line: null,
            rule: spec.rule,
            message: `The ${spec.command} command ended with code ${String(result.code)}.`,
            fix: `Run \`${command.join(" ")}\`, fix what it reports and run check again.`,
            patch: null,
          },
        ],
        ...(output === "" ? {} : { output }),
      };
    },
  };
  if (spec.timeoutMs !== undefined) check.timeoutMs = spec.timeoutMs;
  return check;
}
