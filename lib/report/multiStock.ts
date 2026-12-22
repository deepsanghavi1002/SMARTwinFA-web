import type { Loader } from "../master-program/load";
import type { ResultTable } from "./call";
import { desktopDate } from "./formula";
import type { ReportPlan } from "./generate";
import { num, runReportSql } from "./run";
import type { ReportOutput } from "./types";

/**
 * The columns the Productwise Multi Reports add to the stock reports (selection.multi): the book of each
 * entry on the Stock Ledger and Stock Clearance (the name of the account it was posted to,
 * prod_ledger.book_code) and the pending orders on the Stock Summary.
 */

type Row = ReportOutput["rows"][number];

const bookColumn = (key: string, caption: string): ReportOutput["columns"][number] => ({ key, caption, width: 200, align: "L", kind: "text", decimals: 0, visible: true });

const valueOf = (row: Row, name: string) => (row.values[Object.keys(row.values).find((key) => key.toLowerCase() === name.toLowerCase()) ?? name] ?? "").trim();

/** Adds after one column a book-name column for each [document number column, key, caption]. */
async function addBooks(loader: Loader, output: ReportOutput, after: string, books: readonly (readonly [string, string, string])[]): Promise<ReportOutput> {
  const numbers = [...new Set(output.rows.flatMap((row) => (row.kind === "data" ? books.map(([source]) => valueOf(row, source)) : [])).filter((number) => number !== ""))];
  const names = new Map<string, string>();
  if (numbers.length > 0) {
    const found = await loader.readTable(`SELECT DISTINCT ON (BTRIM(p.full_docno)) BTRIM(p.full_docno) AS docno, BTRIM(a.name) AS book FROM |sys.db|prod_ledger p JOIN |sys.db|account a ON a.code = p.book_code WHERE BTRIM(p.full_docno) = ANY($1::text[]) AND p.il_pos <> 'D' ORDER BY BTRIM(p.full_docno), p.il_key`, [numbers]);
    for (const row of found ?? []) names.set(String((row as Record<string, unknown>).docno), String((row as Record<string, unknown>).book ?? ""));
  }
  const at = output.columns.findIndex((column) => column.key.toLowerCase() === after.toLowerCase());
  const columns = [...output.columns];
  columns.splice(at < 0 ? columns.length : at + 1, 0, ...books.map(([, key, caption]) => bookColumn(key, caption)));
  return {
    ...output,
    columns,
    rows: output.rows.map((row) => (row.kind === "data" ? { ...row, values: { ...row.values, ...Object.fromEntries(books.map(([source, key]) => [key, names.get(valueOf(row, source)) ?? ""])) } } : row)),
  };
}

/** Stock Ledger: BOOK after the challan number. */
export function addStockLedgerBook(loader: Loader, output: ReportOutput): Promise<ReportOutput> {
  return addBooks(loader, output, "doc_no1", [["full_docno", "MULTI_BOOK", "BOOK"]]);
}

/** Stock Clearance: PURCHASE BOOK and SALE BOOK after SDAYS (the opening has no book). */
export function addStockClearanceBooks(loader: Loader, output: ReportOutput): Promise<ReportOutput> {
  return addBooks(loader, output, "SDays", [["PURCH_NO", "MULTI_PURCH_BOOK", "PURCHASE BOOK"], ["SALE_NO", "MULTI_SALE_BOOK", "SALE BOOK"]]);
}

const ORDER_COLUMNS = [["ORDER_IN", "ORDER IN", "ORD-IN"], ["ORDER_OUT", "ORDER OUT", "ORD-OUT"]] as const;

/**
 * Stock Summary: ORDER_IN and ORDER_OUT at the end, the purchase and sale order quantity still pending
 * up to the period's end (ordered less received / dispatched less set off), in the product's first
 * report unit. They go into the table before the grid is built, so they are subtotalled with it.
 */
