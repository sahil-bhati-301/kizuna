-- Event worker grants (W05-4 Q4a: least privilege). The worker runs the outbox relay, pg-boss and
-- event handlers as kizuna_app, so handler transactions stay under RLS. The owner (the migrating
-- role) installs and migrates the pgboss schema at migrate time only (`migrate:jobs` in
-- apps/server, after this journal); at runtime pg-boss starts with migrate: false.
--
-- kernel: the relay claims and marks outbox rows (SELECT ... FOR UPDATE needs UPDATE); handlers
-- insert their dedup row. 0006 already grants these; restated here so the worker's set is in one
-- place. GRANT is idempotent.
GRANT SELECT, INSERT, UPDATE ON kernel.outbox TO kizuna_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON kernel.processed_event TO kizuna_app;
--> statement-breakpoint
-- pgboss: created empty here, owned by the owner. pg-boss installs into it with
-- CREATE SCHEMA IF NOT EXISTS, so the default privileges below cover every table and sequence it
-- creates now and in later pg-boss migrations. DML only: no CREATE on the schema, so kizuna_app
-- cannot run DDL (queues are created unpartitioned, as rows; the worker disables REINDEX).
CREATE SCHEMA IF NOT EXISTS pgboss;
--> statement-breakpoint
GRANT USAGE ON SCHEMA pgboss TO kizuna_app, kizuna_maint;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kizuna_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO kizuna_app;
--> statement-breakpoint
-- A database where pg-boss was installed before this migration: grant on what already exists.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO kizuna_app;
--> statement-breakpoint
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA pgboss TO kizuna_app;
