# ai-kb

Knowledge-base builder, multi-surface research workspace, MCP tooling server, and coding console.

## Repository Layout

- `src/research/` — Shared TypeScript core compiled to `web/research/` (`tsconfig.research.json`).
- `src/server/` — Server-side TypeScript modules compiled to `dist/` (`tsconfig.server.json`).
- `src/web/` — Browser frontend TypeScript modules compiled to `web/dist/` (`tsconfig.web.json`).
- `server.js` & `server-*.mjs` — Express runtime, edge/MCP bridges, coding session manager, and infra adapters.
- `lib/` — Extracted server helper modules (e.g., `lib/coding-worktree-helpers.mjs`, `lib/decisions.js`).
- `workers/worker-workspace/` — Cloudflare Worker + Durable Object runtime (`workers/worker-workspace/lib/share-html.mjs` for extracted share-page rendering).
- `web/` — Static site assets, `web/styles.css`, `web/lib/*.mjs` isomorphic cores, and compiled `web/dist/` + `web/research/` artifacts committed for GitHub Pages deployment (`.github/workflows/build-kb.yml` copies `web/` directly).
- `scripts/` — Dynamic build manifest (`manifest.mjs`), artifact/CSS token checker (`verify-build.mjs`), syntax checker (`check-syntax.mjs`), boundary/cycle checker (`check-boundaries.mjs`), quality baseline ratchet (`check-quality-ratchet.mjs`), and test runner (`run-tests.mjs`).
- `tests/` & `src/**/*.test.ts` — Node test runner suites.
- `distill.py`, `build-kb.py`, `requirements.txt` — Python KB distillation and static generation pipeline.

## Commands

```bash
npm run dev      # Compile all 3 TS projects and start server.js on port 3000
npm run build    # Compile TS projects + run scripts/verify-build.mjs
npm run lint     # Type-check all 3 TS projects + syntax + boundaries + quality ratchet
npm test         # Discover and run all src/**/*.test.ts, tests/**/*.test.mjs, lib/**/*.test.mjs
npm run procut   # Run bin/procut-prune.mjs
```

CI runs `npm run build`, `npm run lint`, and `npm test` on Node 22 via `.github/workflows/ci.yml`.

## Architecture & Quality Guardrails

- **Build manifest (`scripts/manifest.mjs`)**: Dynamically discovers entrypoints, worker helpers, `lib/*.mjs`, and static artifacts instead of hardcoded lists.
- **Boundary checks (`scripts/check-boundaries.mjs`)**: Enforces zero circular imports in `src/web`, `src/server`, and `src/research`; zero imports from compiled `web/research/` or `web/dist/` in `src/server`; and zero `node:*` imports in non-test `src/research`, `src/web`, or `web/lib` modules.
- **Quality ratchet (`scripts/check-quality-ratchet.mjs` + `.quality-baseline.json`)**: Prevents regressions in TypeScript `any` annotations, empty `catch {}` blocks, `.innerHTML =` writes, and top-level `Map`/`Set` singletons. Lower `.quality-baseline.json` whenever counts drop.
- **TypeScript strictness**: All three `tsconfig.*.json` projects enforce `"strict": true`, `noImplicitReturns: true`, and `noFallthroughCasesInSwitch: true`.
- **Important packaging constraints**:
  - Keep `typescript` in `dependencies` (used at runtime by `code/repo-graph.mjs` and `server-coding.mjs`).
  - Keep `web/research/` and `web/dist/` tracked until `.github/workflows/build-kb.yml` runs a Node/`tsc` build prior to publishing GitHub Pages.
  - `distill.py`'s `is_git_shallow()` treats single-commit orphan histories (`rev-list --count HEAD <= 1`) as shallow to preserve prior record timestamps alongside `.github/workflows/squash-history.yml`.

## Ongoing Maintenance Backlog

- Further decompose large single-file hubs (`src/server/services/chat-loop.ts`, `server-edge.mjs`, `server-mcp.mjs`, `server-coding.mjs`, `workers/worker-workspace/worker.mjs`, `build-kb.py`, `web/styles.css`).
- Continue reducing cross-boundary imports (`server*.mjs` → `web/lib/*`, `src/server/*` → `server-*.mjs`).
- Continue driving down metrics tracked in `.quality-baseline.json` (`anyCount`, `emptyCatch`, `innerHtml`, `topSingletons`).