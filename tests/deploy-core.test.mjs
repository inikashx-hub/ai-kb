import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEPLOY_TARGET_PLATFORMS,
  DEPLOY_REQUIRED_SECRETS,
  resolveDeployDataPaths,
  resolveSchedulerConfig,
  buildRuntimeReadinessSummary,
  buildDeploymentTemplates,
} from '../web/lib/deploy-core.mjs';
import { createLocalEdgeRouter } from '../server-edge.mjs';
import { createMcpRegistry } from '../server-mcp.mjs';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';

const REPO_ROOT = process.cwd();

test('deploy-core: resolveDeployDataPaths defaults to .data and routes everything under AIKB_DATA_DIR when set', () => {
  const def = resolveDeployDataPaths({ rootDir: '/srv/app', env: {} });
  assert.equal(def.dataDir, '/srv/app/.data');
  assert.equal(def.sqlitePath, '/srv/app/.data/workspace-local.sqlite');
  assert.equal(def.mcpJsonPath, '/srv/app/.data/mcp-connectors.json');
  assert.equal(def.workspacesDir, '/srv/app/.data/workspaces');
  assert.equal(def.snapshotsDir, '/srv/app/.data/workspace-snapshots');
  assert.equal(def.browserProfilesDir, '');

  const cloud = resolveDeployDataPaths({
    rootDir: '/app',
    env: { AIKB_DATA_DIR: '/data/' },
  });
  assert.equal(cloud.dataDir, '/data');
  assert.equal(cloud.sqlitePath, '/data/workspace-local.sqlite');
  assert.equal(cloud.mcpJsonPath, '/data/mcp-connectors.json');
  assert.equal(cloud.workspacesDir, '/data/workspaces');
  assert.equal(cloud.snapshotsDir, '/data/workspace-snapshots');
  assert.equal(cloud.browserProfilesDir, '/data/browser-profiles');

  const custom = resolveDeployDataPaths({
    rootDir: '/app',
    env: {
      AIKB_DATA_DIR: '/data',
      AIKB_BROWSER_PROFILES_DIR: '/mnt/profiles',
      MCP_STORE_PATH: '/mnt/secrets/mcp.json',
    },
  });
  assert.equal(custom.browserProfilesDir, '/mnt/profiles');
  assert.equal(custom.mcpJsonPath, '/mnt/secrets/mcp.json');
});

test('deploy-core: resolveSchedulerConfig toggles and clamps polling interval', () => {
  const d = resolveSchedulerConfig({});
  assert.deepEqual(d, { enabled: true, pollIntervalMs: 20_000 });

  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: '0' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'false' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'off' }).enabled, false);
  assert.equal(resolveSchedulerConfig({ ENABLE_WORKER_SCHEDULER: 'true', AIKB_SCHEDULER_INTERVAL_MS: '500' }).pollIntervalMs, 5000);
  assert.equal(resolveSchedulerConfig({ AIKB_SCHEDULER_INTERVAL_MS: '999999' }).pollIntervalMs, 300_000);
});

test('deploy-core: buildRuntimeReadinessSummary computes status without ever leaking secret values', () => {
  const rawSecret = 'AIzaSuperSecretValueShouldNeverAppear';
  const rawAuth = 'very-secret-workspace-token-999';
  const summary = buildRuntimeReadinessSummary({
    browserCap: { browserRunner: 'playwright', executablePath: '/usr/bin/chromium' },
    sandboxReady: true,
    dockerImage: 'aikb-sandbox:latest',
    schedulerEnabled: true,
    schedulerPollMs: 15_000,
    dataDir: '/data',
    dataDirWritable: true,
    env: {
      GEMINI_API_KEY: rawSecret,
      WORKSPACE_AUTH_SECRET: rawAuth,
      APP_URL: 'https://kb.example.com',
    },
  });

  assert.equal(summary.ok, true);
  assert.equal(summary.chromiumReady, true);
  assert.equal(summary.sandboxMode, 'docker_sibling');
  assert.equal(summary.dockerImage, 'aikb-sandbox:latest');
  assert.equal(summary.workerSchedulerActive, true);
  assert.equal(summary.configuredSecretsCount, 3);
  assert.equal(summary.totalSecretsCount, DEPLOY_REQUIRED_SECRETS.length);

  const json = JSON.stringify(summary);
  assert.equal(json.includes(rawSecret), false);
  assert.equal(json.includes(rawAuth), false);
});

test('deploy-core: buildDeploymentTemplates generates configs for all supported platforms', () => {
  const templates = buildDeploymentTemplates({
    port: 3000,
    dataDir: '/data',
    appUrl: 'https://aikb.example.com',
  });

  for (const p of DEPLOY_TARGET_PLATFORMS) {
    const t = templates[p.id];
    assert.ok(t, `Missing template for ${p.id}`);
    assert.ok(t.quickCommand.length > 5);
    assert.ok(t.content.length > 20);
  }
  assert.match(templates.docker_compose.content, /\/healthz/);
  assert.match(templates.docker_compose.content, /aikb_data:\/data/);
  assert.match(templates.docker_compose.content, /CHROME_BIN: \/usr\/bin\/chromium/);
  assert.match(templates.render.content, /healthCheckPath: \/healthz/);
  assert.match(templates.fly_io.content, /min_machines_running = 1/);
  assert.match(templates.cloudflare_workers.content, /wrangler deploy/);
});

