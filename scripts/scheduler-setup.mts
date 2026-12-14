#!/usr/bin/env node

/**
 * Sets up the user Scheduler: creates smart_web.user_schedule (db/migrations/0003_smart_web_schedules.sql) and adds the Scheduler menu rows to
 * smart_setup.menumaster (lib/scheduler/menu.ts). Safe to run again.
 *
 *   node --experimental-strip-types scripts/scheduler-setup.mts
 *
 * The connection is DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD, else DATABASE_URL with DB_PASSWORD (environment or .env.local).
 * Back up the database before the first real run.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { transaction } from "../lib/db.ts";
import { placeMenuItems } from "../lib/menu-items.ts";
import { SCHEDULER_MENU_ITEMS, SCHEDULER_RETIRED_MENUS } from "../lib/scheduler/menu.ts";
import { CHAT_MENU_ITEMS, CHAT_RETIRED_MENUS } from "../lib/chat/menu.ts";

// Reads .env.local for the connection settings; values already in the environment win. Values are not printed.
const envFile = path.resolve(".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    if (!/^\w+=/.test(line)) continue;
    const key = line.slice(0, line.indexOf("="));
    if (process.env[key] === undefined) process.env[key] = line.slice(line.indexOf("=") + 1).replace(/^"|"$/g, "");
  }
}

const migrations = ["0003_smart_web_schedules.sql", "0004_smart_web_notifications.sql", "0005_smart_web_chat.sql", "0006_smart_web_chat_transfer.sql"].map((name) =>
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations", name),
);

await transaction(async (client) => {
  // Each migration file is wrapped in its own BEGIN/COMMIT, so run its statements without them inside this transaction.
  for (const file of migrations) {
    const sql = fs.readFileSync(file, "utf8").replace(/^\s*BEGIN;/m, "").replace(/^\s*COMMIT;/m, "");
    await client.query(sql);
  }
  const scheduler = await placeMenuItems(client, SCHEDULER_MENU_ITEMS, SCHEDULER_RETIRED_MENUS);
  console.log(`Scheduler menu: added ${scheduler.added.join(", ") || "none"}, moved ${scheduler.moved.join(", ") || "none"}, removed ${scheduler.removed.join(", ") || "none"}`);
  const chat = await placeMenuItems(client, CHAT_MENU_ITEMS, CHAT_RETIRED_MENUS);
  console.log(`Chat menu: added ${chat.added.join(", ") || "none"}, moved ${chat.moved.join(", ") || "none"}, removed ${chat.removed.join(", ") || "none"}`);
}, { timeoutMs: 60000 });
console.log("Scheduler tables are in place (smart_web.user_schedule, smart_web.notification).");
process.exit(0);
