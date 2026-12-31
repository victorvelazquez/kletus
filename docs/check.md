# The check command

`kletus check` judges the change you are working on before you push it. It
compares what is on disk with the base branch, runs the fast checks and
prints what it found. It does not change your files, your commits or what
you have staged. Only C10 uses the network, and only when the change adds
or changes a dependency.

It runs the fast checks of milestone 1 of the [roadmap](roadmap.md): C01
to C10, C26 and C27. Each one has a section below.

## Usage

    kletus check [--json] [--base <ref>]

| Option         | Effect                                                        |
| -------------- | ------------------------------------------------------------- |
| `--json`       | Prints the report as JSON instead of text                     |
| `--base <ref>` | Compares against this branch or commit, not the declared base |

How the tool is installed on a machine is not decided yet. Until then, run
`npm ci` and `npm run build` in a clone of this repository, and call
`node <clone>/dist/cli.js check` from the repository you want to judge. It
needs Node 26 or later, Git and, for C01, gitleaks.

## The configuration file

A repository declares how it is judged in `kletus.json`, at its root. The
file is JSON and it is strict: a key that is not in this table is an error
that names the key.

| Key                      | Value                                   | Default      | Meaning                                                                                                                                       |
| ------------------------ | --------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `branches.production`    | Branch name                             | Required     | The branch that goes to production                                                                                                            |
| `branches.staging`       | Branch name                             | None         | The branch where tasks are merged first, in a repository with two branches                                                                    |
| `branches.exempt`        | List of patterns                        | Empty        | The branches whose name C27 does not look at, such as `dependabot/**`                                                                         |
| `commands.format`        | List of strings, at least one           | Not declared | The program that checks the formatting, and its arguments                                                                                     |
| `commands.lint`          | List of strings, at least one           | Not declared | The program that runs the lint, and its arguments                                                                                             |
| `commands.typecheck`     | List of strings, at least one           | Not declared | The program that checks the types, and its arguments                                                                                          |
| `commands.test`          | List of strings, at least one           | Not declared | The program that runs the tests, and its arguments                                                                                            |
| `commands.build`         | List of strings, at least one           | Not declared | The program that builds the project, and its arguments                                                                                        |
| `commands.testRelated`   | List of strings, at least one           | Not declared | The program that runs the tests related to the changed files, and its arguments. An item that is exactly `{files}` is replaced by those files |
| `commands.integration`   | List of strings, at least one           | Not declared | The program that runs the integration tests, and its arguments. Only the gate runs it                                                         |
| `commands.databaseReady` | List of strings, at least one           | Not declared | The program that ends with 0 when the database of the integration tests answers, and its arguments. Only the gate runs it                     |
| `paths.tests`            | List of patterns                        | Empty        | The test files                                                                                                                                |
| `paths.manifests`        | List of patterns                        | Empty        | The files that declare dependencies                                                                                                           |
| `paths.lockfiles`        | List of patterns                        | Empty        | The lockfiles                                                                                                                                 |
| `paths.generated`        | List of patterns                        | Empty        | The files a program generates                                                                                                                 |
| `paths.tasks`            | List of patterns                        | Empty        | The task descriptions                                                                                                                         |
| `paths.docs`             | List of patterns                        | Empty        | Documentation files, besides the ones whose name ends in `.md`                                                                                |
| `paths.source`           | List of patterns                        | Empty        | The source files                                                                                                                              |
| `paths.migrations`       | List of patterns                        | Empty        | The database migrations and schemas                                                                                                           |
| `paths.toolConfig`       | List of patterns                        | Empty        | The files that configure the lint, the types and the tests                                                                                    |
| `paths.snapshots`        | List of patterns                        | Empty        | The snapshot files the tests compare against                                                                                                  |
| `limits.changedLines`    | Whole number, greater than zero         | 600          | The most lines a change may add and remove                                                                                                    |
| `limits.dependencyAge`   | Whole number, greater than zero         | 7            | The fewest days a version has to be published before a change may add it                                                                      |
| `risk.level2`            | List of patterns                        | Empty        | The paths where a change is risk level 2                                                                                                      |
| `risk.level3`            | List of patterns                        | Empty        | The paths where a change is risk level 3                                                                                                      |
| `checks.notApplicable`   | List of check identifiers               | Empty        | The checks that do not apply to this repository; they do not run                                                                              |
| `markers.testCase`       | List of markers                         | Empty        | The text that starts a test, such as `it(`                                                                                                    |
| `markers.testSkip`       | List of markers                         | Empty        | The text that skips a test, such as `.skip(`                                                                                                  |
| `markers.assertion`      | List of markers                         | Empty        | The text that starts an assertion, such as `expect(`                                                                                          |
| `markers.suppression`    | List of markers                         | Empty        | The text that disables a rule in a comment, such as `eslint-disable`                                                                          |
| `markers.typeCast`       | List of markers                         | Empty        | The text that forces a type, such as `as any`                                                                                                 |
| `adapter`                | Name of an adapter                      | `generic`    | The adapter of the language of the repository                                                                                                 |
| `profiles`               | Object: folder to list of profile names | Empty        | The profiles of the frameworks each folder uses                                                                                               |

