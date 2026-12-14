BEGIN;

-- Direct file transfer between two users' browsers. The file itself is never stored or passed through the server: these tables only say who
-- has the application open, and carry the short connection messages the two browsers need to find each other.
CREATE TABLE IF NOT EXISTS smart_web.chat_presence (
  user_no integer PRIMARY KEY,
  last_seen timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS smart_web.chat_signal (
  signal_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_user_no integer NOT NULL,
  to_user_no integer NOT NULL,
  transfer_id text NOT NULL CHECK (char_length(transfer_id) BETWEEN 8 AND 64),
  kind text NOT NULL CHECK (kind IN ('offer', 'answer', 'decline', 'cancel')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_signal_to_idx ON smart_web.chat_signal (to_user_no, signal_id);

COMMIT;
