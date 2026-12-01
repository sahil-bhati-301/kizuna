-- A new release retires the previous one: the only UPDATE allowed on content_release is
-- is_current true -> false (W03-5). Every other change, and every DELETE, stays rejected.
CREATE OR REPLACE FUNCTION "content"."content_release_immutable"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.is_current AND NOT NEW.is_current
     AND (NEW.semver, NEW.source_manifest, NEW.created_at, NEW.source, NEW.source_version, NEW.license)
       IS NOT DISTINCT FROM
         (OLD.semver, OLD.source_manifest, OLD.created_at, OLD.source, OLD.source_version, OLD.license)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'content_release rows are immutable' USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE UNIQUE INDEX "content_release_one_current" ON "content"."content_release" ("is_current") WHERE "is_current";
