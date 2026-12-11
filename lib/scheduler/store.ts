import { query } from "../db.ts";
import { jobTypes } from "./jobTypes.ts";

/**
 * The user's schedules, kept in smart_web.user_schedule. This module only reads and writes rows, so it is safe to import from a route
 * bundled for the Workers runtime. The Node process (lib/scheduler/engine.ts) turns the enabled rows into pg-boss schedules.
 */

export type UserSchedule = {
  scheduleId: number;
  userNo: number;
  jobType: string;
  cron: string;
  timeZone: string;
  parameters: Record<string, unknown>;
  enabled: boolean;
};

const COLUMNS = `schedule_id, user_no, job_type, cron, time_zone, parameters, enabled`;

function toSchedule(row: Record<string, unknown>): UserSchedule {
  return {
    scheduleId: Number(row.schedule_id),
    userNo: Number(row.user_no),
    jobType: String(row.job_type),
    cron: String(row.cron),
    timeZone: String(row.time_zone),
    parameters: (row.parameters ?? {}) as Record<string, unknown>,
    enabled: Boolean(row.enabled),
  };
}

/** The user number of the operator a session works as, or null when that login is not an active operator in smart_system.user_master. */
export async function resolveUserNo(operatorLogin: string): Promise<number | null> {
  const rows = (
    await query(
      `SELECT user_no FROM smart_system.user_master WHERE UPPER(BTRIM(login_name)) = UPPER($1) AND COALESCE(BTRIM(user_pos), 'A') <> 'D' LIMIT 1`,
      [operatorLogin],
    )
  ).rows;
  return rows.length > 0 ? Number(rows[0].user_no) : null;
}

/** Five cron fields (minute hour day month weekday). Pattern-checked here; pg-boss rejects anything it cannot parse when the engine registers it. */
export function validCron(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => /^[0-9*/,\-A-Za-z]+$/.test(field));
}

export function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export async function listUserSchedules(userNo: number): Promise<UserSchedule[]> {
  return (await query(`SELECT ${COLUMNS} FROM smart_web.user_schedule WHERE user_no = $1 ORDER BY schedule_id`, [userNo])).rows.map(toSchedule);
}

/** Every enabled schedule, for the engine to register. */
export async function enabledSchedules(): Promise<UserSchedule[]> {
  return (await query(`SELECT ${COLUMNS} FROM smart_web.user_schedule WHERE enabled`)).rows.map(toSchedule);
}

export async function loadSchedule(scheduleId: number, userNo?: number): Promise<UserSchedule | null> {
  const params: unknown[] = [scheduleId];
  let sql = `SELECT ${COLUMNS} FROM smart_web.user_schedule WHERE schedule_id = $1`;
  if (userNo !== undefined) {
    params.push(userNo);
    sql += " AND user_no = $2";
  }
  const row = (await query(sql, params)).rows[0];
  return row ? toSchedule(row) : null;
}

export async function createUserSchedule(input: {
  userNo: number;
  jobType: string;
  cron: string;
  timeZone?: string;
  parameters?: Record<string, unknown>;
}): Promise<UserSchedule> {
  const timeZone = input.timeZone?.trim() || "Asia/Kolkata";
  const jobType = jobTypes[input.jobType];
  if (!jobType) throw new Error(`Unknown job type: ${input.jobType}`);
  const problem = jobType.check?.(input.parameters ?? {}) ?? null;
  if (problem) throw new Error(problem);
  if (!validCron(input.cron)) throw new Error("The schedule must be five cron fields, for example 0 2 * * *");
  if (!validTimeZone(timeZone)) throw new Error(`Unknown time zone: ${timeZone}`);
  const row = (
    await query(
      `INSERT INTO smart_web.user_schedule (user_no, job_type, cron, time_zone, parameters, created_by_user_no)
       VALUES ($1, $2, $3, $4, $5::jsonb, $1) RETURNING ${COLUMNS}`,
      [input.userNo, input.jobType, input.cron.trim(), timeZone, JSON.stringify(input.parameters ?? {})],
    )
  ).rows[0];
  return toSchedule(row);
}

/** Turns a schedule on or off. Only its owner may change it. */
export async function setUserScheduleEnabled(scheduleId: number, userNo: number, enabled: boolean): Promise<UserSchedule | null> {
  const row = (
    await query(
      `UPDATE smart_web.user_schedule SET enabled = $3, updated_at = now() WHERE schedule_id = $1 AND user_no = $2 RETURNING ${COLUMNS}`,
      [scheduleId, userNo, enabled],
    )
  ).rows[0];
  return row ? toSchedule(row) : null;
}

/** Removes a schedule. Only its owner may delete it. */
export async function deleteUserSchedule(scheduleId: number, userNo: number): Promise<boolean> {
  const result = await query(`DELETE FROM smart_web.user_schedule WHERE schedule_id = $1 AND user_no = $2`, [scheduleId, userNo]);
  return (result.rowCount ?? 0) > 0;
}

/** Whether the user still exists and is not marked deleted (user_pos 'D') in smart_system.user_master. */
export async function isActiveUser(userNo: number): Promise<boolean> {
  return (await query(`SELECT 1 FROM smart_system.user_master WHERE user_no = $1 AND COALESCE(BTRIM(user_pos), 'A') <> 'D'`, [userNo])).rows.length > 0;
}
