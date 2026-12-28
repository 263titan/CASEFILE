-- Immutable history for every successfully ingested public-intelligence collection.
-- Apply only to the private CASEFILE PostgreSQL database.
BEGIN;

CREATE TABLE casefile_intelligence_collection_runs (
  workspace_id uuid NOT NULL REFERENCES casefile_workspaces(id),
  investigation_id text NOT NULL CHECK (length(btrim(investigation_id)) BETWEEN 1 AND 160),
  snapshot_digest char(64) NOT NULL CHECK (snapshot_digest ~ '^[0-9a-f]{64}$'),
  generated_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  review_queue jsonb NOT NULL CHECK (jsonb_typeof(review_queue) = 'object'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, investigation_id, snapshot_digest),
  CHECK (snapshot->>'schemaVersion' = '1'),
  CHECK (review_queue->>'schemaVersion' = '1')
);

CREATE INDEX casefile_intelligence_collection_runs_recent
  ON casefile_intelligence_collection_runs (workspace_id, investigation_id, generated_at DESC);

ALTER TABLE casefile_intelligence_collection_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_intelligence_collection_runs FORCE ROW LEVEL SECURITY;

CREATE POLICY casefile_intelligence_collection_runs_select
  ON casefile_intelligence_collection_runs FOR SELECT
  USING (casefile_has_workspace_access(workspace_id, NULL));

CREATE POLICY casefile_intelligence_collection_runs_insert
  ON casefile_intelligence_collection_runs FOR INSERT
  WITH CHECK (
    created_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
    AND casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer'])
  );

CREATE FUNCTION casefile_reject_intelligence_collection_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $collection_history_guard$
BEGIN
  RAISE EXCEPTION 'CASEFILE intelligence collection history is immutable'
    USING ERRCODE = '23514';
END;
$collection_history_guard$;

CREATE TRIGGER casefile_intelligence_collection_history_immutable
  BEFORE UPDATE OR DELETE ON casefile_intelligence_collection_runs
  FOR EACH ROW EXECUTE FUNCTION casefile_reject_intelligence_collection_history_mutation();

CREATE TRIGGER casefile_intelligence_collection_history_no_truncate
  BEFORE TRUNCATE ON casefile_intelligence_collection_runs
  FOR EACH STATEMENT EXECUTE FUNCTION casefile_reject_intelligence_collection_history_mutation();

REVOKE ALL ON FUNCTION casefile_reject_intelligence_collection_history_mutation() FROM PUBLIC;


-- Decision ledger lets a reviewed source item retain its decision if it
-- temporarily disappears from a later collection and subsequently returns.
CREATE TABLE casefile_intelligence_review_decisions (
  workspace_id uuid NOT NULL REFERENCES casefile_workspaces(id),
  investigation_id text NOT NULL CHECK (length(btrim(investigation_id)) BETWEEN 1 AND 160),
  item_id text NOT NULL CHECK (length(btrim(item_id)) BETWEEN 1 AND 8192),
  item_fingerprint char(64) NOT NULL CHECK (length(item_fingerprint) = 64 AND item_fingerprint !~ '[^0-9a-f]'),
  review_entry jsonb NOT NULL CHECK (
    jsonb_typeof(review_entry) = 'object'
    AND review_entry->>'itemId' = item_id
    AND review_entry->>'status' <> 'pending'
    AND jsonb_typeof(review_entry->'decisions') = 'array'
    AND jsonb_array_length(review_entry->'decisions') = 1
  ),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, investigation_id, item_fingerprint)
);

CREATE INDEX casefile_intelligence_review_decisions_item
  ON casefile_intelligence_review_decisions (workspace_id, investigation_id, item_id);

ALTER TABLE casefile_intelligence_review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_intelligence_review_decisions FORCE ROW LEVEL SECURITY;

CREATE POLICY casefile_intelligence_review_decisions_select
  ON casefile_intelligence_review_decisions FOR SELECT
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer']));

CREATE POLICY casefile_intelligence_review_decisions_insert
  ON casefile_intelligence_review_decisions FOR INSERT
  WITH CHECK (
    created_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
    AND casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer'])
  );

CREATE FUNCTION casefile_reject_intelligence_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $decision_ledger_guard$
BEGIN
  RAISE EXCEPTION 'CASEFILE intelligence review decisions are immutable'
    USING ERRCODE = '23514';
END;
$decision_ledger_guard$;

CREATE TRIGGER casefile_intelligence_decisions_immutable
  BEFORE UPDATE OR DELETE ON casefile_intelligence_review_decisions
  FOR EACH ROW EXECUTE FUNCTION casefile_reject_intelligence_decision_mutation();

CREATE TRIGGER casefile_intelligence_decisions_no_truncate
  BEFORE TRUNCATE ON casefile_intelligence_review_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION casefile_reject_intelligence_decision_mutation();

REVOKE ALL ON FUNCTION casefile_reject_intelligence_decision_mutation() FROM PUBLIC;

COMMIT;
),
  review_entry jsonb NOT NULL CHECK (
    jsonb_typeof(review_entry) = 'object'
    AND review_entry->>'itemId' = item_id
    AND review_entry->>'status' <> 'pending'
    AND jsonb_typeof(review_entry->'decisions') = 'array'
    AND jsonb_array_length(review_entry->'decisions') = 1
  ),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, investigation_id, item_fingerprint)
);

CREATE INDEX casefile_intelligence_review_decisions_item
  ON casefile_intelligence_review_decisions (workspace_id, investigation_id, item_id);

ALTER TABLE casefile_intelligence_review_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_intelligence_review_decisions FORCE ROW LEVEL SECURITY;

CREATE POLICY casefile_intelligence_review_decisions_select
  ON casefile_intelligence_review_decisions FOR SELECT
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer']));

CREATE POLICY casefile_intelligence_review_decisions_insert
  ON casefile_intelligence_review_decisions FOR INSERT
  WITH CHECK (
    created_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
    AND casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator', 'reviewer'])
  );

CREATE FUNCTION casefile_reject_intelligence_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $decision_ledger_guard$
BEGIN
  RAISE EXCEPTION 'CASEFILE intelligence review decisions are immutable'
    USING ERRCODE = '23514';
END;
$decision_ledger_guard$;

CREATE TRIGGER casefile_intelligence_decisions_immutable
  BEFORE UPDATE OR DELETE ON casefile_intelligence_review_decisions
  FOR EACH ROW EXECUTE FUNCTION casefile_reject_intelligence_decision_mutation();

CREATE TRIGGER casefile_intelligence_decisions_no_truncate
  BEFORE TRUNCATE ON casefile_intelligence_review_decisions
  FOR EACH STATEMENT EXECUTE FUNCTION casefile_reject_intelligence_decision_mutation();

REVOKE ALL ON FUNCTION casefile_reject_intelligence_decision_mutation() FROM PUBLIC;

COMMIT;
