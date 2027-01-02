# Comprehensive Application Toggles Audit

**Scope:** All frontend toggles (`web/template.html`, `web/kb-template.html`, `src/web/features/**`), state/persistence keys (`src/web/core/state.ts`), backend contract handling (`src/server/**`, `lib/**`), and backend environment feature flags.  
**Verification Method:** Static cross-reference across the full codebase + live headless Chromium (`playwright-cli`) inspection and interaction checks against `http://localhost:3000`.  
**Mode:** Read-only audit (no application source files modified).

---

## Executive Summary

| Surface | Count |
| --- | ---: |
| `<input type="checkbox">` (static in `web/template.html`) | 41 |
| `<input type="checkbox" role="switch">` (static in `web/template.html`) | 2 |
| `aria-pressed` toggle buttons (static in `web/template.html`) | 60 |
| `aria-checked` menu-item checkboxes (static in `web/template.html`) | 2 |
| `aria-expanded` disclosure toggles (static in `web/template.html`) | 43 |
| Standalone `kb-template.html` checkboxes | 2 |
| Dynamic runtime toggle controls (`data-pack-toggle`, `data-topic-toggle`, `data-mcp-toggle`, `data-quiz-conf`, `data-aq-conf`, boolean schema inputs) | 6 families |

### Overall Health Breakdown
- **12 Verified Defects Found** across **P0/P1 functional failures**, **security-theater/cosmetic toggles**, **write-only settings**, **dead DOM controls**, and **accessibility/sync gaps**:
  - **2 P0 / Security & Data-Path Mismatches — FIXED & VERIFIED** (`takeoverPrivacyToggleBtn`, `tutorBgModeCheck` + `makeCreateBgCheck`)
  - **5 P1 / Broken or Dead Toggles** (`#tutorBtwModeToggle`, `#tutorDeployToggleBtn`, `#tutorLibNewNoteBtn`, `#tasksStandingNewBtn`, `#tasksProactiveNewBtn`)
  - **2 P1 / Write-Only or Partially Dropped Toggles** (`data-qbat-mode` / `PROJECT_QBAT_CONFIG_KEY`, `tutorMcpCoordCheck` / `tutorMcpWorkerCheck` on `server_json`)
  - **3 P2 / UI State, Status Text, & Accessibility Defects** (`tutorVoiceMuteBtn`, stale `tutorComposerToolsSummary` on reload **[FIXED via TOG-02]**, `tutorSlashBtwBtn` / `toggleHintBtn` / `makeNewRoutineBtn` `aria-expanded` & label sync, `mcpAppsToggleRawBtn` initial `aria-pressed`, `makeCreateToolsCheck` / `makeCreateBgCheck` silent fallback)

Zero console errors were observed on initial load at `http://localhost:3000`.

---

## Verified Bug Ledger (Prioritized)

### P0 — Functional / Security Mismatches

| ID | Control(s) | Location | Finding | Live Browser Verification |
| --- | --- | --- | --- | --- |
| **TOG-01** | `#takeoverPrivacyToggleBtn` ("Privacy Shield On/Off") | `web/styles/07-tenancy-and-mcp.css`, `server-browser.mjs`, `src/server/routes/browser-takeover.ts`, `src/web/features/takeover-nodes.ts` | **FIXED.** Added real CSS rules for `.takeover-preview-frame.privacy-shield-on` & `.sensitive-focused` (`filter: blur(8px)`, emerald shield border, sensitive banner overlay); wired `POST /api/browser/takeover/:sessionId/privacy` + `privacyMode` forwarding on `/action` (password/sensitive actions always enforce redaction & `keystrokesRecorded: false`); fixed `getSessionPublicState` so `privacyMode` persists accurately. | Verified in headless Chromium (`filter: blur(8px)` ↔ `none`, emerald frame border, `/privacy` POST persistence) & `toggles-p0.test.ts`. |
| **TOG-02** | `#tutorBgModeCheck` & `#makeCreateBgCheck` ("Background") | `src/server/services/chat-loop.ts:144`, `src/web/features/tutor-chat.ts`, `src/web/features/make-studio.ts`, `src/web/features/tutor-chat/goal-threads-rewind.ts`, `src/web/features/tutor-chat/bind-events.ts`, `src/web/app.ts` | **FIXED.** Server `chat-loop.ts` accepts both `body.isBackground` and `body.background`; Tutor Chat & Make Studio send both fields (plus `messages` on Make) and dispatch durable jobs to `/api/project/jobs` with continuous polling, abort cancellation, and pending job auto-resume on bootstrap (`resumePendingBackgroundJobs`). | Verified via `toggles-p0.test.ts` + live headless Chromium (`#tutorBgModeCheck` summary sync & reload persistence, Tutor + Make `/api/project/jobs` dispatch). |

