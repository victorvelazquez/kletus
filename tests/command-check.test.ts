import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import {
  type CheckContext,
  commandCheck,
  lastLines,
  runChecks,
} from "../src/core/checks/index.js";
import { parseConfig } from "../src/core/config/index.js";

// Every test starts a process.
vi.setConfig({ testTimeout: 15_000 });

const COMMIT = "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1";
const root = realpathSync(mkdtempSync(join(tmpdir(), "kletus-command-")));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const check = commandCheck({
  id: "T02",
  name: "test-format",
  effects: ["block", "block", "block", "block"],
  command: "format",
  rule: "test-failed",
});

/** A context whose configuration declares that format command, or none. */
function context(
  format: string[] | null,
  lint: string[] | null = null,
): CheckContext {
  const result = parseConfig('{ "branches": { "production": "main" } }');
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  const { config } = result;
  return {
    root,
    base: { ref: "main", commit: COMMIT, mergeBase: COMMIT },
    config: { ...config, commands: { ...config.commands, format, lint } },
    change: { files: [] },
  };
}

/** The command that runs a script with this Node. */
function node(script: string): string[] {
  return [process.execPath, "-e", script];
}

function runIt(format: string[] | null) {
  return check.run(context(format), new AbortController().signal);
}

function finding(command: string[], code: number): unknown {
  return {
    file: null,
    line: null,
    rule: "test-failed",
    message: `The format command ended with code ${String(code)}.`,
    fix: `Run \`${command.join(" ")}\`, fix what it reports and run check again.`,
    patch: null,
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 100 && !condition(); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("a command that ends with 0 passes", async () => {
  expect(await runIt(node(""))).toEqual({ status: "pass" });
});

test("a command that ends with another code fails, with what it wrote", async () => {
  const command = node('console.log("bad.ts"); process.exitCode = 1;');

  expect(await runIt(command)).toEqual({
    status: "fail",
    findings: [finding(command, 1)],
    output: "bad.ts",
  });
});

test("the output that is kept is the end", async () => {
  const numbered = await runIt(
    node(
      'for (let i = 1; i <= 150; i += 1) console.log("line " + i); process.exitCode = 1;',
    ),
  );
  const long = await runIt(
    node(
      'console.error("a".repeat(10000) + "b".repeat(20000)); process.exitCode = 1;',
    ),
  );

  expect(numbered).toMatchObject({
    output: Array.from(
      { length: 100 },
      (_, i) => `line ${String(i + 51)}`,
    ).join("\n"),
  });
  expect(long).toMatchObject({ output: "b".repeat(20_000) });
});

test.each([
  ["a\nb\n", "a\nb"],
  ["a\nb", "a\nb"],
  ["a\n\n", "a\n"],
  ["", ""],
  [`${"x\n".repeat(100)}y`, `${"x\n".repeat(99)}y`],
  [`a${"é".repeat(20_000)}\n`, "é".repeat(20_000)],
])("lastLines drops one final line break and keeps the end", (text, kept) => {
  expect(lastLines(text)).toBe(kept);
});

test("without a declared command the check could not look", async () => {
  expect(await runIt(null)).toEqual({
    status: "not-covered",
    message: "no format command is declared",
  });
});

test("a command that cannot run is an error", async () => {
  const runs = await runChecks([check], context(["kletus-no-such-program"]), 1);

  expect(runs).toMatchObject([
    {
      status: "error",
      message:
        "kletus-no-such-program could not run: spawn kletus-no-such-program ENOENT",
      output: null,
    },
  ]);
});

test("the command runs in the root of the repository", async () => {
  const outcome = await runIt(
    node("process.stdout.write(process.cwd()); process.exitCode = 3;"),
  );

  expect(root).not.toBe(realpathSync(process.cwd()));
  expect(outcome).toMatchObject({ output: root });
});

test("a command that fails without writing leaves no output", async () => {
  const command = node("process.exitCode = 3;");

  const outcome = await runIt(command);
  const runs = await runChecks([check], context(command), 0);

  expect(outcome).toStrictEqual({
    status: "fail",
    findings: [finding(command, 3)],
  });
  expect(runs).toMatchObject([{ status: "fail", output: null }]);
});

test("the time limit stops the command", async () => {
  const pidFile = join(root, "pid");
  const command = node(
    `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => undefined, 60000);`,
  );

  const runs = await runChecks([check], context(command), 1, {
    defaultTimeoutMs: 2000,
  });
  const pid = Number(readFileSync(pidFile, "utf8"));
  await waitFor(() => !alive(pid));

  expect(runs).toMatchObject([
    { status: "error", message: "timed out after 2000 ms" },
  ]);
  expect(pid).toBeGreaterThan(0);
  expect(alive(pid)).toBe(false);
});

test("a check built with another command names it when it fails", async () => {
  const lint = commandCheck({
    id: "T04",
    name: "test-lint",
    effects: [null, "block", "block", "block"],
    command: "lint",
    rule: "lint-failed",
  });
  const command = node('console.log("bad.js"); process.exitCode = 2;');

  // The format command passes: only the lint one can fail.
  const outcome = await lint.run(
    context(node(""), command),
    new AbortController().signal,
  );

  expect(outcome).toStrictEqual({
    status: "fail",
    findings: [
      {
        file: null,
        line: null,
        rule: "lint-failed",
        message: "The lint command ended with code 2.",
        fix: `Run \`${command.join(" ")}\`, fix what it reports and run check again.`,
        patch: null,
      },
    ],
    output: "bad.js",
  });
});

test("a check reads its own command, and declares a time limit only when given one", async () => {
  const spec = {
    id: "T04",
    name: "test-lint",
    effects: [null, "block", "block", "block"],
    command: "lint",
    rule: "lint-failed",
  } as const;

  expect(commandCheck({ ...spec, timeoutMs: 120_000 })).toMatchObject({
    id: "T04",
    name: "test-lint",
    effects: [null, "block", "block", "block"],
    timeoutMs: 120_000,
  });
  expect("timeoutMs" in commandCheck(spec)).toBe(false);
  // The context declares the format command, not the lint one.
  expect(
    await commandCheck(spec).run(
      context(node("")),
      new AbortController().signal,
    ),
  ).toEqual({ status: "not-covered", message: "no lint command is declared" });
});
