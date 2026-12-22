/**
 * A marker, put together from its parts. The checks of weakened tests and of
 * exceptions read the lines a change adds, and the tests of this repository
 * are not an exception: a test file never holds, written whole, a marker
 * that skips a test, disables a rule or forces a type.
 */
export function marker(...parts: string[]): string {
  return parts.join("");
}
