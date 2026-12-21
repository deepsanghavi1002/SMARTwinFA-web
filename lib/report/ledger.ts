import type { Loader } from "../master-program/load";
import { SETUP_SCHEMA } from "../master-program/session";
import { DAYBOOK_REPORT_KEY } from "./dayBook";
import type { ReportOutput } from "./types";

/**
 * Ledger (report key 4) run for the Accountwise Multi Reports (selection.multi): the ordinary Ledger, with one more column
 * at the end, BOOKS, naming the main book of each entry (book_properties.book_desc, so "BANK BOOK" and not the single bank's name).
 * Its width is the Day Book's Book column (setup field MULTI_BOOK).
 */
export const LEDGER_REPORT_KEY = 4;

export async function addLedgerBookColumn(loader: Loader, output: ReportOutput): Promise<ReportOutput> {
  const keys = [...new Set(output.rows.filter((row) => row.rowType === "LED" && row.ledKey > 0).map((row) => row.ledKey))];
  const books = new Map<number, string>();
  if (keys.length > 0) {
    const found = await loader.readTable(`SELECT l.led_key, BTRIM(bp.book_desc) AS book FROM |sys.db|ledger l JOIN |sys.db|book_properties bp ON bp.book_key = l.book WHERE l.led_key = ANY($1::int[])`, [keys]);
    for (const row of found ?? []) books.set(Number((row as Record<string, unknown>).led_key), String((row as Record<string, unknown>).book ?? ""));
  }
  const width = Number((await loader.readTable(`SELECT outputcol_width FROM ${SETUP_SCHEMA}.report_outputcol WHERE rep_properties_id = $1 AND outputcol_fieldname = 'MULTI_BOOK'`, [DAYBOOK_REPORT_KEY]))?.[0]?.outputcol_width) || 200;
  return {
    ...output,
    columns: [...output.columns, { key: "MULTI_BOOK", caption: "BOOKS", width, align: "L", kind: "text", decimals: 0, visible: true }],
    rows: output.rows.map((row) => (row.rowType === "LED" ? { ...row, values: { ...row.values, MULTI_BOOK: books.get(row.ledKey) ?? "" } } : row)),
  };
}

/**
 * Outstanding Ageing (5) and Outstanding Clearance (21) run for the Accountwise Multi Reports: one more column at the end, BOOKS,
 * naming the book of the entry the row shows (book_properties.book_desc of the entry's ledger book, as the Ledger's BOOKS): found from the
 * row's document number, or, on a clearance line with no document of its own, from its receipt number. Same width as the Ledger's.
 */
export async function addEntryBookColumn(loader: Loader, output: ReportOutput): Promise<ReportOutput> {
  const numberOf = (row: ReportOutput["rows"][number]) => (row.values.full_docno ?? row.values.FULL_DOCNO ?? "").trim() || (row.values.receipt_docno ?? "").trim();
  const numbers = [...new Set(output.rows.filter((row) => row.kind === "data" && row.rowType === "LED").map(numberOf).filter((number) => number !== ""))];
  const books = new Map<string, string>();
  if (numbers.length > 0) {
    const found = await loader.readTable(`SELECT DISTINCT ON (l.full_docno) BTRIM(l.full_docno) AS docno, BTRIM(bp.book_desc) AS book FROM |sys.db|ledger l JOIN |sys.db|book_properties bp ON bp.book_key = l.book WHERE BTRIM(l.full_docno) = ANY($1::text[]) AND l.doc_pos <> 'D' ORDER BY l.full_docno, l.led_key`, [numbers]);
    for (const row of found ?? []) books.set(String((row as Record<string, unknown>).docno), String((row as Record<string, unknown>).book ?? ""));
  }
  const width = Number((await loader.readTable(`SELECT outputcol_width FROM ${SETUP_SCHEMA}.report_outputcol WHERE rep_properties_id = $1 AND outputcol_fieldname = 'MULTI_BOOK'`, [DAYBOOK_REPORT_KEY]))?.[0]?.outputcol_width) || 200;
  return {
    ...output,
    columns: [...output.columns, { key: "MULTI_BOOK", caption: "BOOKS", width, align: "L", kind: "text", decimals: 0, visible: true }],
    rows: output.rows.map((row) => (row.kind === "data" && row.rowType === "LED" ? { ...row, values: { ...row.values, MULTI_BOOK: books.get(numberOf(row)) ?? "" } } : row)),
  };
}

/**
 * Outstanding Clearance (21) run for the Accountwise Multi Reports: two columns at the end, INVOICE BOOK and CLEARANCE BOOK, naming
 * the book account of the invoice (its document number) and of the receipt / credit note that clears it (its receipt number): the
 * name of the account the entry was posted to (ledger.book_code, so the bank account itself), not the book's description.
 */
export async function addClearanceBookColumns(loader: Loader, output: ReportOutput): Promise<ReportOutput> {
  const isEntry = (row: ReportOutput["rows"][number]) => row.kind === "data" && row.rowType === "LED";
  const invoiceOf = (row: ReportOutput["rows"][number]) => (row.values.full_docno ?? row.values.FULL_DOCNO ?? "").trim();
  const clearOf = (row: ReportOutput["rows"][number]) => (row.values.receipt_docno ?? "").trim();
  const numbers = [...new Set(output.rows.filter(isEntry).flatMap((row) => [invoiceOf(row), clearOf(row)]).filter((number) => number !== ""))];
  const books = new Map<string, string>();
  if (numbers.length > 0) {
    const found = await loader.readTable(`SELECT DISTINCT ON (l.full_docno) BTRIM(l.full_docno) AS docno, BTRIM(a.name) AS book FROM |sys.db|ledger l JOIN |sys.db|account a ON a.code = l.book_code WHERE BTRIM(l.full_docno) = ANY($1::text[]) AND l.doc_pos <> 'D' ORDER BY l.full_docno, l.led_key`, [numbers]);
    for (const row of found ?? []) books.set(String((row as Record<string, unknown>).docno), String((row as Record<string, unknown>).book ?? ""));
  }
  return {
    ...output,
    columns: [...output.columns,
      { key: "MULTI_INVOICE_BOOK", caption: "INVOICE BOOK", width: 200, align: "L", kind: "text", decimals: 0, visible: true },
      { key: "MULTI_CLEAR_BOOK", caption: "CLEARANCE BOOK", width: 260, align: "L", kind: "text", decimals: 0, visible: true }],
    rows: output.rows.map((row) => (isEntry(row) ? { ...row, values: { ...row.values, MULTI_INVOICE_BOOK: books.get(invoiceOf(row)) ?? "", MULTI_CLEAR_BOOK: books.get(clearOf(row)) ?? "" } } : row)),
  };
}
