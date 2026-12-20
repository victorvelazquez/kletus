# Enforce mode and safeguard mode

Kletus works in one of two modes, depending on whether GitHub can protect
the base branch of the repository.

> Safeguard mode is not built yet. Tasks T2.11 and T2.12 build it. Until
> then, this file describes the design and records one test.

## The two modes

|                           | Enforce mode                                                                   | Safeguard mode                                                |
| ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| When it applies           | Public repositories, or private ones on a paid plan that can protect branches  | Private repositories on the free plan                         |
| Who enforces the verdict  | GitHub: a pull request cannot be merged until the check is green               | The tool, with the four safeguards                            |
| What can be bypassed      | Nothing, not even by the owner                                                 | A person with write access can merge by hand; it is recorded  |
| Autonomy ceiling          | Trust step E3                                                                  | Trust step E1                                                 |

## The four safeguards

1. The agent has no write access to the repository: it works from its own
   copy and proposes changes through pull requests.
2. Only the tool merges: the CI job that publishes the verdict is the only
   one that merges, once the gate has passed.
3. Base branch audit: every commit on the base branch must have an entry in
   the gate log. A commit without one raises an alert and lowers the trust
   step of the repository.
4. Visible notice: `doctor` and the comment on every pull request say which
   mode the repository is in and what is missing to move to the other one.

## Test of safeguard 1

Tested on 19 December 2026. Result: **it works, with conditions.**

The test used an empty private repository, created only for this, in an
organization on the free plan. The agent account was invited to it with
read access only. It was run in one organization; a second one was not
tried.

Pushing a branch to the repository (step 2). GitHub rejected every attempt
with a 403: "Write access to repository not granted".

Forking the repository and opening a pull request from the fork (step 3).
GitHub rejected the fork three times before it worked:

- While the repository had no commits: "Empty repositories cannot be
  forked".
- With the default settings: a 403, "The repository exists, but forking is
  disabled".
- With the organization setting alone, described below: still rejected,
  because the repository already existed when the setting was turned on.

The fork worked once an administrator had turned on both settings. The
agent account then created a private fork, pushed a branch to it and opened
a pull request against the repository. The pull request was closed without
merging. The account kept read access only on the repository, and it is the
administrator of its own private fork.

### What safeguard 1 needs

- The repository has at least one commit.
- An organization administrator allows forks of private repositories:
  Settings, Member privileges, "Allow forking of private repositories".
  This is done once per organization.
- A repository administrator allows forks of that repository: Settings,
  General, Features, "Allow forking". The organization setting does not
  turn this on in a repository that already exists.
- The agent account is invited to the repository with the read role.

If safeguard 1 is not available in a repository, safeguard mode relies on
the other three safeguards.
