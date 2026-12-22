import { fastHelpSql, invoiceHelpSql, spaceConcatSql } from "./helpSql";
import { Loader } from "../master-program/load";
import { securityRead, securityWrite, toInt, toText } from "../master-program/legacy";
import { readRights, SETUP_SCHEMA, SYSTEM_SCHEMA } from "../master-program/session";
import type { MasterSession } from "../master-program/session";
import { blankCoalesceAsText } from "../master-program/sql";
import { desktopDate } from "./formula";
import { againstBooksOf, registerSlabBook } from "./registerBooks";
import { ALL_BOOKS, ALL_BOOKS_TEXT } from "./allBooks";
import { DAYBOOK_REPORT_KEY } from "./dayBook";
import { REGISTER_REPORT_KEY } from "./register";
import { literal, setBooksValueInString, setupSelect } from "./sqlText";

export { setBooksValueInString, setupSelect };
import type { ControlItem, HelpColumn, HelpGrid, ReportCheckbox, ReportControl, ReportDefinition, RuntimeControl } from "./types";

/**
 * Report_Combine_Load: everything the selection tab shows, read from setup. The desktop reads the
 * same rows from the tables it cached at login (Z_LoginScreen: report_properties, report_control,
 * report_controlval, report_checkbox where chk_active, report_outputcol, fix_columns,
 * help_properties, runtime_controls), and fills its lists through SP_FILL_RPT_CONTROL and its help
 * grids through SP_SMART_HELP; both are ported here (fillControl, smartHelp) rather than called,
 * because their PostgreSQL copies write tables into smart_setup.
 */

type Row = Record<string, unknown>;
const field = Loader.field;
const text = (row: Row | undefined, name: string) => toText(field(row, name));
const flag = (row: Row | undefined, name: string) => {
  const value = field(row, name);
  return value === true || ["1", "true", "y"].includes(toText(value).toLowerCase());
};

/** Reports whose output is ported (their SP_REPORT_STANDARD branch and Report_Combine's handling of it). */
export const PORTED_REPORTS: ReadonlySet<number> = new Set([59, 60, 61, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 19, 20, 25, 49, 76, 121, 124, 159, 297, 298, 14, 27, 35, 280, 103, 26, 150, 148, 149, 210, 212, 221, 222, 227, 228, 230, 231, 244, 248, 254, 299, 147, 78, 285, 65, 301, 316, 51, 153, 154, 168, 160, 216, 161, 122, 169, 171, 172, 174, 175, 177, 187, 188, 302, 189, 198, 199, 200, 203, 170, 207, 208, 209, 115, 178, 136, 116, 117, 118, 104, 105, 106, 125, 133, 138, 157, 176, 267, 279, 281, 264, 151, 163, 282, 292, 31, 126, 132, 15, 16, 17, 18, 21, 22, 29, 23, 24, 32, 42, 93, 109, 119, 120, 112, 135, 152, 156, 162, 211, 232, 255, 143, 30, 127, 129, 130, 131, 258, 284, 158, 98, 50, 111, 67, 303, 304, 305]);

/** The help grid each help id fills, when report_controlval does not name one (UNKNOWN_HELP_GRID). */
const KEY_COLUMN: Readonly<Record<string, string>> = {
  C1HelpAccount: "code",
  C1HelpBook: "book_key",
  C1HelpSchedule: "bs_key",
  C1HelpAddon: "sub_code",
  C1HelpProduct: "prod_key",
  C1HelpProductGroup: "idopt_key",
};




/** smart_setup.report_properties for one report_name. */
export async function readReportProperties(loader: Loader, reportName: string): Promise<Row> {
  const row = (await loader.readTable(`SELECT * FROM ${SETUP_SCHEMA}.report_properties WHERE BTRIM(report_name) = $1`, [reportName]))?.[0];
  if (!row) throw new Error(`Report ${reportName} is not set up (smart_setup.report_properties)`);
  return row;
}

/**
 * Budget (42), web only, kept here and not in the setup database:
 *  - a second format beside the setup's NONE (report_controlval 358): the chosen accounts month by month against a twelfth of their
 *    yearly budget;
 *  - a third first-combo choice beside the debtors and creditors: EXPENSE, the general ledger (book 1) accounts of the Trading, Profit &
 *    Loss, Appropriation and Income & Expense schedules (Balance Sheet codes 01 to 04; 08 and 09, assets and liabilities, are left out).
 */
export const BUDGET_MONTH_FORMAT = { controlValKey: -42001, text: "Month Wise", spId: "MONTH_WISE" } as const;
export const BUDGET_EXPENSE_CHOICE = { text: "EXPENSE", book: 1 } as const;
export const BUDGET_EXPENSE_SCHEDULES = "('01', '02', '03', '04')";
export const BUDGET_FIRST_LABEL = "Budget For";

