import { transaction } from "../../db.ts";
import { logEvent } from "../../log.ts";
import { expireJobs } from "../../report-mail/store.ts";
import type { JobType } from "../jobTypes.ts";

/**
 * Housekeeping for emailed reports (lib/report-mail). A report e-mail that the mailer never picked up, or that was left "running" after a
 * crash, is marked failed or unknown so the user can send it again. The same check runs when a report is queued; this runs it on a schedule
 * as well. It sends nothing.
 */
export const expireReportJobs: JobType = {
  description: "Mark stuck report e-mail jobs as failed or unknown",
  run: async () => {
    await transaction((client) => expireJobs(client), { timeoutMs: 30000 });
    logEvent("info", "Report e-mail jobs checked", { action: "scheduler" });
  },
};
