import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRIMARY_TEXT_MODEL,
  DEFAULT_FALLBACK_TEXT_MODELS,
  resolveThinkingLevelForModel,
  collectGeminiApiKeys,
  shouldRotateGeminiKey,
  isKeyAuthOrDisabledError,
  isTransientModelError,
  isModelWideOverloadError,
  isModelUnavailableError,
  isVertexExpressKey,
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

test("resolveThinkingLevelForModel preserves XHIGH on Gemini Helium/Hydrogen and downgrades to HIGH on Gemini 3.x fallbacks", () => {
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-helium"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-helium"), "MINIMAL");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("xhigh", "gemini-4-hydrogen"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.6-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.5-flash-lite"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-3.1-flash-lite"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("HIGH", "gemini-3.8-flash"), "HIGH");
  assert.equal(resolveThinkingLevelForModel("MEDIUM", "gemini-3.6-flash"), "MEDIUM");
  assert.equal(resolveThinkingLevelForModel("LOW", "gemini-3.1-flash-lite"), "LOW");
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-3.5-flash-lite"), "MINIMAL");
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-3.6-flash"), "MINIMAL");
  assert.equal(resolveThinkingLevelForModel("MINIMAL", "gemini-4-hydrogen"), "LOW");
  assert.equal(resolveThinkingLevelForModel("XHIGH", "gemini-4-neon"), "XHIGH");
  assert.equal(resolveThinkingLevelForModel("unknown", "gemini-helium"), "HIGH");
  assert.equal(resolveThinkingLevelForModel(undefined, "gemini-helium"), "HIGH");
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
    message: "models/gemini-3.6-flash is not found for API version v1beta",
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
  assert.equal(DEFAULT_PRIMARY_TEXT_MODEL, "gemini-helium");
  assert.deepEqual(DEFAULT_FALLBACK_TEXT_MODELS, [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ]);

  const twoKeyPlan = buildTextModelAttemptSequence({ keys: ["K1", "K2"], workerOffset: 1 });
  assert.deepEqual(
    twoKeyPlan.map(s => [s.model, s.idx, s.isFallbackModel]),
    [
      ["gemini-helium", 1, false],
      ["gemini-helium", 0, false],
      ["gemini-4-hydrogen", 1, true],
      ["gemini-4-hydrogen", 0, true],
      ["gemini-3.8-flash", 1, true],
      ["gemini-3.8-flash", 0, true],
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
    skippedModels: new Set(["gemini-3.6-flash"]),
  });
  assert.deepEqual(
    skippedPlan.map(s => s.model),
    [
      "gemini-helium",
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ]
  );

  // Cooling down (gemini-helium, key 0) puts key 1 first while keeping key 0 as backup
  const cooledPlan = buildTextModelAttemptSequence({
    keys: ["K1", "K2"],
    cooldownPairs: new Set(["gemini-helium:0"]),
  });
  assert.deepEqual(
    cooledPlan.slice(0, 2).map(s => [s.model, s.idx]),
    [
      ["gemini-helium", 1],
      ["gemini-helium", 0],
    ]
  );

  // Primary model (gemini-helium) routes across all pooled keys in quick succession even on 503;
  // secondary fallback models jump past same-model keys on 503/404.
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 503, message: "UNAVAILABLE" }), 1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 1, { status: 503, message: "UNAVAILABLE" }), 2);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 2, { status: 503, message: "UNAVAILABLE" }), 4);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 2, { status: 404, message: "not found" }), 4);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 429, message: "RESOURCE_EXHAUSTED" }), 1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 403, message: "PERMISSION_DENIED" }), 1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 1, { status: 403, message: "PERMISSION_DENIED" }), -1);
  assert.equal(findNextCascadeIndex(twoKeyPlan, 0, { status: 400, message: "Invalid contents schema" }), -1);

  // 7-key quick-succession routing on gemini-helium before falling back to secondary models
  const sevenKeys = ["K1", "K2", "K3", "K4", "K5", "K6", "K7"];
  const sevenPlan = buildTextModelAttemptSequence({ keys: sevenKeys });
  assert.deepEqual(
    sevenPlan.slice(0, 7).map(s => [s.model, s.idx, s.delayMs]),
    [
      ["gemini-helium", 0, 0],
      ["gemini-helium", 1, 40],
      ["gemini-helium", 2, 40],
      ["gemini-helium", 3, 40],
      ["gemini-helium", 4, 40],
      ["gemini-helium", 5, 40],
      ["gemini-helium", 6, 40],
    ]
  );
  for (let i = 0; i < 6; i++) {
    assert.equal(
      findNextCascadeIndex(sevenPlan, i, { status: 503, message: "UNAVAILABLE" }),
      i + 1
    );
  }
  assert.equal(
    findNextCascadeIndex(sevenPlan, 6, { status: 503, message: "UNAVAILABLE" }),
    7
  );
  assert.equal(sevenPlan[7].model, "gemini-4-hydrogen");

  assert.equal(isVertexExpressKey("AQ.fakeExpressKey"), true);
  assert.equal(isVertexExpressKey("AIzaFakeStandardKey"), false);
  const mixedPlan = buildTextModelAttemptSequence({
    keys: ["AQ.fake1", "AQ.fake2", "AIzaFake3"],
  });
  assert.equal(findNextCascadeIndex(mixedPlan, 0, { status: 404, message: "not found" }), 2);
  assert.equal(findNextCascadeIndex(mixedPlan, 2, { status: 404, message: "not found" }), 3);

  const disabledErr = {
    status: 403,
    message:
      "Agent Platform API has not been used in project 0000000000 before or it is disabled.",
  };
  assert.equal(isKeyAuthOrDisabledError(disabledErr), true);

  const fiveKeys = ["AQ.fake1", "AQ.fake2", "AQ.fake3", "AQ.fake4", "AIzaFake5"];
  const prioritizedPlan = buildTextModelAttemptSequence({
    keys: fiveKeys,
    disabledKeys: new Set([0, 1, 2, 3]),
  });
  assert.equal(prioritizedPlan[0].model, "gemini-helium");
  assert.equal(prioritizedPlan[0].idx, 4);
  assert.equal(prioritizedPlan.every(s => s.idx === 4), true);
  const firstFallbackIdx = prioritizedPlan.findIndex(s => s.model === "gemini-4-hydrogen");
  assert.equal(prioritizedPlan[firstFallbackIdx].idx, 4);

  // Within a single request: AQ.fake1..4 fail with 403, AIzaFake5 hits 503 on primary,
  // and cascade must skip already-failed AQ.fake1..4 to reach AIzaFake5 on gemini-4-hydrogen.
  const freshFivePlan = buildTextModelAttemptSequence({ keys: fiveKeys });
  const failedKeys = new Set([0, 1, 2, 3]);
  const overloadJump = findNextCascadeIndex(
    freshFivePlan,
    4,
    { status: 503, message: "UNAVAILABLE" },
    failedKeys
  );
  assert.notEqual(overloadJump, -1);
  assert.equal(freshFivePlan[overloadJump].model, "gemini-4-hydrogen");
  assert.equal(freshFivePlan[overloadJump].idx, 4);

  // 8-key pool: if keys 0..6 fail auth and key 7 hits 504 timeout on gemini-helium,
  // fallback models must still include key 7 instead of returning -1.
  const eightKeys = ["K1", "K2", "K3", "K4", "K5", "K6", "K7", "K8"];
  const eightPlan = buildTextModelAttemptSequence({ keys: eightKeys });
  const failedSeven = new Set([0, 1, 2, 3, 4, 5, 6]);
  const timeoutJump = findNextCascadeIndex(
    eightPlan,
    7,
    Object.assign(new Error("Gemini (gemini-helium) timed out under high demand"), {
      name: "TimeoutError",
      status: 504,
    }),
    failedSeven
  );
  assert.notEqual(timeoutJump, -1);
  assert.equal(eightPlan[timeoutJump].model, "gemini-4-hydrogen");
  assert.equal(eightPlan[timeoutJump].idx, 7);

  // Transient 429 on key 7 must skip disabled keys 0..6 on gemini-4-hydrogen and land on key 7.
  const quotaJump = findNextCascadeIndex(
    eightPlan,
    7,
    { status: 429, message: "RESOURCE_EXHAUSTED" },
    failedSeven
  );
  assert.notEqual(quotaJump, -1);
  assert.equal(eightPlan[quotaJump].model, "gemini-4-hydrogen");
  assert.equal(eightPlan[quotaJump].idx, 7);
});
