// A stand-in for gitleaks in the tests of C01. It reads standard input and
// reports each row that contains LEAK, in the shape of a gitleaks report. A
// row with LEAK2 is reported by a second rule as well, and one with TWICE,
// twice by the first rule. The entries come out last row first, so that the
// order of a result is the work of whoever reads the report.
//
// A row "EXIT <code> <reason>" ends the scanner with that code, after writing
// the reason as the last line of standard error, with blanks around it, and a
// report of one entry: only the code says that it is not one. A row that
// starts with "REPORT " makes the rest of the row the whole report. Each
// output carries something the other does not, so that reading the wrong one
// shows.
//
// It saves what it received in the file FAKE_SCANNER_LOG names. Of the
// environment it saves only the names: a value can be a credential.

import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const input = readFileSync(0, "utf8");
const configAt = args.indexOf("--config");
const config =
  configAt === -1 ? null : readFileSync(args[configAt + 1] ?? "", "utf8");

const logPath = process.env["FAKE_SCANNER_LOG"];
if (logPath !== undefined) {
  writeFileSync(
    logPath,
    JSON.stringify({
      args,
      cwd: process.cwd(),
      env: Object.keys(process.env),
      input,
      config,
    }),
  );
}

function entry(rule: string, row: string, line: number): unknown {
  return {
    RuleID: rule,
    StartLine: line,
    EndLine: line,
    Match: row,
    Secret: row,
    File: "",
    Fingerprint: `:${rule}:${String(line)}`,
  };
}

const rows = input.split("\n");
const exit = rows
  .map((row) => /^EXIT (\d+)(.*)$/u.exec(row))
  .find((match) => match !== null);
const special = rows.find((row) => row.startsWith("REPORT "));
if (exit !== undefined) {
  const reason = (exit[2] ?? "").trim();
  if (reason !== "") process.stderr.write(`a warning\n  ${reason} \n \n`);
  process.stdout.write(JSON.stringify([entry("fake-rule", exit[0], 1)]));
  process.exitCode = Number(exit[1]);
} else if (special !== undefined) {
  process.stderr.write("a warning\n");
  process.stdout.write(special.slice("REPORT ".length));
  process.exitCode = 9;
} else {
  const found: unknown[] = [];
  for (const [index, row] of rows.entries()) {
    if (row.includes("TWICE")) found.push(entry("fake-rule", row, index + 1));
    if (row.includes("TWICE") || row.includes("LEAK")) {
      found.push(entry("fake-rule", row, index + 1));
    }
    if (row.includes("LEAK2")) found.push(entry("other-rule", row, index + 1));
  }
  if (found.length > 0) process.stderr.write("a warning\n");
  process.stdout.write(JSON.stringify(found.reverse()));
  if (found.length > 0) process.exitCode = 9;
}
