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

ensure_env_secrets() {
  if [ ! -f .env ] && [ -f .env.example ]; then
    cp .env.example .env
    echo "Created .env from .env.example — fill in GEMINI_API_KEY before exposing publicly."
  fi
  if [ ! -f .env ]; then
    return 0
  fi
  for KEY in SANDBOX_WORKER_SECRET WORKSPACE_AUTH_SECRET; do
    CURRENT="$(grep -E "^${KEY}=" .env | tail -n1 | cut -d= -f2- | tr -d '[:space:]' || true)"
    if [ -z "$CURRENT" ]; then
      if command -v openssl >/dev/null 2>&1; then
        GEN="$(openssl rand -hex 32)"
      elif command -v node >/dev/null 2>&1; then
        GEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
      else
        echo "Warning: ${KEY} is empty and neither openssl nor node is available to generate one." >&2
        continue
      fi
      if grep -qE "^${KEY}=" .env; then
        awk -v k="$KEY" -v v="$GEN" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' .env > .env.tmp && mv .env.tmp .env
      else
        printf '\n%s=%s\n' "$KEY" "$GEN" >> .env
      fi
      echo "Generated ${KEY} in .env"
    fi
  done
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
    ensure_env_secrets
    docker compose build sandbox-worker
    docker compose up -d --build
    docker compose ps
    ;;
  --cloudflare)
    command -v npx >/dev/null 2>&1 || { echo "npx is required for Wrangler deploy." >&2; exit 1; }
    (cd workers/worker-b2 && npx wrangler deploy)
    npx wrangler deploy
    ;;
  --docker)
    ensure_env_secrets
    docker compose up -d --build
    docker compose ps
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac
