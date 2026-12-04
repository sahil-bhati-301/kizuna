-- identity schema (account.md §7.4, §7.5; W06-1). Tables are generated from
-- packages/account/src/identity/schema/tables.ts; roles, grants and RLS below are hand-written.
-- Q1a: Better Auth's user model is identity.user; session, account and verification live here too.
CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE TABLE "identity"."account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_provider_account_unique" UNIQUE("provider_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "identity"."user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"display_name" text,
	"image" text,
	"locale" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"day_start_hour" integer DEFAULT 4 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_day_start_hour_range" CHECK ("identity"."user"."day_start_hour" BETWEEN 0 AND 12)
);
--> statement-breakpoint
CREATE TABLE "identity"."user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"daily_goal_minutes" text DEFAULT '10' NOT NULL,
	"desired_retention" double precision DEFAULT 0.9 NOT NULL,
	"new_per_day_max" integer DEFAULT 5 NOT NULL,
	"track" text DEFAULT 'default' NOT NULL,
	"reminders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ui" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"experiments_opt_out" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_daily_goal_allowed" CHECK ("identity"."user_settings"."daily_goal_minutes" IN ('5', '10', '20', 'clear-all-due')),
	CONSTRAINT "user_settings_retention_range" CHECK ("identity"."user_settings"."desired_retention" BETWEEN 0.80 AND 0.95),
	CONSTRAINT "user_settings_new_per_day_range" CHECK ("identity"."user_settings"."new_per_day_max" BETWEEN 0 AND 50),
	CONSTRAINT "user_settings_track_allowed" CHECK ("identity"."user_settings"."track" IN ('default', 'jlpt', 'kyoiku'))
);
--> statement-breakpoint
CREATE TABLE "identity"."verification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "identity"."account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_settings" ADD CONSTRAINT "user_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "identity"."account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "identity"."session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "identity"."verification" USING btree ("identifier");
--> statement-breakpoint
-- user_settings is user-owned: RLS forced, policy user_isolation (account §7.4). The API reads and
-- writes it as kizuna_app; the worker inherits that grant.
SELECT kernel.enable_user_rls('identity.user_settings'::regclass);
--> statement-breakpoint
GRANT USAGE ON SCHEMA identity TO kizuna_app, kizuna_maint;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON identity.user_settings TO kizuna_app;
--> statement-breakpoint
-- kizuna_auth (Q2a): the login role of the Better Auth adapter in the API, nothing else. Better
-- Auth looks sessions and tokens up before any user is known, so the four auth tables carry no
-- RLS and kizuna_app has no privilege on them (it cannot read other users' sessions). No password
-- here: the deploy (or the test harness) sets it with setAuthRolePassword.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kizuna_auth') THEN
    CREATE ROLE kizuna_auth;
  END IF;
END
$$;
--> statement-breakpoint
ALTER ROLE kizuna_auth LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
--> statement-breakpoint
GRANT USAGE ON SCHEMA identity TO kizuna_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.session, identity.account, identity.verification TO kizuna_auth;
--> statement-breakpoint
-- No DELETE on user: account deletion is W16's maintenance path.
GRANT SELECT, INSERT, UPDATE ON identity."user" TO kizuna_auth;
--> statement-breakpoint
-- Q5a: sign-up writes the user, their settings and UserRegistered in one transaction as
-- kizuna_auth. INSERT only: RLS still applies to user_settings (the transaction sets app.user_id
-- to the new user first), and the role cannot read the outbox or other users' settings.
GRANT INSERT ON identity.user_settings TO kizuna_auth;
--> statement-breakpoint
GRANT USAGE ON SCHEMA kernel TO kizuna_auth;
--> statement-breakpoint
GRANT INSERT ON kernel.outbox TO kizuna_auth;
