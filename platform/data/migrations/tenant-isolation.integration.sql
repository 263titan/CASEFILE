-- Live RLS regression suite. Run after migrations 001 through 006 as a
-- database administrator. The application role is deliberately not an owner.
CREATE ROLE casefile_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO casefile_runtime;
GRANT EXECUTE ON FUNCTION casefile_has_workspace_access(uuid, text[]) TO casefile_runtime;
GRANT EXECUTE ON FUNCTION casefile_is_workspace_owner(uuid) TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_workspaces TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_workspace_memberships TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_research_records TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_evidence_vault_records TO casefile_runtime;
GRANT SELECT, INSERT ON casefile_audit_events TO casefile_runtime;
GRANT SELECT, INSERT ON casefile_intelligence_collection_runs TO casefile_runtime;
GRANT SELECT, INSERT ON casefile_intelligence_review_decisions TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_users TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_user_identities TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON casefile_auth_sessions TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_identity_link_attempts TO casefile_runtime;
GRANT INSERT ON casefile_identity_link_events TO casefile_runtime;
GRANT EXECUTE ON FUNCTION casefile_identity_link_has_workspace_data(uuid, uuid) TO casefile_runtime;
GRANT SELECT, INSERT, UPDATE ON casefile_workspace_invitations TO casefile_runtime;
GRANT EXECUTE ON FUNCTION casefile_accept_workspace_invitation(char(64), char(64), uuid, text) TO casefile_runtime;

-- Migration 004 requires every new workspace owner/member to have an internal
-- CASEFILE user row. These are isolated test identities, not real accounts.
INSERT INTO casefile_users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  ('99999999-9999-4999-8999-999999999999'),
  ('ffffffff-ffff-4fff-8fff-ffffffffffff');

