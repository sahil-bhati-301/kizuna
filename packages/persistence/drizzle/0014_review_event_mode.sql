-- W09-1 (hand-written): how an answer was given. Until now only typed answers counted for scheduling.
-- Filled by rewriting the column: RLS is forced, so an UPDATE by an owner that is not a superuser
-- would find no rows. No default: a writer must name the mode.
ALTER TABLE "memory"."review_event" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "memory"."review_event" ALTER COLUMN "mode" TYPE text USING (CASE WHEN "counts_for_scheduling" THEN 'typed' ELSE 'mc' END);--> statement-breakpoint
ALTER TABLE "memory"."review_event" ALTER COLUMN "mode" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "memory"."review_event" ADD CONSTRAINT "review_event_mode_check" CHECK ("mode" IN ('typed', 'mc'));
