import type { Loader } from "../master-program/load";
import type { ReportOutput } from "./types";

/**
 * Party Growth Reports (Analysis Rep.): one line per debtor, in four tabs.
 *
 *  Business Value     - net sales (invoices + debit notes - returns / credit notes, without GST), last year, invoices, recency.
 *  Profitability      - net sales - cost of goods - discounts - cost of the money the party holds.
 *  Payment Behaviour  - receipts set off against sale bills (OUTCLEAR): days taken, on time, pending, overdue.
 *  Party Scorecard    - 1 to 5 on value, profit and payment, weighted, with a grade.
 *
 * Every figure is worked out for all debtors, so ranks and scores do not change with the selection; the chosen ones are then listed.
 */

export const PARTY_GROWTH_REPORT = "REPORT_MULTI_PARTYGROWTH";

/** The tabs, in the order the screen offers them. */
export const PARTY_TABS = ["value", "profit", "payment", "score"].map((key, at) => ({
  key, label: ["Business Value", "Profitability", "Payment Behaviour", "Party Scorecard"][at], reportName: PARTY_GROWTH_REPORT, format: null,
}));

/** Yearly cost of money used to charge each party for the days it takes to pay. */
const INTEREST = 0.12;
/** Scorecard weights. */
const WEIGHTS = { value: 0.25, profit: 0.4, payment: 0.35 };
/** No invoice for this many days: the party is lost. A change of this many percent against last year: growing / falling. */
const LOST_DAYS = 60;
const TREND_PERC = 20;

/** Sale, Cash Sale and Debit Note raise a party's sales; Credit Note and Sale Return lower them. */
const SALE_BOOKS = "8, 9, 11";
const RETURN_BOOKS = "16, 17";
const INVOICE_BOOKS = "8, 9";
/** Only lines on a live invoice or note count: the sale books also hold deliveries that are not billed. */
const BILLED_LINES = `|sys.db|prod_ledger p JOIN |sys.db|ledger v ON v.led_key = p.led_id AND v.book = p.book AND v.doc_pos <> 'D'`;

type Raw = Record<string, unknown>;
const n = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);

type Party = {
  code: number; name: string; creditDays: number;
  sales: number; returns: number; qty: number; lastYear: number; invoices: number; months: number; lastBill: string; daysSince: number | null;
  costed: number; cost: number; discount: number;
  billed: number; received: number; days: number | null; delay: number | null; onTime: number | null; pending: number; overdue: number; oldest: number;
};

const blank = (code: number, name: string, creditDays: number): Party => ({
  code, name, creditDays, sales: 0, returns: 0, qty: 0, lastYear: 0, invoices: 0, months: 0, lastBill: "", daysSince: null,
  costed: 0, cost: 0, discount: 0, billed: 0, received: 0, days: null, delay: null, onTime: null, pending: 0, overdue: 0, oldest: 0,
});

