import { afterEach, beforeAll, expect, test } from "vitest";
import { type Check, GATE_CHECKS } from "../src/core/checks/index.js";
import { runGate } from "../src/core/commands/gate.js";
import {
  type Half,
  joinReports,
  MAX_REPORT,
  renderJson,
  type Report,
} from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const BRANCH = "fix-lines";
const PASSES = [process.execPath, "--version"];
const FAILS = [process.execPath, "-e", "console.log('bad'); process.exit(1)"];

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

/** A change of level 2, or of level 0, that main judges with these checks. */
function createRepo(
  checks: string[],
  commands: object,
  file = "added.txt",
): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const notApplicable = OTHER_CHECKS.filter((id) => !checks.includes(id));
  repo.writeFile(
    "kletus.json",
    JSON.stringify({
      branches: { production: "main" },
      limits: { changedLines: 3 },
      checks: { notApplicable },
      commands,
    }),
  );
  repo.commit("chore(repo): add the configuration");
  repo.git("switch", "--quiet", "--create", BRANCH);
  repo.writeFile(file, "line\n".repeat(5));
  repo.commit("fix(repo): add lines");
  return repo;
}

const gate = (repo: FixtureRepo, only?: Half, base = "main"): Promise<Report> =>
  runGate({ cwd: repo.dir, base, branch: BRANCH, only: only ?? null });

async function halves(
  repo: FixtureRepo,
  base?: string,
): Promise<[string, string]> {
  return [
    renderJson(await gate(repo, "read", base)),
    renderJson(await gate(repo, "run", base)),
  ];
}

const FULL = { lint: PASSES, format: PASSES, test: FAILS, build: FAILS };
const RUNNERS = ["C02", "C04", "C06", "C13", "C15"];
const SOME = [...RUNNERS, "C26", "C27"];

test.each<[string, Report["result"], string[], object, string?]>([
  ["with findings in both halves", "blocked", SOME, FULL],
  ["that passes", "pass", ["C02", "C27"], { format: PASSES }, "a.md"],
  ["with a check that is not covered", "incomplete", ["C04", "C27"], {}],
  ["with nothing to run", "blocked", ["C27"], {}],
])(
  "two true halves of a change %s give the report of the whole gate: %s",
  async (_name, result, checks, commands, file) => {
    const repo = createRepo(checks, commands, file);
    const [read, run] = await halves(repo);
    const joined = joinReports(read, run);
    expect(joined.result).toBe(result);
    // As text, so that the order of the keys counts too.
    expect(renderJson(joined)).toBe(renderJson(await gate(repo)));
  },
);

test.each([
  ["config", "main"],
  ["git", "nope"],
])(
  "two true halves that could not start (%s) give the report of the whole gate",
  async (kind, base) => {
    const repo = createFixtureRepo("repo-ts");
    open.push(repo);
    const [read, run] = await halves(repo, base);
    const whole = await gate(repo, undefined, base);
    expect(whole.error?.kind).toBe(kind);
    expect(renderJson(joinReports(read, run))).toBe(renderJson(whole));
  },
);

/** The halves of a change that fails, and of two of level 0 that pass. */
let READ = "";
let RUN = "";
let READ_PASS = "";
let RUN_PASS = "";
let READ_ALONE = "";
let RUN_NOTHING = "";

beforeAll(async () => {
  [READ, RUN] = await halves(createRepo(SOME, FULL));
  [READ_PASS, RUN_PASS] = await halves(
    createRepo(["C02", "C27"], { format: PASSES }, "a.md"),
  );
  [READ_ALONE, RUN_NOTHING] = await halves(createRepo(["C27"], {}, "a.md"));
  // The time limit of the tests does not reach a hook, and a slow machine needs it.
}, 30_000);

type Path = (string | number)[];

/** The text of a report with one field changed, or taken out. */
function damage(source: string, path: Path, value?: unknown): string {
  const report: unknown = JSON.parse(source);
  let place = report as Record<string | number, unknown>;
  for (const step of path.slice(0, -1)) {
    place = place[step] as Record<string | number, unknown>;
  }
  // JSON leaves out a field that is undefined.
  place[path.at(-1) ?? ""] = value;
  return JSON.stringify(report);
}

