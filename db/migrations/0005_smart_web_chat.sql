BEGIN;

-- One-to-one chat between users. user_no refers to smart_system.user_master.user_no (no foreign key: that table belongs to the restored
-- legacy database). A message is read when read_at is set, by the recipient only.
CREATE TABLE IF NOT EXISTS smart_web.chat_message (
  message_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sender_user_no integer NOT NULL,
  recipient_user_no integer NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CHECK (sender_user_no <> recipient_user_no)
);

CREATE INDEX IF NOT EXISTS chat_message_pair_idx ON smart_web.chat_message (sender_user_no, recipient_user_no, message_id);
CREATE INDEX IF NOT EXISTS chat_message_unread_idx ON smart_web.chat_message (recipient_user_no) WHERE read_at IS NULL;

COMMIT;
