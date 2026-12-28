import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { validateIntelligenceSnapshot } from "../intelligence/snapshot.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function parseSnapshotPath(args) {
  if (args.length !== 1 || !args[0].startsWith("--snapshot=")) {
    throw fail("INVALID_ARGUMENTS");
  }
  const path = args[0].slice("--snapshot=".length);
  if (!path) throw fail("INVALID_ARGUMENTS");
  return path;
}

export async function pushCollectionSnapshot({
  snapshot,
  runtimeUrl,
  ingestionSecret,
  workspaceId,
  investigationId,
  fetchImpl = fetch,
} = {}) {
  validateIntelligenceSnapshot(snapshot);
  if (typeof runtimeUrl !== "string" || typeof ingestionSecret !== "string"
    || ingestionSecret.length < 64 || !UUID.test(workspaceId ?? "")
    || typeof investigationId !== "string" || !investigationId.trim() || investigationId.length > 160) {
    throw fail("INVALID_CONFIGURATION");
  }
  let origin;
  try {
    origin = new URL(runtimeUrl);
  } catch {
    throw fail("INVALID_RUNTIME_URL");
  }
  if (origin.protocol !== "https:" || origin.username || origin.password
    || origin.pathname !== "/" || origin.search || origin.hash) {
    throw fail("INVALID_RUNTIME_URL");
  }
  const response = await fetchImpl(new URL("/internal/collections/ingest", origin), {
    method: "POST",
    headers: {
      authorization: "Bearer " + ingestionSecret,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ workspaceId, investigationId, snapshot }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw fail("PRIVATE_INGESTION_HTTP_" + response.status);
  const payload = await response.json();
  const result = payload?.data;
  if (!result || result.workspaceId !== workspaceId || result.investigationId !== investigationId
    || !Number.isSafeInteger(result.revision) || !Number.isSafeInteger(result.itemCount)
    || !Number.isSafeInteger(result.sourceCount)) {
    throw fail("INVALID_INGESTION_RESPONSE");
  }
  return Object.freeze({
    status: "ingested",
    workspaceId: result.workspaceId,
    investigationId: result.investigationId,
    revision: result.revision,
    itemCount: result.itemCount,
    sourceCount: result.sourceCount,
    generatedAt: result.generatedAt,
  });
}

async function main() {
  const snapshotPath = parseSnapshotPath(process.argv.slice(2));
  const metadata = await stat(snapshotPath);
  if (!metadata.isFile() || metadata.size < 1 || metadata.size > MAX_SNAPSHOT_BYTES) {
    throw fail("INVALID_SNAPSHOT_FILE");
  }
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  const result = await pushCollectionSnapshot({
    snapshot,
    runtimeUrl: process.env.CASEFILE_PRIVATE_RUNTIME_URL,
    ingestionSecret: process.env.CASEFILE_COLLECTION_INGESTION_SECRET,
    workspaceId: process.env.CASEFILE_COLLECTION_WORKSPACE_ID,
    investigationId: process.env.CASEFILE_COLLECTION_INVESTIGATION_ID,
  });
  process.stdout.write(JSON.stringify(result) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write("CASEFILE private collection handoff failed: "
      + (error?.code ?? "INGESTION_FAILED") + "\n");
    process.exitCode = 1;
  });
}