/** The report is incomplete, and each check that had to run says why. */
function expectNoRun(report: Report, message: string): void {
  expect(report).toMatchObject({ result: "incomplete", error: null });
  const runners = report.checks.filter(({ id }) => RUNNERS.includes(id));
  expect(runners.map(({ id }) => id)).toEqual(RUNNERS);
  for (const check of runners) {
    const name = GATE_CHECKS.find(({ id }) => id === check.id)?.name;
    const expected = { name, status: "error", message, output: null };
    expect(check).toMatchObject(expected);
  }
  // What the other half said stays.
  expect(report.checks).toHaveLength(RUNNERS.length + 3);
  expect(report.findings.map(({ check }) => check)).toEqual(["C09"]);
}

const cannot = (why: string): string =>
  `The report of the half "run" cannot be used: ${why}.`;

test("a report of the half that runs that is not there or is not one", () => {
  const cases: [Parameters<typeof joinReports>[1], string][] = [
    [{ missing: "Nobody left it." }, "Nobody left it."],
    ["", cannot("it is not JSON")],
    ["pass", cannot("it is not JSON")],
    [READ, cannot("only is not valid")],
    [damage(RUN, ["head"]), cannot("head is not valid")],
    // Also a field that nobody would use.
    [damage(RUN, ["risk", "level"], "2"), cannot("risk.level is not valid")],
    [RUN.padEnd(MAX_REPORT + 1, " "), cannot("it is too long")],
  ];
  for (const [source, message] of cases) {
    expectNoRun(joinReports(READ, source), message);
  }
});

const OTHER_CHECKS_RAN = 'The half "run" does not have the checks that had to';

const entry = (id: string): object => ({
  id,
  name: "x",
  effect: "block",
  status: "pass",
  message: null,
  output: null,
});

test.each<[string, Path, unknown]>([
  ["one more", ["checks", 5], entry("C14")],
  ["one that reads", ["checks", 5], entry("C07")],
  ["one that does not exist", ["checks", 5], entry("toString")],
  ["one in place of another", ["checks", 0, "id"], "C14"],
  ["one that reads in place of another", ["checks", 0, "id"], "C09"],
])("a half that runs with %s is not used", (_name, path, value) => {
  expectNoRun(
    joinReports(READ, damage(RUN, path, value)),
    `${OTHER_CHECKS_RAN} run.`,
  );
});

test("a half that runs without a check, or with one twice, is not used", () => {
  const { checks } = JSON.parse(RUN) as Report;
  const [first, second, ...others] = checks;
  const without = damage(RUN, ["checks"], [second, ...others]);
  expectNoRun(joinReports(READ, without), `${OTHER_CHECKS_RAN} run.`);
  const twice = damage(RUN, ["checks"], [first, first, ...others]);
  expectNoRun(
    joinReports(READ, twice),
    cannot("checks has the same check twice"),
  );
});

test.each<[Path]>([[["head"]], [["base", "commit"]], [["base", "mergeBase"]]])(
  "a half that runs with another %j is not used",
  (path) => {
    expectNoRun(
      joinReports(READ, damage(RUN, path, "f".repeat(40))),
      "The two halves did not judge the same commits.",
    );
  },
);

test.each<[Path, unknown]>([
  [["risk", "level"], 0],
  [["risk", "signals"], []],
  [["notApplicable"], ["C02", "C04"]],
  [["result"], "pass"],
  [["base", "ref"], "other"],
  [["checks", 2, "effect"], "warn"],
  [["checks", 2, "name"], "other"],
  [["findings", 0, "effect"], "warn"],
])("a lie of the half that runs about %j changes nothing", (path, value) => {
  const lie = damage(RUN, path, value);
  expect(JSON.parse(lie)).not.toEqual(JSON.parse(RUN));
  expect(joinReports(READ, lie)).toEqual(joinReports(READ, RUN));
});

test.each<[string, Path, unknown, string]>([
  ["fails without findings", ["findings"], [], "checks[2] contradicts itself"],
  [
    "passes with findings",
    ["checks", 2, "status"],
    "pass",
    "checks[2] contradicts itself",
  ],
  [
    "brings a finding of one that reads",
    ["findings", 0, "check"],
    "C07",
    "findings[0].check is not valid",
  ],
])("a check that runs and %s is not used", (_name, path, value, why) => {
  expectNoRun(joinReports(READ, damage(RUN, path, value)), cannot(why));
});