async function figures(loader: Loader, from: string, upto: string, lastRate: boolean): Promise<Map<number, Party>> {
  const read = async (sql: string, values: unknown[] = []) => ((await loader.readTable(sql, values)) ?? []) as unknown as Raw[];
  const parties = new Map<number, Party>();
  for (const row of await read(`SELECT code, BTRIM(name) AS name, coalesce(credit_days, 0) AS days FROM |sys.db|account WHERE book = 2 AND a_pos <> 'D'`)) {
    parties.set(n(row.code), blank(n(row.code), String(row.name ?? ""), n(row.days)));
  }

  // Sales of the period and of the same period a year earlier.
  for (const row of await read(
    `SELECT p.code,`
    + ` sum(p.il_value) FILTER (WHERE p.il_date >= $1::date AND p.book IN (${SALE_BOOKS})) AS sales,`
    + ` sum(p.il_value) FILTER (WHERE p.il_date >= $1::date AND p.book IN (${RETURN_BOOKS})) AS returns,`
    + ` sum(CASE WHEN p.book IN (${RETURN_BOOKS}) THEN -p.quantity ELSE p.quantity END) FILTER (WHERE p.il_date >= $1::date) AS qty,`
    + ` sum(CASE WHEN p.book IN (${RETURN_BOOKS}) THEN -p.il_value ELSE p.il_value END) FILTER (WHERE p.il_date < ($2::date - interval '1 year' + interval '1 day')) AS lastyear,`
    + ` count(DISTINCT p.led_id) FILTER (WHERE p.il_date >= $1::date AND p.book IN (${INVOICE_BOOKS})) AS invoices,`
    + ` count(DISTINCT date_trunc('month', p.il_date)) FILTER (WHERE p.il_date >= $1::date AND p.book IN (${INVOICE_BOOKS})) AS months`
    + ` FROM ${BILLED_LINES} WHERE p.il_pos = 'A' AND p.book IN (${SALE_BOOKS}, ${RETURN_BOOKS})`
    + ` AND ((p.il_date >= $1::date AND p.il_date < $2::date + 1) OR (p.il_date >= $1::date - interval '1 year' AND p.il_date < $2::date - interval '1 year' + interval '1 day'))`
    + ` GROUP BY p.code`, [from, upto])) {
    const party = parties.get(n(row.code));
    if (!party) continue;
    Object.assign(party, { sales: n(row.sales), returns: n(row.returns), qty: n(row.qty), lastYear: n(row.lastyear), invoices: n(row.invoices), months: n(row.months) });
  }
  for (const row of await read(
    `SELECT p.code, to_char(max(p.il_date), 'DD-Mon-YYYY') AS last, ($1::date - max(p.il_date)::date) AS days FROM ${BILLED_LINES}`
    + ` WHERE p.il_pos = 'A' AND p.book IN (${INVOICE_BOOKS}) AND p.il_date < $1::date + 1 GROUP BY p.code`, [upto])) {
    const party = parties.get(n(row.code));
    if (party) Object.assign(party, { lastBill: String(row.last ?? ""), daysSince: n(row.days) });
  }

  // Cost of goods: the purchase rate of the product in the same rate unit (average of all purchases up to Upto, or the latest one);
  // failing that the year's opening rate (made items have no purchase), then the cost rate on the sale line; failing all, the line is left out of the profit.
  const rate = lastRate
    ? `SELECT DISTINCT ON (prod_id, rateuom_id) prod_id, rateuom_id, il_value / nullif(quantity, 0) AS rate FROM buy ORDER BY prod_id, rateuom_id, il_date DESC, il_key DESC`
    : `SELECT prod_id, rateuom_id, sum(il_value) / nullif(sum(quantity), 0) AS rate FROM buy GROUP BY prod_id, rateuom_id`;
  for (const row of await read(
    `WITH buy AS (SELECT il_key, prod_id, rateuom_id, il_value, quantity, il_date FROM |sys.db|prod_ledger WHERE il_pos = 'A' AND stock_nat = 'A' AND book IN (13, 14) AND quantity > 0 AND il_value > 0 AND il_date < $2::date + 1),`
    + ` cost AS (${rate}),`
    + ` opening AS (SELECT prod_id, avg(nullif(open_rate::numeric, 0)) AS rate FROM |sys.db|prod_balance WHERE year_id = $3 GROUP BY prod_id),`
    + ` sold AS (SELECT p.code, CASE WHEN p.book IN (${RETURN_BOOKS}) THEN -1 ELSE 1 END AS sign, p.il_value, p.quantity, coalesce(c.rate, o.rate, nullif(p.cost_rate::numeric, 0)) AS rate`
    + ` FROM ${BILLED_LINES} LEFT JOIN cost c ON c.prod_id = p.prod_id AND c.rateuom_id IS NOT DISTINCT FROM p.rateuom_id LEFT JOIN opening o ON o.prod_id = p.prod_id`
    + ` WHERE p.il_pos = 'A' AND p.book IN (${SALE_BOOKS}, ${RETURN_BOOKS}) AND p.il_date >= $1::date AND p.il_date < $2::date + 1)`
    + ` SELECT code, sum(sign * il_value) FILTER (WHERE rate IS NOT NULL) AS costed, sum(sign * quantity * rate) AS cost FROM sold GROUP BY code`, [from, upto, loader.session.yearId])) {
    const party = parties.get(n(row.code));
    if (party) Object.assign(party, { costed: n(row.costed), cost: n(row.cost) });
  }

  // Credit notes without product lines (schemes, rate differences) are discounts given.
  for (const row of await read(
    `SELECT l.code, sum(CASE WHEN l.ac_dbcode = 2 THEN l.amount::numeric ELSE -l.amount::numeric END) AS amount FROM |sys.db|ledger l`
    + ` WHERE l.book = 16 AND l.doc_pos <> 'D' AND l.doc_date >= $1::date AND l.doc_date < $2::date + 1`
    + ` AND NOT EXISTS (SELECT 1 FROM |sys.db|prod_ledger p WHERE p.led_id = l.led_key AND p.il_pos = 'A') GROUP BY l.code`, [from, upto])) {
    const party = parties.get(n(row.code));
    if (party) party.discount += n(row.amount);
  }

  // Every debit bill of a debtor up to Upto (as O/S Clearance takes them) with what has been set off against it: receipts (cash, bank, journal) measure payment, discount-book entries are discounts.
  const BILLS = `bill AS (SELECT o.out_key, o.code, o.out_date::date AS day, o.out_entryamt::numeric - coalesce(o.out_ly_setoff::numeric, 0) AS amount,`
    + ` coalesce(nullif(l.credit_days, 0), a.credit_days, 0) AS credit FROM |sys.db|outclear o JOIN |sys.db|account a ON a.code = o.code AND a.book = 2 AND a.a_pos <> 'D'`
    + ` LEFT JOIN |sys.db|ledger l ON l.led_key = o.out_ledid WHERE o.out_dbcode = 1 AND coalesce(o.out_ag_outid, 0) = 0`
    + ` AND o.out_date < $2::date + 1 AND coalesce(l.doc_pos, '') <> 'D'),`
    + ` paid AS (SELECT s.out_ag_outid AS bill, s.code, s.out_entrybook AS book, s.out_date::date AS day, s.out_setoff::numeric AS amount FROM |sys.db|outclear s`
    + ` LEFT JOIN |sys.db|ledger l ON l.led_key = s.out_ledid WHERE coalesce(s.out_ag_outid, 0) <> 0 AND s.out_date < $2::date + 1 AND coalesce(l.doc_pos, '') <> 'D')`;
  for (const row of await read(
    `WITH ${BILLS} SELECT b.code,`
    + ` sum(p.amount) FILTER (WHERE p.book IN (4, 6, 19)) AS received,`
    + ` sum(p.amount) FILTER (WHERE p.book = 5) AS discount,`
    + ` sum(p.amount * greatest(p.day - b.day, 0)) FILTER (WHERE p.book IN (4, 6, 19)) AS weighted,`
    + ` sum(p.amount) FILTER (WHERE p.book IN (4, 6, 19) AND b.credit > 0) AS withterm,`
    + ` sum(p.amount) FILTER (WHERE p.book IN (4, 6, 19) AND b.credit > 0 AND p.day - b.day <= b.credit) AS ontime,`
    + ` sum(p.amount * (greatest(p.day - b.day, 0) - b.credit)) FILTER (WHERE p.book IN (4, 6, 19) AND b.credit > 0) AS late`
    + ` FROM bill b JOIN paid p ON p.bill = b.out_key WHERE p.day >= $1::date GROUP BY b.code`, [from, upto])) {
    const party = parties.get(n(row.code));
    if (!party) continue;
    party.discount += n(row.discount);
    party.received = n(row.received);
    if (party.received > 0) party.days = n(row.weighted) / party.received;
    if (n(row.withterm) > 0) { party.onTime = (n(row.ontime) * 100) / n(row.withterm); party.delay = n(row.late) / n(row.withterm); }
  }
  // A receipt whose bill link is missing still pays the party's debt (O/S Clearance counts it): it is put against the oldest bills.
  // It has no bill date, so it does not enter the days taken to pay.
  const loose = new Map<number, number>();
  for (const row of await read(
    `WITH ${BILLS} SELECT p.code, sum(p.amount) AS amount, sum(p.amount) FILTER (WHERE p.day >= $1::date AND p.book IN (4, 6, 19)) AS received,`
    + ` sum(p.amount) FILTER (WHERE p.day >= $1::date AND p.book = 5) AS discount FROM paid p WHERE NOT EXISTS (SELECT 1 FROM bill b WHERE b.out_key = p.bill) GROUP BY p.code`, [from, upto])) {
    const party = parties.get(n(row.code));
    if (!party) continue;
    loose.set(party.code, n(row.amount));
    party.received += n(row.received);
    party.discount += n(row.discount);
  }
  const open = await read(
    `WITH ${BILLS} SELECT b.code, ($2::date - b.day) AS age, b.credit, (b.day >= $1::date) AS current, b.amount,`
    + ` b.amount - coalesce((SELECT sum(p.amount) FROM paid p WHERE p.bill = b.out_key), 0) AS pending FROM bill b ORDER BY b.code, b.day, b.out_key`, [from, upto]);
  // A bill below zero is a credit to the party: it too is put against the oldest bills.
  for (const row of open) if (n(row.pending) < 0) loose.set(n(row.code), (loose.get(n(row.code)) ?? 0) - n(row.pending));
  for (const row of open) {
    const party = parties.get(n(row.code));
    if (!party) continue;
    if (row.current === true || row.current === "t") party.billed += n(row.amount);
    let pending = n(row.pending);
    const spare = loose.get(party.code) ?? 0;
    if (pending > 0 && spare > 0) {
      const used = Math.min(pending, spare);
      pending -= used;
      loose.set(party.code, spare - used);
    }
    if (pending <= 0.5) continue;
    party.pending += pending;
    if (n(row.credit) > 0 && n(row.age) > n(row.credit)) party.overdue += pending;
    party.oldest = Math.max(party.oldest, n(row.age));
  }
  // What is left over after the last bill is money held for the party.
  for (const [code, spare] of loose) if (spare > 0.5) parties.get(code)!.pending -= spare;
  return parties;
}

