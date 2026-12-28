import assert from "node:assert/strict";
import test from "node:test";
import { compareKevCatalogues } from "./kev-diff.mjs";

function record(cveID, notes = "Original note") {
  return {
    cveID, vendorProject: "Example Vendor", product: "Example Product",
    vulnerabilityName: "Example vulnerability", dateAdded: "2026-12-20",
    shortDescription: "Observed exploitation.", requiredAction: "Apply update.",
    dueDate: "2027-01-10", knownRansomwareCampaignUse: "Unknown",
    notes, cwes: ["CWE-79"],
  };
}

function snapshot(version, records) {
  return {
    sources: [{
      sourceId: "cisa-kev", status: "ok", count: records.length,
      catalogue: { version, validatedCount: records.length },
    }],
    items: records.map((vulnerability) => ({
      id: `cisa-kev:${vulnerability.cveID}`,
      sourceId: "cisa-kev",
      vulnerability,
    })),
  };
}

test("computes deterministic added, updated and removed CVE changes", () => {
  const previous = snapshot("2026.12.22", [
    record("CVE-2026-10001"),
    record("CVE-2026-10002"),
  ]);
  const current = snapshot("2026.12.23", [
    record("CVE-2026-10001", "Clarified vendor notes"),
    record("CVE-2026-10003"),
  ]);
  const before = structuredClone(previous);
  const diff = compareKevCatalogues(previous, current);
  assert.deepEqual(diff.summary, { added: 1, updated: 1, removed: 1 });
  assert.deepEqual(diff.added.map((entry) => entry.cveID), ["CVE-2026-10003"]);
  assert.deepEqual(diff.updated.map((entry) => entry.cveID), ["CVE-2026-10001"]);
  assert.deepEqual(diff.updated[0].changedFields, ["notes"]);
  assert.deepEqual(diff.removed.map((entry) => entry.cveID), ["CVE-2026-10002"]);
  assert.match(diff.removalInterpretation, /not evidence.*fixed/i);
  assert.deepEqual(previous, before);
});

test("rejects incomplete or unsuccessful catalogue snapshots", () => {
  assert.throws(() => compareKevCatalogues({}, snapshot("2026.12.23", [])), /validated CASEFILE/);
  const failed = snapshot("2026.12.22", []);
  failed.sources[0].status = "error";
  assert.throws(() => compareKevCatalogues(failed, snapshot("2026.12.23", [])), /successful CISA KEV/);
  const inconsistent = snapshot("2026.12.22", [record("CVE-2026-10001")]);
  inconsistent.sources[0].catalogue.validatedCount = 2;
  assert.throws(() => compareKevCatalogues(inconsistent, snapshot("2026.12.23", [])), /count does not match/);
});
