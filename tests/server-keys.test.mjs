import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  resolveThinkingLevelForModel,
  collectGeminiApiKeys,
  shouldRotateGeminiKey,
  isTransientModelError,
  isModelWideOverloadError,
  isModelUnavailableError,
  formatGeminiError,
  buildTextModelAttemptSequence,
  findNextCascadeIndex,
} from "../server-keys.mjs";

test("collectGeminiApiKeys parses comma, newline, semicolon, and numbered env vars in order", () => {
  const keys = collectGeminiApiKeys({
    GEMINI_API_KEY: ' "AIzaOne", AIzaTwo \n AIzaOne ',
    GEMINI_API_KEYS: "AIzaThree;AIzaTwo",
    GEMINI_API_KEY_1: "AIzaAlpha",
    GEMINI_API_KEY_2: "AIzaBeta",
    GEMINI_API_KEY_10: "AIzaTen",
    GEMINI_API_KEY_3: "",
  });
  assert.deepEqual(keys, [
    "AIzaOne",
    "AIzaTwo",
    "AIzaThree",
    "AIzaAlpha",
    "AIzaBeta",
    "AIzaTen",
  ]);
});

test("resolveThinkingLevelForModel preserves XHIGH on Gemini 4 Hydrogen/Neon and downgrades to HIGH on Gemini 3.x fallbacks", () => {
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("xhigh", "gemini-4-neon"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.6-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.5-flash-lite"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.1-flash-lite"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("HIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("MEDIUM", "gemini-3.6-flash"), "MEDIUM");
  assert.equal(resolveThinkingLevelForModel("LOW", "gemini-3.1-flash-lite"), "LOW");
  assert.equal(resolveThinkingLevelForModel("unknown", "gemini-4-hydrogen"), "MEDIUM");
});

test("error classifiers distinguish nested 503 overload, 404 unavailable models, 429 quota, auth, and schema errors", () => {
  assert.equal(shouldRotateGeminiKey({ status: 429, message: "RESOURCE_EXHAUSTED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 403, message: "PERMISSION_DENIED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 401, message: "UNAUTHENTICATED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 400, message: "API key not valid" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 503, message: "Unavailable" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 400, message: "Invalid contents schema" }), false);
  assert.equal(shouldRotateGeminiKey({ status: 404, message: "Model not found" }), false);

  const nested503 = {
    message: JSON.stringify({
      error: {
        code: 503,
        message: JSON.stringify({
          error: {
            code: 503,
            message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
            status: "UNAVAILABLE",
          },
        }),
        status: "UNAVAILABLE",
      },
    }),
  };
  assert.equal(isTransientModelError(nested503), true);
  assert.equal(isModelWideOverloadError(nested503), true);
  assert.equal(isModelUnavailableError(nested503), false);
  assert.equal(shouldRotateGeminiKey(nested503), true);
  assert.equal(
    formatGeminiError(nested503),
    "Gemini (503): This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later."
  );

  const notFound404 = {
    status: 404,
    message: "models/gemini-3.7-flash is not found for API version v1beta",
  };
  assert.equal(isModelUnavailableError(notFound404), true);
  assert.equal(isTransientModelError(notFound404), false);

  const timeoutErr = Object.assign(new Error("Gemini (gemini-4-hydrogen) timed out under high demand"), { name: "TimeoutError", status: 504 });
  assert.equal(isTransientModelError(timeoutErr), true);
  assert.equal(isModelWideOverloadError(timeoutErr), true);
  assert.equal(isModelWideOverloadError({ status: 429, message: "RESOURCE_EXHAUSTED" }), false);
  assert.equal(isModelWideOverloadError({ status: 403, message: "PERMISSION_DENIED" }), false);

  assert.equal(isTransientModelError({ status: 403, message: "PERMISSION_DENIED" }), false);
  assert.equal(isTransientModelError({ status: 400, message: "Requests ending with a model turn are not supported." }), false);
});

test("buildTextModelAttemptSequence cascades in requested free-tier order and skips cached unavailable models", () => {
  assert.equal(DEFAULT_PRIMARY_TEXT_MODEL, "gemini-4-hydrogen");
  assert.deepEqual(DEFAULT_FALLBACK_TEXT_MODELS, [
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ]);

  const twoKeyPlan = buildTextModelAttemptSequence({ keys: ["K1", "K2"], workerOffset: 1 });
  assert.deepEqual(
    twoKeyPlan.map(s => [s.model, s.idx, s.isFallbackModel]),
    [
      ["gemini-4-hydrogen", 1, false],
      ["gemini-4-hydrogen", 0, false],
      ["gemini-3.8-flash", 1, true],
      ["gemini-3.8-flash", 0, true],
      ["gemini-3.7-flash", 1, true],
      ["gemini-3.7-flash", 0, true],
      ["gemini-3.6-flash", 1, true],
      ["gemini-3.6-flash", 0, true],
      ["gemini-3.5-flash-lite", 1, true],
      ["gemini-3.5-flash-lite", 0, true],
      ["gemini-3.1-flash-lite", 1, true],
      ["gemini-3.1-flash-lite", 0, true],
    ]
  );

  // Skipping a cached 404 model removes it cleanly while keeping the rest in exact order
  const skippedPlan = buildTextModelAttemptSequence({
    keys: ["K1"],
    skippedModels: new Set(["gemini-3.7-flash"]),
  });
  assert.deepEqual(
    skippedPlan.map(s => s.model),
    [
      "gemini-4-hydrogen",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ]
  );

  // Cooling down (gemini-4-hydrogen, key 0) puts key 1 first while keeping key 0 as backup
  const cooledPlan = buildTextModelAttemptSequence({
    keys: ["K1", "K2"],
    cooldownPairs: new Set(["gemini-4-hydrogen:0"]),
  });
  assert.deepEqual(
    cooledPlan.slice(0, 2).map(s => [s.model, s.idx]),
    [
      ["gemini-4-hydrogen", 1],
      ["gemini-4-hydrogen", 0],
    ]
  );

  // findNextCascadeIndex jumps past same-model keys on 503/404, rotates key on 429, and stops on 400/403 across model boundary
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 503, message: "UNAVAILABLE" }), 2);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 2, { status: 404, message: "not found" }), 4);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 429, message: "RESOURCE_EXHAUSTED" }), 1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 403, message: "PERMISSION_DENIED" }), 1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 1, { status: 403, message: "PERMISSION_DENIED" }), -1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 400, message: "Invalid contents schema" }), -1);
});