export async function addPendingOrders(loader: Loader, plan: ReportPlan, table: ResultTable): Promise<void> {
  const db = plan.call.database;
  const units = [["pcs_uom", "trn_pcs"], ["qty1_uom", "trn_qty1"], ["qty2_uom", "trn_qty2"], ["qty3_uom", "trn_qty3"], ["pack_uom", "trn_pack"], ["weight_uom", "trn_weight"]];
  const quantity = `(CASE ${units.map(([uom, column]) => `WHEN p.rep1_uom = p.${uom} THEN l.${column}`).join(" ")} ELSE l.trn_pcs END)`;
  const pending = "(l.quantity - coalesce(l.ag_qty, 0) - coalesce(l.setof_qty, 0))";
  const found = (await runReportSql(loader, `SELECT p.prod_short AS "short", btrim(l.trn_module) AS "module", round(sum(${quantity} * ${pending} / nullif(l.quantity, 0))::numeric, 4) AS "qty"`
    + ` FROM ${db}prod_ledger l JOIN ${db}product_master p ON p.prod_key = l.prod_id`
    + ` WHERE l.il_pos = 'A' AND btrim(l.trn_module) IN ('ORD-IN', 'ORD-OUT') AND l.il_date <= '${desktopDate(plan.call.upto)}' AND ${pending} > 0 GROUP BY p.prod_short, btrim(l.trn_module)`)).rows;
  const orders = new Map(found.map((row) => [`${String(row.module)}|${String(row.short).trim()}`, num(row.qty)] as const));
  for (const [column] of ORDER_COLUMNS) { table.addColumn(column); table.setKind(column, "decimal"); }
  // A product split over several lines (entry addon) shows its orders once.
  const done = new Set<string>();
  for (const row of table.rows) {
    const short = String(table.get(row, "PROD_SHORT") ?? "").trim();
    if (short === "" || done.has(short)) continue;
    done.add(short);
    for (const [column, , module] of ORDER_COLUMNS) table.set(row, column, orders.get(`${module}|${short}`) ?? 0);
  }
}

export function captionPendingOrders(output: ReportOutput): ReportOutput {
  return { ...output, columns: output.columns.map((column) => { const found = ORDER_COLUMNS.find(([key]) => key === column.key); return found ? { ...column, caption: found[1] } : column; }) };
}

export type LedgerExtras = Readonly<{ description: boolean; days: boolean; values: boolean; upto: string }>;

const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayNumber = (text: string) => { const time = Date.parse(`${text.replace(/[-/]/g, " ")} UTC`); return Number.isNaN(time) ? null : Math.round(time / 86400000); };

/**
 * The Stock Ledger tab's options the Ledger view of the Stock report has no columns for:
 * DESCRIPTION (the product's, on each of its lines); DAYS (each addition's age up to Upto, issues none);
 * PURCHASE VALUE and SALE VALUE (the value of the product's lines in a purchase or sale entry, before tax),
 * with their subtotals and final total.
 */