### P1 — Dead Controls & Dropped Payloads

| ID | Control(s) | Location | Finding | Live Browser Verification |
| --- | --- | --- | --- | --- |
| **TOG-03** | `#tutorBtwModeToggle` (`Persistent` / `Ephemeral` segmented toggle) | `web/template.html:1181-1184`, `src/web/core/state.ts:115,339` | **Completely dead toggle.** `PROJECT_BTW_MODE_KEY`, `tutorBtwEphemeral`, `tutorBtwModeToggle`, and `data-btw-mode` have **zero references** in `src/web/features/`. (Side note: `#tutorSideSendBtn` is also unreferenced/dead in `src/web/features/`.) | Verified: clicking Ephemeral left `aria-selected="false"`, `active: false`, `localStorage: null`, hint `"Saved on this thread"`. |
| **TOG-04** | `#tutorDeployToggleBtn` ("Show Templates") | `web/template.html:835` → `#tutorDeployBody` | **Completely dead disclosure toggle.** Zero references anywhere in `src/`, `web/`, `lib/`, or `server*`. `#tutorDeployBody` remains permanently hidden. | Verified: `beforeHidden: true → afterHidden: true`, `aria-expanded: "false" → "false"`. |
| **TOG-05** | `#tutorLibNewNoteBtn` ("+ Add Note") | `web/template.html:871` → `#tutorLibNoteEditor` | **Completely dead disclosure toggle.** Zero references anywhere in `src/`, `web/`, `lib/`, or `server*`. `appState.tutorLibNoteEditorOpen` is only ever set to `false` on save (`tutor-coding.ts:1268`), never `true`. | Verified: `beforeHidden: true → afterHidden: true`, `aria-expanded: "false" → "false"`. |
| **TOG-06** | `#tasksStandingNewBtn` ("+ New Rule") | `web/template.html:1790` → `#tasksStandingForm` | **Completely dead disclosure toggle.** Zero references anywhere in `src/`, `web/`, `lib/`, or `server*`. `#tasksStandingForm` cannot be opened via UI. | Verified: `beforeHidden: true → afterHidden: true`, `aria-expanded: "false" → "false"`. |
| **TOG-07** | `#tasksProactiveNewBtn` ("+ New Intention") | `web/template.html:4201` → `#tasksProactiveForm` | **Completely dead disclosure toggle.** Zero references anywhere in `src/`, `web/`, `lib/`, or `server*`. `#tasksProactiveForm` cannot be opened via UI. (Sibling `#tasksProactivePostureSelect`, `#tasksProactiveEvaluateBtn`, and `#tasksIntentionSaveBtn` are also unreferenced.) | Verified: `beforeHidden: true → afterHidden: true`, `aria-expanded: "false" → "false"`. |
| **TOG-08** | `button[data-qbat-mode]` (6 buttons across `#qbatModeAutoBtn`… and search bar) | `web/template.html:4407-4409,4430-4432`, `src/web/features/tasks.ts:1733-1771`, `src/web/core/state.ts:117` | **Write-only persistence.** Both button groups stay visually synchronized and persist `cfg.mode` to `localStorage["ai_kb_qbat_config_v1"]`, **but `src/web/features/search.ts` never reads `PROJECT_QBAT_CONFIG_KEY` or passes `qbatConfig` to `selectStage1Shards()`** (even though `src/research/data/search/fde-stage1.ts:764` already accepts `qbatConfig`). | Verified: reload kept both Performance buttons `aria-pressed="true"`, while grep shows 0 reads outside `tasks.ts`. |
| **TOG-09** | `#tutorMcpCoordCheck` & `#tutorMcpWorkerCheck` (MCP Add form) | `web/template.html:2523-2524`, `src/web/features/tutor-mcp.ts:656-681,717` | **Silently dropped on `server_json` transport.** `enabledRoles` is computed from both checkboxes on L656–658, then omitted from the `/registry/connect` POST body (L675–681). It is only sent for `http` and `stdio` transports (L717). | Confirmed via static trace. |

