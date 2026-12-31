CREATE SCHEMA "drills";
--> statement-breakpoint
CREATE TABLE "drills"."exercise_spec" (
	"hash" "bytea" PRIMARY KEY NOT NULL,
	"exercise_type" text NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exercise_spec_hash_check" CHECK (octet_length("drills"."exercise_spec"."hash") = 32)
);
--> statement-breakpoint
-- Grants (the worker inherits kizuna_app's). Specs are shared by all learners and never change:
-- no user_id and so no RLS, SELECT and INSERT only. No learner data may go into a spec.
GRANT USAGE ON SCHEMA drills TO kizuna_app, kizuna_maint;
--> statement-breakpoint
GRANT SELECT, INSERT ON drills.exercise_spec TO kizuna_app;
