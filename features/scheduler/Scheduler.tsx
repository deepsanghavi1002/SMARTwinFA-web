"use client";

import { useEffect, useState } from "react";
import type { UserSchedule } from "../../lib/scheduler/store";

/**
 * SCHEDULER > My Schedules, laid out like Windows Task Scheduler: a task list with Name, Status and Triggers, a Details pane for the selected
 * task (General and Triggers tabs), an Actions pane, and the Create Basic Task wizard. Each job type is a fixed program the server knows;
 * a trigger is a cron time (minute hour day month weekday) in a time zone. Styles are in app/scheduler.css.
 */

type JobTypeInfo = { name: string; description: string };
type ListResult = { ok: true; schedules: UserSchedule[]; jobTypes: JobTypeInfo[] } | { ok: false; error: string };
type Trigger = "daily" | "weekly" | "monthly";
type Tab = "general" | "triggers";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DEFAULT_ZONE = "Asia/Kolkata";
/** The job that shows a popup message; it needs a title and a message. */
const POPUP_JOB = "show-popup-message";

async function fetchSchedules(): Promise<ListResult> {
  try {
    const response = await fetch("/api/scheduler", { cache: "no-store" });
    const body = (await response.json()) as { schedules?: UserSchedule[]; jobTypes?: JobTypeInfo[]; error?: string };
    if (!response.ok) return { ok: false, error: body.error ?? "The tasks could not be loaded" };
    return { ok: true, schedules: body.schedules ?? [], jobTypes: body.jobTypes ?? [] };
  } catch {
    return { ok: false, error: "The tasks could not be loaded" };
  }
}

