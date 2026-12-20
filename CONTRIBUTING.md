# Contributing to Kletus

Kletus is in early development. At this stage the project accepts bug
reports and small fixes. For anything larger, open an issue first.

## How a change gets in

1. Fork the repository.
2. Create a branch from an up-to-date `main`.
3. Run `npm ci` and make your change.
4. Run `npm run check` before you push. The repository is public: whatever
   you push is published, even if the pull request is closed later.
5. Open a pull request against `main`.

The title of a pull request follows `type(scope): result`, with one of these
types: `feat`, `fix`, `docs`, `test`, `build`, `ci`, `chore` or `refactor`.
The description says what changed and how it was tested. Everything in the
repository is written in English, except the design documents in `docs/es/`.

## Review

The maintainer reads every external pull request in full before merging it.
The CI of a pull request runs without secrets. Pull requests are merged by
squash, so the title and the description become the commit on `main`.

## The private names check

`npm run check` starts with a check that compares the text of the repository
with a list of fingerprints, `private-names.sha256`. The list holds names
that must not appear here, and it never shows them. If the check flags an
innocent word, use a different word.

## License

Contributions are accepted under the [MIT license](LICENSE) of the project.
There is no separate agreement to sign.

## Security

Do not report a security problem in a public issue. See
[SECURITY.md](SECURITY.md).