`branches.staging` cannot name the same branch as `branches.production`. A
command is a list, such as `["npm", "run", "lint"]`, and runs without a
shell. It runs in the root of the repository. A check whose command is not
declared cannot look, and ends as `not-covered`.

`adapter` and `profiles` are explained in
[Adapters and profiles](adapters.md). They add to the lists of `paths` and
of `risk`, and an adapter gives default commands.

A marker is a piece of text a check looks for in a line. It is one line,
not empty, and does not start or end with white space.

The smallest valid file:

```json
{ "branches": { "production": "main" } }
```

### Patterns

A pattern is compared with the path of a file, relative to the root of the
repository and written with `/`, and has to match all of it. To take in
everything under a folder, write `docs/tasks/**`. Any character that is not
in this table matches itself.

| Symbol | Matches                                                          |
| ------ | ---------------------------------------------------------------- |
| `*`    | Any text inside one part of the path, also none. It stops at `/` |
| `?`    | One character that is not a `/`                                  |
| `**`   | As a whole part of the path: any number of parts, also none      |

A dot at the start of a name is not special: `**` matches
`.github/workflows/ci.yml`. Upper and lower case are different.

These patterns are errors: an empty one; one that starts or ends with `/`;
one with an empty part, a `.` part or a `..` part; one where `**` shares a
part with other text, such as `**.ts`; and one that uses `[`, `]`, `{`, `}`,
`!` or `\`, which are not supported. To name a file that has one of those
characters, put `?` in its place.

## What is compared

The base branch is `branches.staging` when the repository declares it, and
`branches.production` otherwise. `check` looks for that branch in
`upstream`, then in `origin`, then among the local branches, and uses the
first it finds. `--base` replaces all of that, and Git reads its value as
it is: `--base main` is the local branch.

The change is everything that differs between the point where your branch
left the base and what is on disk now: commits, staged and unstaged edits,
and new files that Git does not ignore. A repository nested inside yours
that Git does not ignore is an error: ignore it or remove it.

C07, C08 and C09 read the lines Git gives, and Git does not always give
them. They are not covered, so the change does not pass, when it adds or
changes a file that Git:

- treats as binary: a null byte in it, or a line in `.gitattributes`, is
  enough;
- writes on disk in another form, with the attributes `filter` (Git LFS uses
  it) or `working-tree-encoding`;
- has as a submodule on one side of the change and as a file on the other.

C07 is not covered either when a test is a symbolic link. These files do not
count: documentation; images, fonts, sound, video, PDF, office documents and
archives, by their ending; submodules; and what `paths.generated`,
`paths.lockfiles` or `paths.snapshots` has and `paths.source` does not. For
any other binary file, add its path to `paths.generated`.

Two renames count the whole file as new, because nobody read its lines as
what they are now: a document that gets the name of something else, such as
`notes.md` to `notes.ts`, and a file that becomes a test. All its lines are
lines the change adds. So C01 reads them again, and a false positive that
was accepted before blocks again. A long document that becomes a kind of
file that is not documentation, such as `README.mdx`, can go over the limit
of C09: name the new path in `paths.docs` first, in another change.

A symbolic link to a document is a limit. The change that adds the link
shows it, but a later change to the document is documentation alone, also
when the link has a name of code, such as `code.ts`.

The change is judged with the `kletus.json` of the base branch, not with
its own: editing the limit in a change does not raise the limit for that
change. When the base branch has no `kletus.json`, the one on disk is used
and the report says so.

`check` helps whoever writes a change; it is not a guard. The name of the
base branch comes from the `kletus.json` on disk, or from `--base`, so
whoever runs it chooses what the change is compared with. In CI,
[`gate`](gate.md) judges.

## The risk level

`check` gives the change a risk level, from 0 to 3, and runs the checks of
that level. The level comes from the files of the change. Documentation
alone is level 0 and code is level 1. The paths the repository declares in
`risk.level2` and `risk.level3` raise it, and so do a changed dependency,
a changed test, a migration, the files that configure the checks, a file
that no list of `paths` names and a change over the size limit. The report
shows the level and the signals that decided it. [The risk level](risk.md)
lists every signal.

## Checks that do not apply

A repository names in `checks.notApplicable` the checks that make no sense
for it, such as C05 where nothing checks types. Those checks do not run,
and the report lists them in `notApplicable`. The list is read from the
base branch, like the rest of the configuration: a change cannot switch
off a check for itself.

An identifier that names no check is accepted and changes nothing.

## C01, secrets

C01 looks for secrets in the lines the change adds, with
[gitleaks](https://github.com/gitleaks/gitleaks), which has to be
installed: without it the check ends as `not-covered`. A secret that is in
a line the change does not add is not reported.

The rules are the ones of the `.gitleaks.toml` of the base branch, or the
default rules of gitleaks when the base branch has none. A
`gitleaks:allow` comment and a `.gitleaksignore` file are ignored: to
accept a false positive, change `.gitleaks.toml` in a pull request of its
own. The lines reach gitleaks without the name of their file, so a rule
that looks at the path does not apply. The report names the rule and the
line, never the secret. A relative `path` under `[extend]` is not found,
because gitleaks runs outside the repository: the check ends in error.

A file Git treats as binary is read when it is text, such as a file in
UTF-16. Any other binary file is not scanned: a secret inside it is not
seen. A file that cannot be read
leaves the check as `not-covered`. C01 runs at every level.

## C02, the formatting

C02 runs `commands.format` and blocks when the command ends with a code
other than 0. It runs at every level, also on a change that only touches
documentation.

The command has to check what is on disk without rewriting it. With the
`typescript` adapter it is the `format:check` script of `package.json`.

## C03, the linked task

C03 blocks a change that does not come from a task. A task is a Markdown
file in a folder of `paths.tasks`, and its identifier is the name of the
file without `.md`. A change names its task in the name of its branch: the
identifier has to be a whole part of that name. Letter case does not
count, and anything that is not a letter from `a` to `z` or a digit counts
as a hyphen, so the branch `t1-12-linked-task` names the task
`docs/tasks/T1.12.md`.

| Rule             | What it found                       |
| ---------------- | ----------------------------------- |
| `no-linked-task` | The branch names no task            |
| `ambiguous-task` | The branch names more than one task |

The tasks are read from the base branch: a task the change itself adds
does not count. C03 says it is not covered when `paths.tasks` is empty or
`HEAD` is not on a branch. It does not read what the task says. C03 runs
at levels 1 to 3.

## C04, the lint, and C05, the types

C04 runs `commands.lint` and C05 runs `commands.typecheck`, the way C02
runs the formatting: each blocks when its command ends with a code other
than 0. Both run at levels 1 to 3, with a time limit of two minutes.

Kletus keeps no list of banned patterns. A pattern a repository wants to
ban is a rule of its own lint. The lint reads the whole file, so it also
catches what a change leaves behind by deleting lines, such as an empty
block.

## C06, the affected tests

C06 runs the tests the change can break. When every file of the change is
documentation, or is source or a test and in no other list of `paths`, and
none of the source or test files was deleted or renamed, it runs
`commands.testRelated` with the source and test files of the change in place
of `{files}`. A path that starts with `-` is passed with `./` in front, so
that the test runner does not read it as an option. With no file to pass
there is nothing to run, and the check passes.

In any other case it runs `commands.test`, the whole suite: a manifest, a
lockfile, the configuration of a tool or a deleted file can break a test
that no changed file points to. The same happens when `testRelated` is not
declared, and when the files do not fit in one command line.

C06 blocks when the command ends with a code other than 0. It runs at
levels 1 to 3, with a time limit of five minutes.

## C07, weakened tests

C07 blocks a change that makes the tests prove less. It reads the files of
`paths.tests` with the markers the adapter gives or the repository
declares in `markers`.

| Rule                        | What the change does                                                 |
| --------------------------- | -------------------------------------------------------------------- |
| `test-file-deleted`         | Deletes a test file, or renames it to a path that is not a test      |
| `test-skipped`              | Adds a line with a marker of `markers.testSkip` and no justification |
| `test-removed`              | Leaves a file with fewer markers of `markers.testCase` than it had   |
| `fewer-assertions`          | Leaves a file with fewer markers of `markers.assertion` than it had  |
| `snapshots-updated-in-bulk` | Changes or deletes more than five files of `paths.snapshots`         |

C07 compares text, not syntax. A marker that starts with a letter does not
count inside a longer word: `it(` does not count in `submit(`. A line that
only holds a comment is not read. C07 runs at levels 1 to 3. Moving a test
to another file counts as removing it from the first one.

## C08, exceptions without a justification

C08 reads the files the change touches, outside documentation.

| Rule                              | What it found                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `exception-without-justification` | A marker of `markers.suppression` or of `markers.typeCast` with no justification |
| `exception-expired`               | A justification whose date has passed, on any line of a file the change touches  |

The first rule looks only at the lines the change adds. A marker of
`markers.suppression` counts when it follows the start of a comment, such
as `// eslint-disable-next-line`, or when it starts a line, as on the
second line of a block comment. One of `markers.typeCast` counts after a
space, such as `value as any`, also inside a comment or a string. C08
runs at levels 1 to 3.

## Justifying an exception

A skipped test, a disabled rule and a forced type are exceptions. Each one
needs a justification in a comment, on the same line or on the line above:

    // kletus-exception(<author>, <YYYY-MM-DD>): <reason>

The date is the last day the exception holds. Until then the checks let
the line pass, and the report says how many justified exceptions the
change adds. After that day the line blocks again.

## C09, the size of the change

C09 blocks a change that adds and removes more lines than
`limits.changedLines`. These files do not count: the ones in `paths.tests`,
`paths.lockfiles` and `paths.generated`, and the ones in `paths.tasks`
whose name ends in `.md`. Any other file matched by `paths.tasks` does
count.

C09 runs at levels 1 to 3. A change that only touches documentation is
level 0, unless one of its files raises a signal, and C09 does not run on a
level 0 change.

## C10, new dependencies

C10 looks at the dependencies a change adds to a file of
`paths.manifests` or of `paths.lockfiles`: a package, a range or a version
that the file did not have, or something else that a lockfile fixes, such
as a commit. It asks the registry about each one.

| Rule                    | What it found                                                       |
| ----------------------- | ------------------------------------------------------------------- |
| `dependency-not-found`  | The registry has no such package, or no such version of it          |
| `dependency-too-new`    | The version was published less than `limits.dependencyAge` days ago |
| `dependency-vulnerable` | The version has a known vulnerability                               |

C10 is the only check that uses the network. With the `typescript` adapter
it reads `package.json`, `package-lock.json`, `npm-shrinkwrap.json` and
`pnpm-lock.yaml`, and it sends the name and the version of each new
dependency to `registry.npmjs.org`, and nothing else. It looks only at the
dependencies a package of the repository asks for itself, not at the ones
those bring with them, and `peerDependencies` are not checked. A
dependency that points to a folder or a file of the disk is not checked
either, nor is what a `package.json` asks for with a name that a lockfile
of the change takes from the disk, such as another package of the
repository.

In a repository with pnpm, C10 also looks at pnpm itself and at the
packages of `configDependencies`, when `pnpm-lock.yaml` has them. It does
not read them from `package.json` or from `pnpm-workspace.yaml`, so what
the lockfile does not have is not checked: pnpm 10 writes neither of them
there, and pnpm 11 may leave itself out.

C10 does not pass when it cannot look. When the registry does not answer,
the check ends in an error. When no file of the change tells which version
would be installed, as with a range and no lockfile, it is not covered,
or it is reported as not found if the registry does not have its name.
The same happens with a dependency that comes from a URL or a Git address,
under another name, or from a server that is not `registry.npmjs.org`, such
as a mirror, both when a change adds it and when only the lockfile changes
what it installs. With pnpm, it also happens when
`overrides` changes what `package.json` asks for: the lockfile then has
what the override asks for, and C10 does not match the two. A range, or a
catalog, takes the version that any lockfile of the change gives to it,
even one of another folder.

With an adapter that does not read dependencies, C10 is not covered as
soon as a change adds or modifies a file of `paths.manifests` or of
`paths.lockfiles`. A package that lives in a private registry is reported
as not found.

C10 does not see everything. It does not compare the hash of a package in
a lockfile with the one in the registry: npm installs another package when
it has one with that hash in its cache. It does not read `.npmrc`, which
can send every download to another server. On a disk that ignores the case
of a name, as in macOS, npm 10 and 11 also obey a file such as
`NPM-Shrinkwrap.json`, and C10 does not read it. There, with npm 10, two
folders of a lockfile that differ only in case are one, and C10 reads them
as two. A catalog that changes in `pnpm-workspace.yaml` is seen only when
`pnpm-lock.yaml` changes too. It does not compare the patches that pnpm
applies to a package.

A lockfile where one package could take the place of another ends in an
error: one with two keys for the same folder, with a link to a package
inside `node_modules`, or with a part that npm or pnpm would have written
in another way. In a healthy repository this happens only when
`package.json` asks for a folder that is inside `node_modules`, or, with
pnpm, when the name of a package of the disk differs only in case from one
that it asks for. For each folder of an npm lockfile, C10 also reads its
`package.json`, so it notices a dependency that the lockfile leaves out of
its own list.

C10 also reads each file as it was before the change. When that version is
broken, or in a format C10 does not read, such as a `package-lock.json` of
version 1, the check ends in an error, even when the change is the one
that repairs it. C10 runs at levels 1 to 3.

## C26, the commit message

C26 reads the commits the change adds to the base branch and blocks the
change when the subject of one of them is not `type(scope): result`.
The type is one of `feat`, `fix`, `docs`, `test`, `build`, `ci`, `chore`
and `refactor`; the scope has no spaces and no parentheses; and one space
follows the colon. The rule is `commit-message-format`, with one finding
for each commit. A merge commit is not read, and what is not committed
yet has no message to judge. In the [gate](gate.md), C26 also looks at the
title of the pull request. C26 runs at every level.

## C27, the branch name

C27 blocks a change whose branch is not named
`t<milestone>-<number>-<short-name>`, for a task of a plan, or
`<type>-<short-name>`, with one of the types of C26. The short name is
made of lower-case letters, digits and single hyphens: `t1-16-branch-name`
and `fix-typo` pass, and `main`, `fix/typo` and `t1-16` do not. The rule
is `branch-name-format`. C27 says it is not covered when `HEAD` is not on
a branch. It runs at every level.

A program that opens pull requests names its own branches. A branch that
matches a [pattern](#patterns) of `branches.exempt` passes with any name.
Every other check still looks at the change.

## The report

With `--json`, the report goes to standard output in this form:

```json
{
  "schema": 1,
  "command": "check",
  "only": null,
  "result": "blocked",
  "error": null,
  "base": {
    "ref": "upstream/main",
    "commit": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1",
    "mergeBase": "3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1"
  },
  "head": null,
  "config": "base",
  "risk": {
    "level": 2,
    "signals": [
      {
        "name": "change-too-large",
        "level": 2,
        "files": []
      }
    ]
  },
  "notApplicable": [],
  "checks": [
    {
      "id": "C09",
      "name": "change-size",
      "effect": "block",
      "status": "fail",
      "message": null,
      "output": null
    }
  ],
  "findings": [
    {
      "check": "C09",
      "effect": "block",
      "file": null,
      "line": null,
      "rule": "change-too-large",
      "message": "The change has 742 counted lines; the limit is 600.",
      "fix": "Split the change into smaller pull requests.",
      "patch": null
    }
  ]
}
```

Each check ends in one of four states: `pass`, `fail`, `error` or
`not-covered`, which means the check applied and could not look. A finding
always has the same eight fields; the ones that do not apply are `null`.

`head` is `null`: `check` judges what is on disk, and not a commit. `only`
is `null` too: `check` runs all its checks.

A check that runs a command and fails carries in `output` the last 100
lines the command wrote. In any other case `output` is `null`.

| Result       | Meaning                                                                      | Exit code |
| ------------ | ---------------------------------------------------------------------------- | --------- |
| `pass`       | No blocking check failed                                                     | 0         |
| `blocked`    | A blocking check found something                                             | 1         |
| `incomplete` | A check could not finish or could not look, or `check` could not start       | 2         |
| None         | An option or a command is misspelled. A usage message goes to standard error | 3         |

`incomplete` wins over `blocked`: what could not be checked does not pass.