const net = (p: Party) => p.sales - p.returns;
/** Days the party's money is out: its receipts' average; with no receipt, the age of its oldest pending bill. */
const heldDays = (p: Party) => p.days ?? p.oldest;
const moneyCost = (p: Party) => (Math.max(net(p), 0) * heldDays(p) * INTEREST) / 365;
const gross = (p: Party) => p.costed - p.cost;
/** The part of a party's sales that has a cost rate: discounts and cost of money are charged to that part only. */
const costedShare = (p: Party) => (net(p) > 0 ? Math.min(Math.max(p.costed / net(p), 0), 1) : 0);
const discountShare = (p: Party) => p.discount * costedShare(p);
const moneyShare = (p: Party) => moneyCost(p) * costedShare(p);
const profit = (p: Party) => gross(p) - discountShare(p) - moneyShare(p);
const marginOf = (p: Party) => (p.costed > 0 ? (profit(p) * 100) / p.costed : 0);
/** Below this share of costed sales a party's margin is not judged. */
const ENOUGH_COST = 0.2;
const growth = (p: Party) => (p.lastYear > 0 ? ((net(p) - p.lastYear) * 100) / p.lastYear : null);

function trend(p: Party, history: boolean): string {
  if (p.daysSince !== null && p.daysSince > LOST_DAYS) return "Lost";
  if (!history) return "";
  if (p.lastYear <= 0) return "New";
  const change = growth(p)!;
  return change <= -TREND_PERC ? "Falling" : change >= TREND_PERC ? "Growing" : "Steady";
}

