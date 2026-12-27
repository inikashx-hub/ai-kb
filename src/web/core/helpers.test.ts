import test from "node:test";
import assert from "node:assert/strict";
import type * as HelpersModule from "./helpers.js";

const helpers = (await import("../../../web/dist/core/helpers.js" as string)) as typeof HelpersModule;
const {
  TUTOR_SHEET_IDS,
  buildPackFetchUrls,
  computeHorizontalScrollEdges,
  extractRepoRelPath,
  formatComposerToolsSummary,
  highlightTermsHtml,
  pluralize,
  resolveAudioFallbackUrl,
  resolveAudioTrackUrl,
  resolveSiteUrl,
  sanitizeSafeUrl,
  setBannerNotice,
  syncHorizontalScrollFade,
  syncTutorSheetChrome,
} = helpers;

test("extractRepoRelPath strips raw GitHub, B2 CDN prefixes, and leading slashes", () => {
  assert.equal(
    extractRepoRelPath("https://raw.githubusercontent.com/user/repo/main/_ai_bundles/pack.txt"),
    "_ai_bundles/pack.txt"
  );
  assert.equal(
    extractRepoRelPath("https://cdn.example.com/bucket/_ai_bundles/cold/c1.txt", "https://cdn.example.com/bucket/"),
    "_ai_bundles/cold/c1.txt"
  );
  assert.equal(extractRepoRelPath("/core/notes.md"), "core/notes.md");
  assert.equal(extractRepoRelPath("https://other.example.com/file.txt"), "");
  assert.equal(extractRepoRelPath(""), "");
});

test("buildPackFetchUrls orders candidates appropriately by hostname, protocol, and cold bundle prefix", () => {
  const resolver = (p: string) => `https://app.local/${p}`;
  const b2BaseUrl = "https://b2.example.com/kb";

  const localOrder = buildPackFetchUrls("https://raw.githubusercontent.com/u/r/main/_ai_bundles/cold/x.txt", {
    hostname: "localhost",
    b2BaseUrl,
    resolveSiteUrl: resolver,
  });
  assert.deepEqual(localOrder, [
    "https://app.local/_ai_bundles/cold/x.txt",
    "https://raw.githubusercontent.com/u/r/main/_ai_bundles/cold/x.txt",
    "https://b2.example.com/kb/_ai_bundles/cold/x.txt",
  ]);

  const prodColdOrder = buildPackFetchUrls("https://raw.githubusercontent.com/u/r/main/_ai_bundles/cold/x.txt", {
    hostname: "ai-kb.pages.dev",
    b2BaseUrl,
    resolveSiteUrl: resolver,
  });
  assert.deepEqual(prodColdOrder, [
    "https://b2.example.com/kb/_ai_bundles/cold/x.txt",
    "https://raw.githubusercontent.com/u/r/main/_ai_bundles/cold/x.txt",
    "https://app.local/_ai_bundles/cold/x.txt",
  ]);

  const fileOrder = buildPackFetchUrls("_ai_bundles/hot.txt", {
    locationProtocol: "file:",
    b2BaseUrl,
    resolveSiteUrl: resolver,
  });
  assert.deepEqual(fileOrder, [
    "_ai_bundles/hot.txt",
    "https://b2.example.com/kb/_ai_bundles/hot.txt",
    "https://app.local/_ai_bundles/hot.txt",
  ]);
});

test("resolveAudioTrackUrl and resolveAudioFallbackUrl select local vs B2 vs fallback sources", () => {
  const resolver = (p: string) => (p.startsWith("http") ? p : `https://site.test/${p}`);
  const track = {
    rel_path: "audio/track-1.mp3",
    b2_url: "https://cdn.example.com/audio/track-1.mp3",
    raw_url: "https://raw.example.com/audio/track-1.mp3",
  };

  assert.equal(
    resolveAudioTrackUrl(track, { hostname: "localhost", resolveSiteUrl: resolver }),
    "https://site.test/audio/track-1.mp3"
  );
  assert.equal(
    resolveAudioTrackUrl(track, { hostname: "prod.example.com", resolveSiteUrl: resolver }),
    "https://cdn.example.com/audio/track-1.mp3"
  );
  assert.equal(
    resolveAudioFallbackUrl(track, "https://cdn.example.com/audio/track-1.mp3", resolver),
    "https://raw.example.com/audio/track-1.mp3"
  );
  assert.equal(resolveAudioTrackUrl(null), "");
});

test("highlightTermsHtml escapes HTML safely and highlights terms >= 2 chars", () => {
  const html = highlightTermsHtml('<script>alert("RBI")</script> RBI repo rate & MSF', ["a", "RBI", "repo"]);
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;alert\(&quot;<mark class="qhl">RBI<\/mark>&quot;\)&lt;\/script&gt;/);
  assert.match(html, /<mark class="qhl">repo<\/mark>/);
  assert.equal(highlightTermsHtml("Plain <tag>", []), "Plain &lt;tag&gt;");
});