/**
 * SP_FILL_RPT_CONTROL: a control's items from report_controlval (display_order), and which help
 * grids its items fill. A fixed item (F) gets VALUE_COL -1, -2 ...; a query item (Q) runs its
 * query_table query, whose columns are taken by position (CON_VAL, DISPLAY_COL, VALUE_COL, EXTRA_1-5).
 */
export async function fillControl(loader: Loader, reportKey: number, controlKey: number): Promise<{ items: ControlItem[]; helps: { helpId: string; grid: string; frozen: number }[] }> {
  const { session } = loader;
  const values = await loader.readTable(
    `SELECT rep_controlval_key, display_type, display_fixvalue, display_query, display_help, display_help_query, visible_controls_lst
       FROM ${SETUP_SCHEMA}.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = $2 ORDER BY display_order`,
    [reportKey, controlKey],
  ) ?? [];
  const items: ControlItem[] = [];
  const helps: { helpId: string; grid: string; frozen: number }[] = [];
  let counter = -1;
  for (const value of values) {
    const key = toInt(field(value, "rep_controlval_key"));
    const type = text(value, "display_type").toUpperCase();
    if (type === "F") {
      items.push({ controlValKey: key, text: text(value, "display_fixvalue"), value: String(counter), extra: ["", "", "", "", ""], showControls: text(value, "visible_controls_lst") });
      counter -= 1;
    } else if (type === "Q" && text(value, "display_query") !== "") {
      const query = toText(field((await loader.readTable(`SELECT query_string FROM ${SETUP_SCHEMA}.query_table WHERE query_prog_id = $1`, [text(value, "display_query")]))?.[0], "query_string"));
      if (query !== "") {
        const sql = literal(literal(query, "|sys.tarikh1|", desktopDate(session.tarikh1)), "|sys.tarikh2|", desktopDate(session.tarikh2))
          .split("|sys.control_val_key|").join(String(key))
          .split("|sys.afterctestmnts|").join("");
        const first = items.length;
        for (const row of await loader.readTable(setupSelect(sql)) ?? []) {
          const cells = Object.values(row).map((cell) => toText(cell));
          items.push({ controlValKey: key, text: cells[1] ?? "", value: cells[2] ?? "", extra: [cells[3] ?? "", cells[4] ?? "", cells[5] ?? "", cells[6] ?? "", cells[7] ?? ""], showControls: text(value, "visible_controls_lst") });
        }
        // Rows of one list that all carry a blank value (Stock Reports' Input Columns: All / Opening / Closing) take their position, so each can be told apart and chosen.
        if (items.length - first > 1 && items.slice(first).every((item) => item.value === "")) for (let at = first; at < items.length; at += 1) items[at] = { ...items[at], value: String(at - first + 1) };
      }
    }
    const helpId = flag(value, "display_help") ? text(value, "display_help_query") : "";
    if (helpId !== "") {
      const frozen = field((await loader.readTable(`SELECT help_col_frozen FROM ${SETUP_SCHEMA}.help_table WHERE help_prog_id = $1`, [helpId]))?.[0], "help_col_frozen");
      helps.push({ helpId, grid: text(value, "visible_controls_lst") || "UNKNOWN_HELP_GRID", frozen: frozen === null || frozen === undefined ? -1 : toInt(frozen) });
    }
  }
  if (reportKey === 42 && items.some((item) => item.controlValKey === 358)) items.push({ controlValKey: BUDGET_MONTH_FORMAT.controlValKey, text: BUDGET_MONTH_FORMAT.text, value: "-2", extra: ["", "", "", "", ""], showControls: "" });
  return { items, helps };
}

/** smart_setup.fn_gethelpquery: "sys.fn|HELP_PRODUCT|" names another help_table row. */
async function helpQuery(loader: Loader, helpId: string): Promise<{ sql: string; frozen: number } | null> {
  const row = (await loader.readTable(`SELECT help_query, help_col_frozen FROM ${SETUP_SCHEMA}.help_table WHERE help_prog_id = $1`, [helpId]))?.[0];
  if (!row) return null;
  let sql = text(row, "help_query");
  if (sql.toLowerCase().startsWith("sys.fn|")) {
    const target = sql.split("|")[1];
    sql = toText(field((await loader.readTable(`SELECT help_query FROM ${SETUP_SCHEMA}.help_table WHERE help_prog_id = $1`, [target]))?.[0], "help_query")) || sql;
  }
  return { sql, frozen: toInt(field(row, "help_col_frozen")) };
}

/**
 * SP_SMART_HELP. |sys.replace_acaddon| becomes the account addons marked account_help (stored
 * 'TRUE' on SQL Server, '1' here), |sys.achelpbook| the book list Report_Combine.FillGrid passes
 * (books 1 to 19). The procedure puts |sys.yearid| and the dates in unquoted (SQL Server converts
 * them); here they are quoted literals.
 */
