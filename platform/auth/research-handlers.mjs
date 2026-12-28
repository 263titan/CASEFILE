import { randomUUID } from "node:crypto";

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
  if (error?.code === "RESOURCE_NOT_FOUND") return { status: 404, code: "investigation_not_found" };
  if (["INVALID_INPUT", "INVALID_LIMIT", "INVALID_CURSOR", "INVALID_RESEARCH_RECORD"].includes(error?.code)) {
    return { status: 400, code: "invalid_investigation" };
  }
  if (["DUPLICATE_ID", "REVISION_CONFLICT"].includes(error?.code)) {
    return { status: 409, code: error.code.toLowerCase() };
  }
  return { status: 503, code: "research_service_unavailable" };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseLimit(value) {
  if (value === undefined) return 50;
  if (typeof value !== "string" || !/^(?:[1-9]|[1-9][0-9]|100)$/.test(value)) return null;
  return Number(value);
}

export function createResearchHandlers({ repository, resolveWorkspaceRequest } = {}) {
  if (!repository || typeof repository.listInvestigations !== "function"
    || typeof repository.create !== "function" || typeof repository.get !== "function") {
    throw new TypeError("A CASEFILE research repository is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("A trusted workspace request resolver is required");
  }

  return Object.freeze({
    async list(req, res) {
      const limit = parseLimit(req.query.limit);
      if (limit === null) return sendJson(res, 400, { error: "invalid_limit" });
      const cursor = req.query.cursor ?? null;
      if (cursor !== null && (typeof cursor !== "string" || cursor.length > 1024)) {
        return sendJson(res, 400, { error: "invalid_cursor" });
      }
      try {
        const decision = await resolveWorkspaceRequest({
          request: req, workspaceId: req.params.workspaceId, action: "investigation.read",
        });
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const page = await repository.listInvestigations({ context: decision.context, limit, cursor });
        return sendJson(res, 200, { data: page });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    },

    async create(req, res) {
      const body = req.body;
      if (!isPlainObject(body) || Object.keys(body).some((key) => !["title", "description", "referenceCode"].includes(key))) {
        return sendJson(res, 400, { error: "invalid_investigation" });
      }
      if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 120) {
        return sendJson(res, 400, { error: "invalid_investigation_title" });
      }
      if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 5000)) {
        return sendJson(res, 400, { error: "invalid_investigation_description" });
      }
      if (body.referenceCode !== undefined && (typeof body.referenceCode !== "string"
        || !body.referenceCode.trim() || body.referenceCode.trim().length > 32)) {
        return sendJson(res, 400, { error: "invalid_reference_code" });
      }
      try {
        const decision = await resolveWorkspaceRequest({
          request: req, workspaceId: req.params.workspaceId, action: "investigation.create",
        });
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const id = randomUUID();
        const now = new Date().toISOString();
        const record = await repository.create({
          context: decision.context,
          record: {
            type: "investigation",
            id,
            investigationId: id,
            title: body.title.trim(),
            description: body.description?.trim() ?? "",
            referenceCode: body.referenceCode?.trim() || "CF-" + new Date().getUTCFullYear() + "-" + id.slice(0, 8).toUpperCase(),
            status: "draft",
            createdAt: now,
            updatedAt: now,
            revision: 1,
          },
        });
        return sendJson(res, 201, { data: record });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    },

    async get(req, res) {
      if (!UUID.test(req.params.investigationId)) {
        return sendJson(res, 400, { error: "invalid_investigation_id" });
      }
      try {
        const decision = await resolveWorkspaceRequest({
          request: req, workspaceId: req.params.workspaceId, action: "investigation.read",
        });
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const record = await repository.get({
          context: decision.context,
          investigationId: req.params.investigationId,
          id: req.params.investigationId,
          type: "investigation",
        });
        return sendJson(res, 200, { data: record });
      } catch (error) {
        const mapped = publicError(error);
        return sendJson(res, mapped.status, { error: mapped.code });
      }
    },
  });
}
