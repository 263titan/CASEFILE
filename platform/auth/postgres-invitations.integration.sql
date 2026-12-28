-- PostgreSQL integration coverage for one-time invitation exchange and acceptance.
-- Run after migrations 001 through 006 and tenant-isolation.integration.sql.
BEGIN;

INSERT INTO casefile_users (id) VALUES
  ('61111111-1111-4111-8111-111111111111'),
  ('62222222-2222-4222-8222-222222222222');

INSERT INTO casefile_workspaces (id, owner_id, name, kind)
VALUES (
  '63333333-3333-4333-8333-333333333333',
  '61111111-1111-4111-8111-111111111111',
  'Invitation integration workspace',
  'individual'
);
SELECT set_config('casefile.actor_id', '61111111-1111-4111-8111-111111111111', true);
INSERT INTO casefile_workspace_memberships
  (id, workspace_id, user_id, role, status, invited_by, accepted_at)
VALUES (
  '64444444-4444-4444-8444-444444444444',
  '63333333-3333-4333-8333-333333333333',
  '61111111-1111-4111-8111-111111111111',
  'owner',
  'active',
  '61111111-1111-4111-8111-111111111111',
  now()
);

INSERT INTO casefile_workspace_invitations
  (id, workspace_id, email_normalized, role, token_hash, status, invited_by, created_at, expires_at, request_id)
VALUES
  ('65555555-5555-4555-8555-555555555555',
   '63333333-3333-4333-8333-333333333333',
   'invitee@example.org', 'reader',
   'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
   'pending', '61111111-1111-4111-8111-111111111111', now(), now() + interval '1 day',
   'invitation-integration-accept'),
  ('66666666-6666-4666-8666-666666666666',
   '63333333-3333-4333-8333-333333333333',
   'different@example.org', 'investigator',
   'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
   'pending', '61111111-1111-4111-8111-111111111111', now(), now() + interval '1 day',
   'invitation-integration-email-mismatch');

SET LOCAL ROLE casefile_runtime;
SELECT casefile_exchange_workspace_invitation(
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  '67777777-7777-4777-8777-777777777777',
  now(),
  now() + interval '10 minutes'
);
SELECT casefile_exchange_workspace_invitation(
  'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  '68888888-8888-4888-8888-888888888888',
  now(),
  now() + interval '10 minutes'
);
SELECT set_config('casefile.actor_id', '62222222-2222-4222-8222-222222222222', true);

DO $invitation_preview_integration$
DECLARE
  preview record;
BEGIN
  SELECT * INTO preview
  FROM casefile_preview_workspace_invitation(
    'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
  );
  IF NOT FOUND
    OR preview.email_normalized <> 'invitee@example.org'
    OR preview.role <> 'reader'
    OR preview.workspace_name <> 'Invitation integration workspace' THEN
    RAISE EXCEPTION 'invitation preview must return only the valid invitation details';
  END IF;
END;
$invitation_preview_integration$;

SELECT casefile_accept_workspace_invitation(
  'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
  '62222222-2222-4222-8222-222222222222',
  'invitee@example.org',
  '69999999-9999-4999-8999-999999999999',
  '6aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'invitation-integration-accept'
);

RESET ROLE;

DO $invitation_accept_integration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM casefile_workspace_memberships
    WHERE workspace_id = '63333333-3333-4333-8333-333333333333'
      AND user_id = '62222222-2222-4222-8222-222222222222'
      AND role = 'reader' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'accepting a valid invitation must create only the invited role membership';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM casefile_workspace_invitations
    WHERE id = '65555555-5555-4555-8555-555555555555'
      AND status = 'accepted'
      AND accepted_by = '62222222-2222-4222-8222-222222222222'
  ) THEN
    RAISE EXCEPTION 'accepting an invitation must mark it accepted by the authenticated user';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM casefile_workspace_invitation_sessions
    WHERE id = '67777777-7777-4777-8777-777777777777'
      AND consumed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'accepting an invitation must consume the temporary browser session';
  END IF;
END;
$invitation_accept_integration$;

SET LOCAL ROLE casefile_runtime;
SELECT set_config('casefile.actor_id', '62222222-2222-4222-8222-222222222222', true);

DO $invitation_replay_integration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM casefile_workspace_invitations
    WHERE workspace_id = '63333333-3333-4333-8333-333333333333'
  ) THEN
    RAISE EXCEPTION 'reader membership must not reveal workspace invitation records';
  END IF;

  BEGIN
    PERFORM casefile_accept_workspace_invitation(
      'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      '62222222-2222-4222-8222-222222222222',
      'invitee@example.org',
      '6bbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      '6ccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'invitation-integration-replay'
    );
    RAISE EXCEPTION 'a consumed invitation session must not be replayable';
  EXCEPTION WHEN invalid_parameter_value THEN
    NULL;
  END;

  BEGIN
    PERFORM casefile_accept_workspace_invitation(
      'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      '62222222-2222-4222-8222-222222222222',
      'wrong@example.org',
      '6ddddddd-dddd-4ddd-8ddd-dddddddddddd',
      '6eeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      'invitation-integration-email-mismatch'
    );
    RAISE EXCEPTION 'a different verified email must not accept an invitation';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF EXISTS (
    SELECT 1 FROM casefile_workspace_memberships
    WHERE workspace_id = '63333333-3333-4333-8333-333333333333'
      AND user_id = '62222222-2222-4222-8222-222222222222'
      AND role = 'investigator'
  ) THEN
    RAISE EXCEPTION 'email mismatch must not create a workspace membership';
  END IF;
END;
$invitation_replay_integration$;

RESET ROLE;
ROLLBACK;
