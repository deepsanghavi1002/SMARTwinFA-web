import type { Loader } from "../master-program/load";
import { SETUP_SCHEMA } from "../master-program/session";
import { ALL_BOOKS, amountOf, money, runEachBook } from "./allBooks";
import type { Run } from "./allBooks";
import type { ReportOutput, ReportSelection } from "./types";

/**
 * Day Book (report key 1) of every cash / bank book: the first combo's ALL BOOKS choice. The Day Book itself is of one book
 * (its condition is led.book_code = the first combo value), so each book is run by the ordinary Day Book and the results
 * follow one another. The all-books layout: Receipt / Payment headings, a Book column after the voucher number (as wide
 * as the Selected column), no closing balance (it is of one book). A single book keeps Deposit, Withdrawal and the balance.
 */

export const DAYBOOK_REPORT_KEY = 1;
export { ALL_BOOKS, ALL_BOOKS_TEXT } from "./allBooks";


export async function runDayBookAllBooks(loader: Loader, reportName: string, selection: ReportSelection, run: Run): Promise<ReportOutput> {
  const parts = (await runEachBook(loader, reportName, selection, run)).map((part) => ({ book: part.bookText, output: part.output }));
  // The Book column's width is the setup's (report_outputcol, field MULTI_BOOK).
  const width = Number((await loader.readTable(`SELECT outputcol_width FROM ${SETUP_SCHEMA}.report_outputcol WHERE rep_properties_id = $1 AND outputcol_fieldname = 'MULTI_BOOK'`, [DAYBOOK_REPORT_KEY]))?.[0]?.outputcol_width) || 200;
  return joinBooks(parts, width, selection.multi === true);
}

/** Some books' tables name the amount columns RECEIPT / PAYMENT, the others DEPOSIT / WITHDRAWAL: one set of names for the join. */
const sameNames = (output: ReportOutput): ReportOutput => {
  const rename = (key: string) => (key === "RECEIPT" ? "DEPOSIT" : key === "PAYMENT" ? "WITHDRAWAL" : key);
  return {
    ...output,
    columns: output.columns.map((column) => ({ ...column, key: rename(column.key) })),
    rows: output.rows.map((row) => ({ ...row, values: Object.fromEntries(Object.entries(row.values).map(([key, value]) => [rename(key), value])) })),
  };
};

const MONTH_NUMBER: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
/** dd-Mon-yyyy (or dd/mm/yyyy) as a sortable number; 0 when it is not a date. */
function dateNumber(text: string | undefined): number {
  const named = /^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})$/.exec((text ?? "").trim());
  if (named) return Number(named[3].length === 2 ? "20" + named[3] : named[3]) * 10000 + (MONTH_NUMBER[named[2].toLowerCase()] ?? 0) * 100 + Number(named[1]);
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((text ?? "").trim());
  return numeric ? Number(numeric[3]) * 10000 + (Number(numeric[2]) - 1) * 100 + Number(numeric[1]) : 0;
}

function joinBooks(raw: { book: string; output: ReportOutput }[], bookWidth: number, multi = false): ReportOutput {
  const parts = raw.map((part) => ({ book: part.book, output: sameNames(part.output) }));
  // The layout is the book's that shows most columns (a bank book has the cheque number, cash does not).
  const first = parts.reduce((best, part) => (part.output.columns.filter((column) => column.visible).length > best.columns.filter((column) => column.visible).length ? part.output : best), parts[0].output);
  // A column some book shows (the cheque number is of bank books only) is shown.
  const shown = new Set(parts.flatMap((part) => part.output.columns.filter((column) => column.visible).map((column) => column.key)));
  const columns: ReportOutput["columns"][number][] = [];
  for (const base of first.columns) {
    if (base.key === "CLOSING_BAL" || base.key === "DR_CR") continue;
    const column = { ...base, visible: base.visible || shown.has(base.key) };
    columns.push(column.key === "DEPOSIT" ? { ...column, caption: "RECEIPT" } : column.key === "WITHDRAWAL" ? { ...column, caption: "PAYMENT" } : column);
    if (column.key === "full_docno") columns.push({ key: "MULTI_BOOK", caption: "BOOK", width: bookWidth, align: "L", kind: "text", decimals: 0, visible: true });
  }
  let receipt = 0, payment = 0, entries = 0;
  const rows: ReportOutput["rows"][number][] = [];
  for (const part of parts) {
    for (const row of part.output.rows) {
      if (row.kind === "total") { receipt += amountOf(row.values.DEPOSIT ?? ""); payment += amountOf(row.values.WITHDRAWAL ?? ""); continue; }
      if (row.rowType === "COUNT") { entries += Number((row.values.selected_date ?? "").replace(/\D/g, "")) || 0; continue; }
      const { CLOSING_BAL: _closing, DR_CR: _side, ...values } = row.values;
      rows.push({ ...row, values: row.rowType === "LED" ? { ...values, MULTI_BOOK: part.book } : values });
    }
  }
  // Accountwise Multi Reports: one list of every book's entries, in date, book and voucher number order, with no per-group subtotals or headings.
  if (multi) {
    const groups: ReportOutput["rows"][number][][] = [];
    for (const row of rows) {
      if (row.kind === "data" && row.rowType === "LED") groups.push([row]);
      else if (row.kind === "data" && row.rowType === "NARRATION" && groups.length > 0) groups[groups.length - 1].push(row);
    }
    groups.sort((a, b) => dateNumber(a[0].values.selected_date) - dateNumber(b[0].values.selected_date)
      || (a[0].values.MULTI_BOOK ?? "").localeCompare(b[0].values.MULTI_BOOK ?? "")
      || (a[0].values.full_docno ?? "").localeCompare(b[0].values.full_docno ?? "", undefined, { numeric: true }));
    rows.length = 0;
    rows.push(...groups.flat());
  }
  const blank = (row: ReportOutput["rows"][number]) => Object.fromEntries(Object.keys(row.values).filter((key) => key !== "CLOSING_BAL" && key !== "DR_CR").map((key) => [key, ""]));
  const total = first.rows.find((row) => row.kind === "total");
  if (total) rows.push({ ...total, values: { ...blank(total), DOC_NO1: "** Final Total : ", DEPOSIT: money(receipt), WITHDRAWAL: money(payment) } });
  const count = first.rows.find((row) => row.rowType === "COUNT");
  if (count) rows.push({ ...count, values: { ...blank(count), selected_date: `Total Entries : ${entries}` } });
  return { ...first, columns, rows, dateLine: first.dateLine.replace(/^(\s*DAYBOOK\s*:).*?(\s-\s+From)/i, "$1 ALL BOOKS$2"), planning: null, records: rows.filter((row) => row.rowType === "LED").length };
}
