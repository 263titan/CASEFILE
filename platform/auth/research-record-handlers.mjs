import { randomUUID } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCE_TYPES = new Set(["document", "web", "interview", "dataset", "media", "other"]);
const INITIAL_ASSESSMENTS = new Set(["documented", "reported", "disputed", "unverified", "unknown"]);
const RELATIONSHIPS = new Set(["supports", "contradicts", "contextualizes"]);

function sendJson(res, status, payload) {
  return res.set({
    "cache-control": "private, no-store, max-age=0",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  }).status(status).json(payload);
}

function publicError(error) {
  if (error?.code === "FORBIDDEN") return { status: 403, code: "forbidden" };
  if (error?.code === "RESOURCE_NOT_FOUND") return { status: 404, code: "record_not_found" };
  if (["INVALID_INPUT", "INVALID_LIMIT", "INVALID_CURSOR", "INVALID_RESEARCH_RECORD", "INVALID_RECORD_TYPE"].includes(error?.code)) {
    return { status: 400, code: "invalid_research_record" };
  }
  if (["DUPLICATE_ID", "REVISION_CONFLICT"].includes(error?.code)) {
    return { status: 409, code: error.code.toLowerCase() };
  }
  return { status: 503, code: "research_service_unavailable" };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseLimit(value) {
  if (value === undefined) return 50;
  if (typeof value !== "string" || !/^(?:[1-9]|[1-9][0-9]|100)$/.test(value)) return null;
  return Number(value);
}

function validOptionalText(value, maxLength) {
  return value === undefined || (typeof value === "string" && value.length <= maxLength);
}

function validHttpUrl(value) {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validOptionalDate(value) {
  return value === undefined || value === null || (typeof value === "string" && !Number.isNaN(Date.parse(value)));
}

function baseRecord(type, investigationId, title, description, fields) {
  const id = randomUUID();
  const now = new Date().toISOString();
  return {
    type,
    id,
    investigationId,
    title,
    description: description ?? "",
    ...fields,
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };
}

export function createResearchRecordHandlers({ repository, resolveWorkspaceRequest } = {}) {
  if (!repository || typeof repository.create !== "function"
    || typeof repository.get !== "function" || typeof repository.list !== "function") {
    throw new TypeError("A CASEFILE research repository is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("A trusted workspace request resolver is required");
  }

  async function resolveParent(req, action) {
    if (!UUID.test(req.params.investigationId)) {
      return { ok: false, status: 400, error: "invalid_investigation_id" };
    }
    const decision = await resolveWorkspaceRequest({
      request: req,
      workspaceId: req.params.workspaceId,
      action,
    });
    if (!decision.ok) return decision;
    await repository.get({
      context: decision.context,
      investigationId: req.params.investigationId,
      id: req.params.investigationId,
      type: "investigation",
    });
    return decision;
  }

  function list(type) {
    const action = type + ".read";
    return async (req, res) => {
      const limit = parseLimit(req.query.limit);
      if (limit === null) return sendJson(res, 400, { error: "invalid_limit" });
      const cursor = req.query.cursor ?? null;
      if (cursor !== null && (typeof cursor !== "string" || cursor.length > 1024)) {
        return sendJson(res, 400, { error: "invalid_cursor" });
      }
      try {
        const decision = await resolveParent(req, action);
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const page = await repository.list({
          context: decision.context,
          investigationId: req.params.investigationId,
          type,
          limit,
          cursor,
        });
        return sendJson(res, 200, { data: page });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    };
  }

  function get(type) {
    return async (req, res) => {
      if (!UUID.test(req.params.recordId)) return sendJson(res, 400, { error: "invalid_record_id" });
      try {
        const decision = await resolveParent(req, type + ".read");
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const record = await repository.get({
          context: decision.context,
          investigationId: req.params.investigationId,
          id: req.params.recordId,
          type,
        });
        return sendJson(res, 200, { data: record });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    };
  }

  function create(type, validate, build) {
    return async (req, res) => {
      if (!isPlainObject(req.body) || !validate(req.body)) {
        return sendJson(res, 400, { error: "invalid_" + type });
      }
      try {
        const decision = await resolveParent(req, type + ".create");
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const fields = await build(req.body, decision.context, req.params.investigationId);
        const record = await repository.create({
          context: decision.context,
          record: baseRecord(type, req.params.investigationId, fields.title, fields.description, fields),
        });
        return sendJson(res, 201, { data: record });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    };
  }

  const listSource = list("source");
  const getSource = get("source");
  const createSource = create(
    "source",
    (body) => Object.keys(body).every((key) => ["title", "description", "sourceType", "url", "accessedAt", "publishedAt"].includes(key))
      && typeof body.title === "string" && body.title.trim().length > 0 && body.title.trim().length <= 160
      && validOptionalText(body.description, 5000)
      && SOURCE_TYPES.has(body.sourceType)
      && validHttpUrl(body.url)
      && validOptionalDate(body.accessedAt)
      && validOptionalDate(body.publishedAt),
    (body) => ({
      title: body.title.trim(),
      description: body.description?.trim() ?? "",
      sourceType: body.sourceType,
      ...(body.url ? { url: body.url.trim() } : {}),
      ...(body.accessedAt ? { accessedAt: body.accessedAt } : {}),
      ...(body.publishedAt ? { publishedAt: body.publishedAt } : {}),
    }),
  );

  const listClaim = list("claim");
  const getClaim = get("claim");
  const createClaim = create(
    "claim",
    (body) => Object.keys(body).every((key) => ["text", "assessment", "description"].includes(key))
      && typeof body.text === "string" && body.text.trim().length > 0 && body.text.trim().length <= 4000
      && (body.assessment === undefined || INITIAL_ASSESSMENTS.has(body.assessment))
      && validOptionalText(body.description, 5000),
    (body) => ({
      title: body.text.trim().slice(0, 120),
      description: body.description?.trim() ?? "",
      text: body.text.trim(),
      assessment: body.assessment ?? "unverified",
    }),
  );

  const listEvidence = list("evidence");
  const getEvidence = get("evidence");
  const createEvidence = create(
    "evidence",
    (body) => Object.keys(body).every((key) => ["claimId", "sourceId", "relationship", "excerpt", "locator", "description"].includes(key))
      && typeof body.claimId === "string" && UUID.test(body.claimId)
      && typeof body.sourceId === "string" && UUID.test(body.sourceId)
      && RELATIONSHIPS.has(body.relationship)
      && typeof body.excerpt === "string" && body.excerpt.trim().length > 0 && body.excerpt.trim().length <= 10000
      && validOptionalText(body.locator, 500)
      && validOptionalText(body.description, 5000),
    async (body, context, investigationId) => {
      await Promise.all([
        repository.get({ context, investigationId, id: body.claimId, type: "claim" }),
        repository.get({ context, investigationId, id: body.sourceId, type: "source" }),
      ]);
      const excerpt = body.excerpt.trim();
      return {
        title: excerpt.slice(0, 120),
        description: body.description?.trim() ?? "",
        claimId: body.claimId,
        sourceId: body.sourceId,
        relationship: body.relationship,
        excerpt,
        ...(body.locator ? { locator: body.locator.trim() } : {}),
      };
    },
  );

  return Object.freeze({
    listSource, getSource, createSource,
    listClaim, getClaim, createClaim,
    listEvidence, getEvidence, createEvidence,
  });
}
