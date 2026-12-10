import { requireOperator } from "@/lib/auth/request";
import { jobTypeNames, jobTypes } from "@/lib/scheduler/jobTypes";
import { createUserSchedule, deleteUserSchedule, listUserSchedules, resolveUserNo, setUserScheduleEnabled } from "@/lib/scheduler/store";

/**
 * The Scheduler screen. The signed-in operator's schedules only: the owner is taken from the session, never from the request. The
 * schedule is registered by the Node engine (lib/scheduler/engine.ts), so this route only reads and writes rows.
 */

const headers = { "cache-control": "no-store" };

type Body = Readonly<{ action: string; scheduleId?: number; enabled?: boolean; jobType?: string; cron?: string; timeZone?: string; parameters?: Record<string, unknown> }>;

export async function GET(request: Request) {
  const operator = await requireOperator(request, headers);
  if (typeof operator !== "string") return operator;
  const userNo = await resolveUserNo(operator);
  if (userNo === null) return Response.json({ error: "This operator is not an active user" }, { status: 403, headers });
  const jobs = jobTypeNames().map((name) => ({ name, description: jobTypes[name].description }));
  return Response.json({ schedules: await listUserSchedules(userNo), jobTypes: jobs }, { headers });
}

export async function POST(request: Request) {
  const operator = await requireOperator(request, headers);
  if (typeof operator !== "string") return operator;
  const userNo = await resolveUserNo(operator);
  if (userNo === null) return Response.json({ error: "This operator is not an active user" }, { status: 403, headers });
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "The request is not valid JSON" }, { status: 400, headers });
  }
  try {
    if (body.action === "create") {
      const created = await createUserSchedule({ userNo, jobType: String(body.jobType ?? ""), cron: String(body.cron ?? ""), timeZone: body.timeZone, parameters: body.parameters });
      return Response.json({ schedule: created }, { headers });
    }
    if (body.action === "toggle") {
      const changed = await setUserScheduleEnabled(Number(body.scheduleId), userNo, Boolean(body.enabled));
      if (!changed) return Response.json({ error: "Schedule not found" }, { status: 404, headers });
      return Response.json({ schedule: changed }, { headers });
    }
    if (body.action === "delete") {
      const removed = await deleteUserSchedule(Number(body.scheduleId), userNo);
      if (!removed) return Response.json({ error: "Schedule not found" }, { status: 404, headers });
      return Response.json({ ok: true }, { headers });
    }
    return Response.json({ error: "Unknown action" }, { status: 400, headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The schedule could not be saved" }, { status: 400, headers });
  }
}
