// C07: a change cannot make the tests prove less, at levels 1 to 3. It blocks
// a deleted test file, a line that skips a test without a justification, a
// test file left with fewer tests or fewer assertions than it had, and a bulk
// update of snapshots. It compares text, not syntax.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config/index.js";
import { groupsOf, readFileAt } from "../git/index.js";
import type { FileChange } from "../git/index.js";
import type { Check, CheckFinding, CheckOutcome } from "./contract.js";
import { justified, utcToday } from "./justification.js";
import { countMarkers, isCommentLine, wordMarkers } from "./markers.js";
import { unreadLines } from "./unread.js";

const SKIP_FIX =
  "Remove it, or justify it on the same line or on the line above: kletus-exception(<author>, <YYYY-MM-DD>): <reason>.";

const MAX_SNAPSHOTS = 5;

/** What a test file cannot have less of than it had, in the order of the findings. */
const COMPARED = [
  {
    rule: "test-removed",
    kind: "testCase",
    what: "Tests",
    fix: "Restore the test that was removed.",
  },
  {
    rule: "fewer-assertions",
    kind: "assertion",
    what: "Assertions",
    fix: "Restore the assertions that were removed.",
  },
] as const;

type Paths = Config["paths"];

/** A snapshot is not a test file, also when paths.tests names it. */
function isTest(path: string, paths: Paths): boolean {
  const groups = groupsOf(path, paths);
  return groups.includes("tests") && !groups.includes("snapshots");
}

/** The message when the file stops being a test; null when it goes on. */
function goneAs(file: FileChange, paths: Paths): string | null {
  if (file.status === "deleted") {
    return isTest(file.path, paths) ? "The change deletes a test file." : null;
  }
  return file.oldPath !== null &&
    isTest(file.oldPath, paths) &&
    !isTest(file.path, paths)
    ? "The change renames a test file to a path that is not a test."
    : null;
}

/** A new snapshot is not an update; a renamed one counts once. */
function updatesSnapshot(file: FileChange, paths: Paths): boolean {
  return (
    file.status !== "added" &&
    [file.path, file.oldPath ?? file.path].some((path) =>
      groupsOf(path, paths).includes("snapshots"),
    )
  );
}

function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

function readLines(root: string, path: string): string[] {
  return linesOf(readFileSync(join(root, path), "utf8"));
}

function byFile(a: CheckFinding, b: CheckFinding): number {
  const [first, second] = [a.file ?? "", b.file ?? ""];
  return first < second ? -1 : first > second ? 1 : 0;
}

export function createWeakenedTests(
  options: { today?: () => string } = {},
): Check {
  const today = options.today ?? utcToday;
  return {
    id: "C07",
    name: "weakened-tests",
    effects: [null, "block", "block", "block"],
    run({ root, base, config, change }): CheckOutcome {
      const { paths, markers } = config;
      const missing =
        paths.tests.length === 0
          ? "no test files are declared"
          : markers.testSkip.length === 0
            ? "no markers.testSkip are declared"
            : markers.testCase.length === 0
              ? "no markers.testCase are declared"
              : markers.assertion.length === 0
                ? "no markers.assertion are declared"
                : null;
      if (missing !== null) return { status: "not-covered", message: missing };
      const unread = unreadLines(change, config, "tests");
      if (unread !== null) return unread;

      const day = today();
      const findings: CheckFinding[] = [];
      let exceptions = 0;
      for (const file of change.files) {
        const gone = goneAs(file, paths);
        if (gone !== null) {
          findings.push({
            file: file.oldPath ?? file.path,
            line: null,
            rule: "test-file-deleted",
            message: gone,
            fix: "Restore the test file.",
            patch: null,
          });
        }
        if (
          file.status === "deleted" ||
          file.binary ||
          !isTest(file.path, paths)
        ) {
          continue;
        }
        // The whole file, from the disk: the justification can be on a line
        // the change does not add.
        const lines = readLines(root, file.path);
        // As the branch found it: what the base added later is not the change.
        const before =
          file.status === "added"
            ? null
            : readFileAt(root, base.mergeBase, file.oldPath ?? file.path);
        if (before !== null) {
          const old = linesOf(before);
          for (const { rule, kind, what, fix } of COMPARED) {
            const had = countMarkers(old, markers[kind]);
            const has = countMarkers(lines, markers[kind]);
            if (has < had) {
              findings.push({
                file: file.path,
                line: null,
                rule,
                message: `${what} in the file: ${String(had)} before, ${String(has)} now.`,
                fix,
                patch: null,
              });
            }
          }
        }
        for (const { line, text } of file.added) {
          if (isCommentLine(text)) continue;
          const [marker] = wordMarkers(text, markers.testSkip);
          if (marker === undefined) continue;
          const found = justified(lines, line, day);
          if (found.state === "valid") {
            exceptions += 1;
            continue;
          }
          const why =
            found.state === "expired"
              ? ` Its justification expired on ${found.expires}.`
              : found.state === "invalid"
                ? " Its justification is not valid."
                : "";
          findings.push({
            file: file.path,
            line,
            rule: "test-skipped",
            message: `The line adds \`${marker}\`, which keeps tests from running.${why}`,
            fix: SKIP_FIX,
            patch: null,
          });
        }
      }
      // Stable: a file keeps its findings in the order they were found.
      findings.sort(byFile);

      const snapshots = change.files.filter((file) =>
        updatesSnapshot(file, paths),
      ).length;
      if (snapshots > MAX_SNAPSHOTS) {
        findings.push({
          file: null,
          line: null,
          rule: "snapshots-updated-in-bulk",
          message: `The change updates ${String(snapshots)} snapshot files; more than ${String(MAX_SNAPSHOTS)} at once are not reviewed one by one.`,
          fix: "Update only the snapshots the change needs, in smaller changes.",
          patch: null,
        });
      }

      if (findings.length > 0) return { status: "fail", findings };
      if (exceptions === 0) return { status: "pass" };
      return {
        status: "pass",
        message: `${String(exceptions)} justified exception${exceptions === 1 ? "" : "s"}`,
      };
    },
  };
}

export const weakenedTests = createWeakenedTests();
