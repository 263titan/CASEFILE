const navButtons = [...document.querySelectorAll("[data-view]")];
const panels = [...document.querySelectorAll("[data-panel]")];
const breadcrumb = document.querySelector("#breadcrumb-current");

function showView(name) {
  const selected = panels.find((panel) => panel.dataset.panel === name);
  if (!selected) return;
  panels.forEach((panel) => {
    const active = panel === selected;
    panel.hidden = !active;
    panel.classList.toggle("active-view", active);
  });
  navButtons.forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const label = navButtons.find((button) => button.dataset.view === name)?.textContent.trim()
    || (name === "overview" ? "Overview" : name === "investigation-detail" ? "Investigation detail" : name);
  breadcrumb.textContent = label;
  window.scrollTo(0, 0);
}

navButtons.forEach((button) => button.addEventListener("click", () => {
  const url = new URL(window.location.href);
  url.searchParams.delete("investigationId");
  window.history.pushState({}, "", url);
  showView(button.dataset.view);
}));
document.querySelectorAll("[data-go]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.go));
});

let activeWorkspaceId = null;
let activeInvestigationId = null;
let investigations = [];
let nextInvestigationCursor = null;
let loadingInvestigationPage = false;
const researchRecords = { source: [], claim: [], evidence: [] };
const researchCursors = { source: null, claim: null, evidence: null };
const researchLoading = { source: false, claim: false, evidence: false };
const researchControllers = { source: null, claim: null, evidence: null };
const researchPaths = { source: "sources", claim: "claims", evidence: "evidence" };

const search = document.querySelector("#investigation-search");
const allSearch = document.querySelector("#all-investigation-search");
const emptySearch = document.querySelector("#search-empty");
const allEmptySearch = document.querySelector("#all-investigation-empty");
const overviewRows = document.querySelector("#investigation-rows");
const allRows = document.querySelector("#all-investigation-rows");
const investigationCount = document.querySelector("#investigation-count");
const navInvestigationCount = document.querySelector("#nav-investigation-count");
const queueLabel = document.querySelector("#investigation-queue-label");
const allQueueLabel = document.querySelector("#all-investigation-queue-label");
const loadMoreButton = document.querySelector("#load-more-investigations");
const allLoadMoreButton = document.querySelector("#all-load-more-investigations");

function formatUpdatedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-ZA", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(date).toUpperCase();
}

function populateEvidenceSelectors() {
  const claimSelect = document.querySelector("#evidence-claim");
  const sourceSelect = document.querySelector("#evidence-source");
  const addEvidenceButton = document.querySelector("#add-evidence");
  if (!claimSelect || !sourceSelect) return;
  claimSelect.replaceChildren();
  sourceSelect.replaceChildren();
  const claimPlaceholder = document.createElement("option");
  claimPlaceholder.value = "";
  claimPlaceholder.textContent = "Select a claim";
  claimSelect.append(claimPlaceholder);
  const sourcePlaceholder = document.createElement("option");
  sourcePlaceholder.value = "";
  sourcePlaceholder.textContent = "Select a source";
  sourceSelect.append(sourcePlaceholder);
  researchRecords.claim.forEach((record) => {
    const option = document.createElement("option");
    option.value = record.id;
    option.textContent = record.title;
    claimSelect.append(option);
  });
  researchRecords.source.forEach((record) => {
    const option = document.createElement("option");
    option.value = record.id;
    option.textContent = record.title;
    sourceSelect.append(option);
  });
  if (addEvidenceButton) addEvidenceButton.disabled = researchRecords.claim.length === 0 || researchRecords.source.length === 0;
}

