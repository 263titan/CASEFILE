import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createAccountLinkingService } from "./account-linking.mjs";

const now = new Date("2026-12-28T12:00:00.000Z");
const primaryUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const secondaryUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const primarySubject = "github|primary-subject";
const secondarySubject = "google-oauth2|secondary-subject";
const catalogue = [
  { id: "github", enabled: true },
  { id: "google", enabled: true },
  { id: "facebook", enabled: false },
  { id: "email-password", enabled: true },
];
const primaryRequest = {
  auth0: { client: { getSession: async () => ({ user: { sub: primarySubject, auth_time: Math.floor(now.getTime() / 1000) } }) } },
};
const secondaryRequest = {
  auth0: { client: { getSession: async () => ({ user: { sub: secondarySubject, auth_time: Math.floor(now.getTime() / 1000) } }) } },
};

function fakePool(options = {}) {
  const calls = [];
  const attempts = [];
  const events = [];
  const pool = {
    calls,
    attempts,
    events,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("SELECT identity.user_id FROM casefile_user_identities")) {
        const subject = values[0];
        const userId = subject === primarySubject ? primaryUserId : secondaryUserId;
        return { rows: [{ user_id: userId }] };
      }
      if (sql.startsWith("UPDATE casefile_identity_link_attempts SET status = 'expired'")) return { rows: [] };
      if (sql.startsWith("SELECT id FROM casefile_identity_link_attempts")) {
        return { rows: options.activeAttempts ?? [] };
      }
      if (sql.startsWith("INSERT INTO casefile_identity_link_attempts")) {
        attempts.push({
          id: values[0],
          primary_user_id: values[1],
          primary_subject: values[2],
          expected_provider: values[3],
          expires_at: values[4],
          request_id: values[5],
        });
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE casefile_identity_link_attempts SET secondary_subject")) {
        if (options.secondaryUpdateDenied || values[1] === primarySubject || values[2] === primaryUserId) return { rows: [] };
        return { rows: [{ id: values[0] }] };
      }
      if (sql.startsWith("SELECT id, expected_provider, primary_subject")) {
        return { rows: (options.pendingRows ?? []).filter((row) => row.id === values[0]
          && row.primary_user_id === values[1] && row.primary_subject === values[2]
          && row.expires_at > values[3]) };
      }
      throw new Error("Unexpected pool query: " + sql);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.startsWith("SELECT set_config")) return { rows: [] };
          if (sql.startsWith("SELECT * FROM casefile_identity_link_attempts")) {
            return { rows: options.attemptRows ?? [{
              id: values[0],
              primary_user_id: primaryUserId,
              primary_subject: primarySubject,
              expected_provider: "google-oauth2",
              secondary_subject: secondarySubject,
              secondary_user_id: secondaryUserId,
              request_id: randomUUID(),
            }] };
          }
          if (sql.startsWith("SELECT identity.user_id, users.disabled_at")) {
            return { rows: options.secondaryIdentityRows ?? [{ user_id: secondaryUserId, disabled_at: null }] };
          }
          if (sql.startsWith("SELECT count(*)::integer")) {
            return { rows: [{ count: options.identityCount ?? 1 }] };
          }
          if (sql.startsWith("SELECT casefile_identity_link_has_workspace_data")) {
            return { rows: [{ has_workspace_data: options.hasWorkspaceData === true }] };
          }
          if (sql.startsWith("UPDATE casefile_user_identities SET user_id")) {
            if (options.identityMoveDenied) return { rows: [] };
            return { rows: [{ id: randomUUID() }] };
          }
          if (sql.startsWith("UPDATE casefile_users SET disabled_at")) return { rows: [] };
          if (sql.startsWith("DELETE FROM casefile_auth_sessions")) return { rows: [] };
          if (sql.startsWith("UPDATE casefile_identity_link_attempts SET status = 'completed'")) return { rows: [] };
          if (sql.startsWith("INSERT INTO casefile_identity_link_events")) {
            events.push(values);
            return { rows: [] };
          }
          throw new Error("Unexpected client query: " + sql);
        },
        release() {},
      };
    },
  };
  return pool;
}

test("begins a short-lived link attempt only for an enabled provider connection", async () => {
  const pool = fakePool();
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  const result = await service.begin({ request: primaryRequest, provider: "google" });
  assert.equal(result.connection, "google-oauth2");
  assert.match(result.returnTo, /^\/auth\/link\/secondary-complete\?attemptId=/);
  assert.equal(pool.attempts.length, 1);
  assert.equal(pool.attempts[0].primary_user_id, primaryUserId);
  assert.equal(pool.attempts[0].primary_subject, primarySubject);
  assert.equal(pool.attempts[0].expected_provider, "google-oauth2");
  assert.ok(pool.attempts[0].expires_at.getTime() - now.getTime() <= 10 * 60 * 1000);
});

test("does not start linking through a disabled provider or an arbitrary connection", async () => {
  const pool = fakePool();
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  await assert.rejects(service.begin({ request: primaryRequest, provider: "facebook" }), /not configured/);
  await assert.rejects(service.begin({ request: primaryRequest, provider: "https://evil.example" }), /not configured/);
  assert.equal(pool.attempts.length, 0);
});

test("requires fresh proof from the requested secondary provider", async () => {
  const pool = fakePool();
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  const result = await service.completeSecondary({ request: secondaryRequest, attemptId: randomUUID() });
  assert.equal(result.secondaryProvider, "google-oauth2");
  assert.ok(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_identity_link_attempts SET secondary_subject")));
  const staleRequest = {
    auth0: { client: { getSession: async () => ({ user: { sub: secondarySubject, auth_time: 1 } }) } },
  };
  await assert.rejects(service.completeSecondary({ request: staleRequest, attemptId: randomUUID() }), /Sign in again/);
});

test("rejects a secondary identity from the wrong provider and refuses the primary identity itself", async () => {
  const wrongProviderPool = fakePool({ secondaryUpdateDenied: true });
  const service = createAccountLinkingService({ pool: wrongProviderPool, catalogue, clock: () => now });
  await assert.rejects(service.completeSecondary({ request: primaryRequest, attemptId: randomUUID() }), /second identity did not match/);
  assert.equal(wrongProviderPool.calls.some((call) => call.sql.startsWith("UPDATE casefile_identity_link_attempts SET secondary_subject")), true);
});

test("only exposes a pending confirmation to the original primary subject", async () => {
  const attemptId = randomUUID();
  const pool = fakePool({
    pendingRows: [{
      id: attemptId,
      primary_user_id: primaryUserId,
      expected_provider: "google-oauth2",
      primary_subject: primarySubject,
      expires_at: new Date(now.getTime() + 60_000),
    }],
  });
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  const pending = await service.pendingForPrimary({ request: primaryRequest, attemptId });
  assert.equal(pending?.primaryProvider, "github");
  const otherRequest = {
    auth0: { client: { getSession: async () => ({ user: { sub: "facebook|other", auth_time: Math.floor(now.getTime() / 1000) } }) } },
  };
  const notPrimary = await service.pendingForPrimary({ request: otherRequest, attemptId });
  assert.equal(notPrimary, null);
});

test("confirms only after fresh primary proof and records an append-only link event", async () => {
  const attemptId = randomUUID();
  const pool = fakePool();
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  const result = await service.confirm({ request: primaryRequest, attemptId });
  assert.deepEqual(result, { ok: true, provider: "google-oauth2" });
  assert.ok(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_user_identities SET user_id")));
  assert.ok(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_users SET disabled_at")));
  assert.ok(pool.calls.some((call) => call.sql.startsWith("DELETE FROM casefile_auth_sessions")));
  assert.equal(pool.events.length, 1);
  assert.equal(JSON.parse(pool.events[0][9]).workspaceDataMerged, false);
});

test("refuses to merge a secondary account that has any workspace memberships or ownership", async () => {
  const pool = fakePool({ hasWorkspaceData: true });
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  await assert.rejects(service.confirm({ request: primaryRequest, attemptId: randomUUID() }), /workspace access or ownership/);
  assert.equal(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_user_identities SET user_id")), false);
  assert.ok(pool.calls.some((call) => call.sql === "ROLLBACK"));
});

test("refuses a secondary account that already has other linked identities", async () => {
  const pool = fakePool({ identityCount: 2 });
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  await assert.rejects(service.confirm({ request: primaryRequest, attemptId: randomUUID() }), /other linked identities/);
  assert.equal(pool.calls.some((call) => call.sql.startsWith("UPDATE casefile_user_identities SET user_id")), false);
});

test("never uses matching email addresses to identify or merge accounts", async () => {
  const pool = fakePool();
  const service = createAccountLinkingService({ pool, catalogue, clock: () => now });
  await service.begin({ request: primaryRequest, provider: "google" });
  assert.equal(pool.calls.some((call) => /email/.test(call.sql)), false);
});
