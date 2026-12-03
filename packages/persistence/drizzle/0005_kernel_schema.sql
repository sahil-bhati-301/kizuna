-- kernel schema (platform §7.5): outbox, audit_log, engine_version_set, processed_event.
-- Tables are generated from packages/kernel/src/schema/tables.ts; the two functions are hand-written.
CREATE SCHEMA "kernel";
--> statement-breakpoint
-- UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, version 7, variant 0b10, random rest.
CREATE FUNCTION "kernel"."uuid_v7"() RETURNS uuid
LANGUAGE sql VOLATILE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid())
        PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
        FROM 1 FOR 6),
      52, 1), 53, 1),
    'hex')::uuid
$$;
--> statement-breakpoint
CREATE TABLE "kernel"."audit_log" (
	"id" uuid PRIMARY KEY DEFAULT kernel.uuid_v7() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kernel"."engine_version_set" (
	"id" uuid PRIMARY KEY DEFAULT kernel.uuid_v7() NOT NULL,
	"versions" jsonb NOT NULL,
	CONSTRAINT "engine_version_set_versions_unique" UNIQUE("versions")
);
--> statement-breakpoint
CREATE TABLE "kernel"."outbox" (
	"id" uuid PRIMARY KEY DEFAULT kernel.uuid_v7() NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "kernel"."processed_event" (
	"consumer" text NOT NULL,
	"event_id" uuid NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_event_consumer_event_id_pk" PRIMARY KEY("consumer","event_id")
);
--> statement-breakpoint
-- The RLS pattern for user-owned tables (account §7.4, W05-3 AC4). Enables and forces RLS, and
-- adds one policy for USING and WITH CHECK. nullif turns a missing or empty app.user_id into NULL,
-- so the comparison is never true: reads see no rows and writes fail, rather than a cast error.
CREATE FUNCTION "kernel"."enable_user_rls"(tbl regclass) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  guard constant text := 'user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = tbl AND attname = 'user_id' AND NOT attisdropped
       AND atttypid = 'uuid'::regtype
  ) THEN
    RAISE EXCEPTION 'kernel.enable_user_rls: % has no uuid column user_id', tbl;
  END IF;
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS user_isolation ON %s', tbl);
  EXECUTE format(
    'CREATE POLICY user_isolation ON %s AS PERMISSIVE FOR ALL TO PUBLIC USING (%s) WITH CHECK (%s)',
    tbl, guard, guard);
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "kernel"."enable_user_rls"(regclass) FROM PUBLIC;
