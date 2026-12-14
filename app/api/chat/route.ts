import { requireOperator } from "@/lib/auth/request";
import { onlineUsers } from "@/lib/chat/signals";
import { listContacts, listMessages, markRead, sendMessage } from "@/lib/chat/store";
import { resolveUserNo } from "@/lib/scheduler/store";

/**
 * Chat between users. The signed-in operator is the sender or reader; a route never takes the operator from the request.
 *   GET  /api/chat                          the contacts with their last message and unread count
 *   GET  /api/chat?peer=<userNo>&after=<id> the conversation (all recent messages, or only those after an id)
 *   POST {action:"send", peer, body}        send a message
 *   POST {action:"read", peer}              mark the messages from that user as read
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
  const peer = Number(url.searchParams.get("peer") ?? "");
  if (!Number.isInteger(peer) || peer <= 0) {
    const online = await onlineUsers();
    const contacts = (await listContacts(me)).map((contact) => ({ ...contact, online: online.has(contact.userNo) }));
    return Response.json({ contacts }, { headers });
  }
  const after = Number(url.searchParams.get("after") ?? "0");
  return Response.json({ messages: await listMessages(me, peer, Number.isInteger(after) && after > 0 ? after : 0) }, { headers });
}

export async function POST(request: Request) {
  const me = await meOf(request);
  if (typeof me !== "number") return me;
  let body: { action?: string; peer?: number; body?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "The request is not valid JSON" }, { status: 400, headers });
  }
  const peer = Number(body.peer);
  try {
    if (body.action === "send") return Response.json({ message: await sendMessage(me, peer, String(body.body ?? "")) }, { headers });
    if (body.action === "read") return Response.json({ read: await markRead(me, peer) }, { headers });
    return Response.json({ error: "Unknown action" }, { status: 400, headers });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "The message could not be sent" }, { status: 400, headers });
  }
}
