const ASSESSMENTS = new Set(["unverified", "documented"]);
const SOURCE_STATUSES = new Set(["ok", "error"]);

function isIsoDate(value) {
  return typeof value === "string"
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function requireString(value, field, { max = 2_000 } = {}) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new TypeError(`Invalid intelligence snapshot field: ${field}`);
  }
}

function validateHttpUrl(value, field) {
  requireString(value, field, { max: 4_096 });
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError(`Invalid URL in intelligence snapshot field: ${field}`);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new TypeError(`Unsafe URL in intelligence snapshot field: ${field}`);
  }
}

/**
 * Validate the serialized public-intelligence contract before artifact upload.
 * This checks shape and provenance consistency; it does not verify source truth.
 */
export function validateIntelligenceSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new TypeError("Intelligence snapshot must be an object");
  }
  if (snapshot.schemaVersion !== 1 || !isIsoDate(snapshot.generatedAt)) {
    throw new TypeError("Unsupported snapshot version or invalid generation timestamp");
  }
  if (!snapshot.collector || snapshot.collector.scope !== "curated-public-sources-only") {
    throw new TypeError("Snapshot collector scope is missing or invalid");
  }
  if (!Array.isArray(snapshot.sources) || !Array.isArray(snapshot.items)
    || !Array.isArray(snapshot.errors) || !Array.isArray(snapshot.correlationSuggestions)) {
    throw new TypeError("Snapshot collections must be arrays");
  }
  const sourceIds = new Set();
  for (const source of snapshot.sources) {
    requireString(source.sourceId, "sources.sourceId", { max: 128 });
    if (sourceIds.has(source.sourceId) || !SOURCE_STATUSES.has(source.status)) {
      throw new TypeError("Duplicate source ID or invalid source status");
    }
    sourceIds.add(source.sourceId);
    if (!Number.isInteger(source.count) || source.count < 0) {
      throw new TypeError("Source item count must be a non-negative integer");
    }
    if (source.status === "ok") {
      if (!Number.isInteger(source.httpStatus) || source.httpStatus < 200 || source.httpStatus >= 300
        || !Number.isFinite(source.durationMs) || source.durationMs < 0
        || !Number.isInteger(source.responseBytes) || source.responseBytes < 0) {
        throw new TypeError("Successful source is missing valid health telemetry");
      }
      if (source.sourceId === "cisa-kev") {
        const catalogue = source.catalogue;
        if (!catalogue || catalogue.title !== "CISA Catalog of Known Exploited Vulnerabilities"
          || typeof catalogue.version !== "string" || !/^\d{4}\.\d{2}\.\d{2}$/.test(catalogue.version)
          || !isIsoDate(catalogue.releasedAt)
          || !Number.isSafeInteger(catalogue.declaredCount) || catalogue.declaredCount < 0
          || catalogue.validatedCount !== catalogue.declaredCount
          || source.count !== catalogue.validatedCount) {
          throw new TypeError("CISA KEV catalogue metadata or record counts are inconsistent");
        }
      }
    } else if (source.count !== 0) {
      throw new TypeError("Failed sources cannot report collected items");
    }
  }
  const itemIds = new Set();
  for (const item of snapshot.items) {
    requireString(item.id, "items.id", { max: 8_192 });
    requireString(item.sourceId, "items.sourceId", { max: 128 });
    requireString(item.title, "items.title", { max: 1_200 });
    validateHttpUrl(item.url, "items.url");
    if (itemIds.has(item.id) || !sourceIds.has(item.sourceId)) {
      throw new TypeError("Duplicate item ID or item references an unknown source");
    }
    itemIds.add(item.id);
    if (!ASSESSMENTS.has(item.assessment) || !Array.isArray(item.tags)
      || item.tags.some((tag) => typeof tag !== "string" || tag.length > 128)) {
      throw new TypeError("Item assessment or topic tags are invalid");
    }
    if (!isIsoDate(item.collectedAt)
      || (item.publishedAt !== null && !isIsoDate(item.publishedAt))) {
      throw new TypeError("Item timestamps must be valid ISO-8601 timestamps");
    }
    if (!item.provenance || item.provenance.method !== "public-feed"
      && item.provenance.method !== "public-json-catalogue") {
      throw new TypeError("Item provenance method is missing or unsupported");
    }
    if (item.sourceId === "cisa-kev") {
      const vulnerability = item.vulnerability;
      if (item.provenance.method !== "public-json-catalogue"
        || !vulnerability || !/^CVE-\d{4}-\d{4,}$/.test(vulnerability.cveID ?? "")
        || item.id !== `cisa-kev:${vulnerability.cveID}`
        || !["Known", "Unknown"].includes(vulnerability.knownRansomwareCampaignUse)
        || !Array.isArray(vulnerability.cwes)
        || vulnerability.cwes.some((cwe) => typeof cwe !== "string" || !/^CWE-\d+$/.test(cwe))
        || !/^\d{4}\.\d{2}\.\d{2}$/.test(item.provenance.catalogueVersion ?? "")
        || !isIsoDate(item.provenance.catalogueReleasedAt)) {
        throw new TypeError("CISA KEV item is missing its validated vulnerability record or catalogue provenance");
      }
      for (const field of ["vendorProject", "product", "vulnerabilityName", "shortDescription", "requiredAction", "notes"]) {
        requireString(vulnerability[field], `items.vulnerability.${field}`, { max: 1_200 });
      }
      for (const field of ["dateAdded", "dueDate"]) {
        const value = vulnerability[field];
        const parsedDate = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
          ? new Date(`${value}T00:00:00.000Z`) : null;
        if (!parsedDate || !Number.isFinite(parsedDate.getTime())
          || parsedDate.toISOString().slice(0, 10) !== value) {
          throw new TypeError(`Invalid CISA KEV date field: ${field}`);
        }
      }
      if (vulnerability.forensicTriage !== undefined
        && !["Yes", "No", "Unknown"].includes(vulnerability.forensicTriage)) {
        throw new TypeError("Invalid CISA KEV forensic triage metadata");
      }
    }
    if (Object.hasOwn(item, "body") || Object.hasOwn(item, "html")
      || Object.hasOwn(item, "rawContent")) {
      throw new TypeError("Snapshot must not contain scraped article bodies");
    }
  }
  for (const source of snapshot.sources) {
    const actualCount = snapshot.items.filter((item) => item.sourceId === source.sourceId).length;
    if (source.count < actualCount) {
      throw new TypeError("Per-source raw item count is smaller than retained snapshot items");
    }
  }
  const errorSourceIds = new Set();
  for (const error of snapshot.errors) {
    if (!error || !sourceIds.has(error.sourceId) || errorSourceIds.has(error.sourceId)) {
      throw new TypeError("Snapshot source errors must reference unique configured sources");
    }
    requireString(error.message, "errors.message", { max: 2_000 });
    errorSourceIds.add(error.sourceId);
  }
  if (snapshot.sources.filter((source) => source.status === "error").length !== snapshot.errors.length
    || snapshot.sources.some((source) => (source.status === "error") !== errorSourceIds.has(source.sourceId))) {
    throw new TypeError("Source error records do not match source health statuses");
  }
  for (const suggestion of snapshot.correlationSuggestions) {
    if (suggestion.assessment !== "unverified" || suggestion.attributionEstablished !== false
      || !Array.isArray(suggestion.itemIds) || suggestion.itemIds.length < 2
      || suggestion.itemIds.some((id) => !itemIds.has(id))) {
      throw new TypeError("Correlation suggestion violates review-only integrity constraints");
    }
  }
  const summary = snapshot.summary;
  if (!summary || summary.sourcesAttempted !== snapshot.sources.length
    || summary.itemsCollected !== snapshot.items.length
    || summary.sourcesSucceeded !== snapshot.sources.filter((source) => source.status === "ok").length
    || summary.errors !== snapshot.errors.length
    || summary.correlationCandidates !== snapshot.correlationSuggestions.length) {
    throw new TypeError("Snapshot summary does not match its source records");
  }
  return snapshot;
}
