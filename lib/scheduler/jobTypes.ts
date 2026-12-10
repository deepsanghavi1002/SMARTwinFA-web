import { expireReportJobs } from "./jobs/expireReportJobs.ts";

/**
 * The job types a user may pick for a schedule. Each entry is code the application owns: a schedule stores only the job type's name and its
 * parameters, never code. Add an entry here when a job is approved.
 */
export type JobRunContext = {
  scheduleId: number;
  userNo: number;
  parameters: Record<string, unknown>;
};

export type JobType = {
  description: string;
  run: (context: JobRunContext) => Promise<void>;
};

export const jobTypes: Record<string, JobType> = {
  "expire-report-jobs": expireReportJobs,
};

export function jobTypeNames(): string[] {
  return Object.keys(jobTypes).sort();
}
