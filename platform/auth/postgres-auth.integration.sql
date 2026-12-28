-- CASEFILE identity schema integration assertions.
-- Run after migrations 001 through 005 in the PostgreSQL CI database.
BEGIN;

DO $identity_integration$
DECLARE
  first_user uuid := gen_random_uuid();
  second_user uuid := gen_random_uuid();
  first_mapping uuid := gen_random_uuid();
  second_mapping uuid := gen_random_uuid();
  shared_email text := 'same-email-fixture@example.invalid';
  identity_count integer;
  distinct_users integer;
BEGIN
  INSERT INTO casefile_users (id) VALUES (first_user), (second_user);
  INSERT INTO casefile_user_identities
    (id, user_id, provider, subject, email, email_verified)
  VALUES
    (first_mapping, first_user, 'github', 'github|fixture-one', shared_email, true),
    (second_mapping, second_user, 'google-oauth2', 'google-oauth2|fixture-two', shared_email, true);

  SELECT count(*), count(DISTINCT user_id)
  INTO identity_count, distinct_users
  FROM casefile_user_identities
  WHERE email = shared_email;

  IF identity_count <> 2 OR distinct_users <> 2 THEN
    RAISE EXCEPTION 'matching email claims must not merge provider identities';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'casefile_membership_internal_user_fk'
      AND convalidated = false
  ) THEN
    RAISE EXCEPTION 'membership identity FK must preserve legacy rows while constraining new writes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'casefile_workspace_internal_owner_fk'
      AND convalidated = false
  ) THEN
    RAISE EXCEPTION 'workspace owner identity FK must preserve legacy rows while constraining new writes';
  END IF;

  DELETE FROM casefile_user_identities WHERE id IN (first_mapping, second_mapping);
  DELETE FROM casefile_users WHERE id IN (first_user, second_user);
END;
$identity_integration$;

-- The link guard must inspect the second account's workspace data even though
-- the caller's ordinary RLS scope is limited to the primary account.
INSERT INTO casefile_users (id) VALUES
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333');
INSERT INTO casefile_workspaces (id, owner_id, name, kind)
VALUES (
  '44444444-4444-4444-8444-444444444444',
  '22222222-2222-4222-8222-222222222222',
  'Secondary account workspace',
  'individual'
);
SELECT set_config('casefile.actor_id', '22222222-2222-4222-8222-222222222222', true);
INSERT INTO casefile_workspace_memberships
  (id, workspace_id, user_id, role, status, invited_by, accepted_at)
VALUES (
  '55555555-5555-4555-8555-555555555555',
  '44444444-4444-4444-8444-444444444444',
  '22222222-2222-4222-8222-222222222222',
  'owner',
  'active',
  '22222222-2222-4222-8222-222222222222',
  now()
);

SET LOCAL ROLE casefile_runtime;
SELECT set_config('casefile.actor_id', '11111111-1111-4111-8111-111111111111', true);
DO $identity_link_guard_integration$
BEGIN
  IF NOT casefile_identity_link_has_workspace_data(
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  ) THEN
    RAISE EXCEPTION 'identity-link guard must detect secondary workspace ownership/membership';
  END IF;

  IF casefile_identity_link_has_workspace_data(
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333'
  ) THEN
    RAISE EXCEPTION 'identity-link guard must allow a secondary identity with no workspace data';
  END IF;

  BEGIN
    PERFORM casefile_identity_link_has_workspace_data(
      '33333333-3333-4333-8333-333333333333',
      '22222222-2222-4222-8222-222222222222'
    );
    RAISE EXCEPTION 'identity-link guard must reject a caller/primary actor mismatch';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$identity_link_guard_integration$;
RESET ROLE;

ROLLBACK;
