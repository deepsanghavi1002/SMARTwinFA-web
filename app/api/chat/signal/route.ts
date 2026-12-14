import { requireOperator } from "@/lib/auth/request";
import { sendSignal, takeSignals, type Signal } from "@/lib/chat/signals";
import { resolveUserNo } from "@/lib/scheduler/store";

/**
 * Connection messages for direct file transfer. The file itself never comes here.
 *   GET  /api/chat/signal?ids=<a,b>&visible=1              says "I have the application open" and takes the waiting signals
 *   POST {peer, transferId, kind, payload}                 leaves a signal (offer, answer, decline, cancel) for another user
 */

const headers = { "cache-control": "no-store" };

async function meOf(request: Request): Promise<number | Response> {
  const operator = await requireOperator(request, headers);
  if (typeof operator !== "string") return operator;
  const userNo = await resolveUserNo(operator);
  if (userNo === null) return Response.json({ error: "This operator is not an active user" }, { status: 403, headers });
  return userNo;
}

export async function GET(request: Request) {
  const me = await meOf(request);
  if (typeof me !== "number") return me;
  const url = new URL(request.url);
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  return Response.json({ signals: await takeSignals(me, ids, url.searchParams.get("visible") === "1") }, { headers });
}

export async function POST(request: Request) {
  const me = await meOf(request);
  if (typeof me !== "number") return me;
  let body: { peer?: number; transferId?: string; kind?: string; payload?: Signal["payload"] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "The request is not valid JSON" }, { status: 400, headers });
  }
  try {
    await sendSignal(me, Number(body.peer), String(body.transferId ?? ""), String(body.kind ?? ""), body.payload ?? {});
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The file could not be sent" }, { status: 400, headers });
  }
}
