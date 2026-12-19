// Layer boundaries. Each layer may import only from the layers listed for it:
//
//   core                -> nothing else in the project
//   adapters, profiles  -> core
//   github, cli.ts      -> core, adapters, profiles
//
// The rules look only at relative import paths that climb out of the current
// folder, so Node modules and npm packages are never restricted. They compare
// the text of the path; they do not resolve it.

const RELATIVE_AND_CLIMBING = "^(?=\\.{1,2}/)(?:.*/)?\\.\\./(?:.*/)?";

/** @param {string[]} folders */
function folderPattern(folders) {
  return `${RELATIVE_AND_CLIMBING}(?:${folders.join("|")})(?:/|$)`;
}

const CLI_PATTERN = `${RELATIVE_AND_CLIMBING}cli(?:\\.[cm]?[jt]s)?$`;

/**
 * @param {string} layer
 * @param {string[]} forbiddenFolders
 * @returns {import("eslint").Linter.RuleEntry}
 */
function restrictedImports(layer, forbiddenFolders) {
  return [
    "error",
    {
      patterns: [
        {
          regex: folderPattern(forbiddenFolders),
          message: `${layer} must not import from ${forbiddenFolders.join(", ")}.`,
        },
        {
          regex: CLI_PATTERN,
          message: `${layer} must not import from cli.ts.`,
        },
      ],
    },
  ];
}

/** @type {import("eslint").Linter.Config[]} */
export default [
  {
    name: "kletus/boundaries/core",
    files: ["src/core/**"],
    rules: {
      "no-restricted-imports": restrictedImports("The core layer", [
        "adapters",
        "profiles",
        "github",
      ]),
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "The core layer must not load code with a dynamic import().",
        },
        {
          selector: "CallExpression[callee.name='require']",
          message: "The core layer must not load code with require().",
        },
        {
          selector: "TSExternalModuleReference",
          message: "The core layer must not load code with require().",
        },
      ],
    },
  },
  {
    name: "kletus/boundaries/languages",
    files: ["src/adapters/**", "src/profiles/**"],
    rules: {
      "no-restricted-imports": restrictedImports("The language layer", [
        "github",
      ]),
    },
  },
];
