import { query } from "../db.ts";

/**
 * Popup messages for a user (smart_web.notification). Taking them marks them delivered in the same statement, so a second open window or
 * a repeat check does not show the same popup again. A popup that was taken but never shown (the window closed first) is not shown again.
 */

export type PopupMessage = { id: number; title: string; message: string };

const MAX_PER_CHECK = 10;

export async function takePopups(userNo: number): Promise<PopupMessage[]> {
  const rows = (
    await query(
      `UPDATE smart_web.notification SET delivered_at = now()
       WHERE notification_id IN (
         SELECT notification_id FROM smart_web.notification
         WHERE user_no = $1 AND delivered_at IS NULL
         ORDER BY created_at, notification_id LIMIT ${MAX_PER_CHECK}
       )
       RETURNING notification_id, title, message`,
      [userNo],
    )
  ).rows;
  return rows
    .map((row) => ({ id: Number(row.notification_id), title: String(row.title), message: String(row.message) }))
    .sort((a, b) => a.id - b.id);
}

/** Queues a popup for a user. Used by the popup-message job. */
export async function addPopup(userNo: number, title: string, message: string): Promise<void> {
  await query(`INSERT INTO smart_web.notification (user_no, title, message) VALUES ($1, $2, $3)`, [userNo, title, message]);
}
