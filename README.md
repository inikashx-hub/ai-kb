# Threadbook (`ai-kb`)

Knowledge-base builder, multi-surface research workspace, MCP tooling server, and coding console.

## Repository Layout

- `src/research/` — Shared TypeScript core compiled to `web/research/` (`tsconfig.research.json`).
- `src/server/` — Server-side TypeScript modules compiled to `dist/` (`tsconfig.server.json`).
- `src/web/` — Browser frontend TypeScript modules compiled to `web/dist/` (`tsconfig.web.json`).
- `server.js` & `server-*.mjs` — Express runtime, edge/MCP bridges, coding session manager, and infra adapters.
- `lib/` — Extracted server helper modules (e.g., `lib/coding-worktree-helpers.mjs`, `lib/decisions.js`).
- `workers/worker-workspace/` — Cloudflare Worker + Durable Object runtime (`workers/worker-workspace/lib/share-html.mjs` for extracted share-page rendering).
- `web/` — Static site assets, `web/styles.css` (10-line manifest importing `web/styles/01..08-*.css`), `web/template.html` (source for `index.html`), `web/kb-template.html`, `web/lib/*.mjs` isomorphic cores, and compiled `web/dist/` + `web/research/` artifacts committed for GitHub Pages deployment (`.github/workflows/build-kb.yml` copies `web/` directly).
- `scripts/` — Dynamic build manifest (`manifest.mjs`), artifact/template/CSS/orphan checker (`verify-build.mjs`), JS/MJS/Python syntax checker (`check-syntax.mjs`), boundary/cycle checker (`check-boundaries.mjs`), quality baseline ratchet (`check-quality-ratchet.mjs`), and unified test runner (`run-tests.mjs`).
- `tests/`, `src/**/*.test.ts`, `scripts/**/*.test.ts`, `lib/**/*.test.mjs` — Node and Python test suites.
- `distill.py`, `precache.py`, `semantic.py`, `audio.py`, `build-kb.py`, `kb_parse.py`, `kb_build/`, `kb_semantic/`, `requirements.txt` — Python KB distillation, semantic clustering, audio, and static generation pipeline.
- `benchmarks/` — Audit and benchmark reports read/written by `scripts/audit-*.ts` and `scripts/bench-*.ts` (retained in place to preserve script paths).
- `_archive/` — Superseded transcript snapshots referenced by `chats/miscellaneous/AI Knowledge Bundle Index Retrieva l.md` (excluded from static assets and Docker contexts).
- Root deployment configs (`Dockerfile`, `Dockerfile.sandbox`, `docker-compose.yml`, `fly.toml`, `railway.toml`, `render.yaml`, `wrangler.toml`) + `deploy/bootstrap.sh` — Kept at repo root for platform auto-detection; `.assetsignore` prevents publishing server modules, internal tooling, archives, and non-browser configs via Cloudflare Workers assets.

## Commands

```bash
npm run dev      # Compile all 3 TS projects and start server.js on port 3000
npm run build    # Compile TS projects + run scripts/verify-build.mjs
npm run lint     # Type-check all 3 TS projects + syntax + boundaries + quality ratchet
npm test         # Run src/**/*.test.ts, scripts/**/*.test.ts, tests/**/*.test.mjs, lib/**/*.test.mjs, and tests/test_*.py
npm run procut   # Run bin/procut-prune.mjs
```

CI runs `npm run build`, `npm run lint`, and `npm test` on Node 22, Bun (`bun install --frozen-lockfile` when `bun.lock` is present), and Python 3.11 via `.github/workflows/ci.yml`.

## Architecture & Quality Guardrails

