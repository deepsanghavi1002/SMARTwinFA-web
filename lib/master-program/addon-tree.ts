import type { Client } from "pg";
import { formatDesktopDate, formatDesktopTime, toInt } from "./legacy";

/**
 * One-field addon tree: a value of an addon field marked "TREE," (addon_fld.fiel_err) points to its parent value
 * through addon_sub.parent_id (empty or 0 = top). db/company/addon-tree.sql adds the columns.
 */

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

export async function hasColumn(client: Client, schema: string, table: string, column: string): Promise<boolean> {
  const found = await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3", [schema.toLowerCase(), table, column]);
  return found.rows.length > 0;
}

/** Whether a value that is not deleted sits under this one. */
export async function hasChildValues(client: Client, schema: string, subCode: number): Promise<boolean> {
  if (!(subCode > 0) || !(await hasColumn(client, schema, "addon_sub", "parent_id"))) return false;
  const child = await client.query(`SELECT 1 FROM ${schema}.addon_sub WHERE parent_id = $1 AND COALESCE(sub_pos, '') <> 'D' LIMIT 1`, [subCode]);
  return child.rows.length > 0;
}

/** MASTER_TREE_LEVEL: the level names of the tree fields, in smart_system.tree_level (common to all companies). */
export const TREE_LEVEL_PROGRAM = 55;

/** Whether a value of any company of this database still carries the level. */
export async function levelInUse(client: Client, levelId: number): Promise<boolean> {
  if (!(levelId > 0)) return false;
  const schemas = await client.query("SELECT table_schema FROM information_schema.columns WHERE table_name = 'addon_sub' AND column_name = 'level_id'");
  for (const { table_schema: schema } of schemas.rows as { table_schema: string }[]) {
    const used = await client.query(`SELECT 1 FROM "${schema.replace(/"/g, '""')}".addon_sub WHERE level_id = $1 AND COALESCE(sub_pos, '') <> 'D' LIMIT 1`, [levelId]);
    if (used.rows.length > 0) return true;
  }
  return false;
}

/** The message for a level number typed twice, in place of the database's constraint text. */
export const levelSaveError = (message: string) => (message.includes("tree_level_field_name_level_no_key") ? "This Level No already exists for the field" : message);

/**
 * For a tree field, its list query also reads the parent's name as label_extra (lib/combo-label.ts), so the drop-down
 * shows "Ujjain (Madhya Pradesh)" while the cell still holds and saves only "Ujjain". Other fields: the query unchanged.
 */
export async function treeListQuery(client: Client, schema: string, fieldKey: number, sql: string): Promise<string> {
  if (!(fieldKey > 0) || !(await hasColumn(client, schema, "addon_sub", "parent_id"))) return sql;
  const tree = await client.query(`SELECT 1 FROM ${schema}.addon_fld WHERE fiel_key = $1 AND CONCAT(',', UPPER(REPLACE(COALESCE(fiel_err, ''), ' ', ''))) LIKE '%,TREE,%'`, [fieldKey]);
  if (tree.rows.length === 0) return sql;
  return sql.replace(/\s+from\s+/i, (from) => `,(select p.sub_name from ${schema}.addon_sub p where p.sub_code=addon_sub.parent_id) as label_extra${from}`);
}

/** The ticked values of a tree field together with every value under them (ticking "West" covers its states and cities). */
export async function withChildValues(client: Client, schema: string, keys: readonly string[]): Promise<string[]> {
  const ids = keys.map((key) => toInt(key)).filter((id) => id > 0);
  if (ids.length === 0 || !(await hasColumn(client, schema, "addon_sub", "parent_id"))) return [...keys];
  // Only tree fields are walked; UNION ends the walk even if the data already holds a loop.
  const found = await client.query(
    `WITH RECURSIVE down AS (SELECT s.sub_code FROM ${schema}.addon_sub s JOIN ${schema}.addon_fld f ON f.fiel_key = s.para_id WHERE s.sub_code = ANY($1::int[]) AND CONCAT(',', UPPER(REPLACE(COALESCE(f.fiel_err, ''), ' ', ''))) LIKE '%,TREE,%' UNION SELECT c.sub_code FROM ${schema}.addon_sub c JOIN down ON c.parent_id = down.sub_code WHERE COALESCE(c.sub_pos, '') <> 'D') SELECT sub_code FROM down`,
    [ids],
  );
  const all = new Set(keys);
  for (const row of found.rows as { sub_code: unknown }[]) all.add(String(row.sub_code));
  return [...all];
}

/** The value's parent before a save (0 = top); null where the database has no tree columns. */
export async function parentOf(client: Client, schema: string, subCode: number): Promise<number | null> {
  if (!(subCode > 0) || !(await hasColumn(client, schema, "addon_sub", "parent_id"))) return null;
  const row = (await client.query(`SELECT parent_id FROM ${schema}.addon_sub WHERE sub_code = $1`, [subCode])).rows[0];
  return row ? toInt(row.parent_id) : null;
}

/**
 * After a value is written: refuse a parent that is not a value of the same field or that sits under this value
 * (a loop), and keep the move in addon_change (sub_code = the value, old / new addonkey = old / new parent).
 * Returns the statements written.
 */
export async function checkAndLogParent(client: Client, schema: string, subCode: number, before: number): Promise<string[]> {
  const after = await parentOf(client, schema, subCode);
  if (after === null || after === before) return [];
  if (after > 0) {
    const parent = await client.query(
      `SELECT 1 FROM ${schema}.addon_sub p JOIN ${schema}.addon_sub c ON c.sub_code = $2 AND c.para_id = p.para_id WHERE p.sub_code = $1 AND COALESCE(p.sub_pos, '') <> 'D'`,
      [after, subCode],
    );
    if (parent.rows.length === 0) throw new Error("Parent must be a value of the same addon field");
    // UNION (not UNION ALL) ends the walk even if the data already holds a loop.
    const loop = await client.query(
      `WITH RECURSIVE up AS (SELECT sub_code, parent_id FROM ${schema}.addon_sub WHERE sub_code = $1 UNION SELECT s.sub_code, s.parent_id FROM ${schema}.addon_sub s JOIN up ON s.sub_code = up.parent_id) SELECT 1 FROM up WHERE sub_code = $2`,
      [after, subCode],
    );
    if (loop.rows.length > 0) throw new Error("A value cannot be placed under itself or under a value below it");
  }
  if (!(await hasColumn(client, schema, "addon_change", "sub_code"))) return [];
  const now = new Date();
  const sql = `INSERT INTO ${schema}.addon_change (sub_code, old_addonkey, new_addonkey, effective_date, last_savedate, last_savetime) VALUES (${subCode}, ${before}, ${after}, ${quote(formatDesktopDate(now))}, ${quote(formatDesktopDate(now))}, ${quote(formatDesktopTime(now))})`;
  await client.query(sql);
  return [sql];
}