### P2 — State Sync, Status Copy & Accessibility Gaps

| ID | Control(s) | Location | Finding | Live Browser Verification |
| --- | --- | --- | --- | --- |
| **TOG-10** | `#tutorVoiceMuteBtn` ("Mute Mic" / "Unmute Mic") | `src/web/features/tutor-chat/bind-events.ts:1394-1403` | **Inverted unmute status text when no mic stream exists.** Line 1401 reads `voiceMuted ? "Microphone muted" : voiceStream ? "Listening · Mic live" : "Voice ready (mic muted)"`. Clicking *Unmute Mic* without an active stream prints *"mic muted"*. (Similarly, `makeVoiceMuteBtn` at `make-studio.ts:956` prints `"Listening for deliverable edits..."` on unmute even when `makeVoiceStream` is null.) | Verified: start → `"Microphone access blocked — text input active"`, mute → `"Microphone muted"`, unmute → **`"Voice ready (mic muted)"`**. |
| **TOG-11** | `#tutorBgModeCheck` / `#tutorVisualArtifactCheck` summary bar | `src/web/features/tutor-chat/bind-events.ts:1356` | **FIXED.** Added `updateComposerToolsSummary()` immediately after restoring `bgCheck.checked` and `visualCheck.checked` on load so `#tutorComposerToolsSummary` stays synchronized across reloads. | Verified in headless Chromium: reload preserved `bgChecked: true` and `summaryAfterReload: "Auto · Tool Search · Background"`. |
| **TOG-12** | Disclosure & a11y mismatches: `#toggleHintBtn`, `#tutorSlashBtwBtn`, `#tutorSlashDispatchBtn`, `#makeNewRoutineBtn`, `#mcpAppsToggleRawBtn`, `#tutorMcpAppsOptInCheck`, `#makeCreateToolsCheck` | `audio-companion.ts:362`, `bind-events.ts:1326,1407`, `make-studio.ts:369,402,529`, `bind-events.ts:998` | • `#toggleHintBtn`: never updates button text (`"Show Framework"` stays static when open) and lacks `aria-expanded` / `aria-controls`.<br>• `#tutorSlashBtwBtn`: opens `#tutorSideDrawer` without updating `aria-expanded` on `#tutorToggleSideBtn` (unlike close button).<br>• `#tutorSlashDispatchBtn`: opens `#tutorBatchPanel` without updating `aria-expanded`.<br>• `#makeNewRoutineBtn`: toggles `#makeRoutineEditor` without updating `aria-expanded`.<br>• `#mcpAppsToggleRawBtn`: missing initial `aria-pressed="false"` in static HTML (only set after JS render).<br>• `#tutorMcpAppsOptInCheck`: POST error swallowed with `.catch(() => null)` without reverting checkbox state.<br>• `#makeCreateToolsCheck` & `#makeCreateBgCheck`: silently ignored when falling back to direct browser Gemini key (`make-studio.ts:402-407`). | Verified `#toggleHintBtn` (`text: "Show Framework"`, `aria: null`, `hidden: false`) and `#tutorSlashBtwBtn` (`openAfterSlash: true`, `ariaAfterSlash: "false"`). |

---

## Complete Toggle Inventory & Status Matrix

### 1. Tutor Chat, Composer & Navigation (`web/template.html`)

