import { displayValue, Loader } from "../master-program/load";
import { readShipTo } from "./shipTo";
import { addonValueOrder } from "./addonOrder";
import { formatDesktopDate, parseDesktopDate, toDecimal, toInt, toText } from "../master-program/legacy";
import { SETUP_SCHEMA } from "../master-program/session";
import { blankCoalesceAsText } from "../master-program/sql";
import { queryOptions } from "../small-entry/load";
import { againstNames, bookContext, controlEvents, entryProperties, helpColumns, partyTaxGroup } from "./invoice";
import { BOOK, replaceEntryTokens } from "./values";
import type { EntryValues } from "./values";
import type { EntryOption, HelpList, ProductChoice, RestoredEntry } from "./types";
import type { ProductUnits } from "./calc";

/**
 * The product rows of Comman_Entry: the product help (Refresh_HelpGrid "P"), choosing a product
 * (Product_Selection with ProductChangeEffect's rate and MRP), and opening a saved entry from
 * Find / Edit (Restore_Entry's RESTINV_ queries).
 *
 * The licence-specific product helps (46, 59, 51, 28, 68, 75, 45, 9, 89) and the rate events that
 * need the party-rate addons (|sys.prate_addon_nm|) are not ported: docs/PENDING-WORK.md.
 */

type Row = Record<string, unknown>;
const field = Loader.field;
const text = (row: Row | undefined, name: string) => toText(field(row, name));

// ---------------------------------------------------------------------------------------
// Refresh_HelpGrid("P"): the product help

/**
 * HELP_PRODUCT runs two per-product subqueries (the latest MRP of the price list, the product's first addon row). Company tables carry
 * only their primary key, so each one scans the whole table once per product (18,000 products: 30 s). The same answer read in one pass.
 */
function helpOnePass(sql: string): string {
  const loose = (piece: string) => new RegExp(piece.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "i");
  const mrp = loose("(select pl_mrp from |sys.db|pricelist where prod_id=product.prod_key and pl_pos<>'D' and pl_mrp > 0 order by pl_wefrom desc limit 1) as prod_MRP");
  const addon = loose("left join |sys.db|ADDON_DATA adata on adata.prod_id=product.prod_key and adata.aon_key in (select a.aon_key from |sys.db|addon_data a where a.prod_id=product.prod_key limit 1)");
  const where = loose(") WHERE product.prod_pos<>'D'");
  if (!mrp.test(sql) || !addon.test(sql) || !where.test(sql)) return sql;
  return sql
    .replace(mrp, "mrp.pl_mrp as prod_MRP")
    .replace(addon, "left join (SELECT DISTINCT ON (prod_id) * FROM |sys.db|addon_data ORDER BY prod_id, aon_key) adata on adata.prod_id=product.prod_key")
    .replace(where, () => ") left join (SELECT DISTINCT ON (prod_id) prod_id, pl_mrp FROM |sys.db|pricelist WHERE pl_pos<>'D' AND pl_mrp > 0 ORDER BY prod_id, pl_wefrom DESC) mrp ON mrp.prod_id=product.prod_key WHERE product.prod_pos<>'D'");
}

/** F6 of the product help: the keys of the products this party has already taken (any entry of the open year). */
export async function partyProductKeys(loader: Loader, code: number): Promise<number[]> {
  const rows = (await loader.readTable(`SELECT DISTINCT prod_id FROM |sys.db|prod_ledger WHERE code = $1 AND il_pos = 'A' AND prod_id IS NOT NULL`, [code])) ?? [];
  return rows.map((row) => toInt(field(row, "prod_id"))).filter((key) => key > 0);
}

