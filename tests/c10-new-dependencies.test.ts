import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  type CheckContext,
  createNewDependencies,
  newDependencies,
  runChecks,
} from "../src/core/checks/index.js";
import { parseConfig } from "../src/core/config/index.js";
import type {
  Dependency,
  DependencyFacts,
  DependencySource,
} from "../src/core/extensions/index.js";
import { readChange, resolveBase } from "../src/core/git/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const DAY_MS = 86_400_000;
const ESCAPE = "\u001b";
const OLD_DATE = "2025-12-22T12:00:00.000Z";

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

type Facts = Record<string, Partial<DependencyFacts>>;

const DAYS_AGO_2 = "2026-12-20T09:00:00.000Z";
const FACTS: Facts = {
  // The rest of an answer says nothing when the package does not exist.
  "ghost@1.0.0": { found: false, published: null, vulnerabilities: ["first"] },
  ghost: { found: false },
  [`gh${ESCAPE}ost@1.0.0`]: { found: false },
  "old@1.0.0": { vulnerabilities: ["first", "second"] },
  "one@1.0.0": { vulnerabilities: ["first"] },
  "fresh@1.0.0": { published: DAYS_AGO_2 },
  "both@1.0.0": { published: DAYS_AGO_2, vulnerabilities: ["first"] },
};

function key({ name, version, local }: Dependency): string {
  const shown = version === null ? name : `${name}@${version}`;
  return local ? `${shown}, local` : shown;
}

/**
 * Reads "name spec version" lines, where a version like "#1" is what a lockfile
 * fixes instead of one; what its table lacks is a healthy package.
 */
class FakeSource implements DependencySource {
  /** What each call to lookup asked for, and its signal. */
  readonly calls: string[][] = [];
  readonly signals: AbortSignal[] = [];

  constructor(private readonly facts: Facts = FACTS) {}

  declared(path: string, text: string): Dependency[] | null {
    if (!/deps\.(?:txt|lock)$/.test(path)) return null;
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [name = "", spec = "", version = ""] = line.split(" ");
        const locked = version.startsWith("#") ? version : null;
        const local = version === "local";
        const known = version !== "-" && !local && locked === null;
        return { name, spec, version: known ? version : null, locked, local };
      });
  }

  lookup(
    dependencies: readonly Dependency[],
    signal: AbortSignal,
  ): Promise<DependencyFacts[]> {
    this.calls.push(dependencies.map(key));
    this.signals.push(signal);
    return Promise.resolve(
      dependencies.map((dependency) => ({
        found: true,
        published: dependency.version === null ? null : OLD_DATE,
        vulnerabilities: [],
        ...this.facts[key(dependency)],
      })),
    );
  }
}

/** Writes files given as "path: line, line | path: line". */
function write(repo: FixtureRepo, files: string): void {
  for (const file of files.split(" | ")) {
    const [path = "", lines = ""] = file.split(": ");
    repo.writeFile(path, `${lines.replaceAll(", ", "\n")}\n`);
  }
}

/** A repository with `before` in main, on a branch that writes `after`. */
function createRepo(before: string, after: string): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  write(repo, before);
  repo.commit("Add the files");
  repo.git("switch", "--quiet", "--create", "work");
  write(repo, after);
  return repo;
}

function context(
  repo: FixtureRepo,
  source?: DependencySource,
  limits: object = {},
): CheckContext {
  const result = parseConfig(
    JSON.stringify({
      branches: { production: "main" },
      paths: {
        manifests: ["**/deps.txt", "other.txt"],
        lockfiles: ["**/deps.lock"],
      },
      limits,
    }),
  );
  if (!result.ok) throw new Error("the configuration is not valid");
  const base = resolveBase(repo.dir, { branch: "main" });
  return {
    root: repo.dir,
    base,
    config: result.config,
    change: readChange(repo.dir, base.mergeBase),
    ...(source === undefined ? {} : { dependencies: source }),
  };
}

const check = createNewDependencies({ now: () => NOW });
const { signal } = new AbortController();

async function run(given: CheckContext): Promise<unknown> {
  return check.run(given, signal);
}

const PASS = { status: "pass" };
const NONE = "readme.txt: text";

function fail(...findings: object[]): unknown {
  return { status: "fail", findings };
}

function unknownVersion(names: string): unknown {
  const message = `could not tell which version would be installed of: ${names}`;
  return { status: "not-covered", message };
}

