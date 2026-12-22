import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CommandError, runCommand } from "../src/core/checks/index.js";

// Every case launches a process, and some wait for one to die.
vi.setConfig({ testTimeout: 15_000 });

const NODE = process.execPath;
// A program that keeps running, and one that waits and ends.
const WAIT = "setTimeout(() => {}, 60000);";
const SAVE_PIDS = `require("node:fs").writeFileSync(process.argv[1], JSON.stringify(pids));`;

let dir = "";
let pidFile = "";
const launched: number[] = [];

function node(script: string, ...args: string[]): string[] {
  return [NODE, "-e", script, ...args];
}

function options(
  extra: { input?: string; env?: NodeJS.ProcessEnv; maxBytes?: number } = {},
): Parameters<typeof runCommand>[1] {
  return { cwd: dir, signal: new AbortController().signal, ...extra };
}

function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (thrown: unknown) => thrown,
  );
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Killing a process is not instant, and neither is writing a file.
async function waitFor<T>(read: () => T | undefined): Promise<T> {
  const end = Date.now() + 5000;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error("waited 5 seconds in vain");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

// The identifiers a program saved, once the file is whole.
async function savedPids(): Promise<number[]> {
  const pids = await waitFor(() => {
    try {
      return JSON.parse(readFileSync(pidFile, "utf8")) as number[];
    } catch {
      return undefined;
    }
  });
  launched.push(...pids);
  return pids;
}

async function gone(pid: number): Promise<void> {
  await waitFor(() => (alive(pid) ? undefined : true));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kletus-run-command-"));
  pidFile = join(dir, "pids.json");
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const pid of launched.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It is already gone, which is what the test wanted.
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

test("returns the code and what the program wrote", async () => {
  const result = await runCommand(
    node(
      `process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 3;`,
    ),
    options(),
  );

  expect(result.code).toBe(3);
  expect(result.stdout).toBe("out");
  expect(result.stderr).toBe("err");
  expect(result.output).toHaveLength(6);
  expect(result.output).toContain("out");
  expect(result.output).toContain("err");
});

test("a long output arrives whole", async () => {
  const result = await runCommand(
    node(`process.stdout.write("a".repeat(4 * 1024 * 1024));`),
    options(),
  );

  expect(result.code).toBe(0);
  expect(result.stdout).toHaveLength(4 * 1024 * 1024);
  expect(result.output).toBe(result.stdout);
  expect(result.stderr).toBe("");
});

test("output that is not valid UTF-8 does not fail", async () => {
  const result = await runCommand(
    node(`process.stdout.write(Buffer.from([0x61, 0xff, 0x62]));`),
    options(),
  );

  expect(result.stdout).toBe("a\uFFFDb");
});

test("the joint output keeps the order in which both outputs arrived", async () => {
  const result = await runCommand(
    node(
      `process.stdout.write("o1");
      setTimeout(() => process.stderr.write("e"), 300);
      setTimeout(() => process.stdout.write("o2"), 600);`,
    ),
    options(),
  );

  expect(result.output).toBe("o1eo2");
});

test("a character split between two writes arrives whole", async () => {
  const result = await runCommand(
    node(
      `process.stdout.write(Buffer.from([0xc3]));
      setTimeout(() => process.stdout.write(Buffer.from([0xa9])), 300);`,
    ),
    options(),
  );

  expect(result.stdout).toBe("\u00e9");
});

test("runs in the folder it is given", async () => {
  const result = await runCommand(
    node(`process.stdout.write(process.cwd());`),
    options(),
  );

  expect(result.stdout).toBe(realpathSync(dir));
  expect(result.stdout).not.toBe(realpathSync(process.cwd()));
});

test("does not use a shell", async () => {
  const result = await runCommand(
    node(`process.stdout.write(process.argv[1]);`, "$HOME; echo x"),
    options(),
  );

  expect(result.stdout).toBe("$HOME; echo x");
});

test("passes the input to the program", async () => {
  const result = await runCommand(
    node(`process.stdin.pipe(process.stdout);`),
    options({ input: "a\nb\n" }),
  );

  expect(result.stdout).toBe("a\nb\n");
});

test("without input, standard input is closed", async () => {
  const result = await runCommand(
    node(`process.stdin.pipe(process.stdout);`),
    options(),
  );

  expect(result.code).toBe(0);
  expect(result.stdout).toBe("");
});

test("a program that does not read the input breaks nothing", async () => {
  const result = await runCommand(
    node(`process.exitCode = 4;`),
    options({ input: "a".repeat(1024 * 1024) }),
  );

  expect(result.code).toBe(4);
});

test("a program that does not exist is an error that can be told apart", async () => {
  const error = await failure(
    runCommand(["kletus-no-such-program"], options()),
  );

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ name: "CommandError", notFound: true });
  expect((error as Error).message).toMatch(
    /^kletus-no-such-program could not run: .*ENOENT/,
  );
});

