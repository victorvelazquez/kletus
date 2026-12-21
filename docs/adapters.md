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

This version has no adapter besides `generic` and no profile yet: the names
in the example arrive with the next changes.

## The generic adapter

`generic` adds nothing: the repository declares its own commands and its
own lists of paths in `kletus.json`. It is what a repository in any
language uses, and it is enough for the risk level and for every check
that reads the change or runs a declared command.

## What an adapter and a profile give

An adapter gives default commands and default lists of `paths`. It may
read files of the repository to decide them, such as a manifest. It reads
them from where the configuration comes from: the base commit, or the
working tree when the base branch has no `kletus.json`.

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
}

export interface AdapterDefaults {
  commands: Partial<Record<CommandName, string[]>>;
  paths: Partial<Record<PathGroup, string[]>>;
}

export interface Profile {
  name: string;
  paths: Partial<Record<PathGroup, string[]>>;
  risk: { level2: string[]; level3: string[] };
}

/** The text of a file of the repository, or null when it does not exist. */
export type ReadFile = (path: string) => string | null;
```

An adapter lives in `src/adapters/` and a profile in `src/profiles/`. They
may import from the core; the core never imports from them. A new language
or framework is a new file there and a new entry in the list of its
folder. If it needs a change in the core, the contract is incomplete and
is fixed there first.

A profile is data. One that needs code is in the wrong place.
