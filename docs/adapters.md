# Adapters and profiles

The core of Kletus knows no language and no framework. What is specific to
one comes in through an adapter or a profile. Both do one thing: they fill
in the configuration of a repository with what is usual for that language
or framework. Neither of them judges a change.

## What a repository declares

| Key        | Value                                   | Default   | Meaning                                         |
| ---------- | --------------------------------------- | --------- | ----------------------------------------------- |
| `adapter`  | Name of an adapter                      | `generic` | The adapter of the language of the repository   |
| `profiles` | Object: folder to list of profile names | Empty     | The profiles of the frameworks each folder uses |

A folder is written relative to the root of the repository, with `/` and
without symbols; the root itself is `.`:

```json
{
  "branches": { "production": "main" },
  "adapter": "typescript",
  "profiles": {
    "apps/api": ["nestjs", "prisma"],
    "apps/admin": ["react"]
  }
}
```

A name that is not an adapter or a profile of the installed version is an
error.

## The generic adapter

`generic` adds nothing: the repository declares its own commands and its
own lists of paths in `kletus.json`. It is what a repository in any
language uses, and it is enough for the risk level and for every check
that reads the change or runs a declared command.

## The TypeScript adapter

`typescript` is for a repository written in TypeScript or JavaScript that
uses npm or pnpm.

| List               | Default                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `paths.source`     | Files that end in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` or `.cjs`                                                                                                                                                                                                                                                                                                             |
| `paths.tests`      | Files named `*.test.*` or `*.spec.*` with one of those endings, files that end in `.snap`, and everything under a `__tests__` or a `__snapshots__` folder                                                                                                                                                                                                                                    |
| `paths.manifests`  | `package.json` and `pnpm-workspace.yaml`, in any folder                                                                                                                                                                                                                                                                                                                                      |
| `paths.lockfiles`  | `package-lock.json`, `npm-shrinkwrap.json` and `pnpm-lock.yaml`, in any folder                                                                                                                                                                                                                                                                                                               |
| `paths.toolConfig` | `tsconfig*.json`, `eslint.config.*`, `.eslintrc*`, `.prettierrc*`, `prettier.config.*`, `vitest.config.*`, `vitest.workspace.*`, `vite.config.*`, `jest.config.*`, `turbo.json`, `biome.json`, `biome.jsonc`, `.oxlintrc.json`, `.eslintignore`, `.prettierignore`, `.npmrc`, `.editorconfig`, `.pnpmfile.cjs`, `.pnpmfile.mjs`, `.pnp.*` and everything under `node_modules`, in any folder |
| `paths.snapshots`  | Everything under a `__snapshots__` folder, and files that end in `.snap`                                                                                                                                                                                                                                                                                                                     |

The commands come from the `package.json` at the root. The package manager
is pnpm when the root has a `pnpm-lock.yaml`, and npm when it has a
`package-lock.json`. With neither, the adapter gives no commands.

| Command                                                                  | Default                                                                                                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `commands.lint`, `commands.typecheck`, `commands.test`, `commands.build` | `npm run <name>` or `pnpm run <name>`, when `package.json` has a script with that name                                                                       |
| `commands.format`                                                        | `npm run format:check` or `pnpm run format:check`, when that script exists                                                                                   |
| `commands.testRelated`                                                   | `npx --no-install vitest related --run --passWithNoTests {files}`, or the same with `pnpm exec`, when the root `package.json` lists `vitest` as a dependency |

The adapter reads only the `package.json` at the root. In a repository
with several packages where the root does not list `vitest`, declare
`commands.testRelated` by hand.

The adapter also gives the markers that the checks C07 and C08 look for:

| Markers               | Default                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `markers.testCase`    | `it(`, `it.`, `test(`, `test.`, `xit(`, `xtest(`                                                                       |
| `markers.testSkip`    | `.skip(`, `.skip.`, `.skipIf(`, `.todo(`, `.only(`, `xit(`, `xtest(`, `xdescribe(`                                     |
| `markers.assertion`   | `expect(`, `expect.`, `assert(`, `assert.`, `expectTypeOf(`, `assertType(`                                             |
| `markers.suppression` | `eslint-disable`, `oxlint-disable`, `biome-ignore`, `prettier-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` |
| `markers.typeCast`    | `as any`, `as unknown as`                                                                                              |

## What an adapter and a profile give

An adapter gives default commands, default lists of `paths` and default
lists of `markers`. It may read files of the repository to decide them,
such as a manifest. It reads them from where the configuration comes from:
the base commit, or the working tree when the base branch has no
`kletus.json`.

A profile gives lists of `paths` and of `risk`, written relative to the
folder the repository assigns it to.

They are combined with what the repository declares like this:

- A command the repository declares wins over the default of the adapter.
- A list is the default of the adapter, then what the profiles give, then
  what the repository declares, without repeats. A repository adds to a
  list; it cannot take a default out of it.

## The contract

An adapter and a profile are objects with this shape, from
`src/core/extensions/contract.ts`:

```ts
export interface Adapter {
  name: string;
  defaults(read: ReadFile): AdapterDefaults;
  /** How to read the dependencies of a file and ask a registry about them. */
  dependencies?: DependencySource;
  /** What tells that a change alters what the declared commands do. */
  commands?: CommandSource;
}

export interface AdapterDefaults {
  commands: Partial<Record<CommandName, string[]>>;
  paths: Partial<Record<PathGroup, string[]>>;
  markers?: Partial<Record<MarkerKind, string[]>>;
}

export interface Profile {
  name: string;
  paths: Partial<Record<PathGroup, string[]>>;
  risk: { level2: string[]; level3: string[] };
}

/** The text of a file of the repository, or null when it does not exist. */
export type ReadFile = (path: string) => string | null;
```

An adapter may also bring `dependencies`: how to read the dependencies a
manifest or a lockfile declares, and how to ask the registry of its
language about each one. Check C10 uses it, and its types are in the same
file. The `typescript` adapter brings one, for npm and pnpm.

It may also bring `commands`: which files say what a command does, and
whether a change to one alters it. The signal `command-changed` of the
[risk level](risk.md) uses it.

An adapter lives in `src/adapters/` and a profile in `src/profiles/`. They
may import from the core; the core never imports from them. A new language
or framework is a new file there and a new entry in the list of its
folder. If it needs a change in the core, the contract is incomplete and
is fixed there first.

A profile is data. One that needs code is in the wrong place.

## The profiles

Each pattern is relative to the folder the repository assigns the profile
to.

| Profile  | List               | Patterns                                                                                         |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------ |
| `nestjs` | `risk.level3`      | `**/*.guard.ts`, `**/*.strategy.ts`, `**/auth/**`, `src/main.ts`                                 |
| `nestjs` | `risk.level2`      | `**/*.controller.ts`, `**/*.service.ts`, `**/*.resolver.ts`, `**/*.gateway.ts`, `**/*.module.ts` |
| `nestjs` | `paths.tests`      | `**/*.e2e-spec.ts`                                                                               |
| `nestjs` | `paths.toolConfig` | `nest-cli.json`                                                                                  |
| `prisma` | `paths.migrations` | `prisma/schema.prisma`, `prisma/schema/**`, `prisma/migrations/**`                               |
| `react`  | `paths.source`     | `**/*.css`, `**/*.scss`, `**/*.svg`, `**/*.html`                                                 |
| `react`  | `paths.toolConfig` | `vite.config.*`                                                                                  |

With the `prisma` profile, a change to a migration is risk level 3 without
the repository naming that path.
