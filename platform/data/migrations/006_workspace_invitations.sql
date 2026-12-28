-- Explicit, single-use workspace invitations. A verified login alone never
-- grants membership; the invited email and authenticated verified email must match.
BEGIN;

CREATE TABLE casefile_workspace_invitations (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES casefile_workspaces(id),
  email_normalized text NOT NULL CHECK (length(email_normalized) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('administrator', 'investigator', 'editor', 'reviewer', 'reader')),
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by uuid NOT NULL REFERENCES casefile_users(id),
  accepted_by uuid REFERENCES casefile_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 160),
  CHECK (expires_at > created_at),
  CHECK ((status = 'accepted' AND accepted_at IS NOT NULL AND accepted_by IS NOT NULL)
      OR (status <> 'accepted' AND accepted_at IS NULL AND accepted_by IS NULL)),
  CHECK ((status = 'revoked' AND revoked_at IS NOT NULL)
      OR (status <> 'revoked' AND revoked_at IS NULL))
);

CREATE UNIQUE INDEX casefile_workspace_invitations_pending_email
  ON casefile_workspace_invitations (workspace_id, email_normalized)
  WHERE status = 'pending';
CREATE INDEX casefile_workspace_invitations_expiry
  ON casefile_workspace_invitations (expires_at)
  WHERE status = 'pending';
CREATE INDEX casefile_workspace_invitations_workspace_status
  ON casefile_workspace_invitations (workspace_id, status, created_at DESC);

CREATE TABLE casefile_workspace_invitation_sessions (
  id uuid PRIMARY KEY,
  invitation_id uuid NOT NULL REFERENCES casefile_workspace_invitations(id),
  token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at)
);

CREATE INDEX casefile_workspace_invitation_sessions_expiry
  ON casefile_workspace_invitation_sessions (expires_at)
  WHERE consumed_at IS NULL;

