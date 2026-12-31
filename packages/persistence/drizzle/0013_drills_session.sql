CREATE TABLE "drills"."session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"budget_s" integer,
	"plan" jsonb NOT NULL,
	"seed" bigint NOT NULL,
	"planner_version" text NOT NULL,
	"progress" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"summary" jsonb,
	CONSTRAINT "session_user_idempotency_key_unique" UNIQUE("user_id","idempotency_key"),
	CONSTRAINT "session_mode_check" CHECK ("drills"."session"."mode" IN ('daily')),
	CONSTRAINT "session_status_check" CHECK ("drills"."session"."status" IN ('active', 'completed')),
	CONSTRAINT "session_completed_check" CHECK (("drills"."session"."status" = 'completed') = ("drills"."session"."completed_at" IS NOT NULL AND "drills"."session"."summary" IS NOT NULL))
);
--> statement-breakpoint
SELECT kernel.enable_user_rls('drills.session'::regclass);
--> statement-breakpoint
-- The worker inherits kizuna_app's grants. The plan, seed and start never change after the insert:
-- only the columns that answers and completion move may be updated.
GRANT SELECT, INSERT, UPDATE (status, progress, completed_at, summary) ON drills.session TO kizuna_app;
