import { toInt, toText } from "../master-program/legacy";
import type { ResultRow, ResultTable } from "./call";
import type { ReportPlan } from "./generate";
import type { Loader } from "../master-program/load";

/**
 * Product parent / child (company setup item_para PROD_CHILD_PARENT,): the Stock report's Summary (17) gets three columns after the closing
 * quantity and unit - the closing stock of the whole family (the parent and all its children, as the report lists them), the product's
 * position (Parent, Child or None) and, for the parent and each child, its Popularity: its closing quantity as a percentage of the family's combined closing stock (a family's percentages total 100.00).
 * A child is a live product whose txprod_id is another product; a parent is a product some child points at.
 */
export const FAMILY_COLUMNS = { combined: "COMBINED_STOCK", position: "POSITION", popularity: "POPULARITY_%" } as const;

const number = (value: unknown) => Number(String(value ?? "").replace(/,/g, "")) || 0;

export async function applyProductFamily(loader: Loader, plan: ReportPlan, table: ResultTable): Promise<void> {
  const { call } = plan;
  if (call.reportKey !== 17 || !loader.session.flags.productChildParent) return;
  if (!(call.fcText.toUpperCase() === "SUMMARY" || call.fcValue === 2)) return;
  if (!table.has("PROD_KEY") || !table.has("CLSG_QTY")) return;

  const pairs = (await loader.client.query(
    `SELECT prod_key, txprod_id FROM ${loader.session.companySchema}.product_master WHERE prod_pos <> 'D' AND COALESCE(txprod_id, 0) > 0 AND txprod_id <> prod_key`,
  )).rows as { prod_key: number; txprod_id: number }[];
  const parentOf = new Map(pairs.map((pair) => [toInt(pair.prod_key), toInt(pair.txprod_id)]));
  const parents = new Set(parentOf.values());
  const rootOf = (key: number) => parentOf.get(key) ?? key;

  const closing = new Map<number, number>();
  for (const row of table.rows) {
    const key = toInt(table.get(row, "PROD_KEY"));
    if (!(key > 0)) continue;
    const root = rootOf(key);
    closing.set(root, (closing.get(root) ?? 0) + number(table.get(row, "CLSG_QTY")));
  }

  // Parent-Childwise group summary: the family a row belongs to (the parent's product name; "(No Parent)" for the rest, which go last).
  const grouped = call.checkQuery.includes("CHK_PARENT_CHILD,");
  const names = new Map<number, string>();
  if (grouped) {
    for (const row of table.rows) if (toInt(table.get(row, "PROD_KEY")) > 0) names.set(toInt(table.get(row, "PROD_KEY")), toText(table.get(row, "SMART_SELECTED_PRODUCT") ?? table.get(row, "PROD_SHORT")));
    const missing = [...new Set(parentOf.values())].filter((key) => !names.has(key));
    if (missing.length > 0) {
      const found = (await loader.client.query(`SELECT prod_key, prod_short FROM ${loader.session.companySchema}.product_master WHERE prod_key = ANY($1::int[])`, [missing])).rows as { prod_key: number; prod_short: string }[];
      for (const row of found) names.set(toInt(row.prod_key), toText(row.prod_short));
    }
  }
  table.addColumn(FAMILY_COLUMNS.combined);
  table.setKind(FAMILY_COLUMNS.combined, "decimal");
  table.addColumn(FAMILY_COLUMNS.position);
  table.setKind(FAMILY_COLUMNS.popularity, "decimal");
  const shares = new Map<number, { row: ResultRow; value: number }[]>();
  for (const row of table.rows) {
    const key = toInt(table.get(row, "PROD_KEY"));
    if (!(key > 0)) { for (const name of Object.values(FAMILY_COLUMNS)) table.set(row, name, null); continue; }
    const child = parentOf.has(key);
    const position = child ? "Child" : parents.has(key) ? "Parent" : "None";
    const root = rootOf(key);
    table.set(row, FAMILY_COLUMNS.combined, position === "None" ? number(table.get(row, "CLSG_QTY")) : closing.get(root) ?? 0);
    table.set(row, FAMILY_COLUMNS.position, position);
    const family = closing.get(root) ?? 0;
    table.set(row, FAMILY_COLUMNS.popularity, null);
    if (position === "None" || !(family > 0)) continue;
    const value = Math.round((number(table.get(row, "CLSG_QTY")) / family) * 10000) / 100;
    table.set(row, FAMILY_COLUMNS.popularity, value);
    shares.set(root, [...(shares.get(root) ?? []), { row, value }]);
  }
  if (grouped) {
    const outer = ["SMART_SELECTED_ADDON1", "SMART_SELECTED_ADDON2", "SMART_SELECTED_ADDON3", "SMART_SELECTED_ADDON4"].filter((name) => table.has(name));
    const label = new Map<ResultRow, { text: string; none: boolean; parent: boolean }>();
    for (const row of table.rows) {
      const key = toInt(table.get(row, "PROD_KEY"));
      const position = toText(table.get(row, FAMILY_COLUMNS.position));
      const none = !(key > 0) || position === "None" || position === "";
      label.set(row, { text: none ? "(No Parent)" : names.get(rootOf(key)) ?? "", none, parent: position === "Parent" });
      table.set(row, "SMART_PARENT_GROUP", label.get(row)!.text);
    }
    const at = new Map(table.rows.map((row, index) => [row, index]));
    const text = (row: ResultRow, name: string) => toText(table.get(row, name));
    table.rows.sort((a, b) => {
      for (const name of outer) { const order = text(a, name).localeCompare(text(b, name)); if (order !== 0) return order; }
      const x = label.get(a)!, y = label.get(b)!;
      if (x.none !== y.none) return x.none ? 1 : -1;
      const family = x.text.localeCompare(y.text);
      if (family !== 0) return family;
      if (x.parent !== y.parent) return x.parent ? -1 : 1;
      return at.get(a)! - at.get(b)!;
    });
  }
  // Rounded to 2 decimals the shares can miss 100.00 by a cent or two: the largest share takes the difference.
  for (const members of shares.values()) {
    const gap = Math.round((100 - members.reduce((sum, member) => sum + member.value, 0)) * 100) / 100;
    if (gap === 0 || Math.abs(gap) > 0.5) continue;
    const largest = members.reduce((best, member) => (member.value > best.value ? member : best));
    table.set(largest.row, FAMILY_COLUMNS.popularity, Math.round((largest.value + gap) * 100) / 100);
  }
}
