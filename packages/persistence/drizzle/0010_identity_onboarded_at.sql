ALTER TABLE "identity"."user_settings" ADD COLUMN "onboarded_at" timestamp with time zone;
--> statement-breakpoint
-- W06-8: the web kept "onboarded" in ui preferences (W06-6). Move it to the column and drop the key.
UPDATE "identity"."user_settings"
   SET "onboarded_at" = "updated_at"
 WHERE "ui"->>'onboarded' = 'true';
--> statement-breakpoint
UPDATE "identity"."user_settings"
   SET "ui" = "ui" - 'onboarded'
 WHERE "ui" ? 'onboarded';