export async function smartHelp(loader: Loader, helpId: string, bookList = " 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19"): Promise<{ rows: Row[]; frozen: number } | null> {
  const { session } = loader;
  const found = await helpQuery(loader, helpId);
  if (!found) return null;
  // Per-product lookups into ADDON_DATA / PRICELIST grouped once and joined (lib/report/helpSql.ts): the same rows, seconds faster.
  let sql = helpId === "HELP_INVOICENO" ? invoiceHelpSql(fastHelpSql(found.sql)) : fastHelpSql(found.sql);
  sql = spaceConcatSql(sql);
  if (sql.includes("|sys.replace_acaddon|")) {
    const addons = await loader.readTable(
      `SELECT fiel_save FROM ${session.companySchema}.addon_fld WHERE UPPER(BTRIM(COALESCE(account_help::text, ''))) IN ('TRUE', '1', 'Y') AND fiel_relate = 'A' AND fiel_type = 'M' AND fiel_pos <> 'D'`,
    ) ?? [];
    const columns = addons.map((addon) => {
      const name = text(addon, "fiel_save");
      return `CASE WHEN ADATA.TXT_${name} IS NULL THEN '' ELSE LTRIM(RTRIM(ADATA.TXT_${name})) END AS "${name.replace(/_/g, " ")}"`;
    }).join(",");
    sql = columns !== "" ? sql.split("|sys.replace_acaddon|").join(columns) : sql.split(",|sys.replace_acaddon|").join("");
  }
  if (sql.includes("|sys.replace_prodaddon|")) sql = sql.split(",|sys.replace_prodaddon|").join("").split("|sys.replace_prodaddon|").join("");
  sql = bookList.trim() !== "" ? sql.split("|sys.achelpbook|").join(bookList) : sql.split("in (|sys.achelpbook|)").join(">0");
  sql = literal(literal(literal(sql, "|sys.yearid|", session.yearId), "|sys.tarikh1|", desktopDate(session.tarikh1)), "|sys.tarikh2|", desktopDate(session.tarikh2))
    .split("|sys.help_stock_3|,").join("");
  sql = setupSelect(blankCoalesceAsText(sql));
  const rows = await loader.readTable(sql);
  return { rows: rows ?? [], frozen: found.frozen };
}

/**
 * Report_Combine.SetHelpGridProperties: help_properties (help_for 'R') sets a column's caption,
 * width and visibility; a column the properties do not name keeps the grid's default (shown, named
 * as the query names it).
 */
async function helpColumns(loader: Loader, helpId: string, keys: readonly string[]): Promise<HelpColumn[]> {
  const properties = await loader.readTable(`SELECT * FROM ${SETUP_SCHEMA}.help_properties WHERE help_name = $1 AND help_for = 'R' ORDER BY col_serial`, [helpId]) ?? [];
  // A query names a column "BOOK HEADING" where the properties name it BOOK_HEADING: space and underscore are the same letter here.
  const same = (a: string, b: string) => a.toLowerCase().replace(/[\s_]+/g, "_") === b.toLowerCase().replace(/[\s_]+/g, "_");
  return keys.map((key) => {
    const property = properties.find((candidate) => text(candidate, "col_field").toLowerCase() === key.toLowerCase()) ?? properties.find((candidate) => same(text(candidate, "col_field"), key));
    if (!property) return { key, caption: key, width: 90, visible: true, type: "T", decimals: 0, align: "L" as const };
    const align = text(property, "col_alignment").toUpperCase();
    return {
      key,
      caption: text(property, "col_heading") || key,
      width: toInt(field(property, "col_width")) || 90,
      visible: flag(property, "col_visible"),
      type: text(property, "col_type").toUpperCase() || "T",
      decimals: toInt(field(property, "col_decimal")),
      align: align === "R" || align === "C" ? align : "L",
    };
  });
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return desktopDate(value);
  if (typeof value === "boolean") return value ? "True" : "False";
  const text = String(value).trim();
  // A money column comes as text with the server's currency sign ("₹1,234.00", or "?1,234.00" where the sign cannot be shown): the figure only.
  const money = /^(\(|-)?\s*[^\d\s().,-]{1,3}\s*(-)?\s*([\d,]+\.\d+)\)?$/.exec(text);
  if (money) return `${money[1] !== undefined || money[2] !== undefined ? "-" : ""}${money[3].replace(/,/g, "")}`;
  return text;
}

async function loadHelp(loader: Loader, helpId: string, grid: string, frozen: number): Promise<HelpGrid | null> {
  const help = await smartHelp(loader, helpId);
  if (!help) return null;
  const keys = help.rows[0] ? Object.keys(help.rows[0]) : [];
  const columns = await helpColumns(loader, helpId, keys);
  // A help without the grid's usual key column (the Multi Company reports' Book grid lists companies: CO_KEY) is keyed by its own, else every row shares one key and a click ticks all.
  const has = (name: string | undefined) => name !== undefined && keys.some((key) => key.toLowerCase() === name.toLowerCase());
  const keyColumn = (has(KEY_COLUMN[grid]) ? KEY_COLUMN[grid] : undefined) ?? keys.find((key) => key.toLowerCase() === "co_key") ?? keys.find((key) => key.toLowerCase() !== "tick" && key.toLowerCase() !== "ticked") ?? "";
  return {
    grid,
    helpId,
    keyColumn: keys.find((key) => key.toLowerCase() === keyColumn.toLowerCase()) ?? keyColumn,
    columns,
    rows: help.rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cellText(value)]))),
    frozen: frozen >= 0 ? frozen : help.frozen,
  };
}

