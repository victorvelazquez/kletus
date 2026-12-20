import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

const manifest = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as Partial<Record<(typeof FIELDS)[number], Record<string, string>>>;

test("every dependency version in package.json is an exact x.y.z", () => {
  const loose = FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([, version]) => !EXACT_VERSION.test(version))
      .map(([name, version]) => `${field}: ${name}@${version}`),
  );

  expect(loose).toEqual([]);
});