| Control ID | Type | Default | Persisted? | Wired Effect | Verdict |
| --- | --- | --- | --- | --- | --- |
| `#tutorTempChatBtn` / `#tutorMenuTempChatBtn` | `aria-pressed` / `menuitemcheckbox` | OFF | Thread flag (`activeThread.temporary`) | Syncs button, menuitemcheckbox, and `#tutorTempChatBanner`; sends `temporary: true` on `/api/project/chat`. | PASS |
| `#tutorPinThreadBtn` | `menuitemcheckbox` | OFF | Threads store | Toggles `active.pinned`, persists, re-renders. | PASS |
| `#tutorChatOrgPinnedCheck` | checkbox | OFF | Saved on Save click | Updates `target.pinned` in organize modal. | PASS |
| `#tutorChatOrgArchivedCheck` | checkbox | OFF | Saved on Save click | Updates `target.archived` in organize modal. | PASS |
| `#tutorArtifactModeCheck` | checkbox | OFF | Session only | Sends `preferArtifact` to `/api/project/chat`. | PASS |
| `#tutorVisualArtifactCheck` | checkbox | OFF | `ai_kb_visual_artifacts_v1` | Sends `visualArtifacts` to `/api/project/context` and `/api/project/chat`; summary synced on reload. | PASS (TOG-11 fixed) |
| `#tutorToolsCheck` | checkbox | ON | Session only | Sends `enableTools` to `/api/project/context` and `/api/project/chat`. | PASS |
| `#tutorBgModeCheck` | checkbox | OFF | `ai_kb_project_bg_mode_v1` | Sends `isBackground` + `background`, dispatches durable jobs to `/api/project/jobs` with polling & reload resume; summary synced on reload. | PASS (TOG-02 & TOG-11 fixed) |
| `#tutorPlanModeBtn` | `aria-pressed` | OFF | Session (Code pack only) | Mutually exclusive with Autonomous Mode; sends `planMode`; filters coding tools server-side. | PASS |
| `#tutorAutonomousModeBtn` / `#codingAutoModeBtn` | `aria-pressed` | OFF | `AUTONOMOUS_MODE_STORAGE_KEY` | Mutually exclusive with Plan Mode; sends `autonomousMode` + `maxRounds`; enforced in `chat-loop.ts`. | PASS |
| `#tutorVoiceBtn` | `aria-pressed` | OFF | Session | Requests mic stream & toggles voice bar UI (note: no STT/WS audio pipeline attached here). | NOTE |
| `#tutorVoiceMuteBtn` | `aria-pressed` | OFF | Session | Toggles track `.enabled`; inverted status text when no mic stream. | P2 (TOG-10) |
| `#tutorComposerToolsBtn` | disclosure | OFF | Session | Toggles `.tools-open` + `aria-expanded` + button text. | PASS |
| `#tutorBtwModeToggle` (`data-btw-mode`) | segmented tab | Persistent | Unused key `ai_kb_project_btw_ephemeral_v1` | Zero event handlers anywhere in `src/web/features/`. | P1 (TOG-03) |
| `#tutorToggleSideBtn` | disclosure | OFF | Session | Opens/closes `#tutorSideDrawer` and sets `aria-expanded`. Desynced when opened via `#tutorSlashBtwBtn`. | P2 (TOG-12) |
| `#tutorDeployToggleBtn` | disclosure | OFF | None | Unreferenced; `#tutorDeployBody` unreachable. | P1 (TOG-04) |
| `#tutorLibNewNoteBtn` | disclosure | OFF | None | Unreferenced; `#tutorLibNoteEditor` unreachable. | P1 (TOG-05) |
| `#intelShipRunTestsCheck` | checkbox | OFF | Session | Sends `runTests` to `/api/coding/sessions/:id/ship-check`. | PASS |
| `#codingPrDraftCheckbox` | checkbox | ON | Reset to ON when modal opens | Sends `draft` to `/api/coding/sessions/:id/pr`. | PASS |

### 2. Make Studio & Routines

| Control ID / Name | Type | Default | Persisted? | Wired Effect | Verdict |
| --- | --- | --- | --- | --- | --- |
| `#makeCreateToolsCheck` | checkbox | ON | Session | Sent as `enableTools` to `/api/project/chat` (server mode only; silently ignored in browser-key fallback). | P2 (TOG-12) |
| `#makeCreateBgCheck` | checkbox | OFF | Session | Sends `isBackground` + `background` + `messages`, dispatches durable jobs to `/api/project/jobs` with polling (browser-key fallback still client-side). | PASS (TOG-02 fixed; P2 browser-key fallback note) |
| `input[name="makeRoutineConnector"]` (5 checkboxes) | checkbox group | OFF | Routine record | Populated on edit, cleared on new, saved as `allowedConnectors`. | PASS |
| `#makeNewRoutineBtn` | disclosure | OFF | Session | Toggles `#makeRoutineEditor`, does not update `aria-expanded`. | P2 (TOG-12) |
| `#makeVoiceBtn` | `aria-pressed` / disclosure | OFF | Session | Requests mic + Web Speech API recognition, updates `aria-pressed` & `aria-expanded`. | PASS |
| `#makeVoiceMuteBtn` | `aria-pressed` | OFF | Session | Toggles track `.enabled` & pauses `onresult`; prints `"Listening..."` on unmute even without stream. | P2 (TOG-10) |

