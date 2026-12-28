-- CASEFILE identity registry and revocable Auth0 session persistence.
-- Session bodies include OAuth tokens: encrypt before persistence and grant
-- access only to the private application runtime role.
BEGIN;

CREATE TABLE casefile_users (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz
);

CREATE TABLE casefile_user_identities (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES casefile_users(id),
  provider text NOT NULL CHECK (provider ~ '^[a-z0-9_-]{1,64}$'),
  subject text NOT NULL CHECK (length(btrim(subject)) BETWEEN 1 AND 255),
  email text CHECK (email IS NULL OR length(email) <= 320),
  email_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, subject),
  UNIQUE (user_id, provider, subject)
);

ALTER TABLE casefile_workspace_memberships
  ADD CONSTRAINT casefile_membership_internal_user_fk
  FOREIGN KEY (user_id) REFERENCES casefile_users(id) NOT VALID;

ALTER TABLE casefile_workspaces
  ADD CONSTRAINT casefile_workspace_internal_owner_fk
  FOREIGN KEY (owner_id) REFERENCES casefile_users(id) NOT VALID;

CREATE INDEX casefile_user_identities_user ON casefile_user_identities (user_id);
CREATE INDEX casefile_user_identities_email_lookup
  ON casefile_user_identities (lower(email)) WHERE email IS NOT NULL;

-- No unique constraint on email: two separately authenticated identities with
-- matching email claims remain separate until an explicit linking ceremony.
CREATE TABLE casefile_auth_sessions (
  session_id_hash char(64) PRIMARY KEY CHECK (session_id_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL REFERENCES casefile_users(id),
  user_sub text NOT NULL CHECK (length(btrim(user_sub)) BETWEEN 1 AND 255),
  idp_sid text CHECK (idp_sid IS NULL OR length(idp_sid) <= 255),
  payload_nonce bytea NOT NULL CHECK (octet_length(payload_nonce) = 12),
  payload_ciphertext bytea NOT NULL,
  payload_tag bytea NOT NULL CHECK (octet_length(payload_tag) = 16),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE INDEX casefile_auth_sessions_user_expiry
  ON casefile_auth_sessions (user_id, expires_at);
CREATE INDEX casefile_auth_sessions_subject ON casefile_auth_sessions (user_sub);
CREATE INDEX casefile_auth_sessions_idp_sid
  ON casefile_auth_sessions (idp_sid) WHERE idp_sid IS NOT NULL;
CREATE INDEX casefile_auth_sessions_expiry ON casefile_auth_sessions (expires_at);

REVOKE ALL ON casefile_users FROM PUBLIC;
REVOKE ALL ON casefile_user_identities FROM PUBLIC;
REVOKE ALL ON casefile_auth_sessions FROM PUBLIC;

COMMIT;
