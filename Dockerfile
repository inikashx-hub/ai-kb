# Production AI KB Workspace Container:
# Node.js 22 + Express + SQLite Worker Scheduler + Python 3 Sandbox + Headless Chromium
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PORT=3000 \
    AIKB_DATA_DIR=/data \
    AIKB_BROWSER_PROFILES_DIR=/data/browser-profiles \
    AIKB_BROWSER_PROFILE_PRUNE_DAYS=7 \
    AIKB_TAKEOVER_IDLE_TTL_MS=900000 \
    CHROME_BIN=/usr/bin/chromium \
    ENABLE_WORKER_SCHEDULER=1 \
    AIKB_SCHEDULER_INTERVAL_MS=20000

RUN apt-get update && apt-get install -y --no-install-recommends \
      bubblewrap \
      ca-certificates \
      chromium \
      curl \
      fonts-liberation \
      git \
      jq \
      python3 \
      python3-pip \
      python3-venv \
      ripgrep \
      tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY . .

RUN mkdir -p /data /data/workspaces /data/workspace-snapshots /data/browser-profiles \
    && chmod 700 /data/browser-profiles \
    && npm run build \
    && npm prune --omit=dev \
    && npm cache clean --force

EXPOSE 3000

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${PORT}/healthz || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
