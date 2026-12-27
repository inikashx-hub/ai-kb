/**
 * Pure containerized cloud deployment & runtime path resolution module.
 * Generates 1-click deployment templates (Docker Compose, Render, Fly.io, Railway,
 * Cloudflare Workers) and summarizes sandbox + Chromium + Worker scheduler readiness.
 */

export interface DeployTargetPlatform {
  id: string;
  label: string;
  fileName: string;
  quickCommand: string;
  summary: string;
}

export interface DeployRequiredSecret {
  key: string;
  label: string;
  required: boolean;
  purpose: string;
}

export interface DeployDataPaths {
  dataDir: string;
  sqlitePath: string;
  mcpJsonPath: string;
  workspacesDir: string;
  snapshotsDir: string;
  browserProfilesDir: string;
}

export const DEPLOY_TARGET_PLATFORMS: DeployTargetPlatform[] = [
  {
    id: 'docker_compose',
    label: 'Docker Compose',
    fileName: 'docker-compose.yml',
    quickCommand: 'docker compose up -d --build',
    summary: 'Full stack container with Headless Chromium, Python/Node sandbox, sibling Docker support, and SQLite Worker scheduler on persistent /data volume.',
  },
  {
    id: 'render',
    label: 'Render',
    fileName: 'render.yaml',
    quickCommand: 'Push repo -> Render Blueprint auto-provisions /data disk + /healthz',
    summary: '1-click Docker Blueprint with persistent SSD disk at /data, Chromium pre-installed, and background routine scheduler.',
  },
  {
    id: 'fly_io',
    label: 'Fly.io',
    fileName: 'fly.toml',
    quickCommand: 'fly launch --copy-config && fly volumes create aikb_data --size 10 && fly deploy',
    summary: 'Always-on 1GB container VM with /data volume, /healthz HTTP checks, Chromium, and live routine scheduling.',
  },
  {
    id: 'cloudflare_workers',
    label: 'Cloudflare Workers',
    fileName: 'wrangler.toml',
    quickCommand: 'bash deploy/bootstrap.sh --cloudflare',
    summary: 'Edge Worker 1 + Worker 2 Vault with Durable Objects, Hibernatable WebSockets, and daily 06:00 IST Cron trigger.',
  },
];

export const DEPLOY_REQUIRED_SECRETS: DeployRequiredSecret[] = [
  { key: 'GEMINI_API_KEY', label: 'Gemini API Key', required: true, purpose: 'AI Coordinator, parallel workers & background runs' },
  { key: 'WORKSPACE_AUTH_SECRET', label: 'Workspace Auth Secret', required: true, purpose: 'Protects Edge sync, scheduled runs & Companion node leases' },
  { key: 'MCP_ENCRYPTION_SECRET', label: 'MCP Vault Secret', required: false, purpose: 'AES-256-GCM encryption key for OAuth & MCP connector tokens' },
  { key: 'SESSION_SIGNING_SECRET', label: 'Session Signing Secret', required: false, purpose: 'HMAC key for browser session cookies' },
  { key: 'APP_URL', label: 'Public App URL', required: false, purpose: 'Exact origin used for Slack/Notion/GitHub/Linear OAuth callbacks' },
  { key: 'SANDBOX_WORKER_URL', label: 'MicroVM Sandbox Worker URL', required: false, purpose: 'Dedicated HTTP/WS gVisor or Firecracker worker isolating tenant code, Chromium, and stdio MCP' },
  { key: 'SANDBOX_WORKER_SECRET', label: 'Sandbox Worker Secret', required: false, purpose: 'HMAC/Bearer secret authenticating control-plane calls to sandbox-worker' },
];

function trimSlash(val = ''): string {
  const s = String(val || '').trim();
  if (s === '/') return '/';
  return s.replace(/\/+$/, '');
}

function joinPosixOrNative(base = '', ...parts: string[]): string {
  const rawBase = String(base || '').trim();
  const cleanBase = rawBase === '/' ? '/' : rawBase.replace(/[\\/]+$/, '');
  const sep = cleanBase.includes('\\') && !cleanBase.includes('/') ? '\\' : '/';
  const suffix = parts
    .map(p => String(p || '').replace(/^[\\/]+|[\\/]+$/g, ''))
    .filter(Boolean)
    .join(sep);
  if (!cleanBase) return suffix;
  if (cleanBase === '/') return suffix ? `/${suffix}` : '/';
  return suffix ? `${cleanBase}${sep}${suffix}` : cleanBase;
}

export function resolveDeployDataPaths({
  rootDir = '',
  env = {},
}: {
  rootDir?: string;
  env?: Record<string, string | undefined>;
} = {}): DeployDataPaths {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const explicitDataDir = String(sourceEnv.AIKB_DATA_DIR || '').trim();
  const rawRoot = String(rootDir || '').trim();
  const baseRoot = rawRoot === '/' ? '/' : trimSlash(rawRoot) || '.';
  const dataDir = explicitDataDir
    ? trimSlash(explicitDataDir)
    : joinPosixOrNative(baseRoot, '.data');

  const sqlitePath = String(sourceEnv.AIKB_SQLITE_PATH || '').trim()
    || joinPosixOrNative(dataDir, 'workspace-local.sqlite');
  const mcpJsonPath = String(sourceEnv.MCP_STORE_PATH || '').trim()
    || joinPosixOrNative(dataDir, 'mcp-connectors.json');
  const workspacesDir = String(sourceEnv.AIKB_SANDBOX_WORKSPACES_DIR || '').trim()
    || joinPosixOrNative(dataDir, 'workspaces');
  const snapshotsDir = String(sourceEnv.AIKB_SANDBOX_SNAPSHOTS_DIR || '').trim()
    || joinPosixOrNative(dataDir, 'workspace-snapshots');
  const browserProfilesDir = String(sourceEnv.AIKB_BROWSER_PROFILES_DIR || '').trim()
    || (explicitDataDir ? joinPosixOrNative(dataDir, 'browser-profiles') : '');

  return {
    dataDir,
    sqlitePath,
    mcpJsonPath,
    workspacesDir,
    snapshotsDir,
    browserProfilesDir,
  };
}

export function resolveSchedulerConfig(env: Record<string, string | undefined> = {}): {
  enabled: boolean;
  pollIntervalMs: number;
} {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const rawToggle = String(sourceEnv.ENABLE_WORKER_SCHEDULER ?? '1').trim().toLowerCase();
  const enabled = !['0', 'false', 'no', 'off'].includes(rawToggle);
  const rawInterval = Number(sourceEnv.AIKB_SCHEDULER_INTERVAL_MS || 20000);
  const pollIntervalMs = Number.isFinite(rawInterval)
    ? Math.max(5000, Math.min(300_000, Math.trunc(rawInterval)))
    : 20_000;
  return { enabled, pollIntervalMs };
}

export function buildRuntimeReadinessSummary({
  browserCap = {},
  browserPool = null,
  browserIsolation = null,
  sandboxReady = true,
  dockerImage = '',
  sandboxIsolation = null,
  egressTlsMitmEnabled = undefined,
  schedulerEnabled = true,
  schedulerPollMs = 20000,
  dataDir = '.data',
  dataDirWritable = true,
  env = {},
}: {
  browserCap?: Record<string, any>;
  browserPool?: Record<string, any> | null;
  browserIsolation?: Record<string, any> | null;
  sandboxReady?: boolean;
  dockerImage?: string;
  sandboxIsolation?: Record<string, any> | null;
  egressTlsMitmEnabled?: boolean;
  schedulerEnabled?: boolean;
  schedulerPollMs?: number;
  dataDir?: string;
  dataDirWritable?: boolean;
  env?: Record<string, any>;
} = {}) {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const browserRunner = String(browserCap?.browserRunner || 'http-fallback');
  const chromiumReady = browserRunner === 'playwright' || browserRunner === 'remote-chromium' || Boolean(browserIsolation?.microVmBrowserReady);
  const safeNonNegInt = (val: unknown) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  };
  const normalizedPool = browserPool && typeof browserPool === 'object'
    ? {
        warmCount: safeNonNegInt(browserPool.warmCount),
        totalReuses: safeNonNegInt(browserPool.totalReuses),
        totalLaunches: safeNonNegInt(browserPool.totalLaunches),
        idleTtlMs: safeNonNegInt(browserPool.idleTtlMs),
      }
    : null;
  const hasGemini = Boolean(
    String(sourceEnv.GEMINI_API_KEY || '').trim() ||
    String(sourceEnv.GEMINI_API_KEYS || '').trim() ||
    String(sourceEnv.GEMINI_API_KEY_1 || '').trim()
  );

  const secretsChecklist = DEPLOY_REQUIRED_SECRETS.map(item => {
    const configured = item.key === 'GEMINI_API_KEY'
      ? hasGemini
      : Boolean(String(sourceEnv[item.key] || '').trim());
    return {
      ...item,
      configured,
    };
  });

  const isProd = String(sourceEnv.NODE_ENV || '').trim().toLowerCase() === 'production';
  const workerUrlConfigured = Boolean(String(sourceEnv.SANDBOX_WORKER_URL || sandboxIsolation?.workerUrl || '').trim());
  const isoTier = String(
    sandboxIsolation?.isolationTier ||
    (workerUrlConfigured
      ? 'microvm_gvisor'
      : dockerImage
        ? 'docker_persistent'
        : 'isolation_blocked')
  );
  const sandboxMode = isoTier === 'microvm_firecracker'
    ? 'microvm_firecracker'
    : isoTier === 'microvm_gvisor' || isoTier === 'microvm_worker_unprobed'
      ? 'microvm_gvisor'
      : isoTier === 'docker_persistent' || dockerImage
        ? 'docker_sibling'
        : isoTier === 'linux_bwrap'
          ? 'bwrap_namespace'
          : isoTier === 'dev_opt_in' || isoTier === 'unisolated_dev'
            ? 'dev_opt_in'
            : 'isolation_blocked';

  const hasPostgres = Boolean(String(sourceEnv.DATABASE_URL || sourceEnv.POSTGRES_URL || '').trim());
  const hasRedis = Boolean(String(sourceEnv.REDIS_URL || '').trim());
  const hasObjectStorage = Boolean(
    String(sourceEnv.S3_BUCKET || sourceEnv.B2_BUCKET || sourceEnv.KB_B2_BASE_URL || '').trim()
  );
  const hasFirebaseAuth = Boolean(
    String(sourceEnv.FIREBASE_PROJECT_ID || sourceEnv.FIREBASE_API_KEY || '').trim()
  );
  const tlsMitm = typeof egressTlsMitmEnabled === 'boolean'
    ? egressTlsMitmEnabled
    : String(sourceEnv.AIKB_EGRESS_TLS_MITM ?? '1').trim() !== '0';

  const browserIsolationMode = String(
    browserIsolation?.browserIsolationMode ||
    (sandboxIsolation?.microVmWorkerAvailable
      ? 'microvm_per_tenant'
      : isProd
        ? 'isolation_blocked'
        : chromiumReady ? 'shared_pool_dev' : 'http_fallback')
  );
  const sharedBrowserPoolDisabled = Boolean(
    browserIsolation?.sharedPoolDisabled ?? (sandboxIsolation?.microVmWorkerAvailable || isProd)
  );

  const requireIsolation = typeof sandboxIsolation?.requireIsolation === 'boolean' ? sandboxIsolation.requireIsolation : true;
  const isolationHealthy = !isProd || !requireIsolation || isoTier !== 'isolation_blocked';
  const requiredSecretsConfigured = secretsChecklist.filter(s => s.required).every(s => s.configured);

  return {
    ok: Boolean(sandboxReady && dataDirWritable && isolationHealthy),
    degraded: Boolean(!requiredSecretsConfigured || !isolationHealthy || browserRunner === 'http-fallback'),
    requiredSecretsConfigured,
    chromiumReady,
    browserWarm: Boolean(normalizedPool && normalizedPool.warmCount > 0),
    browserPool: normalizedPool,
    browserRunner,
    browserIsolationMode,
    sharedBrowserPoolDisabled,
    microVmBrowserReady: Boolean(browserIsolation?.microVmBrowserReady),
    chromePath: String(browserCap?.executablePath || ''),
    profilesPersistent: Boolean(String(sourceEnv.AIKB_BROWSER_PROFILES_DIR || sourceEnv.AIKB_DATA_DIR || '').trim()),
    companionOptional: true,
    sandboxReady: Boolean(sandboxReady),
    sandboxMode,
    isolationTier: isoTier,
    microVmWorkerAvailable: Boolean(sandboxIsolation?.microVmWorkerAvailable),
    microVmDriver: String(sandboxIsolation?.microVmDriver || 'none'),
    kvmAvailable: Boolean(sandboxIsolation?.kvmAvailable),
    runscAvailable: Boolean(sandboxIsolation?.runscAvailable),
    dockerAvailable: Boolean(sandboxIsolation?.dockerAvailable),
    bwrapAvailable: Boolean(sandboxIsolation?.bwrapAvailable),
    requireIsolation,
    allowUnisolatedDev: Boolean(sandboxIsolation?.allowUnisolatedDev),
    egressTlsMitmEnabled: tlsMitm,
    defaultNetworkPolicy: String(sandboxIsolation?.defaultNetworkPolicy || 'offline'),
    snapshotFormat: String(sandboxIsolation?.snapshotFormat || 'tar.gz'),
    dockerImage: String(dockerImage || ''),
    workerSchedulerActive: Boolean(schedulerEnabled),
    schedulerPollMs: Number.isFinite(Number(schedulerPollMs)) && Number(schedulerPollMs) > 0
      ? Math.max(5000, Math.min(300_000, Math.trunc(Number(schedulerPollMs))))
      : 20_000,
    dataDir: String(dataDir || '.data'),
    dataDirWritable: Boolean(dataDirWritable),
    distributedTopology: {
      postgresConfigured: hasPostgres,
      redisConfigured: hasRedis,
      objectStorageConfigured: hasObjectStorage,
      firebaseAuthConfigured: hasFirebaseAuth,
      multiTenantEnabled: true,
    },
    secretsChecklist,
    configuredSecretsCount: secretsChecklist.filter(s => s.configured).length,
    totalSecretsCount: secretsChecklist.length,
  };
}

export function buildDeploymentTemplates({
  port = 3000,
  dataDir = '/data',
  appUrl = '',
}: {
  port?: number;
  dataDir?: string;
  appUrl?: string;
} = {}) {
  const rawPort = Number(port);
  const cleanPort = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? Math.trunc(rawPort) : 3000;
  const sanitizeTemplateScalar = (val: string) => trimSlash(String(val || '').replace(/[\r\n\x00-\x1f"'`\\]/g, ''));
  const cleanDataDir = sanitizeTemplateScalar(dataDir) || '/data';
  const cleanUrl = sanitizeTemplateScalar(appUrl) || `http://localhost:${cleanPort}`;

  const dockerComposeYaml = [
    'services:',
    '  ai-kb:',
    '    build:',
    '      context: .',
    '      dockerfile: Dockerfile',
    `    ports:`,
    `      - "\${PORT:-${cleanPort}}:${cleanPort}"`,
    '    shm_size: "1gb"',
    '    init: true',
    '    restart: unless-stopped',
    '    environment:',
    `      PORT: ${cleanPort}`,
    `      APP_URL: \${APP_URL:-${cleanUrl}}`,
    `      AIKB_DATA_DIR: ${cleanDataDir}`,
    `      AIKB_BROWSER_PROFILES_DIR: ${cleanDataDir}/browser-profiles`,
    '      CHROME_BIN: /usr/bin/chromium',
    '      ENABLE_WORKER_SCHEDULER: "1"',
    '      GEMINI_API_KEY: ${GEMINI_API_KEY:-}',
    '      WORKSPACE_AUTH_SECRET: ${WORKSPACE_AUTH_SECRET:-}',
    '      MCP_ENCRYPTION_SECRET: ${MCP_ENCRYPTION_SECRET:-}',
    '      SESSION_SIGNING_SECRET: ${SESSION_SIGNING_SECRET:-}',
    '      SANDBOX_WORKER_URL: ${SANDBOX_WORKER_URL:-}',
    '      SANDBOX_WORKER_SECRET: ${SANDBOX_WORKER_SECRET:-}',
    '      DATABASE_URL: ${DATABASE_URL:-}',
    '      REDIS_URL: ${REDIS_URL:-}',
    '      FIREBASE_PROJECT_ID: ${FIREBASE_PROJECT_ID:-}',
    '    volumes:',
    `      - aikb_data:${cleanDataDir}`,
    '    healthcheck:',
    `      test: ["CMD", "curl", "-fsS", "http://127.0.0.1:${cleanPort}/healthz"]`,
    '      interval: 30s',
    '      timeout: 5s',
    '      retries: 3',
    'volumes:',
    '  aikb_data:',
  ].join('\n');

  const renderYaml = [
    'services:',
    '  - type: web',
    '    name: ai-kb',
    '    runtime: docker',
    '    dockerfilePath: ./Dockerfile',
    '    plan: starter',
    '    healthCheckPath: /healthz',
    '    disk:',
    '      name: aikb-data',
    `      mountPath: ${cleanDataDir}`,
    '      sizeGB: 10',
    '    envVars:',
    `      - key: PORT\n        value: "${cleanPort}"`,
    `      - key: AIKB_DATA_DIR\n        value: "${cleanDataDir}"`,
    `      - key: AIKB_BROWSER_PROFILES_DIR\n        value: "${cleanDataDir}/browser-profiles"`,
    '      - key: CHROME_BIN\n        value: "/usr/bin/chromium"',
    '      - key: ENABLE_WORKER_SCHEDULER\n        value: "1"',
    '      - key: GEMINI_API_KEY\n        sync: false',
    '      - key: WORKSPACE_AUTH_SECRET\n        generateValue: true',
    '      - key: MCP_ENCRYPTION_SECRET\n        generateValue: true',
    '      - key: SANDBOX_WORKER_URL\n        sync: false',
    '      - key: SANDBOX_WORKER_SECRET\n        sync: false',
    '      - key: SESSION_SIGNING_SECRET\n        generateValue: true',
  ].join('\n');

  const flyToml = [
    'app = "ai-kb"',
    'primary_region = "sin"',
    '',
    '[build]',
    '  dockerfile = "Dockerfile"',
    '',
    '[env]',
    `  PORT = "${cleanPort}"`,
    `  AIKB_DATA_DIR = "${cleanDataDir}"`,
    `  AIKB_BROWSER_PROFILES_DIR = "${cleanDataDir}/browser-profiles"`,
    '  CHROME_BIN = "/usr/bin/chromium"',
    '  ENABLE_WORKER_SCHEDULER = "1"',
    '',
    '[[mounts]]',
    '  source = "aikb_data"',
    `  destination = "${cleanDataDir}"`,
    '',
    '[http_service]',
    `  internal_port = ${cleanPort}`,
    '  force_https = true',
    '  auto_stop_machines = "off"',
    '  min_machines_running = 1',
    '',
    '[[http_service.checks]]',
    '  interval = "30s"',
    '  timeout = "5s"',
    '  method = "GET"',
    '  path = "/healthz"',
    '',
    '[[vm]]',
    '  memory = "1gb"',
    '  cpu_kind = "shared"',
    '  cpus = 1',
  ].join('\n');

  const cloudflareScript = [
    '# Deploy Worker 2 (B2 Vault) + Worker 1 (WorkspaceDO + Cron Scheduler)',
    'cd workers/worker-b2 && npx wrangler deploy',
    'cd ../.. && npx wrangler deploy',
    '# Optional: launch self-hosted Docker Chromium + Sandbox alongside Worker 1:',
    'docker compose --profile sandbox up -d --build',
  ].join('\n');

  return {
    docker_compose: {
      ...DEPLOY_TARGET_PLATFORMS[0],
      content: dockerComposeYaml,
    },
    render: {
      ...DEPLOY_TARGET_PLATFORMS[1],
      content: renderYaml,
    },
    fly_io: {
      ...DEPLOY_TARGET_PLATFORMS[2],
      content: flyToml,
    },
    cloudflare_workers: {
      ...DEPLOY_TARGET_PLATFORMS[3],
      content: cloudflareScript,
    },
  };
}
