import type { Loader } from "../master-program/load";
import { loadReport } from "./setup";
import { runReport } from "./reportCombine";
import { functionalAccounts } from "./multiFunctional";
import type { AddonColumn } from "./multiFunctional";
import { ALL_BOOKS } from "./allBooks";
import { summariseByBook } from "./multiBookSummary";
import { groupMonthlyByAddon, monthlyWidths } from "./multiMonthly";
import { MULTI_PRODUCT_REPORT, MULTI_PRODUCT_TABS, runMultiProductTab } from "./multiProduct";
import { PARTY_GROWTH_REPORT, PARTY_TABS, runPartyTab } from "./partyGrowth";
import type { ControlItem, HelpGrid, ReportDefinition, ReportOutput, ReportSelection } from "./types";

/**
 * Accountwise Multi Reports: one screen that runs several of the standard reports for the same
 * party (or addon values) and period, each in its own tab. It is a mode of the one report program:
 * every tab is the ordinary report (runReport) with its selection filled from the subject, so the
 * figures are the ones the stand-alone report gives.
 */

export const MULTI_REPORT = "REPORT_MULTI_ACCOUNTWISE";

export type Tab = Readonly<{
  /** The first combo's value the tab runs with (the product tabs: Stock's LEDGER, Functional's PRODUCT). */
  firstCombo?: string;
  key: string;
  label: string;
  reportName: string;
  /** The format the tab chooses in the report's own Format list (null: the list's first item). */
  format: string | null;
  /** The report takes a single "as on" date: the period's end. */
  asOn?: boolean;
  /** Groups after the subject's own (the ledger's per-party / per-book breaks). */
  groupsAfter?: readonly string[];
  /** The report cannot group by an addon: an addon subject is turned into the parties that carry those values. */
  viaAccounts?: boolean;
  /** The report has no Schedule group: a Schedule selection is turned into the parties under those schedules. */
  viaSchedule?: boolean;
  /** The Ledger rolled up by the book of each entry (multiBookSummary.ts). */
  bookSummary?: boolean;
}>;

/** The tabs, in the order the screen offers them. */
export const MULTI_TABS: readonly Tab[] = [
  { key: "daybook", label: "Day Book", reportName: "REPORT_DAYBOOK", format: null },
  { key: "register", label: "Register", reportName: "REPORT_REGISTER", format: null, viaSchedule: true },
  { key: "ledger", label: "Ledger", reportName: "REPORT_LEDGER", format: null, groupsAfter: ["Account"] },
  { key: "age", label: "Age O/S", reportName: "REPORT_OUTSTANDING_AGEWISE", format: null, asOn: true, groupsAfter: ["Account"], viaSchedule: true },
  { key: "clearance", label: "O/S Clearance", reportName: "REPORT_OUTSTANDING_CLEARANCE", format: null, asOn: true, groupsAfter: ["Account"], viaSchedule: true },
  // Its own query (multiFunctional.ts), not a run of the report named here.
  { key: "functional", label: "Functional", reportName: "REPORT_NON_FUNCTION", format: null },
  { key: "book", label: "Book Summary", reportName: "REPORT_LEDGER", format: null, groupsAfter: ["Account"], bookSummary: true },
  { key: "monthly", label: "Monthly Balance", reportName: "REPORT_TRIAL_BALANCE", format: "Month", viaAccounts: true },
];

/** What the report is about: the keys ticked in the help of one Group item of the Ledger (Account, Book, Schedule, or an addon field; an addon's keys are fiel_key|sub_code). */
export type MultiSubject = Readonly<{ group: string; keys: readonly string[] }>;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function groupItem(def: ReportDefinition, name: string): ControlItem {
  const item = def.controls.find((control) => control.name === "lbchk_Group")?.items.find((entry) => same(entry.text, name));
  if (!item) throw new Error(`${def.head || def.name} cannot be run for a ${name} selection; choose Account or an addon`);
  return item;
}