function renderResearchRecordList(type) {
  const container = document.querySelector("#" + type + "-records");
  const count = document.querySelector("#" + type + "-count");
  const loadMore = document.querySelector("#load-more-" + researchPaths[type]");
  if (!container) return;
  const records = researchRecords[type];
  container.replaceChildren();
  if (count) count.textContent = String(records.length).padStart(2, "0") + (researchCursors[type] ? "+" : "");
  if (loadMore) loadMore.hidden = !researchCursors[type];
  if (records.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "No " + type + " records have been added to this investigation yet.";
    container.append(empty);
  } else {
    records.forEach((record) => {
      const item = document.createElement("article");
      item.className = "record-list-item";
      const title = document.createElement("strong");
      title.textContent = record.title;
      const meta = document.createElement("small");
      if (type === "source") meta.textContent = record.sourceType.toUpperCase() + (record.url ? " · " + record.url : "");
      if (type === "claim") meta.textContent = "ASSESSMENT · " + record.assessment.toUpperCase();
      if (type === "evidence") meta.textContent = record.relationship.toUpperCase() + (record.locator ? " · " + record.locator : "");
      item.append(title, meta);
      if (type === "evidence") {
        const excerpt = document.createElement("p");
        excerpt.textContent = record.excerpt;
        item.append(excerpt);
      }
      container.append(item);
    });
  }
  if (type === "source" || type === "claim") populateEvidenceSelectors();
}

async function loadResearchRecords(type, { append = false } = {}) {
  if (!activeWorkspaceId || !activeInvestigationId || researchLoading[type]) return;
  researchLoading[type] = true;
  const controller = new AbortController();
  researchControllers[type] = controller;
  const loadMore = document.querySelector("#load-more-" + researchPaths[type]);
  if (loadMore) loadMore.disabled = true;
  try {
    const query = new URLSearchParams({ limit: "100" });
    if (append && researchCursors[type]) query.set("cursor", researchCursors[type]);
    const path = "/api/workspaces/" + encodeURIComponent(activeWorkspaceId)
      + "/investigations/" + encodeURIComponent(activeInvestigationId) + "/" + researchPaths[type];
    const response = await fetch(path + "?" + query.toString(), {
      credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" }, signal: controller.signal,
    });
    if (controller.signal.aborted || researchControllers[type] !== controller) return;
    if (response.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    if (!response.ok) throw new Error("Research records could not be loaded");
    const payload = await response.json();
    if (!Array.isArray(payload.data?.items)) throw new Error("The research record response was invalid");
    const incoming = payload.data.items;
    if (append) {
      const known = new Set(researchRecords[type].map((record) => record.id));
      researchRecords[type] = researchRecords[type].concat(incoming.filter((record) => !known.has(record.id)));
    } else {
      researchRecords[type] = incoming;
    }
    researchCursors[type] = payload.data.nextCursor || null;
    renderResearchRecordList(type);
  } catch (error) {
    if (error.name !== "AbortError" && researchControllers[type] === controller) {
      const container = document.querySelector("#" + type + "-records");
      if (container) container.textContent = "This record collection is temporarily unavailable. Retry loading the investigation.";
    }
  } finally {
    if (researchControllers[type] === controller) {
      researchLoading[type] = false;
      if (loadMore) loadMore.disabled = false;
    }
  }
}

async function loadInvestigationRecords() {
  for (const type of ["source", "claim", "evidence"]) {
    researchControllers[type]?.abort();
    researchLoading[type] = false;
    researchRecords[type] = [];
    researchCursors[type] = null;
  }
  populateEvidenceSelectors();
  await Promise.all(["source", "claim", "evidence"].map((type) => loadResearchRecords(type)));
}

async function createInvestigationRecord(type, body, form, dialog, feedback) {
  if (!activeWorkspaceId || !activeInvestigationId) {
    feedback.textContent = "Open an investigation before adding research records.";
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = "Saving…";
  feedback.textContent = "";
  try {
    const path = "/api/workspaces/" + encodeURIComponent(activeWorkspaceId)
      + "/investigations/" + encodeURIComponent(activeInvestigationId) + "/" + researchPaths[type];
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    const payload = await response.json();
    if (!response.ok || !payload.data) throw new Error(payload.error || "research_record_create_failed");
    researchControllers[type]?.abort();
    researchLoading[type] = false;
    researchRecords[type] = [];
    researchCursors[type] = null;
    form.reset();
    dialog.close();
    await loadResearchRecords(type);
  } catch (error) {
    feedback.textContent = error.message === "forbidden"
      ? "Your workspace role does not permit this action."
      : "The record could not be saved. Please retry; no local-only record was created.";
  } finally {
    submit.disabled = false;
    submit.textContent = type === "source" ? "Save source" : type === "claim" ? "Save claim" : "Save evidence link";
  }
}

async function openInvestigation(investigationId, updateUrl = true) {
  if (!activeWorkspaceId || typeof investigationId !== "string") return;
  activeInvestigationId = null;
  const title = document.querySelector("#detail-title");
  const reference = document.querySelector("#detail-reference");
  const status = document.querySelector("#detail-status");
  const description = document.querySelector("#detail-description");
  const recordId = document.querySelector("#detail-id");
  const updated = document.querySelector("#detail-updated");
  const revision = document.querySelector("#detail-revision");
  try {
    const response = await fetch("/api/workspaces/" + encodeURIComponent(activeWorkspaceId)
      + "/investigations/" + encodeURIComponent(investigationId), {
      credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" },
    });
    if (response.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    if (!response.ok) throw new Error("Investigation is unavailable in this workspace");
    const payload = await response.json();
    const record = payload.data;
    if (!record || record.id !== investigationId || record.workspaceId !== activeWorkspaceId
      || record.type !== "investigation") throw new Error("The investigation response was invalid");
    if (title) title.textContent = record.title;
    if (reference) reference.textContent = record.referenceCode;
    if (status) status.textContent = record.status.toLocaleUpperCase("en-US");
    if (description) description.textContent = record.description || "No scope description supplied.";
    if (recordId) recordId.textContent = record.id;
    if (updated) updated.textContent = new Date(record.updatedAt).toISOString();
    if (revision) revision.textContent = String(record.revision);
    activeInvestigationId = record.id;
    showView("investigation-detail");
    await loadInvestigationRecords();
    if (updateUrl) {
      const url = new URL(window.location.href);
      url.searchParams.set("investigationId", investigationId);
      window.history.pushState({}, "", url);
    }
  } catch {
    if (title) title.textContent = "Investigation unavailable";
    if (reference) reference.textContent = "ACCESS OR DATA ERROR";
    if (status) status.textContent = "NOT AVAILABLE";
    if (description) description.textContent = "This record could not be retrieved from the current workspace. Return to the register and retry.";
    showView("investigation-detail");
  }
}

function createInvestigationRow(record) {
  const row = document.createElement("tr");
  row.dataset.search = [record.referenceCode, record.title, record.description || ""].join(" ").toLocaleLowerCase("en-US");
  const referenceCell = document.createElement("td");
  const reference = document.createElement("span");
  reference.className = "case-id";
  reference.textContent = record.referenceCode;
  referenceCell.append(reference);
  const titleCell = document.createElement("td");
  const title = document.createElement("strong");
  title.textContent = record.title;
  const description = document.createElement("small");
  description.textContent = record.description || "No scope description supplied";
  titleCell.append(title, description);
  const statusCell = document.createElement("td");
  const status = document.createElement("span");
  status.className = "stage-pill " + (record.status === "active" ? "active" : record.status === "closed" || record.status === "paused" ? "paused" : "review");
  status.textContent = record.status.toLocaleUpperCase("en-US");
  statusCell.append(status);
  const dateCell = document.createElement("td");
  dateCell.className = "date-cell";
  dateCell.textContent = formatUpdatedDate(record.updatedAt);
  const arrowCell = document.createElement("td");
  arrowCell.className = "row-arrow";
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "row-open-button";
  openButton.setAttribute("aria-label", "Open investigation " + record.referenceCode);
  openButton.textContent = "↗";
  openButton.addEventListener("click", () => openInvestigation(record.id));
  arrowCell.append(openButton);
  row.append(referenceCell, titleCell, statusCell, dateCell, arrowCell);
  return row;
}

function renderInvestigationTables() {
  for (const body of [overviewRows, allRows]) {
    if (!body) continue;
    body.replaceChildren();
    if (investigations.length === 0) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.textContent = "No investigations have been created in this workspace yet.";
      row.append(cell);
      body.append(row);
    } else {
      investigations.forEach((record) => body.append(createInvestigationRow(record)));
    }
  }
  const countLabel = String(investigations.length).padStart(2, "0") + (nextInvestigationCursor ? "+" : "");
  if (investigationCount) investigationCount.textContent = countLabel;
  if (navInvestigationCount) navInvestigationCount.textContent = countLabel;
  if (queueLabel) queueLabel.textContent = "RESEARCH QUEUE / " + countLabel + " RECORDS";
  if (allQueueLabel) allQueueLabel.textContent = "WORKSPACE REGISTER / " + countLabel + " RECORDS";
  if (loadMoreButton) loadMoreButton.hidden = !nextInvestigationCursor;
  if (allLoadMoreButton) allLoadMoreButton.hidden = !nextInvestigationCursor;
  filterInvestigationRows(search, overviewRows, emptySearch);
  filterInvestigationRows(allSearch, allRows, allEmptySearch);
}

function filterInvestigationRows(input, body, emptyState) {
  if (!input || !body || !emptyState) return;
  const query = input.value.trim().toLocaleLowerCase("en-US");
  let visible = 0;
  [...body.querySelectorAll("tr")].forEach((row) => {
    const matches = !row.dataset.search || row.dataset.search.includes(query);
    row.hidden = !matches;
    if (matches) visible += 1;
  });
  emptyState.hidden = visible !== 0 || investigations.length === 0;
}

async function loadInvestigations({ append = false } = {}) {
  if (!activeWorkspaceId || loadingInvestigationPage) return;
  loadingInvestigationPage = true;
  if (loadMoreButton) loadMoreButton.disabled = true;
  if (allLoadMoreButton) allLoadMoreButton.disabled = true;
  try {
    const query = new URLSearchParams({ limit: "100" });
    if (append && nextInvestigationCursor) query.set("cursor", nextInvestigationCursor);
    const response = await fetch("/api/workspaces/" + encodeURIComponent(activeWorkspaceId) + "/investigations?" + query.toString(), {
      credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" },
    });
    if (response.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    if (!response.ok) throw new Error("Investigation records could not be loaded");
    const payload = await response.json();
    if (!Array.isArray(payload.data?.items)) throw new Error("The investigation response was invalid");
    const incoming = payload.data.items;
    if (append) {
      const known = new Set(investigations.map((record) => record.id));
      investigations = investigations.concat(incoming.filter((record) => !known.has(record.id)));
    } else {
      investigations = incoming;
    }
    nextInvestigationCursor = payload.data.nextCursor || null;
    renderInvestigationTables();
  } catch {
    for (const body of [overviewRows, allRows]) {
      if (!body) continue;
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.textContent = "Workspace investigations are temporarily unavailable. Reload to retry.";
      row.append(cell);
      body.replaceChildren(row);
    }
  } finally {
    loadingInvestigationPage = false;
    if (loadMoreButton) loadMoreButton.disabled = false;
    if (allLoadMoreButton) allLoadMoreButton.disabled = false;
  }
}

search?.addEventListener("input", () => filterInvestigationRows(search, overviewRows, emptySearch));
allSearch?.addEventListener("input", () => filterInvestigationRows(allSearch, allRows, allEmptySearch));
loadMoreButton?.addEventListener("click", () => loadInvestigations({ append: true }));
allLoadMoreButton?.addEventListener("click", () => loadInvestigations({ append: true }));
document.querySelector("#back-to-investigations")?.addEventListener("click", () => {
  const url = new URL(window.location.href);
  url.searchParams.delete("investigationId");
  window.history.pushState({}, "", url);
  showView("investigations");
});

const dialog = document.querySelector("#new-dialog");
const newButton = document.querySelector("#new-investigation");
const newFromListButton = document.querySelector("#new-investigation-from-list");
const newForm = document.querySelector("#new-form");
const titleInput = document.querySelector("#case-title");
const referenceInput = document.querySelector("#case-reference");
const descriptionInput = document.querySelector("#case-description");
const feedback = document.querySelector("#new-feedback");
function openNewInvestigationDialog() {
  if (!dialog || !activeWorkspaceId) return;
  feedback.textContent = "";
  dialog.showModal();
  titleInput.focus();
}
newButton?.addEventListener("click", openNewInvestigationDialog);
newFromListButton?.addEventListener("click", openNewInvestigationDialog);
document.querySelectorAll(".close-dialog").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog")?.close());
});
document.querySelectorAll("dialog").forEach((item) => {
  item.addEventListener("click", (event) => {
    if (event.target === item) item.close();
  });
});
newForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeWorkspaceId) {
    feedback.textContent = "Select an authorized workspace before creating an investigation.";
    return;
  }
  const submit = newForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = "Creating…";
  feedback.textContent = "";
  try {
    const response = await fetch("/api/workspaces/" + encodeURIComponent(activeWorkspaceId) + "/investigations", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({
        title: titleInput.value,
        referenceCode: referenceInput.value,
        description: descriptionInput.value,
      }),
    });
    if (response.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "investigation_create_failed");
    investigations = [payload.data, ...investigations];
    renderInvestigationTables();
    newForm.reset();
    dialog.close();
    showView("investigations");
  } catch (error) {
    feedback.textContent = error.message === "forbidden"
      ? "Your current workspace role does not permit investigation creation."
      : "The investigation could not be saved. Please retry; no local-only record was created.";
  } finally {
    submit.disabled = false;
    submit.textContent = "Create draft";
  }
});

