import { requireOperator } from "@/lib/auth/request";
import { takePopups } from "@/lib/notifications/store";
import { resolveUserNo } from "@/lib/scheduler/store";

/**
 * The popups waiting for the signed-in operator (scheduled messages). Each call returns the ones not yet shown and marks them shown.
 */

const headers = { "cache-control": "no-store" };

export async function GET(request: Request) {
  const operator = await requireOperator(request, headers);
  if (typeof operator !== "string") return operator;
  const userNo = await resolveUserNo(operator);
  if (userNo === null) return Response.json({ items: [] }, { headers });
  return Response.json({ items: await takePopups(userNo) }, { headers });
}
