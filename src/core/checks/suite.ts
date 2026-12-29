// The whole suite of the repository, which more than one check needs and
// which runs only once for each change that is judged.

import type { CheckContext } from "./contract.js";
import { runCommand } from "./run-command.js";
import type { CommandResult } from "./run-command.js";

const suites = new WeakMap<CheckContext, Promise<CommandResult>>();

/**
 * Runs commands.test, or gives what it already gave for this context, also
 * when it could not run or was stopped. Null when it is not declared.
 */
export async function runSuite(
  context: CheckContext,
  signal: AbortSignal,
): Promise<{ command: string[]; result: CommandResult } | null> {
  const command = context.config.commands.test;
  if (command === null) return null;
  let running = suites.get(context);
  if (running === undefined) {
    running = runCommand(command, { cwd: context.root, signal });
    suites.set(context, running);
  }
  return { command, result: await running };
}