/** first_combo_query's rows (|sys.tarikh1| etc. in dd/MMM/yyyy): the text, the key, and the entry's book when the query gives one. */
/**
 * The value a first combo row is chosen by: its key column, or its caption when other rows share the key (the Price
 * List's dates all have FAKE_KEY 1; the desktop passes the combo's text, so the caption is what tells them apart).
 */
export function firstComboValues(rows: readonly Row[], keyColumn: string, displayColumn: string): string[] {
  const keys = rows.map((row) => toText(field(row, keyColumn)));
  return keys.map((key, index) => (keys.indexOf(key) !== keys.lastIndexOf(key) ? toText(field(rows[index], displayColumn)) : key));
}

/** Pricelist, Special Pricelist, Party Addon Pricelist and Party Product Addon Pricelist. */
const PRICELIST_REPORTS: ReadonlySet<number> = new Set([13, 55, 157, 292]);

async function firstComboOptions(loader: Loader, properties: Row): Promise<{ text: string; value: string; book?: number }[]> {
  const { session } = loader;
  let sql = setBooksValueInString(text(properties, "first_combo_query"));
  sql = sql
    .split("|sys.tarikh1|").join(desktopDate(session.tarikh1))
    .split("|sys.tarikh2|").join(desktopDate(session.tarikh2))
    .split("|sys.smart_lic|").join(String(session.licence));
  const displayColumn = text(properties, "display_cols_list");
  const keyColumn = text(properties, "key_col_name");
  const options: { text: string; value: string; book?: number }[] = [];
  if (sql === "") return options;
  const rows = await loader.readTable(setupSelect(sql)) ?? [];
  const values = firstComboValues(rows, keyColumn, displayColumn);
  for (const [index, row] of rows.entries()) {
    const book = field(row, "book");
    options.push({ text: toText(field(row, displayColumn)), value: values[index], ...(book !== undefined && toText(book) !== "" ? { book: toInt(book) } : {}) });
  }
  return options;
}

/**
 * The Register's Include Slab / Exclude Slab list (lbchk_Slabs): the desktop builds it in the program, not in report_control. The
 * slabs of the chosen register's book (a return's: the book it is against) for the year, in slab order; the value is the slab key.
 */
export async function slabFilterItems(loader: Loader, reportName: string, firstValue: string, againstBook: number): Promise<{ control: string; items: ControlItem[] }> {
  const { session } = loader;
  const properties = await readReportProperties(loader, reportName);
  const options = await firstComboOptions(loader, properties);
  const chosen = options.find((option) => option.value === firstValue.trim());
  const book = chosen ? chosen.book ?? (/^\d+$/.test(chosen.value) ? Number(chosen.value) : -1) : -1;
  if (book < 0) return { control: "lbchk_Slabs", items: [] };
  const rows = await loader.readTable(
    `SELECT BTRIM(slab_repohd) AS slab_short, slab_key FROM ${session.companySchema}.slab_master
      WHERE book = $1 AND slab_fromdt::date = $2::date AND slab_uptodt::date = $3::date AND COALESCE(slab_active, 'Y') <> 'N'
      ORDER BY slab_order`,
    [registerSlabBook(book, againstBook), desktopDate(session.tarikh1), desktopDate(session.tarikh2)],
  ) ?? [];
  return { control: "lbchk_Slabs", items: rows.map((row) => ({ controlValKey: 0, text: text(row, "slab_short"), value: String(toInt(field(row, "slab_key"))), extra: ["", "", "", "", ""], showControls: "" })) };
}

/** The Register's Include Form / Exclude Form list (lbchk_Forms, built by the desktop program too): the tax masters (NONEC, CGST 9% ...), value TAX_REC. */
export async function formFilterItems(loader: Loader): Promise<{ control: string; items: ControlItem[] }> {
  const rows = await loader.readTable(`SELECT BTRIM(tax_desc) AS tax_desc, tax_rec FROM ${loader.session.companySchema}.tax_master WHERE COALESCE(tax_pos, 'A') <> 'D' ORDER BY tax_rec`) ?? [];
  return { control: "lbchk_Forms", items: rows.map((row) => ({ controlValKey: 0, text: text(row, "tax_desc"), value: String(toInt(field(row, "tax_rec"))), extra: ["", "", "", "", ""], showControls: "" })) };
}

