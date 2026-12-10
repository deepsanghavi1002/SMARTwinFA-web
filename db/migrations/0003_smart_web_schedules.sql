BEGIN;

-- Schedules created by users of the web app. The pg-boss job queue lives in
-- its own schema (smart_web_jobs), which pg-boss creates on first start.
-- user_no refers to smart_system.user_master.user_no; that table belongs to the
-- restored legacy database, so no foreign key is declared here and the
-- application checks the user before running anything.
CREATE SCHEMA IF NOT EXISTS smart_web;

CREATE TABLE IF NOT EXISTS smart_web.user_schedule (
  schedule_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_no integer NOT NULL,
  job_type text NOT NULL CHECK (job_type <> ''),
  cron text NOT NULL CHECK (cron <> ''),
  time_zone text NOT NULL DEFAULT 'Asia/Kolkata' CHECK (time_zone <> ''),
  parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  created_by_user_no integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_schedule_user_idx ON smart_web.user_schedule (user_no);

COMMIT;
