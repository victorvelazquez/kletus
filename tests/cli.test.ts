import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { run } from "../src/cli.js";

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

test("--version prints only the version from package.json", () => {
  expect(run(["--version"])).toEqual({
    exitCode: 0,
    stdout: `${manifest.version}\n`,
    stderr: "",
  });
});

test("any other invocation fails with a usage message", () => {
  const result = run([]);

  expect(result.exitCode).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Usage");
});