- **Build manifest & verification (`scripts/manifest.mjs`, `scripts/verify-build.mjs`)**: Dynamically discovers entrypoints, worker helpers, `lib/*.mjs`, Python targets, and static artifacts (including `web/kb-template.html`); checks CSS custom properties, `index.html` ↔ `web/template.html` parity, inline `kb-template.html` scripts, and orphaned compiled outputs (`--prune` removes stale `tsc` outputs).
- **Syntax checks (`scripts/check-syntax.mjs`)**: Verifies all JS/MJS runtime targets via `node --check` and all Python pipeline/test modules via `python -m py_compile`.
- **Boundary checks (`scripts/check-boundaries.mjs`)**: Enforces zero circular imports in `src/web`, `src/server`, `src/research`, and runtime `.mjs` modules (`server*.mjs`, `lib/`, `bin/`, `workers/`, `code/`); zero imports from compiled `web/research/` or `web/dist/` in `src/server`; and zero `node:*` imports in non-test `src/research`, `src/web`, or `web/lib` modules.
- **Quality ratchet (`scripts/check-quality-ratchet.mjs` + `.quality-baseline.json`)**: Prevents regressions in `anyCount`, `tsNoCheck`, `emptyCatch`, `silentReturnCatch`, `pyExceptPass`, `pyBareExcept`, `pySilentExcept`, `innerHtml`, `topSingletons`, `mutableTopSingletons`, and `globalThisMutations`. Lower `.quality-baseline.json` whenever counts drop.
- **TypeScript strictness**: All three `tsconfig.*.json` projects enforce `"strict": true`, `noImplicitReturns: true`, and `noFallthroughCasesInSwitch: true` (0 `// @ts-nocheck` production files remain).
- **Important packaging constraints**:
  - Keep `typescript` in `dependencies` (used at runtime by `code/repo-graph.mjs` and `server-coding.mjs`).
  - Keep `web/research/` and `web/dist/` tracked until `.github/workflows/build-kb.yml` runs a Node/`tsc` build prior to publishing GitHub Pages; `.gitattributes` marks generated outputs (`web/research/**`, `web/dist/**`, `dist/**`, `_ai_bundles/**`, `tracker/**`, `index.html`, `*.tsbuildinfo`, `*.map`) as `linguist-generated=true`.
  - `distill.py`'s `is_git_shallow()` treats single-commit orphan histories (`rev-list --count HEAD <= 1`) as shallow to preserve prior record timestamps alongside `.github/workflows/squash-history.yml`.

## Ongoing Maintenance Backlog

- Further decompose current largest single-file hubs:
  - Server/Worker runtimes: `server-edge.mjs`, `server-mcp.mjs`, `server-runs.mjs`, `server-browser.mjs`, `workers/worker-workspace/worker.mjs`, `src/server/services/chat-loop-tool-call.ts`, `src/server/services/chat-loop-managed-loop.ts`.
  - Shared/Web modules: `src/research/mcp/pyq-current-affairs.ts`, `src/research/data/search/pipeline.ts`, `src/web/features/tutor-coding.ts`, `src/research/agents/managed-agent-harness.ts`, `src/web/features/mcp-workbench/bind-events.ts`, `src/research/mcp/mcp-study-ui-store.ts`.
  - Python pipeline: `build-kb.py`, `distill.py`, `semantic.py`.
  - Stylesheets (already split from `web/styles.css`): largest remaining partials are `web/styles/01-base-and-studio.css` (1,336L) and `web/styles/02-projects-workspace.css` (1,042L).
- Continue reducing cross-boundary imports (`server*.mjs` → `web/lib/*`, `src/server/*` → `server-*.mjs`).
- Continue driving down metrics tracked in `.quality-baseline.json` (`anyCount`, `emptyCatch`, `silentReturnCatch`, `pySilentExcept`, `innerHtml`, `topSingletons`, `mutableTopSingletons`, `globalThisMutations`).
- Note: `src/web/features/mcp-workbench.ts` (20L) and `src/research/mcp/mcp-study-ui-bridge.ts` (123L) are already decomposed into facade modules; `src/server/services/chat-loop.ts` (1,447L) delegates heavy paths to `chat-loop-*.ts`.