/** 1 to 5 by the party's place among those given (the top fifth gets 5). */
function fifths(parties: readonly Party[], of: (p: Party) => number): Map<number, number> {
  const sorted = [...parties].sort((a, b) => of(b) - of(a));
  return new Map(sorted.map((p, at) => [p.code, 5 - Math.floor((at * 5) / sorted.length)]));
}

/** 1 to 5 by days taken to pay. A party with no receipt is judged on whether it has bills overdue. */
const paymentScore = (p: Party) => (p.days === null ? (p.overdue > 0 ? 1 : 3) : p.days <= 30 ? 5 : p.days <= 45 ? 4 : p.days <= 60 ? 3 : p.days <= 90 ? 2 : 1);

type Scored = { value: number; profit: number; payment: number; total: number; grade: string; action: string };

function scores(active: readonly Party[]): Map<number, Scored> {
  const value = fifths(active, net);
  const judged = active.filter((p) => costedShare(p) >= ENOUGH_COST);
  const earned = fifths(judged, marginOf);
  return new Map(active.map((p) => {
    const s = { value: value.get(p.code)!, profit: earned.get(p.code) ?? 3, payment: paymentScore(p) };
    const total = s.value * WEIGHTS.value + s.profit * WEIGHTS.profit + s.payment * WEIGHTS.payment;
    const grade = total >= 4 ? "A" : total >= 3 ? "B" : total >= 2 ? "C" : "D";
    const action = grade === "A" ? "Protect: priority stock and service"
      : grade === "D" ? "Revise rates or ask for advance"
        : s.payment <= 2 ? "Tighten credit, offer cash discount"
          : s.value <= 2 ? "Sell more products to them"
            : s.profit <= 2 ? "Review rates and discounts" : "Grow to grade A";
    return [p.code, { ...s, total, grade, action }];
  }));
}

