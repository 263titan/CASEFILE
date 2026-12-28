export type PublicationCandidate = {
  status?: unknown;
  fictional?: unknown;
  published?: unknown;
  review?: {
    status?: unknown;
    reviewer?: unknown;
    reviewedAt?: unknown;
  } | null;
};

export function isIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * A release candidate must carry explicit human approval and complete review
 * metadata. A Published record additionally needs a real calendar publication
 * date. The same rule is used by the runtime loader and build-time validator.
 */
export function releaseEligibilityIssues(dossier: PublicationCandidate, name = "dossier"): string[] {
  const issues: string[] = [];
  if (!["Approved", "Published"].includes(String(dossier.status))) return issues;
  if (dossier.fictional !== false) issues.push(name + ": release candidates must explicitly set fictional=false");
  if (dossier.review?.status !== "approved") issues.push(name + ": review.status must be approved");
  if (typeof dossier.review?.reviewer !== "string" || !dossier.review.reviewer.trim()) {
    issues.push(name + ": reviewer is required");
  }
  if (typeof dossier.review?.reviewedAt !== "string" || !dossier.review.reviewedAt.trim()) {
    issues.push(name + ": reviewedAt is required");
  }
  if (!isIsoCalendarDate(dossier.published)) {
    issues.push(name + ": published must be a real ISO calendar date (YYYY-MM-DD)");
  }
  return issues;
}

export function isPubliclyPublishable(dossier: PublicationCandidate): boolean {
  return dossier.status === "Published" && releaseEligibilityIssues(dossier).length === 0;
}

/**
 * Order public records by publication recency, then update recency, then slug.
 * ISO calendar dates sort lexicographically; the slug tie-breaker keeps builds
 * stable when two records share the same dates.
 */
export function sortPublications<T extends { published?: string | null; updated?: string; slug?: string }>(
  records: readonly T[],
): T[] {
  return [...records].sort((left, right) => {
    const publicationOrder = (right.published ?? "").localeCompare(left.published ?? "");
    if (publicationOrder !== 0) return publicationOrder;
    const updateOrder = (right.updated ?? "").localeCompare(left.updated ?? "");
    if (updateOrder !== 0) return updateOrder;
    return (left.slug ?? "").localeCompare(right.slug ?? "");
  });
}
