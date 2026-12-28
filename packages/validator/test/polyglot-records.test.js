import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { validateEngineRecords } from "../src/polyglot-records.js";

const fixtureUrl = new URL("../../../engines/fixtures/record-validation.tsv", import.meta.url);
const rows = (await readFile(fixtureUrl, "utf8")).trimEnd().split("\n").slice(1).map((line) => {
  const [batch, id, sourceId, title, tags, expected] = line.split("\t");
  return { batch, record: { id, sourceId, title, tags: tags === "" ? [] : tags.split(",") }, expected };
});
const batches = new Map();
for (const row of rows) {
  const batch = batches.get(row.batch) ?? { records: [], expected: row.expected };
  batch.records.push(row.record);
  batches.set(row.batch, batch);
}

for (const [name, batch] of batches) {
  test("shared engine fixture: " + name, () => {
    assert.equal(validateEngineRecords(batch.records).code, batch.expected);
  });
}

test("shared engine contract rejects over-limit batches without truncation", () => {
  const records = Array.from({ length: 501 }, (_, index) => ({
    id: "record-" + index, sourceId: "source-" + index, title: "Lead", tags: [],
  }));
  assert.deepEqual(validateEngineRecords(records), { valid: false, code: "too_many_records", index: null });
});

test("shared engine contract measures title size in UTF-8 bytes", () => {
  const result = validateEngineRecords([{ id: "unicode", sourceId: "source", title: "é".repeat(8193), tags: [] }]);
  assert.equal(result.code, "title_too_large");
});