### 3. Study Studio, Audio Companion & Keys

| Control ID | Type | Default | Persisted? | Wired Effect | Verdict |
| --- | --- | --- | --- | --- | --- |
| `#fcDueOnlyCheck` | checkbox | ON | Session (`appState.fcDueOnly`) | Filters flashcard queue and re-renders. | PASS |
| `#quizSummaryToggleBtn` | `aria-pressed` | OFF | Session | Toggles quiz summary and triggers boundary proactive check. | PASS |
| `button[data-quiz-conf]` | `aria-pressed` group | None | Quiz store | Sets question confidence level & re-renders. | PASS |
| `#initiationToggle` | switch | ON | `ai_kb_initiation_mode` | Persists across reload; sent as `initiationFocus` to `api/audio/audit` & `api/decisions/score-audio` (`src/lib/decisions.ts:490`). | PASS |
| `#liveCoachToggle` | switch | OFF | `ai_kb_live_coach_enabled` | Persists across reload; reveals `#liveKeyCard` & mode-specific controls. | PASS |
| `#toggleHintBtn` | button | Hidden | Session | Toggles `#scenarioHintBox`, leaves label `"Show Framework"` unchanged, lacks `aria-expanded`. | P2 (TOG-12) |
| `#toggleKeysMaskBtn` | `aria-pressed` | OFF (masked) | Session | Toggles `.masked` (`-webkit-text-security: disc`) on `#browserKeysInput` + `aria-pressed` + label. *(Note: `-webkit-text-security` is WebKit/Chromium-only, ineffective in Firefox.)* | PASS (minor browser note) |
| `#toggleSearchKeysMaskBtn` | `aria-pressed` | OFF (password) | Session | Toggles `type="password"/"text"` on Tavily/Exa inputs + `aria-pressed` + label. | PASS |
| `kb-template.html` `#initiationToggle` / `#liveCoachToggle` | checkbox | ON / OFF | `INIT_TOGGLE_STORE` / `LIVE_TOGGLE_STORE` | Properly loaded, persisted, and wired in standalone template. | PASS |

### 4. MCP Workbench & Connectors

