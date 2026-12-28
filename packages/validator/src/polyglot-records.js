export const MAX_RECORDS = 500;
export const MAX_TITLE_BYTES = 16_384;
export const MAX_TAGS = 64;

/** Shared Rust/JavaScript engine contract. Returns the first deterministic validation error. */
export function validateEngineRecords(records) {
  if (!Array.isArray(records)) throw new TypeError("records must be an array");
  if (records.length > MAX_RECORDS) return { valid: false, code: "too_many_records", index: null };
  const ids = new Set();
  for (const [index, record] of records.entries()) {
    if (!record || typeof record.id !== "string" || !record.id.trim()) return { valid: false, code: "empty_id", index };
    if (ids.has(record.id)) return { valid: false, code: "duplicate_id", index };
    ids.add(record.id);
    if (typeof record.sourceId !== "string" || !record.sourceId.trim()) return { valid: false, code: "empty_source_id", index };
    if (typeof record.title !== "string" || !record.title.trim()) return { valid: false, code: "empty_title", index };
    if (new TextEncoder().encode(record.title).length > MAX_TITLE_BYTES) return { valid: false, code: "title_too_large", index };
    if (!Array.isArray(record.tags)) return { valid: false, code: "tags_array_required", index };
    if (record.tags.length > MAX_TAGS) return { valid: false, code: "too_many_tags", index };
    if (record.tags.some((tag) => typeof tag !== "string" || !tag.trim())) return { valid: false, code: "empty_tag", index };
  }
  return { valid: true, code: "valid", index: null };
}