/**
 * The Against Book combo of the register reports (cmb_AgainstBook): a credit note (16) or a debit note (11) is against the SALE (book 8) or the
 * PURCHASE (book 13) register, whichever way the note goes; any other register has none. Its two entries are those registers of the first combo
 * (the first of each book), the value being the book number (led.ag_book). It replaces the setup's own list, which repeats the books.
 */
export async function againstBookItems(loader: Loader, reportName: string, firstValue: string): Promise<{ control: string; items: ControlItem[] }> {
  const properties = await readReportProperties(loader, reportName);
  const reportKey = toInt(field(properties, "report_key"));
  const controlRow = (await loader.readTable(`SELECT rep_control_key FROM ${SETUP_SCHEMA}.report_control WHERE rep_properties_id = $1 AND control_name = 'cmb_AgainstBook'`, [reportKey]))?.[0];
  if (!controlRow) return { control: "", items: [] };
  const valueRow = (await loader.readTable(`SELECT rep_controlval_key FROM ${SETUP_SCHEMA}.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = $2 ORDER BY control_serial LIMIT 1`, [reportKey, toInt(field(controlRow, "rep_control_key"))]))?.[0];
  const controlValKey = valueRow ? toInt(field(valueRow, "rep_controlval_key")) : 0;
  const options = await firstComboOptions(loader, properties);
  const bookOf = (option: { value: string; book?: number }) => option.book ?? (/^\d+$/.test(option.value) ? Number(option.value) : -1);
  const chosen = options.find((option) => option.value === firstValue.trim());
  const against = chosen ? againstBooksOf(bookOf(chosen)) : [];
  const items: ControlItem[] = [];
  for (const book of against) {
    const option = options.find((candidate) => bookOf(candidate) === book);
    if (option) items.push({ controlValKey, text: option.text, value: String(book), extra: ["", "", "", "", ""], showControls: "" });
  }
  return { control: "cmb_AgainstBook", items };
}

/** Report_Combine's print / preview / export rights: u_roll_id characters 10, 8 and 12 through Security_read_pw. */
export async function reportRights(loader: Loader, menuShortName: string) {
  const { session } = loader;
  const rights = await readRights(loader.client, session, `Menu-${menuShortName}`);
  const encoded = securityWrite(`Menu-${menuShortName}`, 0);
  const row = (await loader.readTable(`SELECT u_roll_id FROM ${SYSTEM_SCHEMA}.security WHERE u_id = $1 AND u_module = $2 LIMIT 1`, [session.userNo, encoded]))?.[0];
  const at = (position: number) => {
    if (!row || session.userType.trim().toUpperCase() === "AD") return true;
    const roll = text(row, "u_roll_id");
    return roll.length > position ? securityRead(roll.charAt(position), position + 1) === "1" : true;
  };
  return { print: at(10), preview: at(8), export: at(12), modulePassword: rights.modulePassword !== "" };
}

/** The date a date_range_min / date_range_max code opens with. "L" (last used) is decided in the browser. */
function rangeDate(code: string, session: MasterSession, now: Date): Date {
  // Today, kept inside the open year: in the last year's books "today" is the year's last day (Tarikh2), not a date after it.
  const today = now > session.tarikh2 ? session.tarikh2 : now < session.tarikh1 ? session.tarikh1 : now;
  switch (code) {
    case "T": return today;
    case "2": return session.tarikh2;
    case "1": return session.tarikh1;
    default: return code === "L" ? today : session.tarikh1;
  }
}