/** The selection one tab runs: the subject (and the tab's own groups) ticked, the format chosen, dates and the first combo set. */
export async function multiSelection(loader: Loader, tab: Tab, subject: MultiSubject, from: string, upto: string, firstChoice = "", checks: Readonly<Record<string, boolean>> = {}): Promise<{ selection: ReportSelection; definition: ReportDefinition }> {
  const def = await loadReport(loader, tab.reportName, "");
  const subjectName = subject.group;
  const names = [subjectName, ...(tab.groupsAfter ?? [])].filter((name, index, list) => list.findIndex((other) => same(other, name)) === index);
  const items = names.map((name) => groupItem(def, name));
  const ticks: Record<string, string[]> = {};
  const subjectItem = items[0];
  const subjectHelp = def.helps.find((grid) => grid.grid === subjectItem.showControls);
  if (!subjectHelp) throw new Error(`${def.head || def.name} has no list for ${subjectName}`);
  ticks[subjectHelp.grid] = subject.keys.map(String);
  // A group after the subject (the ledger's per-party break, the book break) lists everything: all its rows are ticked.
  for (const item of items.slice(1)) {
    const help = def.helps.find((grid) => grid.grid === item.showControls);
    if (help && !ticks[help.grid]) ticks[help.grid] = help.rows.map((row) => String(row[help.keyColumn] ?? "")).filter((key) => key !== "");
  }
  const choices: Record<string, string> = {};
  if (tab.format) {
    const format = def.controls.find((control) => control.name === "lBox_Formating")?.items.find((item) => same(item.text, tab.format!));
    if (format) choices.lBox_Formating = `${format.controlValKey}|${format.value}`;
  }
  // The Trial Balance asks for a book: the party's own, else the Debtors ledger. Other reports take ALL (or their first choice).
  let book = "2";
  if (subject.group === "Account" && subject.keys.length > 0) {
    const row = (await loader.readTable(`SELECT book FROM |sys.db|account WHERE code = $1`, [Number(subject.keys[0])]))?.[0];
    const found = Number(row ? (row as Record<string, unknown>).book : 0);
    if (found > 0) book = String(found);
  }
  const first = def.firstCombo.visible
    ? (def.firstCombo.options.find((option) => option.value === firstChoice) ?? def.firstCombo.options.find((option) => option.value === book && same(def.firstCombo.label, "BOOK")) ?? def.firstCombo.options.find((option) => same(option.text, "ALL")) ?? def.firstCombo.options[0])
    : undefined;
  const selection: ReportSelection = {
    firstCombo: first?.value ?? "",
    from: tab.asOn ? upto : from,
    upto,
    groups: items.map((item) => `${item.controlValKey}|${item.value}`),
    ticks,
    choices,
    columns: [],
    texts: {},
    // The first screen's Report Options (Run Date, Show Narration, Cheque No., Show Default Slabs) go to the tab's option of the same name.
    checks: Object.fromEntries(def.checkboxes.filter((check) => check.name in checks).map((check) => [check.name, checks[check.name]])),
  };
  return { selection: { ...selection, multi: true }, definition: def };
}

export async function runMultiTab(loader: Loader, tabKey: string, subject: MultiSubject, from: string, upto: string, firstChoice = "", checks: Readonly<Record<string, boolean>> = {}): Promise<ReportOutput> {
  const tab = MULTI_TABS.find((entry) => entry.key === tabKey);
  if (!tab) throw new Error(`Unknown tab ${tabKey}`);
  if (subject.keys.length === 0) throw new Error("Choose at least one party or addon value");
  if (tab.key === "functional") return functionalAccounts(loader, await functionalCodes(loader, subject), from, upto, await addonColumn(loader, subject));
  // The Day Book (every cash / bank book) and the Register (every invoice book) are those programs' own ALL BOOKS choice.
  if ((tab.key === "daybook" || tab.key === "register") && firstChoice === "") firstChoice = ALL_BOOKS;
  // A Book selection (SALE ...) for the Register, which has no Book group: every party, in every register book of the chosen book types (SALE and SALE - Direct).
  let bookTypes: number[] | undefined;
  if (tab.key === "register" && same(subject.group, "Book")) {
    bookTypes = subject.keys.map(Number).filter((key) => Number.isFinite(key));
    const help = (await loadReport(loader, tab.reportName, "")).helps.find((grid) => grid.grid === "C1HelpAccount");
    if (!help) throw new Error("The Register has no Account list");
    subject = { group: "Account", keys: help.rows.map((row) => String(row[help.keyColumn] ?? "")).filter((key) => key !== "") };
  }
  const { selection } = await multiSelection(loader, tab, (tab.viaAccounts || tab.viaSchedule) && (same(subject.group, "Schedule") || (tab.viaAccounts && (await isAddon(loader, subject.group)))) ? await accountsOf(loader, subject) : subject, from, upto, firstChoice, checks);
  const output = await runReport(loader, tab.reportName, bookTypes ? { ...selection, bookTypes } : selection);
  if (tab.bookSummary) return summariseByBook(loader, output);
  if (tab.key === "monthly") {
    const schedule = same(subject.group, "Schedule");
    const addon = tab.viaAccounts && !schedule && (await isAddon(loader, subject.group));
    const groups = schedule ? await scheduleGroups(loader, subject) : addon ? await addonGroups(loader, subject) : null;
    return monthlyWidths(groups ? await groupMonthlyByAddon(loader, output, subject.group, groups) : output);
  }
  return output;
}

