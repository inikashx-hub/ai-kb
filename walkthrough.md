# Project Feature Comprehensive Audit

## Security Summary

### Reviewed Files
- `src/research/studio/project-core.ts`
- `src/research/studio/project-helpers.ts`
- `src/research/studio/project/artifacts-memory.ts`
- `src/research/studio/project/chat-attachments.ts`
- `src/research/studio/project/library-edge.ts`
- `src/research/studio/project/retrieval-grounding.ts`
- `src/research/studio/project/routing-tools.ts`
- `src/research/studio/project/thread-dag.ts`
- `src/research/studio/project/threads-synthesis.ts`
- `src/server/routes/edge-relay.ts`
- `src/server/routes/health-deploy.ts`
- `src/server/routes/project-chat.ts`
- `src/server/routes/search-pack.ts`
- `server-orchestrator.mjs`
- `server-mcp.mjs`
- `server-kb-tools.mjs`
- `src/web/features/tutor-chat.ts`
- `src/web/features/tutor-coding.ts`
- `src/web/features/tutor-edge.ts`
- `src/web/features/tutor-storage.ts`
- `src/web/features/keys.ts`

### Issues Resolved

| Severity | Area | Issue | Resolution |
| --- | --- | --- | --- |
| Critical | `src/server/routes/edge-relay.ts`, `src/research/studio/project/library-edge.ts` | `POST /api/edge-relay` lacked member auth and same-origin checks, accepted any `*.workers.dev` host, did not reject percent-encoded path traversal, and mirrored arbitrary upstream `Content-Type` headers (allowing HTML/script rendering on the app origin). | Added member tenant auth and same-origin verification, enforced an HTTPS origin allowlist (`AIKB_EDGE_RELAY_ALLOWED_ORIGINS` defaulting to `https://ai-kb.inikashx.workers.dev`), rejected encoded traversal/backslashes/null bytes in `validateEdgeRelayTargetUrl`, restricted response `Content-Type` to JSON/SSE/plain text, and added `X-Content-Type-Options: nosniff`. |
| High | `src/server/routes/search-pack.ts` | `POST /api/project/grep` allowed clients to supply an arbitrary `policy` object that could override `tenantId`. | Locked `policy.tenantId` and `policy.workspaceId` server-side to the authenticated tenant's workspace ID after spreading any remaining client fields. |
| High | `src/server/routes/search-pack.ts`, `src/server/routes/project-chat.ts` | Several KB tool calls (`get_weak_radar_and_clusters`, `read_topic_mastery`, `read_pack_section`) omitted `workspaceId` from tool context. | Passed the authenticated tenant's `workspaceId` to every `executeServerKbTool` invocation across search, pack, and dispatch routes. |
| High | `server-mcp.mjs`, `src/server/routes/project-chat.ts`, `server-orchestrator.mjs` | Tool approval resume/resolve routes consumed pending approvals before checking workspace ownership, authorization, or API key availability, creating a transient denial/steal race window on failed requests. | Added non-destructive `peekPendingApproval` / `peekPendingApprovalAsync` helpers, verified authorization and key availability before consuming atomically, and returned clean `409`/`503` responses if state expired or keys were missing. |
| Medium | `src/research/studio/project/artifacts-memory.ts` | `buildSandboxedArtifactSrcdoc` used string replacement (`<head$1>...`) susceptible to `$&`/`$'`/`$$` corruption from artifact content, `ARTIFACT_SANDBOX_CSP` omitted `base-uri 'none'`, and `resolveQuarantinedMemoryEntry` silently approved entries even when endorsement failed. | Switched to replacer callbacks, added `base-uri 'none';` to `ARTIFACT_SANDBOX_CSP`, and made `resolveQuarantinedMemoryEntry` fail closed with `ok: false` when endorsement verification fails. |
| Medium | `src/research/studio/project/chat-attachments.ts` | Secret-style files (`.env`, `.env.*`, `.pem`, `.key`, `credentials.json`) could be attached, extension-matched image/audio files accepted spoofed MIME types such as `text/html`, and closing `</attached_file>` tags inside attached text could break prompt framing. | Explicitly blocked secret/key filenames regardless of declared MIME type, removed `'env'` from `TEXT_EXTENSIONS`, restricted image/audio MIME normalization to valid image/audio types, and neutralized angle brackets and `</attached_file>` tags in attachment envelopes. |
| Medium | `src/server/routes/health-deploy.ts`, `src/web/features/keys.ts` | `GET /api/project/health` exposed internal runtime details (`dataDir`, `replicaId`, `keyCount`, `dockerAvailable`, `bwrapAvailable`, `sandboxMode`, `isolationTier`, `workspaceId`) to unauthenticated callers. | Gated internal diagnostics and `keyCount` behind authenticated sessions while returning safe public readiness fields for initial startup. Updated the UI status badge to omit key counts when unavailable. |
| Medium | `src/server/routes/search-pack.ts` | `POST /api/project/embed` accepted `image/svg+xml` via an overly broad regex and lacked a base64 size cap. | Restricted photo MIME types to JPEG, PNG, WebP, GIF, HEIC, and HEIF and capped base64 payloads at 12 MB. |
| Medium | `src/web/features/tutor-storage.ts` | `edgeRelayAwareFetch` automatically injected session bearer headers into cross-origin relay payloads. | Stopped auto-attaching `edgeAuthHeaders()` on cross-origin destination headers while still sending same-origin auth to `/api/edge-relay`. |
| Low | `server-orchestrator.mjs` | `POST /api/project/jobs` and `/cancel` lacked same-origin checks, `resolve-tool` forwarded raw `body.args` instead of `effectiveResolvedArgs`, and `GET /api/project/jobs/:jobId/stream` ran unguarded async polling intervals. | Added `verifyExpressSameOrigin` checks, passed `effectiveResolvedArgs` to `executeJobAsync`, and guarded the SSE poll loop with an in-flight flag. |

