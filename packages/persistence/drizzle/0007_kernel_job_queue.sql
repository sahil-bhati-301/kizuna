-- Event worker role and grants (W05-4 Q4a least privilege, Q5a separate worker role).
--   kizuna_worker: the worker logs in as this role (its own database URL) for the outbox relay,
--                  pg-boss and event handlers. LOGIN, not superuser, no BYPASSRLS, owns nothing,
--                  so handler transactions stay under RLS. No password here: the deploy (or the
--                  test harness) sets it from config with setWorkerRolePassword.
--   kizuna_app:    the API. It only appends to the outbox (INSERT) and has nothing on pgboss, so
--                  it cannot read other users' outbox payloads or mark rows published. This
--                  narrows 0006, which gave it SELECT and UPDATE on kernel.outbox.
-- The owner (the migrating role) installs and migrates the pgboss schema at migrate time only
-- (`migrate:jobs` in apps/server, after this journal); at runtime pg-boss starts with migrate: false.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kizuna_worker') THEN
    CREATE ROLE kizuna_worker;
  END IF;
END
$$;
--> statement-breakpoint
ALTER ROLE kizuna_worker LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
--> statement-breakpoint
-- Handlers write the same user-owned tables as the API (in-process dispatch runs them as
-- kizuna_app), so the worker inherits every kizuna_app privilege, including each later module
-- grant, without being able to SET ROLE to it. RLS policies are TO PUBLIC: they apply to both.
GRANT kizuna_app TO kizuna_worker WITH INHERIT TRUE, SET FALSE;
--> statement-breakpoint
-- kernel.outbox: the app inserts only (from 0006: drop SELECT and UPDATE). The relay claims and
-- marks rows (SELECT ... FOR UPDATE needs UPDATE); it inherits INSERT for handlers that emit.
REVOKE SELECT, UPDATE ON kernel.outbox FROM kizuna_app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA kernel TO kizuna_worker;
--> statement-breakpoint
GRANT SELECT, UPDATE ON kernel.outbox TO kizuna_worker;
--> statement-breakpoint
-- kernel.processed_event: handlers insert their dedup row. The app keeps SELECT, INSERT from 0006
-- (in-process dispatch); the worker gets full DML.
GRANT SELECT, INSERT, UPDATE, DELETE ON kernel.processed_event TO kizuna_worker;
--> statement-breakpoint
-- pgboss: created empty here, owned by the owner. pg-boss installs into it with
-- CREATE SCHEMA IF NOT EXISTS, so the default privileges below cover every table and sequence it
-- creates now and in later pg-boss migrations. DML only: no CREATE on the schema, so kizuna_worker
-- cannot run DDL (queues are created unpartitioned, as rows; the worker disables REINDEX).
-- kizuna_app gets nothing here.
CREATE SCHEMA IF NOT EXISTS pgboss;
--> statement-breakpoint
GRANT USAGE ON SCHEMA pgboss TO kizuna_worker, kizuna_maint;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kizuna_worker;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO kizuna_worker;
--> statement-breakpoint
-- A database where pg-boss was installed before this migration: grant on what already exists.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO kizuna_worker;
--> statement-breakpoint
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA pgboss TO kizuna_worker;
