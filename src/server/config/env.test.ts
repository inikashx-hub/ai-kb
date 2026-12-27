import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import {
  MENTOR_PROFILE_PATH,
  ROOT_REAL,
  SERVER_ENV_CONFIG,
  getKbToolLayerHint,
  handleDecisionApiError,
  readAllowedKbFile,
  readPublicFirebaseConfig,
} from "./env.js";

test("SERVER_ENV_CONFIG exposes resolved repository paths and port defaults", () => {
  assert.equal(SERVER_ENV_CONFIG.rootDir, ROOT_REAL);
  assert.equal(SERVER_ENV_CONFIG.host, "0.0.0.0");
  assert.ok(SERVER_ENV_CONFIG.port > 0);
  assert.equal(SERVER_ENV_CONFIG.mentorProfilePath, MENTOR_PROFILE_PATH);
  assert.ok(Array.isArray(SERVER_ENV_CONFIG.allowedKbDirs));
  assert.equal(SERVER_ENV_CONFIG.allowedKbDirs.length, 3);
});

test("getKbToolLayerHint maps KB, workspace, web-runner, and sandbox tools accurately", () => {
  assert.equal(getKbToolLayerHint("search_kb_hybrid"), "BM25F + RRF");
  assert.equal(getKbToolLayerHint("grep_kb_corpus"), "Direct Corpus Grep");
  assert.equal(getKbToolLayerHint("read_topic_mastery"), "L1 Precache");
  assert.equal(getKbToolLayerHint("read_pack_section"), "Local + B2 Pack");
  assert.equal(getKbToolLayerHint("get_weak_radar_and_clusters"), "Semantic + Radar");
  assert.equal(getKbToolLayerHint("query_episodic_timeline"), "REMem · Episodic Timeline");
  assert.equal(getKbToolLayerHint("unknown_custom_tool"), "KB Tool");
});

test("readAllowedKbFile blocks traversal or root config files and permits mentor-profile.md", () => {
  assert.equal(readAllowedKbFile(""), "");
  assert.equal(readAllowedKbFile("   "), "");
  assert.equal(readAllowedKbFile("../package.json"), "");
  assert.equal(readAllowedKbFile("package.json"), "");
  assert.equal(readAllowedKbFile("server.js"), "");
  assert.equal(readAllowedKbFile("_ai_bundles/nonexistent-file-12345.md"), "");

  if (fs.existsSync(MENTOR_PROFILE_PATH)) {
    const content = readAllowedKbFile("mentor-profile.md");
    assert.ok(content.length > 0);
  }
});

test("handleDecisionApiError normalizes status codes and writes JSON error payload", () => {
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const calls: Array<{ status: number; body: unknown }> = [];
    const mockRes = {
      status(code: number) {
        return {
          json(body: unknown) {
            calls.push({ status: code, body });
          },
        };
      },
    } as unknown as Response;

    handleDecisionApiError(mockRes, { statusCode: 429, message: "Rate limit hit" });
    handleDecisionApiError(mockRes, { status: 99, message: "Weird internal code" });

    assert.equal(calls[0].status, 429);
    assert.deepEqual(calls[0].body, { error: "Gemini (429): Rate limit hit" });
    assert.equal(calls[1].status, 502);
    assert.deepEqual(calls[1].body, { error: "Gemini (99): Weird internal code" });
  } finally {
    console.error = originalConsoleError;
  }
});

test("readPublicFirebaseConfig returns valid config shape or null cleanly", () => {
  const cfgPath = path.join(ROOT_REAL, "firebase-applet-config.json");
  const cfg = readPublicFirebaseConfig();
  if (fs.existsSync(cfgPath)) {
    assert.ok(cfg === null || (typeof cfg.apiKey === "string" && typeof cfg.authDomain === "string"));
  } else {
    assert.equal(cfg, null);
  }
});