const sourceDialog = document.querySelector("#source-dialog");
const claimDialog = document.querySelector("#claim-dialog");
const evidenceDialog = document.querySelector("#evidence-dialog");
const sourceForm = document.querySelector("#source-form");
const claimForm = document.querySelector("#claim-form");
const evidenceForm = document.querySelector("#evidence-form");

document.querySelector("#add-source")?.addEventListener("click", () => {
  if (!activeInvestigationId) return;
  document.querySelector("#source-feedback").textContent = "";
  sourceDialog.showModal();
});
document.querySelector("#add-claim")?.addEventListener("click", () => {
  if (!activeInvestigationId) return;
  document.querySelector("#claim-feedback").textContent = "";
  claimDialog.showModal();
});
document.querySelector("#add-evidence")?.addEventListener("click", () => {
  if (!activeInvestigationId || researchRecords.claim.length === 0 || researchRecords.source.length === 0) return;
  document.querySelector("#evidence-feedback").textContent = "";
  evidenceDialog.showModal();
});
document.querySelector("#load-more-sources")?.addEventListener("click", () => loadResearchRecords("source", { append: true }));
document.querySelector("#load-more-claims")?.addEventListener("click", () => loadResearchRecords("claim", { append: true }));
document.querySelector("#load-more-evidence")?.addEventListener("click", () => loadResearchRecords("evidence", { append: true }));

sourceForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void createInvestigationRecord("source", {
    title: document.querySelector("#source-title").value,
    sourceType: document.querySelector("#source-type").value,
    url: document.querySelector("#source-url").value,
    description: document.querySelector("#source-description").value,
  }, sourceForm, sourceDialog, document.querySelector("#source-feedback"));
});
claimForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void createInvestigationRecord("claim", {
    text: document.querySelector("#claim-text").value,
    assessment: document.querySelector("#claim-assessment").value,
    description: document.querySelector("#claim-description").value,
  }, claimForm, claimDialog, document.querySelector("#claim-feedback"));
});
evidenceForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  void createInvestigationRecord("evidence", {
    claimId: document.querySelector("#evidence-claim").value,
    sourceId: document.querySelector("#evidence-source").value,
    relationship: document.querySelector("#evidence-relationship").value,
    excerpt: document.querySelector("#evidence-excerpt").value,
    locator: document.querySelector("#evidence-locator").value,
    description: document.querySelector("#evidence-description").value,
  }, evidenceForm, evidenceDialog, document.querySelector("#evidence-feedback"));
});

document.querySelector("#help-button")?.addEventListener("click", () => {
  window.alert("CASEFILE methodology and evidence definitions will be linked here in the integrated workbench.");
});