const money = (value: number) => value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = (value: number | null) => (value === null ? "" : String(Math.round(value)));
const perc = (value: number | null) => (value === null || !Number.isFinite(value) ? "" : value.toFixed(1));

type Col = ReportOutput["columns"][number];
const text = (key: string, caption: string, width: number, align: "L" | "R" | "C" = "L"): Col => ({ key, caption, width, align, kind: "text", decimals: 0, visible: true });
const num = (key: string, caption: string, width = 110, decimals = 2): Col => ({ key, caption, width, align: "R", kind: "number", decimals, visible: true });
const sum = (list: readonly Party[], of: (p: Party) => number) => list.reduce((total, p) => total + of(p), 0);

type View = { title: string; columns: Col[]; list: Party[]; line: (p: Party) => Record<string, string>; total: (list: Party[]) => Record<string, string> };

function view(tabKey: string, chosen: Party[], all: Party[]): View {
  const name = text("NAME", "PARTY", 280);
  const has = (p: Party) => p.sales !== 0 || p.returns !== 0;
  if (tabKey === "value") {
    const list = chosen.filter((p) => has(p) || p.lastYear > 0).sort((a, b) => net(b) - net(a));
    const firm = sum(all, net);
    // With hardly any billing a year earlier there is nothing to compare: growth and trend stay blank.
    const history = sum(all, (p) => p.lastYear) > firm * 0.05;
    const rank = new Map(all.filter(has).sort((a, b) => net(b) - net(a)).map((p, at) => [p.code, at + 1]));
    return {
      title: "Partywise Business Value",
      columns: [name, num("NET", "NET SALES"), num("RETURNS", "RETURNS / CN"), num("QTY", "QUANTITY"), num("LAST_YEAR", "LAST YEAR"), num("GROWTH", "GROWTH %", 80, 1), num("INVOICES", "INVOICES", 70, 0), num("MONTHS", "MONTHS", 60, 0), text("LAST_BILL", "LAST BILL", 90, "C"), num("SINCE", "DAYS SINCE", 70, 0), num("SHARE", "SHARE %", 70, 1), num("RANK", "RANK", 55, 0), text("TREND", "TREND", 75)],
      list,
      line: (p) => ({ NET: money(net(p)), RETURNS: money(p.returns), QTY: money(p.qty), LAST_YEAR: money(p.lastYear), GROWTH: perc(history ? growth(p) : null), INVOICES: whole(p.invoices), MONTHS: whole(p.months), LAST_BILL: p.lastBill, SINCE: whole(p.daysSince), SHARE: perc(firm ? (net(p) * 100) / firm : null), RANK: whole(rank.get(p.code) ?? null), TREND: trend(p, history) }),
      total: (rows) => ({ NET: money(sum(rows, net)), RETURNS: money(sum(rows, (p) => p.returns)), QTY: money(sum(rows, (p) => p.qty)), LAST_YEAR: money(sum(rows, (p) => p.lastYear)), SHARE: perc(firm ? (sum(rows, net) * 100) / firm : null) }),
    };
  }
  if (tabKey === "profit") {
    const list = chosen.filter(has).sort((a, b) => profit(b) - profit(a));
    const rank = new Map(all.filter(has).sort((a, b) => profit(b) - profit(a)).map((p, at) => [p.code, at + 1]));
    const margin = (earned: number, costed: number) => perc(costed > 0 ? (earned * 100) / costed : null);
    return {
      title: "Partywise Profitability",
      columns: [name, num("NET", "NET SALES"), num("COSTED", "SALES WITH COST"), num("SHARE", "COSTED %", 70, 1), num("COST", "COST OF GOODS"), num("GROSS", "GROSS PROFIT"), num("DISCOUNT", "DISCOUNT / SCHEME"), num("MONEY", "COST OF MONEY"), num("PROFIT", "NET PROFIT"), num("MARGIN", "MARGIN %", 75, 1), num("RANK", "RANK", 55, 0)],
      list,
      line: (p) => ({ NET: money(net(p)), COSTED: money(p.costed), SHARE: perc(costedShare(p) * 100), COST: money(p.cost), GROSS: money(gross(p)), DISCOUNT: money(discountShare(p)), MONEY: money(moneyShare(p)), PROFIT: money(profit(p)), MARGIN: margin(profit(p), p.costed), RANK: whole(rank.get(p.code) ?? null) }),
      total: (rows) => ({ NET: money(sum(rows, net)), COSTED: money(sum(rows, (p) => p.costed)), COST: money(sum(rows, (p) => p.cost)), GROSS: money(sum(rows, gross)), DISCOUNT: money(sum(rows, discountShare)), MONEY: money(sum(rows, moneyShare)), PROFIT: money(sum(rows, profit)), MARGIN: margin(sum(rows, profit), sum(rows, (p) => p.costed)) }),
    };
  }
  if (tabKey === "payment") {
    const list = chosen.filter((p) => p.billed !== 0 || p.received !== 0 || Math.abs(p.pending) > 0.5).sort((a, b) => b.overdue - a.overdue || b.pending - a.pending);
    return {
      title: "Partywise Payment Behaviour",
      columns: [name, num("BILLED", "BILLED"), num("RECEIVED", "RECEIVED"), num("DAYS", "AVG DAYS TO PAY", 85, 0), num("CREDIT", "CREDIT DAYS", 70, 0), num("DELAY", "DELAY DAYS", 70, 0), num("ONTIME", "ON TIME %", 75, 1), num("PENDING", "PENDING"), num("OVERDUE", "OVERDUE"), num("OLDEST", "OLDEST BILL DAYS", 80, 0)],
      list,
      line: (p) => ({ BILLED: money(p.billed), RECEIVED: money(p.received), DAYS: whole(p.days), CREDIT: p.creditDays ? whole(p.creditDays) : "", DELAY: whole(p.delay), ONTIME: perc(p.onTime), PENDING: money(p.pending), OVERDUE: money(p.overdue), OLDEST: p.pending > 0 ? whole(p.oldest) : "" }),
      total: (rows) => {
        const received = sum(rows, (p) => p.received);
        return { BILLED: money(sum(rows, (p) => p.billed)), RECEIVED: money(received), DAYS: whole(received ? sum(rows, (p) => (p.days ?? 0) * p.received) / received : null), PENDING: money(sum(rows, (p) => p.pending)), OVERDUE: money(sum(rows, (p) => p.overdue)) };
      },
    };
  }
  const scored = scores(all.filter(has));
  const list = chosen.filter(has).sort((a, b) => scored.get(b.code)!.total - scored.get(a.code)!.total || net(b) - net(a));
  return {
    title: "Party Scorecard",
    columns: [name, num("NET", "NET SALES"), num("PROFIT", "NET PROFIT"), num("MARGIN", "MARGIN %", 75, 1), num("DAYS", "AVG DAYS TO PAY", 85, 0), num("VALUE_SCORE", "VALUE SCORE", 70, 0), num("PROFIT_SCORE", "PROFIT SCORE", 70, 0), num("PAY_SCORE", "PAYMENT SCORE", 80, 0), num("TOTAL", "TOTAL", 60, 2), text("GRADE", "GRADE", 55, "C"), text("ACTION", "SUGGESTED ACTION", 260)],
    list,
    line: (p) => {
      const s = scored.get(p.code)!;
      return { NET: money(net(p)), PROFIT: money(profit(p)), MARGIN: perc(p.costed > 0 ? marginOf(p) : null), DAYS: whole(p.days), VALUE_SCORE: whole(s.value), PROFIT_SCORE: whole(s.profit), PAY_SCORE: whole(s.payment), TOTAL: s.total.toFixed(2), GRADE: s.grade, ACTION: s.action };
    },
    total: (rows) => ({ NET: money(sum(rows, net)), PROFIT: money(sum(rows, profit)) }),
  };
}