const FIXES = {
  "dependency-not-found":
    "Check the name and the version; do not add a package the registry does not have.",
  "dependency-too-new":
    "Use a version that has been published for longer, or wait.",
  "dependency-vulnerable": "Use a version without known vulnerabilities.",
};

function finding(
  rule: keyof typeof FIXES,
  message: string,
  file = "deps.txt",
): object {
  return { file, line: null, rule, message, fix: FIXES[rule], patch: null };
}

function notFound(shown: string, file?: string): object {
  const message = `The registry does not have \`${shown}\`.`;
  return finding("dependency-not-found", message, file);
}

function tooNew(shown: string, date: string, age = "7 days"): object {
  return finding(
    "dependency-too-new",
    `The version \`${shown}\` was published on ${date}, and a new dependency has to be at least ${age} old.`,
  );
}

function vulnerable(shown: string, what: string, file?: string): object {
  const message = `The version \`${shown}\` has ${what}.`;
  return finding("dependency-vulnerable", message, file);
}

const ONE = "1 known vulnerability: first";
const OLD = "2 known vulnerabilities: first, second";
const FRESH = tooNew("fresh@1.0.0", "2026-12-20");
const BOTH = [
  tooNew("both@1.0.0", "2026-12-20"),
  vulnerable("both@1.0.0", ONE),
];
const MOVED = fail(vulnerable("old@1.0.0", OLD, "sub/deps.txt"));
const GHOST = notFound("ghost@1.0.0");

test.each<[string, string, unknown]>([
  ["unknown", "ghost 1 1.0.0", fail(GHOST)],
  ["unknown, without a version", "ghost ^1 -", fail(notFound("ghost"))],
  [
    "a control character",
    `gh${ESCAPE}ost 1 1.0.0`,
    fail(notFound("gh?ost@1.0.0")),
  ],
  ["too new", "fresh 1 1.0.0", fail(FRESH)],
  ["two advisories", "old 1 1.0.0", fail(vulnerable("old@1.0.0", OLD))],
  ["one advisory", "one 1 1.0.0", fail(vulnerable("one@1.0.0", ONE))],
  ["healthy", "good 1 1.0.0", PASS],
  ["too new and vulnerable", "both 1 1.0.0", fail(...BOTH)],
  [
    "several",
    "ghost 1 1.0.0, good 1 1.0.0, both 1 1.0.0",
    fail(...BOTH, GHOST),
  ],
  ["no version", "d ^1 -", unknownVersion("d")],
  [
    "two without a version",
    `e ^1 -, good 1 1.0.0, d${ESCAPE} ^1 -`,
    unknownVersion("d?, e"),
  ],
  ["a finding and no version", "d ^1 -, ghost 1 1.0.0", fail(GHOST)],
])("a new dependency: %s", async (_name, lines, expected) => {
  const repo = createRepo("deps.txt: ", `deps.txt: ${lines}`);
  expect(await run(context(repo, new FakeSource()))).toStrictEqual(expected);
});

test.each<[string, string, number, string | null]>([
  ["7 days", "2026-12-15T12:00:00.000Z", 7, null],
  ["a bit less", "2026-12-15T12:00:00.001Z", 7, "2026-12-15"],
  ["next year", "2027-12-22T12:00:00.000Z", 7, "2027-12-22"],
  ["2 days, with a limit of 1", DAYS_AGO_2, 1, null],
  ["an hour, limit of 1", "2026-12-22T11:00:00.000Z", 1, "2026-12-22"],
  ["a control character", `(${ESCAPE}) 2026-12-20`, 7, "(?) 2026-1"],
])("the age of a version: %s", async (_name, published, limit, date) => {
  const source = new FakeSource({ "a@1.0.0": { published } });
  const repo = createRepo(NONE, "deps.txt: a 1 1.0.0");
  const given = context(repo, source, { dependencyAge: limit });
  const age = limit === 1 ? "1 day" : "7 days";
  const expected = date === null ? PASS : fail(tooNew("a@1.0.0", date, age));
  expect(await run(given)).toStrictEqual(expected);
});

