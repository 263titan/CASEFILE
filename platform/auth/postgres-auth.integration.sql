-- CASEFILE identity schema integration assertions.
-- Run after migrations 001 through 004 in the PostgreSQL CI database.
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

ROLLBACK;
