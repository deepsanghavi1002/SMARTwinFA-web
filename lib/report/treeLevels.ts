import { toText } from "../master-program/legacy";
import type { ResultRow, ResultTable } from "./call";
import { sqlServerCompare } from "./formula";
import type { ReportPlan } from "./generate";
import { hasColumn } from "../master-program/addon-tree";

/**
 * Subtotals for a tree addon (Area): when a ticked value has others under it, its one group column
 * (SMART_SELECTED_ADDON<n>, the value the party carries) becomes a column for each level from the
 * ticked value down (West > Maharashtra > Mumbai), so buildOutput puts a subtotal under each city,
 * each state and the ticked value, with a heading over each. Other addon groups move along.
 * Runs on the report's finished rows, so every report gets it alike.
 */
export const ADDON_LEVELS = 8;
const column = (level: number) => `SMART_SELECTED_ADDON${level + 1}`;
const same = (value: unknown) => toText(value).trim().toUpperCase();
const HEADING = /^ADDON_(\d+)$/i;

interface Tree { slot: number; paths: Map<string, string[]>; captions: string[] }

/**
 * Each value's names from its highest ticked ancestor down to itself, and what each depth is called.
 * A value below the top level that has no parent (a State with no Zone) goes under "(No Zone)".
 */
async function treeOf(loader: Parameters<typeof applyTreeLevels>[0], schema: string, slot: number, ticked: readonly string[]): Promise<Tree> {
  const ids = ticked.map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (!(await hasColumn(loader.client, schema, "addon_sub", "parent_id"))) return { slot, paths: new Map(), captions: [] };
  const found = await loader.client.query(
    `WITH RECURSIVE down AS (SELECT sub_code, parent_id FROM ${schema}.addon_sub WHERE sub_code = ANY($1::int[]) UNION SELECT c.sub_code, c.parent_id FROM ${schema}.addon_sub c JOIN down ON c.parent_id = down.sub_code WHERE COALESCE(c.sub_pos, '') <> 'D') SELECT s.sub_code, s.sub_name, s.para_id, down.parent_id, t.level_name, t.level_no FROM down JOIN ${schema}.addon_sub s ON s.sub_code = down.sub_code LEFT JOIN smart_system.tree_level t ON t.level_id = s.level_id`,
    [ids],
  );
  const rows = found.rows as { sub_code: number; sub_name: string | null; para_id: number; parent_id: number | null; level_name: string | null; level_no: number | null }[];
  const levels = (await loader.client.query(
    `SELECT t.level_no, t.level_name FROM smart_system.tree_level t JOIN ${schema}.addon_fld f ON UPPER(BTRIM(t.field_name)) = UPPER(BTRIM(f.fiel_name)) WHERE f.fiel_key = $1 ORDER BY t.level_no`,
    [rows[0]?.para_id ?? 0],
  )).rows as { level_no: number; level_name: string | null }[];
  // Only when the top level is among those ticked: ticks that start lower down have no place above them to fill.
  const fromTop = rows.some((row) => Number(row.level_no) === 1);
  const byId = new Map(rows.map((row) => [Number(row.sub_code), row]));
  const paths = new Map<string, string[]>();
  const names: Map<string, number>[] = [];
  for (const row of rows) {
    const chain = [row];
    for (let at = row; at.parent_id !== null && chain.length < ADDON_LEVELS;) {
      const parent = byId.get(Number(at.parent_id));
      if (!parent || chain.includes(parent)) break;
      chain.unshift(parent);
      at = parent;
    }
    // A value with no parent that is not a top one (nor given a level: it is taken as the lowest).
    const rootLevel = Number(chain[0].level_no ?? levels[levels.length - 1]?.level_no ?? 1);
    const missing = fromTop && chain[0].parent_id === null ? levels.filter((level) => Number(level.level_no) < rootLevel).map((level) => toText(level.level_name).trim()) : [];
    paths.set(same(row.sub_name), [...missing.map((level) => `(No ${level})`), ...chain.map((link) => toText(link.sub_name).trim())]);
    missing.forEach((level, depth) => { (names[depth] ??= new Map()).set(level, (names[depth].get(level) ?? 0) + 1); });
    chain.forEach((link, at) => {
      const depth = at + missing.length;
      const level = toText(link.level_name).trim();
      (names[depth] ??= new Map()).set(level, (names[depth].get(level) ?? 0) + 1);
    });
  }
  const captions = names.map((count) => [...count.entries()].filter(([name]) => name !== "").sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
  return { slot, paths, captions };
}

/**
 * A closing or narration row carries no group values of its own (the closing takes them from the row
 * above, in buildOutput). It gets them here, so that it stays under its party when rows are regrouped.
 */
function carryGroups(table: ResultTable): void {
  const type = table.name("ROW_DATA_TYPE");
  const columns = [0, 1, 2, 3].map((slot) => table.name(column(slot))).filter((name): name is string => name !== undefined);
  if (!type || columns.length === 0) return;
  for (let index = 1; index < table.rows.length; index += 1) {
    const row = table.rows[index];
    if (!/^(CLOSING|NARRATION)/i.test(toText(row[type])) || columns.some((name) => same(row[name]) !== "")) continue;
    for (const name of columns) row[name] = table.rows[index - 1][name];
  }
}

/**
 * Every value of an addon was ticked: the rows with none are headed "(No <addon>)", with a heading
 * row over them wherever the report puts one over each value. keepLast puts them at the end.
 */
function fillBlanks(plan: ReportPlan, table: ResultTable): void {
  const type = table.name("ROW_DATA_TYPE");
  for (const { slot, name } of plan.call.blankAddons) {
    const target = table.name(column(slot));
    if (!target) continue;
    const label = `(No ${name})`;
    const kindOf = (row: ResultRow) => (type ? toText(row[type]).toUpperCase() : "");
    const headingSlot = (row: ResultRow) => Number(HEADING.exec(kindOf(row))?.[1] ?? 0) - 1;
    const blank = new Set<ResultRow>();
    for (const row of table.rows) {
      const heading = headingSlot(row);
      // Totals, gaps and the headings of the groups outside this one have no value here by design.
      if (/^(FT|ST|GAP|TOTAL)/.test(kindOf(row)) || (heading >= 0 && heading < slot) || same(row[target]) !== "") continue;
      row[target] = label;
      blank.add(row);
      if (heading === slot) for (const cell of ["NAME", "FULL_DOCNO"]) { const at = table.name(cell); if (at && same(row[at]) === "") row[at] = label; }
    }
    const model = table.rows.find((row) => headingSlot(row) === slot && !blank.has(row));
    if (!model) continue;
    const outer = (row: ResultRow) => [0, 1, 2, 3].filter((level) => level < slot).map((level) => { const at = table.name(column(level)); return at ? same(row[at]) : ""; }).join("\u0001");
    const headed = new Set(table.rows.filter((row) => headingSlot(row) === slot && blank.has(row)).map(outer));
    const old = toText(model[target]);
    const rows: ResultRow[] = [];
    for (const row of table.rows) {
      if (blank.has(row) && !headed.has(outer(row))) {
        headed.add(outer(row));
        const heading: ResultRow = { ...model };
        for (const [cell, value] of Object.entries(heading)) if (typeof value === "string" && old !== "" && same(value) === same(old)) heading[cell] = label;
        for (let level = 0; level < 4; level += 1) { const at = table.name(column(level)); if (at) heading[at] = level <= slot ? row[at] : ""; }
        rows.push(heading);
      }
      rows.push(row);
    }
    table.rows = rows;
  }
}

/**
 * Each group kept together, "(No ...)" after every named one, so the figures with no value are found
 * at the bottom. A tree's levels go by name; anything else keeps the order the report gave it.
 */
function keepLast(plan: ReportPlan, table: ResultTable): void {
  const type = table.name("ROW_DATA_TYPE");
  const addons = plan.grouping.filter((name) => /^SMART_SELECTED_ADDON\d+$/i.test(name)).map((name) => name.toLowerCase());
  const last = plan.grouping.reduce((found, name, at) => (addons.includes(name.toLowerCase()) ? at : found), -1);
  if (last < 0) return;
  const sortOn = plan.grouping.slice(0, last + 1).map((name) => table.name(name) ?? name);
  const byName = new Set(plan.call.treeColumns);
  const ranks = sortOn.map((name) => {
    const rank = new Map<string, number>();
    for (const row of table.rows) if (!rank.has(toText(row[name]))) rank.set(toText(row[name]), rank.size);
    return rank;
  });
  // A heading has nothing below its own level: first. A total the report made itself stays at the end.
  const place = (row: ResultRow, value: string) => (type && /^(FT|TOTAL)/i.test(toText(row[type])) ? 3 : value === "" ? 0 : /^\(No /i.test(value) ? 2 : 1);
  const heading = (row: ResultRow) => Number(type !== undefined && HEADING.test(toText(row[type])));
  const indexed = table.rows.map((row, index) => ({ row, index }));
  indexed.sort((a, b) => {
    for (let at = 0; at < sortOn.length; at += 1) {
      const x = toText(a.row[sortOn[at]]), y = toText(b.row[sortOn[at]]);
      const order = place(a.row, x) - place(b.row, y) || (byName.has(sortOn[at]) ? sqlServerCompare(x, y) : ranks[at].get(x)! - ranks[at].get(y)!);
      if (order !== 0) return order;
    }
    return heading(b.row) - heading(a.row) || a.index - b.index;
  });
  table.rows = indexed.map((entry) => entry.row);
}

export async function applyTreeLevels(loader: { client: import("pg").Client; session: { companySchema: string } }, plan: ReportPlan, table: ResultTable): Promise<void> {
  const { call } = plan;
  if (call.treeGroups.length > 0) carryGroups(table);
  fillBlanks(plan, table);
  if (call.treeGroups.length > 0) await splitLevels(loader, plan, table);
  if (call.treeGroups.length > 0 || call.blankAddons.length > 0) keepLast(plan, table);
}

/** A column and a heading row for each level of each tree group. */
async function splitLevels(loader: Parameters<typeof applyTreeLevels>[0], plan: ReportPlan, table: ResultTable): Promise<void> {
  const { call } = plan;
  // The groups ticked: a report may carry the other group columns too, empty.
  const slots = [0, 1, 2, 3].filter((slot) => call.headingAddon[slot] !== "" && table.has(column(slot)));
  if (slots.length === 0) return;
  const trees = new Map<number, Tree>();
  for (const group of call.treeGroups) {
    if (!slots.includes(group.slot)) continue;
    const tree = await treeOf(loader, loader.session.companySchema, group.slot, group.ticked);
    if (tree.captions.length > 1) trees.set(group.slot, tree);
  }
  if (trees.size === 0) return;

  // Where each old group column goes: one column, or one for each depth of its tree.
  const layout: { slot: number; start: number; depth: number }[] = [];
  let next = 0;
  for (const slot of slots) {
    const depth = trees.get(slot)?.captions.length ?? 1;
    layout.push({ slot, start: next, depth });
    next += depth;
  }
  if (next > ADDON_LEVELS) return;

  const noValue = new Map(call.blankAddons.map((blank) => [blank.slot, `(No ${blank.name})`]));
  const old = slots.map((slot) => table.name(column(slot))!);
  const added = Array.from({ length: next }, (_, level) => table.addColumn(column(level)));
  const spread = (values: readonly unknown[]): unknown[] => layout.flatMap(({ slot, depth }, at) => {
    const tree = trees.get(slot);
    if (!tree) return [values[at]];
    // Those with no value at all: "(No Zone)", "(No State)", "(No City)".
    if (noValue.has(slot) && same(values[at]) === same(noValue.get(slot))) return Array.from({ length: depth }, (_, level) => `(No ${tree.captions[level] || `Level ${level + 1}`})`);
    const path = tree.paths.get(same(values[at])) ?? (same(values[at]) === "" ? [] : [toText(values[at])]);
    // A party tagged higher up (at the State, say) gets its own "(No City)" line, so it folds and totals like the rest.
    return Array.from({ length: depth }, (_, level) => path[level] ?? (path.length === 0 ? "" : `(No ${tree.captions[level] || `Level ${level + 1}`})`));
  });

  const type = table.name("ROW_DATA_TYPE");
  const made = new Set<string>();
  const out: { row: ResultRow; heading: boolean }[] = [];
  for (const row of table.rows) {
    const values = old.map((name) => row[name]);
    const wide = spread(values);
    const match = type ? HEADING.exec(toText(row[type])) : null;
    for (const name of old) delete row[name];
    added.forEach((name, level) => { row[name] = wide[level]; });
    if (!match) { out.push({ row, heading: false }); continue; }
    // A heading row of an old group: one over each level of that group's value.
    const at = slots.indexOf(Number(match[1]) - 1);
    if (at < 0) { out.push({ row, heading: true }); continue; }
    const { start, depth } = layout[at];
    const leaf = toText(values[at]);
    for (let level = start; level < start + depth; level += 1) {
      const name = toText(wide[level]);
      if (name === "") break;
      const key = wide.slice(0, level + 1).map(same).join("\u0001");
      if (made.has(key)) continue;
      made.add(key);
      const heading: ResultRow = { ...row };
      for (const [cell, value] of Object.entries(row)) if (typeof value === "string" && same(value) === same(leaf) && leaf !== "") heading[cell] = name;
      added.forEach((target, index) => { heading[target] = index <= level ? wide[index] : ""; });
      heading[type!] = `ADDON_${level + 1}`;
      out.push({ row: heading, heading: true });
    }
  }
  table.rows = out.map((entry) => entry.row);

  const grouping = plan.grouping.flatMap((name) => {
    const at = slots.findIndex((slot) => column(slot).toLowerCase() === name.toLowerCase());
    return at < 0 ? [name] : added.slice(layout[at].start, layout[at].start + layout[at].depth);
  });
  plan.grouping.splice(0, plan.grouping.length, ...grouping);

  // What each new column is called (the State, the City ...), and which may be blank (a party with no value).
  call.treeColumns = added.filter((_, level) => layout.some(({ slot, start, depth }) => trees.has(slot) && level >= start && level < start + depth));
  call.addonCaptions = layout.flatMap(({ slot, depth }) => Array.from({ length: depth }, (_, level) => trees.get(slot)?.captions[level] ?? ""));
}
