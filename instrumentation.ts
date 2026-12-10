/**
 * Runs once when the server starts (vinext calls register() before it handles requests). Starts the user Scheduler (lib/scheduler/engine.ts).
 *
 * pg-boss needs a long-running Node process, so this does nothing on the Cloudflare Workers runtime. Set SCHEDULER_ENABLED=false to keep
 * the scheduler off. A failure is logged and does not stop the server; the screen still works and the engine starts again on the next start.
 */
export async function register(): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") return;
  if (process.env.SCHEDULER_ENABLED === "false") return;
  const { logEvent, describeError } = await import("./lib/log.ts");
  try {
    const { startScheduler } = await import("./lib/scheduler/engine.ts");
    await startScheduler();
    logEvent("info", "Scheduler started", { action: "scheduler" });
  } catch (error) {
    logEvent("error", `Scheduler did not start: ${describeError(error).message}`, { action: "scheduler" });
  }
}
