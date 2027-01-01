import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedPublicStaticPath } from "./static-allowlist.js";

test("permits root browser entry files and public directories", () => {
  assert.equal(isAllowedPublicStaticPath("/"), true);
  assert.equal(isAllowedPublicStaticPath("/index.html"), true);
  assert.equal(isAllowedPublicStaticPath("/sw.js"), true);
  assert.equal(isAllowedPublicStaticPath("/manifest.webmanifest"), true);
  assert.equal(isAllowedPublicStaticPath("/llms.txt"), true);

  assert.equal(isAllowedPublicStaticPath("/web/styles.css"), true);
  assert.equal(isAllowedPublicStaticPath("/web/dist/app.js"), true);
  assert.equal(isAllowedPublicStaticPath("/web/research/data/search/pipeline.js"), true);
  assert.equal(isAllowedPublicStaticPath("/web/icons/icon-512.png"), true);
  assert.equal(isAllowedPublicStaticPath("/_ai_bundles/idx/catalog.json"), true);
  assert.equal(isAllowedPublicStaticPath("/_ai_bundles/audio/manifest.json"), true);
  assert.equal(isAllowedPublicStaticPath("/core/Daily%20Practice%20Brief.md"), true);
  assert.equal(isAllowedPublicStaticPath("/distilled/kb/sample.md"), true);
  assert.equal(isAllowedPublicStaticPath("/code"), true);
  assert.equal(isAllowedPublicStaticPath("/code/"), true);
  assert.equal(isAllowedPublicStaticPath("/code/index.html"), true);
  assert.equal(isAllowedPublicStaticPath("/code/app.mjs"), true);
});

test("blocks backend source, configs, personal data, and prefix lookalikes", () => {
  const blocked = [
    "/server.js",
    "/server-auth.mjs",
    "/server-edge.mjs",
    "/dist/server/index.js",
    "/src/server/index.ts",
    "/workers/worker-b2/worker.mjs",
    "/lib/mcp-builtin-study.mjs",
    "/scripts/verify-build.mjs",
    "/bin/aikb-cli.mjs",
    "/tests/project-core.test.mjs",
    "/benchmarks/hard-multicommit-swe.jsonl",
    "/chats/document.md",
    "/tracker/embeddings/general-awareness.json",
    "/_archive/chats/old.md",
    "/build-kb.py",
    "/package.json",
    "/wrangler.toml",
    "/Dockerfile",
    "/docker-compose.yml",
    "/firebase-applet-config.json",
    "/mentor-profile.md",
    "/README.md",
    "/walkthrough.md",
    "/metadata.json",
    "/backup.zip",
    "/code-secrets/key.txt",
    "/web-private/data.json",
    "/core2/secret.md",
  ];
  for (const p of blocked) {
    assert.equal(isAllowedPublicStaticPath(p), false, `expected blocked: ${p}`);
  }
});

test("blocks source maps, declarations, B2 offload internals, dotfiles, and traversal", () => {
  const blocked = [
    "/web/dist/app.js.map",
    "/web/research/index.d.ts",
    "/web/research/index.d.ts.map",
    "/web/research/index.JS.MAP",
    "/_ai_bundles/b2-offload.txt",
    "/_ai_bundles/cold/old.md",
    "/.env",
    "/.git/config",
    "/.data/workspace-local.sqlite",
    "/_headers",
    "/.nojekyll",
    "/web/../package.json",
    "/web/%2e%2e/package.json",
    "/web/%2e%2e%2fpackage.json",
    "/web//dist/app.js",
    "/web/..\\package.json",
    "/web/%ZZ/bad.js",
    "/web/file%00.js",
  ];
  for (const p of blocked) {
    assert.equal(isAllowedPublicStaticPath(p), false, `expected blocked: ${p}`);
  }
});