CREATE FUNCTION casefile_accept_workspace_invitation(
  invitation_session_hash text,
  accepting_user uuid,
  verified_email text,
  membership_id uuid,
  audit_id uuid,
  request_id text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $invitation_accept$
DECLARE
  actor uuid;
  invitation record;
BEGIN
  actor := NULLIF(current_setting('casefile.actor_id', true), '')::uuid;
  IF actor IS NULL OR actor <> accepting_user THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invitation acceptance actor mismatch';
  END IF;

  SELECT invite.id, invite.workspace_id, invite.email_normalized, invite.role,
         invite.invited_by, session.id AS session_id
  INTO invitation
  FROM public.casefile_workspace_invitation_sessions AS session
  JOIN public.casefile_workspace_invitations AS invite
    ON invite.id = session.invitation_id
  WHERE session.token_hash::text = invitation_session_hash
    AND session.consumed_at IS NULL
    AND session.expires_at > now()
    AND invite.status = 'pending'
    AND invite.expires_at > now()
  FOR UPDATE OF session, invite;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'workspace invitation is invalid or expired';
  END IF;

  IF verified_email IS NULL OR btrim(verified_email) = ''
    OR invitation.email_normalized <> lower(btrim(verified_email)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'verified email does not match invitation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.casefile_workspace_memberships AS membership
    WHERE membership.workspace_id = invitation.workspace_id
      AND membership.user_id = accepting_user
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'user already has a workspace membership';
  END IF;

  INSERT INTO public.casefile_workspace_memberships
    (id, workspace_id, user_id, role, status, invited_by, accepted_at)
  VALUES
    (membership_id, invitation.workspace_id, accepting_user, invitation.role,
     'active', invitation.invited_by, now());

  UPDATE public.casefile_workspace_invitations
  SET status = 'accepted', accepted_by = accepting_user, accepted_at = now()
  WHERE id = invitation.id;

  UPDATE public.casefile_workspace_invitation_sessions
  SET consumed_at = now()
  WHERE id = invitation.session_id;

  INSERT INTO public.casefile_audit_events
    (id, workspace_id, actor_id, action, resource_type, resource_id,
     occurred_at, request_id, summary, metadata)
  VALUES
    (audit_id, invitation.workspace_id, accepting_user,
     'workspace.invitation.accept', 'membership', membership_id::text,
     now(), request_id, 'Workspace invitation accepted',
     jsonb_build_object('invitationId', invitation.id, 'role', invitation.role));

  RETURN invitation.workspace_id;
END;
$invitation_accept$;

CREATE FUNCTION casefile_preview_workspace_invitation(invitation_session_hash text)
RETURNS TABLE (
  email_normalized text,
  role text,
  expires_at timestamptz,
  workspace_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $invitation_preview$
  SELECT invitation.email_normalized, invitation.role, invitation.expires_at, workspace.name
  FROM public.casefile_workspace_invitation_sessions AS invitation_session
  JOIN public.casefile_workspace_invitations AS invitation
    ON invitation.id = invitation_session.invitation_id
  JOIN public.casefile_workspaces AS workspace
    ON workspace.id = invitation.workspace_id
  WHERE invitation_session.token_hash::text = invitation_session_hash
    AND invitation_session.consumed_at IS NULL
    AND invitation_session.expires_at > now()
    AND invitation.status = 'pending'
    AND invitation.expires_at > now()
  LIMIT 1;
$invitation_preview$;

CREATE FUNCTION casefile_exchange_workspace_invitation(
  invitation_token_hash text,
  session_token_hash text,
  session_id uuid,
  session_created_at timestamptz,
  session_expires_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $invitation_exchange$
DECLARE
  invitation_id uuid;
BEGIN
  IF invitation_token_hash !~ '^[0-9a-f]{64}

REVOKE ALL ON casefile_workspace_invitations FROM PUBLIC;
REVOKE ALL ON casefile_workspace_invitation_sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_accept_workspace_invitation(text, uuid, text, uuid, uuid, text) FROM PUBLIC;

COMMIT;

    OR session_token_hash !~ '^[0-9a-f]{64}

REVOKE ALL ON casefile_workspace_invitations FROM PUBLIC;
REVOKE ALL ON casefile_workspace_invitation_sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_accept_workspace_invitation(text, uuid, text, uuid, uuid, text) FROM PUBLIC;

COMMIT;

    OR session_expires_at <= session_created_at
    OR session_expires_at > session_created_at + interval '10 minutes' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'workspace invitation token is invalid';
  END IF;

  SELECT id INTO invitation_id
  FROM public.casefile_workspace_invitations
  WHERE token_hash::text = invitation_token_hash
    AND status = 'pending'
    AND expires_at > session_created_at
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'workspace invitation is invalid or expired';
  END IF;

  INSERT INTO public.casefile_workspace_invitation_sessions
    (id, invitation_id, token_hash, created_at, expires_at)
  VALUES
    (session_id, invitation_id, session_token_hash, session_created_at, session_expires_at);

  RETURN true;
END;
$invitation_exchange$;

CREATE FUNCTION casefile_prune_workspace_invitations(
  cleanup_at timestamptz,
  cleanup_limit integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $invitation_cleanup$
DECLARE
  changed_count integer := 0;
  invitation_count integer := 0;
  session_count integer := 0;
BEGIN
  IF cleanup_limit < 1 OR cleanup_limit > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'workspace invitation cleanup limit is invalid';
  END IF;

  WITH expired AS (
    SELECT id FROM public.casefile_workspace_invitations
    WHERE status = 'pending' AND expires_at <= cleanup_at
    ORDER BY expires_at LIMIT cleanup_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.casefile_workspace_invitations AS invitation
  SET status = 'expired'
  FROM expired
  WHERE invitation.id = expired.id;
  GET DIAGNOSTICS invitation_count = ROW_COUNT;

  WITH expired_sessions AS (
    SELECT id FROM public.casefile_workspace_invitation_sessions
    WHERE expires_at <= cleanup_at
      OR (consumed_at IS NOT NULL AND consumed_at <= cleanup_at - interval '1 day')
    ORDER BY expires_at LIMIT cleanup_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.casefile_workspace_invitation_sessions AS session
  USING expired_sessions
  WHERE session.id = expired_sessions.id;
  GET DIAGNOSTICS session_count = ROW_COUNT;

  changed_count := invitation_count + session_count;
  RETURN changed_count;
END;
$invitation_cleanup$;

ALTER TABLE casefile_workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE casefile_workspace_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY casefile_workspace_invitation_admin_access
  ON casefile_workspace_invitations
  FOR ALL
  USING (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator']))
  WITH CHECK (casefile_has_workspace_access(workspace_id, ARRAY['owner', 'administrator']));

REVOKE ALL ON FUNCTION casefile_preview_workspace_invitation(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_exchange_workspace_invitation(text, text, uuid, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_prune_workspace_invitations(timestamptz, integer) FROM PUBLIC;

REVOKE ALL ON casefile_workspace_invitations FROM PUBLIC;
REVOKE ALL ON casefile_workspace_invitation_sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION casefile_accept_workspace_invitation(text, uuid, text, uuid, uuid, text) FROM PUBLIC;

COMMIT;
