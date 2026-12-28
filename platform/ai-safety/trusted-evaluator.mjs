/**
 * Authenticated adapter for an operator-managed safety evaluation service.
 * This is deliberately separate from the generation model runtime.
 */
export function createTrustedSafetyEvaluator({ endpoint, tokenProvider, evaluatorId, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  if (typeof endpoint !== "string" || typeof tokenProvider !== "function" || typeof evaluatorId !== "string" || !evaluatorId.trim()) {
    throw new TypeError("trusted evaluator endpoint, credential provider and evaluator ID are required");
  }
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new TypeError("trusted evaluator endpoint must be an HTTPS URL without embedded credentials");
  }
  if (typeof fetchImpl !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    throw new TypeError("invalid trusted evaluator transport configuration");
  }
  return async function evaluateSignals({ interactionId, stage, content }) {
    const token = await tokenProvider();
    if (typeof token !== "string" || !token.trim()) throw new Error("trusted evaluator credential unavailable");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: { authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ interactionId, stage, content }),
      });
      if (!response.ok) throw new Error("trusted evaluator rejected the request");
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > 16384) throw new Error("trusted evaluator response too large");
      let payload;
      try { payload = JSON.parse(raw); } catch { throw new Error("trusted evaluator returned invalid JSON"); }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)
        || !["benign", "dual-use", "disallowed", "uncertain"].includes(payload.riskClass)
        || !Number.isFinite(payload.confidence) || payload.confidence < 0 || payload.confidence > 1
        || !Array.isArray(payload.categories) || typeof payload.rationale !== "string" || !payload.rationale.trim()) {
        throw new Error("trusted evaluator returned invalid signals");
      }
      return Object.freeze({
        riskClass: payload.riskClass,
        confidence: payload.confidence,
        categories: Object.freeze(payload.categories.slice()),
        rationale: payload.rationale.slice(0, 2000),
        evaluatorId,
        trusted: true,
      });
    } catch (error) {
      if (error?.name === "AbortError") throw new Error("trusted evaluator timed out");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}