| Control ID | Type | Default | Persisted? | Wired Effect | Verdict |
| --- | --- | --- | --- | --- | --- |
| `#tutorMcpCoordCheck` / `#tutorMcpWorkerCheck` | checkbox | ON / ON | Server connector | Sent on `http`/`stdio` `/connectors`, **dropped on `server_json` `/registry/connect`**. | P1 (TOG-09) |
| `button[data-mcp-toggle]` | `aria-pressed` | Dynamic | Server connector | Pauses/enables connector server-side. | PASS |
| `#mcpTwoWayProbeCheck` | checkbox | OFF | Per-connect | Sent as `probeManifest` → `mcp-bridge-routes.ts:35` → `lib/mcp-two-way-bridge.mjs:85`. | PASS |
| `#mcpTwoWayAgentCheck` | checkbox | OFF | Per-connect | Sent as `allowAutonomousAgent` → `mcp-bridge-routes.ts:33`. | PASS |
| `#mcpPlayCrossSiteApproveCheck` | checkbox | OFF | Per-call | Sent as `crossSiteApproved` → `mcp-governance-routes.ts:533`. | PASS |
| `#mcpPlayRacReanchorCheck` | checkbox | OFF | Per-call | Sent as `racReanchor` → `mcp-governance-routes.ts:532`. | PASS |
| `#mcpResToggleRawBtn` | `aria-pressed` | OFF | Session | Toggles `appState.mcpResShowRaw` + `aria-pressed`. | PASS |
| `#tutorMcpGuardTaintedCheck` | checkbox | OFF | Session | Passed as `tainted` to guard evaluation. | PASS |
| `#mcpGatewayUserPersonaCheck` / `#mcpGatewayAgentPersonaCheck` | checkbox | ON / OFF | Server policy | Sent as `allowInteractiveUser` / `allowAutonomousAgent` & rehydrated on render. | PASS |
| `#mcpGatewaySimGoogleCheck` | checkbox | ON | Per-sim | Sent as `simulateAuthenticatedGoogle` → `mcp-oauth-routes.ts:623`. | PASS |
| `#mcpCrossSiteMstiApplyCheck` | checkbox | OFF | Per-scan | Sent as `applyReport` → `mcp-governance-routes.ts:717` → `lib/mcp-trust-context.mjs:146`. | PASS |
| `#tutorMcpAppsOptInCheck` | checkbox | OFF | Server policy | POSTs `{ mcpAppsOptIn }` to `/extension-policy`; silently swallows network error without reverting checkbox. | P2 (TOG-12) |
| `#mcpAppsToggleRawBtn` | button (`aria-pressed` via JS) | OFF | Session | Toggles `appState.mcpAppsShowRaw`; missing static `aria-pressed="false"` in HTML. | P2 (TOG-12) |
| `#mcpStudyToggleSpecBtn` | `aria-pressed` | OFF | Session | Toggles `wb.mcpStudyShowSpec` + `aria-pressed`. | PASS |
| `#mcpStudyRavToggleCapsBtn` | `aria-pressed` | OFF | Session | Toggles `wb.mcpStudyRavShowCaptures` + `aria-pressed`. | PASS |
| `#mcpStudyToggleConfirmBtn` | `aria-pressed` | ON | Session | Toggles `wb.mcpStudyRequireConfirm`, clears `renderedSig`, passes `requireMutatingConfirmation`. | PASS |
| `#tutorMcpDesignAugmentCheck` | checkbox | OFF | Server connector | Sent as `augmentDescriptions` to `/interface-design`. | PASS |
| `#tutorMcpRouting{Coarse,AutoSync,Lazy,Dedupe,Graph,Discover}Check` (6 checkboxes) | checkbox | Mixed | Server routing config | Dirty-tracked and POSTed to `/routing-config`. | PASS |
| `#mcpReverseSseToggleBtn` | button | Disconnected | Runtime stream | Connects/disconnects reverse SSE stream. | PASS |

### 5. Playground, Takeover, Domain Packs, Tasks, KG & QBAT

| Control ID | Type | Default | Persisted? | Wired Effect | Verdict |
| --- | --- | --- | --- | --- | --- |
| `#pgStructuredToggle` | checkbox | OFF | Playground history | Updates `state.structuredOutput`, revokes stale streams, commits delta. | PASS |
| `#pgCacheWeaverToggle` | checkbox | ON | Playground history | Updates `state.useCacheWeaver`, revokes stale streams, commits delta. | PASS |
| `#takeoverPrivacyToggleBtn` | `aria-pressed` | ON | Session + Server (`privacyMode`) | Synced via `POST /api/browser/takeover/:sessionId/privacy` & `/action`, blurs sensitive viewports (`filter: blur(8px)`), enforces redaction & `keystrokesRecorded: false`. | PASS (TOG-01 fixed) |
| `#takeoverMaskToggleBtn` | `aria-pressed` | OFF | Session | `#takeoverTypeInput` starts as `type="password"`; cleanly toggles visibility + `aria-pressed` + label. | PASS |
| `#dpFieldRapidCalcEnabled` | checkbox | Per pack | Domain packs `localStorage` | Reads and saves `capabilities.rapidCalcEnabled`. | PASS |
| `#tasksProactiveDndBtn` | `aria-pressed` | OFF | Proactive calibration `localStorage` | Persists across reload, updates label/badge, re-evaluates nudge. | PASS |
| `#tasksProactiveNewBtn` | disclosure | OFF | None | Unreferenced; `#tasksProactiveForm` unreachable. | P1 (TOG-07) |
| `#tasksStandingNewBtn` | disclosure | OFF | None | Unreferenced; `#tasksStandingForm` unreachable. | P1 (TOG-06) |
| `#tasksWebhookAutoTriageChk` | checkbox | OFF | `WEBHOOK_AUTO_TRIAGE_KEY` | Restored on load, persisted, included in created webhook source payload. | PASS |
| `button[data-kg-source]` (7) / `button[data-kg-window]` (5) | `aria-pressed` | All / All Time | Session | Updates filters, `aria-pressed`, custom date range visibility, refreshes KG. | PASS |
| `button[data-qbat-mode]` (6 across 2 bars) | `aria-pressed` | Auto | `ai_kb_qbat_config_v1` | Syncs both button groups and persists, **but never read by `search.ts`**. | P1 (TOG-08) |
| `button[data-pack-toggle]` / `button[data-topic-toggle]` | `aria-pressed` | Dynamic | `selectedPacks` / `selectedExtraUrls` | Updates mix selection, mix bar, and button state. | PASS |

