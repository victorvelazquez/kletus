# The risk level

Every change gets a risk level, from 0 to 3. The level decides which checks
run: each check declares, for each level, whether it blocks, warns or does
not run. `kletus check` computes the level on its own; `kletus risk` shows
it and says why.

The level comes from the files of the change. Whoever writes the change
does not declare it and cannot lower it.

## Usage

    kletus risk [--json] [--base <ref>]

| Option         | Effect                                                        |
| -------------- | ------------------------------------------------------------- |
| `--json`       | Prints the result as JSON instead of text                     |
| `--base <ref>` | Compares against this branch or commit, not the declared base |

The base branch, the change and the configuration are the ones
[`check`](check.md) uses. `risk` runs no checks. It ends with code 0 when
it computed the level, with 2 when it could not start and with 3 when an
option or a command is misspelled.

## Signals

The level of a change is the highest level among the signals it raises.

| Signal                  | Level | Raised when                                                                                           |
| ----------------------- | ----- | ----------------------------------------------------------------------------------------------------- |
| `empty-change`          | 0     | The change has no files                                                                               |
| `docs-only`             | 0     | Every file is documentation                                                                           |
| `code`                  | 1     | A file is not documentation                                                                           |
| `change-too-large`      | 2     | A file is not documentation, and the change has more counted lines than `limits.changedLines`         |
| `declared-level-2`      | 2     | A file matches `risk.level2`                                                                          |
| `dependency-change`     | 2     | A file matches `paths.manifests` or `paths.lockfiles`                                                 |
| `existing-test-changed` | 2     | A file that matches `paths.tests` was modified, renamed or deleted                                    |
| `unknown-file-type`     | 2     | A file is not documentation and matches no list of `paths`                                            |
| `agent-instructions`    | 3     | A file tells an agent what to do: see the list below                                                  |
| `check-config`          | 3     | A file matches `paths.toolConfig`                                                                     |
| `ci-workflow`           | 3     | A file is under `.github/workflows/` or `.github/actions/`                                            |
| `code-owners`           | 3     | A file is `CODEOWNERS`, `.github/CODEOWNERS` or `docs/CODEOWNERS`                                     |
| `command-changed`       | 3     | A file changes what a declared command does, as the adapter reads it                                  |
| `declared-level-3`      | 3     | A file matches `risk.level3`                                                                          |
| `gate-config`           | 3     | A file is `kletus.json` or `.gitleaks.toml`, at the root, or is named `.gitattributes`, in any folder |
| `migration`             | 3     | A file matches `paths.migrations`                                                                     |

The files that tell an agent what to do are, in any folder, `AGENTS.md`,
`AGENTS.override.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.mcp.json`
and everything under `.agents/`, `.claude/` or `.cursor/`; and, at the root,
`.github/copilot-instructions.md` and everything under `.github/agents/`,
`.github/instructions/` or `.github/prompts/`. A repository adds others to
`risk.level3`.

The commands a check runs come from the base branch, but a command such as
`npm run lint` does what the files of the change say. With the
`typescript` adapter, these changes raise `command-changed`:

- in a `package.json`: any field but the lists of dependencies and the ones
  that only describe the package, such as `version` or `license`. A new
  `package.json` counts only when it has a `bin` or `directories`;
- in a `pnpm-workspace.yaml`: anything but the catalogs;
- in the dependencies or the catalogs: a package that now comes from a
  folder, a file or an address and not from the registry. A new package with
  `workspace:` does not count;
- in a lockfile: a direct dependency that now comes from a folder of the
  repository. A new lockfile counts against the one its folder had, if any;
- a `package.json` that goes away, and any of those files that becomes a
  symbolic link, that Git treats as binary or that cannot be read.

The gate does not follow what a script runs. If yours runs a file, such as
`node scripts/lint.js`, name it in `risk.level3`. Tools also read files such
as `.gitignore`, which is not level 3 on its own. With the `generic`
adapter, name there every file that defines a command.

A file is documentation when its name ends in `.md` or it matches
`paths.docs`. Documentation can still raise a signal: a change to
`AGENTS.md` is level 3.

A renamed file counts under both of its names, the old one and the new
one: moving a file out of a risk path does not lower the level of that
change.

The counted lines are the ones C09 counts. A change that only touches
documentation stays at level 0 whatever its size, unless one of its files
raises a signal.

The lists of `paths` and of `risk` come from the `kletus.json` of the base
branch, completed by its [adapter and profiles](adapters.md).

## The result

With `--json`, the result goes to standard output in this form:

```json
{
  "schema": 1,
  "command": "risk",
  "error": null,
  "base": {
    "ref": "upstream/main",
    "commit": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1",
    "mergeBase": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1"
  },
  "config": "base",
  "risk": {
    "level": 2,
    "signals": [
      {
        "name": "dependency-change",
        "level": 2,
        "files": [
          "package-lock.json",
          "package.json"
        ]
      }
    ]
  }
}
```

`signals` lists the signals that decided the level, sorted by name, each
with the files that raised it. `empty-change`, `docs-only`, `code` and
`change-too-large` are about the whole change and list no files. When
`risk` could not start, `error` says why and `risk` is `null`.
