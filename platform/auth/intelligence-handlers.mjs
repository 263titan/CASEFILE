import { createIntelligenceInbox, queryIntelligenceInbox } from "../intelligence/inbox.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sendJson(res, status, payload) {
  return res.set({
    "cache-control": "private, no-store, max-age=0",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  }).status(status).json(payload);
}

function mapError(error) {
  if (error?.code === "FORBIDDEN") return [403, "forbidden"];
  if (error?.code === "RESOURCE_NOT_FOUND") return [404, "intelligence_inbox_not_found"];
  if (error?.code === "REVISION_CONFLICT") return [409, "revision_conflict"];
  if (["INVALID_REVISION", "INVALID_INPUT"].includes(error?.code)) return [400, "invalid_review_decision"];
  return [503, "intelligence_service_unavailable"];
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function project(state, filters) {
  const inbox = createIntelligenceInbox(state.snapshot, {
    reviewQueue: state.reviewQueue,
    sourceHealthHistory: state.sourceHealthHistory ?? null,
  });
  const items = queryIntelligenceInbox(inbox, filters);
  return { ...inbox, items };
}

export function createIntelligenceHandlers({ repository, resolveWorkspaceRequest, clock = () => new Date() } = {}) {
  if (!repository || typeof repository.load !== "function" || typeof repository.decide !== "function") {
    throw new TypeError("A CASEFILE intelligence repository is required");
  }
  if (typeof resolveWorkspaceRequest !== "function") {
    throw new TypeError("A trusted workspace request resolver is required");
  }

  return Object.freeze({
    async get(req, res) {
      const { workspaceId, investigationId } = req.params;
      if (!UUID.test(workspaceId) || !UUID.test(investigationId)) {
        return sendJson(res, 400, { error: "invalid_intelligence_scope" });
      }
      const { status = "all", text = "", sourceId = null, topic = null } = req.query;
      if (typeof status !== "string" || !["all", "pending", "accepted", "dismissed", "duplicate"].includes(status)
        || typeof text !== "string"
        || sourceId !== null && typeof sourceId !== "string"
        || topic !== null && typeof topic !== "string"
        || text.length > 200 || sourceId?.length > 128 || topic?.length > 128) {
        return sendJson(res, 400, { error: "invalid_intelligence_filter" });
      }
      try {
        const decision = await resolveWorkspaceRequest({
          request: req, workspaceId, action: "review.read",
        });
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const state = await repository.load({ context: decision.context, investigationId });
        if (!state) return sendJson(res, 404, { error: "intelligence_inbox_not_found" });
        return sendJson(res, 200, {
          data: project(state, { status, text, sourceId, topic }),
          revision: state.revision,
        });
      } catch (error) {
        const [statusCode, code] = mapError(error);
        return sendJson(res, statusCode, { error: code });
      }
    },

    async decide(req, res) {
      const { workspaceId, investigationId } = req.params;
      if (!UUID.test(workspaceId) || !UUID.test(investigationId)) {
        return sendJson(res, 400, { error: "invalid_intelligence_scope" });
      }
      const body = req.body;
      if (!plainObject(body)
        || Object.keys(body).some((key) => !["expectedRevision", "itemId", "decision", "rationale", "duplicateOf"].includes(key))
        || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1
        || typeof body.itemId !== "string" || !body.itemId.trim() || body.itemId.length > 8192
        || !["accept-as-lead", "dismiss", "mark-duplicate"].includes(body.decision)
        || typeof body.rationale !== "string" || !body.rationale.trim() || body.rationale.length > 4000
        || (body.decision === "mark-duplicate"
          ? typeof body.duplicateOf !== "string" || !body.duplicateOf.trim() || body.duplicateOf.length > 8192
          : body.duplicateOf !== undefined)) {
        return sendJson(res, 400, { error: "invalid_review_decision" });
      }
      try {
        const decision = await resolveWorkspaceRequest({
          request: req, workspaceId, action: "review.decide",
        });
        if (!decision.ok) return sendJson(res, decision.status, { error: decision.error });
        const state = await repository.decide({
          context: decision.context,
          investigationId,
          expectedRevision: body.expectedRevision,
          itemId: body.itemId,
          decision: body.decision,
          rationale: body.rationale,
          ...(body.duplicateOf === undefined ? {} : { duplicateOf: body.duplicateOf }),
          decidedAt: clock().toISOString(),
        });
        return sendJson(res, 200, {
          data: project(state, { status: "all", text: "", sourceId: null, topic: null }),
          revision: state.revision,
        });
      } catch (error) {
        const [statusCode, code] = mapError(error);
        return sendJson(res, statusCode, { error: code });
      }
    },
  });
}
