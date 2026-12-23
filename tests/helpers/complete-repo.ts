// The two fixture repositories, set up so that check runs every check that
// applies to them with the real tools: Git, gitleaks, Prettier, ESLint, tsc,
// Vitest and python3. Each one has a task in main and is left on a branch
// that names it, with nothing changed yet.

import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { createFixtureRepo, type FixtureRepo } from "./fixture-repo.ts";
import { marker, skipMarker } from "./markers.ts";

const MODULES = join(import.meta.dirname, "..", "..", "node_modules");

/** The command that runs a tool this repository has installed, by its path. */
function tool(path: string, ...args: string[]): string[] {
  return [process.execPath, join(MODULES, path), ...args];
}

const ESLINT_CONFIG = `import tseslint from "typescript-eslint";

export default [
  {
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    rules: { "no-empty": "error" },
  },
];
`;

const ADD_TEST = `import { expect, test } from "vitest";
import { add } from "./add.ts";

test("adds two numbers", () => {
  expect(add(2, 3)).toBe(5);
});
`;

/** Commits the setup in main, with a task, and starts the branch of the task. */
function startTask(repo: FixtureRepo, config: object): void {
  repo.writeFile("kletus.json", JSON.stringify(config));
  repo.writeFile("docs/tasks/T1.1.md", "# T1.1 Add a note\n");
  repo.commit("chore(repo): set up the repository");
  repo.git("switch", "--quiet", "--create", "t1-1-add-note");
}

/** The TypeScript repository. Every check applies. */
export function createTypescriptRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  onTestFinished(() => {
    repo.cleanup();
  });
  const vitest = join("vitest", "vitest.mjs");
  // Without a slash: the modules are a link, not a folder.
  repo.writeFile(".gitignore", "node_modules\n");
  symlinkSync(MODULES, join(repo.dir, "node_modules"));
  repo.writeFile("eslint.config.js", ESLINT_CONFIG);
  repo.writeFile("add.test.ts", ADD_TEST);
  startTask(repo, {
    branches: { production: "main" },
    adapter: "typescript",
    paths: { tasks: ["docs/tasks/**"] },
    commands: {
      format: tool("prettier/bin/prettier.cjs", "--check", "**/*.ts"),
      lint: tool("eslint/bin/eslint.js", "."),
      typecheck: tool("typescript/bin/tsc", "--noEmit"),
      test: tool(vitest, "run"),
      testRelated: tool(vitest, "related", "--run", "{files}"),
    },
  });
  return repo;
}

/** Commits a change that skips the only test of the TypeScript repository. */
export function skipTypescriptTest(repo: FixtureRepo): void {
  repo.writeFile(
    "add.test.ts",
    ADD_TEST.replace("test(", `test${skipMarker()}`),
  );
  repo.commit("test(add): skip a test");
}

/** The Python repository, with the generic adapter: it declares everything. */
export function createPythonRepo(): FixtureRepo {
  const repo = createFixtureRepo("repo-py");
  onTestFinished(() => {
    repo.cleanup();
  });
  repo.writeFile(".gitignore", "__pycache__/\n");
  startTask(repo, {
    branches: { production: "main" },
    checks: { notApplicable: ["C02", "C04", "C05"] },
    paths: {
      source: ["**/*.py"],
      tests: ["**/test_*.py"],
      tasks: ["docs/tasks/**"],
    },
    commands: { test: ["python3", "-m", "unittest"] },
    markers: {
      testCase: ["def test_"],
      testSkip: [marker("@unittest", ".skip")],
      assertion: ["self.assert"],
      suppression: ["noqa", "type: ignore"],
    },
  });
  return repo;
}
