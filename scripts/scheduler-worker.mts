#!/usr/bin/env node

/**
 * Runs the user Scheduler in its own Node process: it registers every enabled schedule with pg-boss, runs the due ones, and keeps running
 * until it is stopped (Ctrl+C). Run it next to the web app:
 *
 *   node --experimental-strip-types scripts/scheduler-worker.mts
 *
 * The web app's dev server runs in a Cloudflare-style runtime where pg-boss cannot run, so the scheduler does not start there. A Docker or
 * other Node server also starts it (instrumentation.ts); running both is safe, since each due job is taken by one worker only.
 * The connection is read from .env.local, as for scripts/scheduler-setup.mts; values already in the environment win.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const envFile = path.resolve(".env.local");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    if (!/^\w+=/.test(line)) continue;
    const key = line.slice(0, line.indexOf("="));
    if (process.env[key] === undefined) process.env[key] = line.slice(line.indexOf("=") + 1).replace(/^"|"$/g, "");
  }
}

const { startScheduler } = await import("../lib/scheduler/engine.ts");
const { logEvent } = await import("../lib/log.ts");
await startScheduler();
logEvent("info", "Scheduler worker running", { action: "scheduler" });