test.each<[string, string, string, string[][], unknown]>([
  [
    "only the new one, wherever it is",
    "deps.txt: old 1 1.0.0, a 1 1.0.0",
    "deps.txt: old 1 1.0.0, good 1 1.0.0, a 1 1.0.0",
    [["good@1.0.0"]],
    PASS,
  ],
  [
    "another version, and another range",
    "deps.txt: a ^1 1.0.0, b ^1 -",
    "deps.txt: a ^1 1.1.0, b ^2 -",
    [["a@1.1.0", "b"]],
    unknownVersion("b"),
  ],
  [
    "a range takes the version of the lockfile",
    NONE,
    "deps.txt: old ^1 - | deps.lock: old ^1 1.0.0",
    [["old@1.0.0"]],
    fail(vulnerable("old@1.0.0", OLD)),
  ],
  [
    "a version that was there is not asked for",
    "deps.lock: old ^1 1.0.0",
    "deps.txt: old ^2 - | deps.lock: old ^1 1.0.0, old ^2 2.0.0",
    [["old@2.0.0"]],
    PASS,
  ],
  [
    "in order, each one once",
    NONE,
    "deps.txt: zz ^1 -, b 2 2.0.0, b 1 1.0.0, a 1 1.0.0 | sub/deps.txt: zz ^2 -, a ^1 1.0.0",
    [["a@1.0.0", "b@1.0.0", "b@2.0.0", "zz"]],
    unknownVersion("zz"),
  ],
  [
    "only the lockfile",
    "deps.txt: old ^1 - | deps.lock: ",
    "deps.lock: old ^1 1.0.0",
    [["old@1.0.0"]],
    fail(vulnerable("old@1.0.0", OLD, "deps.lock")),
  ],
  [
    "the first manifest that has it",
    NONE,
    "a/deps.txt: a 1 1.0.0 | b/deps.txt: ghost 1 1.0.0 | c/deps.txt: ghost 1 1.0.0",
    [["a@1.0.0", "ghost@1.0.0"]],
    fail(notFound("ghost@1.0.0", "b/deps.txt")),
  ],
  ["a file outside the lists", NONE, "x-deps.txt: ghost 1 1.0.0", [], PASS],
  [
    "a file that the source does not read, before one that it does",
    NONE,
    "other.txt: ghost 1 1.0.0 | sub/deps.txt: good 1 1.0.0",
    [["good@1.0.0"]],
    PASS,
  ],
  [
    "no new dependency",
    "deps.txt: old 1 1.0.0, a 1 1.0.0",
    "deps.txt: a 1 1.0.0, old 1 1.0.0",
    [],
    PASS,
  ],
  [
    "a local one is not asked for",
    "deps.lock: a 1 1.0.0",
    "deps.txt: api * - | deps.lock: a 1 1.0.0, api * local",
    [],
    PASS,
  ],
  [
    "one that a lockfile takes from elsewhere, local for a manifest",
    NONE,
    "deps.txt: sib file:../sib local | deps.lock: sib file:../sib #1",
    [["sib"]],
    unknownVersion("sib"),
  ],
  [
    "the version that a lockfile gives to one that is local for another file",
    "deps.lock: old ^1 0.9.0",
    "deps.lock: old ^1 1.0.0 | sub/deps.txt: old file:x local",
    [["old@1.0.0"]],
    fail(vulnerable("old@1.0.0", OLD, "sub/deps.txt")),
  ],
  [
    "that version once, without the range of the manifest",
    NONE,
    "deps.txt: a ^1 - | deps.lock: a ^1 1.0.0, a file:x local",
    [["a@1.0.0"]],
    PASS,
  ],
  [
    "not a version that the lockfile had",
    "deps.lock: old ^1 1.0.0",
    "deps.lock: old ^1 1.0.0, a 1 1.0.0 | sub/deps.txt: old file:x local",
    [["a@1.0.0"]],
    PASS,
  ],
  [
    "not a local one that a manifest asks for by its exact version",
    NONE,
    "deps.txt: api 1.0.0 1.0.0 | deps.lock: api 1.0.0 local",
    [],
    PASS,
  ],
  [
    "one that only another manifest declares as local",
    NONE,
    "deps.txt: x ^1 -, y 1 1.0.0 | sub/deps.txt: x file:x local, y file:y local",
    [["x", "y@1.0.0"]],
    unknownVersion("x"),
  ],
  [
    "one that the lockfile stops giving a version to",
    "deps.lock: x ^1 1.0.0",
    "deps.lock: x ^1 - | sub/deps.txt: x file:x local",
    [["x"]],
    unknownVersion("x"),
  ],
  [
    "one that the lockfile has twice, and only one is local",
    NONE,
    "deps.lock: x * local, x ^1 -",
    [["x"]],
    unknownVersion("x"),
  ],
  ["a local one alone", NONE, "deps.txt: sib file:../sib local", [], PASS],
  [
    "a local one that was there",
    "deps.lock: api * local",
    "deps.txt: api * - | deps.lock: api * local, a 1 1.0.0",
    [["a@1.0.0"]],
    PASS,
  ],
  [
    "a local one leaves the other names",
    NONE,
    "deps.lock: api * local | deps.txt: api * -, other 1.0.0 1.0.0",
    [["other@1.0.0"]],
    PASS,
  ],
  [
    "the version that a range had",
    "deps.lock: x ^1 3.0.0, y ^1 1.0.0",
    "deps.txt: y ^1 - | deps.lock: x ^1 3.0.0, y ^1 1.0.0, a 1 1.0.0",
    [["a@1.0.0", "y@1.0.0"]],
    PASS,
  ],
  [
    "each version that a range had",
    "deps.lock: y ^1 1.0.0, y ^1 1.1.0",
    "deps.txt: y ^1 - | deps.lock: y ^1 1.0.0, y ^1 1.1.0, a 1 1.0.0",
    [["a@1.0.0", "y@1.0.0", "y@1.1.0"]],
    PASS,
  ],
  [
    "not the version of another range",
    "deps.lock: y ^1 1.0.0",
    "deps.txt: y ^2 - | deps.lock: y ^1 1.0.0, a 1 1.0.0",
    [["a@1.0.0", "y"]],
    unknownVersion("y"),
  ],
  [
    "a new version before one that was there",
    "deps.lock: y ^1 1.0.0",
    "deps.txt: y ^1 - | deps.lock: y ^1 1.0.0, y ^1 1.1.0",
    [["y@1.1.0"]],
    PASS,
  ],
  [
    "a URL, without the version of another spec",
    NONE,
    "deps.txt: x https://e.test/x.tgz -, x 1.0.0 1.0.0",
    [["x", "x@1.0.0"]],
    unknownVersion("x"),
  ],
  [
    "an alias, after the version of another spec",
    NONE,
    "deps.txt: x 1.0.0 1.0.0, x npm:evil@1.0.0 -",
    [["x", "x@1.0.0"]],
    unknownVersion("x"),
  ],
  [
    "a range, without the version of another spec in another file",
    NONE,
    "deps.txt: x ^1.0.0 - | sub/deps.txt: x 1.0.0 1.0.0",
    [["x", "x@1.0.0"]],
    unknownVersion("x"),
  ],
  [
    "the version that a range had, when another spec comes in",
    "deps.lock: y ^1 1.0.0",
    "deps.txt: y ^1 - | deps.lock: y ^1 1.0.0, y 2.0.0 2.0.0",
    [["y@1.0.0", "y@2.0.0"]],
    PASS,
  ],
  [
    "not the version of the same range of another package",
    NONE,
    "deps.txt: x ^1 - | deps.lock: a ^1 1.0.0",
    [["a@1.0.0", "x"]],
    unknownVersion("x"),
  ],
  [
    "a commit that only the lockfile changes",
    "deps.lock: x github:a/x #1, y github:a/y #1",
    "deps.lock: x github:a/x #2, y github:a/y #1",
    [["x"]],
    unknownVersion("x"),
  ],
  [
    "a commit of a name that the registry does not have",
    "deps.lock: ghost github:a/x #1",
    "deps.lock: ghost github:a/x #2",
    [["ghost"]],
    fail(notFound("ghost", "deps.lock")),
  ],
  [
    "one that is no longer local",
    "deps.lock: x * local",
    "deps.lock: x * -",
    [["x"]],
    unknownVersion("x"),
  ],
  [
    "what is fixed, without the version that comes in",
    NONE,
    "deps.lock: x ^1 #1, x ^1 1.0.0",
    [["x", "x@1.0.0"]],
    unknownVersion("x"),
  ],
  [
    "what is fixed, without the version that was there",
    "deps.lock: x ^1 1.0.0",
    "deps.lock: x ^1 1.0.0, x ^1 #1",
    [["x"]],
    unknownVersion("x"),
  ],
])("what is asked: %s", async (_name, before, after, calls, expected) => {
  const source = new FakeSource();
  const given = context(createRepo(before, after), source);
  expect(await run(given)).toStrictEqual(expected);
  expect(source.calls).toStrictEqual(calls);
  for (const received of source.signals) expect(received).toBe(signal);
});

