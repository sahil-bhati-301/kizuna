-- Database roles (W05-3 Q2a, account §7.4). Roles are cluster-wide, so creation is idempotent.
-- No passwords here: the deploy (or the test harness) sets kizuna_app's password from config.
--   kizuna_app:   the API and worker log in as this role. Not superuser, no BYPASSRLS, owns nothing,
--                 so RLS applies to it and it cannot switch RLS off.
--   kizuna_maint: BYPASSRLS, NOLOGIN. Granted to the migrating (owner) role only, so only the
--                 owner connection can `SET LOCAL ROLE kizuna_maint` (withMaintenanceTx, audit-logged).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kizuna_app') THEN
    CREATE ROLE kizuna_app;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kizuna_maint') THEN
    CREATE ROLE kizuna_maint;
  END IF;
END
$$;
--> statement-breakpoint
ALTER ROLE kizuna_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
--> statement-breakpoint
ALTER ROLE kizuna_maint NOLOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
--> statement-breakpoint
DO $$
BEGIN
  EXECUTE format('GRANT kizuna_maint TO %I WITH INHERIT FALSE, SET TRUE', current_user);
END
$$;
--> statement-breakpoint
-- kernel: the app writes the outbox and records processed events and engine versions. It has no
-- privilege on audit_log: audit rows are written only on the maintenance path (as kizuna_maint),
-- so the app cannot forge them.
GRANT USAGE ON SCHEMA kernel TO kizuna_app, kizuna_maint;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON kernel.outbox TO kizuna_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON kernel.processed_event, kernel.engine_version_set TO kizuna_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA kernel TO kizuna_maint;
--> statement-breakpoint
-- content: read-only for the app (releases are written by the pipeline as owner).
GRANT USAGE ON SCHEMA content TO kizuna_app, kizuna_maint;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA content TO kizuna_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA content TO kizuna_maint;
--> statement-breakpoint
-- Maintenance reaches everything the owner creates later; each module migration grants
-- kizuna_app its own DML explicitly.
ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO kizuna_maint;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO kizuna_maint;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES GRANT USAGE, SELECT ON SEQUENCES TO kizuna_maint;
