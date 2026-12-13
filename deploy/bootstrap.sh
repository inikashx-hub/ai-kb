#!/usr/bin/env bash
set -euo pipefail

MODE="${1:---docker}"

usage() {
  cat <<'EOF'
Usage: bash deploy/bootstrap.sh [--docker | --sandbox-image | --cloudflare | --check]

Modes:
  --docker          Build and start the full containerized stack via Docker Compose
  --sandbox-image   Also build the isolated sibling sandbox image (ai-kb-sandbox:latest)
  --cloudflare      Deploy Cloudflare Worker 2 (ai-kb-b2) and Worker 1 (ai-kb + Cron)
  --check           Verify Node, build, lint, tests, and local Chromium/Python readiness
EOF
}

case "$MODE" in
  --help|-h)
    usage
    exit 0
    ;;
  --check)
    npm run build
    npm run lint
    npm test
    ;;
  --sandbox-image)
    docker compose --profile sandbox build sandbox-image
    docker compose up -d --build
    ;;
  --cloudflare)
    command -v npx >/dev/null 2>&1 || { echo "npx is required for Wrangler deploy." >&2; exit 1; }
    (cd workers/worker-b2 && npx wrangler deploy)
    npx wrangler deploy
    ;;
  --docker)
    if [ ! -f .env ] && [ -f .env.example ]; then
      cp .env.example .env
      echo "Created .env from .env.example — fill in GEMINI_API_KEY and WORKSPACE_AUTH_SECRET before exposing publicly."
    fi
    docker compose up -d --build
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac
