import test from "node:test";
import assert from "node:assert/strict";
import {
  isIsoCalendarDate,
  isPubliclyPublishable,
  releaseEligibilityIssues,\n  sortPublications,
} from "../src/data/publication-eligibility.ts";

const approved = {
  status: "Published",
  fictional: false,
  published: "2026-12-17",
  review: { status: "approved", reviewer: "editor-01", reviewedAt: "2026-12-16T12:00:00Z" },
};

test("drafts and researching records are never release candidates", () => {
  assert.deepEqual(releaseEligibilityIssues({ status: "Draft", fictional: true }), []);
  assert.equal(isPubliclyPublishable({ ...approved, status: "Draft" }), false);
});

test("fictional demonstrations cannot pass release eligibility", () => {
  const issues = releaseEligibilityIssues({ ...approved, fictional: true });
  assert.ok(issues.some((issue) => issue.includes("fictional=false")));
  assert.equal(isPubliclyPublishable({ ...approved, fictional: true }), false);
});

test("approved real dossiers require reviewer metadata", () => {
  assert.deepEqual(releaseEligibilityIssues({
    ...approved,
    status: "Approved",
    review: { status: "approved", reviewer: "editor-01", reviewedAt: "2026-12-17" },
  }), []);
  assert.equal(isPubliclyPublishable({ ...approved, status: "Approved" }), false);
});

test("published records fail closed when review metadata is absent or blank", () => {
  for (const review of [
    undefined,
    { status: "approved", reviewer: " ", reviewedAt: "2026-12-16" },
    { status: "pending", reviewer: "editor-01", reviewedAt: "2026-12-16" },
    { status: "approved", reviewer: "editor-01", reviewedAt: " " },
  ]) {
    assert.equal(isPubliclyPublishable({ ...approved, review }), false);
  }
});

test("publication dates must be real calendar dates, not merely date-shaped strings", () => {
  assert.equal(isIsoCalendarDate("2024-02-29"), true);
  assert.equal(isIsoCalendarDate("2026-02-29"), false);
  assert.equal(isIsoCalendarDate("2026-13-01"), false);
  assert.equal(isIsoCalendarDate("2026-12-1"), false);
  for (const published of [null, "", "2026-02-30", "17/12/2026"]) {
    assert.equal(isPubliclyPublishable({ ...approved, published }), false);
  }
});

test("only fully approved, non-fictional published dossiers are publicly eligible", () => {
  assert.equal(isPubliclyPublishable(approved), true);
});


test("published dossiers are ordered newest-first with deterministic tie-breakers", () => {
  const records = [
    { slug: "older", published: "2026-01-01", updated: "2026-01-02" },
    { slug: "same-date-z", published: "2026-12-17", updated: "2026-12-17" },
    { slug: "newest", published: "2026-12-18", updated: "2026-12-18" },
    { slug: "same-date-a", published: "2026-12-17", updated: "2026-12-17" },
    { slug: "recently-updated", published: "2026-12-17", updated: "2026-12-20" },
  ];
  assert.deepEqual(sortPublications(records).map((record) => record.slug), [
    "newest",
    "recently-updated",
    "same-date-a",
    "same-date-z",
    "older",
  ]);
  assert.equal(records[0].slug, "older", "sorting must not mutate the caller's array");
});
