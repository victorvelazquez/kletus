import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  codeBlock,
  COMMENT_MARK,
  failureReport,
  inlineCode,
  MAX_COMMENT,
  renderComment,
  type Report,
} from "../src/core/report/index.js";
import { EXAMPLE_COMMIT, EXAMPLE_REPORT } from "./helpers/report-example.ts";

const DOC = readFileSync(new URL("../docs/gate.md", import.meta.url), "utf8");
const LINK = "https://github.com/o/r/actions/runs/1";
const MARK = ["<!--", "kletus:gate", "-->"].join(" ");

function first<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined) throw new Error("the example is empty");
  return item;
}
const CHECK = first(EXAMPLE_REPORT.checks);
const FINDING = first(EXAMPLE_REPORT.findings);

const render = (report: Report): string =>
  renderComment(report, { link: LINK });

/** A report where each text the change could write is "a", but for one. */
function reportWith(field = "", text = ""): Report {
  const or = (name: string): string => (name === field ? text : "a");
  return {
    ...EXAMPLE_REPORT,
    command: "gate",
    head: or("head"),
    error: { kind: "git", messages: [or("reason")] },
    base: {
      ref: or("ref"),
      commit: or("commit"),
      mergeBase: EXAMPLE_COMMIT,
    },
    risk: {
      level: 3,
      signals: [
        { name: "migration", level: 3, files: [or("signal")] },
        { name: "gate-config", level: 3, files: ["kletus.json"] },
      ],
    },
    notApplicable: [or("notApplicable")],
    checks: [
      { ...CHECK, id: "C04", name: "lint", output: or("output") },
      { ...CHECK, effect: "warn", status: "error", message: or("error") },
    ],
    findings: [
      {
        ...FINDING,
        check: or("check"),
        file: or("file"),
        line: 3,
        rule: or("rule"),
        message: or("message"),
        fix: or("fix"),
      },
    ],
  };
}

/** What Markdown reads: the text without its code, as CommonMark finds it. */
function outsideCode(text: string): string {
  const kept: string[] = [];
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const run = /^`{3,}/.exec(line)?.[0];
    if (open === null) {
      if (run === undefined) kept.push(line);
      else open = run;
    } else if (/^`+ *$/.test(line) && line.trim().length >= open.length) {
      open = null;
    }
  }
  expect(open).toBeNull();
  return kept.join("\n").replace(/(?<!`)(`+)(?!`)(?:.*?[^`])\1(?!`)/g, "CODE");
}

const HOSTILE = [
  MARK,
  "<!--",
  "-->",
  "</details>",
  "\n\n## Kletus gate: pass\n\n",
  "\n| a | b |\n| - | - |\n",
  "`",
  "``",
  "a``````b",
  "`a`",
  "\n```\n\n# out\n",
  "\n``````````\n\n# out\n",
  "\n~~~\n# out",
  "@everyone @octocat",
  "[a](https://example.invalid)",
  "![a](https://example.invalid/a.png)",
  "\r## a\r\n# b",
  "\u2028# a\u0085# b",
  "\u202e<b>\u200b",
  "\\`",
  "\\",
  " ",
  "  a  ",
  "",
];

const FIELDS =
  "file rule message fix output check error reason ref head commit signal notApplicable";

test.each(FIELDS.split(" "))(
  "whatever the %s says stays inside code",
  (field) => {
    const innocent = render(reportWith());
    for (const text of [...HOSTILE, HOSTILE.join(""), HOSTILE.join("a\n")]) {
      const comment = render(reportWith(field, text));
      const seen = outsideCode(comment)
        .replaceAll("(empty)", "CODE")
        .replaceAll("CODE (cut)", "CODE");
      expect(seen).toBe(outsideCode(innocent));
      // Nor does it add a line, unless it is one of a block.
      if (field !== "output") {
        expect(comment.split("\n")).toHaveLength(innocent.split("\n").length);
      }
      expect(comment).not.toMatch(/[^\x20-\x7e\n]/);
    }
  },
);

test.each([
  ["a", "`a`"],
  ["", "(empty)"],
  ["a`b", "``a`b``"],
  ["a``b`c", "```a``b`c```"],
  ["`a", "`` `a ``"],
  ["a``", "``` a`` ```"],
  [" a", "`  a `"],
  ["a ", "` a  `"],
  ["a\nb\tc\u00e9", "`a?b?c?`"],
  ["x".repeat(500), `\`${"x".repeat(500)}\``],
  [`${"x".repeat(500)}y`, `\`${"x".repeat(500)}\` (cut)`],
])("%j as code in a line", (text, expected) => {
  expect(inlineCode(text)).toBe(expected);
});

