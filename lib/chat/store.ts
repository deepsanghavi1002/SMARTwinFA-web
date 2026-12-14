import { query } from "../db.ts";

/**
 * One-to-one chat between users (smart_web.chat_message). DB only, so the route bundled for the Workers runtime can import it. Users are the
 * active operators in smart_system.user_master (not deleted: user_pos 'D').
 */

export type ChatContact = { userNo: number; name: string; lastBody: string | null; lastAt: string | null; unread: number; online?: boolean };
export type ChatLine = { id: number; mine: boolean; body: string; at: string; read: boolean };

const MAX_BODY = 2000;
const HISTORY = 100;
const CONTACT_LIMIT = 300;

/** Display name: the user's name, or the login when the name is blank. */
function nameOf(row: Record<string, unknown>): string {
  const name = String(row.user_name ?? "").trim();
  return name !== "" ? name : String(row.login_name ?? "").trim();
}

/** Every other active user, with the last message and unread count from the conversation with each. Most recent conversation first. */
export async function listContacts(me: number): Promise<ChatContact[]> {
  const users = (
    await query(
      `SELECT user_no, user_name, login_name FROM smart_system.user_master
       WHERE user_no <> $1 AND COALESCE(BTRIM(user_pos), 'A') <> 'D'
       ORDER BY UPPER(BTRIM(COALESCE(NULLIF(BTRIM(user_name), ''), login_name))) LIMIT ${CONTACT_LIMIT}`,
      [me],
    )
  ).rows;
  const summary = (
    await query(
      `WITH mine AS (
         SELECT CASE WHEN sender_user_no = $1 THEN recipient_user_no ELSE sender_user_no END AS peer,
                message_id, body, created_at, recipient_user_no, read_at
         FROM smart_web.chat_message WHERE sender_user_no = $1 OR recipient_user_no = $1)
       SELECT peer,
              (array_agg(body ORDER BY message_id DESC))[1] AS last_body,
              max(created_at) AS last_at,
              count(*) FILTER (WHERE recipient_user_no = $1 AND read_at IS NULL) AS unread
       FROM mine GROUP BY peer`,
      [me],
    )
  ).rows;
  const byPeer = new Map(summary.map((row) => [Number(row.peer), row]));
  return users
    .map((user) => {
      const s = byPeer.get(Number(user.user_no));
      return {
        userNo: Number(user.user_no),
        name: nameOf(user),
        lastBody: s ? String(s.last_body) : null,
        lastAt: s ? new Date(s.last_at as string).toISOString() : null,
        unread: s ? Number(s.unread) : 0,
      };
    })
    .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.name.localeCompare(b.name));
}

/** Whether the other user is an active operator who can be messaged. */
export async function isChatPeer(peer: number): Promise<boolean> {
  return (await query(`SELECT 1 FROM smart_system.user_master WHERE user_no = $1 AND COALESCE(BTRIM(user_pos), 'A') <> 'D'`, [peer])).rows.length > 0;
}

/** The conversation with one user: the last messages, or only those after an id (for the live check). */
export async function listMessages(me: number, peer: number, afterId = 0): Promise<ChatLine[]> {
  const rows = afterId > 0
    ? (await query(
      `SELECT message_id, sender_user_no, body, created_at, read_at FROM smart_web.chat_message
       WHERE message_id > $3 AND ((sender_user_no = $1 AND recipient_user_no = $2) OR (sender_user_no = $2 AND recipient_user_no = $1))
       ORDER BY message_id LIMIT ${HISTORY}`,
      [me, peer, afterId],
    )).rows
    : (await query(
      `SELECT message_id, sender_user_no, body, created_at, read_at FROM (
         SELECT message_id, sender_user_no, body, created_at, read_at FROM smart_web.chat_message
         WHERE (sender_user_no = $1 AND recipient_user_no = $2) OR (sender_user_no = $2 AND recipient_user_no = $1)
         ORDER BY message_id DESC LIMIT ${HISTORY}) recent ORDER BY message_id`,
      [me, peer],
    )).rows;
  return rows.map((row) => ({
    id: Number(row.message_id),
    mine: Number(row.sender_user_no) === me,
    body: String(row.body),
    at: new Date(row.created_at as string).toISOString(),
    read: row.read_at !== null,
  }));
}

export async function sendMessage(me: number, peer: number, body: string): Promise<ChatLine> {
  const text = body.replace(/\r\n/g, "\n").trim();
  if (text === "") throw new Error("Type a message first");
  if (text.length > MAX_BODY) throw new Error(`A message can be at most ${MAX_BODY} characters`);
  if (peer === me) throw new Error("You cannot message yourself");
  if (!(await isChatPeer(peer))) throw new Error("This user cannot receive messages");
  const row = (await query(
    `INSERT INTO smart_web.chat_message (sender_user_no, recipient_user_no, body) VALUES ($1, $2, $3)
     RETURNING message_id, sender_user_no, body, created_at, read_at`,
    [me, peer, text],
  )).rows[0];
  return {
    id: Number(row.message_id),
    mine: true,
    body: String(row.body),
    at: new Date(row.created_at as string).toISOString(),
    read: false,
  };
}

/** Marks the messages from one user to me as read. */
export async function markRead(me: number, peer: number): Promise<number> {
  const result = await query(
    `UPDATE smart_web.chat_message SET read_at = now() WHERE recipient_user_no = $1 AND sender_user_no = $2 AND read_at IS NULL`,
    [me, peer],
  );
  return result.rowCount ?? 0;
}
