import test from "node:test";
import assert from "node:assert/strict";
import { collectGeminiApiKeys, shouldRotateGeminiKey } from "../server-keys.mjs";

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

test("shouldRotateGeminiKey identifies quota, rate-limit, auth, invalid-key, and transient server errors", () => {
  assert.equal(shouldRotateGeminiKey({ status: 429, message: "RESOURCE_EXHAUSTED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 403, message: "PERMISSION_DENIED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 401, message: "UNAUTHENTICATED" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 400, message: "API key not valid" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 503, message: "Unavailable" }), true);
  assert.equal(shouldRotateGeminiKey({ status: 400, message: "Invalid contents schema" }), false);
  assert.equal(shouldRotateGeminiKey({ status: 404, message: "Model not found" }), false);
});