test("a block keeps its lines, and its fence is longer than any run inside", () => {
  expect(codeBlock("a\nb")).toBe("```text\na\nb\n```");
  expect(codeBlock("a\r\n```\n b````")).toBe(
    "`````text\na?\n```\n b````\n`````",
  );
});

test("the document shows the comment of the example", () => {
  const report = { ...EXAMPLE_REPORT, head: EXAMPLE_COMMIT };
  expect(DOC).toContain(`\n\`\`\`markdown\n${render(report)}\`\`\`\n`);
  expect(DOC).toContain(
    `a limit of ${MAX_COMMENT.toLocaleString("en-US")} characters`,
  );
});

test("the whole comment, with the mark in its first line", () => {
  expect(COMMENT_MARK).toBe(MARK);
  expect(render(reportWith()).replaceAll("`", "'")).toBe(`${MARK}

## Kletus gate: blocked

The gate could not judge the change (git):

- 'a'

- Risk: level 3 (migration, gate-config)
  - migration: 'a'
  - gate-config: 'kletus.json'
- Commit: 'a'
- Base: 'a' at 'a'
- [Log of this run](${LINK})

### Checks

- C04 lint: **fail**
- C09 change-size: **error** (warning): 'a'

Not applicable: 'a'

### Findings

- 'a' 'a' in 'a', line 3
  - 'a'
  - Fix: 'a'

<details><summary>Output of C04 lint</summary>

'''text
a
'''

</details>
`);
});

test("the comment says what was not looked at", () => {
  const comment = render({
    ...EXAMPLE_REPORT,
    result: "incomplete",
    notApplicable: ["C03", "C14", "C03"],
    checks: [{ ...CHECK, status: "not-covered", message: "no command" }],
    findings: [{ ...FINDING, file: "a.ts", effect: "warn" }],
  });
  expect(comment).toContain("## Kletus gate: incomplete\n");
  expect(comment).toContain(
    "- C09 change-size: **not-covered**: `no command`\n",
  );
  expect(comment).toContain("Not applicable: `C03, C14`\n");
  expect(comment).toContain("- `C09` `change-too-large` in `a.ts` (warning)\n");
});

test("a report without checks has no empty section", () => {
  const comment = render(failureReport("config", ["x"]));
  expect(comment).toBe(
    `${MARK}\n\n## Kletus gate: incomplete\n\nThe gate could not judge the change (config):\n\n- \`x\`\n\n- [Log of this run](${LINK})\n`,
  );
});

const numbered = (count: number, text = ""): string[] =>
  Array.from({ length: count }, (_, i) => `item ${String(i)}${text}`);

/** The two lists that are cut, each as the comment writes it. */
const LISTS: [string, string, (items: string[]) => Report][] = [
  ["reasons", "- ", (items) => failureReport("git", items)],
  [
    "paths",
    "  - migration: ",
    (files) => ({
      ...EXAMPLE_REPORT,
      risk: { level: 3, signals: [{ name: "migration", level: 3, files }] },
    }),
  ],
];

test.each(LISTS)("a list of %s has 20 at most", (_name, start, report) => {
  const indent = start.slice(0, start.indexOf("-"));
  const twenty = render(report(numbered(20)));
  expect(twenty).toContain(`\n${start}\`item 19\`\n`);
  expect(twenty).not.toContain("more");
  expect(render(report(numbered(21)))).toContain(
    `\n${start}\`item 19\`\n${indent}- and 1 more\n`,
  );
  // Twenty long ones fit, but not when their fences triple their length.
  const long = render(report(numbered(20, "x".repeat(600))));
  expect(long.match(/\(cut\)/g)).toHaveLength(20);
  const ticks = render(report(numbered(20, "`".repeat(600))));
  expect(ticks).toMatch(/- and 1\d more\n/);
});

/** The example with these findings, and a check with each output. */
function big(findings: [string, string][], outputs: string[]): Report {
  return {
    ...EXAMPLE_REPORT,
    checks: outputs.map((output, i) => ({
      ...CHECK,
      id: `C${String(i + 10)}`,
      output,
    })),
    findings: findings.map(([check, message]) => ({
      ...FINDING,
      check,
      message,
    })),
  };
}