### Safeguards Verified
- `mountSandboxedSrcdocIframe` (`src/web/features/tutor-coding.ts`) renders artifacts with `sandbox="allow-scripts"` (no `allow-same-origin`), `referrerpolicy="no-referrer"`, verifies `ev.source === iframe.contentWindow`, and validates bridge messages with a per-mount nonce.
- Inspected `innerHTML` sinks in `tutor-chat.ts`, `tutor-coding.ts`, `tutor-mcp.ts`, and `tutor-storage.ts`; dynamic text and error values checked were passed through `escapeHtml(...)` or safe static class mappings.
- Dependency audit (`bun audit`) reported zero known vulnerabilities across 187 installed packages.
- Functional project fixes also applied:
  - Cloud sync key alignment (`memory` -> `projectMemory`) and valid failure status (`waiting`) in `tutor-edge.ts`.
  - Background job terminal status matching (`done`/`error`) and `resumePendingBackgroundJobs` field lookup in `tutor-chat.ts`.
  - Resumable job status preservation (`paused_browser_takeover`, `paused_resumable`) and stale `pendingApproval` cleanup in `thread-dag.ts`.
  - Running thread detection (`bgJobId`/`bgJobStatus`) and Hashrope stats property alignment (`subtreeHash`, `byteLength`, `dedupedBytes`, `sharedPrefixTurns`) in `tutor-storage.ts`.
  - Validated `goal` before recording quota usage in `/api/project/dispatch` and counted `m.parts` text in `/api/project/compact`.

