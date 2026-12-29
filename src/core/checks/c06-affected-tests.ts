// C06: the tests the change can break have to pass, at levels 1 to 3. It
// runs the tests related to the files of the change only when every file is
// of a kind it knows; in any other case it runs the whole suite.

import type { Config } from "../config/index.js";
import { groupsOf, isDocumentation } from "../git/index.js";
import type { Change } from "../git/index.js";
import { lastLines } from "./command-check.js";
import type { Check } from "./contract.js";
import { relatedTests } from "./related-tests.js";
import { runCommand } from "./run-command.js";

/** The longest command line of the related tests, in bytes. */
const MAX_COMMAND_BYTES = 100_000;

type Paths = Config["paths"];

// Documentation, or source or a test that is in no other group of paths.
function isKnown(path: string, paths: Paths): boolean {
  if (isDocumentation(path, paths)) return true;
  const groups = groupsOf(path, paths);
  return (
    groups.length > 0 &&
    groups.every((group) => group === "source" || group === "tests")
  );
}

// True when some path of the change, the one of a file or the one it had
// before a rename, is not known, or is not documentation in a file that was
// deleted or renamed: a test that no changed file points to can break.
function needsWholeSuite(change: Change, paths: Paths): boolean {
  return change.files.some((file) => {
    const gone = file.status === "deleted" || file.status === "renamed";
    const both =
      file.oldPath === null ? [file.path] : [file.path, file.oldPath];
    return both.some(
      (path) =>
        !isKnown(path, paths) || (gone && !isDocumentation(path, paths)),
    );
  });
}

// Each item with the byte that ends it, as the system counts them.
function byteLength(command: readonly string[]): number {
  return command.reduce((sum, item) => sum + Buffer.byteLength(item) + 1, 0);
}

/** The command to run; null when there is nothing to run; "all" for the whole suite. */
function choose(config: Config, change: Change): string[] | "all" | null {
  const related = relatedTests(config, change);
  if (related.run === "all" || needsWholeSuite(change, config.paths)) {
    return "all";
  }
  if (related.run === "none") return null;
  return byteLength(related.command) > MAX_COMMAND_BYTES
    ? "all"
    : related.command;
}

export const affectedTests: Check = {
  id: "C06",
  name: "affected-tests",
  effects: [null, "block", "block", "block"],
  timeoutMs: 300_000,
  runsCode: true,
  async run({ config, change, root }, signal) {
    const chosen = choose(config, change);
    if (chosen === null) return { status: "pass" };
    const command = chosen === "all" ? config.commands.test : chosen;
    if (command === null) {
      return { status: "not-covered", message: "no test command is declared" };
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
          rule: "tests-failed",
          message: `The tests ended with code ${String(result.code)}.`,
          fix: `Run \`${command.join(" ")}\`, fix what it reports and run check again.`,
          patch: null,
        },
      ],
      ...(output === "" ? {} : { output }),
    };
  },
};
