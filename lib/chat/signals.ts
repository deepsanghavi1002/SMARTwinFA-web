import { query } from "../db.ts";
import { fileProblem } from "./fileRules.ts";
import { isChatPeer } from "./store.ts";

/**
 * Connection messages for direct file transfer (smart_web.chat_signal) and who has the application open (smart_web.chat_presence). DB only.
 * A signal is deleted when its receiver takes it, and ignored after two minutes.
 */

export type SignalKind = "offer" | "answer" | "decline" | "cancel";
export type Signal = { from: number; fromName: string; transferId: string; kind: SignalKind; payload: { sdp?: string; name?: string; size?: number } };

/** A user counts as online this long after the last check. Browsers slow the checks of a hidden tab to about one a minute. */
export const ONLINE_SECONDS = 90;
const MAX_SDP = 20_000;
const TRANSFER_ID = /^[a-zA-Z0-9-]{8,64}$/;

export async function onlineUsers(): Promise<Set<number>> {
  const rows = (await query(`SELECT user_no FROM smart_web.chat_presence WHERE last_seen > now() - interval '${ONLINE_SECONDS} seconds'`)).rows;
  return new Set(rows.map((row) => Number(row.user_no)));
}

/**
 * Records that the user has the application open and takes the signals waiting for this browser tab: replies for the transfers it knows, and,
 * when the tab is visible, new offers.
 */
export async function takeSignals(me: number, transferIds: string[], takeOffers: boolean): Promise<Signal[]> {
  await query(
    `INSERT INTO smart_web.chat_presence (user_no, last_seen) VALUES ($1, now()) ON CONFLICT (user_no) DO UPDATE SET last_seen = now()`,
    [me],
  );
  const rows = (
    await query(
      `WITH taken AS (
         DELETE FROM smart_web.chat_signal WHERE signal_id IN (
           SELECT signal_id FROM smart_web.chat_signal
           WHERE to_user_no = $1 AND created_at > now() - interval '2 minutes'
             AND ((kind = 'offer' AND $2::boolean) OR (kind <> 'offer' AND transfer_id = ANY($3::text[])))
           FOR UPDATE SKIP LOCKED)
         RETURNING signal_id, from_user_no, transfer_id, kind, payload)
       SELECT t.signal_id, t.from_user_no, t.transfer_id, t.kind, t.payload,
              COALESCE(NULLIF(BTRIM(u.user_name), ''), BTRIM(u.login_name)) AS from_name
       FROM taken t LEFT JOIN smart_system.user_master u ON u.user_no = t.from_user_no
       ORDER BY t.signal_id`,
      [me, takeOffers, transferIds.filter((id) => TRANSFER_ID.test(id)).slice(0, 20)],
    )
  ).rows;
  return rows.map((row) => ({
    from: Number(row.from_user_no),
    fromName: String(row.from_name ?? "").trim() || "Another user",
    transferId: String(row.transfer_id),
    kind: String(row.kind) as SignalKind,
    payload: (row.payload ?? {}) as Signal["payload"],
  }));
}

/** Leaves a signal for another user. The sender is always the signed-in user. */
export async function sendSignal(me: number, peer: number, transferId: string, kind: string, payload: Signal["payload"]): Promise<void> {
  if (!TRANSFER_ID.test(transferId)) throw new Error("The transfer is not valid");
  if (peer === me || !(await isChatPeer(peer))) throw new Error("This user cannot receive files");
  let stored: Signal["payload"] = {};
  if (kind === "offer" || kind === "answer") {
    const sdp = String(payload?.sdp ?? "");
    if (sdp === "" || sdp.length > MAX_SDP) throw new Error("The connection details are not valid");
    stored = { sdp };
  } else if (kind !== "decline" && kind !== "cancel") {
    throw new Error("Unknown signal");
  }
  if (kind === "offer") {
    const name = String(payload?.name ?? "").trim();
    const size = Number(payload?.size);
    const problem = fileProblem(name, size);
    if (problem) throw new Error(problem);
    if (!(await onlineUsers()).has(peer)) throw new Error("This user does not have the application open");
    stored = { ...stored, name, size };
  }
  await query(`DELETE FROM smart_web.chat_signal WHERE created_at < now() - interval '2 minutes'`);
  // A cancelled offer that was never collected is taken back.
  if (kind === "cancel") await query(`DELETE FROM smart_web.chat_signal WHERE from_user_no = $1 AND transfer_id = $2 AND kind = 'offer'`, [me, transferId]);
  await query(
    `INSERT INTO smart_web.chat_signal (from_user_no, to_user_no, transfer_id, kind, payload) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [me, peer, transferId, kind, JSON.stringify(stored)],
  );
}