export async function productHelp(loader: Loader, entryName: string, firstCombo: EntryOption): Promise<HelpList> {
  const book = await bookContext(loader, entryName, firstCombo);
  const helpRow = (await loader.readTable(`SELECT help_query, help_col_frozen FROM ${SETUP_SCHEMA}.help_table WHERE help_prog_id = 'HELP_PRODUCT'`))?.[0];
  if (!helpRow) throw new Error("HELP_PRODUCT is not in smart_setup.help_table");
  // |sys.replace_prodaddon|: the product addons marked for the help; |sys.help_stock_3| only with the bundle copy (not ported).
  const addons = (await loader.readTable(`SELECT fiel_save, fiel_short FROM |sys.db|addon_fld WHERE fiel_relate = 'P' AND fiel_pos <> 'D' AND account_help::int = 1 ORDER BY fiel_key`)) ?? [];
  // item_para PGFILT with a product addon marked PRDFILT: the product help is filtered by that addon's list (cmb_ProdFilter).
  const filterAddon = toText(loader.session.setup.item_para).toUpperCase().includes("PGFILT,")
    ? (await loader.readTable(`SELECT fiel_key, fiel_name, fiel_save FROM |sys.db|addon_fld WHERE fiel_relate = 'P' AND fiel_pos <> 'D' AND fiel_err ILIKE '%PRDFILT,%' ORDER BY fiel_key LIMIT 1`))?.[0]
    : undefined;
  const filterSave = filterAddon ? text(filterAddon, "fiel_save").trim() : "";
  const filterColumn = /^[A-Za-z0-9_]+$/.test(filterSave) ? `adata.txt_${filterSave} AS "pg_filter",` : "";
  let sql = text(helpRow, "help_query")
    .replace(/\|sys\.replace_prodaddon\|,/gi, filterColumn + addons.map((addon) => `txt_${text(addon, "fiel_save").trim()} as "${text(addon, "fiel_short").trim().replace(/"/g, "")}",`).join(""))
    .replace(/,?\|sys\.help_stock_3\|,?/gi, ",");
  sql = replaceEntryTokens(blankCoalesceAsText(helpOnePass(sql)), book.values);
  const rows = (await loader.readTable(sql)) ?? [];
  if (rows.length === 0) return { columns: [], rows: [], frozen: 0, total: "Product Master not found..." };
  const keys = Object.keys(rows[0]);
  const columns = await helpColumns(loader, "HELP_PRODUCT", "X", keys);
  // Product parent / child (PROD_CHILD_PARENT,): Combined Stock and Position follow the stock columns, as in the entry's product row.
  if (loader.session.flags.productChildParent) {
    const family = new Map<number, { stock: string; position: string }>();
    const found = (await loader.readTable(
      `WITH fam AS (SELECT p.prod_key, CASE WHEN COALESCE(p.txprod_id, 0) > 0 AND p.txprod_id <> p.prod_key THEN p.txprod_id ELSE p.prod_key END AS root FROM |sys.db|product_master p WHERE p.prod_pos <> 'D'),
        st AS (SELECT f.root, COALESCE(SUM(b.clsg_pcs), 0) AS stock, COUNT(*) AS members FROM fam f LEFT JOIN |sys.db|prod_balance b ON b.prod_id = f.prod_key AND b.prec_flag = 'RP' GROUP BY f.root)
        SELECT f.prod_key, f.root, st.stock, st.members FROM fam f JOIN st ON st.root = f.root`,
    )) ?? [];
    for (const row of found) {
      const key = toInt(field(row, "prod_key"));
      const position = toInt(field(row, "root")) !== key ? "Child" : toInt(field(row, "members")) > 1 ? "Parent" : "None";
      family.set(key, { stock: toDecimal(field(row, "stock")).toFixed(3), position });
    }
    for (const row of rows) {
      const info = family.get(toInt(row.prod_key));
      row.stock_comb = info?.stock ?? "";
      row.prod_position = info?.position ?? "";
    }
    const after = Math.max(columns.findIndex((column) => column.key.toLowerCase() === "stock_2"), columns.findIndex((column) => column.key.toLowerCase() === "stock_1"));
    columns.splice(after + 1, 0,
      { key: "stock_comb", caption: "Combined Stock", width: 110, align: "R", format: "N3" },
      { key: "prod_position", caption: "Position", width: 75, align: "L", format: "" });
  }
  // Only what the help shows and the key travel: 18,000 products with every column would be several megabytes.
  const kept = ["prod_key", ...(filterColumn ? ["pg_filter"] : []), ...columns.map((column) => column.key)];
  const filter = filterColumn
    ? { caption: text(filterAddon, "fiel_name").trim(), options: await queryOptions(loader, `select sub_name, sub_code from |sys.db|addon_sub where sub_pos <> 'D' and para_id = ${toInt(field(filterAddon, "fiel_key"))} ${addonValueOrder(toInt(field(filterAddon, "fiel_key")))}`) }
    : undefined;
  return {
    columns,
    rows: rows.map((row) => Object.fromEntries(kept.map((key) => [key, displayValue(row[key])]))),
    frozen: toInt(field(helpRow, "help_col_frozen")),
    total: `Total Help Record : ${rows.length}`,
    ...(filter ? { filter } : {}),
  };
}

// ---------------------------------------------------------------------------------------
// Product_Selection: the chosen product's units, its rate and MRP

function unitsOf(row: Row): ProductUnits {
  const n = (name: string) => toDecimal(field(row, name));
  const k = (name: string) => toInt(field(row, name));
  return {
    pcsUom: k("pcs_uom"), basePcs: n("base_pcs"), packUom: k("pack_uom"), basePack: n("base_pack"),
    weightUom: k("weight_uom"), baseWeight: n("base_weight"), qty1Uom: k("qty1_uom"), baseQty1: n("base_qty1"),
    qty2Uom: k("qty2_uom"), baseQty2: n("base_qty2"), qty3Uom: k("qty3_uom"), baseQty3: n("base_qty3"),
  };
}

const PRODUCT_SELECT = `SELECT p.*, qa.uom_short AS qtyadd_short, ra.uom_short AS rateadd_short, ql.uom_short AS qtyless_short, rl.uom_short AS rateless_short,
    COALESCE(NULLIF(tax.tax_perc, 0), p.tax_perc) AS product_tax_perc
  FROM |sys.db|product_master p
  LEFT JOIN |sys.db|prod_uom qa ON qa.uom_key = p.recduom_id LEFT JOIN |sys.db|prod_uom ra ON ra.uom_key = p.recdrateuom_id
  LEFT JOIN |sys.db|prod_uom ql ON ql.uom_key = p.issuuom_id LEFT JOIN |sys.db|prod_uom rl ON rl.uom_key = p.issurateuom_id
  LEFT JOIN |sys.db|tax_master tax ON tax.tax_rec = p.vat_code`;