### Remaining Items Flagged for Follow-Up
- **Edge Relay Configuration**: Set `AIKB_EDGE_RELAY_ALLOWED_ORIGINS` if deploying against a custom Cloudflare Worker hostname other than `https://ai-kb.inikashx.workers.dev`.
- **Session Token Storage**: `WORKSPACE_TOKEN_CACHE_KEY` remains cached in `localStorage` (`tutor-storage.ts` / `tutor-edge.ts`); migrating to httpOnly cookies alone is recommended if stronger script-isolation guarantees are desired.
- **Cloud Sync Merge Semantics**: `mergeCloudAndLocalWorkspaceState` (`library-edge.ts`) still uses additive-only merges for notes/outbox/followups, prioritizes node count over `updatedAt` for threads, and keeps `status` in the `memoryEntries` dedupe key (which can resurface deleted items or conflicting memory states).
- **Pre-Existing Dead Code & Test Failures**:
  - `src/research/studio/project/context-artifacts.ts` (1,515 lines) has zero imports in the codebase.
  - 6 baseline test failures outside the project feature patches remain (`granularity-entropy.test.ts`, `hipporag-ppr.test.ts`, `bm25fScore` delta assertion, `runHybridSearchPipeline` RM3 `TypeError`, `web-search-mcp.test.ts`, `playground-drive-bridge.test.ts`). The hybrid search RM3 failure affects project search quality and should be prioritized next.
- **Minor UI Observation**: Clicking the Hashrope button renders the 4 stat cards stacked vertically above the workspace instead of as a compact horizontal grid popover, and composer option buttons wrap across 3 rows at 1440px.

---

## PoC Verification

Each resolved vulnerability was re-verified via live HTTP requests and/or unit assertions after rebuilding and restarting the server:

1. **Edge Relay Auth, Allowlist & Path Traversal (`POST /api/edge-relay`)**
   - Sent same-origin request targeting `https://attacker.workers.dev/api/edge/state` -> returned `400` (`Destination origin is not on the configured Edge relay allowlist.`).
   - Sent same-origin request targeting `https://ai-kb.inikashx.workers.dev/api/edge/%2e%2e/secret` -> returned `400` (`Encoded path traversal or invalid characters are not allowed.`).
   - Sent cross-origin request (`Origin: https://evil.example`) targeting the allowed Worker -> returned `403` (`Cross-site edge relay rejected.`).
2. **Unauthenticated Health Exposure (`GET /api/project/health`)**
   - Requested `/api/project/health` without authentication -> verified none of `dataDir`, `replicaId`, `keyCount`, `dockerAvailable`, `bwrapAvailable`, `sandboxMode`, `isolationTier`, or `workspaceId` appear in the JSON payload.
   - Verified in headless Chromium that the UI header displays `Server AI ready` with no key count leaked and zero console errors.
3. **Cross-Site Job Creation Rejection (`POST /api/project/jobs`)**
   - Sent cross-origin request (`Origin: https://evil.example`) -> returned `403` (`Cross-site request rejected.`).
4. **Embed Photo MIME Validation (`POST /api/project/embed`)**
   - Sent same-origin request with `mime: "image/svg+xml"` -> verified rejection (HTTP `400`) after running final check below.
5. **Dispatch Quota Validation (`POST /api/project/dispatch`)**
   - Sent same-origin request with whitespace-only `goal` -> verified rejection (HTTP `400`) before quota recording.
6. **Artifact Sandbox & Dollar-Replacement Safety (`buildSandboxedArtifactSrcdoc`, `ARTIFACT_SANDBOX_CSP`)**
   - Confirmed `ARTIFACT_SANDBOX_CSP` includes `base-uri 'none'` and titles containing `$&`, `$'`, and `$$` do not corrupt `<head>` tag injection.
7. **Chat Attachment Secret Blocking, MIME Normalization & Framing (`chat-attachments.ts`)**
   - Confirmed `.env` (even declared as `text/plain`), `.env.local`, and `.pem`/`.key` filenames are rejected.
   - Confirmed `evil.png` tagged as `text/html` normalizes to `image/png`.
   - Confirmed `</attached_file>` inside text payloads is replaced with `[attached_file_tag]` and `<`/`>`/`"` in filenames are sanitized.
8. **Resumable Job Schema & Hashrope UI (`thread-dag.ts`, `tutor-storage.ts`)**
   - Confirmed `ensureThreadSchema` preserves `paused_browser_takeover` and `paused_resumable` with thread status `waiting`.
   - Verified live in headless Chromium that Hashrope popover displays `Shared Prefix: 0 turns` instead of `0 nodes` and all 59 + 9 project unit tests pass.