export async function loadReport(loader: Loader, reportName: string, menuShortName: string, now = new Date()): Promise<ReportDefinition> {
  const { session } = loader;
  const properties = await readReportProperties(loader, reportName);
  const reportKey = toInt(field(properties, "report_key"));
  const unsupported: string[] = [];

  // First combo (first_combo_query; |sys.tarikh1| etc. in dd/MMM/yyyy; FIRST_COMBO_ALL adds ALL / -1).
  const firstCombo: { visible: boolean; label: string; options: { text: string; value: string; book?: number; schedules?: number[] }[] } = { visible: flag(properties, "first_combo_visible"), label: text(properties, "first_label_caption"), options: [] };
  if (firstCombo.visible) {
    firstCombo.options.push(...await firstComboOptions(loader, properties));
    if (flag(properties, "first_combo_all") && !(reportKey === 121 && session.licence === 71)) firstCombo.options.unshift({ text: "ALL", value: "-1" });
    // The pricelists' W.E.F Date combos list ALL last (its date is null); here ALL is the first option.
    if (PRICELIST_REPORTS.has(reportKey)) firstCombo.options.sort((a, b) => Number(b.text.trim().toUpperCase() === "ALL") - Number(a.text.trim().toUpperCase() === "ALL"));
    // Day Book and Register: ALL BOOKS runs every book together (dayBook.ts, register.ts).
    if (reportKey === DAYBOOK_REPORT_KEY || reportKey === REGISTER_REPORT_KEY) firstCombo.options.push({ text: ALL_BOOKS_TEXT, value: ALL_BOOKS });
    if (reportKey === 42) {
      // The Account tab lists, for EXPENSE, only the accounts of its schedules.
      const schedules = await loader.readTable(`SELECT bs_key FROM ${session.companySchema}.balsheet WHERE left(bs_code, 2) IN ${BUDGET_EXPENSE_SCHEDULES}`) ?? [];
      firstCombo.label = BUDGET_FIRST_LABEL;
      firstCombo.options.push({ text: BUDGET_EXPENSE_CHOICE.text, value: String(BUDGET_EXPENSE_CHOICE.book), schedules: schedules.map((row) => toInt(field(row, "bs_key"))) });
    }
  }

  // Report controls: shown ones are filled through SP_FILL_RPT_CONTROL; runtime ones come from runtime_controls.
  const controlRows = await loader.readTable(`SELECT * FROM ${SETUP_SCHEMA}.report_control WHERE rep_properties_id = $1 ORDER BY control_disporder`, [reportKey]) ?? [];
  const controls: ReportControl[] = [];
  const runtimeKeys: number[] = [];
  const helpRequests: { helpId: string; grid: string; frozen: number; first?: boolean }[] = [];
  for (const row of controlRows) {
    const name = text(row, "control_name");
    if (name === "") continue;
    if (flag(row, "control_runtime")) {
      for (const key of name.split(",")) if (/^\d+$/.test(key.trim())) runtimeKeys.push(Number(key.trim()));
      continue;
    }
    if (!flag(row, "control_visible")) continue;
    const type = text(row, "control_type").toUpperCase();
    if (!["K", "L", "C", "D"].includes(type)) continue;
    const filled = type === "D" ? { items: [], helps: [] } : await fillControl(loader, reportKey, toInt(field(row, "rep_control_key")));
    let items = filled.items;
    // SetupControl: no "Batch" group unless an addon field is a batch (fiel_err BATCH,); no AREA in report 47 for licence 15.
    if (name === "lbchk_Group") {
      const batch = await loader.readTable(`SELECT 1 FROM ${session.companySchema}.addon_fld WHERE fiel_err LIKE '%BATCH,%' LIMIT 1`);
      if (!batch) items = items.filter((item) => item.text !== "Batch");
    }
    if (reportKey === 47 && session.licence === 15) items = items.filter((item) => item.text !== "AREA");
    helpRequests.push(...filled.helps);
    const initiallyTicked = name === "lbchk_Col_Select" && items.length > 0 && !/^-?\d+(\.\d+)?$/.test(items[0].extra[0])
      ? items.filter((item) => item.extra[0].slice(1, 2).toUpperCase() === "Y").map((item) => item.value)
      : [];
    controls.push({ key: toInt(field(row, "rep_control_key")), name, caption: text(row, "control_caption"), type: type as ReportControl["type"], multiSelect: flag(row, "control_multiselect"), items, initiallyTicked });
  }
  if (reportKey === 51 && session.licence !== 14) {
    const index = controls.findIndex((control) => control.name === "lbchk_Group");
    if (index >= 0) controls.splice(index, 1);
  }

  // Help grids the controls fill (SetupControl's "Fill Help"), and the first combo's own (REP_CONTROL_ID -1).
  const firstComboHelp = (await loader.readTable(
    `SELECT visible_controls_lst, display_help_query FROM ${SETUP_SCHEMA}.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = -1 ORDER BY display_order LIMIT 1`,
    [reportKey],
  ))?.[0];
  if (firstComboHelp && text(firstComboHelp, "display_help_query") !== "") helpRequests.push({ helpId: text(firstComboHelp, "display_help_query"), grid: text(firstComboHelp, "visible_controls_lst"), frozen: -1, first: true });
  const helps: HelpGrid[] = [];
  for (const request of helpRequests) {
    if (helps.some((help) => help.grid === request.grid)) continue;
    const help = await loadHelp(loader, request.helpId, request.grid, request.frozen);
    let shown = help;
    if (help && (reportKey === 151 || reportKey === 163 || reportKey === 170 || reportKey === 175 || reportKey === 187 || reportKey === 189 || reportKey === 210) && request.grid === "C1HelpProduct") {
      // Stock With Ageing: the product help lists the finish goods only (the product's Type addon).
      const finish = new Set((await loader.readTable(`SELECT DISTINCT prod_id FROM |sys.db|addon_data WHERE UPPER(BTRIM(txt_prodtype)) = 'FINISH GOODS'`) ?? []).map((row) => String(toInt(field(row, "prod_id")))));
      const keyName = help.keyColumn.toLowerCase();
      shown = { ...help, rows: help.rows.filter((row) => { const at = Object.keys(row).find((key) => key.toLowerCase() === keyName); return at !== undefined && finish.has(String(toInt(row[at]))); }) };
    }
    if (shown) helps.push(request.first ? { ...shown, first: true } : shown);
  }

  const runtime: RuntimeControl[] = [];
  if (runtimeKeys.length > 0) {
    for (const row of await loader.readTable(`SELECT * FROM ${SETUP_SCHEMA}.runtime_controls WHERE runtime_control_key = ANY($1::int[]) ORDER BY runtime_control_key`, [runtimeKeys]) ?? []) {
      const type = text(row, "runtime_control_type").toUpperCase();
      if (type !== "T" && type !== "A") { unsupported.push(`runtime control ${text(row, "runtime_control_name")} (type ${type})`); continue; }
      runtime.push({
        name: text(row, "runtime_control_name"),
        type: type as "T" | "A",
        text: text(row, "runtime_control_text_type").toUpperCase() === "F" ? text(row, "runtime_control_text") : "",
        dataType: text(row, "runtime_control_datatype").toUpperCase(),
        decimals: toInt(field(row, "runtime_control_decimals")),
        maxChars: toInt(field(row, "runtime_control_maxchar")),
        visible: flag(row, "runtime_control_visible"),
        left: toInt(field(row, "runtime_control_loc_x")),
        top: toInt(field(row, "runtime_control_loc_y")),
      });
    }
  }

  // Options grid (report_checkbox where chk_active): visible when chk_visible, or when the setup's prn_para names it.
  const prnPara = toText(session.setup.prn_para).toUpperCase();
  const checkboxes: ReportCheckbox[] = (await loader.readTable(
    `SELECT * FROM ${SETUP_SCHEMA}.report_checkbox WHERE rep_properties_id = $1 AND chk_active ORDER BY chk_order`,
    [reportKey],
  ) ?? []).map((row) => {
    const name = text(row, "chk_name");
    let value = flag(row, "chk_default_value");
    let visible = flag(row, "chk_visible");
    if (prnPara.includes(name.toUpperCase())) {
      visible = true;
      if (name.includes("CHK_CASH") && session.licence === 11) value = false;
    }
    if ((name.includes("CHK_AGECOL") || name.includes("CHK_ENTCDAY")) && session.licence === 20) value = false;
    return {
      name,
      caption: text(row, "chk_caption"),
      value,
      enabled: field(row, "chk_enable") === null || field(row, "chk_enable") === undefined ? true : flag(row, "chk_enable"),
      visible,
      sysValue: text(row, "chk_sysvalue"),
      tickColVisible: text(row, "chk_tickcolvisible"),
      tickedForId: text(row, "ticked_for_id"),
      untickedForId: text(row, "unticked_for_id"),
      tickedForControl: text(row, "ticked_for_control"),
      hideAgainstControl: text(row, "chk_hide_against_contol"),
      hideAgainst: text(row, "chk_hide_against"),
      hideFor: text(row, "chk_hide_for"),
    };
  });

  // Product parent / child (item_para PROD_CHILD_PARENT,): the Stock report's Summary may be grouped by parent (lib/report/productFamily.ts; the screen shows it for the Summary format only).
  if (reportKey === 17 && session.flags.productChildParent) {
    checkboxes.push({ name: "CHK_PARENT_CHILD", caption: "Parent-Childwise group summary", value: false, enabled: true, visible: true, sysValue: "", tickColVisible: "", tickedForId: "", untickedForId: "", tickedForControl: "", hideAgainstControl: "", hideAgainst: "", hideFor: "" });
  }

  let helpTabs = text(properties, "visible_helptabs_list").split(",").map((tab) => tab.trim()).filter(Boolean);
  if (session.licence !== 14 && reportKey === 51) helpTabs = helpTabs.filter((tab) => tab !== "Tab_Addon");
  // Account / Product Transfer: the Upto help (C1HelpBook) has no tab of its own in the setup, so the Upto could not be chosen; it gets its own tab.
  if ((reportKey === 59 || reportKey === 60) && !helpTabs.includes("Tab_Book")) helpTabs = [...helpTabs, "Tab_Book"];

  const fromVisible = flag(properties, "date_from");
  const uptoVisible = flag(properties, "date_upto");
  const minCode = text(properties, "date_range_min");
  const maxCode = text(properties, "date_range_max");
  const from = fromVisible ? rangeDate(minCode, session, now) : session.tarikh1;
  const upto = uptoVisible ? rangeDate(maxCode, session, now) : session.tarikh2;

  return {
    key: reportKey,
    name: reportName,
    head: text(properties, "report_head"),
    firstCombo,
    dates: {
      fromVisible,
      uptoVisible,
      uptoLabel: fromVisible ? "Report Upto" : reportKey === 33 || reportKey === 34 ? "Report For Date" : "Report Upto Date",
      from: desktopDate(from),
      upto: desktopDate(upto),
      fromLast: minCode === "L",
      uptoLast: maxCode === "L",
      yearStart: desktopDate(session.tarikh1),
      yearEnd: desktopDate(session.tarikh2),
      checkYear: flag(properties, "date_chk_ac_year"),
    },
    controls,
    runtime,
    checkboxes,
    helps,
    helpTabs,
    oneGroupRequired: flag(properties, "one_grp_sud_selected"),
    subtotals: flag(properties, "subtotal_req"),
    rights: await reportRights(loader, menuShortName),
    ported: PORTED_REPORTS.has(reportKey) || reportName === "REPORT_MULTI_ACCOUNTWISE" || reportName === "REPORT_MULTI_PRODUCTWISE" || reportName === "REPORT_MULTI_PARTYGROWTH",
    licence: session.licence,
    unsupported,
    lostFocusControl: text(properties, "fc_lostfocus_qry") !== "" && controls.some((control) => (control.type === "C" || control.type === "L") && control.name === text(properties, "lostfocus_qry_control")) ? text(properties, "lostfocus_qry_control") : "",
  };
}

