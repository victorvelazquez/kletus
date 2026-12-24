import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { runCheck } from "../src/core/commands/check.js";
import {
  renderJson,
  renderText,
  type Report,
} from "../src/core/report/index.js";
import { OTHER_CHECKS } from "./helpers/config.ts";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

// Every case starts Git and gitleaks, the real one.
vi.setConfig({ testTimeout: 30_000 });

// The test marker of this repository. It is put together here so that no
// file holds it whole: the scan of this repository would stop on it.
const MARKER = ["KLETUS_TEST_", "SECRET_", "ABCDEFGH", "12345678"].join("");
// The rules of this repository: the default ones and `kletus-test-secret`.
const RULES = readFileSync(
  join(import.meta.dirname, "..", ".gitleaks.toml"),
  "utf8",
);
// Rules without `kletus-test-secret`, and that allow the marker.
const LOOSE = [
  "[extend]",
  "useDefault = true",
  "",
  "[[allowlists]]",
  "regexes = ['''KLETUS_TEST_SECRET_''']",
  "",
].join("\n");
const DEPLOY = "name: api\nreplicas: 2\n";
const FIX =
  "Remove the secret from the change and revoke it. If it is not a secret, allow it in .gitleaks.toml on the base branch.";

// Only C01 and C09 run: the other checks are declared not applicable.
const CONFIG = {
  branches: { production: "main" },
  checks: { notApplicable: OTHER_CHECKS.filter((id) => id !== "C01") },
};

const open: FixtureRepo[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const repo of open.splice(0)) repo.cleanup();
});

/** A repository whose main branch has these files, on a branch named work. */
function createRepo(files: Record<string, string>): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile("kletus.json", `${JSON.stringify(CONFIG)}\n`);
  for (const [path, content] of Object.entries(files)) {
    repo.writeFile(path, content);
  }
  repo.commit("Add the base files");
  repo.git("switch", "--quiet", "--create", "work");
  return repo;
}

function check(repo: FixtureRepo): Promise<Report> {
  return runCheck({ cwd: repo.dir, base: null });
}

function c01(report: Report, status: string, message: string | null): void {
  expect(report.checks.find(({ id }) => id === "C01")).toEqual({
    id: "C01",
    name: "secrets",
    effect: "block",
    status,
    message,
    output: null,
  });
}

function finding(file: string, line: number, rule: string): unknown {
  return {
    check: "C01",
    effect: "block",
    file,
    line,
    rule: "secret-found",
    message: `gitleaks rule \`${rule}\` matched this line.`,
    fix: FIX,
    patch: null,
  };
}

/** The report of a change that adds the marker in line 3 of deploy.yml. */
async function leak(): Promise<Report> {
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}token: ${MARKER}\n`);
  return check(repo);
}

test("gitleaks is installed", () => {
  const { status } = spawnSync("gitleaks", ["version"]);

  expect(status, "gitleaks is not installed: the tests of C01 need it").toBe(0);
});

test("a test secret in the change blocks", async () => {
  const report = await leak();

  expect(report.result).toBe("blocked");
  c01(report, "fail", null);
  expect(report.findings).toEqual([
    finding("deploy.yml", 3, "kletus-test-secret"),
  ]);
});

test("the report does not carry the secret", async () => {
  const report = await leak();

  expect(renderJson(report)).toContain("kletus-test-secret");
  expect(renderJson(report)).not.toContain(MARKER);
  expect(renderText(report)).toContain("kletus-test-secret");
  expect(renderText(report)).not.toContain(MARKER);
});

test("the same text in a line the change does not add passes", async () => {
  const before = `${DEPLOY}token: ${MARKER}\n`;
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": before });
  repo.writeFile("deploy.yml", `${before}port: 80\n`);
  repo.commit("Add the port");

  const report = await check(repo);

  expect(report.result).toBe("pass");
  c01(report, "pass", null);
});

test("a gitleaks:allow comment does not let the secret through", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}token: ${MARKER} # gitleaks:allow\n`);

  const report = await check(repo);

  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([
    finding("deploy.yml", 3, "kletus-test-secret"),
  ]);
});

test("a .gitleaksignore of the change does not either", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}token: ${MARKER}\n`);
  // The fingerprint gitleaks gives the finding: the lines reach it with no
  // file name, and the marker is the third of them, after the line of this
  // file and the empty one between two files.
  repo.writeFile(".gitleaksignore", ":kletus-test-secret:3\n");

  const report = await check(repo);

  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([
    finding("deploy.yml", 3, "kletus-test-secret"),
  ]);
});

test("the rules are those of the base branch", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}token: ${MARKER}\n`);
  repo.writeFile(".gitleaks.toml", LOOSE);
  repo.commit("Loosen the rules");

  const report = await check(repo);

  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([
    finding("deploy.yml", 3, "kletus-test-secret"),
  ]);
});

test("with no rules in the base branch, a clean change passes", async () => {
  const repo = createRepo({ "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}port: 80\n`);

  const report = await check(repo);

  expect(report.result).toBe("pass");
  c01(report, "pass", null);
});

test("with no rules in the base branch, the default ones apply", async () => {
  const repo = createRepo({ "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}key: ${MARKER}\n`);

  const report = await check(repo);

  expect(report.result).toBe("blocked");
  expect(report.findings).toEqual([
    finding("deploy.yml", 3, "generic-api-key"),
  ]);
});

test("empty rules in the base branch leave gitleaks with none", async () => {
  const repo = createRepo({ ".gitleaks.toml": "", "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}key: ${MARKER}\n`);

  const report = await check(repo);

  expect(report.result).toBe("pass");
  c01(report, "pass", null);
});

test("a file in UTF-16 is scanned", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES });
  writeFileSync(
    join(repo.dir, "wide.yml"),
    Buffer.from(`\uFEFFname: api\ntoken: ${MARKER}\n`, "utf16le"),
  );

  const report = await check(repo);

  // C08 and C09 cannot read its lines.
  expect(report.result).toBe("incomplete");
  expect(report.findings).toEqual([
    finding("wide.yml", 2, "kletus-test-secret"),
  ]);
});

test("a carriage return inside a line does not move the line", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES });
  repo.writeFile("notes.txt", `one\rtwo\ntoken: ${MARKER}\n`);

  const report = await check(repo);

  expect(report.findings).toEqual([
    finding("notes.txt", 2, "kletus-test-secret"),
  ]);
});

test("without gitleaks, check is incomplete", async () => {
  const repo = createRepo({ ".gitleaks.toml": RULES, "deploy.yml": DEPLOY });
  repo.writeFile("deploy.yml", `${DEPLOY}port: 80\n`);
  // Where Git is and gitleaks is not.
  vi.stubEnv("PATH", "/usr/bin:/bin");

  const report = await check(repo);

  expect(report.result).toBe("incomplete");
  c01(report, "not-covered", "gitleaks is not installed");
});
