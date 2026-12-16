/**
 * Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF/LF, BOM).
 * Also accepts semicolon- or tab-separated files (common from Excel in some
 * locales): the delimiter is detected from the header line.
 */
export interface ParsedCsv {
  headers: string[];
  /** Data rows, each with `line` = 1-based line number in the file (header is line 1). */
  rows: { line: number; values: string[] }[];
}

export class CsvSyntaxError extends Error {
  constructor(message: string, public line: number) {
    super(`Line ${line}: ${message}`);
  }
}

export function detectDelimiter(text: string): string {
  const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((d) => [d, countOutsideQuotes(firstLine, d)] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

function countOutsideQuotes(line: string, ch: string): number {
  let n = 0;
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (c === ch && !q) n++;
  }
  return n;
}

/** Splits text into records (arrays of fields). Returns the start line of each record. */
export function parseRecords(text: string, delimiter = detectDelimiter(text)): { line: number; fields: string[] }[] {
  const src = text.replace(/^\uFEFF/, "");
  const out: { line: number; fields: string[] }[] = [];
  let field = "";
  let fields: string[] = [];
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let fieldWasQuoted = false;

  const endField = () => {
    fields.push(fieldWasQuoted ? field : field.trim());
    field = "";
    fieldWasQuoted = false;
  };
  const endRecord = () => {
    endField();
    // Skip fully blank lines.
    if (!(fields.length === 1 && fields[0] === "")) out.push({ line: recordLine, fields });
    fields = [];
  };

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (c === "\n") line++;
        field += c;
      }
      continue;
    }
    if (c === '"') {
      if (field.trim() !== "") throw new CsvSyntaxError("quote in the middle of an unquoted field", line);
      field = "";
      inQuotes = true;
      fieldWasQuoted = true;
    } else if (c === delimiter) {
      endField();
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      if (fieldWasQuoted) {
        if (c.trim() === "") continue; // whitespace after closing quote
        throw new CsvSyntaxError("unexpected text after a closing quote", line);
      }
      field += c;
    }
  }
  if (inQuotes) throw new CsvSyntaxError("unterminated quoted field", recordLine);
  if (field !== "" || fieldWasQuoted || fields.length > 0) endRecord();
  return out;
}

export function parseCsv(text: string): ParsedCsv {
  const records = parseRecords(text);
  if (records.length === 0) return { headers: [], rows: [] };
  const [head, ...rest] = records;
  return {
    headers: head.fields,
    rows: rest.map((r) => ({ line: r.line, values: r.fields })),
  };
}

/** Normalises a header for matching: case/space/underscore/dash-insensitive. */
export function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[\s_\-.#]+/g, "");
}

/** Escapes one value for CSV output. */
export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Guard against spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvEscape).join(",")).join("\r\n") + "\r\n";
}