/**
 * Cmb_FirstCombo_Leave for a combo: fc_lostfocus_qry run for the chosen first combo entry
 * (|sys.firstcombovalue|, the year's dates), shown by fc_lf_qry_dispmem with fc_lf_qry_key as its
 * value, ALL first when lf_qry_cntrl_all. The day book's series (BOOK_NUMBER of the account's book).
 * Each item carries the control's own Sys.RuntimeFill report_controlval key.
 */
export async function lostFocusItems(loader: Loader, reportName: string, firstValue: string): Promise<{ control: string; items: ControlItem[] }> {
  const { session } = loader;
  const properties = await readReportProperties(loader, reportName);
  const reportKey = toInt(field(properties, "report_key"));
  const query = text(properties, "fc_lostfocus_qry");
  const control = text(properties, "lostfocus_qry_control");
  if (query === "" || control === "") return { control: "", items: [] };
  const controlRow = (await loader.readTable(`SELECT rep_control_key FROM ${SETUP_SCHEMA}.report_control WHERE rep_properties_id = $1 AND control_name = $2`, [reportKey, control]))?.[0];
  const valueRow = controlRow ? (await loader.readTable(`SELECT rep_controlval_key FROM ${SETUP_SCHEMA}.report_controlval WHERE rep_properties_id = $1 AND rep_control_id = $2 ORDER BY control_serial LIMIT 1`, [reportKey, toInt(field(controlRow, "rep_control_key"))]))?.[0] : undefined;
  const controlValKey = valueRow ? toInt(field(valueRow, "rep_controlval_key")) : 0;
  const item = (shown: string, value: string): ControlItem => ({ controlValKey, text: shown, value, extra: ["", "", "", "", ""], showControls: "" });
  const all = flag(properties, "lf_qry_cntrl_all") ? [item("ALL", "")] : [];
  if (!/^-?\d+$/.test(firstValue.trim())) return { control, items: all };
  let sql = setBooksValueInString(query).split("|sys.firstcombovalue|").join(firstValue.trim());
  // |sys.where.col1|, |sys.where.col2| ...: the chosen first combo row's SYS_WHERE1, SYS_WHERE2 ... (Party Wise Rate: LESS gives BOOK <= 12
  // and BOOK = 8, the sale side's slabs; ADD BOOK >= 13 and BOOK = 13). The row's columns are read by position, as the ADD row of the
  // setup names its first one SYS_WHERE (a UNION takes the first row's names anyway).
  if (/\|sys\.where\.col\d+\|/i.test(sql)) {
    const comboSql = setBooksValueInString(text(properties, "first_combo_query")).split("|sys.smart_lic|").join(String(session.licence));
    const rows = comboSql === "" ? [] : await loader.readTable(setupSelect(comboSql)) ?? [];
    const values = firstComboValues(rows, text(properties, "key_col_name"), text(properties, "display_cols_list"));
    const row = rows.find((_row, index) => values[index] === firstValue.trim());
    if (!row) return { control, items: all };
    const cells = Object.values(row).map((cell) => toText(cell));
    sql = sql.replace(/\|sys\.where\.col(\d+)\|/gi, (_all, index: string) => cells[Number(index) + 1] || "1 = 1");
  }
  sql = literal(literal(sql, "|sys.tarikh1|", desktopDate(session.tarikh1)), "|sys.tarikh2|", desktopDate(session.tarikh2));
  const rows = await loader.readTable(setupSelect(sql)) ?? [];
  const display = text(properties, "fc_lf_qry_dispmem");
  const key = text(properties, "fc_lf_qry_key");
  // HIDE_RCOLS (Party Wise Rate): the columns the item hides in the output (Rate: the slab's percentage; a slab: the rate's columns).
  return { control, items: [...all, ...rows.map((row) => ({ ...item(text(row, display), text(row, key)), extra: [text(row, "HIDE_RCOLS"), "", "", "", ""] as ControlItem["extra"] }))] };
}
