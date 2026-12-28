import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPackFetchUrls,
  resolveAudioTrackUrl,
  resolveAudioFallbackUrl,
  isOffloadedBundleUrl,
} from "../web/lib/b2-urls.mjs";

const resolveSiteUrl = (rel) => {
  if (!rel) return "";
  if (/^https?:\/\//i.test(rel)) return rel;
  return `https://ai-kb.inikashx.workers.dev/${String(rel).replace(/^\/+/, "")}`;
};

test("isOffloadedBundleUrl detects B2 worker origins and cold bundles", () => {
  assert.equal(
    isOffloadedBundleUrl("https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/a.mp3", "https://ai-kb-b2.inikashx.workers.dev"),
    true
  );
  assert.equal(
    isOffloadedBundleUrl("https://raw.githubusercontent.com/u/r/main/_ai_bundles/cold/big.md"),
    true
  );
  assert.equal(
    isOffloadedBundleUrl("https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/p1.md"),
    false
  );
});

test("buildPackFetchUrls skips local 404 probe for offloaded B2 URLs on production hosts", () => {
  const b2Url = "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/cold/archive.md";
  assert.deepEqual(
    buildPackFetchUrls(b2Url, {
      b2BaseUrl: "https://ai-kb-b2.inikashx.workers.dev",
      hostname: "ai-kb.inikashx.workers.dev",
      resolveSiteUrl,
    }),
    [b2Url]
  );

  assert.deepEqual(
    buildPackFetchUrls("https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/p1.md", {
      b2BaseUrl: "https://ai-kb-b2.inikashx.workers.dev",
      hostname: "ai-kb.inikashx.workers.dev",
      resolveSiteUrl,
    }),
    [
      "https://ai-kb.inikashx.workers.dev/_ai_bundles/packs/p1.md",
      "https://raw.githubusercontent.com/u/r/main/_ai_bundles/packs/p1.md",
    ]
  );
});

test("resolveAudioTrackUrl prioritizes B2 URL on remote hosts and local file on localhost", () => {
  const b2Track = {
    rel_path: "_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
    pages_path: "",
    storage: "b2",
    b2_url: "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
    raw_url: "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
  };

  assert.equal(
    resolveAudioTrackUrl(b2Track, { hostname: "ai-kb.inikashx.workers.dev", resolveSiteUrl }),
    "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3"
  );

  const localPrimary = resolveAudioTrackUrl(b2Track, {
    hostname: "localhost",
    resolveSiteUrl: (p) => `http://localhost:3000/${p}`,
  });
  assert.equal(localPrimary, "http://localhost:3000/_ai_bundles/audio/daily-briefing-2026-12-09.mp3");
  assert.equal(
    resolveAudioFallbackUrl(b2Track, localPrimary, (p) => `http://localhost:3000/${p}`),
    "https://ai-kb-b2.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3"
  );
});

test("resolveAudioTrackUrl handles legacy repo tracks cleanly", () => {
  const legacyTrack = {
    rel_path: "_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
    pages_path: "_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
    raw_url: "https://raw.githubusercontent.com/u/r/main/_ai_bundles/audio/daily-briefing-2026-12-09.mp3",
  };
  assert.equal(
    resolveAudioTrackUrl(legacyTrack, { hostname: "ai-kb.inikashx.workers.dev", resolveSiteUrl }),
    "https://ai-kb.inikashx.workers.dev/_ai_bundles/audio/daily-briefing-2026-12-09.mp3"
  );
});

test("b2-urls blocks deep percent-encoded traversal, null bytes, control-char schemes, and embedded creds", () => {
  assert.equal(
    resolveAudioTrackUrl(
      { storage: "b2", rel_path: "%25252525252e%25252525252e/secret.mp3" },
      { b2BaseUrl: "https://b2.example.com" }
    ),
    ""
  );
  assert.equal(
    resolveAudioTrackUrl(
      { storage: "b2", rel_path: "audio/clip.mp3%00.txt" },
      { b2BaseUrl: "https://b2.example.com" }
    ),
    ""
  );
  assert.deepEqual(buildPackFetchUrls("javascript\t:alert(1)"), []);
  assert.deepEqual(buildPackFetchUrls("data\n:text/html,<script>alert(1)</script>"), []);
  assert.equal(isOffloadedBundleUrl("https://user:pass@foo.workers.dev/x.md"), false);
  assert.deepEqual(buildPackFetchUrls("https://user:pass@cdn.example.com/_ai_bundles/cold/x.md"), []);
});

