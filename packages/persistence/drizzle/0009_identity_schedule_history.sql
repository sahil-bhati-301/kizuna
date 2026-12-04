CREATE TABLE "identity"."user_schedule_history" (
	"user_id" uuid NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"timezone" text NOT NULL,
	"day_start_hour" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_schedule_history_user_id_effective_from_pk" PRIMARY KEY("user_id","effective_from"),
	CONSTRAINT "user_schedule_history_day_start_hour_range" CHECK ("identity"."user_schedule_history"."day_start_hour" BETWEEN 0 AND 12)
);
--> statement-breakpoint
ALTER TABLE "identity"."user_schedule_history" ADD CONSTRAINT "user_schedule_history_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- user_schedule_history is user-owned (W06-5): RLS forced, policy user_isolation. The API reads,
-- appends and replaces the pending entry (W06-2 Q8) as kizuna_app; the worker inherits the grant.
SELECT kernel.enable_user_rls('identity.user_schedule_history'::regclass);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON identity.user_schedule_history TO kizuna_app;
--> statement-breakpoint
-- GET /v1/me and the schedule fields of PATCH /v1/me/settings need the caller's own identity.user
-- row. identity.user has no RLS and kizuna_app has no privilege on it (W06-1 Q2a), so the API
-- gets a view that only ever shows (and, through the auto-updatable view, changes) the row of
-- app.user_id: no other row, no other column than the ones below. The view runs with its owner's
-- rights, so kizuna_app still has nothing on the table itself.
CREATE VIEW identity.user_profile WITH (security_barrier = true) AS
  SELECT id, email, display_name, locale, timezone, day_start_hour, created_at, updated_at
    FROM identity."user"
   WHERE id = nullif(current_setting('app.user_id', true), '')::uuid
     AND deleted_at IS NULL
  WITH CHECK OPTION;
--> statement-breakpoint
GRANT SELECT ON identity.user_profile TO kizuna_app;
--> statement-breakpoint
GRANT UPDATE (timezone, day_start_hour, updated_at) ON identity.user_profile TO kizuna_app;