/** The accounts of the Functional tab's subject: the ticked ones, those under the schedules or addon values, or those of the ticked books. */
async function functionalCodes(loader: Loader, subject: MultiSubject): Promise<number[]> {
  if (same(subject.group, "Book")) {
    const books = subject.keys.map(Number).filter((key) => Number.isFinite(key));
    const rows = (await loader.readTable(`SELECT code FROM |sys.db|account WHERE book = ANY($1::int[]) AND a_pos <> 'D'`, [books])) ?? [];
    return rows.map((row) => Number((row as Record<string, unknown>).code));
  }
  const accounts = same(subject.group, "Account") ? subject : await accountsOf(loader, subject);
  return accounts.keys.map(Number).filter((key) => Number.isFinite(key));
}

/** The Functional tab's last column for an addon subject: each party's value among the ticked ones. */
async function addonColumn(loader: Loader, subject: MultiSubject): Promise<AddonColumn | undefined> {
  if (["Account", "Book", "Schedule"].some((group) => same(subject.group, group)) || !(await isAddon(loader, subject.group))) return undefined;
  const values = new Map<number, string>();
  for (const group of await addonGroups(loader, subject)) for (const code of group.codes) values.set(code, group.name);
  return { caption: subject.group, values };
}

/** Each ticked value of an addon subject with the parties that carry it. */
async function addonGroups(loader: Loader, subject: MultiSubject): Promise<{ name: string; codes: number[] }[]> {
  const def = await loadReport(loader, "REPORT_LEDGER", "");
  const item = groupItem(def, subject.group);
  const column = item.extra[1].trim().replace(/ /g, "_");
  if (!/^[A-Za-z0-9_]+$/.test(column)) throw new Error(`Addon ${item.text} has an invalid field name`);
  const help = def.helps.find((grid) => grid.grid === item.showControls);
  const groups: { name: string; codes: number[] }[] = [];
  for (const key of subject.keys) {
    const sub = Number(key.split("|")[1]);
    if (!Number.isFinite(sub)) continue;
    const name = String(help?.rows.find((row) => Number(row.sub_code) === sub && (row.fiel_key === undefined || String(row.fiel_key) === key.split("|")[0]))?.sub_name ?? sub);
    const rows = (await loader.readTable(`SELECT DISTINCT code FROM |sys.db|addon_data WHERE key_${column.toLowerCase()} = $1`, [sub])) ?? [];
    groups.push({ name: name.trim(), codes: rows.map((row) => Number((row as Record<string, unknown>).code)).filter((code) => Number.isFinite(code)) });
  }
  return groups;
}

/** The parties that carry the addon values of a subject (addon_data's key column of the field). */
async function isAddon(loader: Loader, group: string): Promise<boolean> {
  return groupItem(await loadReport(loader, "REPORT_LEDGER", ""), group).showControls === "C1HelpAddon";
}

