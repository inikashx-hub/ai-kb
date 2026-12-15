#!/usr/bin/env node
/**
 * Dedicated MicroVM / Sandbox Worker Process (`sandbox-worker`).
 * Runs independently of the Express API server to eliminate `/var/run/docker.sock`
 * and `--no-sandbox` Chromium exposure from the API container.
 */

import path from 'node:path';
import { createExpressSandboxRuntime } from '../server-sandbox.mjs';
import { createOutboundEgressProxy } from '../server-egress-proxy.mjs';
import { createBrowserSessionRuntime } from '../server-browser.mjs';
import { createMicroVmWorkerServer } from '../server-microvm-worker.mjs';

const port = Number(process.env.SANDBOX_WORKER_PORT || process.env.PORT || 4100);
const dataDir = path.resolve(process.env.AIKB_DATA_DIR || path.join(process.cwd(), '.data'));

async function main() {
  const egressProxy = await createOutboundEgressProxy({
    enableTlsMitm: String(process.env.AIKB_EGRESS_TLS_MITM || '1') !== '0',
  });
  const sandboxRuntime = createExpressSandboxRuntime({
    baseDir: path.join(dataDir, 'workspaces'),
    snapshotsDir: path.join(dataDir, 'workspace-snapshots'),
    egressProxy,
    getProxyEnv: () => egressProxy.getProxyEnv(),
  });
  const browserSessionRuntime = createBrowserSessionRuntime({
    sandboxRuntime,
    profilesRoot: path.join(dataDir, 'browser-profiles'),
    enforcePerTenantProcess: true,
  });
  const worker = createMicroVmWorkerServer({
    sandboxRuntime,
    browserSessionRuntime,
    egressProxy,
  });

  await new Promise(resolve => worker.server.listen(port, '0.0.0.0', resolve));
  console.log(
    `[sandbox-worker] listening on :${port} (driver=${worker.probe.activeDriver}, isolationTier=${worker.getEffectiveIsolationTier()})`
  );

  const shutdown = async () => {
    await worker.close().catch(() => {});
    await browserSessionRuntime.dispose().catch(() => {});
    sandboxRuntime.dispose();
    await egressProxy.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(err => {
  console.error('[sandbox-worker] fatal:', err);
  process.exit(1);
});