// Fictional, read-only records for the intelligence inbox interface specimen.
// Production data must arrive through an authenticated, workspace-scoped API.
const intelligenceFixtures = [
  {
    id: "OSINT-DEMO-001",
    title: "Regional public service reports suspected ransomware disruption",
    publisher: "Illustrative security bulletin",
    published: "22 DEC 2026 · 09:40 UTC",
    summary: "A fictional public bulletin describes a service interruption attributed by the publisher to a ransomware incident. Independent corroboration is not supplied.",
    topic: "ransomware",
    status: "pending",
    source: "Public reporting",
    url: "https://example.org/fictional-ransomware-report",
  },
  {
    id: "OSINT-DEMO-002",
    title: "Government agency warns of credential-harvesting campaign",
    publisher: "Illustrative national advisory",
    published: "22 DEC 2026 · 08:15 UTC",
    summary: "A fictional advisory describes phishing messages impersonating a public service. The report is retained as a lead, not a finding about a specific actor.",
    topic: "phishing",
    status: "pending",
    source: "Public advisory",
    url: "https://example.org/fictional-phishing-advisory",
  },
  {
    id: "OSINT-DEMO-003",
    title: "Organisation publishes notice concerning unauthorised data exposure",
    publisher: "Illustrative incident notice",
    published: "21 DEC 2026 · 16:20 UTC",
    summary: "A fictional notice acknowledges an investigation into possible data exposure. Scope and cause remain unconfirmed in the notice.",
    topic: "data-breach",
    status: "accepted",
    source: "Organisation notice",
    url: "https://example.org/fictional-data-exposure-notice",
  },
  {
    id: "OSINT-DEMO-004",
    title: "Vendor documents a newly catalogued software vulnerability",
    publisher: "Illustrative vulnerability catalogue",
    published: "21 DEC 2026 · 11:05 UTC",
    summary: "A fictional catalogue record describes a software vulnerability. Catalogue inclusion documents the published record; it does not establish exploitation in a particular incident.",
    topic: "vulnerability",
    status: "pending",
    source: "Public catalogue",
    url: "https://example.org/fictional-vulnerability-record",
  },
];

