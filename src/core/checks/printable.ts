/**
 * The text with a question mark in place of each character that is not
 * visible ASCII or a space. For a text that the author of the change picks,
 * such as the name of a branch: Git lets it carry control characters.
 */
export function printable(text: string): string {
  return text.replace(/[^\x20-\x7e]/gu, "?");
}
