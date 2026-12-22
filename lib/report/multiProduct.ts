import type { Loader } from "../master-program/load";
import { loadReport } from "./setup";
import { runReport } from "./reportCombine";
import { multiSelection } from "./multiAccount";
import { addStockLedgerExtras } from "./multiStock";
import type { MultiSubject, Tab } from "./multiAccount";
import type { ReportOutput } from "./types";

/**
 * Productwise Multi Reports: the multi screen's tabs for chosen products or product addon values.
 * As in the Accountwise screen, every tab is the ordinary report (runReport) with its selection filled
 * from the subject, so the figures are the ones the stand-alone report gives.
 */

export const MULTI_PRODUCT_REPORT = "REPORT_MULTI_PRODUCTWISE";

/** The seven tabs, in the order the screen offers them. */
export const MULTI_PRODUCT_TABS: readonly Tab[] = [
  { key: "stockledger", label: "Stock Ledger", reportName: "REPORT_STOCK", format: null, firstCombo: "1" },
  { key: "summary", label: "Product Summary", reportName: "REPORT_STOCK_SUMMARY", format: null },
  { key: "movement", label: "Stock Movement", reportName: "REPORT_STOCK_MOVEMENT", format: null },
  { key: "clearance", label: "Stock Clearance", reportName: "REPORT_STOCK_CLEARANCE", format: null, asOn: true },
  { key: "monthlystock", label: "Monthly Closing", reportName: "REPORT_MONTHLY_CLOSING_STOCK", format: null },
  { key: "functional", label: "Functional", reportName: "REPORT_NON_FUNCTION", format: null, firstCombo: "2" },
  { key: "fast", label: "Fast / Slow Moving", reportName: "REPORT_FAST_MOVING_ITEM", format: null },
];

export async function runMultiProductTab(loader: Loader, tab: Tab, subject: MultiSubject, from: string, upto: string, checks: Readonly<Record<string, boolean>>): Promise<ReportOutput> {
  if (subject.keys.length === 0) throw new Error("Choose at least one product or addon value");
  // Stock Clearance names its factor column option differently; the ageing option is its alone (the Stock report has another one of that name).
  const { CHK_AGECOL: ageing, ...rest } = checks;
  const options = { ...rest, ...(tab.key === "functional" ? { CHK_CLOSING: true } : {}), ...(tab.key === "clearance" && "CHK_FACTOR" in checks ? { CHK_FACTCOL: checks.CHK_FACTOR } : {}), ...(tab.key === "clearance" && ageing !== undefined ? { CHK_AGECOL: ageing } : {}) };
  // The Functional report has no Product group: ticked products go to it as their keys.
  if (tab.key === "functional" && subject.group === "Product Code") {
    return runReport(loader, tab.reportName, { firstCombo: tab.firstCombo!, from, upto, groups: [], ticks: {}, choices: {}, columns: [], texts: {}, checks: options, multi: true, productKeys: subject.keys.map(Number) });
  }
  // Stock Clearance takes ticked products only: an addon subject is turned into the products that carry its values.
  if (tab.key === "clearance" && subject.group !== "Product Code") subject = await productsOf(loader, subject);
  // Stock Ledger, Product Summary and Stock Clearance insist on the Product group: an addon subject lists all its products under it.
  const byProduct = subject.group !== "Product Code" && ["stockledger", "summary", "clearance"].includes(tab.key);
  const { selection } = await multiSelection(loader, byProduct ? { ...tab, groupsAfter: ["Product Code"] } : tab, subject, from, upto, tab.firstCombo ?? "", options);
  if (byProduct) delete (selection.ticks as Record<string, unknown>).C1HelpProduct;
  const output = await runReport(loader, tab.reportName, tab.key === "functional" ? { ...selection, productKeys: [] } : selection);
  const extras = { description: checks.CHK_PRODDESC === true, days: checks.CHK_DAYSCOL === true, values: checks.CHK_SALEPURCHVAL === true, upto };
  return tab.key === "stockledger" && (extras.description || extras.days || extras.values) ? addStockLedgerExtras(loader, output, extras) : output;
}


/** The products that carry the addon values of a subject (addon_data's key column of the field). */
async function productsOf(loader: Loader, subject: MultiSubject): Promise<MultiSubject> {
  const def = await loadReport(loader, "REPORT_STOCK_SUMMARY", "");
  const item = def.controls.find((control) => control.name === "lbchk_Group")?.items.find((entry) => entry.text.trim() === subject.group.trim());
  const column = item?.extra[1].trim().replace(/ /g, "_") ?? "";
  if (!/^[A-Za-z0-9_]+$/.test(column)) throw new Error(`Addon ${subject.group} has an invalid field name`);
  const values = subject.keys.map((key) => Number(key.split("|")[1])).filter((key) => Number.isFinite(key));
  const rows = values.length === 0 ? [] : (await loader.readTable(`SELECT DISTINCT prod_id FROM |sys.db|addon_data WHERE key_${column.toLowerCase()} IN (${values.join(",")}) AND prod_id > 0`)) ?? [];
  const keys = rows.map((row) => String((row as Record<string, unknown>).prod_id));
  if (keys.length === 0) throw new Error("No product carries the chosen addon values");
  return { group: "Product Code", keys };
}
