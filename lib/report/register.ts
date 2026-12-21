import type { Loader } from "../master-program/load";
import { SETUP_SCHEMA } from "../master-program/session";
import { amountOf, money, runEachBook } from "./allBooks";
import type { BookPart, Run } from "./allBooks";
import type { OutputColumn, OutputRow, ReportOutput, ReportSelection } from "./types";

/**
 * Register (report key 3) of every invoice book, the first combo's ALL BOOKS choice: each book is run by the ordinary Register
 * and the results follow one another. The all-books layout adds a Book column after the amount, and the books that take
 * a value back (debit note, credit note, returns) show their amount and slab columns in minus, so the list adds up.
 * A single book is the ordinary Register.
 */

export const REGISTER_REPORT_KEY = 3;

/** The books whose figures go the other way: debit notes, credit notes and returns. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const returnBook = (book: string) => /DEBIT NOTE|CREDIT NOTE|RETURN/i.test(book);

export async function runRegisterAllBooks(loader: Loader, reportName: string, selection: ReportSelection, run: Run): Promise<ReportOutput> {
  const parts = await runEachBook(loader, reportName, selection, run);
  const setup = (await loader.readTable(`SELECT outputcol_fieldname, outputcol_width FROM ${SETUP_SCHEMA}.report_outputcol WHERE rep_properties_id = $1`, [REGISTER_REPORT_KEY])) ?? [];
  const known = new Set(setup.map((row) => String((row as Record<string, unknown>).outputcol_fieldname ?? "").toLowerCase()));
  const bookWidth = Number(setup.find((row) => String((row as Record<string, unknown>).outputcol_fieldname) === "MULTI_BOOK" ? true : false)?.outputcol_width) || 180;
  return joinBooks(parts, known, bookWidth);
}

function joinBooks(parts: BookPart[], known: ReadonlySet<string>, bookWidth: number): ReportOutput {
  // The columns of all the books (a book's slabs are its own) in order, the Book column after the amount.
  const columns: OutputColumn[] = [];
  for (const part of parts) {
    let after = -1;
    for (const column of part.output.columns) {
      const at = columns.findIndex((entry) => entry.key === column.key);
      if (at >= 0) { if (column.visible && !columns[at].visible) columns[at] = { ...columns[at], visible: true }; after = at; continue; }
      columns.splice(after + 1, 0, column);
      after += 1;
    }
  }
  const amountAt = columns.findIndex((column) => column.key.toLowerCase() === "amount");
  columns.splice(amountAt + 1, 0, { key: "MULTI_BOOK", caption: "BOOK", width: bookWidth, align: "L", kind: "text", decimals: 0, visible: true });
  // The amount and the slab columns (the numbers the setup does not name) are the ones a return book turns over.
  const money_ = new Set(columns.filter((column) => column.kind === "number" && (column.key.toLowerCase() === "amount" || !known.has(column.key.toLowerCase()))).map((column) => column.key));

  // One list of the books together in the order date, book, document number; each entry keeps the narration lines that follow it.
  type Entry = { date: number; month: string; bookAt: number; doc: string; rows: OutputRow[] };
  const entries: Entry[] = [];
  let count = 0;
  parts.forEach((part, bookAt) => {
    const sign = returnBook(part.bookText) ? -1 : 1;
    const signed = (key: string, value: string) => (sign < 0 && money_.has(key) && amountOf(value) !== 0 ? money(-amountOf(value)) : value);
    let current: Entry | null = null;
    for (const row of part.output.rows) {
      if (row.kind !== "data" || row.rowType === "COUNT") continue;
      const values = Object.fromEntries(Object.entries(row.values).map(([key, value]) => [key, signed(key, value)]));
      if (row.rowType === "LED") {
        const date = new Date((values.selected_date ?? "").replace(/-/g, " "));
        current = { date: date.getTime() || 0, month: Number.isNaN(date.getTime()) ? "" : `${MONTHS[date.getMonth()]}-${date.getFullYear()}`, bookAt, doc: values.full_docno ?? "", rows: [{ ...row, values: { ...values, MULTI_BOOK: part.bookText } }] };
        entries.push(current);
        count += 1;
      } else if (current) current.rows.push({ ...row, values });
    }
  });
  entries.sort((x, y) => x.date - y.date || x.bookAt - y.bookAt || x.doc.localeCompare(y.doc, undefined, { numeric: true }));

  const blankOf = (row: OutputRow) => Object.fromEntries(Object.keys(row.values).map((key) => [key, ""]));
  const sumRow = (label: string, sums: Map<string, number>, template: OutputRow, kind: "subtotal" | "total"): OutputRow => ({
    ...template, kind, level: kind === "total" ? -1 : 0, rowType: "", ledKey: 0, processKey: 0,
    values: { ...blankOf(template), full_docno: label, ...Object.fromEntries([...money_].map((key) => [key, money(sums.get(key) ?? 0)])) },
  });
  const rows: OutputRow[] = [];
  const grand = new Map<string, number>();
  let month = new Map<string, number>();
  let monthName = entries[0]?.month ?? "";
  const template = entries[0]?.rows[0];
  const closeMonth = () => { if (template && monthName !== "") rows.push(sumRow(`* Total For : ${monthName} (Net)`, month, template, "subtotal")); month = new Map(); };
  for (const entry of entries) {
    if (entry.month !== monthName) { closeMonth(); monthName = entry.month; }
    for (const key of money_) {
      const value = amountOf(entry.rows[0].values[key] ?? "");
      month.set(key, (month.get(key) ?? 0) + value);
      grand.set(key, (grand.get(key) ?? 0) + value);
    }
    rows.push(...entry.rows);
  }
  closeMonth();
  const first = parts[0].output;
  if (template) rows.push(sumRow("** Final Total : ", grand, template, "total"));
  if (template) rows.push({ ...template, kind: "data", level: -2, rowType: "COUNT", ledKey: 0, processKey: 0, values: { ...blankOf(template), selected_date: `Total Entries : ${count}` } });
  return { ...first, columns, rows, dateLine: first.dateLine.replace(/^(\s*REGISTER\s*:).*?(\s-\s+From)/i, "$1 ALL BOOKS$2"), planning: null, records: rows.filter((row) => row.rowType === "LED").length };
}


