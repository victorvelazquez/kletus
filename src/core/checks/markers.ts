// Looks for a marker in a line. A marker is a text, not syntax: the core
// knows no language, so each list of markers has its own rule for when an
// appearance counts. The checks of weakened tests and of exceptions share
// these rules.

/** A letter, a digit, "_" or "$". */
const WORD = /^[A-Za-z0-9_$]$/u;

const LEADING_BLANKS = /^[ \t]+/u;
const TRAILING_BLANKS = /[ \t]+$/u;

/** What starts a comment that runs to the end of the line. */
const LINE_COMMENTS = ["//", "#", "--", "<!--"];

/** What starts a comment, of any kind. */
const OPENINGS = [...LINE_COMMENTS, "/*", "/**"];

/** Only asterisks: the start of a line inside a block comment. */
const INSIDE_BLOCK = /^\**$/u;

function isWord(character: string | undefined): boolean {
  return character !== undefined && WORD.test(character);
}

/** Every position where the marker appears in the line. */
function positions(text: string, marker: string): number[] {
  const found: number[] = [];
  let at = text.indexOf(marker);
  while (at !== -1) {
    found.push(at);
    at = text.indexOf(marker, at + 1);
  }
  return found;
}

/** The markers that appear at a position that counts, without repeats. */
function counting(
  text: string,
  markers: readonly string[],
  counts: (at: number, marker: string) => boolean,
): string[] {
  return [...new Set(markers)].filter((marker) =>
    positions(text, marker).some((at) => counts(at, marker)),
  );
}

/** A marker that starts like a word does not count inside a longer one. */
function countsAsWord(text: string, at: number, marker: string): boolean {
  if (!isWord(marker[0])) return true;
  const before = text[at - 1];
  return !isWord(before) && before !== ".";
}

/** True when the line holds only a comment. */
export function isCommentLine(text: string): boolean {
  const line = text.replace(LEADING_BLANKS, "").replace(TRAILING_BLANKS, "");
  if (LINE_COMMENTS.some((opening) => line.startsWith(opening))) return true;
  if (!line.startsWith("/*") && !line.startsWith("*")) return false;
  // A block comment that closes before the end leaves room for code.
  const closing = line.indexOf("*/");
  return closing === -1 || closing + 2 === line.length;
}

/** The markers of the list that count in the line, in the order of the list. */
export function wordMarkers(
  text: string,
  markers: readonly string[],
): string[] {
  return counting(text, markers, (at, marker) =>
    countsAsWord(text, at, marker),
  );
}

/**
 * The markers that follow the start of a comment, with blanks in between or
 * without them. A marker at the start of a line counts too, with asterisks
 * before it or without them: it can be the second line of a block comment.
 */
export function commentMarkers(
  text: string,
  markers: readonly string[],
): string[] {
  return counting(text, markers, (at) => {
    const before = text.slice(0, at).replace(TRAILING_BLANKS, "");
    return (
      OPENINGS.some((opening) => before.endsWith(opening)) ||
      INSIDE_BLOCK.test(before.replace(LEADING_BLANKS, ""))
    );
  });
}

/**
 * The markers that follow a blank and do not go on as a longer word. It does
 * not tell code from a comment or from a quoted text.
 */
export function codeMarkers(
  text: string,
  markers: readonly string[],
): string[] {
  return counting(text, markers, (at, marker) => {
    const before = text[at - 1];
    return (
      (before === " " || before === "\t") && !isWord(text[at + marker.length])
    );
  });
}

/**
 * How many times a marker of the list counts, by the rule of wordMarkers, in
 * the lines that are not comments. Two markers at one position count once.
 */
export function countMarkers(
  lines: readonly string[],
  markers: readonly string[],
): number {
  let count = 0;
  for (const line of lines) {
    if (isCommentLine(line)) continue;
    const counted = new Set<number>();
    for (const marker of markers) {
      for (const at of positions(line, marker)) {
        if (countsAsWord(line, at, marker)) counted.add(at);
      }
    }
    count += counted.size;
  }
  return count;
}
