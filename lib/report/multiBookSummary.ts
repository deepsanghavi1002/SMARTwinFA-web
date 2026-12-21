import type { Loader } from "../master-program/load";
import type { OutputRow, ReportOutput } from "./types";

/**
 * Accountwise Multi Reports, Book Summary: the ordinary Ledger (Account under an addon, when one is chosen), its entries rolled up by the
 * book they were posted to. Per party: one line a book (ledger.book_code, the name in the account file: SALE, a bank account ...) with its
 * debit and credit for the period, between the opening and the closing balance line, so the subtotals are the Ledger's own; a subtotal for
 * the party, one for the addon value, and the final total. No dates and no selected-book column.
 */
const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const figure = (text: string | undefined) => Number((text ?? "").replace(/,/g, "")) || 0;
const show = (value: number) => (Math.abs(value) < 0.005 ? "" : money.format(value));

/** The Ledger's rows without the headings (party, then addon value) that have no entry under them, and the gap row above each. */
function withoutEmptyBlocks(ledger: ReportOutput): readonly OutputRow[] {
  let rows = [...ledger.rows];
  const levelOf = ledger.headingLevels ?? {};
  const types = Object.keys(levelOf).sort((a, b) => levelOf[b] - levelOf[a]);
  for (const type of types) {
    const drop = new Set<number>();
    rows.forEach((row, start) => {
      if (row.kind !== "data" || row.rowType !== type) return;
      let end = start + 1;
      while (end < rows.length && !(rows[end].kind === "subtotal" && rows[end].level === levelOf[type])) end += 1;
      if (rows.slice(start, end + 1).some((inside) => inside.kind === "data" && inside.rowType === "LED")) return;
      for (let at = start; at <= Math.min(end, rows.length - 1); at += 1) drop.add(at);
      if (start > 0 && rows[start - 1].rowType === "GAP") drop.add(start - 1);
    });
    rows = rows.filter((_row, at) => !drop.has(at));
  }
  return rows;
}

export async function summariseByBook(loader: Loader, whole: ReportOutput): Promise<ReportOutput> {
  const ledger: ReportOutput = { ...whole, rows: withoutEmptyBlocks(whole) };
  const entries = ledger.rows.filter((row) => row.kind === "data" && row.rowType === "LED" && row.ledKey > 0);
  const names = new Map<number, string>();
  const keys = [...new Set(entries.map((row) => row.ledKey))];
  if (keys.length > 0) {
    const found = await loader.readTable(`SELECT l.led_key, BTRIM(a.name) AS book FROM |sys.db|ledger l JOIN |sys.db|account a ON a.code = l.book_code WHERE l.led_key = ANY($1::int[])`, [keys]);
    for (const row of found ?? []) names.set(Number((row as Record<string, unknown>).led_key), String((row as Record<string, unknown>).book ?? ""));
  }
  const levels = [...new Set(ledger.rows.filter((row) => row.kind === "subtotal").map((row) => row.level))];
  const sums = new Map<number, { debit: number; credit: number }>([...levels, -1].map((level) => [level, { debit: 0, credit: 0 }]));
  const rows: OutputRow[] = [];
  let pending = new Map<string, { debit: number; credit: number }>();
  let lines = 0;
  const flush = () => {
    for (const [book, sum] of [...pending].sort((a, b) => a[0].localeCompare(b[0]))) {
      rows.push({ kind: "data", level: -2, rowType: "LED", values: { NAME: book, Debit: show(sum.debit), Credit: show(sum.credit) }, ledKey: 0, processKey: 0 });
      lines += 1;
      for (const total of sums.values()) { total.debit += sum.debit; total.credit += sum.credit; }
    }
    pending = new Map();
  };
  for (const row of ledger.rows) {
    if (row.kind === "data" && row.rowType === "LED") {
      const book = names.get(row.ledKey) ?? "Other";
      const sum = pending.get(book) ?? { debit: 0, credit: 0 };
      sum.debit += figure(row.values.Debit); sum.credit += figure(row.values.Credit);
      pending.set(book, sum);
      continue;
    }
    flush();
    // The opening and closing balance lines stay (as the Ledger shows them) so the subtotals agree with the Ledger's own.
    if (row.kind === "data" && (row.rowType === "OPENINGS" || row.rowType === "CLOSING")) {
      const debit = figure(row.values.Debit), credit = figure(row.values.Credit);
      for (const total of sums.values()) { total.debit += debit; total.credit += credit; }
      rows.push({ ...row, values: { NAME: (row.values.NAME ?? "").trim(), Debit: row.values.Debit ?? "", Credit: row.values.Credit ?? "" } });
      continue;
    }
    if (row.kind === "data") { rows.push({ ...row, values: { NAME: row.values.NAME ?? "", Debit: "", Credit: "" } }); continue; }
    // A subtotal or the final total: the caption the Ledger put in its document column moves to the name column.
    const level = row.kind === "total" ? -1 : row.level;
    const total = sums.get(level) ?? { debit: 0, credit: 0 };
    rows.push({ ...row, values: { NAME: (row.values.full_docno ?? row.values.NAME ?? "").trim(), Debit: show(total.debit), Credit: show(total.credit) } });
    sums.set(level, { debit: 0, credit: 0 });
  }
  flush();
  const name = ledger.columns.find((column) => column.key === "NAME");
  const money2 = (key: string) => ledger.columns.find((column) => column.key === key);
  return {
    ...ledger,
    columns: [
      { ...(name ?? { key: "NAME", caption: "NAME", align: "L", kind: "text", decimals: 0, visible: true }), key: "NAME", width: Math.max(name?.width ?? 0, 300) },
      ...["Debit", "Credit"].map((key) => ({ ...(money2(key) ?? { key, caption: key.toUpperCase(), width: 104, align: "R" as const, kind: "number" as const, decimals: 2, visible: true }) })),
    ],
    rows,
    records: lines,
    elapsed: ledger.elapsed,
  };
}