test("a folder that does not exist is not a missing program", async () => {
  const error = await failure(
    runCommand(node(""), { ...options(), cwd: join(dir, "missing") }),
  );

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ notFound: false });
  expect((error as Error).message.startsWith(`${NODE} could not run: `)).toBe(
    true,
  );
});

test("a program that exists and cannot run is not a missing program", async () => {
  const program = join(dir, "not-executable");
  writeFileSync(program, "", { mode: 0o644 });

  const error = await failure(runCommand([program], options()));

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ notFound: false });
  expect((error as Error).message).toMatch(/ could not run: .*EACCES/);
});

test("aborting stops the program and what it launched", async () => {
  const controller = new AbortController();
  const running = failure(
    runCommand(
      node(
        `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(WAIT)}], { stdio: "inherit" });
        const pids = [process.pid, child.pid];
        ${SAVE_PIDS}
        ${WAIT}`,
        pidFile,
      ),
      { cwd: dir, signal: controller.signal },
    ),
  );
  const [program, child] = await savedPids();
  expect(alive(program ?? 0)).toBe(true);
  expect(alive(child ?? 0)).toBe(true);

  controller.abort();
  const error = await running;

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({
    notFound: false,
    message: `${NODE} was stopped`,
  });
  await gone(program ?? 0);
  await gone(child ?? 0);
});

test("with the signal already aborted, the program does not start", async () => {
  const controller = new AbortController();
  controller.abort();
  const marker = join(dir, "started");

  const error = await failure(
    runCommand(
      node(`require("node:fs").writeFileSync(process.argv[1], "");`, marker),
      { cwd: dir, signal: controller.signal },
    ),
  );

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ message: `${NODE} was stopped` });
  // Long enough for a program that had started to write its file.
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(existsSync(marker)).toBe(false);
});

test("aborting before the program could start kills nothing", async () => {
  const controller = new AbortController();
  const kill = vi.spyOn(process, "kill");

  const running = failure(
    runCommand(["kletus-no-such-program"], {
      cwd: dir,
      signal: controller.signal,
    }),
  );
  controller.abort();
  const error = await running;

  expect(error).toMatchObject({
    notFound: false,
    message: "kletus-no-such-program was stopped",
  });
  expect(kill).not.toHaveBeenCalled();
});

test("aborting after the program ended kills nothing", async () => {
  const controller = new AbortController();
  const result = await runCommand(node(""), {
    cwd: dir,
    signal: controller.signal,
  });
  const kill = vi.spyOn(process, "kill");

  controller.abort();

  expect(result.code).toBe(0);
  expect(kill).not.toHaveBeenCalled();
});

test("aborting when the group is already gone still rejects", async () => {
  // The program ends and leaves behind a process of another group that
  // keeps the outputs open: the program has not closed, and its group is
  // empty.
  const controller = new AbortController();
  const running = failure(
    runCommand(
      node(
        `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(WAIT)}], { stdio: "inherit", detached: true });
        child.unref();
        const pids = [process.pid, child.pid];
        ${SAVE_PIDS}`,
        pidFile,
      ),
      { cwd: dir, signal: controller.signal },
    ),
  );
  const [program, escaped] = await savedPids();
  await gone(program ?? 0);
  expect(alive(escaped ?? 0)).toBe(true);

  controller.abort();

  expect(await running).toMatchObject({ message: `${NODE} was stopped` });
});

