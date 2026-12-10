"use client";

import { useEffect, useState } from "react";
import type { UserSchedule } from "../../lib/scheduler/store";

/**
 * SCHEDULER > My Schedules: the signed-in operator's scheduled jobs. Each job type is a fixed program the server knows; the user picks one,
 * sets a cron time (five fields: minute hour day month weekday) and a time zone, and can switch a schedule on or off or delete it.
 */

type JobTypeInfo = { name: string; description: string };

const DEFAULT_CRON = "0 2 * * *";
const DEFAULT_ZONE = "Asia/Kolkata";

type ListResult = { ok: true; schedules: UserSchedule[]; jobTypes: JobTypeInfo[] } | { ok: false; error: string };

async function fetchSchedules(): Promise<ListResult> {
  try {
    const response = await fetch("/api/scheduler", { cache: "no-store" });
    const body = (await response.json()) as { schedules?: UserSchedule[]; jobTypes?: JobTypeInfo[]; error?: string };
    if (!response.ok) return { ok: false, error: body.error ?? "The schedules could not be loaded" };
    return { ok: true, schedules: body.schedules ?? [], jobTypes: body.jobTypes ?? [] };
  } catch {
    return { ok: false, error: "The schedules could not be loaded" };
  }
}

export function Scheduler({ title, onClose }: { title: string; menuShortName?: string; onClose: () => void }) {
  const [schedules, setSchedules] = useState<UserSchedule[]>([]);
  const [jobTypes, setJobTypes] = useState<JobTypeInfo[]>([]);
  const [jobType, setJobType] = useState("");
  const [cron, setCron] = useState(DEFAULT_CRON);
  const [timeZone, setTimeZone] = useState(DEFAULT_ZONE);
  const [message, setMessage] = useState("");

  const apply = (result: ListResult) => {
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    setSchedules(result.schedules);
    setJobTypes(result.jobTypes);
    setJobType((current) => current || result.jobTypes[0]?.name || "");
  };

  const load = async () => apply(await fetchSchedules());

  useEffect(() => {
    void fetchSchedules().then(apply);
    // apply only sets state from a resolved request, so the effect itself sets nothing
  }, []);

  const post = async (payload: Record<string, unknown>) => {
    const response = await fetch("/api/scheduler", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) {
      setMessage(body.error ?? "The change was not saved");
      return false;
    }
    setMessage("");
    await load();
    return true;
  };

  const add = async () => {
    if (await post({ action: "create", jobType, cron, timeZone })) setMessage("Schedule added. It starts running within a minute.");
  };

  return (
    <div style={{ padding: 16, display: "grid", gap: 12, minWidth: 560 }}>
      <h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2>

      <fieldset style={{ display: "grid", gap: 8, gridTemplateColumns: "120px 1fr", alignItems: "center", border: "1px solid #ccc", padding: 12 }}>
        <legend>New schedule</legend>
        <label htmlFor="sched-job">Job</label>
        <select id="sched-job" value={jobType} onChange={(event) => setJobType(event.target.value)}>
          {jobTypes.map((job) => (
            <option key={job.name} value={job.name}>{job.description}</option>
          ))}
        </select>
        <label htmlFor="sched-cron">Cron (min hour day month weekday)</label>
        <input id="sched-cron" value={cron} onChange={(event) => setCron(event.target.value)} />
        <label htmlFor="sched-zone">Time zone</label>
        <input id="sched-zone" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
        <div />
        <div>
          <button type="button" onClick={() => void add()} disabled={!jobType}>Add schedule</button>
          {jobTypes.length === 0 ? <span style={{ marginLeft: 12 }}>No job types are approved yet.</span> : null}
        </div>
      </fieldset>

      {message ? <div role="status">{message}</div> : null}

      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            <th align="left">Job</th>
            <th align="left">Cron</th>
            <th align="left">Time zone</th>
            <th align="left">On</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {schedules.length === 0 ? (
            <tr><td colSpan={5}>No schedules yet.</td></tr>
          ) : schedules.map((schedule) => (
            <tr key={schedule.scheduleId}>
              <td>{jobTypes.find((job) => job.name === schedule.jobType)?.description ?? schedule.jobType}</td>
              <td>{schedule.cron}</td>
              <td>{schedule.timeZone}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Schedule ${schedule.scheduleId} on`}
                  checked={schedule.enabled}
                  onChange={(event) => void post({ action: "toggle", scheduleId: schedule.scheduleId, enabled: event.target.checked })}
                />
              </td>
              <td>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Delete this schedule?")) void post({ action: "delete", scheduleId: schedule.scheduleId });
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