function choiceFrom(row: Row, stockNat: string, extra: Partial<ProductChoice> = {}): ProductChoice {
  const units = unitsOf(row);
  return {
    key: toInt(field(row, "prod_key")),
    short: text(row, "prod_short").trim(),
    desc: text(row, "prod_desc").trim(),
    stock1: "",
    stock2: "",
    qtyUom: (stockNat === "A" ? text(row, "qtyadd_short") : text(row, "qtyless_short")).trim(),
    rateUom: (stockNat === "A" ? text(row, "rateadd_short") : text(row, "rateless_short")).trim(),
    packing: units.basePack > 0 ? String(units.basePack) : "",
    mrp: "",
    rate: "",
    taxRec: toInt(field(row, "vat_code")),
    taxPerc: toDecimal(field(row, "product_tax_perc")),
    units,
    ...extra,
  };
}

/**
 * ProductChangeEffect "R" / "M": control_event input_rate's GF queries in order, as far as they
 * the party-rate addons: the party's own rate for the product (party_rate), then the price
 * list (pricelist), whose row for the rate's unit gives the rate (sale or purchase) and the MRP.
 */
export async function productChoice(loader: Loader, entryName: string, firstCombo: EntryOption, prodKey: number, acCode: number, docDate: string): Promise<ProductChoice> {
  const book = await bookContext(loader, entryName, firstCombo, { acCode, docDate });
  const stockNat = book.stockNat === "A" ? "A" : "L";
  const row = (await loader.readTable(`${PRODUCT_SELECT} WHERE p.prod_key = $1`, [prodKey]))?.[0];
  if (!row) throw new Error("The product is not in the product master");
  const choice = choiceFrom(row, stockNat);
  const uomKeys = new Map<string, number>(((await loader.readTable(`SELECT uom_key, uom_short FROM |sys.db|prod_uom`)) ?? []).map((uom) => [text(uom, "uom_short").trim(), toInt(field(uom, "uom_key"))]));
  const rateUomKey = uomKeys.get(choice.rateUom) ?? 0;
  const balance = (await loader.readTable(`SELECT clsg_pcs, clsg_pack FROM |sys.db|prod_balance WHERE prod_id = $1 AND prec_flag = 'RP' LIMIT 1`, [prodKey]))?.[0];

  const properties = await entryProperties(loader, entryName);
  const events = (await controlEvents(loader, toInt(field(properties, "entry_key"))))
    .filter((event) => text(event, "control_name").toLowerCase() === "input_rate" && text(event, "control_event").toUpperCase() === "GF")
    .sort((a, b) => toInt(field(a, "control_query_sr")) - toInt(field(b, "control_query_sr")));
  const values: EntryValues = { ...book.values, acCode, docDate };

  // The party-rate addons (addon_fld fiel_partyrate Y): the account's (its value for this party is |sys.prate_addon_nm|)
  // and the product's (its key_ column on the product's addon_data is |sys.prate_addon_nm2|; a purchase book takes the PBRFN one).
  const rateAddons = (await loader.readTable(`SELECT fiel_relate, fiel_save, fiel_err FROM |sys.db|addon_fld WHERE fiel_partyrate = 'Y' AND fiel_pos <> 'D' ORDER BY fiel_key`)) ?? [];
  const safeName = (value: string) => (/^[A-Za-z0-9_]+$/.test(value.trim()) ? value.trim() : "");
  const acAddon = safeName(text(rateAddons.find((addon) => text(addon, "fiel_relate") === "A"), "fiel_save"));
  const prodAddon = safeName(text(rateAddons.find((addon) => text(addon, "fiel_relate") === "P"), "fiel_save"));
  let prodColumn = prodAddon;
  if (book.values.bookKey === BOOK.PURCH) {
    const purchase = (await loader.readTable(`SELECT fiel_save FROM |sys.db|addon_fld WHERE fiel_pos <> 'D' AND fiel_err ILIKE '%PBRFN,%' ORDER BY fiel_key LIMIT 1`))?.[0];
    if (purchase && safeName(text(purchase, "fiel_save"))) prodColumn = safeName(text(purchase, "fiel_save"));
  }
  const hasAc = acAddon !== "";
  const hasProd = prodColumn !== "";
  const partyName = hasAc && acCode > 0
    ? toText(displayValue(Object.values((await loader.readTable(`SELECT txt_${acAddon} FROM |sys.db|addon_data WHERE code = $1 LIMIT 1`, [acCode]))?.[0] ?? {})[0])).trim()
    : "";
  const sql = (value: string) => value.replace(/'/g, "''");
  // ProductChangeEffect "R": each party_rate query runs only while no rate is found, and only when the addons it needs exist
  // (1 party + product; 2 party + a/c addon + product addon; 3 a/c addon; 4 product addon; 5 a/c addon; 6 both; 7 product addon).
  const wanted: Record<number, boolean> = { 1: true, 2: hasAc && hasProd, 3: hasAc, 4: hasProd, 5: hasAc, 6: hasAc && hasProd, 7: hasProd };
  const rateField = book.values.bookKey === BOOK.PURCH ? "pr_prate" : "pr_rate";
  let rate = 0;
  let mrp = 0;
  let found = false;
  /** pr_slabperc of the party-rate hit, by the item-wise discount column it fills (int_col_Item_LessSlab1..4). */
  const slabPercs: Record<number, number> = {};
  for (const event of events) {
    const order = toInt(field(event, "control_query_sr"));
    const raw = toText(field(event, "fill_control_query"));
    const isPartyRate = /party_rate/i.test(raw);
    if (isPartyRate && (found || !wanted[order])) continue;
    if (!isPartyRate && /pricelist/i.test(raw) && rate > 0 && mrp > 0) continue;
    if (!isPartyRate && !/pricelist/i.test(raw)) continue;
    const query = `Select ${raw}`
      .replace(/'\|sys\.prate_addon_nm2\|'/gi, hasProd ? `key_${prodColumn}` : "null")
      .replace(/\|sys\.prate_addon_nm\|/gi, sql(partyName))
      .replace(/\|sys\.prod_key\|/gi, String(prodKey))
      .replace(/\|sys\.rate_stock_nat\|/gi, `'${stockNat}'`)
      .replace(/\|sys\.stock_nat\|/gi, `'${stockNat}'`);
    if (/\|sys\.ac_code\|/i.test(query) && acCode <= 0) continue;
    if (/\|sys\.prate_addon_nm1\|/i.test(query)) continue;
    const rows = (await loader.readTable(replaceEntryTokens(query, values))) ?? [];
    if (rows.length === 0) continue;
    if (isPartyRate) {
      const hit = rows[0];
      const figure = toDecimal(field(hit, rateField));
      if (figure > 0) { if (rate === 0) rate = figure; found = true; }
      const percent = (name: string) => toDecimal(field(hit, name));
      if (order === 4) { if (percent("pr_slabperc") > 0) slabPercs[1] = percent("pr_slabperc"); if (percent("pr_slabperc1") > 0) slabPercs[2] = percent("pr_slabperc1"); }
      if (order === 5 && percent("pr_slabperc") > 0) slabPercs[3] = percent("pr_slabperc");
      if (order === 6 && percent("pr_slabperc") > 0) slabPercs[4] = percent("pr_slabperc");
      if (order === 7 && mrp === 0 && toDecimal(field(hit, "pr_masterrate")) > 0) { mrp = toDecimal(field(hit, "pr_masterrate")); found = true; }
    } else {
      const rateColumn = stockNat === "A" ? "pl_prate" : "pl_srate";
      const uomColumn = stockNat === "A" ? "pl_puom" : "pl_suom";
      const ofUnit = rows.find((price) => toInt(field(price, uomColumn)) === rateUomKey && toDecimal(field(price, rateColumn)) > 0) ?? rows.find((price) => toDecimal(field(price, rateColumn)) > 0);
      if (rate === 0 && ofUnit) rate = toDecimal(field(ofUnit, rateColumn));
      const mrpRow = rows.find((price) => toInt(field(price, "pl_muom")) === rateUomKey && toDecimal(field(price, "pl_mrp")) > 0) ?? rows.find((price) => toDecimal(field(price, "pl_mrp")) > 0);
      if (mrp === 0 && mrpRow) mrp = toDecimal(field(mrpRow, "pl_mrp"));
    }
  }
  const family = loader.session.flags.productChildParent ? await productFamily(loader, prodKey, toDecimal(field(balance, "clsg_pcs"))) : undefined;
  return {
    ...choice,
    stock1: balance ? toText(displayValue(field(balance, "clsg_pcs"))) : "",
    stock2: balance ? toText(displayValue(field(balance, "clsg_pack"))) : "",
    ...(family ? { stockComb: family.stock, family: family.position } : {}),
    rate: rate > 0 ? String(rate) : "",
    mrp: mrp > 0 ? String(mrp) : "",
    ...(Object.keys(slabPercs).length > 0 ? { slabPercs } : {}),
  };
}

/**
 * Product parent / child: the combined closing stock (the same Stock - 1 figure, summed over the parent and its live children) and the product's
 * position. A child is a product whose txprod_id is another product; a parent is a product some live child points at; any other is None.
 */
async function productFamily(loader: Loader, prodKey: number, own: number): Promise<{ stock: string; position: "Parent" | "Child" | "None" }> {
  const self = (await loader.readTable(`SELECT COALESCE(txprod_id, 0) AS txprod_id FROM |sys.db|product_master WHERE prod_key = $1`, [prodKey]))?.[0];
  const up = toInt(field(self, "txprod_id"));
  const root = up > 0 && up !== prodKey ? up : prodKey;
  const sums = (await loader.readTable(
    `SELECT COUNT(*) FILTER (WHERE p.prod_key <> $1) AS members, COALESCE(SUM(b.clsg_pcs), 0) AS stock
       FROM |sys.db|product_master p LEFT JOIN |sys.db|prod_balance b ON b.prod_id = p.prod_key AND b.prec_flag = 'RP'
      WHERE p.prod_pos <> 'D' AND (p.prod_key = $1 OR (p.txprod_id = $1 AND p.prod_key <> $1))`,
    [root],
  ))?.[0];
  const members = toInt(field(sums, "members"));
  if (root !== prodKey) return { stock: toText(displayValue(field(sums, "stock"))), position: "Child" };
  if (members === 0) return { stock: String(own), position: "None" };
  return { stock: toText(displayValue(field(sums, "stock"))), position: "Parent" };
}

// ---------------------------------------------------------------------------------------
// Restore_Entry: an entry opened from Find / Edit

async function restoreQuery(loader: Loader, id: string): Promise<string> {
  return text((await loader.readTable(`SELECT query_string FROM ${SETUP_SCHEMA}.query_table WHERE BTRIM(query_prog_id) = $1`, [id]))?.[0], "query_string");
}

function controlValue(value: unknown): string {
  if (value instanceof Date) return formatDesktopDate(value);
  const shownValue = toText(displayValue(value)).trim();
  const date = /^\d{4}-\d{2}-\d{2}/.test(shownValue) ? parseDesktopDate(shownValue) : null;
  return date ? formatDesktopDate(date) : shownValue;
}

/**
 * The invoice style's RESTINV_01_LEDGER (header), _02_PRODLEDGER (product rows), _03_SLAB
 * (slab amounts; an item-wise row's amounts per product row) and _04_ADDON (account addons);
 * each control takes the column entry_control names for it (field_name), as the desktop's
 * field_restore_queryid does.
 */
/** Where a LINK register's new entry comes from: the source stock entry (process_key) and the source lines chosen from it (il_key; none: every pending line). */
export type LinkSource = Readonly<{ processKeys: readonly number[]; ilKeys: readonly number[] }>;

export async function restoreEntry(loader: Loader, entryName: string, firstCombo: EntryOption, uniqueKey: number, link?: LinkSource): Promise<RestoredEntry & { itemSlab: Record<number, Record<number, { perc: string; taxId: number; amount: string }>>; slabTax: Record<number, number> }> {
  if (entryName.trim().toUpperCase().startsWith("V")) return restoreVoucher(loader, entryName, firstCombo, uniqueKey);
  let book = await bookContext(loader, entryName, firstCombo);
  // A debit / credit note opens against the book it was saved with.
  let against: RestoredEntry["against"];
  if (book.entryFor === "DrCr") {
    const own = (await loader.readTable(`SELECT ag_bkcode, "TYPE" AS nature FROM |sys.db|ledger WHERE unique_key = $1 AND doc_pos <> 'D' LIMIT 1`, [uniqueKey]))?.[0];
    const code = toInt(field(own, "ag_bkcode"));
    if (code > 0) {
      const nature = toInt(field(own, "nature"));
      const names = await againstNames(loader, [code], [nature]);
      against = { code, nature, accountName: names.accounts.get(code) ?? "", natureText: names.kinds.get(nature) ?? "" };
      firstCombo = { ...firstCombo, against: { code, nature } };
      book = await bookContext(loader, entryName, firstCombo);
    }
  }
  // A stock register's entry (Job Stock In / Out ...) is a process row, not a ledger row: its unique key is process_key.
  // A LINK register (order to invoice ...) opens a new entry from its source stock entry (process row): the rows are the source's, still pending.
  const stock = !book.values.bookActual || link !== undefined;
  const properties = await entryProperties(loader, entryName);
  const entryId = toInt(field(properties, "entry_key"));
  const headerSql = stock
    ? (await restoreQuery(loader, "RESTINV_01_PROCESS")).replace(/\|sys\.process_key\|/gi, String(link ? link.processKeys[0] : uniqueKey))
    : (await restoreQuery(loader, "RESTINV_01_LEDGER")).replace(/\|sys\.@pkval_1\|/gi, String(uniqueKey));
  const header = (await loader.readTable(replaceEntryTokens(blankCoalesceAsText(headerSql), book.values)))?.[0];
  if (!header) throw new Error("The entry is not found (deleted, or not posted)");
  // The key the product, slab and addon rows hang on: led_key for an account book, process_key for a stock register.
  const ledKey = link ? link.processKeys[0] : stock ? uniqueKey : toInt(field(header, "led_key"));

  const controls = (await loader.readTable(`SELECT control_name, field_name FROM ${SETUP_SCHEMA}.entry_control WHERE entry_id = $1 AND add_active AND BTRIM(field_restore_queryid) = 'RESTINV_01_LEDGER'`, [entryId])) ?? [];
  const values: Record<string, string> = {};
  for (const control of controls) {
    const name = text(control, "control_name").toLowerCase();
    const column = text(control, "field_name").trim();
    if (!/^(cmb|dtp|tbx)_/.test(name) || column === "" || column.startsWith("(")) continue;
    values[name] = controlValue(field(header, column));
  }
  const partyCode = toInt(field(header, "code"));
  const addressId = stock ? toInt(field(header, "ent_address_id")) : toInt(field((await loader.readTable(`SELECT ent_address_id FROM |sys.db|ledger WHERE unique_key = $1 LIMIT 1`, [uniqueKey]))?.[0], "ent_address_id"));
  values.tbx_partyname = text(header, "name").trim();
  const docDate = values.dtp_date ?? "";
  const { taxGroup } = partyCode > 0 ? await partyTaxGroup(loader, partyCode, docDate) : { taxGroup: (loader.session.coGstReq ? "G" : "V") as "G" | "I" | "V" };

  // Product rows.
  const products = (await loader.readTable(replaceEntryTokens(blankCoalesceAsText((await restoreQuery(loader, "RESTINV_02_PRODLEDGER"))
    .replace(/\|sys\.query\.@pkval_1\|/gi, link ? `pled.process_id in (${link.processKeys.map((key) => Math.trunc(key)).join(",")})` : stock ? `pled.process_id=${ledKey}` : `pled.led_id=${ledKey}`).replace(/\|sys\.query\.@pkilval_1\|/gi, link && link.ilKeys.length > 0 ? ` and pled.il_key in (${link.ilKeys.map((key) => Math.trunc(key)).join(",")})` : "")
    // Job Stock In / Out show the rows by stock nature first (the received / issued lists).
    .replace("order by pled.il_serial", stock && /^JOB-/i.test(book.row ? text(book.row, "stkm_short") : "") ? "order by pled.stock_nat,pled.il_serial" : "order by pled.il_serial")), book.values))) ?? [];
  const stockNat = book.stockNat === "A" ? "A" : "L";
  const ext = link ? [] : (await loader.readTable(replaceEntryTokens(blankCoalesceAsText((await restoreQuery(loader, "RESTINV_03_SLAB"))
    .replace(/\|sys\.query\.@pkval_3\|/gi, stock ? `(ledext.process_id=${ledKey} or ledext.il_id in (select il_key from |sys.db|prod_ledger where process_id=${ledKey}))` : `ledext.led_id=${ledKey}`)), book.values))) ?? [];
  const itemSlab: Record<number, Record<number, { perc: string; taxId: number; amount: string }>> = {};
  const slab: Record<number, { perc: string; amount: string }> = {};
  const slabTax: Record<number, number> = {};
  for (const row of ext) {
    const slabKey = toInt(field(row, "slab_id"));
    const ilKey = toInt(field(row, "il_id"));
    const entry = { perc: toText(displayValue(field(row, "slab_perc"))), taxId: toInt(field(row, "tax_id")), amount: toText(displayValue(field(row, "slab_amt"))) };
    if (ilKey > 0) (itemSlab[ilKey] ??= {})[slabKey] = entry;
    else { slab[slabKey] = { perc: entry.perc, amount: entry.amount }; if (entry.taxId > 0) slabTax[slabKey] = entry.taxId; }
  }
  const lines = products.map((row) => {
    const cells: Record<string, string> = {};
    for (const [key, value] of Object.entries(row)) cells[key.toLowerCase()] = toText(displayValue(value)).trim();
    cells.prod_key = text(row, "prod_short").trim();
    // Bill Description (PRN_DESC,): what the row was saved with in il_prodcd.
    if (loader.session.flags.printDescription) { cells.prn_desc = cells.il_prodcd ?? ""; cells.prn_src = cells.print_desc ?? ""; }
    cells.uomentry_id = text(row, "qtyuom_desc").trim();
    cells.rateuom_id = text(row, "rateuom_desc").trim();
    cells._il_key = link ? "" : String(toInt(field(row, "il_key")));
    if (link) {
      // The source line (Link_Product_Rec): the pending quantity / factor / value come in, the line keeps where it came from for the Save.
      const quantity = toDecimal(field(row, "quantity"));
      const linked = toDecimal(field(row, "ag_qty"));
      const factor = toDecimal(field(row, "factor")) - toDecimal(field(row, "ag_fact"));
      const rate = toDecimal(field(row, "rate"));
      const value = toDecimal(field(row, "il_value"));
      const fixed = (n: number, places: number) => n.toFixed(places);
      cells.quantity = fixed(quantity - linked, 4);
      cells.factor = fixed(factor, 4);
      cells._max_qty = fixed(quantity - linked, 4);
      cells._max_factor = fixed(factor, 4);
      cells._file_qty = fixed(quantity, 4);
      cells._file_factor = fixed(toDecimal(field(row, "factor")), 4);
      cells._link_process = String(toInt(field(row, "process_id")) || link.processKeys[0]);
      cells._link_il = String(toInt(field(row, "il_key")));
      cells._link_uom = String(toInt(field(row, "uomentry_id")));
      if (linked > 0) cells.il_value = fixed(rate > 0 ? (Math.abs(value / rate - quantity) < 0.000001 ? (quantity - linked) * rate : factor * rate) : quantity > 0 ? (quantity - linked) * value / quantity : 0, 2);
    }
    // A stock register whose rows go either way: the +/- column shows each row's own direction.
    const rowNat = stock && book.stockNatBoth ? (text(row, "stock_nat") === "L" ? "L" : "A") : stockNat;
    if (stock && book.stockNatBoth) cells.prod_return = rowNat === "L" ? "-" : "+";
    const choice = choiceFrom({ ...row, qtyless_short: cells.uomentry_id, qtyadd_short: cells.uomentry_id, rateless_short: cells.rateuom_id, rateadd_short: cells.rateuom_id, product_tax_perc: field(row, "tax_perc") }, rowNat, {
      key: toInt(field(row, "prod_id")),
    });
    return { cells, product: choice };
  });

  // Account addons (addon_aentry: txt_<fiel_save> by the addon's key).
  const addon: Record<number, string> = {};
  const addonSql = (await restoreQuery(loader, "RESTINV_04_ADDON")).replace(/\|sys\.@pkval_1\|/gi, String(ledKey));
  const addonRow = link ? undefined : (await loader.readTable(replaceEntryTokens(stock ? addonSql.replace(/aona_ledid\s*=/i, "aona_processid =").replace(/aona_recid\s*=\s*'L'/i, "aona_recid = 'P'") : addonSql, book.values)))?.[0];
  if (addonRow) {
    const fields = (await loader.readTable(`SELECT fiel_key, fiel_save, fiel_type FROM |sys.db|addon_fld WHERE fiel_relate = 'A' AND fiel_pos <> 'D'`)) ?? [];
    for (const item of fields) {
      const save = text(item, "fiel_save").trim();
      // A list field keeps its text in txt_<name>; a typed field in input_<name>.
      const value = text(item, "fiel_type").toUpperCase() === "I" ? field(addonRow, `input_${save}`) : field(addonRow, `txt_${save}`);
      if (value !== undefined && value !== null) addon[toInt(field(item, "fiel_key"))] = toText(displayValue(value)).trim();
    }
  }
  // The TDS auto journal the entry passed: a JV pair made with it (imp_ledkey is the entry's ledger row); its one amount is the debit side's.
  let tdsAmount = "";
  if (!stock) {
    const jv = (await loader.readTable(`SELECT COALESCE(SUM(amount::numeric), 0) AS amount FROM |sys.db|ledger WHERE imp_ledkey = $1 AND book = 19 AND doc_series = 'JV' AND doc_pos = 'A' AND ac_dbcode = 1`, [ledKey]))?.[0];
    const amount = toDecimal(field(jv, "amount"));
    if (amount > 0) tdsAmount = amount.toFixed(2);
  }
  if (link) for (const name of ["cmb_series", "dtp_date", "tbx_number", "tbx_chlnno", "tbx_entryno", "dtp_chlndate", "dtp_entrydate"]) delete values[name];
  return { uniqueKey: link ? 0 : uniqueKey, ...(against ? { against } : {}), values, partyCode, addressId, shipTo: stock ? null : await readShipTo(loader, ledKey), taxGroup, lines, slab, addon, itemSlab, slabTax, tdsAmount };
}

/**
 * Restore_Entry of the voucher style (entry type V, the same program as the invoice): RESTVOU_01_LEDGER gives one row per account line
 * (doc_posting P; a Contra's second, book-side row is doc_posting A and is not a line), RESTVOU_02_ADDON the header addon row. Each header
 * control takes the column entry_control names for it (field_name) from the first row; the rows become the account grid.
 */
async function restoreVoucher(loader: Loader, entryName: string, firstCombo: EntryOption, uniqueKey: number): Promise<RestoredEntry & { itemSlab: Record<number, Record<number, { perc: string; taxId: number; amount: string }>>; slabTax: Record<number, number> }> {
  const book = await bookContext(loader, entryName, firstCombo);
  const entryId = toInt(field(await entryProperties(loader, entryName), "entry_key"));
  const sql = (await restoreQuery(loader, "RESTVOU_01_LEDGER")).replace(/\|sys\.@pkval_1\|/gi, String(Math.trunc(uniqueKey)));
  const rows = (await loader.readTable(replaceEntryTokens(blankCoalesceAsText(sql), book.values))) ?? [];
  if (rows.length === 0) throw new Error("The entry is not found (deleted, or not posted)");
  rows.sort((a, b) => toInt(field(a, "led_div")) - toInt(field(b, "led_div")) || toInt(field(a, "led_key")) - toInt(field(b, "led_key")));
  const header = rows[0];
  const controls = (await loader.readTable(`SELECT control_name, field_name FROM ${SETUP_SCHEMA}.entry_control WHERE entry_id = $1 AND add_active AND BTRIM(field_restore_queryid) = 'RESTVOU_01_LEDGER'`, [entryId])) ?? [];
  const values: Record<string, string> = {};
  for (const control of controls) {
    const name = text(control, "control_name").toLowerCase();
    const column = text(control, "field_name").trim();
    if (!/^(cmb|dtp|tbx)_/.test(name) || column === "" || column.startsWith("(")) continue;
    values[name] = controlValue(field(header, column)).trim();
  }
  if (values.cmb_rev_entry !== undefined) values.cmb_rev_entry = ({ R: "Regular", D: "Doc.Refund", N: "No Interest Calc" } as Record<string, string>)[values.cmb_rev_entry.toUpperCase()] ?? "Regular";
  const fixed2 = (amount: number) => (amount === 0 ? "" : amount.toFixed(2));
  const contra = toInt(field(header, "TYPE")) === 9;
  // The addon rows (aona_recid L, one per ledger row): the row's own fields (entrypos P, e.g. Sub Ledger) go with it, the header ones (entrypos L, e.g. Bank Name) come from the first row.
  const fields = (await loader.readTable(`SELECT fiel_key, fiel_save, fiel_type, fiel_entrypos FROM |sys.db|addon_fld WHERE fiel_relate = 'A' AND fiel_pos <> 'D'`)) ?? [];
  const addonOf = async (ledKey: number, entrypos: "P" | "L"): Promise<Record<number, string>> => {
    const out: Record<number, string> = {};
    const addonSql = (await restoreQuery(loader, "RESTVOU_02_ADDON")).replace(/\|sys\.@pkval_1\|/gi, String(ledKey));
    const addonRow = (await loader.readTable(replaceEntryTokens(addonSql, book.values)))?.[0];
    if (!addonRow) return out;
    for (const item of fields) {
      if (text(item, "fiel_entrypos").trim() !== entrypos) continue;
      const save = text(item, "fiel_save").trim();
      const value = text(item, "fiel_type").toUpperCase() === "I" ? field(addonRow, `input_${save}`) : field(addonRow, `txt_${save}`);
      if (value !== undefined && value !== null) out[toInt(field(item, "fiel_key"))] = toText(displayValue(value)).trim();
    }
    return out;
  };
  const addon = await addonOf(toInt(field(header, "led_key")), "L");
  const lines = [];
  for (const row of rows) {
    const amount = toDecimal(field(row, "amount"));
    const debit = toInt(field(row, "ac_dbcode")) === 1;
    const chq = parseDesktopDate(field(row, "chln_date"));
    const ledKey = toInt(field(row, "led_key"));
    const own = (await loader.readTable(`SELECT out_ag_outid, out_setoff::numeric AS setoff FROM |sys.db|outclear WHERE out_ledid = $1 AND COALESCE(out_ag_outid, 0) > 0 ORDER BY out_key`, [ledKey])) ?? [];
    lines.push({
      ledKey, code: toInt(field(row, "code")), book: toInt(field(row, "ac_book")), name: text(row, "name").trim(),
      debit: debit ? fixed2(amount) : "", credit: debit ? "" : fixed2(amount), chqNo: text(row, "doc_no1").trim(), chqDate: chq ? formatDesktopDate(chq) : "",
      addon: await addonOf(ledKey, "P"),
      setoffs: own.map((item) => ({ outKey: toInt(field(item, "out_ag_outid")), amount: toDecimal(field(item, "setoff")).toFixed(2) })),
    });
  }
  return {
    uniqueKey, values, partyCode: 0, addressId: 0, shipTo: null, taxGroup: "V", lines: [], slab: {}, addon, itemSlab: {}, slabTax: {}, tdsAmount: "",
    voucher: { contra, rows: lines },
  };
}

/**
 * Zoom from a report row (Comman_Entry with Zoom_Ledid): the register the voucher was entered in (its BOOK_CODE: the account of the book or of the link register
 * it was entered under) and the unique key that Restore_Entry opens it by.
 */
export async function zoomRegister(loader: Loader, options: readonly EntryOption[], ledKey: number): Promise<{ option: EntryOption; uniqueKey: number; against?: { code: number; nature: number; accountName: string; natureText: string } }> {
  const row = (await loader.readTable(`SELECT unique_key, book_code, ag_bkcode, "TYPE" AS nature FROM |sys.db|ledger WHERE led_key = $1 AND doc_pos <> 'D'`, [ledKey]))?.[0];
  if (!row) throw new Error("The voucher is not found (deleted, or not posted)");
  const option = options.find((entry) => Number(entry.value) === toInt(Loader.field(row, "book_code")));
  if (!option) throw new Error("The register of this voucher is not in this program's list");
  const uniqueKey = toInt(Loader.field(row, "unique_key"));
  // A debit / credit note carries what it is against (the sale or purchase account and its nature): taken from the entry itself, so the Returns panel is not asked.
  const code = toInt(Loader.field(row, "ag_bkcode"));
  if (code <= 0) return { option, uniqueKey };
  const nature = toInt(Loader.field(row, "nature"));
  const names = await againstNames(loader, [code], [nature]);
  return { option, uniqueKey, against: { code, nature, accountName: names.accounts.get(code) ?? "", natureText: names.kinds.get(nature) ?? "" } };
}