/** The trigger as words, for the Triggers column: "At 02:00 every day", "At 02:00 every Monday", "At 02:00 on day 1 of every month". */
export function describeTrigger(cron: string): string {
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = cron.trim().split(/\s+/);
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour) || month !== "*") return `Cron ${cron}`;
  const time = `At ${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  if (day === "*" && weekday === "*") return `${time} every day`;
  if (day === "*" && /^\d$/.test(weekday)) return `${time} every ${DAYS[Number(weekday) % 7]}`;
  if (/^\d+$/.test(day) && weekday === "*") return `${time} on day ${day} of every month`;
  return `Cron ${cron}`;
}

/** The 24-hour time as the 12-hour clock with AM or PM, shown beside the picker: "15:36" reads "3:36 PM". */
export function describeClock(time: string): string {
  const [hourText = "0", minute = "00"] = time.split(":");
  const hour = Number(hourText);
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

/** Builds the cron expression the wizard's trigger choices stand for. */
function triggerCron(kind: Trigger, time: string, weekday: number, dayOfMonth: number): string {
  const [hour = "0", minute = "0"] = time.split(":");
  const h = String(Number(hour));
  const m = String(Number(minute));
  if (kind === "weekly") return `${m} ${h} * * ${weekday}`;
  if (kind === "monthly") return `${m} ${h} ${dayOfMonth} * *`;
  return `${m} ${h} * * *`;
}

export function Scheduler({ title, onClose }: { title: string; menuShortName?: string; onClose: () => void }) {
  const [schedules, setSchedules] = useState<UserSchedule[]>([]);
  const [jobTypes, setJobTypes] = useState<JobTypeInfo[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("general");
  const [message, setMessage] = useState("");

  // Wizard state
  const [wizard, setWizard] = useState(false);
  const [step, setStep] = useState(0);
  const [jobType, setJobType] = useState("");
  const [trigger, setTrigger] = useState<Trigger>("daily");
  const [time, setTime] = useState("02:00");
  const [weekday, setWeekday] = useState(1);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [timeZone, setTimeZone] = useState(DEFAULT_ZONE);
  const [popupTitle, setPopupTitle] = useState("Reminder");
  const [popupText, setPopupText] = useState("");

  const apply = (result: ListResult) => {
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    setSchedules(result.schedules);
    setJobTypes(result.jobTypes);
    setJobType((current) => current || result.jobTypes[0]?.name || "");
    setSelected((current) => (current !== null && result.schedules.some((s) => s.scheduleId === current) ? current : null));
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

  const jobName = (name: string) => jobTypes.find((job) => job.name === name)?.description ?? name;
  const current = schedules.find((s) => s.scheduleId === selected) ?? null;

  const openWizard = () => {
    setStep(0);
    setWizard(true);
  };

  const finish = async () => {
    const cron = triggerCron(trigger, time, weekday, dayOfMonth);
    const parameters = jobType === POPUP_JOB ? { title: popupTitle, message: popupText } : {};
    const ok = await post({ action: "create", jobType, cron, timeZone, parameters });
    if (ok) {
      setWizard(false);
      setMessage("The task was created. It runs within a minute of its trigger.");
    }
  };

  const steps = ["Create a Basic Task", "Trigger", "Action", "Finish"];

  return (
    <section className="ts-window" aria-label={title}>
      <div className="ts-menubar" role="menubar">
        <span>File</span><span>Action</span><span>View</span><span>Help</span>
      </div>

      <div className="ts-body">
        <aside className="ts-tree" aria-label="Console tree">
          <div className="ts-tree-row">Task Scheduler (Local)</div>
          <div className="ts-tree-row ts-tree-child ts-tree-selected">Task Scheduler Library</div>
        </aside>

        <main className="ts-main">
          <div className="ts-list" role="grid" aria-label="Tasks">
            <div className="ts-list-head" role="row">
              <span>Name</span><span>Status</span><span>Triggers</span><span>Time zone</span>
            </div>
            {schedules.length === 0 ? (
              <div className="ts-empty">There are no tasks to show. Choose Create Basic Task to add one.</div>
            ) : schedules.map((schedule) => (
              <div
                key={schedule.scheduleId}
                role="row"
                tabIndex={0}
                className={`ts-list-row ${selected === schedule.scheduleId ? "ts-selected" : ""}`}
                onClick={() => setSelected(schedule.scheduleId)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setSelected(schedule.scheduleId); }}
              >
                <span>{jobName(schedule.jobType)}</span>
                <span>{schedule.enabled ? "Ready" : "Disabled"}</span>
                <span>{describeTrigger(schedule.cron)}</span>
                <span>{schedule.timeZone}</span>
              </div>
            ))}
          </div>

          <div className="ts-details">
            <div className="ts-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "general"} className={tab === "general" ? "ts-tab-on" : ""} onClick={() => setTab("general")}>General</button>
              <button type="button" role="tab" aria-selected={tab === "triggers"} className={tab === "triggers" ? "ts-tab-on" : ""} onClick={() => setTab("triggers")}>Triggers</button>
            </div>
            <div className="ts-tab-body">
              {!current ? (
                <p className="ts-muted">Select a task to see its details.</p>
              ) : tab === "general" ? (
                <dl className="ts-fields">
                  <dt>Name</dt><dd>{jobName(current.jobType)}</dd>
                  <dt>Status</dt><dd>{current.enabled ? "Ready" : "Disabled"}</dd>
                  <dt>Job</dt><dd>{current.jobType}</dd>
                  <dt>Runs as</dt><dd>The server, for the signed-in user (user number {current.userNo})</dd>
                </dl>
              ) : (
                <dl className="ts-fields">
                  <dt>Trigger</dt><dd>{describeTrigger(current.cron)}</dd>
                  <dt>Cron</dt><dd><code>{current.cron}</code></dd>
                  <dt>Time zone</dt><dd>{current.timeZone}</dd>
                </dl>
              )}
            </div>
          </div>
        </main>

        <aside className="ts-actions" aria-label="Actions">
          <div className="ts-actions-head">Actions</div>
          <div className="ts-actions-group">
            <div className="ts-actions-title">Task Scheduler Library</div>
            <button type="button" onClick={openWizard} disabled={jobTypes.length === 0}>Create Basic Task...</button>
            <button type="button" onClick={() => void load()}>Refresh</button>
          </div>
          <div className="ts-actions-group">
            <div className="ts-actions-title">Selected Item</div>
            <button type="button" disabled={!current} onClick={() => current && void post({ action: "toggle", scheduleId: current.scheduleId, enabled: !current.enabled })}>
              {current?.enabled === false ? "Enable" : "Disable"}
            </button>
            <button type="button" className="ts-danger" disabled={!current} onClick={() => {
              if (current && window.confirm(`Delete the task "${jobName(current.jobType)}"?`)) void post({ action: "delete", scheduleId: current.scheduleId });
            }}>Delete</button>
          </div>
          <div className="ts-actions-group">
            <button type="button" onClick={onClose}>Close</button>
          </div>
        </aside>
      </div>

      {message ? <div className="ts-statusbar" role="status">{message}</div> : null}

      {wizard ? (
        <div className="ts-modal-back" role="presentation">
          <div className="ts-wizard" role="dialog" aria-modal="true" aria-label="Create Basic Task Wizard">
            <div className="ts-wizard-title">Create Basic Task Wizard<button type="button" className="ts-x" aria-label="Close" onClick={() => setWizard(false)}>✕</button></div>
            <div className="ts-wizard-body">
              <nav className="ts-steps" aria-label="Steps">
                {steps.map((label, index) => (
                  <div key={label} className={index === step ? "ts-step-on" : index < step ? "ts-step-done" : ""}>{label}</div>
                ))}
              </nav>
              <div className="ts-wizard-page">
                {step === 0 ? (
                  <>
                    <h3>Create a Basic Task</h3>
                    <p>This wizard creates a task that runs a job on the server at a set time. Choose a trigger, then an action, then Finish.</p>
                  </>
                ) : null}

                {step === 1 ? (
                  <>
                    <h3>Task Trigger</h3>
                    <p>When do you want the task to start?</p>
                    {(["daily", "weekly", "monthly"] as Trigger[]).map((kind) => (
                      <label key={kind} className="ts-radio"><input type="radio" name="trigger" checked={trigger === kind} onChange={() => setTrigger(kind)} />{kind === "daily" ? "Daily" : kind === "weekly" ? "Weekly" : "Monthly"}</label>
                    ))}
                    <div className="ts-grid">
                      <label htmlFor="ts-hour">Start time (24-hour)</label>
                      <div className="ts-time-row">
                        <select id="ts-hour" aria-label="Hour, 24-hour clock" value={time.split(":")[0]} onChange={(event) => setTime(`${event.target.value}:${time.split(":")[1]}`)}>
                          {Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0")).map((hour) => <option key={hour} value={hour}>{hour}</option>)}
                        </select>
                        <span>:</span>
                        <select id="ts-minute" aria-label="Minute" value={time.split(":")[1]} onChange={(event) => setTime(`${time.split(":")[0]}:${event.target.value}`)}>
                          {Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0")).map((minute) => <option key={minute} value={minute}>{minute}</option>)}
                        </select>
                        <small>{describeClock(time)}</small>
                      </div>
                      {trigger === "weekly" ? (
                        <>
                          <label htmlFor="ts-day">Day of the week</label>
                          <select id="ts-day" value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
                            {DAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
                          </select>
                        </>
                      ) : null}
                      {trigger === "monthly" ? (
                        <>
                          <label htmlFor="ts-dom">Day of the month</label>
                          <select id="ts-dom" value={dayOfMonth} onChange={(event) => setDayOfMonth(Number(event.target.value))}>
                            {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{day}</option>)}
                          </select>
                        </>
                      ) : null}
                      <label htmlFor="ts-zone">Time zone</label>
                      <input id="ts-zone" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
                    </div>
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    <h3>Action</h3>
                    <p>Which job should the task run?</p>
                    <div className="ts-grid">
                      <label htmlFor="ts-job">Job</label>
                      <select id="ts-job" value={jobType} onChange={(event) => setJobType(event.target.value)}>
                        {jobTypes.map((job) => <option key={job.name} value={job.name}>{job.description}</option>)}
                      </select>
                      {jobType === POPUP_JOB ? (
                        <>
                          <label htmlFor="ts-title">Title</label>
                          <input id="ts-title" value={popupTitle} maxLength={80} onChange={(event) => setPopupTitle(event.target.value)} />
                          <label htmlFor="ts-message">Message</label>
                          <textarea id="ts-message" value={popupText} maxLength={500} rows={4} onChange={(event) => setPopupText(event.target.value)} />
                        </>
                      ) : null}
                    </div>
                    {jobType === POPUP_JOB ? <p>The message pops up on screen at the set time while the app is open, with an OK button.</p> : null}
                  </>
                ) : null}

                {step === 3 ? (
                  <>
                    <h3>Finish</h3>
                    <p>Review the task, then choose Finish.</p>
                    <dl className="ts-fields">
                      <dt>Name</dt><dd>{jobName(jobType)}</dd>
                      <dt>Trigger</dt><dd>{describeTrigger(triggerCron(trigger, time, weekday, dayOfMonth))}</dd>
                      <dt>Time zone</dt><dd>{timeZone}</dd>
                    </dl>
                  </>
                ) : null}
              </div>
            </div>
            <div className="ts-wizard-foot">
              <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>&lt; Back</button>
              {step < 3 ? (
                <button type="button" disabled={step === 2 && (!jobType || (jobType === POPUP_JOB && popupText.trim() === ""))} onClick={() => setStep(step + 1)}>Next &gt;</button>
              ) : (
                <button type="button" className="ts-primary" onClick={() => void finish()}>Finish</button>
              )}
              <button type="button" onClick={() => setWizard(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
