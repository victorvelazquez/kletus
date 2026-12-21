const JSON_BLOCK = /^```json\n([\s\S]*?)\n```$/gm;

export interface Table {
  header: string[];
  rows: string[][];
}

function cells(line: string): string[] | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return undefined;
  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparator(row: string[]): boolean {
  return row.every((cell) => /^:?-+:?$/.test(cell));
}

/** Every table of a Markdown text, in order of appearance. */
export function tables(text: string): Table[] {
  const found: Table[] = [];
  let current: Table | undefined;
  for (const line of text.split("\n")) {
    const row = cells(line);
    if (row === undefined) {
      current = undefined;
    } else if (current === undefined) {
      current = { header: row, rows: [] };
      found.push(current);
    } else if (!isSeparator(row)) {
      current.rows.push(row);
    }
  }
  return found;
}

export function hasHeader(table: Table, header: string[]): boolean {
  return (
    table.header.length === header.length &&
    table.header.every((cell, index) => cell === header[index])
  );
}

/** The rows of the only table of a text that has this header. */
export function rowsOf(text: string, header: string[]): string[][] {
  const [found, ...others] = tables(text).filter((table) =>
    hasHeader(table, header),
  );
  if (found === undefined || others.length > 0) {
    throw new Error(`expected one table with ${header.join(", ")}`);
  }
  return found.rows;
}

/** The first cell of each row, without its backticks. */
export function firstColumn(rows: string[][]): string[] {
  return rows.map((row) => unquoted(row[0] ?? ""));
}

export function unquoted(cell: string): string {
  return cell.replace(/^`(.*)`$/, "$1");
}

/** The longest `json` block of a text, without its fences. */
export function longestJsonBlock(text: string): string {
  const blocks = [...text.matchAll(JSON_BLOCK)].map((match) => match[1] ?? "");
  return blocks.reduce(
    (longest, block) => (block.length > longest.length ? block : longest),
    "",
  );
}
