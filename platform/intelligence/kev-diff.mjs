const KEV_SOURCE_ID = "cisa-kev";

function catalogue(snapshot, label) {
  if (!snapshot || !Array.isArray(snapshot.sources) || !Array.isArray(snapshot.items)) {
    throw new TypeError(`${label} must be a validated CASEFILE intelligence snapshot`);
  }
  const source = snapshot.sources.find((entry) => entry.sourceId === KEV_SOURCE_ID);
  if (!source || source.status !== "ok" || !source.catalogue) {
    throw new TypeError(`${label} does not contain a successful CISA KEV catalogue`);
  }
  const records = new Map();
  for (const item of snapshot.items.filter((entry) => entry.sourceId === KEV_SOURCE_ID)) {
    const cve = item.vulnerability?.cveID;
    if (typeof cve !== "string" || records.has(cve)) {
      throw new TypeError(`${label} contains a missing or duplicate structured CVE record`);
    }
    records.set(cve, item.vulnerability);
  }
  if (records.size !== source.catalogue.validatedCount) {
    throw new TypeError(`${label} catalogue count does not match structured CVE records`);
  }
  return { version: source.catalogue.version, records };
}

function stableValue(value) {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Compare two complete, successful CISA KEV snapshots. A removal means only
 * that a CVE is absent from the newer catalogue; it is not a remediation signal.
 */
export function compareKevCatalogues(previousSnapshot, currentSnapshot) {
  const previous = catalogue(previousSnapshot, "previous snapshot");
  const current = catalogue(currentSnapshot, "current snapshot");
  const added = [];
  const updated = [];
  const removed = [];

  for (const [cveID, record] of current.records) {
    const prior = previous.records.get(cveID);
    if (!prior) {
      added.push({ cveID, record });
      continue;
    }
    if (stableValue(prior) !== stableValue(record)) {
      const changedFields = [...new Set([...Object.keys(prior), ...Object.keys(record)])]
        .filter((field) => stableValue(prior[field]) !== stableValue(record[field]))
        .sort();
      updated.push({ cveID, changedFields, previous: prior, current: record });
    }
  }
  for (const [cveID, record] of previous.records) {
    if (!current.records.has(cveID)) removed.push({ cveID, record });
  }
  const sortByCve = (a, b) => a.cveID.localeCompare(b.cveID);
  added.sort(sortByCve);
  updated.sort(sortByCve);
  removed.sort(sortByCve);
  return {
    previousVersion: previous.version,
    currentVersion: current.version,
    added,
    updated,
    removed,
    summary: { added: added.length, updated: updated.length, removed: removed.length },
    removalInterpretation: "Catalogue absence is not evidence that a vulnerability is fixed or no longer exploited.",
  };
}