test.each([
  ["its old path", "deps.txt", [], PASS],
  ["nothing, if it was not read", "other.txt", [["old@1.0.0"]], MOVED],
])(
  "a renamed file is compared with %s",
  async (_name, path, calls, expected) => {
    const repo = createRepo(`${path}: old 1 1.0.0`, "sub/keep.txt: text");
    repo.git("mv", path, "sub/deps.txt");
    repo.commit("Move the file");
    const source = new FakeSource();

    expect(await run(context(repo, source))).toStrictEqual(expected);
    expect(source.calls).toStrictEqual(calls);
  },
);

test("what the base removed after the branch was cut is not new", async () => {
  const repo = createRepo("deps.txt: old 1 1.0.0", NONE);
  repo.commit("Work");
  repo.git("switch", "--quiet", "main");
  write(repo, "deps.txt: ");
  repo.commit("Remove a dependency");
  repo.git("switch", "--quiet", "work");
  write(repo, "deps.txt: old 1 1.0.0, good 1 1.0.0");
  repo.commit("Add a dependency");
  const source = new FakeSource();

  expect(await run(context(repo, source))).toStrictEqual(PASS);
  expect(source.calls).toEqual([["good@1.0.0"]]);
});

test("without a source it is not covered, if there is a file to read", async () => {
  const repo = createRepo("deps.txt: old 1 1.0.0", NONE);
  expect(await run(context(repo))).toStrictEqual(PASS);

  write(repo, "deps.txt: ");
  expect(await run(context(repo))).toStrictEqual({
    status: "not-covered",
    message: "the adapter does not read dependencies",
  });

  rmSync(join(repo.dir, "deps.txt"));
  expect(await run(context(repo))).toStrictEqual(PASS);
  expect(await run(context(repo, new FakeSource()))).toStrictEqual(PASS);
});

