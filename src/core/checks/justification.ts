// The justification of an exception: a comment with a fixed tag, an author,
// the last day it holds and a reason, on the line of the exception or on
// the line above. The checks of weakened tests and of exceptions share it.

const TAG = "kletus-exception";

// The tag, then the author and the date between parentheses, a colon and
// the reason, up to the end of the line.
const PATTERN =
  /kletus-exception\(\s*([^,()\s][^,()]*?)\s*,\s*(\d{4}-\d{2}-\d{2})\s*\)\s*:\s*(.*)$/u;

// The pattern takes time with the square of the length of the line, so a
// longer line is not read: its justification is not valid.
const MAX_LENGTH = 1000;

/** The end of a comment that closes on the same line. */
const CLOSING = /(?:\*\/|-->)$/u;

export interface Justification {
  author: string;
  /** The last day it holds, as YYYY-MM-DD. */
  expires: string;
  reason: string;
}

/** True when the calendar has that day. */
function isDate(text: string): boolean {
  const [year = 0, month = 0, day = 0] = text.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day))
    .toISOString()
    .startsWith(text);
}

/** The justification a line carries; "invalid" when it is badly written. */
export function findJustification(
  text: string,
): Justification | "invalid" | null {
  if (!text.includes(TAG)) return null;
  if (text.length > MAX_LENGTH) return "invalid";

  const [, author, expires, rest] = PATTERN.exec(text) ?? [];
  if (author === undefined || expires === undefined || rest === undefined) {
    return "invalid";
  }
  const reason = rest.trim().replace(CLOSING, "").trim();
  if (!isDate(expires) || reason === "") return "invalid";
  return { author, expires, reason };
}

export type Justified =
  | { state: "valid" | "none" | "invalid" }
  | { state: "expired"; expires: string };

/** Whether line number `line`, counted from 1, is justified on `today`. */
export function justified(
  lines: readonly string[],
  line: number,
  today: string,
): Justified {
  // The line itself decides when it carries the tag; if not, the line above.
  const found =
    findJustification(lines[line - 1] ?? "") ??
    findJustification(lines[line - 2] ?? "");
  if (found === null) return { state: "none" };
  if (found === "invalid") return { state: "invalid" };
  // Two dates written as YYYY-MM-DD compare as texts.
  return found.expires < today
    ? { state: "expired", expires: found.expires }
    : { state: "valid" };
}

/** Today in UTC, as YYYY-MM-DD. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}
