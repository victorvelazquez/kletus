/**
 * A marker, put together from its parts. The checks of weakened tests and of
 * exceptions read the lines a change adds, and the tests of this repository
 * are not an exception: a test file never holds, written whole, a marker
 * that skips a test, disables a rule or forces a type.
 */
export function marker(...parts: string[]): string {
  return parts.join("");
}

/** The tag that starts the justification of an exception. */
export const EXCEPTION_TAG = marker("kletus", "-exception");

/** The marker that skips a test, as the TypeScript adapter gives it. */
export function skipMarker(): string {
  return marker(".sk", "ip(");
}

/** A marker that disables a rule of the lint in a comment. */
export function suppressionMarker(): string {
  return marker("eslint", "-disable");
}

/** A marker that forces a type in the code. */
export function typeCastMarker(): string {
  return marker("as", " any");
}

/** The justification of an exception, as it goes in a comment. */
export function justification(
  author: string,
  expires: string,
  reason: string,
): string {
  return marker(EXCEPTION_TAG, "(", author, ", ", expires, "): ", reason);
}
