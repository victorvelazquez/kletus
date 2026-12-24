import type { Config } from "../config/index.js";
import { unreadFiles } from "../git/index.js";
import type { Change } from "../git/index.js";
import type { CheckOutcome } from "./contract.js";
import { printable } from "./printable.js";

/**
 * The outcome of a check that reads lines when the change has files whose
 * lines it cannot see; null when it sees them all.
 */
export function unreadLines(
  change: Change,
  config: Config,
  only?: "tests",
): CheckOutcome | null {
  const files = unreadFiles(change, config.paths, only);
  if (files.length === 0) return null;
  return {
    status: "not-covered",
    message: `no lines to read, because Git treats it as binary, converts it or stores a link: ${files.map(printable).join(", ")}`,
  };
}
