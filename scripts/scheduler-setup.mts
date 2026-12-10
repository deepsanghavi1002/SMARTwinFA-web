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
import { applySchedulerMenu } from "../lib/scheduler/menu.ts";

// Reads .env.local for the connection settings; values already in the environment win. Values are not printed.
const envFile = path.resolve(".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    if (!/^\w+=/.test(line)) continue;
    const key = line.slice(0, line.indexOf("="));
    if (process.env[key] === undefined) process.env[key] = line.slice(line.indexOf("=") + 1).replace(/^"|"$/g, "");
  }
}

const migration = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations", "0003_smart_web_schedules.sql");

await transaction(async (client) => {
  // The migration file is wrapped in its own BEGIN/COMMIT, so run its statements without them inside this transaction.
  const sql = fs.readFileSync(migration, "utf8").replace(/^\s*BEGIN;/m, "").replace(/^\s*COMMIT;/m, "");
  await client.query(sql);
  const added = await applySchedulerMenu(client);
  console.log(added.length > 0 ? `Scheduler menu rows added: ${added.join(", ")}` : "Scheduler menu rows already present.");
}, { timeoutMs: 60000 });
console.log("Scheduler tables are in place (smart_web.user_schedule).");
process.exit(0);
