// Checks that no private name appears in this repository.
//
// The list of names is not part of the repository: whoever holds one passes
// it with --list. It has one SHA-256 fingerprint per line. A fingerprint of a
// short word can be reversed, so a list is as private as the names it holds.
// The check cuts every text into pieces, and compares the fingerprint of each
// piece, and of each inner stretch of 4 to 24 characters, with the list. It
// never prints the text it found.
//
//   node scripts/check-private-names.ts --list <file>   check the repository
//   node scripts/check-private-names.ts --hash          read words from the
//       standard input and print their fingerprints
//
// Exit codes: 0 when nothing matches, 1 when a name is found or the list has
// a line that is not a fingerprint, 2 when the check cannot run.
//
// Environment: KLETUS_BASE_REF is the commit to compare with. Without it the
// check uses upstream/main, or origin/main. It never fetches. KLETUS_BRANCH,
// KLETUS_PR_TITLE and KLETUS_PR_BODY are checked too when they are set.
//
// Node runs this file directly, so it only uses syntax that can be erased.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

const MIN_LENGTH = 4;
const MAX_LENGTH = 24;

// Their integrity sums are random text that nobody can change, so these
// files are compared by whole pieces only.
const WHOLE_PIECES_ONLY = new Set(["package-lock.json"]);

export interface Piece {
  text: string;
  start: number;
  end: number;
}