function answer(...published: (string | null)[]): Partial<DependencySource> {
  const facts = published.map((date) => ({
    found: true,
    published: date,
    vulnerabilities: [],
  }));
  return { lookup: () => Promise.resolve(facts) };
}

const BROKEN: Partial<DependencySource> = {
  declared: () => {
    throw new Error("broken file");
  },
};
const OFFLINE = { lookup: () => Promise.reject(new Error("no network")) };
const BAD_DATE = "the registry gave a date it should not for a dependency";
const BAD_COUNT = "the registry did not answer for each dependency";

test.each<[string, Partial<DependencySource>, string]>([
  ["declared throws", BROKEN, "broken file"],
  ["lookup rejects", OFFLINE, "no network"],
  ["an answer is missing", answer(), BAD_COUNT],
  ["there is an answer too many", answer(OLD_DATE, OLD_DATE), BAD_COUNT],
  ["there is no date", answer(null), BAD_DATE],
  ["the date is not one", answer("not a date"), BAD_DATE],
])("it is an error when %s", async (_name, broken, message) => {
  const source = Object.assign(new FakeSource(), broken);
  const given = context(createRepo(NONE, "deps.txt: a 1 1.0.0"), source);

  await expect(run(given)).rejects.toThrow(new Error(message));
  expect(await runChecks([check], given, 1)).toMatchObject([
    { status: "error", message },
  ]);
});

test("the source reads the other files as they were with each text", async () => {
  const repo = createRepo(
    "deps.txt: a 1 1.0.0 | side.txt: old",
    "deps.txt: a 1 2.0.0 | side.txt: new",
  );
  const seen: unknown[] = [];
  const reads: Partial<DependencySource> = {
    declared: (_path, text, read) => {
      seen.push([text, read("side.txt"), read("none.txt")]);
      return [];
    },
  };
  await run(context(repo, Object.assign(new FakeSource(), reads)));
  expect(seen).toEqual([
    ["a 1 2.0.0\n", "new\n", null],
    ["a 1 1.0.0\n", "old\n", null],
  ]);
});

test("it runs at levels 1 to 3, with 120 seconds and the real clock", async () => {
  expect(newDependencies.timeoutMs).toBe(120_000);
  const published = new Date(Date.now() - DAY_MS).toISOString();
  const source = new FakeSource({ "a@1.0.0": { published } });
  const repo = createRepo(NONE, "deps.txt: a 1 1.0.0, b 1 1.0.0");
  const given = context(repo, source);

  expect(await runChecks([newDependencies], given, 0)).toEqual([]);
  for (const level of [1, 2, 3] as const) {
    const runs = await runChecks([newDependencies], given, level);
    expect(runs).toMatchObject([
      {
        ...{ id: "C10", name: "new-dependencies", effect: "block" },
        findings: [{ rule: "dependency-too-new" }],
      },
    ]);
  }
});