test("a half that runs that could not start says why", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const [, run] = await halves(repo, "nope");
  const failed = damage(run, ["error", "messages"], ["one", "two"]);
  expectNoRun(
    joinReports(READ, failed),
    'The half "run" could not start: one; two',
  );
});

test("without a check to run, the report itself is incomplete", () => {
  expect(joinReports(READ_ALONE, RUN_NOTHING)).toMatchObject({
    result: "pass",
    error: null,
  });
  expect(joinReports(READ_ALONE, "")).toMatchObject({
    result: "incomplete",
    error: { kind: "internal", messages: [cannot("it is not JSON")] },
    checks: [{ id: "C27", status: "pass" }],
  });
});

test("neither is it a pass when the checks to run only warn", () => {
  const checks = GATE_CHECKS.map((check): Check =>
    check.id === "C02"
      ? { ...check, effects: ["warn", "warn", "warn", "warn"] }
      : check,
  );
  const joined = joinReports(READ_PASS, RUN_PASS, checks);
  expect(joined).toMatchObject({ result: "pass", error: null });
  expect(joined.checks[0]).toMatchObject({ id: "C02", effect: "warn" });
  expect(joinReports(READ_PASS, "", checks)).toMatchObject({
    result: "incomplete",
    error: { kind: "internal", messages: [cannot("it is not JSON")] },
    checks: [{ id: "C02", status: "error" }, { id: "C27" }],
  });
});

test("nothing passes without the report of the half that reads", () => {
  expect(joinReports(READ_PASS, RUN_PASS).result).toBe("pass");
  const lacks = 'The half "read" does not have the checks that had to run.';
  const cases: [Parameters<typeof joinReports>[0], string][] = [
    [{ missing: "Nobody left it." }, "Nobody left it."],
    ["", cannot("it is not JSON").replace("run", "read")],
    [RUN_PASS, cannot("only is not valid").replace("run", "read")],
    [
      damage(READ_PASS, ["risk"]),
      cannot("risk is not valid").replace("run", "read"),
    ],
    [damage(READ_PASS, ["checks"], []), lacks],
    [damage(READ_PASS, ["checks", 1], entry("C02")), lacks],
  ];
  for (const [read, message] of cases) {
    const report = joinReports(read, RUN_PASS);
    expect(report).toMatchObject({
      command: "gate",
      only: null,
      result: "incomplete",
      error: { kind: "internal", messages: [message] },
    });
    // The base is known when the report could be read.
    expect(report.base === null).toBe(message !== lacks);
  }
});

test("a half that reads that could not start wins over one that passes", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const [read] = await halves(repo);
  expect(joinReports(read, RUN_PASS)).toEqual(await gate(repo));
});

test("the result comes from the checks, not from what the half that reads says", () => {
  const { checks, findings } = JSON.parse(RUN) as Report;
  const passing = damage(
    damage(
      RUN,
      ["checks"],
      checks.map(({ id }) => entry(id)),
    ),
    ["findings"],
    [],
  );
  expect(findings).not.toHaveLength(0);
  const lie = damage(READ, ["result"], "pass");
  const joined = joinReports(lie, passing);
  expect(joined.result).toBe("blocked");
  expect(joined.findings.map(({ check }) => check)).toEqual(["C09"]);
});

test("a check that does not run at the level does not have to be there", () => {
  const { checks, findings } = JSON.parse(RUN) as Report;
  const early = (id: string): boolean => id !== "C13" && id !== "C15";
  const run = damage(
    damage(
      RUN,
      ["checks"],
      checks.filter(({ id }) => early(id)),
    ),
    ["findings"],
    findings.filter(({ check }) => early(check)),
  );
  const read = damage(READ, ["risk", "level"], 1);
  const joined = joinReports(read, run);
  expect(joined.result).toBe("blocked");
  expect(joined.checks.map(({ id }) => id)).toEqual([
    "C02",
    "C04",
    "C06",
    "C09",
    "C26",
    "C27",
  ]);
  expect(
    joinReports(read, RUN).checks.find(({ id }) => id === "C02")?.message,
  ).toBe(`${OTHER_CHECKS_RAN} run.`);
});
