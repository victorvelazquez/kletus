// The adapter of a repository written in TypeScript or JavaScript that uses
// npm or pnpm. It gives the usual groups of paths, the markers of tests and
// of exceptions, the commands that the scripts of the root package.json
// declare, the command that runs only the tests related to a change when the
// repository uses Vitest, and the source of its dependencies.

import type {
  CommandName,
  MarkerKind,
  PathGroup,
} from "../core/config/index.js";
import type { Adapter, ReadFile } from "../core/extensions/index.js";
import { changesCommands } from "./npm-commands.js";
import { declaredDependencies } from "./npm-files.js";
import { createNpmLookup } from "./npm-registry.js";

const ENDINGS = ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];

/** Every pattern starts with a double star, to hold in any folder. */
function paths(): Partial<Record<PathGroup, string[]>> {
  return {
    source: ENDINGS.map((ending) => `**/*.${ending}`),
    tests: [
      ...ENDINGS.flatMap((ending) => [
        `**/*.test.${ending}`,
        `**/*.spec.${ending}`,
      ]),
      "**/__tests__/**",
      "**/__snapshots__/**",
      "**/*.snap",
    ],
    snapshots: ["**/__snapshots__/**", "**/*.snap"],
    manifests: ["**/package.json", "**/pnpm-workspace.yaml"],
    lockfiles: [
      "**/package-lock.json",
      "**/npm-shrinkwrap.json",
      "**/pnpm-lock.yaml",
    ],
    toolConfig: [
      "**/tsconfig*.json",
      "**/eslint.config.*",
      "**/.eslintrc*",
      "**/.prettierrc*",
      "**/prettier.config.*",
      "**/vitest.config.*",
      "**/vitest.workspace.*",
      "**/turbo.json",
      "**/vite.config.*",
      "**/jest.config.*",
      "**/biome.json",
      "**/biome.jsonc",
      "**/.oxlintrc.json",
      "**/.eslintignore",
      "**/.prettierignore",
      "**/.npmrc",
      "**/.pnpmfile.cjs",
      "**/.pnpmfile.mjs",
      "**/.pnp.*",
      "**/.editorconfig",
      "**/node_modules/**",
    ],
  };
}

/** The texts that the checks of tests and of exceptions look for. */
function markers(): Record<MarkerKind, string[]> {
  return {
    // With the dot, a skipped test and a table of tests still count as tests.
    testCase: ["it(", "it.", "test(", "test.", "xit(", "xtest("],
    testSkip: [
      ".skip(",
      ".skip.",
      ".skipIf(",
      ".todo(",
      ".only(",
      "xit(",
      "xtest(",
      "xdescribe(",
    ],
    assertion: [
      "expect(",
      "expect.",
      "assert(",
      "assert.",
      "expectTypeOf(",
      "assertType(",
    ],
    suppression: [
      "eslint-disable",
      "oxlint-disable",
      "biome-ignore",
      "prettier-ignore",
      "@ts-ignore",
      "@ts-expect-error",
      "@ts-nocheck",
    ],
    typeCast: ["as any", "as unknown as"],
  };
}

/** Each command and the script of package.json that runs it. */
const SCRIPTS: readonly (readonly [CommandName, string])[] = [
  ["format", "format:check"],
  ["lint", "lint"],
  ["typecheck", "typecheck"],
  ["test", "test"],
  ["build", "build"],
];

/** How each package manager runs a program the repository has installed. */
const RUNNERS = {
  // Neither of them downloads a package that is not installed.
  npm: ["npx", "--no-install"],
  pnpm: ["pnpm", "exec"],
};

type Fields = Record<string, unknown>;

/** The value as an object; one that is not an object counts as empty. */
function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null ? (value as Fields) : {};
}

/** The root package.json; one that is missing or broken counts as empty. */
function readManifest(read: ReadFile): Fields {
  // Outside the try: what read throws is not for the adapter to catch. A
  // missing file is an empty text, which is not JSON either.
  const text = read("package.json") ?? "";
  try {
    return fields(JSON.parse(text));
  } catch {
    return {};
  }
}

/** The package manager of the repository, by its lockfile. */
function packageManager(read: ReadFile): "npm" | "pnpm" | null {
  if (read("pnpm-lock.yaml") !== null) return "pnpm";
  if (read("package-lock.json") !== null) return "npm";
  return null;
}

/** `registry` is an address without a slash at the end. */
export function createTypescript({
  registry = "https://registry.npmjs.org",
}: { registry?: string } = {}): Adapter {
  return {
    name: "typescript",
    defaults(read) {
      const commands: Partial<Record<CommandName, string[]>> = {};
      const manager = packageManager(read);
      if (manager === null) {
        return { commands, paths: paths(), markers: markers() };
      }

      const manifest = readManifest(read);
      const scripts = fields(manifest.scripts);
      for (const [command, script] of SCRIPTS) {
        if (typeof scripts[script] === "string") {
          commands[command] = [manager, "run", script];
        }
      }
      const usesVitest = [manifest.devDependencies, manifest.dependencies].some(
        (list) => Object.hasOwn(fields(list), "vitest"),
      );
      if (usesVitest) {
        commands.testRelated = [
          ...RUNNERS[manager],
          "vitest",
          "related",
          "--run",
          "--passWithNoTests",
          "{files}",
        ];
      }
      return { commands, paths: paths(), markers: markers() };
    },
    commands: {
      files: [
        "**/package.json",
        "**/pnpm-workspace.yaml",
        "**/package-lock.json",
        "**/npm-shrinkwrap.json",
        "**/pnpm-lock.yaml",
      ],
      changed: changesCommands,
    },
    dependencies: {
      declared: declaredDependencies,
      lookup: createNpmLookup(registry),
    },
  };
}

export const typescript = createTypescript();