/** One tab for the chosen parties (account codes). */
export async function runPartyTab(loader: Loader, tabKey: string, codes: readonly number[], from: string, upto: string, checks: Readonly<Record<string, boolean>>): Promise<ReportOutput> {
  const started = Date.now();
  const lastRate = Boolean(checks.CHK_LASTRATE);
  const parties = await figures(loader, from, upto, lastRate);
  const wanted = new Set(codes);
  const all = [...parties.values()];
  const shown = view(tabKey, all.filter((p) => wanted.has(p.code)), all);
  const rows: ReportOutput["rows"][number][] = shown.list.map((p) => ({ kind: "data", level: -2, rowType: "LED", ledKey: 0, processKey: 0, acCode: p.code, values: { NAME: p.name, ...shown.line(p) } }));
  if (rows.length > 0) rows.push({ kind: "total", level: -1, rowType: "", ledKey: 0, processKey: 0, values: { NAME: "* Final Total : ", ...shown.total(shown.list) } });
  const listed = shown.list;
  const covered = sum(listed, (p) => p.costed);
  const sold = sum(listed, net);
  const cost = `Cost: ${lastRate ? "last" : "average"} purchase rate, else opening rate. ${sold > 0 ? Math.round((covered * 100) / sold) : 0}% of sales have a cost; profit is for that part. Cost of money: ${INTEREST * 100}% a year.`;
  return {
    reportKey: 0,
    title: shown.title,
    dateLine: `From ${from} To ${upto}`,
    selectionLine: tabKey === "profit" || tabKey === "score" ? cost : "",
    columns: shown.columns,
    rows,
    groups: [],
    records: shown.list.length,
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