test("resolveSiteUrl preserves external HTTP URLs and resolves relative paths", () => {
  assert.equal(resolveSiteUrl("https://example.com/a.json"), "https://example.com/a.json");
  assert.equal(resolveSiteUrl(""), "");
  assert.match(resolveSiteUrl("_ai_bundles/idx/catalog.json"), /^https?:\/\/.*_ai_bundles\/idx\/catalog\.json$/);
});

test("pluralize handles singular, zero, and plural counts cleanly", () => {
  assert.equal(pluralize(0, "topic"), "0 topics");
  assert.equal(pluralize(1, "topic"), "1 topic");
  assert.equal(pluralize(5, "topic"), "5 topics");
  assert.equal(pluralize(1, "card due", "cards due"), "1 card due");
  assert.equal(pluralize(2, "card due", "cards due"), "2 cards due");
});

test("setBannerNotice returns cleanly without DOM", () => {
  assert.doesNotThrow(() => setBannerNotice("missingId", "Saved", "ok"));
});

test("formatComposerToolsSummary summarizes active scope and flags concisely", () => {
  assert.equal(formatComposerToolsSummary(), "Auto");
  assert.equal(
    formatComposerToolsSummary({ topicScope: "", toolSearch: true }),
    "Auto · Tool Search"
  );
  assert.equal(
    formatComposerToolsSummary({
      topicScope: "  Adjectives  ",
      artifactMode: true,
      visualArtifacts: true,
      toolSearch: false,
      background: true,
    }),
    "Adjectives · Artifacts · Visual · Background"
  );
});

test("TUTOR_SHEET_IDS includes audited inline popovers and syncTutorSheetChrome is safe without DOM", () => {
  assert.equal(TUTOR_SHEET_IDS.includes("tutorRoutingPopover"), true);
  assert.equal(TUTOR_SHEET_IDS.includes("tutorLibraryHub"), true);
  assert.equal(TUTOR_SHEET_IDS.includes("tutorHashropePopover"), true);
  assert.equal(TUTOR_SHEET_IDS.includes("tutorNotifPopover"), true);
  assert.equal(syncTutorSheetChrome("tutorRoutingPopover"), false);
});

test("computeHorizontalScrollEdges detects left and right overflow accurately", () => {
  assert.deepEqual(
    computeHorizontalScrollEdges({ scrollLeft: 0, scrollWidth: 320, clientWidth: 320 }),
    { left: false, right: false }
  );
  assert.deepEqual(
    computeHorizontalScrollEdges({ scrollLeft: 0, scrollWidth: 322, clientWidth: 320 }),
    { left: false, right: false }
  );
  assert.deepEqual(
    computeHorizontalScrollEdges({ scrollLeft: 0, scrollWidth: 500, clientWidth: 320 }),
    { left: false, right: true }
  );
  assert.deepEqual(
    computeHorizontalScrollEdges({ scrollLeft: 40, scrollWidth: 500, clientWidth: 320 }),
    { left: true, right: true }
  );
  assert.deepEqual(
    computeHorizontalScrollEdges({ scrollLeft: 180, scrollWidth: 500, clientWidth: 320 }),
    { left: true, right: false }
  );
  assert.deepEqual(syncHorizontalScrollFade(null), { left: false, right: false });
});

test("sanitizeSafeUrl permits safe schemes/relative URLs and blocks unsafe schemes", () => {
  assert.equal(sanitizeSafeUrl("https://example.com/path?a=1"), "https://example.com/path?a=1");
  assert.equal(sanitizeSafeUrl("http://localhost:3000/api"), "http://localhost:3000/api");
  assert.equal(sanitizeSafeUrl("/api/oauth/callback"), "/api/oauth/callback");
  assert.equal(sanitizeSafeUrl("./audio/track.mp3"), "./audio/track.mp3");
  assert.equal(sanitizeSafeUrl("#section"), "#section");
  assert.equal(sanitizeSafeUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeSafeUrl("  JaVa\tScRiPt:alert(1)"), "");
  assert.equal(sanitizeSafeUrl("vbscript:msgbox(1)"), "");
  assert.equal(sanitizeSafeUrl("//evil.example/path"), "");
  assert.equal(sanitizeSafeUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitizeSafeUrl("data:image/svg+xml;base64,PHN2Zz4=", { allowDataImage: true }), "");
  assert.equal(
    sanitizeSafeUrl("data:image/png;base64,iVBORw0KGgo=", { allowDataImage: true }),
    "data:image/png;base64,iVBORw0KGgo="
  );
  assert.equal(sanitizeSafeUrl("blob:https://example.com/id"), "");
  assert.equal(
    sanitizeSafeUrl("blob:https://example.com/id", { allowBlob: true }),
    "blob:https://example.com/id"
  );
});