export async function addStockLedgerExtras(loader: Loader, output: ReportOutput, extras: LedgerExtras): Promise<ReportOutput> {
  // Each product's block opens with a "short - description" heading.
  const headings = [...new Set(output.rows.filter((row) => row.rowType === "PRODUCT").map((row) => valueOf(row, "full_docno")))];
  const products = new Map<string, { key: number; desc: string }>();
  if (headings.length > 0) {
    const found = await loader.readTable(`SELECT DISTINCT ON (h) h, p.prod_key, BTRIM(p.prod_desc) AS prod_desc FROM unnest($1::text[]) h JOIN |sys.db|product_master p ON starts_with(h, BTRIM(p.prod_short) || ' - ') ORDER BY h, length(BTRIM(p.prod_short)) DESC`, [headings]);
    for (const row of (found ?? []) as Record<string, unknown>[]) products.set(String(row.h), { key: Number(row.prod_key), desc: String(row.prod_desc ?? "") });
  }
  const amounts = new Map<string, number>();
  if (extras.values && products.size > 0) {
    const found = await loader.readTable(`SELECT prod_id, BTRIM(full_docno) AS docno, stock_nat, sum(il_value::numeric) AS value FROM |sys.db|prod_ledger WHERE il_pos = 'A' AND prod_id = ANY($1::int[]) AND ((book IN (13, 14) AND stock_nat = 'A') OR (book IN (8, 9) AND stock_nat = 'L')) GROUP BY prod_id, BTRIM(full_docno), stock_nat`, [[...products.values()].map((product) => product.key)]);
    for (const row of (found ?? []) as Record<string, unknown>[]) amounts.set(`${row.prod_id}|${row.docno}|${row.stock_nat}`, Number(row.value));
  }
  const end = dayNumber(extras.upto);
  let product: { key: number; desc: string } | undefined;
  // The running purchase / sale value of each subtotal level, and of the whole report (-1).
  const sums = new Map<number, [number, number]>([[-1, [0, 0]]]);
  for (const row of output.rows) if (row.kind === "subtotal") sums.set(row.level, [0, 0]);
  const rows = output.rows.map((row) => {
    if (row.rowType === "PRODUCT") product = products.get(valueOf(row, "full_docno"));
    const added: Record<string, string> = {};
    if (row.kind === "data" && row.rowType === "LED") {
      if (extras.description) added.MULTI_DESC = product?.desc ?? "";
      if (extras.days) {
        const date = dayNumber(valueOf(row, "selected_date"));
        added.MULTI_DAYS = end !== null && date !== null && valueOf(row, "ADD_QTY") !== "" ? String(end - date) : "";
      }
      if (extras.values && product) {
        // An entry with the product on several lines shows its whole value once.
        const take = (nat: string) => { const key = `${product!.key}|${valueOf(row, "full_docno")}|${nat}`; const value = amounts.get(key) ?? 0; amounts.delete(key); return value; };
        const purchase = valueOf(row, "ADD_QTY") !== "" ? take("A") : 0;
        const sale = valueOf(row, "LESS_QTY") !== "" ? take("L") : 0;
        for (const sum of sums.values()) { sum[0] += purchase; sum[1] += sale; }
        added.MULTI_PURCH_VALUE = purchase !== 0 ? money(purchase) : "";
        added.MULTI_SALE_VALUE = sale !== 0 ? money(sale) : "";
      }
    } else if (extras.values && (row.kind === "subtotal" || row.kind === "total")) {
      const level = row.kind === "total" ? -1 : row.level;
      const sum = sums.get(level) ?? [0, 0];
      added.MULTI_PURCH_VALUE = money(sum[0]);
      added.MULTI_SALE_VALUE = money(sum[1]);
      if (level >= 0) sums.set(level, [0, 0]);
    }
    return { ...row, values: { ...row.values, ...added } };
  });
  const columns = [...output.columns];
  const after = (name: string, ...list: ReportOutput["columns"][number][]) => { const at = columns.findIndex((column) => column.key.toLowerCase() === name.toLowerCase()); columns.splice(at < 0 ? columns.length : at + 1, 0, ...list); };
  const figure = (key: string, caption: string, width: number, decimals: number): ReportOutput["columns"][number] => ({ key, caption, width, align: "R", kind: "number", decimals, visible: true });
  if (extras.description) after("name", { key: "MULTI_DESC", caption: "DESCRIPTION", width: 220, align: "L", kind: "text", decimals: 0, visible: true });
  if (extras.days) after("CLSG_QTY", figure("MULTI_DAYS", "DAYS", 55, 0));
  if (extras.values) { after("ADD_QTY", figure("MULTI_PURCH_VALUE", "PURCHASE VALUE", 110, 2)); after("LESS_QTY", figure("MULTI_SALE_VALUE", "SALE VALUE", 110, 2)); }
  return { ...output, columns, rows };
}
