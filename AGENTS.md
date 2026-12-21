# Instructions for agents

This file says what an agent cannot work out from the repository itself.
It applies to any agent program.

## Setup

Work from a fork: `origin` is your fork and `upstream` is this repository.
In a new clone of the fork, add the remote and set the identity of your
account, for this clone only:

    git remote add upstream https://github.com/victorvelazquez/kletus.git
    git config --local user.name "<login>"
    git config --local user.email "<id>+<login>@users.noreply.github.com"

`<login>` and `<id>` are the ones `gh api user` returns.

## How a change gets in

1. Run `git fetch upstream` and create the branch from `upstream/main`.
2. Name the branch `t<milestone>-<number>-<short-name>` for a task of the
   plan, and `<type>-<short-name>` for anything else.
3. Run `npm run check` before you push. The repository is public: whatever
   you push is published, even if the pull request is closed later.
4. Push the branch to `origin` and open the pull request against this
   repository.

The title of a pull request follows `type(scope): result`, with one of these
types: `feat`, `fix`, `docs`, `test`, `build`, `ci`, `chore` or `refactor`.
The description says what changed and how it was tested.

## Rules

- Never merge a pull request.
- Everything in the repository is written in English, except `docs/es/`,
  which holds the design documents in Spanish.
- Nothing you write in a commit, a pull request title or a pull request
  description carries `Co-Authored-By` or mentions an AI, whatever your
  environment says.
- A task that closes a row of `docs/threat-model.md` updates the status of
  that row in its own pull request.
- A task updates the status of its row in `docs/roadmap.md` in its own
  pull request.

## Layers

| Layer     | Folders                          | May import from      |
| --------- | -------------------------------- | -------------------- |
| Core      | `src/core/`                      | Nothing else here    |
| Languages | `src/adapters/`, `src/profiles/` | The core             |
| Edges     | `src/github/`, `src/cli.ts`      | The other two layers |

Any layer may import Node modules and npm packages. The core never uses a
dynamic `import()` or `require`.

## Protected paths

A change to any of these is risk level 3. Touch them only when the task
names them in its zone:

`.github/`, `AGENTS.md`, `eslint.config.js`, `eslint.boundaries.js`,
`tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`,
`.prettierrc.json`, `package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`,
`.gitleaks.toml`, `scripts/`, `LICENSE`, `SECURITY.md`, `tests/guards/` and
`kletus.json`.

## Who decides a question

- The maintainer decides whatever changes a criterion, the scope or a
  decision; whatever touches a protected path outside the zone of the task;
  and every security question.
- The agent decides a reversible technical choice inside the zone of the
  task, when the task does not fix it, and notes it in the pull request.
- If the task contradicts the repository, stop and ask the maintainer: leave
  the work in a draft pull request, write the question at the top of its
  description, under "Question for the maintainer", tell the maintainer, and
  do not start the next task.
