-- CASEFILE invitation-bound workspace membership.
-- Tokens are stored only as SHA-256 hashes; invitee email is stored as a
-- keyed HMAC digest so it cannot be used as a plaintext membership key.
BEGIN;

CREATE TABLE casefile_workspace_invitations (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES casefile_workspaces(id),
  invitee_email_hash char(64) NOT NULL CHECK (invitee_email_hash ~ '^[a-f0-9]{64}$'),
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  role text NOT NULL CHECK (role IN ('administrator', 'investigator', 'editor', 'reviewer', 'reader')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired', 'delivery_failed')),
  invited_by uuid NOT NULL REFERENCES casefile_users(id),
  accepted_by uuid REFERENCES casefile_users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  request_id text NOT NULL CHECK (length(btrim(request_id)) BETWEEN 1 AND 160),
  CHECK (expires_at > created_at),
  CHECK ((status = 'accepted' AND accepted_at IS NOT NULL AND accepted_by IS NOT NULL)\n    OR (status <> 'accepted' AND accepted_at IS NULL AND accepted_by IS NULL))
);

CREATE INDEX casefile_workspace_invitations_workspace_status
  ON casefile_workspace_invitations (workspace_id, status, expires_at);
CREATE INDEX casefile_workspace_invitations_expiry
  ON casefile_workspace_invitations (expires_at)
  WHERE status = 'pending';
CREATE UNIQUE INDEX casefile_workspace_invitations_one_pending_email
  ON casefile_workspace_invitations (workspace_id, invitee_email_hash)
  WHERE status = 'pending';

ALTER TABLE casefile_workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_workspace_invitations FORCE ROW LEVEL SECURITY;

CREATE POLICY casefile_workspace_invitations_select
  ON casefile_workspace_invitations FOR SELECT
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator']));

CREATE POLICY casefile_workspace_invitations_insert
  ON casefile_workspace_invitations FOR INSERT
  WITH CHECK (
    casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator'])
    AND invited_by = NULLIF(current_setting('casefile.actor_id', true), '')::uuid
  );

CREATE POLICY casefile_workspace_invitations_update
  ON casefile_workspace_invitations FOR UPDATE
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator']))
  WITH CHECK (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator']));

CREATE FUNCTION casefile_accept_workspace_invitation(
  supplied_token_hash char(64),
  supplied_email_hash char(64),
  trusted_actor uuid,
  supplied_request_id text
)
RETURNS TABLE (workspace_id uuid, assigned_role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $accept_workspace_invitation$
DECLARE
  invitation public.casefile_workspace_invitations%ROWTYPE;
  current_actor uuid;
BEGIN
  current_actor := NULLIF(current_setting('casefile.actor_id', true), '')::uuid;
  IF current_actor IS NULL OR current_actor <> trusted_actor THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'workspace invitation actor mismatch';
  END IF;
  IF supplied_token_hash !~ '^[a-f0-9]{64}$'
    OR supplied_email_hash !~ '^[a-f0-9]{64}$'
    OR supplied_request_id IS NULL
    OR length(btrim(supplied_request_id)) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invalid workspace invitation proof';
  END IF;

  SELECT * INTO invitation
  FROM public.casefile_workspace_invitations AS candidate
  WHERE candidate.token_hash = supplied_token_hash
    AND candidate.invitee_email_hash = supplied_email_hash
    AND candidate.status = 'pending'
    AND candidate.expires_at > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'workspace invitation is invalid or expired';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.casefile_workspace_memberships AS membership
    WHERE membership.workspace_id = invitation.workspace_id
      AND membership.user_id = trusted_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'workspace membership already exists';
  END IF;

  INSERT INTO public.casefile_workspace_memberships
    (id, workspace_id, user_id, role, status, invited_by, accepted_at)
  VALUES
    (gen_random_uuid(), invitation.workspace_id, trusted_actor, invitation.role,
     'active', invitation.invited_by, now());

  UPDATE public.casefile_workspace_invitations
  SET status = 'accepted', accepted_by = trusted_actor,
      accepted_at = now(), updated_at = now()
  WHERE id = invitation.id AND status = 'pending';

  INSERT INTO public.casefile_audit_events
    (id, workspace_id, actor_id, action, resource_type, resource_id,
     occurred_at, request_id, summary, metadata)
  VALUES
    (gen_random_uuid(), invitation.workspace_id, trusted_actor,
     'membership.invitation.accept', 'workspace_membership', trusted_actor::text,
     now(), supplied_request_id, 'Accepted an authorized workspace invitation',
     jsonb_build_object('role', invitation.role, 'invitationId', invitation.id));

  RETURN QUERY SELECT invitation.workspace_id, invitation.role;
END;
$accept_workspace_invitation$;

REVOKE ALL ON casefile_workspace_invitations FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_accept_workspace_invitation(char(64), char(64), uuid, text) FROM PUBLIC;

COMMIT;