const intelligenceList = document.querySelector("#intelligence-items");
const intelligenceSearch = document.querySelector("#intel-search");
const intelligenceStatus = document.querySelector("#intel-status");
const intelligenceTopic = document.querySelector("#intel-topic");
const intelligenceEmpty = document.querySelector("#intel-empty");
const intelligenceCount = document.querySelector("#intel-result-count");

function renderIntelligenceInbox() {
  if (!intelligenceList) return;
  const query = intelligenceSearch.value.trim().toLocaleLowerCase("en-US");
  const status = intelligenceStatus.value;
  const topic = intelligenceTopic.value;
  const matches = intelligenceFixtures.filter((item) => (
    (status === "all" || item.status === status)
    && (topic === "all" || item.topic === topic)
    && [item.title, item.publisher, item.summary, item.topic, item.id]
      .some((value) => value.toLocaleLowerCase("en-US").includes(query))
  ));
  intelligenceList.replaceChildren();
  matches.forEach((item) => {
    const article = document.createElement("article");
    article.className = "intelligence-item";
    article.dataset.status = item.status;

    const meta = document.createElement("div");
    meta.className = "intelligence-item-meta";
    const identifier = document.createElement("span");
    identifier.className = "case-id";
    identifier.textContent = item.id;
    const review = document.createElement("span");
    review.className = `review-pill ${item.status}`;
    review.textContent = item.status === "accepted" ? "ACCEPTED AS LEAD" : "PENDING REVIEW";
    meta.append(identifier, review);

    const title = document.createElement("h3");
    title.textContent = item.title;
    const summary = document.createElement("p");
    summary.className = "intelligence-summary";
    summary.textContent = item.summary;

    const footer = document.createElement("div");
    footer.className = "intelligence-item-footer";
    const details = document.createElement("span");
    details.textContent = `${item.publisher} · ${item.published} · ${item.topic.replace("-", " ")}`;
    const source = document.createElement("span");
    source.className = "intelligence-source-type";
    source.textContent = item.source;
    footer.append(details, source);

    const link = document.createElement("a");
    const safeUrl = new URL(item.url);
    if (safeUrl.protocol !== "https:") throw new TypeError("Intelligence source URL must use HTTPS");
    link.href = safeUrl.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open source ↗";
    link.className = "intelligence-source-link";

    article.append(meta, title, summary, footer, link);
    intelligenceList.append(article);
  });
  intelligenceEmpty.hidden = matches.length !== 0;
  intelligenceCount.textContent = `${matches.length.toString().padStart(2, "0")} ITEMS`;
}

