# AI KB Two-Worker + KV + Backblaze B2 Edge Architecture

This directory holds the two standalone Cloudflare Workers that power the `AI KB — SBI PO 2027` study workspace:

1. **`workers/worker-b2/` (`ai-kb-b2` — Worker 2)**
   - Read-through KV cache (`KB_CACHE`) + Private Backblaze B2 S3 SigV4 proxy for public study bundles (`_ai_bundles/*`, `core/*`, `distilled/*`).
   - Authenticated (`VAULT_SECRET`) read/write vault for `workspace/artifacts/*`, `workspace/snapshots/*`, `workspace/briefs/*`, `workspace/audio-notes/*`, `workspace/notes.json`, `workspace/tracks.json`, and `workspace/state-backup.json`.
   - Public read-only / authenticated write support for `shares/<token>.json` (7-day KV TTL).
   - Write-through KV updates on `PUT` and immediate KV invalidation on `DELETE`.

2. **`workers/worker-workspace/` (`ai-kb` — Worker 1)**
   - SQLite-backed `WorkspaceDO` (Cloudflare Workers Free plan compatible) storing threads, pinned states, shared memory, jobs, reminders, notifications, and single-use WebSocket tickets.
   - Hibernatable WebSocket push (`/api/edge/ws-ticket` -> `/api/edge/ws?ticket=...`) for multi-tab/multi-device live sync and streaming worker chunks.
   - Background Gemini SSE jobs (`/api/project/jobs`, `/api/edge/jobs`) with multi-key rotation, Vertex Express (`AQ.*`) fallback, model cascade (`gemini-4-hydrogen` -> `3.8-flash` -> `3.6-flash` -> `3.5-flash-lite` -> `3.1-flash-lite`), `<kb-memory>`, `<kb-wait>`, and `[TRACK | ...]` vault persistence.
   - Durable Object Alarm reminders (`/api/edge/reminders`) and daily scheduled Cron brief + B2 snapshot (`30 0 * * *`, 06:00 IST).
   - XSS-safe, CSP-protected public share renderer at `GET /s/<token>` (and `?format=json`).
   - Static site passthrough via `ASSETS` or `PAGES_ORIGIN` (`https://inikashx-hub.github.io/ai-kb`).

---

## Setup & Deployment

Both `worker.mjs` files are self-contained single-file ESM modules with zero external npm dependencies, so you can deploy them either via **Wrangler CLI** or by pasting the file contents directly into the **Cloudflare Dashboard Worker Editor**.

### 1. Deploy Worker 2 (`ai-kb-b2`)

Edit `workers/worker-b2/wrangler.toml`:
- Set `B2_ENDPOINT`, `B2_BUCKET`, and your `KB_CACHE` KV namespace `id`.

Set secrets (never commit these):
```bash
cd workers/worker-b2
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APP_KEY
npx wrangler secret put VAULT_SECRET
npx wrangler deploy
```

### 2. Deploy Worker 1 (`ai-kb`)

Edit `workers/worker-workspace/wrangler.toml`:
- Verify `PAGES_ORIGIN`, `B2_VAULT_URL`, `ALLOWED_ORIGINS`, and the `[[services]]` binding (`B2_VAULT -> ai-kb-b2`).

Set secrets (using the **exact same `VAULT_SECRET`**):
```bash
cd workers/worker-workspace
npx wrangler secret put WORKSPACE_AUTH_SECRET
npx wrangler secret put VAULT_SECRET
npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy
```

Optional extra Gemini keys for higher parallel worker throughput:
- `GEMINI_API_KEY_1` .. `GEMINI_API_KEY_8` or comma/newline-separated `GEMINI_API_KEYS`.
