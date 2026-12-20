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
