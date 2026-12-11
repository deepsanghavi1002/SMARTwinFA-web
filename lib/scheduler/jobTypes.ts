import { showPopupMessage } from "./jobs/showPopupMessage.ts";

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
  /** Returns the reason the parameters are not acceptable, or null. Checked when the schedule is saved. */
  check?: (parameters: Record<string, unknown>) => string | null;
  run: (context: JobRunContext) => Promise<void>;
};

export const jobTypes: Record<string, JobType> = {
  "show-popup-message": showPopupMessage,
};

export function jobTypeNames(): string[] {
  return Object.keys(jobTypes).sort();
}
