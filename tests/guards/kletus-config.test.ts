import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseConfig } from "../../src/core/config/index.js";

const FILE_URL = new URL("../../kletus.json", import.meta.url);

test("the configuration of this repository is valid and is the expected one", () => {
  expect(parseConfig(readFileSync(FILE_URL, "utf8"))).toEqual({
    ok: true,
    config: {
      branches: { production: "main", staging: null },
      commands: {
        format: null,
        lint: null,
        typecheck: null,
        test: null,
        build: null,
        testRelated: null,
      },
      paths: {
        tests: [],
        manifests: [],
        lockfiles: ["package-lock.json"],
        generated: [],
        tasks: [],
        docs: [],
        source: [],
        migrations: [],
        toolConfig: [],
      },
      limits: { changedLines: 600 },
      risk: { level2: [], level3: [] },
      adapter: "generic",
      profiles: {},
    },
  });
});