INSERT INTO casefile_workspaces (id, name, kind, owner_id) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Tenant A', 'team', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('22222222-2222-4222-8222-222222222222', 'Tenant B', 'team', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO casefile_workspace_memberships
  (id, workspace_id, user_id, role, status, accepted_at) VALUES
  ('11111111-aaaa-4aaa-8aaa-111111111111', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner', 'active', now()),
  ('22222222-aaaa-4aaa-8aaa-222222222222', '22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'owner', 'active', now()),
  ('11111111-bbbb-4bbb-8bbb-111111111111', '11111111-1111-4111-8111-111111111111', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'administrator', 'active', now()),
  ('11111111-cccc-4ccc-8ccc-111111111111', '11111111-1111-4111-8111-111111111111', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'reviewer', 'active', now()),
  ('11111111-9999-4999-8999-111111111111', '11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', 'investigator', 'active', now());

INSERT INTO casefile_research_records
  (workspace_id, investigation_id, record_id, record_type, revision, payload, created_at, updated_at)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'case-a', 'case-a', 'investigation', 1,
   '{"type":"investigation","id":"case-a","workspaceId":"11111111-1111-4111-8111-111111111111","investigationId":"case-a","revision":1}'::jsonb, now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'case-b', 'case-b', 'investigation', 1,
   '{"type":"investigation","id":"case-b","workspaceId":"22222222-2222-4222-8222-222222222222","investigationId":"case-b","revision":1}'::jsonb, now(), now());

INSERT INTO casefile_intelligence_reviews
  (workspace_id, investigation_id, revision, snapshot, review_queue, source_health_history, updated_by)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'case-a', 1,
   '{"schemaVersion":1,"generatedAt":"2026-12-28T10:00:00.000Z"}'::jsonb,
   '{"schemaVersion":1,"generatedAt":"2026-12-28T10:00:00.000Z","entries":[]}'::jsonb,
   NULL, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

GRANT SELECT, INSERT, UPDATE ON casefile_intelligence_reviews TO casefile_runtime;

-- Invitation acceptance is bound to the verified actor, one-time token
-- digest, verified email digest, expiry, and explicit role. It creates only
-- the invited membership and an append-only audit event.
INSERT INTO casefile_workspace_invitations
  (id, workspace_id, invitee_email_hash, token_hash, role, status, invited_by, expires_at, request_id)
VALUES
  ('66666666-6666-4666-8666-666666666666',
   '11111111-1111-4111-8111-111111111111',
   repeat('b', 64), repeat('a', 64), 'investigator', 'pending',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now() + interval '1 hour', 'ci-invitation-acceptance');

SET ROLE casefile_runtime;
-- Accept the invitation as the invited account. The function is the
-- only path that permits an invitee without an existing membership to join.
BEGIN;
SELECT set_config('casefile.actor_id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
DO $invitation_accept$
DECLARE
  accepted_workspace uuid;
  accepted_role text;
BEGIN
  SELECT workspace_id, assigned_role INTO accepted_workspace, accepted_role
  FROM casefile_accept_workspace_invitation(
    repeat('a', 64)::char(64),
    repeat('b', 64)::char(64),
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'ci-invitation-acceptance'
  );
  IF accepted_workspace <> '11111111-1111-4111-8111-111111111111'
    OR accepted_role <> 'investigator' THEN
    RAISE EXCEPTION 'Invitation acceptance returned an unexpected workspace or role';
  END IF;
  IF (SELECT count(*) FROM casefile_workspace_memberships
      WHERE workspace_id = accepted_workspace
        AND user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
        AND role = 'investigator' AND status = 'active') <> 1 THEN
    RAISE EXCEPTION 'Invitation did not create exactly the authorized active membership';
  END IF;
END
$invitation_accept$;
COMMIT;

-- A replayed token or mismatched email digest must not create another membership.
BEGIN;
SELECT set_config('casefile.actor_id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
DO $invitation_replay$
BEGIN
  BEGIN
    PERFORM * FROM casefile_accept_workspace_invitation(
      repeat('a', 64)::char(64),
      repeat('c', 64)::char(64),
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'ci-invitation-replay'
    );
    RAISE EXCEPTION 'Mismatched invitation email unexpectedly accepted';
  EXCEPTION WHEN no_data_found THEN
    NULL;
  END;
END
$invitation_replay$;
ROLLBACK;


-- An active Tenant A owner sees exactly Tenant A, not Tenant B.
BEGIN;
SELECT set_config('casefile.actor_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM casefile_research_records) <> 1 THEN
    RAISE EXCEPTION 'Tenant A can see records outside its workspace';
  END IF;
  IF (SELECT count(*) FROM casefile_workspace_memberships) <> 4 THEN
    RAISE EXCEPTION 'Tenant A can see memberships outside its workspace';
  END IF;
END
$$;
COMMIT;

-- Actor context must not survive transaction completion on a reused session.
DO $$
BEGIN
  IF COALESCE(current_setting('casefile.actor_id', true), '') <> '' THEN
    RAISE EXCEPTION 'Transaction-local actor context leaked after COMMIT';
  END IF;
END
$$;

-- A valid but unrelated actor sees no tenant rows.
BEGIN;
SELECT set_config('casefile.actor_id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM casefile_research_records) <> 0 THEN
    RAISE EXCEPTION 'Unmatched actor can read tenant records';
  END IF;
END
$$;
COMMIT;

-- Tenant A cannot insert a record into Tenant B, even with a valid payload.
BEGIN;
SELECT set_config('casefile.actor_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO casefile_research_records
      (workspace_id, investigation_id, record_id, record_type, revision, payload, created_at, updated_at)
    VALUES
      ('22222222-2222-4222-8222-222222222222', 'case-b', 'forged', 'investigation', 1,
       '{"type":"investigation","id":"forged","workspaceId":"22222222-2222-4222-8222-222222222222","investigationId":"case-b","revision":1}'::jsonb,
       now(), now());
    RAISE EXCEPTION 'Cross-tenant insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;

-- The owner cannot demote or suspend their own protected owner membership.
BEGIN;
SELECT set_config('casefile.actor_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
DO $$
BEGIN
  BEGIN
    UPDATE casefile_workspace_memberships
       SET status = 'suspended'
     WHERE workspace_id = '11111111-1111-4111-8111-111111111111'
       AND user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    RAISE EXCEPTION 'Owner membership demotion unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
END
$$;
ROLLBACK;

-- An administrator may manage memberships but cannot manufacture a second owner.
BEGIN;
SELECT set_config('casefile.actor_id', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO casefile_workspace_memberships
      (id, workspace_id, user_id, role, status, accepted_at)
    VALUES
      ('11111111-dddd-4ddd-8ddd-111111111111',
       '11111111-1111-4111-8111-111111111111',
       'ffffffff-ffff-4fff-8fff-ffffffffffff',
       'owner', 'active', now());
    RAISE EXCEPTION 'Administrator unexpectedly created another workspace owner';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;

-- A reviewer can read the workspace but cannot insert research records.
BEGIN;
SELECT set_config('casefile.actor_id', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM casefile_research_records) <> 1 THEN
    RAISE EXCEPTION 'Reviewer cannot read the assigned workspace';
  END IF;
  BEGIN
    INSERT INTO casefile_research_records
      (workspace_id, investigation_id, record_id, record_type, revision, payload, created_at, updated_at)
    VALUES
      ('11111111-1111-4111-8111-111111111111', 'case-a', 'reviewer-forged',
       'investigation', 1,
       '{"type":"investigation","id":"reviewer-forged","workspaceId":"11111111-1111-4111-8111-111111111111","investigationId":"case-a","revision":1}'::jsonb,
       now(), now());
    RAISE EXCEPTION 'Reviewer unexpectedly inserted a research record';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;

-- Even the owner cannot transfer workspace ownership through a broad UPDATE.
BEGIN;
SELECT set_config('casefile.actor_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
DO $$
BEGIN
  BEGIN
    UPDATE casefile_workspaces
       SET owner_id = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
     WHERE id = '11111111-1111-4111-8111-111111111111';
    RAISE EXCEPTION 'Workspace ownership transfer unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
END
$$;
ROLLBACK;

-- Reviewer can update only the assigned tenant's intelligence queue and append its audit event.
BEGIN;
SELECT set_config('casefile.actor_id', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true);
UPDATE casefile_intelligence_reviews
   SET revision = revision + 1,
       review_queue = '{"schemaVersion":1,"generatedAt":"2026-12-28T10:00:00.000Z","entries":[{"status":"dismissed"}]}'::jsonb,
       updated_by = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
       updated_at = clock_timestamp()
 WHERE workspace_id = '11111111-1111-4111-8111-111111111111'
   AND investigation_id = 'case-a'
   AND revision = 1;
INSERT INTO casefile_audit_events
  (id, workspace_id, actor_id, action, resource_type, resource_id, occurred_at, request_id, summary, metadata)
VALUES
  ('33333333-3333-4333-8333-333333333333',
   '11111111-1111-4111-8111-111111111111',
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
   'intelligence.review.decided', 'intelligence_review_queue', 'case-a',
   now(), 'integration-review-request', 'Analyst review decision',
   '{"targetId":"source:item","decision":"dismiss"}'::jsonb);

INSERT INTO casefile_intelligence_collection_runs
  (workspace_id, investigation_id, snapshot_digest, generated_at, snapshot, review_queue, created_by)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'case-a', repeat('a', 64), now(),
   '{"schemaVersion":1,"generatedAt":"2026-12-28T10:00:00.000Z"}'::jsonb,
   '{"schemaVersion":1,"generatedAt":"2026-12-28T10:00:00.000Z","entries":[]}'::jsonb,
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');

INSERT INTO casefile_intelligence_review_decisions
  (workspace_id, investigation_id, item_id, item_fingerprint, review_entry, created_by)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'case-a', 'source:item', repeat('b', 64),
   '{"itemId":"source:item","status":"dismissed","decisions":[{"id":"decision-1"}]}'::jsonb,
   'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
DO $casefile_review$
BEGIN
  IF (SELECT revision FROM casefile_intelligence_reviews
      WHERE workspace_id = '11111111-1111-4111-8111-111111111111'
        AND investigation_id = 'case-a') <> 2 THEN
    RAISE EXCEPTION 'Reviewer could not persist a revisioned intelligence decision';
  END IF;
  IF (SELECT count(*) FROM casefile_audit_events
      WHERE action = 'intelligence.review.decided') <> 1 THEN
    RAISE EXCEPTION 'Reviewer decision audit event was not persisted';
  END IF;
  IF (SELECT count(*) FROM casefile_intelligence_collection_runs) <> 1 THEN
    RAISE EXCEPTION 'Reviewer could not append an immutable collection run';
  END IF;
  IF (SELECT count(*) FROM casefile_intelligence_review_decisions) <> 1 THEN
    RAISE EXCEPTION 'Reviewer could not append an immutable decision ledger entry';
  END IF;
END
$casefile_review$;
COMMIT;

-- Investigator may read intelligence state but cannot decide reviews.
BEGIN;
SELECT set_config('casefile.actor_id', '99999999-9999-4999-8999-999999999999', true);

DO $casefile_investigator$
BEGIN
  IF (SELECT count(*) FROM casefile_intelligence_reviews) <> 1 THEN
    RAISE EXCEPTION 'Investigator cannot read intelligence state';
  END IF;
  IF (SELECT count(*) FROM casefile_intelligence_review_decisions) <> 0 THEN
    RAISE EXCEPTION 'Investigator can read restricted reviewer decision history';
  END IF;
  UPDATE casefile_intelligence_reviews
     SET revision = revision + 1,
         updated_by = '99999999-9999-4999-8999-999999999999'
   WHERE workspace_id = '11111111-1111-4111-8111-111111111111'
     AND investigation_id = 'case-a';
  IF FOUND THEN
    RAISE EXCEPTION 'Investigator unexpectedly changed review decisions';
  END IF;
END
$casefile_investigator$;
ROLLBACK;

RESET ROLE;
