// Path patterns. A pattern is compared with a path relative to the root of
// the repository, written with "/", and has to match all of it:
//
//   *   any text inside one part of the path, also none; it stops at "/"
//   ?   one character (a code point) that is not "/"
//   **  as a whole part: any number of parts, also none
//
// Any other character matches itself. A leading dot is not special, and upper
// and lower case are different.

const UNSUPPORTED = /[[\]{}!\\]/;
const SYNTAX = /[\^$.+()|]/g;

const compiled = new Map<string, RegExp>();

export function isValidPattern(pattern: string): boolean {
  if (pattern === "" || UNSUPPORTED.test(pattern)) {
    return false;
  }
  return pattern
    .split("/")
    .every(
      (part) =>
        part !== "" &&
        part !== "." &&
        part !== ".." &&
        (part === "**" || !part.includes("**")),
    );
}

function compile(pattern: string): RegExp {
  const parts = pattern.split("/");
  let source = "";
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part !== "**") {
      const text = part
        .replace(SYNTAX, "\\$&")
        .replaceAll("*", "[^/]*")
        .replaceAll("?", "[^/]");
      source += last ? text : `${text}/`;
    } else if (parts[index + 1] !== "**") {
      // A run of "**" parts means the same as one.
      source += last ? "(?:[^/]+/)*[^/]+" : "(?:[^/]+/)*";
    }
  });
  return new RegExp(`^${source}$`, "u");
}

/** Throws on an invalid pattern: the configuration rejects those earlier. */
export function matches(path: string, pattern: string): boolean {
  let expression = compiled.get(pattern);
  if (expression === undefined) {
    if (!isValidPattern(pattern)) {
      throw new Error(`invalid pattern: ${pattern}`);
    }
    expression = compile(pattern);
    compiled.set(pattern, expression);
  }
  return expression.test(path);
}
