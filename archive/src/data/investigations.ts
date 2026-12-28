import { isPubliclyPublishable, sortPublications } from "./publication-eligibility";
export type Investigation = {
  id: string;
  slug: string;
  title: string;
  subtitle?: string;
  status: string;
  topic: string;
  published: string | null;
  updated: string;
  version: string;
  fictional: boolean;
  summary: string;
  finding: string;
  review?: { status?: string; reviewer?: string | null; reviewedAt?: string | null };
  [key: string]: any;
};

const records = Object.values(
  import.meta.glob("./investigations/*.json", { eager: true, import: "default" })
) as Investigation[];

// The public site is a release surface, not a research workspace.
// Discover records from the dossier directory; publish only records that pass
// the shared, fail-closed editorial eligibility policy.
export const investigations = sortPublications(records.filter(isPubliclyPublishable));

export function getInvestigation(slug: string) {
  return investigations.find((item) => item.slug === slug);
}