export function stripMarks(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * Cuts a text that has no marks left: at every step from a lowercase letter
 * to an uppercase one, and at everything that is not a letter or a number.
 * The pieces come in lowercase, with their position in the text.
 */
export function pieces(stripped: string): Piece[] {
  const found: Piece[] = [];
  for (const run of stripped.matchAll(/[\p{L}\p{N}]+/gu)) {
    let start = run.index;
    for (const part of run[0].split(/(?<=\p{Ll})(?=\p{Lu})/u)) {
      const end = start + part.length;
      found.push({ text: part.toLowerCase(), start, end });
      start = end;
    }
  }
  return found;
}

export function fingerprint(piece: string): string {
  return createHash("sha256").update(piece, "utf8").digest("hex");
}

export interface List {
  hashes: Set<string>;
  /** Line numbers that are not a fingerprint. */
  badLines: number[];
}

export function parseList(text: string): List {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();

  const list: List = { hashes: new Set(), badLines: [] };
  lines.forEach((line, index) => {
    if (/^[0-9a-f]{64}$/.test(line)) list.hashes.add(line);
    else list.badLines.push(index + 1);
  });
  return list;
}

export interface Hashed {
  hashes: string[];
  /** Positions, from 1, of the pieces that are too short to load. */
  skipped: number[];
}

export function hashWords(text: string): Hashed {
  const hashed: Hashed = { hashes: [], skipped: [] };
  pieces(stripMarks(text)).forEach((piece, index) => {
    if (piece.text.length < MIN_LENGTH) hashed.skipped.push(index + 1);
    else hashed.hashes.push(fingerprint(piece.text));
  });
  return hashed;
}

type Matcher = (piece: string, inner: boolean) => boolean;

function createMatcher(hashes: ReadonlySet<string>): Matcher {
  const whole = new Map<string, boolean>();
  const stretches = new Map<string, boolean>();

  function remember(
    known: Map<string, boolean>,
    piece: string,
    compute: () => boolean,
  ): boolean {
    let result = known.get(piece);
    if (result === undefined) {
      result = compute();
      known.set(piece, result);
    }
    return result;
  }

  function hasStretch(piece: string): boolean {
    const longest = Math.min(MAX_LENGTH, piece.length - 1);
    for (let length = MIN_LENGTH; length <= longest; length += 1) {
      for (let start = 0; start + length <= piece.length; start += 1) {
        if (hashes.has(fingerprint(piece.slice(start, start + length)))) {
          return true;
        }
      }
    }
    return false;
  }

  return (piece, inner) => {
    if (hashes.size === 0) return false;
    if (remember(whole, piece, () => hashes.has(fingerprint(piece)))) {
      return true;
    }
    return inner && remember(stretches, piece, () => hasStretch(piece));
  };
}

export type Finding =
  | { where: "content"; path: string; line: number }
  | { where: "path"; masked: string }
  | { where: "commit"; id: string }
  | { where: "branch" | "title" | "description" };

export interface Input {
  files?: { path: string; content: string | undefined }[];
  commits?: { id: string; message: string }[];
  branch?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
}

/** The path without its marks and with every matching piece covered. */
function maskPath(path: string, match: Matcher): string | undefined {
  const stripped = stripMarks(path);
  let masked = "";
  let at = 0;
  for (const piece of pieces(stripped)) {
    if (!match(piece.text, true)) continue;
    masked += stripped.slice(at, piece.start) + "***";
    at = piece.end;
  }
  return at === 0 ? undefined : masked + stripped.slice(at);
}

export function findAll(input: Input, hashes: ReadonlySet<string>): Finding[] {
  const match = createMatcher(hashes);
  const has = (text: string | undefined, inner = true): boolean =>
    text !== undefined &&
    pieces(stripMarks(text)).some((piece) => match(piece.text, inner));

  const found: Finding[] = [];

  for (const file of input.files ?? []) {
    const masked = maskPath(file.path, match);
    if (masked !== undefined) found.push({ where: "path", masked });

    const inner = !WHOLE_PIECES_ONLY.has(basename(file.path));
    (file.content ?? "").split("\n").forEach((line, index) => {
      if (has(line, inner)) {
        // A matching path stays covered here too.
        const path = masked ?? file.path;
        found.push({ where: "content", path, line: index + 1 });
      }
    });
  }

  for (const commit of input.commits ?? []) {
    if (has(commit.message)) found.push({ where: "commit", id: commit.id });
  }

  if (has(input.branch)) found.push({ where: "branch" });
  if (has(input.title)) found.push({ where: "title" });
  if (has(input.description)) found.push({ where: "description" });

  return found;
}

export function describe(finding: Finding): string {
  switch (finding.where) {
    case "content":
      return `${finding.path}:${String(finding.line)}`;
    case "path":
      return `path ${finding.masked}`;
    case "commit":
      return `message of commit ${finding.id}`;
    case "branch":
      return "branch name";
    case "title":
      return "pull request title";
    case "description":
      return "pull request description";
  }
}

// From here down: reading Git, files and the environment.

export type Git = (root: string, args: string[]) => string | undefined;
export type Read = (path: string) => string | undefined;

export interface Tools {
  git: Git;
  read: Read;
}

function runGit(root: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

/** A file that does not exist reads as undefined. Any other error throws. */
export function readFile(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function setting(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

function resolveBase(root: string, git: Git): string | undefined {
  const fromEnv = setting("KLETUS_BASE_REF");
  const candidates =
    fromEnv === undefined ? ["upstream/main", "origin/main"] : [fromEnv];

  for (const candidate of candidates) {
    if (candidate.startsWith("-")) continue;
    const commit = git(root, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${candidate}^{commit}`,
    ])?.trim();
    if (commit !== undefined && commit !== "") return commit;
  }
  return undefined;
}

const REAL: Tools = { git: runGit, read: readFile };

function cannotRun(reason: string): number {
  console.error(`private names: ${reason}`);
  return 2;
}

/** The check fails closed: whatever it cannot read ends with code 2. */
export function check(listPath: string, { git, read }: Tools = REAL): number {
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"])?.trim();
  if (root === undefined || root === "") {
    return cannotRun("this is not a Git repository");
  }

  let listText: string | undefined;
  try {
    listText = read(listPath);
  } catch {
    listText = undefined;
  }
  if (listText === undefined) return cannotRun(`cannot read ${listPath}`);

  const list = parseList(listText);
  if (list.badLines.length > 0) {
    console.error(
      `private names: ${listPath} has lines that are not a SHA-256 ` +
        `fingerprint: ${list.badLines.join(", ")}`,
    );
    return 1;
  }
  if (list.hashes.size === 0) {
    return cannotRun(`${listPath} holds no fingerprint`);
  }

  const base = resolveBase(root, git);
  if (base === undefined) {
    return cannotRun(
      "the base commit cannot be resolved. Fetch upstream, or set " +
        "KLETUS_BASE_REF",
    );
  }

  const paths = git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ]);
  if (paths === undefined) return cannotRun("git ls-files failed");

  const log = git(root, ["log", "--format=%h%x1f%B%x1e", `${base}..HEAD`]);
  if (log === undefined) return cannotRun("git log failed");

  const files: NonNullable<Input["files"]> = [];
  for (const path of new Set(paths.split("\0"))) {
    if (path === "") continue;
    try {
      files.push({ path, content: read(join(root, path)) });
    } catch {
      const shown = maskPath(path, createMatcher(list.hashes)) ?? path;
      return cannotRun(`cannot read ${shown}`);
    }
  }

  const findings = findAll(
    {
      files,
      commits: log
        .split("\x1e")
        .map((entry) => entry.trim().split("\x1f"))
        .flatMap(([id, message]) =>
          id !== undefined && id !== "" ? [{ id, message: message ?? "" }] : [],
        ),
      branch:
        setting("KLETUS_BRANCH") ??
        git(root, ["symbolic-ref", "--short", "--quiet", "HEAD"])?.trim(),
      title: setting("KLETUS_PR_TITLE"),
      description: setting("KLETUS_PR_BODY"),
    },
    list.hashes,
  );

  if (findings.length === 0) {
    console.log("private names: no match");
    return 0;
  }

  for (const finding of findings) {
    console.error(`private name found: ${describe(finding)}`);
  }
  console.error(
    "private names: the text is not shown on purpose. If the word is " +
      "innocent, use a different one.",
  );
  return 1;
}

function hash(): number {
  const { hashes, skipped } = hashWords(readFileSync(0, "utf8"));
  for (const line of hashes) console.log(line);
  if (skipped.length > 0) {
    console.error(
      `private names: skipped pieces shorter than ${String(MIN_LENGTH)} ` +
        `characters, at position ${skipped.join(", ")}`,
    );
  }
  return hashes.length > 0 ? 0 : 2;
}

function run(args: string[]): number {
  const [option, value] = args;
  if (option === "--hash" && args.length === 1) return hash();
  if (option === "--list" && value !== undefined && args.length === 2) {
    return check(value);
  }
  console.error(
    "usage: node scripts/check-private-names.ts (--list <file> | --hash)",
  );
  return 2;
}

/** Whatever goes wrong ends with code 2: code 1 only means a name was found. */
export function main(args: string[]): number {
  try {
    return run(args);
  } catch (error) {
    const kind = error instanceof Error ? error.name : "unknown error";
    return cannotRun(`the check stopped on an unexpected error (${kind})`);
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
