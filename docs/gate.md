# The gate command

`kletus gate` judges a pull request in CI. It runs the checks of
[`check`](check.md), and three more, at the [risk level](risk.md) of the
change. It trusts less than `check` does: whoever wrote the change does not
choose the rules.

This repository calls [its workflow](#the-workflow) on each pull request, next
to the provisional CI. The gate is not required yet: the
[roadmap](roadmap.md) says what is left.

## Usage

    kletus gate [--json] --base <ref> --branch <name> [--only read|run]
                [--title <text>]

| Option            | Effect                                                                     |
| ----------------- | -------------------------------------------------------------------------- |
| `--json`          | Prints the report as JSON instead of text                                  |
| `--base <ref>`    | The commit or the branch the pull request goes into                        |
| `--branch <name>` | The name of the branch of the pull request, for C03, C27                   |
| `--only <half>`   | `read` or `run`: only the checks that read, or only the ones that run code |
| `--title <text>`  | The title of the pull request, for C26                                     |

`--base` and `--branch` are required: in CI, `HEAD` is not on a branch, and
the gate does not guess. Write `--branch=<name>`, with the equals sign: a
name that starts with a hyphen is a usage error without it. Write
`--title=<text>` in the same way. The name of a branch and the title are text
that whoever opens the pull request writes. In a workflow, pass them through
environment variables, never inside the script.

A squash merge makes the title the message that stays, so C26 blocks one that
is not `type(scope): result`, with the rule `title-format`. A title with a
line break, or with a control or format character, does not pass either, and
neither does an empty one. Some emoji carry a format character. GitHub names
the pull request of a revert `Revert "..."`: edit that title.

Without `--title`, nobody looks at the title. With `--only run` the option
does nothing, because C26 is one of the checks that read.

## What it judges

The gate judges the commit `HEAD` points to: the last commit of the branch,
or the merge commit GitHub makes for a pull request. The report names it in
`head`. The change is what that commit has since it left the base.

The configuration is the `kletus.json` of the base, and only that one. The
gate does not start, and ends as `incomplete`, when:

- the base has no `kletus.json`, even if the change brings one;
- something on disk is not in the commit: an edit, or a new file that Git
  does not ignore;
- the clone is shallow, because it can hide commits of the change. With
  `actions/checkout`, set `fetch-depth: 0`.

The checks that run a command of the repository, C02, C04, C05, C06 and
C13 to C15, run after the ones that only read. A command runs code of the
change, and that code could rewrite a file before another check reads it.

That is not enough on its own: the code of the change runs as the same user
as the gate. The workflow has to keep credentials away from that job. For
that, the gate can run in two halves, each in its own job: `--only read`
runs the checks that read, and no command of the repository, and
`--only run` runs the ones that run a command. The result and the exit code
of a half speak only for that half: a change passes when both do. The report
names the half in `only`, which is `null` for the whole gate.

## C13, the whole suite, and C15, the build

These two checks run only in the gate, at levels 2 and 3. Each one blocks when its
command ends with a code other than 0, and has a time limit of five
minutes.

| Check | Command          | Rule           |
| ----- | ---------------- | -------------- |
| C13   | `commands.test`  | `suite-failed` |
| C15   | `commands.build` | `build-failed` |

The suite runs once. When C06 needs the whole suite, C13 takes its result:
if the suite fails, both report it, and if it takes longer than the limit,
both end in an error. The limit cannot be changed: with a suite or a build
that always takes longer, the gate always ends as `incomplete`.

A repository where nothing is built has no `commands.build`, and the gate
ends as `incomplete` until its `kletus.json` names C15 in
`checks.notApplicable`. The same goes for C13 without `commands.test`.

## C14, the integration tests

C14 also runs only in the gate, at levels 2 and 3. It runs two commands, one
after the other, and both share a time limit of five minutes:

1. `commands.databaseReady` ends with 0 when the database answers. With any
   other code the check blocks and does not run the tests.
2. `commands.integration` runs the tests against that database, and blocks
   with a code other than 0.

| Rule                   | What it found                             |
| ---------------------- | ----------------------------------------- |
| `database-unavailable` | The database does not answer              |
| `integration-failed`   | The integration tests ended with an error |

Without a database the check fails; it is never skipped. It asks only once:
start the database, and wait for it, before the gate. A repository declares
both commands. With only one of them, or with none, C14 is not covered, and
the gate ends as `incomplete` unless the `kletus.json` of the base names C14
in `checks.notApplicable`. The gate does not see a test that skips itself
while the database is there.

## What cannot run does not pass

The gate fails closed. The result is `incomplete`, with exit code 2, when a
blocking check hangs, runs a command that does not exist, breaks or cannot
look, and when the gate itself breaks. A check that applies and is not
covered stops the change too, unless the `kletus.json` of the base names it
in `checks.notApplicable`: what the change declares there does not count.

Each check has a time limit, and the gate as a whole has none. The job that
runs it needs its own `timeout-minutes`.

## The report

The report and the exit codes are the ones of
[`check`](check.md#the-report), with `gate` in `command`. Any code other
than 0 means that the change does not pass.

## The workflow

`.github/workflows/kletus.yml` is for a repository to call, at a fixed
commit, from a workflow on `pull_request_target`. That event takes both files
from the default branch, so a pull request cannot edit them.

| Job       | What it does                                                   | Its token can            |
| --------- | -------------------------------------------------------------- | ------------------------ |
| `start`   | Sets the status `kletus/<base branch>` to pending              | Write statuses           |
| `read`    | Merges the change into its base and runs `gate --only read`    | Read the repository      |
| `run`     | Runs `setup`, and then `gate --only run`, on the merged change | Nothing                  |
| `verdict` | Runs [`kletus publish`](#kletus-publish) with the two reports  | Write statuses, comments |

Only `run` runs code of the change, and it gets no secret. `verdict` runs also
when another job fails: without a report the result is `incomplete`, and
without Kletus the status is an error. When the change has conflicts with its
base, `run` is skipped and the report says so.

In two cases there is no answer, and the status stays as it was, which is
pending once `start` has run: when the run is cancelled, and when GitHub does
not take the status.

The file describes its inputs. `setup` has the commands that prepare the
repository, such as `npm ci`. They can write only files that Git ignores: with
anything else on disk the result is `incomplete`, and it names the file.

What the workflow does not stop:

- The code of the change can forge the results of the checks that run it: C02,
  C04, C05, C06 and C13 to C15. It cannot forge the ones that read.
- Whoever can write to the repository can set the status by hand. They can
  also edit the workflow in the default branch, if it is not protected.
- An old success stays until `start` runs again, for example after somebody
  edits the title. Do not use the automatic merge of GitHub.
- A success does not expire when the base moves. After a conflict is solved
  in the base, run the gate again by hand.
- Another open pull request with the same commit and base keeps the first one
  without a success. Close it and run the gate again.

A repository that keeps files with CRLF and has `text` in `.gitattributes`
has changes on disk as soon as it is cloned, so its result is `incomplete`.
Run `git add --renormalize .` and commit.

### Calling it

`.github/workflows/gate.yml` is the call of this repository. The file has to
be in the default branch, so the pull request that adds it is not judged.

- Its event is `pull_request_target`, with the types `opened`, `synchronize`,
  `reopened` and `edited`. An edit can change the title or the base; the job
  skips one that changes neither.
- Its job gives the workflow `contents: read`, `pull-requests: write` and
  `statuses: write`, and no secret.
- GitHub blocks `pull_request_target` in public repositories unless a policy
  allows it, in Settings, Actions, Policies. Allow it only for this file.

## kletus publish

    kletus publish --read <file> --run <file>

This command ends the gate on GitHub. Its files are the JSON reports of
`gate --only read` and `gate --only run`. It joins them, sets the status
`kletus/<base branch>` on the last commit of the pull request, and leaves one
comment, which the next run writes over. The code of the change could have
written the report of `run`, so only the results of the checks of that half
are taken from it. A report that is missing or is not well formed ends as
`incomplete`.

A change passes only if its pull request is still the one that was judged,
with the same last commit, base, branch and title, and no other open pull
request has the same commit and base. With a newer commit, the comment is left
to the run of that commit.

| Variable              | What it has                                             |
| --------------------- | ------------------------------------------------------- |
| `GITHUB_TOKEN`        | A token that can write statuses and pull requests       |
| `GITHUB_API_URL`      | The address of the API, with no slash at the end        |
| `GITHUB_REPOSITORY`   | The repository, as `owner/name`                         |
| `GITHUB_RUN_ATTEMPT`  | The attempt of this run                                 |
| `KLETUS_PR`           | The number of the pull request                          |
| `KLETUS_HEAD`         | Its last commit, not the merge commit                   |
| `KLETUS_BASE_REF`     | The branch it goes into                                 |
| `KLETUS_BRANCH`       | Its own branch                                          |
| `KLETUS_TITLE`        | Its title                                               |
| `KLETUS_RUN_URL`      | The address of this run, for the link to the log        |
| `KLETUS_READ_ATTEMPT` | The attempt `read` ran in; empty when it did not finish |
| `KLETUS_RUN_ATTEMPT`  | The attempt `run` ran in; empty when it did not finish  |

The exit code is the one of the report it publishes. It is 2 when GitHub does
not answer or does not take the status or the comment, and 3, with nothing
sent, when a variable is missing or not valid. The two halves have to be of
this attempt: to run the gate again, use "Re-run all jobs".

It also prints the report for the log, between two lines that stop GitHub from
reading the text of the change as commands.

## The comment

This is the report as `kletus publish` leaves it on the pull request. The one of a change that is over the size limit:

```markdown
<!-- kletus:gate -->

## Kletus gate: blocked

- Risk: level 2 (change-too-large)
- Commit: `3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1`
- Base: `upstream/main` at `3f2a9c1d5b7e4a6088c1d2e3f4a5b6c7d8e9f0a1`
- [Log of this run](https://github.com/o/r/actions/runs/1)

### Checks

- C09 change-size: **fail**

### Findings

- `C09` `change-too-large`
  - `The change has 742 counted lines; the limit is 600.`
  - Fix: `Split the change into smaller pull requests.`
```

Whoever writes the change also writes part of the report: a path, the output
of a test. In the comment, all of that is inside code, so it cannot pass for
a part of the comment. A character that is not visible ASCII shows as `?`.

The comment has a limit of 65,000 characters. A text of more than 500 is cut,
and a list of reasons or of paths has 20 lines at most. When the comment still
does not fit, the last outputs go first, and then the last findings of each
check. The comment says how many it leaves out, and always has the result and
the list of checks.
