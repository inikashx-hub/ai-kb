import { escapeHtml } from "../../research/studio/studio-core.js";
import {
  buildMuveraProjectionTables,
  decodeInt8B64,
  decodeSparseFde,
  hydrateFdeRouterBinarySlab,
} from "../../research/data/search/index.js";
import {
  ACTIVE_CACHE_NAME,
  DATA,
  SITE_ROOT,
  appState,
  shardCache,
} from "./state.js";

export function domEl<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return typeof document !== "undefined" ? (document.getElementById(id) as T | null) : null;
}

export function qs<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode | null = typeof document !== "undefined" ? document : null
): T | null {
  return root ? root.querySelector<T>(selector) : null;
}

export function qsa<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode | null = typeof document !== "undefined" ? document : null
): T[] {
  return root ? Array.from(root.querySelectorAll<T>(selector)) : [];
}

export function setBannerNotice(id: string, msg: string, tone: "info" | "ok" | "err" | string = "info"): void {
  const el = domEl(id);
  if (!el) return;
  const clean = String(msg || "").trim();
  if (!clean) {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.textContent = clean;
  el.classList.remove("hidden", "err-txt", "ok-txt");
  if (tone === "err") el.classList.add("err-txt");
  else if (tone === "ok") el.classList.add("ok-txt");
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  const n = Number(count) || 0;
  return `${n} ${n === 1 ? singular : plural}`;
}

export interface ComposerToolsSummaryOptions {
  topicScope?: string;
  artifactMode?: boolean;
  visualArtifacts?: boolean;
  toolSearch?: boolean;
  background?: boolean;
}

export function formatComposerToolsSummary(opts: ComposerToolsSummaryOptions = {}): string {
  const parts: string[] = [];
  const topic = String(opts.topicScope || "").trim();
  parts.push(topic || "Auto");
  if (opts.artifactMode) parts.push("Artifacts");
  if (opts.visualArtifacts) parts.push("Visual");
  if (opts.toolSearch) parts.push("Tool Search");
  if (opts.background) parts.push("Background");
  return parts.join(" · ");
}

export const TUTOR_SHEET_IDS = [
  "tutorRoutingPopover",
  "tutorLibraryHub",
  "tutorHashropePopover",
  "tutorNotifPopover",
  "tutorRemindPopover",
  "tutorSharePopover",
  "tutorContextPopover",
  "tutorRewindPopover",
  "tutorCodeIntelPopover",
  "tutorExtPopover",
] as const;

export function syncTutorSheetChrome(resetScrollForId = ""): boolean {
  const anyOpen = TUTOR_SHEET_IDS.some(id => {
    const el = domEl(id);
    return Boolean(el && !el.classList.contains("hidden"));
  });
  const backdrop = domEl("tutorSheetBackdrop");
  if (backdrop) backdrop.classList.toggle("hidden", !anyOpen);
  if (typeof document !== "undefined" && document.body) {
    document.body.classList.toggle("tutor-sheet-open", anyOpen);
  }
  if (resetScrollForId) {
    const target = domEl(resetScrollForId);
    if (target) target.scrollTop = 0;
  }
  return anyOpen;
}

export const HSCROLL_FADE_SELECTOR =
  '.ws-meta-row, .tutor-starters, .segmented, .pg-inspector-tabs, .mcp-subtab-bar, .mcp-workbench [role="tablist"], .mcp-panel [role="tablist"], .tabs';

export function computeHorizontalScrollEdges(metrics: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): { left: boolean; right: boolean } {
  const clientWidth = Math.max(0, Number(metrics?.clientWidth) || 0);
  const scrollWidth = Math.max(0, Number(metrics?.scrollWidth) || 0);
  const scrollLeft = Math.max(0, Number(metrics?.scrollLeft) || 0);
  if (clientWidth <= 0 || scrollWidth <= clientWidth + 2) {
    return { left: false, right: false };
  }
  return {
    left: scrollLeft > 2,
    right: scrollLeft + clientWidth < scrollWidth - 2,
  };
}

export function syncHorizontalScrollFade(el: HTMLElement | null): { left: boolean; right: boolean } {
  if (!el || !el.classList) return { left: false, right: false };
  el.classList.add("hscroll-fade");
  const edges = computeHorizontalScrollEdges({
    scrollLeft: el.scrollLeft,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  });
  el.classList.toggle("can-scroll-left", edges.left);
  el.classList.toggle("can-scroll-right", edges.right);
  return edges;
}

export function bindHorizontalScrollFade(el: HTMLElement | null): void {
  if (!el) return;
  syncHorizontalScrollFade(el);
  if (el.dataset && !el.dataset.hscrollBound) {
    el.dataset.hscrollBound = "1";
    el.addEventListener("scroll", () => {
      syncHorizontalScrollFade(el);
    }, { passive: true });
  }
}

export function refreshAllHorizontalScrollFades(
  root: ParentNode | null = typeof document !== "undefined" ? document : null
): void {
  if (!root) return;
  for (const el of qsa(HSCROLL_FADE_SELECTOR, root)) {
    bindHorizontalScrollFade(el as HTMLElement);
  }
}

export function resolveSiteUrl(relPath: string): string {
  if (!relPath) return "";
  if (/^https?:\/\//i.test(relPath)) return relPath;
  try {
    const baseHref = typeof window !== "undefined" ? window.location.href : "https://localhost/";
    return new URL(relPath.replace(/^\/+/, ""), new URL(SITE_ROOT, baseHref)).href;
  } catch {
    return SITE_ROOT + relPath.replace(/^\/+/, "");
  }
}

export function sanitizeSafeUrl(
  raw: unknown,
  opts: { allowDataImage?: boolean; allowBlob?: boolean } = {}
): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  // Strip ASCII control characters and whitespace when sniffing the URL scheme.
  const schemeProbe = value.replace(/[\u0000-\u0020\u007f]+/g, "");
  if (!schemeProbe) return "";
  if (opts.allowDataImage && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(schemeProbe)) {
    return value;
  }
  if (opts.allowBlob && /^blob:/i.test(schemeProbe)) {
    return value;
  }
  if (/^\/\/(?!\/)/.test(schemeProbe)) {
    return "";
  }
  const colonIdx = schemeProbe.indexOf(":");
  const slashIdx = schemeProbe.search(/[/?#]/);
  if (colonIdx !== -1 && (slashIdx === -1 || colonIdx < slashIdx)) {
    const scheme = schemeProbe.slice(0, colonIdx).toLowerCase();
    return scheme === "http" || scheme === "https" ? value : "";
  }
  return value;
}

export function extractRepoRelPath(rawUrl: string, b2BaseUrl = ""): string {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  const rawMatch = raw.match(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/(.+)$/i);
  if (rawMatch) return rawMatch[1].replace(/^\/+/, "");
  const cleanB2 = String(b2BaseUrl || "").trim().replace(/\/+$/, "");
  if (cleanB2 && raw.startsWith(cleanB2 + "/")) {
    return raw.slice(cleanB2.length + 1).replace(/^\/+/, "");
  }
  if (!/^https?:\/\//i.test(raw)) {
    return raw.replace(/^\/+/, "");
  }
  return "";
}

export function buildPackFetchUrls(
  rawUrl: string,
  opts: { b2BaseUrl?: string; locationProtocol?: string; hostname?: string; resolveSiteUrl?: (p: string) => string } = {}
): string[] {
  const raw = String(rawUrl || "").trim();
  if (!raw) return [];
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const proto = String(opts.locationProtocol || "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const rel = extractRepoRelPath(raw, b2Base);
  const localUrl = rel ? resolver(rel) : "";
  const b2Url = rel && b2Base ? `${b2Base}/${rel}` : "";
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const isCold = rel.startsWith("_ai_bundles/cold/");

  const candidates: string[] = [];
  if (proto === "file:") {
    candidates.push(raw, b2Url, localUrl);
  } else if (isLocal) {
    candidates.push(localUrl, raw, b2Url);
  } else if (isCold && b2Url) {
    candidates.push(b2Url, raw, localUrl);
  } else {
    candidates.push(localUrl, raw, b2Url);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

export interface AudioTrackRef {
  rel_path?: string;
  pages_path?: string;
  b2_url?: string;
  raw_url?: string;
  [key: string]: unknown;
}

export function resolveAudioTrackUrl(
  tr: AudioTrackRef | null | undefined,
  opts: { b2BaseUrl?: string; hostname?: string; resolveSiteUrl?: (p: string) => string } = {}
): string {
  if (!tr || typeof tr !== "object") return "";
  const b2Base = String(opts.b2BaseUrl || "").trim().replace(/\/+$/, "");
  const host = String(opts.hostname || "").toLowerCase();
  const resolver = typeof opts.resolveSiteUrl === "function" ? opts.resolveSiteUrl : resolveSiteUrl;
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0";
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const b2Url = tr.b2_url || (b2Base && rel ? `${b2Base}/${rel}` : "");
  if (isLocal && rel) {
    return resolver(rel);
  }
  const chosen = b2Url || tr.pages_path || tr.raw_url || rel;
  return chosen ? resolver(chosen) : "";
}

export function resolveAudioFallbackUrl(
  tr: AudioTrackRef | null | undefined,
  primarySrc: string,
  resolver: (p: string) => string = resolveSiteUrl
): string {
  if (!tr || typeof tr !== "object") return "";
  const fn = typeof resolver === "function" ? resolver : resolveSiteUrl;
  const rel = String(tr.rel_path || tr.pages_path || "").replace(/^\/+/, "");
  const cands = [
    tr.b2_url || "",
    tr.raw_url || "",
    tr.pages_path ? fn(tr.pages_path) : "",
    rel ? fn(rel) : "",
  ].filter(Boolean);
  return cands.find(u => u !== primarySrc) || "";
}

export function flashBtn(btn: HTMLElement | null, label: string): void {
  if (!btn) return;
  const prev = btn.dataset.origLabel || btn.textContent || "";
  btn.dataset.origLabel = prev;
  btn.classList.add("copied");
  btn.textContent = label;
  setTimeout(() => {
    btn.classList.remove("copied");
    btn.textContent = btn.dataset.origLabel || prev;
  }, 1500);
}

export async function copyText(txt: string, btn?: HTMLElement | null): Promise<void> {
  try {
    await navigator.clipboard.writeText(txt);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  flashBtn(btn || null, "Copied ✓");
}

export async function fetchJsonCached(relPath: string): Promise<Record<string, unknown> | null> {
  if (!relPath) return null;
  if (shardCache[relPath]) return shardCache[relPath];
  const fullUrl = resolveSiteUrl(relPath);
  const verUrl = `${fullUrl}?v=${encodeURIComponent(DATA.build_id || DATA.built || "")}`;
  try {
    if ("caches" in window) {
      if (!appState.cacheCleaned) {
        appState.cacheCleaned = true;
        caches
          .keys()
          .then(keys =>
            keys.forEach(k => {
              if (k.startsWith("ai-kb-") && k !== ACTIVE_CACHE_NAME) caches.delete(k).catch(() => {});
            })
          )
          .catch(() => {});
      }
      const cache = await caches.open(ACTIVE_CACHE_NAME);
      const hit = await cache.match(verUrl);
      if (hit) {
        const j = await hit.json();
        shardCache[relPath] = j;
        return j;
      }
      const resp = await fetch(verUrl);
      if (resp.ok) {
        cache.put(verUrl, resp.clone()).catch(() => {});
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    } else {
      const resp = await fetch(verUrl);
      if (resp.ok) {
        const j = await resp.json();
        shardCache[relPath] = j;
        return j;
      }
    }
  } catch {}
  return null;
}

export interface GeneralShardDescriptor {
  idx_path: string;
  vecs_path?: string | null;
  [key: string]: unknown;
}

export function getGeneralShardList(): GeneralShardDescriptor[] {
  if (Array.isArray(appState.catalogObj?.general_shards) && appState.catalogObj.general_shards.length) {
    return appState.catalogObj.general_shards;
  }
  if (appState.catalogObj?.general_idx) {
    return [{ idx_path: appState.catalogObj.general_idx, vecs_path: appState.catalogObj.general_vecs || null }];
  }
  return [];
}

const slabFullBufferCache = new Map<string, Uint8Array>();
const slabFullInflight = new Map<string, Promise<Uint8Array>>();

export function clearSlabCaches(): void {
  slabFullBufferCache.clear();
  slabFullInflight.clear();
}

export async function loadVecSlabRanges(
  slabPath: string,
  ranges: Array<{ start: number; end: number }> = [],
  { signal = null as AbortSignal | null } = {}
): Promise<Array<{ start: number; end: number; bytes: Uint8Array; bytesTransferred: number } | null>> {
  if (!slabPath || !Array.isArray(ranges) || !ranges.length) return [];
  const cleanRel = String(slabPath).replace(/^\/+/, "");
  const fullUrl = resolveSiteUrl(cleanRel);
  const verUrl = `${fullUrl}?v=${encodeURIComponent(DATA.build_id || DATA.built || "")}`;

  if (slabFullBufferCache.has(cleanRel)) {
    const full = slabFullBufferCache.get(cleanRel)!;
    return ranges.map(r => ({
      start: r.start,
      end: r.end,
      bytes: full.subarray(r.start, r.end),
      bytesTransferred: 0,
    }));
  }

  return Promise.all(
    ranges.map(async r => {
      const start = Math.max(0, Math.floor(Number(r.start) || 0));
      const end = Math.max(start, Math.floor(Number(r.end) || 0));
      const expectedLen = end - start;
      if (expectedLen <= 0) return null;
      if (slabFullBufferCache.has(cleanRel)) {
        const cachedFull = slabFullBufferCache.get(cleanRel)!;
        return { start, end, bytes: cachedFull.subarray(start, end), bytesTransferred: 0 };
      }
      try {
        const resp = await fetch(verUrl, {
          headers: { Range: `bytes=${start}-${end - 1}` },
          signal: signal || undefined,
        });
        if (resp.status === 206) {
          const buf = new Uint8Array(await resp.arrayBuffer());
          return {
            start,
            end,
            bytes: buf.byteLength > expectedLen ? buf.subarray(0, expectedLen) : buf,
            bytesTransferred: buf.byteLength,
          };
        }
        if (resp.status === 200) {
          let p = slabFullInflight.get(cleanRel);
          let countedHere = false;
          if (!p) {
            countedHere = true;
            p = resp
              .arrayBuffer()
              .then(ab => {
                const full = new Uint8Array(ab);
                if (slabFullBufferCache.size >= 24) {
                  const oldest = slabFullBufferCache.keys().next().value;
                  if (oldest !== undefined) slabFullBufferCache.delete(oldest);
                }
                slabFullBufferCache.set(cleanRel, full);
                return full;
              })
              .finally(() => {
                slabFullInflight.delete(cleanRel);
              });
            slabFullInflight.set(cleanRel, p);
          } else {
            try {
              await resp.body?.cancel?.();
            } catch {}
          }
          const full = await p;
          return {
            start,
            end,
            bytes: full.subarray(start, end),
            bytesTransferred: countedHere ? full.byteLength : 0,
          };
        }
      } catch (err: unknown) {
        if ((err instanceof Error && err.name === "AbortError") || signal?.aborted) throw err;
      }
      return null;
    })
  );
}

export async function ensureFdeRouterLoaded(): Promise<Record<string, unknown> | null> {
  if (!appState.catalogObj?.fde_router) return null;
  if (!appState.fdeRouterObj) {
    const slabPath = appState.catalogObj?.fde_router_slab || "";
    const slabMaxBytes = Number(appState.catalogObj?.fde_router_slab_bytes || 0);
    if (slabPath && slabMaxBytes > 0) {
      const [routerJson, slabRanges] = await Promise.all([
        fetchJsonCached(appState.catalogObj.fde_router),
        loadVecSlabRanges(slabPath, [{ start: 0, end: slabMaxBytes }]).catch(() => null),
      ]);
      appState.fdeRouterObj = routerJson;
      const chunk = Array.isArray(slabRanges) ? slabRanges[0] : null;
      if (appState.fdeRouterObj && chunk?.bytes) {
        hydrateFdeRouterBinarySlab(appState.fdeRouterObj, chunk.bytes);
      }
    } else {
      appState.fdeRouterObj = await fetchJsonCached(appState.catalogObj.fde_router);
    }
  }
  if (appState.fdeRouterObj?.fde_slab && !appState.fdeRouterObj._slabVectors) {
    const slabLen = Number(appState.fdeRouterObj.fde_slab_bytes || 0);
    if (slabLen > 0) {
      const slabRanges = await loadVecSlabRanges(appState.fdeRouterObj.fde_slab, [{ start: 0, end: slabLen }]).catch(
        () => null
      );
      const chunk = Array.isArray(slabRanges) ? slabRanges[0] : null;
      if (chunk?.bytes) hydrateFdeRouterBinarySlab(appState.fdeRouterObj, chunk.bytes);
    }
  }
  return appState.fdeRouterObj;
}

export async function ensureSearchBootstrap(): Promise<void> {
  if (!appState.catalogObj) appState.catalogObj = await fetchJsonCached("_ai_bundles/idx/catalog.json");
  const generalShards = getGeneralShardList();
  await Promise.all([
    ...generalShards.filter(s => s?.idx_path && !shardCache[s.idx_path]).map(s => fetchJsonCached(s.idx_path)),
    ensureFdeRouterLoaded(),
  ]);
}

export function speakLocal(text: string, onEnd?: () => void, cancelPrev = true): void {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (onEnd) onEnd();
  };
  const clean = String(text || "").trim();
  if (!clean || !("speechSynthesis" in window)) {
    finish();
    return;
  }
  const guard = setTimeout(finish, Math.min(9000, Math.max(1600, clean.length * 75)));
  try {
    if (cancelPrev) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices() || [];
    const enIn = voices.find(v => /en[-_]IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
    if (enIn) u.voice = enIn;
    u.lang = enIn ? enIn.lang : "en-IN";
    u.rate = 1.06;
    u.onend = () => {
      clearTimeout(guard);
      finish();
    };
    u.onerror = () => {
      clearTimeout(guard);
      finish();
    };
    window.speechSynthesis.speak(u);
  } catch {
    clearTimeout(guard);
    finish();
  }
}

export function highlightTermsHtml(text: string, toks: string[]): string {
  const s = String(text || "");
  const cleanToks = (toks || []).filter(t => t.length >= 2).sort((a, b) => b.length - a.length);
  if (!cleanToks.length) return escapeHtml(s);
  const pat = cleanToks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(${pat})`, "gi");
  return s
    .split(re)
    .map((seg, i) => (i % 2 === 1 ? `<mark class="qhl">${escapeHtml(seg)}</mark>` : escapeHtml(seg)))
    .join("");
}

export function getMuveraTables(): ReturnType<typeof buildMuveraProjectionTables> {
  if (appState.muveraTables) return appState.muveraTables;
  appState.muveraTables = buildMuveraProjectionTables(appState.fdeRouterObj || {});
  return appState.muveraTables;
}

export interface FdeEncodableEntry {
  sf?: unknown;
  si?: unknown;
  sp_i?: unknown;
  fv?: number;
  b?: string;
  s?: number;
  _decoded?: Float32Array | number[] | unknown;
  [key: string]: unknown;
}

export function getDecodedFde(entry: FdeEncodableEntry | null | undefined): unknown {
  if (!entry) return null;
  if (!entry._decoded) {
    if (entry.sf || entry.si || entry.sp_i || Number.isInteger(entry.fv)) {
      entry._decoded = decodeSparseFde(entry);
    } else if (entry.b) {
      entry._decoded = decodeInt8B64(entry.b, entry.s ?? 1);
    }
  }
  return entry._decoded;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const ab = await blob.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(chunks.join(""));
}

export async function resizeImageToBase64(
  file: Blob,
  maxDim = 1024
): Promise<{ mime: string; b64: string }> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { mime: "image/jpeg", b64: dataUrl.split(",")[1] };
  } catch {
    return { mime: file.type || "image/jpeg", b64: await blobToBase64(file) };
  }
}
