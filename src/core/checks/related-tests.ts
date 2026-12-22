// The command that runs only the tests a change affects. A repository
// declares it in commands.testRelated; which test depends on which file is
// for its test runner to say. Nothing here runs the command.

import type { Config } from "../config/index.js";
import { touched } from "../git/index.js";
import type { Change } from "../git/index.js";

/** The item of the command that is replaced by the files of the change. */
const FILES = "{files}";

export type RelatedTests =
  /** Not declared: the whole suite runs. */
  | { run: "all" }
  /** Declared, and the change has no source or test file to pass. */
  | { run: "none" }
  | { run: "related"; command: string[] };

export function relatedTests(config: Config, change: Change): RelatedTests {
  const declared = config.commands.testRelated;
  if (declared === null) return { run: "all" };

  // The source and test files that still exist, in the order of the change.
  // A path that starts with "-" goes with "./" in front, so that the test
  // runner does not read it as an option.
  const files = touched(change, [...config.paths.source, ...config.paths.tests])
    .filter((file) => file.status !== "deleted")
    .map((file) => (file.path.startsWith("-") ? `./${file.path}` : file.path));
  if (declared.includes(FILES) && files.length === 0) return { run: "none" };

  return {
    run: "related",
    command: declared.flatMap((item) => (item === FILES ? files : [item])),
  };
}
