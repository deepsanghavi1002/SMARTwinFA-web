/**
 * Planning figures of a cash, discount or bank account (pure calculation, no database; the
 * reading is library.readCashPlanning). Kept apart so it can be tested on its own.
 */

/** What the planning cards show for a cash, discount or bank account as of the report's Upto date. */
export type CashPlanning = Readonly<{
  account: string;
  book: number;
  asOf: string;
  opening: number;
  receipts: number;
  payments: number;
  closing: number;
  /** Payments per day over the last `windowDays` days (30), or, when none were paid in them, over the year so far. */
  averageDailyPayment: number;
  windowDays: number;
  /** Whole days the closing balance covers at that rate; null when there is no cash (overdrawn) or nothing is being paid out. */
  daysOfCash: number | null;
  /** The account master's limit (a bank CC's); 0 when none is set. */
  limit: number;
  /** What is drawn on a limit (an overdrawn balance) and what is left of it. */
  utilised: number;
  available: number;
  utilisation: number;
  /** Entries to accounts named "Interest ..." (not TDS / TCS) from the report's From to Upto date. */
  interest: number;
  months: readonly Readonly<{ month: string; receipts: number; payments: number; closing: number }>[];
}>;

/** The planning figures from the year's opening, each month's receipts and payments, and the last days' payments. */
export function planCash(input: Readonly<{
  account: string; book: number; asOf: string; opening: number; months: readonly { month: string; receipts: number; payments: number }[];
  recentPayments: number; windowDays: number; limit: number; interest: number;
}>): CashPlanning {
  let running = input.opening;
  const months = input.months.map((item) => { running = Math.round((running + item.receipts - item.payments) * 100) / 100; return { ...item, closing: running }; });
  const receipts = input.months.reduce((sum, item) => sum + item.receipts, 0);
  const payments = input.months.reduce((sum, item) => sum + item.payments, 0);
  const closing = Math.round((input.opening + receipts - payments) * 100) / 100;
  const average = input.windowDays > 0 ? input.recentPayments / input.windowDays : 0;
  const utilised = closing < 0 ? -closing : 0;
  const limit = input.limit > 0 ? input.limit : 0;
  return {
    account: input.account, book: input.book, asOf: input.asOf, opening: input.opening, receipts, payments, closing,
    averageDailyPayment: Math.round(average * 100) / 100, windowDays: input.windowDays,
    daysOfCash: closing > 0 && average > 0 ? Math.floor(closing / average) : null,
    limit, utilised, available: limit > 0 ? Math.round((limit - utilised) * 100) / 100 : 0, utilisation: limit > 0 ? utilised / limit : 0,
    interest: input.interest, months,
  };
}

/** The months the dates touch, a part month counting as a whole one. */
export function monthsInPeriod(from: Date, upto: Date): number {
  return Math.max(0, (upto.getFullYear() - from.getFullYear()) * 12 + upto.getMonth() - from.getMonth() + 1);
}

/** The yearly budget's share for the months: a twelfth of it for each. */
/** The months the dates touch, in order, each as "yyyy-mm" with its heading ("APR_26"). */
export function monthsList(from: Date, upto: Date): { key: string; name: string; start: Date }[] {
  const names = ["APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC", "JAN", "FEB", "MAR"];
  return Array.from({ length: monthsInPeriod(from, upto) }, (_, at) => {
    const start = new Date(from.getFullYear(), from.getMonth() + at, 1);
    const month = start.getMonth();
    return { key: `${start.getFullYear()}-${String(month + 1).padStart(2, "0")}`, name: `${names[(month + 9) % 12]}_${String(start.getFullYear() % 100).padStart(2, "0")}`, start };
  });
}

/** How far a month's figure is above (+) or below (-) its budget, as a percentage; null when there is no budget. */
export function deviationPercent(actual: number, budget: number): number | null {
  return budget > 0 ? Math.round((actual - budget) / budget * 10000) / 100 : null;
}

export function periodBudget(yearly: number, months: number): number {
  return Math.round((yearly * months * 100) / 12) / 100;
}

/** One account's budget for the report's months (from the account master's yearly one) against what it did in those dates. */
export type BudgetUse = Readonly<{
  code: number;
  name: string;
  /** 2 debtors (sales books), 3 creditors (purchase books). */
  book: number;
  /** The yearly budget, and the months of it that `budget` covers. */
  yearly?: number;
  months?: number;
  budget: number;
  actual: number;
  /** Actual less budget (negative: still to use). */
  variance: number;
  /** Actual as a share of the budget (1 = used up, above 1 = over). */
  used: number;
}>;

export function budgetUse(input: Readonly<{ code: number; name: string; book: number; yearly?: number; months?: number; budget: number; actual: number }>): BudgetUse {
  const budget = Math.round(input.budget * 100) / 100;
  const actual = Math.round(input.actual * 100) / 100;
  return { ...input, budget, actual, variance: Math.round((actual - budget) * 100) / 100, used: budget === 0 ? 0 : actual / budget };
}
