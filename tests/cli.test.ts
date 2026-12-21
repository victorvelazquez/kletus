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

test.each([[["--versoin"]], [[]], [["nada"]]])(
  "%j is a usage error, with its own exit code",
  (args) => {
    expect(run(args)).toEqual({
      exitCode: 3,
      stdout: "",
      stderr: "Usage: kletus --version\n",
    });
  },
);
