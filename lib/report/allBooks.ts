import type { Loader } from "../master-program/load";
import { loadReport } from "./setup";
import type { ReportOutput, ReportSelection } from "./types";

/**
 * ALL BOOKS, the extra first-combo choice of the Day Book (cash / bank books) and the Register (invoice books).
 * Both reports are of one book at a time, so each book is run by the ordinary report and the results are joined
 * (dayBook.ts, register.ts). One place runs the books and does the sums; a single book never comes here.
 */

export const ALL_BOOKS = "-1";
export const ALL_BOOKS_TEXT = "ALL BOOKS";

export const amountOf = (text: string) => Number(text.replace(/,/g, "")) || 0;
export const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export type Run = (loader: Loader, reportName: string, selection: ReportSelection) => Promise<ReportOutput>;
export type BookPart = { book: string; bookText: string; output: ReportOutput };

/** The report run for each book of its first combo; a book with no entries is left out, and the last refusal is thrown when none has any. */
export async function runEachBook(loader: Loader, reportName: string, selection: ReportSelection, run: Run): Promise<BookPart[]> {
  const books = (await loadReport(loader, reportName, "")).firstCombo.options.filter((option) => option.value !== ALL_BOOKS && (!selection.bookTypes || selection.bookTypes.includes(Number(option.book))));
  const parts: BookPart[] = [];
  let last: unknown = new Error("No Records Found For Your Selection!!");
  for (const book of books) {
    try { parts.push({ book: book.value, bookText: book.text.trim(), output: await run(loader, reportName, { ...selection, firstCombo: book.value }) }); } catch (error) { last = error; }
  }
  if (parts.length === 0) throw last;
  return parts;
}
