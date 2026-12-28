-- CASEFILE explicit, dual-proof identity linking.
-- External identities remain separate at Auth0; only CASEFILE internal identity
-- mappings are associated after proof of control of both accounts.
BEGIN;

CREATE TABLE casefile_identity_link_attempts (
  id uuid PRIMARY KEY,
  primary_user_id uuid NOT NULL REFERENCES casefile_users(id),
  primary_subject text NOT NULL CHECK (length(primary_subject) BETWEEN 1 AND 255),
  expected_provider text NOT NULL CHECK (expected_provider IN ('github', 'google-oauth2', 'facebook', 'auth0')),
  secondary_subject text CHECK (secondary_subject IS NULL OR length(secondary_subject) BETWEEN 1 AND 255),
  secondary_user_id uuid REFERENCES casefile_users(id),
  status text NOT NULL DEFAULT 'pending_secondary'
    CHECK (status IN ('pending_secondary', 'pending_primary_confirmation', 'completed', 'expired', 'cancelled')),
  expires_at timestamptz NOT NULL,
  secondary_authenticated_at timestamptz,
  completed_at timestamptz,
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at),
  CHECK (
    status NOT IN ('pending_primary_confirmation', 'completed')
    OR (
      secondary_subject IS NOT NULL
      AND secondary_user_id IS NOT NULL
      AND secondary_authenticated_at IS NOT NULL
    )
  )
);

CREATE INDEX casefile_identity_link_attempts_primary
  ON casefile_identity_link_attempts (primary_user_id, status, expires_at);
CREATE INDEX casefile_identity_link_attempts_expiry
  ON casefile_identity_link_attempts (expires_at)
  WHERE status IN ('pending_secondary', 'pending_primary_confirmation');

CREATE UNIQUE INDEX casefile_identity_link_events_attempt
  ON casefile_identity_link_events (attempt_id);

CREATE TABLE casefile_identity_link_events (
  id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES casefile_identity_link_attempts(id),
  primary_user_id uuid NOT NULL REFERENCES casefile_users(id),
  secondary_user_id uuid NOT NULL REFERENCES casefile_users(id),
  primary_subject text NOT NULL CHECK (length(primary_subject) BETWEEN 1 AND 255),
  secondary_subject text NOT NULL CHECK (length(secondary_subject) BETWEEN 1 AND 255),
  secondary_provider text NOT NULL CHECK (secondary_provider IN ('github', 'google-oauth2', 'facebook', 'auth0')),
  action text NOT NULL CHECK (action = 'identity.linked'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 160),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object')
);

REVOKE ALL ON casefile_identity_link_attempts FROM PUBLIC;
REVOKE ALL ON casefile_identity_link_events FROM PUBLIC;
REVOKE ALL ON SEQUENCE casefile_identity_link_attempts_id_seq FROM PUBLIC;
REVOKE ALL ON SEQUENCE casefile_identity_link_events_id_seq FROM PUBLIC;

COMMIT;
