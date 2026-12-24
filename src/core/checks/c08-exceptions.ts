// C08: an exception needs a justification, at levels 1 to 3. An exception is
// a line that disables a rule in a comment or forces a type in the code. The
// check blocks one that the change adds with no valid justification, and a
// justification whose date has passed, on any line of a file the change
// touches. It compares text, not syntax.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDocumentation } from "../git/index.js";
import type { Check, CheckFinding, CheckOutcome } from "./contract.js";
import { findJustification, justified, utcToday } from "./justification.js";
import { codeMarkers, commentMarkers } from "./markers.js";
import { unreadLines } from "./unread.js";

const BARE_FIX =
  "Remove it, or justify it on the same line or on the line above: kletus-exception(<author>, <YYYY-MM-DD>): <reason>.";

const EXPIRED_FIX =
  "Remove the exception, or renew its justification with a new date and reason.";

function readLines(root: string, path: string): string[] {
  return readFileSync(join(root, path), "utf8")
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function byFileAndLine(a: CheckFinding, b: CheckFinding): number {
  const [first, second] = [a.file ?? "", b.file ?? ""];
  if (first !== second) return first < second ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0);
}

export function createExceptions(
  options: { today?: () => string } = {},
): Check {
  const today = options.today ?? utcToday;
  return {
    id: "C08",
    name: "exceptions",
    effects: [null, "block", "block", "block"],
    run({ root, config, change }): CheckOutcome {
      const { suppression, typeCast } = config.markers;
      if (suppression.length === 0 && typeCast.length === 0) {
        return {
          status: "not-covered",
          message: "no exception markers are declared",
        };
      }

      const unread = unreadLines(change, config);
      if (unread !== null) return unread;

      const day = today();
      const findings: CheckFinding[] = [];
      let exceptions = 0;
      for (const file of change.files) {
        if (
          file.status === "deleted" ||
          file.binary ||
          isDocumentation(file.path, config.paths)
        ) {
          continue;
        }
        // The whole file, from the disk: the justification can be on a line
        // the change does not add, and so can one that expired.
        const lines = readLines(root, file.path);
        for (const { line, text } of file.added) {
          const [marker] = [
            ...commentMarkers(text, suppression),
            ...codeMarkers(text, typeCast),
          ];
          if (marker === undefined) continue;
          const { state } = justified(lines, line, day);
          if (state === "valid") exceptions += 1;
          // An expired one is found below, on the line of its justification.
          if (state === "valid" || state === "expired") continue;
          const why =
            state === "invalid"
              ? "its justification is not valid"
              : "no justification";
          findings.push({
            file: file.path,
            line,
            rule: "exception-without-justification",
            message: `The line has \`${marker}\` and ${why}.`,
            fix: BARE_FIX,
            patch: null,
          });
        }
        lines.forEach((text, index) => {
          const found = findJustification(text);
          if (found === null || found === "invalid" || found.expires >= day) {
            return;
          }
          findings.push({
            file: file.path,
            line: index + 1,
            rule: "exception-expired",
            message: `The justification expired on ${found.expires}.`,
            fix: EXPIRED_FIX,
            patch: null,
          });
        });
      }
      findings.sort(byFileAndLine);

      if (findings.length > 0) return { status: "fail", findings };
      if (exceptions === 0) return { status: "pass" };
      return {
        status: "pass",
        message: `${String(exceptions)} justified exception${exceptions === 1 ? "" : "s"}`,
      };
    },
  };
}

export const exceptions = createExceptions();
