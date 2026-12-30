-- memory schema (memory.md §7.5, W07-1). Tables are generated from
-- packages/memory/src/schema/tables.ts; PARTITION BY, the partitions, RLS and grants are hand-written.
CREATE SCHEMA "memory";
--> statement-breakpoint
CREATE TABLE "memory"."exposure_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"session_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "exposure_event_item_type_check" CHECK ("memory"."exposure_event"."item_type" IN ('kanji', 'word')),
	CONSTRAINT "exposure_event_kind_check" CHECK ("memory"."exposure_event"."kind" IN ('lesson', 'focus', 'sentence', 'lookup'))
);
--> statement-breakpoint
CREATE TABLE "memory"."memory_trace" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"item_id" text NOT NULL,
	"facet" text NOT NULL,
	"state" text NOT NULL,
	"stability" double precision,
	"difficulty" double precision,
	"last_review_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"n_eff" double precision DEFAULT 0 NOT NULL,
	"n_eff_at" timestamp with time zone,
	"prior_p" double precision,
	"learning_step" text NOT NULL,
	"came_back" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"initial_state" jsonb NOT NULL,
	"scheduler_version" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"replayed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "memory_trace_user_item_facet_unique" UNIQUE("user_id","item_type","item_id","facet"),
	CONSTRAINT "memory_trace_item_type_check" CHECK ("memory"."memory_trace"."item_type" IN ('kanji', 'word')),
	CONSTRAINT "memory_trace_facet_check" CHECK ("memory"."memory_trace"."facet" IN ('meaning', 'context', 'word_meaning', 'reading_on', 'reading_kun', 'recognition')),
	CONSTRAINT "memory_trace_state_check" CHECK ("memory"."memory_trace"."state" IN ('new', 'learning', 'review', 'relearning', 'suspended')),
	CONSTRAINT "memory_trace_learning_step_check" CHECK ("memory"."memory_trace"."learning_step" IN ('mc', 'typed')),
	CONSTRAINT "memory_trace_source_check" CHECK ("memory"."memory_trace"."source" IN ('lesson', 'self_report', 'placement', 'import'))
);
--> statement-breakpoint
CREATE TABLE "memory"."review_event" (
	"id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"user_id" uuid NOT NULL,
	"trace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"exercise_type" text NOT NULL,
	"exercise_spec_hash" bytea NOT NULL,
	"response_raw" text,
	"response_norm" text,
	"correct" boolean NOT NULL,
	"grade" text NOT NULL,
	"latency_ms" integer,
	"hints" integer DEFAULT 0 NOT NULL,
	"error_classes" text[] DEFAULT '{}'::text[] NOT NULL,
	"confused_with" jsonb,
	"counts_for_scheduling" boolean NOT NULL,
	"pre_s" real,
	"pre_d" real,
	"pre_r" real,
	"post_s" real,
	"post_d" real,
	"engine_version_set_id" uuid NOT NULL,
	"experiment_arm" text,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "review_event_pkey" PRIMARY KEY("id","received_at"),
	CONSTRAINT "review_event_grade_check" CHECK ("memory"."review_event"."grade" IN ('again', 'good'))
) PARTITION BY RANGE ("received_at");
--> statement-breakpoint
CREATE TABLE "memory"."review_idempotency" (
	"user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"review_event_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "review_idempotency_pkey" PRIMARY KEY("user_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "memory"."scheduler_params" (
	"id" uuid PRIMARY KEY DEFAULT kernel.uuid_v7() NOT NULL,
	"user_id" uuid,
	"facet_family" text NOT NULL,
	"version" text NOT NULL,
	"params" real[] NOT NULL,
	"n_reviews" integer NOT NULL,
	"log_loss" double precision,
	"fitted_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "scheduler_params_scope_family_version_unique" UNIQUE NULLS NOT DISTINCT("user_id","facet_family","version"),
	CONSTRAINT "scheduler_params_facet_family_check" CHECK ("memory"."scheduler_params"."facet_family" IN ('meaning', 'context', 'word_meaning', 'reading_on', 'reading_kun', 'recognition'))
);
--> statement-breakpoint
CREATE INDEX "memory_trace_user_due_idx" ON "memory"."memory_trace" USING btree ("user_id","due_at");--> statement-breakpoint
CREATE INDEX "memory_trace_user_state_idx" ON "memory"."memory_trace" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX "review_event_user_occurred_idx" ON "memory"."review_event" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "review_event_trace_occurred_idx" ON "memory"."review_event" USING btree ("trace_id","occurred_at");--> statement-breakpoint
CREATE INDEX "review_idempotency_received_idx" ON "memory"."review_idempotency" USING btree ("received_at");
--> statement-breakpoint
-- Monthly partitions of review_event (W07-1 Q2a): creates the missing ones for the UTC month of
-- from_at and the months_ahead months after it, and returns how many it created. Bounds are UTC
-- instants whatever the session time zone is. Each partition gets its own forced RLS and no
-- privilege for the app or the worker: they reach rows through review_event only. Owner only.
-- A month whose rows already sit in the default partition cannot be created (Postgres refuses).
CREATE FUNCTION "memory"."ensure_review_event_partitions"(from_at timestamptz, months_ahead integer)
RETURNS integer
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  first_month constant timestamp := date_trunc('month', from_at AT TIME ZONE 'UTC');
  month_start timestamp;
  part text;
  created integer := 0;
BEGIN
  FOR i IN 0..months_ahead LOOP
    month_start := first_month + make_interval(months => i);
    part := 'review_event_' || to_char(month_start, '"y"YYYY"m"MM');
    CONTINUE WHEN to_regclass('memory.' || part) IS NOT NULL;
    EXECUTE format(
      'CREATE TABLE memory.%I PARTITION OF memory.review_event FOR VALUES FROM (%L) TO (%L)',
      part,
      month_start AT TIME ZONE 'UTC',
      (month_start + interval '1 month') AT TIME ZONE 'UTC');
    EXECUTE format('REVOKE ALL ON memory.%I FROM PUBLIC, kizuna_app, kizuna_worker', part);
    PERFORM kernel.enable_user_rls(format('memory.%I', part)::regclass);
    created := created + 1;
  END LOOP;
  RETURN created;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "memory"."ensure_review_event_partitions"(timestamptz, integer) FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE "memory"."review_event_default" PARTITION OF "memory"."review_event" DEFAULT;
--> statement-breakpoint
SELECT kernel.enable_user_rls('memory.review_event_default'::regclass);
--> statement-breakpoint
SELECT memory.ensure_review_event_partitions(now(), 24);
--> statement-breakpoint
SELECT kernel.enable_user_rls('memory.memory_trace'::regclass);
--> statement-breakpoint
SELECT kernel.enable_user_rls('memory.review_event'::regclass);
--> statement-breakpoint
SELECT kernel.enable_user_rls('memory.review_idempotency'::regclass);
--> statement-breakpoint
SELECT kernel.enable_user_rls('memory.exposure_event'::regclass);
--> statement-breakpoint
-- scheduler_params has a nullable user_id (null = population), so it has its own policy (Q4a): a
-- learner reads their own and the population rows; there is no write policy. Fitting (later)
-- writes on the maintenance path.
ALTER TABLE "memory"."scheduler_params" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "memory"."scheduler_params" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY own_and_population_read ON "memory"."scheduler_params" AS PERMISSIVE FOR SELECT TO PUBLIC
  USING (user_id IS NULL OR user_id = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
-- Grants (the worker inherits kizuna_app's). review_event, review_idempotency and exposure_event
-- are append-only. No grant on any partition.
GRANT USAGE ON SCHEMA memory TO kizuna_app, kizuna_maint;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON memory.memory_trace TO kizuna_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON memory.review_event, memory.review_idempotency, memory.exposure_event TO kizuna_app;
--> statement-breakpoint
GRANT SELECT ON memory.scheduler_params TO kizuna_app;
