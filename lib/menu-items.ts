/**
 * Places application items in the menu tree (smart_setup.menumaster). Each item is a child of an existing menu, found by its short name.
 * Running it again changes nothing that is already in place. Menus that were retired are removed once nothing is under them.
 */

export type MenuItem = { text: string; actionCode: string; shortName: string; parent: string };

type Query = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export async function placeMenuItems(client: Query, items: readonly MenuItem[], retired: readonly string[], setupSchema = "smart_setup") {
  if (!/^[a-z_][a-z0-9_]*$/i.test(setupSchema)) throw new Error("The setup schema name is not valid");
  const table = `${setupSchema}.menumaster`;
  const names = [...items.map((item) => item.shortName), ...items.map((item) => item.parent), ...retired];
  const found = await client.query(`SELECT menuid, menushortname, parentid FROM ${table} WHERE menushortname = ANY($1)`, [names]);
  const idOf = new Map(found.rows.map((row) => [String(row.menushortname), Number(row.menuid)]));
  const parentOf = new Map(found.rows.map((row) => [String(row.menushortname), row.parentid === null ? null : Number(row.parentid)]));
  const added: string[] = [];
  const moved: string[] = [];
  for (const item of items) {
    const parentId = idOf.get(item.parent);
    if (parentId === undefined) throw new Error(`The menu ${item.parent} is not in menumaster`);
    const existing = idOf.get(item.shortName);
    if (existing !== undefined) {
      if (parentOf.get(item.shortName) !== parentId) {
        await client.query(`UPDATE ${table} SET parentid = $2 WHERE menuid = $1`, [existing, parentId]);
        moved.push(item.shortName);
      }
      continue;
    }
    const next = (await client.query(`SELECT COALESCE(MAX(menuid), 0) + 1 AS id FROM ${table}`)).rows[0];
    const menuId = Number(next.id);
    await client.query(
      `INSERT INTO ${table} (menuid, parentid, menutext, actioncode, actionmenu, menushortname, menuhide, menuvisible, menuspecial, menudisplay)
       VALUES ($1, $2, $3, $4, $4, $5, '', '', false, false)`,
      [menuId, parentId, item.text, item.actionCode, item.shortName],
    );
    idOf.set(item.shortName, menuId);
    added.push(item.shortName);
  }
  const removed: string[] = [];
  for (const name of retired) {
    const menuId = idOf.get(name);
    if (menuId === undefined) continue;
    const children = Number((await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE parentid = $1`, [menuId])).rows[0].n);
    if (children > 0) continue;
    await client.query(`DELETE FROM ${table} WHERE menuid = $1`, [menuId]);
    removed.push(name);
  }
  return { added, moved, removed };
}
