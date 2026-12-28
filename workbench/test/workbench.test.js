import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = await readFile(join(root, "index.html"), "utf8");
const app = await readFile(join(root, "app.js"), "utf8");
const readme = await readFile(join(root, "README.md"), "utf8");

test("workbench browser script passes Node syntax validation", () => {
  const result = spawnSync(process.execPath, ["--check", join(root, "app.js")], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("workbench distinguishes live account access from illustrative investigation data", () => {
  assert.match(html, /LIVE ACCESS · INVESTIGATIONS LIVE/);
  assert.match(html, /Your identity and workspace membership are verified by the private server/i);
  assert.match(html, /intelligence inbox remains illustrative/i);
  assert.match(html, /id="workspace-name"/);
  assert.match(html, /id="account-name"/);
  assert.match(app, /loadAuthenticatedWorkspaceContext/);
  assert.match(readme, /private authenticated runtime/i);
});

test("every navigation destination has a corresponding panel", () => {
  const destinations = [...html.matchAll(/data-view="([^"]+)"/g)].map((match) => match[1]);
  const panels = [...html.matchAll(/data-panel="([^"]+)"/g)].map((match) => match[1]);
  for (const destination of destinations) assert.ok(panels.includes(destination), `Missing panel: ${destination}`);
});

test("investigation search and durable create controls call the private workspace API", () => {
  assert.match(html, /id="investigation-search"/);
  assert.match(app, /investigation-search/);
  assert.match(app, /new-form/);
  assert.match(app, /api\/workspaces\/.*\/investigations/);
  assert.match(app, /method: "POST"/);
  assert.match(app, /loadInvestigations/);
  assert.match(html, /id="detail-title"/);
  assert.match(app, /async function openInvestigation/);
  assert.match(app, /\/investigations\/.*encodeURIComponent\(investigationId\)/);
  assert.match(app, /nextInvestigationCursor/);
  assert.match(app, /query\.set\("cursor", nextInvestigationCursor\)/);
  assert.match(html, /id="load-more-investigations"/);
});

test("governance screens do not imply client-side access control or publication approval", () => {
  assert.match(html, /Team controls will not be simulated as secure/i);
  assert.match(html, /No approval action is available in this preview/i);
  assert.match(html, /Audit events require a trusted server/i);
});

test("investigation rows are not hardcoded and are fetched from the authorized workspace", () => {
  assert.match(html, /id="investigation-rows"/);
  assert.match(html, /id="all-investigation-rows"/);
  assert.match(app, /fetch\("\/api\/workspaces\/" \+ encodeURIComponent\(activeWorkspaceId\) \+ "\/investigations"/);
  assert.match(app, /const incoming = payload\.data\.items/);
  assert.match(app, /investigations = incoming/);
  assert.doesNotMatch(html, /CF-2026-00[1-4]/);
  assert.doesNotMatch(html, /data-search="cf 2026/);
});

test("intelligence inbox has a navigation destination and matching panel", () => {
  assert.match(html, /data-view="intelligence"/);
  assert.match(html, /data-panel="intelligence"/);
  assert.match(html, /LOCAL UI SPECIMEN/);
  assert.match(html, /These illustrative records are fictional/);
});

test("intelligence specimen filters records and creates safe source links", () => {
  assert.match(html, /id="intel-search"/);
  assert.match(html, /id="intel-status"/);
  assert.match(html, /id="intel-topic"/);
  assert.match(app, /renderIntelligenceInbox/);
  assert.match(app, /createElement\("article"\)/);
  assert.match(app, /textContent = item\.title/);
  assert.match(app, /rel = "noopener noreferrer"/);
  assert.match(app, /safeUrl\.protocol !== "https:"/);
  assert.doesNotMatch(app, /intelligenceList\.innerHTML/);
  assert.match(app, /Fictional, read-only records/);
});

test("intelligence preview does not offer analyst actions or imply a live connection", () => {
  assert.match(html, /no live feed, private inbox, or persistent analyst decisions are connected/i);
  assert.match(html, /Analyst actions are disabled/i);
  assert.match(readme, /intelligence inbox/i);
});
