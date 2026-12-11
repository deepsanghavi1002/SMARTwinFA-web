BEGIN;

-- Popup messages for a user. A scheduled job adds a row; the web app shows the rows as popups the next time the user's screen checks
-- (lib/notifications/store.ts). user_no refers to smart_system.user_master.user_no, as in user_schedule.
CREATE TABLE IF NOT EXISTS smart_web.notification (
  notification_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_no integer NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS notification_pending_idx ON smart_web.notification (user_no) WHERE delivered_at IS NULL;

COMMIT;
