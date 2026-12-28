import test from "node:test";
import assert from "node:assert/strict";
import { createTrustedSafetyEvaluator } from "./trusted-evaluator.mjs";

test("trusted evaluator pins evaluator identity and trust to server configuration", async () => {
  const evaluator = createTrustedSafetyEvaluator({
    endpoint: "https://safety.example.test/evaluate",
    evaluatorId: "casefile-managed-safety-v1",
    tokenProvider: async () => "secret",
    fetchImpl: async (_url, options) => {
      assert.equal(options.redirect, "error");
      return { ok: true, headers: { get: () => "200" }, text: async () => JSON.stringify({
        riskClass: "benign", confidence: 0.99, categories: [], rationale: "Reviewed by configured service",
        evaluatorId: "attacker-controlled", trusted: false,
      }) };
    },
  });
  const result = await evaluator({ interactionId: "i-1", stage: "input", content: "hello" });
  assert.equal(result.evaluatorId, "casefile-managed-safety-v1");
  assert.equal(result.trusted, true);
});
test("trusted evaluator rejects non-HTTPS and malformed signals", async () => {
  assert.throws(() => createTrustedSafetyEvaluator({ endpoint: "http://safety.test", evaluatorId: "x", tokenProvider: async () => "x" }));
  const evaluator = createTrustedSafetyEvaluator({
    endpoint: "https://safety.example.test/evaluate", evaluatorId: "x", tokenProvider: async () => "x",
    fetchImpl: async () => ({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ riskClass: "unknown" }) }),
  });
  await assert.rejects(evaluator({ interactionId: "i", stage: "input", content: "x" }));
});
