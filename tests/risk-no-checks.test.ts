import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type * as Checks from "../src/core/checks/index.js";
import { runCheck } from "../src/core/commands/check.js";
import { runRisk } from "../src/core/commands/risk.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

// The result of risk shows no checks, so from the outside nobody can tell
// whether they ran: the list of real checks is replaced by one that counts.
const probe = vi.hoisted(() => ({ runs: 0 }));

vi.mock("../src/core/checks/index.js", async (importOriginal) => {
  const original = await importOriginal<typeof Checks>();
  const counting: Checks.Check = {
    id: "C99",
    name: "counting",
    effects: ["block", "block", "block", "block"],
    run: () => {
      probe.runs += 1;
      return { status: "pass" };
    },
  };
  return { ...original, CHECKS: [counting] };
});

useCleanGitConfig();

const open: FixtureRepo[] = [];

beforeEach(() => {
  probe.runs = 0;
});

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

test("risk runs no checks, and check runs them", async () => {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  repo.writeFile(
    "kletus.json",
    `${JSON.stringify({ branches: { production: "main" } })}\n`,
  );
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  repo.writeFile("add.ts", "export const one = 1;\n");
  const where = { cwd: repo.dir, base: null };

  const risk = await runRisk(where);

  expect(risk.risk?.level).toBe(2);
  expect(probe.runs).toBe(0);

  const report = await runCheck(where);

  expect(report.checks.map((check) => check.id)).toEqual(["C99"]);
  expect(probe.runs).toBe(1);
});