[intelligenceSearch, intelligenceStatus, intelligenceTopic].forEach((control) => {
  control?.addEventListener("input", renderIntelligenceInbox);
  control?.addEventListener("change", renderIntelligenceInbox);
});
renderIntelligenceInbox();


async function loadAuthenticatedWorkspaceContext() {
  const workspaceId = new URLSearchParams(window.location.search).get("workspaceId");
  const status = document.querySelector("#integrity-status");
  const detail = document.querySelector("#integrity-detail");
  if (!workspaceId) {
    window.location.replace("/account?notice=choose-workspace");
    return;
  }

  try {
    const [sessionResponse, workspaceResponse] = await Promise.all([
      fetch("/api/session", { credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } }),
      fetch("/api/workspaces/" + encodeURIComponent(workspaceId), {
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
      }),
    ]);
    if (sessionResponse.status === 401 || workspaceResponse.status === 401) {
      window.location.replace("/account?mode=login&returnTo=%2F");
      return;
    }
    if (workspaceResponse.status === 403 || workspaceResponse.status === 404) {
      window.location.replace("/account?notice=choose-workspace");
      return;
    }
    if (!sessionResponse.ok || !workspaceResponse.ok) {
      throw new Error("Private workspace context is temporarily unavailable");
    }

    const session = await sessionResponse.json();
    const workspace = await workspaceResponse.json();
    if (session.data?.authenticated !== true || !workspace.data?.id || workspace.data.id !== workspaceId) {
      throw new Error("The server returned an invalid workspace context");
    }

    const name = session.data.name || session.data.email || "CASEFILE researcher";
    const displayName = document.querySelector("#account-name");
    const avatar = document.querySelector("#account-avatar");
    const workspaceName = document.querySelector("#workspace-name");
    const workspaceKind = document.querySelector("#workspace-kind");
    if (displayName) displayName.textContent = name;
    if (avatar) avatar.textContent = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("en-US");
    if (workspaceName) workspaceName.textContent = workspace.data.name;
    if (workspaceKind) workspaceKind.textContent = workspace.data.kind + " workspace · " + workspace.data.role;
    if (status) status.textContent = "WORKSPACE ACCESS VERIFIED";
    if (detail) detail.textContent = "Role: " + workspace.data.role + " · Membership active";
    activeWorkspaceId = workspaceId;
    await loadInvestigations();
    const selectedInvestigationId = new URLSearchParams(window.location.search).get("investigationId");
    if (selectedInvestigationId) await openInvestigation(selectedInvestigationId, false);
  } catch {
    if (status) status.textContent = "ACCESS STATUS UNAVAILABLE";
    if (detail) detail.textContent = "Reload or return to account settings";
    const banner = document.querySelector(".preview-banner");
    if (banner) {
      banner.querySelector("strong").textContent = "WORKSPACE DATA UNAVAILABLE";
      banner.querySelector("span").textContent = "The private server could not confirm your workspace context. Do not use this screen until the connection is restored.";
    }
  }
}

void loadAuthenticatedWorkspaceContext();