test('container & cloud blueprint files exist on disk with healthcheck, Chromium, sandbox, and /data settings', () => {
  const requiredFiles = [
    'Dockerfile',
    'Dockerfile.sandbox',
    '.dockerignore',
    'docker-compose.yml',
    'render.yaml',
    'fly.toml',
    'railway.toml',
    'deploy/bootstrap.sh',
  ];
  for (const rel of requiredFiles) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), true, `Missing ${rel}`);
  }

  const dockerfile = fs.readFileSync(path.join(REPO_ROOT, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /chromium/);
  assert.match(dockerfile, /tini/);
  assert.match(dockerfile, /CHROME_BIN=\/usr\/bin\/chromium/);
  assert.match(dockerfile, /AIKB_DATA_DIR=\/data/);
  assert.match(dockerfile, /ENABLE_WORKER_SCHEDULER=1/);
  assert.match(dockerfile, /HEALTHCHECK/);
  assert.match(dockerfile, /\/healthz/);

  const compose = fs.readFileSync(path.join(REPO_ROOT, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /shm_size:\s*"1gb"/);
  assert.match(compose, /aikb_data:\/data/);
  assert.match(compose, /\/healthz/);

  const renderYaml = fs.readFileSync(path.join(REPO_ROOT, 'render.yaml'), 'utf8');
  assert.match(renderYaml, /runtime:\s*docker/);
  assert.match(renderYaml, /healthCheckPath:\s*\/healthz/);
  assert.match(renderYaml, /mountPath:\s*\/data/);

  const flyToml = fs.readFileSync(path.join(REPO_ROOT, 'fly.toml'), 'utf8');
  assert.match(flyToml, /min_machines_running = 1/);
  assert.match(flyToml, /destination = "\/data"/);
  assert.match(flyToml, /path = "\/healthz"/);

  const railwayToml = fs.readFileSync(path.join(REPO_ROOT, 'railway.toml'), 'utf8');
  assert.match(railwayToml, /healthcheckPath = "\/healthz"/);

  // Verify shell script syntax without running external CLIs
  execFileSync('bash', ['-n', path.join(REPO_ROOT, 'deploy/bootstrap.sh')]);
});

test('AIKB_DATA_DIR isolates SQLite, MCP store, and sandbox runtime cleanly in persistent volume', async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aikb-deploy-vol-'));
  const appRoot = path.join(tmpRoot, 'app');
  const volDir = path.join(tmpRoot, 'persistent-data');
  fs.mkdirSync(appRoot, { recursive: true });
  fs.mkdirSync(volDir, { recursive: true });

  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const paths = resolveDeployDataPaths({
    rootDir: appRoot,
    env: { AIKB_DATA_DIR: volDir },
  });

  const edge = createLocalEdgeRouter({
    dbPath: paths.sqlitePath,
    startScheduler: true,
    schedulerIntervalMs: 5000,
    onJobTrigger: () => {},
  });
  const mcp = createMcpRegistry({
    rootDir: appRoot,
    persistRelPath: paths.mcpJsonPath,
  });
  const sandbox = createExpressSandboxRuntime({
    baseDir: paths.workspacesDir,
    snapshotsDir: paths.snapshotsDir,
  });

  try {
    await sandbox.ensureWorkspace('cloud-ws');
    await sandbox.writeFile('cloud-ws', 'check.txt', 'persisted');
    await mcp.upsertConnector({
      id: 'vol-check',
      name: 'Vol Check',
      transport: 'http',
      endpoint: 'https://mcp.example.com/mcp',
    });

    assert.equal(fs.existsSync(paths.sqlitePath), true);
    assert.equal(fs.existsSync(paths.mcpJsonPath), true);
    assert.equal(fs.existsSync(path.join(paths.workspacesDir, 'cloud-ws', 'check.txt')), true);
    assert.equal(fs.existsSync(path.join(appRoot, '.data')), false);
  } finally {
    edge.close();
  }
});

test('deploy-core P2: prod isolation gating, template scalar sanitization, and sandbox worker env vars', () => {
  const blockedProd = buildRuntimeReadinessSummary({
    sandboxReady: true,
    dataDirWritable: true,
    env: { NODE_ENV: 'production' },
  });
  assert.equal(blockedProd.ok, false);
  assert.equal(blockedProd.degraded, true);
  assert.equal(blockedProd.requiredSecretsConfigured, false);

  const healthyProd = buildRuntimeReadinessSummary({
    browserCap: { browserRunner: 'playwright' },
    sandboxReady: true,
    dataDirWritable: true,
    dockerImage: 'aikb-sandbox:latest',
    env: {
      NODE_ENV: 'production',
      GEMINI_API_KEY: 'test-key',
      WORKSPACE_AUTH_SECRET: 'test-secret',
    },
  });
  assert.equal(healthyProd.ok, true);
  assert.equal(healthyProd.requiredSecretsConfigured, true);
  assert.equal(healthyProd.degraded, false);

  const tpl = buildDeploymentTemplates({
    port: 3000,
    dataDir: '/data\nINJECTED: "evil"',
    appUrl: 'https://example.com"\nFAKE=1',
  });
  assert.equal(tpl.docker_compose.content.includes('INJECTED:'), true); // stripped quotes/newlines, inline only
  assert.equal(/\nINJECTED:/.test(tpl.docker_compose.content), false);
  assert.equal(/\nFAKE=1/.test(tpl.docker_compose.content), false);
  assert.match(tpl.docker_compose.content, /SANDBOX_WORKER_URL:/);
  assert.match(tpl.docker_compose.content, /SANDBOX_WORKER_SECRET:/);
  assert.match(tpl.render.content, /key: SANDBOX_WORKER_URL/);
  assert.match(tpl.render.content, /key: SANDBOX_WORKER_SECRET/);
});

