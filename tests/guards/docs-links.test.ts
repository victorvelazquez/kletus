import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ROOT_FILES = ["README.md", "CONTRIBUTING.md", "AGENTS.md"];
const PRIVATE_HOST = /claude\.ai/i;
const LINK = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const NOT_CHECKED = /^(?:https?:\/\/|mailto:|#)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The text without fenced blocks, indented blocks and inline code. */
function withoutCode(text: string): string {
  const kept: string[] = [];
  let fence: string | undefined;
  let indented = false;
  let previousBlank = true;
  for (const line of text.split("\n")) {
    const blank = line.trim() === "";
    const marker = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (marker?.startsWith(fence) === true) fence = undefined;
    } else if (marker !== undefined) {
      fence = marker;
    } else {
      const deep = /^(?: {4}|\t)/.test(line);
      indented = !blank && deep && (indented || previousBlank);
      if (!indented) kept.push(line.replace(/(`+)[^`]*?\1/g, ""));
    }
    previousBlank = blank;
  }
  return kept.join("\n");
}

function problems(text: string, exists: (target: string) => boolean): string[] {
  const found: string[] = [];
  if (PRIVATE_HOST.test(text)) found.push("names the private document host");
  for (const match of withoutCode(text).matchAll(LINK)) {
    const target = match[1] ?? "";
    if (NOT_CHECKED.test(target)) continue;
    const file = target.split("#")[0] ?? "";
    if (!exists(file)) found.push(`links to ${file}, which does not exist`);
  }
  return found;
}

/** Whether a link target written in `file` is a file inside `root`. */
function targetExists(root: string, file: string, target: string): boolean {
  const path = resolve(root, dirname(file), decodeURIComponent(target));
  const fromRoot = relative(root, path);
  if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) return false;
  return existsSync(path);
}

function markdownFiles(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return markdownFiles(path);
      return entry.name.endsWith(".md") ? [path] : [];
    },
  );
}

const files = [...markdownFiles("docs"), ...ROOT_FILES];
const known = (target: string): boolean => target === "known.md";

test("the documents were found", () => {
  expect(files).toContain(join("docs", "roadmap.md"));
});

test.each(files)("%s has no private or broken link", (file) => {
  const text = readFileSync(join(ROOT, file), "utf8");
  expect(problems(text, (target) => targetExists(ROOT, file, target))).toEqual(
    [],
  );
});

test("links that exist, external links and anchors have no problems", () => {
  const text = [
    "[a](known.md), [b](known.md#part) and ![c](known.md 'x').",
    "[d](https://example.com/x.md), [e](http://example.com),",
    "[f](mailto:someone@example.com) and [g](#section).",
  ].join("\n");
  expect(problems(text, known)).toEqual([]);
});

test.each(["[a](./does-not-exist.md)", "![a](img/none.svg)", "[a](no.md#x)"])(
  "the broken link %j is reported",
  (link) => {
    const [reported] = problems(`See ${link}.`, known);
    expect(reported).toMatch(/^links to \S+, which does not exist$/);
  },
);

test.each(["https://claude.ai/x", "Claude.AI", "[a](http://CLAUDE.ai)"])(
  "the private document host written as %j is reported",
  (mention) => {
    expect(problems(`See ${mention}.`, known)).toEqual([
      "names the private document host",
    ]);
  },
);

test("links inside code are not checked", () => {
  const text = [
    "Inline `[a](gone.md)` and ``[b](gone.md)``.",
    "",
    "```md",
    "[c](gone.md)",
    "```",
    "",
    "~~~",
    "[d](gone.md)",
    "~~~",
    "",
    "    [e](gone.md)",
    "    [f](gone.md)",
    "",
    "Text.",
  ].join("\n");
  expect(problems(text, known)).toEqual([]);
});

test("an indented line inside a paragraph is checked", () => {
  expect(problems("- An item\n    [a](gone.md)", known)).toEqual([
    "links to gone.md, which does not exist",
  ]);
});

test("a target outside the repository does not exist", () => {
  expect(existsSync(resolve(ROOT, ".."))).toBe(true);
  expect(targetExists(ROOT, "README.md", "..")).toBe(false);
  expect(targetExists(ROOT, "docs/roadmap.md", "../../x.md")).toBe(false);
  expect(targetExists(ROOT, "docs/roadmap.md", "../README.md")).toBe(true);
});
