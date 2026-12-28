/**
 * Framework-neutral, server-only HTTP boundary for the private intelligence inbox.
 *
 * The host must inject a cryptographic session verifier and a database-backed
 * membership loader through resolveWorkspaceRequest. Never mount this handler
 * in a browser bundle or expose database credentials to clients.
 */
const MAX_BODY_BYTES = 16_384;
const NO_STORE_HEADERS = Object.freeze({
  "cache-control": "private, no-store, max-age=0",
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "vary": "cookie, authorization",
});

function response(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...NO_STORE_HEADERS, ...extraHeaders },
  });
}

function decodeSegment(value) {
  try {
    const decoded = decodeURIComponent(value);
    if (!decoded || decoded.length > 160 || decoded.includes("/") || decoded.includes("\\0")) return null;
    return decoded;
  } catch {
    return null;
  }
}

function routeFor(url) {
  const match = /^\/api\/workspaces\/([^/]+)\/investigations\/([^/]+)\/intelligence(?:\/(decisions))?$/.exec(url.pathname);
  if (!match) return null;
  const workspaceId = decodeSegment(match[1]);
  const investigationId = decodeSegment(match[2]);
  if (!workspaceId || !investigationId) return null;
  return { workspaceId, investigationId, action: match[3] ?? null };
}

async function readDecisionBody(request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) return { error: "content_type_required" };
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return { error: "body_too_large" };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return { error: "body_too_large" };
  let body;
  try { body = JSON.parse(raw); } catch { return { error: "invalid_json" }; }
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).some((key) => !["expectedRevision", "itemId", "decision", "rationale", "duplicateOf"].includes(key))) {
    return { error: "invalid_decision" };
  }
  if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1
    || typeof body.itemId !== "string" || !body.itemId.trim() || body.itemId.length > 8192
    || typeof body.decision !== "string"
    || typeof body.rationale !== "string" || !body.rationale.trim() || body.rationale.length > 4000
    || (body.duplicateOf !== undefined && (typeof body.duplicateOf !== "string" || !body.duplicateOf.trim() || body.duplicateOf.length > 8192))) {
    return { error: "invalid_decision" };
  }
  return { body };
}

function statusFor(error) {
  if (error?.code === "FORBIDDEN") return 403;
  if (error?.code === "RESOURCE_NOT_FOUND") return 404;
  if (error?.code === "REVISION_CONFLICT") return 409;
  if (error?.code === "INVALID_INPUT" || error?.code === "INVALID_REVISION"
    || error instanceof TypeError || error instanceof RangeError) return 400;
  return 503;
}

/**
 * Create private inbox endpoints. Authentication and membership resolution
 * are mandatory injected server dependencies; this module provides no insecure
 * development fallback or browser-trusted identity mode.
 */
export function createIntelligenceHttpService({ resolveWorkspaceRequest, repository, clock = () => new Date() } = {}) {
  if (typeof resolveWorkspaceRequest !== "function"
    || typeof repository?.load !== "function" || typeof repository?.decide !== "function") {
    throw new TypeError("A trusted workspace resolver and intelligence repository are required");
  }

  return async function handleIntelligenceRequest(request) {
    if (!(request instanceof Request)) return response(400, { error: "invalid_request" });
    const route = routeFor(new URL(request.url));
    if (!route) return response(404, { error: "not_found" });

    if (request.method !== "GET" && !(request.method === "POST" && route.action === "decisions")) {
      return response(405, { error: "method_not_allowed" }, { allow: route.action ? "POST" : "GET, POST" });
    }

    if (request.method === "POST") {
      const origin = request.headers.get("origin");
      if (!origin || origin !== new URL(request.url).origin) {
        return response(403, { error: "origin_rejected" });
      }
    }

    const permission = request.method === "GET" ? "review.read" : "review.decide";
    const resolved = await resolveWorkspaceRequest({
      request,
      workspaceId: route.workspaceId,
      action: permission,
    });
    if (!resolved?.ok || !resolved.context) {
      const status = Number.isInteger(resolved?.status) ? resolved.status : 401;
      return response(status, { error: resolved?.error ?? "unauthenticated" });
    }

    try {
      if (request.method === "GET") {
        const state = await repository.load({
          context: resolved.context,
          investigationId: route.investigationId,
        });
        return state === null
          ? response(404, { error: "inbox_not_found" })
          : response(200, { data: state });
      }

      const parsed = await readDecisionBody(request);
      if (parsed.error) {
        return response(parsed.error === "body_too_large" ? 413 : 400, { error: parsed.error });
      }
      const { body } = parsed;
      const decidedAt = clock().toISOString();
      const state = await repository.decide({
        context: resolved.context,
        investigationId: route.investigationId,
        expectedRevision: body.expectedRevision,
        itemId: body.itemId,
        decision: body.decision,
        rationale: body.rationale,
        ...(body.duplicateOf === undefined ? {} : { duplicateOf: body.duplicateOf }),
        decidedAt,
      });
      return response(200, { data: state });
    } catch (error) {
      return response(statusFor(error), {
        error: statusFor(error) === 503 ? "service_unavailable" : error.code ?? "invalid_request",
      });
    }
  };
}