/** Each ticked schedule with the parties under it (account.bs_id). */
async function scheduleGroups(loader: Loader, subject: MultiSubject): Promise<{ name: string; codes: number[] }[]> {
  const keys = subject.keys.map(Number).filter((key) => Number.isFinite(key));
  const rows = keys.length === 0 ? [] : (await loader.readTable(`SELECT a.code, b.bs_key, BTRIM(b.bs_desc) AS name FROM |sys.db|account a JOIN |sys.db|balsheet b ON b.bs_key = a.bs_id WHERE a.bs_id = ANY($1::int[])`, [keys])) ?? [];
  const groups = new Map<number, { name: string; codes: number[] }>();
  for (const row of rows as Record<string, unknown>[]) {
    const key = Number(row.bs_key);
    const group = groups.get(key) ?? { name: String(row.name ?? key), codes: [] };
    group.codes.push(Number(row.code));
    groups.set(key, group);
  }
  return [...groups.values()];
}

async function accountsOf(loader: Loader, subject: MultiSubject): Promise<MultiSubject> {
  if (same(subject.group, "Schedule")) {
    const codes = (await scheduleGroups(loader, subject)).flatMap((group) => group.codes);
    if (codes.length === 0) throw new Error("No party is under the chosen schedules");
    return { group: "Account", keys: codes.map(String) };
  }
  const def = await loadReport(loader, "REPORT_LEDGER", "");
  const item = groupItem(def, subject.group);
  const column = item.extra[1].trim().replace(/ /g, "_");
  if (!/^[A-Za-z0-9_]+$/.test(column)) throw new Error(`Addon ${item.text} has an invalid field name`);
  const keys = subject.keys.map((key) => Number(key.split("|")[1])).filter((key) => Number.isFinite(key));
  if (keys.length === 0) throw new Error("Choose at least one addon value");
  const rows = (await loader.readTable(`SELECT DISTINCT code FROM |sys.db|addon_data WHERE key_${column.toLowerCase()} IN (${keys.join(",")})`)) ?? [];
  const codes = rows.map((row) => String((row as Record<string, unknown>).code)).filter((code) => code !== "" && code !== "null");
  if (codes.length === 0) throw new Error("No party carries the chosen addon values");
  return { group: "Account", keys: codes };
}

/** The multi screens of the report program (each a definition of its own in the setup tables). */
export const isMultiReport = (name: string) => name === MULTI_REPORT || name === MULTI_PRODUCT_REPORT || name === PARTY_GROWTH_REPORT;

/** The tab a Filter-list item of the first screen stands for. */
export const multiTabOf = (text: string) => [...MULTI_TABS, ...MULTI_PRODUCT_TABS, ...PARTY_TABS].find((tab) => same(tab.label, text));

/** Runs one tab from the first screen's own selection (its single ticked Group item and the grid ticks, the dates, Run Date Require). */
export async function runMultiFromSelection(loader: Loader, reportName: string, tabText: string, shortName: string, selection: ReportSelection): Promise<ReportOutput> {
  const tab = multiTabOf(tabText);
  if (!tab) throw new Error(`Unknown report ${tabText}`);
  const def = await loadReport(loader, reportName, shortName);
  const product = reportName === MULTI_PRODUCT_REPORT;
  const items = def.controls.find((control) => control.name === "lbchk_Group")?.items ?? [];
  const item = items.find((entry) => selection.groups.includes(`${entry.controlValKey}|${entry.value}`));
  if (!item) throw new Error(product ? "Tick Product or an addon in the Group list" : "Tick one of Account, Book, Schedule or an addon in the Group list");
  const keys = selection.ticks[item.showControls] ?? [];
  if (keys.length === 0) throw new Error(`Tick at least one ${item.text} in the grid`);
  if (product) return runMultiProductTab(loader, tab, { group: item.text, keys }, selection.from, selection.upto, selection.checks);
  if (reportName === PARTY_GROWTH_REPORT) return runPartyTab(loader, tab.key, await functionalCodes(loader, { group: item.text, keys }), selection.from, selection.upto, selection.checks);
  return runMultiTab(loader, tab.key, { group: item.text, keys }, selection.from, selection.upto, "", selection.checks);
}


