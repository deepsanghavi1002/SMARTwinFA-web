import { PgBoss } from "pg-boss";
import { clientConfig } from "../db.ts";
import { describeError, logEvent } from "../log.ts";
import { jobTypes } from "./jobTypes.ts";
import { enabledSchedules, isActiveUser, loadSchedule } from "./store.ts";

/**
 * Runs the user schedules. Node process only: pg-boss needs a long-running process for its workers and maintenance timers, so this must not
 * be imported from a route bundled for the Workers runtime. startScheduler() is called once by the Node server.
 *
 * Every RECONCILE_MS the engine makes pg-boss match smart_web.user_schedule: enabled rows are registered (pg-boss upserts by key, so a changed
 * cron takes effect), and registered schedules without an enabled row are removed. A change made in the screen therefore reaches pg-boss
 * within one reconcile pass.
 */

const JOB_SCHEMA = "smart_web_jobs";
const QUEUE = "user-schedule";
const RECONCILE_MS = 60_000;

type ScheduledJob = { scheduleId: number };

let starting: Promise<PgBoss> | null = null;

export function startScheduler(): Promise<PgBoss> {
  if (!starting) {
    starting = (async () => {
      const boss = new PgBoss({ ...clientConfig(), schema: JOB_SCHEMA });
      boss.on("error", (error: unknown) => logEvent("error", describeError(error).message, { action: "scheduler" }));
      await boss.start();
      if (!(await boss.getQueue(QUEUE))) await boss.createQueue(QUEUE);
      await boss.work<ScheduledJob>(QUEUE, async (jobs) => {
        for (const job of jobs) await runSchedule(job.data.scheduleId);
      });
      await reconcile(boss);
      setInterval(() => {
        reconcile(boss).catch((error: unknown) => logEvent("error", describeError(error).message, { action: "scheduler" }));
      }, RECONCILE_MS).unref();
      return boss;
    })();
    starting.catch(() => {
      starting = null;
    });
  }
  return starting;
}

async function reconcile(boss: PgBoss): Promise<void> {
  const wanted = await enabledSchedules();
  const keep = new Set<string>();
  for (const schedule of wanted) {
    try {
      await boss.schedule(QUEUE, schedule.cron, { scheduleId: schedule.scheduleId } satisfies ScheduledJob, {
        key: String(schedule.scheduleId),
        tz: schedule.timeZone,
      });
      keep.add(String(schedule.scheduleId));
    } catch (error) {
      logEvent("warn", `Schedule ${schedule.scheduleId} not registered: ${describeError(error).message}`, { action: "scheduler" });
    }
  }
  for (const registered of await boss.getSchedules(QUEUE)) {
    if (registered.key && !keep.has(registered.key)) await boss.unschedule(QUEUE, registered.key);
  }
}

/** Runs one due schedule. Skips it when it was disabled or deleted, its user is gone, or its job type was removed. */
async function runSchedule(scheduleId: number): Promise<void> {
  const schedule = await loadSchedule(scheduleId);
  if (!schedule || !schedule.enabled) return;
  if (!(await isActiveUser(schedule.userNo))) {
    logEvent("warn", "Scheduled job skipped: user is not active", { action: "scheduler", scheduleId });
    return;
  }
  const jobType = jobTypes[schedule.jobType];
  if (!jobType) {
    logEvent("warn", "Scheduled job skipped: job type is not registered", { action: "scheduler", scheduleId });
    return;
  }
  await jobType.run({ scheduleId, userNo: schedule.userNo, parameters: schedule.parameters });
}
