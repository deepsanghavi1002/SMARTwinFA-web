import type { Loader } from "../master-program/load";
import type { ReportOutput } from "./types";

/**
 * Accountwise Multi Reports, Functional tab: one line per account. Functional = the account has a
 * voucher posted to it between From and Upto. The last document is the last sale of a debtor, the last
 * purchase of a creditor and, for any other (general) account, the last debit (expense) entry, up to
 * Upto; the days are counted to Upto. The closing balance is the account's current one (ac_balance).
 * For an addon selection the account's value of that addon is the last column.
 */

const DEBTORS = 2;
const CREDITORS = 3;

/** The addon the report was taken for: its name and each account's value of it. */
export type AddonColumn = Readonly<{ caption: string; values: ReadonlyMap<number, string> }>;

type Found = { code: unknown; name: unknown; functional: unknown; docdate: unknown; docno: unknown; days: unknown; closing: unknown };

const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const side = (value: number) => (value > 0.004 ? "DR" : value < -0.004 ? "CR" : "");

const column = (key: string, caption: string, width: number, align: "L" | "R" | "C" = "L", kind: "text" | "number" = "text", decimals = 0) =>
  ({ key, caption, width, align, kind, decimals, visible: true });

export async function functionalAccounts(loader: Loader, codes: readonly number[], from: string, upto: string, addon?: AddonColumn): Promise<ReportOutput> {
  const started = Date.now();
  const found = (await loader.readTable(
    `SELECT a.code, BTRIM(a.name) AS name,`
    + ` EXISTS (SELECT 1 FROM |sys.db|ledger_post p JOIN |sys.db|ledger l ON l.led_key = p.led_id WHERE p.post_code = a.code AND l.doc_pos <> 'D' AND l.doc_date >= $2::date AND l.doc_date < $3::date + 1) AS functional,`
    + ` to_char(last.doc_date, 'DD-Mon-YYYY') AS docdate, BTRIM(last.full_docno) AS docno, ($3::date - last.doc_date::date) AS days,`
    + ` (SELECT b.closing::numeric FROM |sys.db|ac_balance b WHERE b.code = a.code AND b.year_id = $4 LIMIT 1) AS closing`
    + ` FROM |sys.db|account a LEFT JOIN LATERAL (SELECT l.doc_date, l.full_docno FROM |sys.db|ledger_post p JOIN |sys.db|ledger l ON l.led_key = p.led_id`
    + ` WHERE p.post_code = a.code AND l.doc_pos <> 'D' AND l.doc_date < $3::date + 1 AND CASE a.book WHEN ${DEBTORS} THEN p.post_book IN (8, 9) AND p.post_dbcode = 1`
    + ` WHEN ${CREDITORS} THEN p.post_book IN (13, 14) AND p.post_dbcode = 2 ELSE p.post_dbcode = 1 END ORDER BY l.doc_date DESC, l.led_key DESC LIMIT 1) last ON true`
    + ` WHERE a.code = ANY($1::int[]) AND a.a_pos <> 'D' ORDER BY a.name`,
    [[...codes], from, upto, loader.session.yearId],
  ) ?? []) as unknown as Found[];
  let total = 0;
  const rows: ReportOutput["rows"][number][] = found.map((row) => {
    const closing = Number(row.closing ?? 0);
    total += closing;
    return {
      kind: "data", level: -2, rowType: "LED", ledKey: 0, processKey: 0,
      values: {
        NAME: String(row.name ?? ""),
        STATUS: row.functional === true || row.functional === "t" ? "Functional" : "Non Functional",
        LAST_DATE: String(row.docdate ?? ""),
        LAST_NO: String(row.docno ?? ""),
        DAYS: row.days === null || row.days === undefined ? "" : String(row.days),
        CLOSING_BAL: money(Math.abs(closing)),
        DR_CR: side(closing),
        ...(addon ? { ADDON: addon.values.get(Number(row.code)) ?? "" } : {}),
      },
    };
  });
  if (rows.length > 0) rows.push({ kind: "total", level: -1, rowType: "", ledKey: 0, processKey: 0, values: { NAME: "* Final Total : ", CLOSING_BAL: money(Math.abs(total)), DR_CR: side(total) } });
  return {
    reportKey: 35,
    title: "Functional / Non Functional Accounts",
    dateLine: `From ${from} To ${upto}`,
    selectionLine: "",
    columns: [
      column("NAME", "ACCOUNT", 300),
      column("STATUS", "STATUS", 110),
      column("LAST_DATE", "LAST DATE", 80, "C"),
      column("LAST_NO", "LAST DOC NO.", 140),
      column("DAYS", "DAYS", 60, "R", "number"),
      column("CLOSING_BAL", "CLOSING BAL", 110, "R", "number", 2),
      column("DR_CR", "DR/CR", 40, "C"),
      ...(addon ? [column("ADDON", addon.caption.toUpperCase(), 160)] : []),
    ],
    rows,
    groups: [],
    records: found.length,
    frozen: 1,
    levelColours: {},
    headingColours: {},
    headingCaptions: {},
    formating: "",
    planning: null,
    budgets: null,
    elapsed: `${((Date.now() - started) / 1000).toFixed(2)} s`,
    warnings: [],
    subtotals: false,
  };
}