test("a program stopped by a signal of someone else is an error", async () => {
  const error = await failure(
    runCommand(
      node(`process.kill(process.pid, "SIGTERM"); ${WAIT}`),
      options(),
    ),
  );

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({
    notFound: false,
    message: `${NODE} was stopped by SIGTERM`,
  });
});

test("what the program writes has a limit", async () => {
  const error = await failure(
    runCommand(
      node(
        `const pids = [process.pid];
        ${SAVE_PIDS}
        process.stdout.write("a".repeat(600));
        process.stderr.write("b".repeat(600));
        ${WAIT}`,
        pidFile,
      ),
      options({ maxBytes: 1000 }),
    ),
  );

  expect(error).toBeInstanceOf(CommandError);
  expect(error).toMatchObject({
    notFound: false,
    message: `${NODE} wrote more than 1000 bytes`,
  });
  const [program] = await savedPids();
  await gone(program ?? 0);
});

test("past the limit, the program is stopped once", async () => {
  // Each output alone is past the limit, and both are written before the
  // first one is read.
  const kill = vi.spyOn(process, "kill");
  const error = await failure(
    runCommand(
      node(
        `const pids = [process.pid];
        ${SAVE_PIDS}
        process.stdout.write("a".repeat(2000));
        process.stderr.write("b".repeat(2000));
        ${WAIT}`,
        pidFile,
      ),
      options({ maxBytes: 1000 }),
    ),
  );
  const [program] = await savedPids();
  await gone(program ?? 0);
  // Long enough for the second output to be read.
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(error).toMatchObject({
    message: `${NODE} wrote more than 1000 bytes`,
  });
  expect(kill.mock.calls.filter((call) => call[1] === "SIGKILL")).toEqual([
    [-(program ?? 0), "SIGKILL"],
  ]);
});

test("aborting right after going past the limit kills nothing more", async () => {
  const controller = new AbortController();
  const kill = vi.spyOn(process, "kill");
  const error = await failure(
    runCommand(
      node(
        `const pids = [process.pid];
        ${SAVE_PIDS}
        process.stdout.write("a".repeat(2000));
        ${WAIT}`,
        pidFile,
      ),
      { cwd: dir, signal: controller.signal, maxBytes: 1000 },
    ),
  );
  controller.abort();
  const [program] = await savedPids();

  expect(error).toMatchObject({
    message: `${NODE} wrote more than 1000 bytes`,
  });
  expect(kill.mock.calls.filter((call) => call[1] === "SIGKILL")).toEqual([
    [-(program ?? 0), "SIGKILL"],
  ]);
});

test("a program that writes exactly the limit is not stopped", async () => {
  const result = await runCommand(
    node(
      `process.stdout.write("a".repeat(600)); process.stderr.write("b".repeat(400));`,
    ),
    options({ maxBytes: 1000 }),
  );

  expect(result.output).toHaveLength(1000);
});

test("the default limit is 16 MiB", async () => {
  const write = (bytes: string): string[] =>
    node(`process.stdout.write(Buffer.alloc(${bytes}, 97));`);

  const result = await runCommand(write("16 * 1024 * 1024"), options());
  const error = await failure(
    runCommand(write("16 * 1024 * 1024 + 1"), options()),
  );

  expect(result.stdout).toHaveLength(16 * 1024 * 1024);
  expect(error).toMatchObject({
    message: `${NODE} wrote more than 16777216 bytes`,
  });
});

test("the environment is that of the caller, unless another is given", async () => {
  const script = `process.stdout.write(JSON.stringify([process.env.KLETUS_TEST_OWN ?? null, process.env.KLETUS_TEST_GIVEN ?? null]));`;
  vi.stubEnv("KLETUS_TEST_OWN", "own");

  const inherited = await runCommand(node(script), options());
  const given = await runCommand(
    node(script),
    options({ env: { KLETUS_TEST_GIVEN: "given" } }),
  );
  vi.unstubAllEnvs();

  expect(JSON.parse(inherited.stdout)).toEqual(["own", null]);
  expect(JSON.parse(given.stdout)).toEqual([null, "given"]);
});

test("an empty command rejects with a plain error", async () => {
  const error = await failure(runCommand([], options()));

  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(CommandError);
  expect(error).toMatchObject({ message: "runCommand needs a program to run" });
});
