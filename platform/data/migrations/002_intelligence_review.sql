-- Durable, workspace-scoped intelligence review state.
-- Apply only to the private CASEFILE PostgreSQL database.
BEGIN;

CREATE TABLE casefile_intelligence_reviews (
  workspace_id uuid NOT NULL REFERENCES casefile_workspaces(id),
  investigation_id text NOT NULL CHECK (length(btrim(investigation_id)) BETWEEN 1 AND 256),
  revision integer NOT NULL CHECK (revision > 0),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  review_queue jsonb NOT NULL CHECK (jsonb_typeof(review_queue) = 'object'),
  source_health_history jsonb CHECK (
    source_health_history IS NULL OR jsonb_typeof(source_health_history) = 'object'
  ),
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, investigation_id),
  CHECK (snapshot->>'schemaVersion' = '1'),
  CHECK (review_queue->>'schemaVersion' = '1')
);

CREATE INDEX casefile_intelligence_reviews_updated
  ON casefile_intelligence_reviews (workspace_id, updated_at DESC, investigation_id);

ALTER TABLE casefile_intelligence_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_intelligence_reviews FORCE ROW LEVEL SECURITY;

CREATE POLICY casefile_intelligence_reviews_select
  ON casefile_intelligence_reviews FOR SELECT
  USING (casefile_has_workspace_access(workspace_id, NULL));

CREATE POLICY casefile_intelligence_reviews_insert
  ON casefile_intelligence_reviews FOR INSERT
  WITH CHECK (
    updated_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
    AND casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer'])
  );

CREATE POLICY casefile_intelligence_reviews_update
  ON casefile_intelligence_reviews FOR UPDATE
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer']))
  WITH CHECK (
    updated_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
    AND casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer'])
  );

CREATE FUNCTION casefile_guard_intelligence_review_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $intelligence_review_guard$
BEGIN
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.investigation_id IS DISTINCT FROM OLD.investigation_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.revision <> OLD.revision + 1
    OR NEW.updated_at < OLD.updated_at THEN
    RAISE EXCEPTION 'CASEFILE intelligence review identity and revision are immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$intelligence_review_guard$;

CREATE TRIGGER casefile_intelligence_review_guard
  BEFORE UPDATE ON casefile_intelligence_reviews
  FOR EACH ROW EXECUTE FUNCTION casefile_guard_intelligence_review_update();

REVOKE ALL ON FUNCTION casefile_guard_intelligence_review_update() FROM PUBLIC;

COMMIT;