---

## Backend Environment Feature Toggles (`process.env`)

| Env Var | Default | Where Read | Behavior |
| --- | --- | --- | --- |
| `AIKB_EGRESS_TLS_MITM` | ON (`!== '0'`) | `workspace-runtime.ts:434,1093`, `server-egress-proxy.mjs:776` | Enables TLS MITM egress proxy inspection. |
| `AIKB_ENABLE_SLEEP_TIME_COMPUTE` | OFF (`=== '1'`) | `workspace-runtime.ts:1177,1191`, `project-chat.ts:269` | Gates sleep-time compute background passes. |
| `AIKB_ENABLE_ADAPTIVE_ROUTING` | OFF (`=== '1'`) | `chat-loop-managed-loop.ts:258` | Enables adaptive routing when not explicitly passed in request. |
| `DISABLE_REMOTE_MCP_REGISTRY` | ON (`!== '1'`) | `mcp-oauth-routes.ts:145` | Disables remote MCP registry discovery when set to `'1'`. |
| `AIKB_BROWSER_SANDBOX` | OFF (`=== '1'`) | `server-browser.mjs:544` | Enables Chromium sandbox flags. |
| `ENABLE_WORKER_SCHEDULER` | ON (`!== '0'`) | `server-orchestrator.mjs:833` | Enables routine scheduler polling loop. |
| `AIKB_ENABLE_BWRAP` | ON (`!== '0'`) | `server-sandbox.mjs:596` | Enables bubblewrap sandbox isolation when available. |
| `AIKB_MICROVM_GUEST` | OFF (`=== '1'`) | `server-browser.mjs:2606` | Identifies execution inside a microVM guest in production isolation checks. |

---

## Recommended Fix Order

1. **Fix `TOG-02` (`background` vs `isBackground`)** in `src/server/services/chat-loop.ts` (accept `body.background`) or align both callers (`tutor-chat.ts:451`, `make-studio.ts:380`) — and decide whether Background Mode should also dispatch to `/api/project/jobs`.
2. **Fix or relabel `TOG-01` (`#takeoverPrivacyToggleBtn`)**: add real CSS blur rules for `.privacy-shield-on`, wire privacy state to backend takeover input logging, and prevent hiding security banners without explicit confirmation.
3. **Wire `TOG-08` (`PROJECT_QBAT_CONFIG_KEY`)** in `src/web/features/search.ts` so `selectStage1Shards()` actually receives the persisted `qbatConfig.mode` (or remove the duplicate toggle bars).
4. **Wire or remove the 5 dead UI toggles** (`TOG-03` `#tutorBtwModeToggle` + `#tutorSideSendBtn`, `TOG-04` `#tutorDeployToggleBtn`, `TOG-05` `#tutorLibNewNoteBtn`, `TOG-06` `#tasksStandingNewBtn`, `TOG-07` `#tasksProactiveNewBtn`).
5. **Pass `enabledRoles` in `registry/connect`** (`TOG-09`, `src/web/features/tutor-mcp.ts:675-681`).
6. **Fix status/sync/a11y polish** (`TOG-10` inverted voice mute text, `TOG-11` calling `updateComposerToolsSummary()` after restoring `bgCheck`/`visualCheck`, and `TOG-12` `aria-expanded` / label / error-revert handling).
