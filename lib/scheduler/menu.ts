/**
 * The Scheduler menu rows, added to smart_setup.menumaster as a top-level menu, the same way the Payroll rows are (lib/payroll/menu.ts).
 * Rows are found by menushortname, so running the setup again adds nothing.
 */

export const SCHEDULER_TOP_SHORT_NAME = "MENU_SCHEDULER";
export const SCHEDULER_ACTION = "SCHEDULER";

export const SCHEDULER_MENU = [
  { text: "&SCHEDULER", actionCode: null, shortName: SCHEDULER_TOP_SHORT_NAME, parent: null },
  { text: "&My Schedules", actionCode: SCHEDULER_ACTION, shortName: "SCHED_MY", parent: SCHEDULER_TOP_SHORT_NAME },
] as const;

type Query = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** Adds the rows menumaster lacks. Call inside a transaction. Returns the short names added. */
export async function applySchedulerMenu(client: Query, setupSchema = "smart_setup"): Promise<string[]> {
  if (!/^[a-z_][a-z0-9_]*$/i.test(setupSchema)) throw new Error("The setup schema name is not valid");
  const table = `${setupSchema}.menumaster`;
  const existing = await client.query(`SELECT menuid, menushortname FROM ${table} WHERE menushortname = ANY($1)`, [SCHEDULER_MENU.map((row) => row.shortName)]);
  const idOf = new Map(existing.rows.map((row) => [String(row.menushortname), Number(row.menuid)]));
  const added: string[] = [];
  for (const row of SCHEDULER_MENU) {
    if (idOf.has(row.shortName)) continue;
    const next = (await client.query(`SELECT COALESCE(MAX(menuid), 0) + 1 AS id FROM ${table}`)).rows[0];
    const menuId = Number(next.id);
    await client.query(
      `INSERT INTO ${table} (menuid, parentid, menutext, actioncode, actionmenu, menushortname, menuhide, menuvisible, menuspecial, menudisplay)
       VALUES ($1, $2, $3, $4, $4, $5, '', '', false, false)`,
      [menuId, row.parent ? idOf.get(row.parent) ?? null : null, row.text, row.actionCode, row.shortName],
    );
    idOf.set(row.shortName, menuId);
    added.push(row.shortName);
  }
  return added;
}