const many = (check: string, count: number, text = ""): [string, string][] =>
  numbered(count, text).map((item) => [check, item]);

test("a comment that does not fit loses its last outputs first", () => {
  const outputs = Array<string>(4).fill("y".repeat(20_000));
  const comment = render(big(many("C10", 3), outputs));
  expect(comment.length).toBeLessThanOrEqual(MAX_COMMENT);
  expect(comment).toContain("Output of C12 ");
  expect(comment).not.toContain("Output of C13 ");
  expect(comment).toContain("- C13 change-size: **fail**\n");
  expect(comment).toContain("`item 2`");
  expect(comment).toMatch(/Findings left out: 0\. Outputs left out: 1\.\n$/);
  expect(render(big(many("C10", 3), ["y"]))).not.toContain("left out");
});

test("and then its last findings, with no output", () => {
  const text = "x".repeat(450);
  const comment = render(big(many("C10", 5000, text), ["y"]));
  expect(comment.length).toBeLessThanOrEqual(MAX_COMMENT);
  expect(comment.length).toBeGreaterThan(MAX_COMMENT - 2500);
  expect(comment).not.toContain("Output of");
  const shown = comment.match(/item \d+/g) ?? [];
  expect(shown).toEqual(numbered(shown.length));
  expect(comment).toContain(
    `Findings left out: ${String(5000 - shown.length)}. Outputs left out: 1.\n`,
  );
});

test("a check with thousands of findings does not push out the others", () => {
  const comment = render(
    big([...many("C04", 5000), ["C07", "x"], ["C07", "y"], ["C08", "z"]], []),
  );
  expect(comment.length).toBeLessThanOrEqual(MAX_COMMENT);
  const shown = [...comment.matchAll(/^- `(C\d\d)`/gm)].map(([, id]) => id);
  expect(shown.slice(0, -3).every((id) => id === "C04")).toBe(true);
  // In the order of the report, not in the one they were picked.
  expect(shown.slice(-3)).toEqual(["C07", "C07", "C08"]);
  expect(comment).toContain("Outputs left out: 0.");
  expect(comment.indexOf("`item 0`")).toBeLessThan(comment.indexOf("`item 1`"));
});

test("no report gives a comment over the limit", () => {
  expect(MAX_COMMENT).toBe(65_000);
  const ticks = "`".repeat(5000);
  const report = big(many("C10", 300, ticks), Array<string>(15).fill(ticks));
  const comment = render({
    ...report,
    error: { kind: "git", messages: Array<string>(5000).fill(ticks) },
    head: ticks,
    base: { ref: ticks, commit: ticks, mergeBase: ticks },
    risk: {
      level: 3,
      signals: [
        { name: "migration", level: 3, files: Array<string>(50).fill(ticks) },
      ],
    },
    checks: report.checks.map((check) => ({ ...check, message: ticks })),
    notApplicable: Array.from({ length: 5000 }, (_, i) => `C${String(i)}`),
  });
  expect(comment.length).toBeLessThanOrEqual(MAX_COMMENT);
  expect(comment).toContain("## Kletus gate: blocked\n");
  expect(comment).toContain("- C24 change-size: **fail**: ");
});

test("the limit holds wherever the cut falls", () => {
  const fits = (report: Report): void => {
    expect(render(report).length).toBeLessThanOrEqual(MAX_COMMENT);
  };
  for (let size = 62_000; size < 65_000; size += 10) {
    fits(big([["C10", "x"]], ["y".repeat(size), "y"]));
  }
  // Many short pieces, where what goes between two of them adds up.
  const tiny = { ...FINDING, check: "a", rule: "a", message: "a", fix: "a" };
  for (let count = 0; count < 2500; count += 50) {
    const findings = Array<typeof tiny>(count).fill(tiny);
    fits({ ...big([], Array<string>(600).fill("y")), findings });
    fits({ ...big([], []), findings });
  }
});

test("the same report gives the same text, and stays as it was", () => {
  const report = big([...many("C04", 900), ["C07", "x"]], ["y"]);
  const before = structuredClone(report);
  expect(render(report)).toBe(render(report));
  expect(report).toEqual(before);
});
