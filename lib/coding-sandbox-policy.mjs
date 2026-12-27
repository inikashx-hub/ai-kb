/**
 * lib/coding-sandbox-policy.mjs
 *
 * Extracted sandbox capability detection, coding workspace limits,
 * fallback command allowlist, patch truncation helper, and workspace
 * permission policy management from server-coding.mjs.
 */

import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_EGRESS_NETWORK_POLICY,
  DEFAULT_PERMISSION_POLICY,
  evaluateExecutionPermission,
  normalizePermissionMode,
  normalizePermissionPolicy,
} from '../web/lib/coding-session-core.mjs';

export const DEFAULT_LIST_FILES_WALK_CAP = 10_000;
export const DEFAULT_LIST_FILES_MAX_RESULTS = 500;
export const MAX_LIST_FILES_RESULTS = 2_000;
export const DEFAULT_NON_GIT_COPY_MAX_FILES = 2_000;
export const DEFAULT_MAX_WRITE_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_PATCH_BYTES = 2 * 1024 * 1024;
export const DEFAULT_SANDBOX_DOCKER_IMAGE = 'node:20-alpine';

export const resolveSandboxDockerImage = () => {
  const raw = String(process.env.AIKB_SANDBOX_DOCKER_IMAGE || DEFAULT_SANDBOX_DOCKER_IMAGE).trim();
  return /^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,127}$/.test(raw) ? raw : DEFAULT_SANDBOX_DOCKER_IMAGE;
};

export const truncatePatchWithNotice = (rawPatch = '', maxBytes = DEFAULT_MAX_PATCH_BYTES) => {
  const text = String(rawPatch || '');
  const originalPatchBytes = Buffer.byteLength(text, 'utf8');
  if (originalPatchBytes <= maxBytes) {
    return {
      patch: text,
      patchTruncated: false,
      originalPatchBytes,
      maxPatchBytes: maxBytes,
    };
  }
  const notice = `\n... [PATCH TRUNCATED: showing first ${maxBytes} of ${originalPatchBytes} bytes]`;
  const sliceBudget = Math.max(0, maxBytes - Buffer.byteLength(notice, 'utf8'));
  const sliced = Buffer.from(text, 'utf8').subarray(0, sliceBudget).toString('utf8');
  return {
    patch: `${sliced}${notice}`,
    patchTruncated: true,
    originalPatchBytes,
    maxPatchBytes: maxBytes,
  };
};

// Fallback allowlist enforced ONLY when no OS/container sandbox (bwrap, docker, sandbox-exec, or MicroVM) is active.
export const ALLOWED_CODING_COMMANDS = new Set([
  'git',
  'node',
  'npm',
  'npx',
  'tsx',
  'bun',
  'python',
  'python3',
  'pytest',
  'tsc',
  'eslint',
  'vitest',
  'jest',
  'ruff',
  'cargo',
  'go',
  'make',
  'ls',
  'cat',
  'head',
  'tail',
  'grep',
  'rg',
  'find',
  'wc',
  'sed',
  'awk',
  'sort',
  'uniq',
  'diff',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'rm',
  'echo',
  'pwd',
  'which',
]);

export function createCodingSandboxPolicyManager({
  normalizeWorkspaceId,
  permissionPolicies,
  persistCodingState,
  microVmWorker,
  egressProxy,
  credentialBroker,
  ensureCredentialBroker,
}) {
  let cachedSandboxCaps = null;

  const getDetectedSandboxCaps = () => {
    if (cachedSandboxCaps) return cachedSandboxCaps;
    const hasBin = bin => {
      try {
        const res = spawnSync('which', [bin], { encoding: 'utf8', timeout: 2000 });
        return res.status === 0 && Boolean(String(res.stdout || '').trim());
      } catch (err) {
        console.warn(`[coding-sandbox-policy] Failed probing binary "${bin}":`, String(err?.message || err));
        return false;
      }
    };
    const available = [];
    const hasBwrap = hasBin('bwrap');
    const hasDocker = hasBin('docker');
    const hasSandboxExec = hasBin('sandbox-exec');
    const hasUnshare = hasBin('unshare');
    if (hasBwrap) available.push('bwrap');
    if (hasDocker) available.push('docker');
    if (hasSandboxExec) available.push('sandbox-exec');
    if (hasUnshare) available.push('unshare');

    let usableBwrap = false;
    if (hasBwrap) {
      try {
        const probe = spawnSync(
          'bwrap',
          ['--ro-bind', '/', '/', '--unshare-pid', '--unshare-net', '--', 'true'],
          { encoding: 'utf8', timeout: 3000 }
        );
        usableBwrap = probe.status === 0;
      } catch (err) {
        console.warn('[coding-sandbox-policy] bwrap probe failed:', String(err?.message || err));
        usableBwrap = false;
      }
    }

    const dockerImage = resolveSandboxDockerImage();
    let usableDocker = false;
    if (hasDocker && process.env.AIKB_ENABLE_DOCKER_CODING_SANDBOX !== '0') {
      try {
        const infoProbe = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
          encoding: 'utf8',
          timeout: 2500,
        });
        if (infoProbe.status === 0 && String(infoProbe.stdout || '').trim()) {
          const imgProbe = spawnSync('docker', ['image', 'inspect', dockerImage], {
            stdio: 'ignore',
            timeout: 2000,
          });
          usableDocker = imgProbe.status === 0;
        }
      } catch (err) {
        console.warn('[coding-sandbox-policy] docker probe failed:', String(err?.message || err));
        usableDocker = false;
      }
    }

    let usableUnshare = false;
    if (hasUnshare) {
      try {
        const probe = spawnSync('unshare', ['--user', '--map-root-user', '--uts', 'true'], {
          encoding: 'utf8',
          timeout: 2000,
        });
        usableUnshare = probe.status === 0;
      } catch (err) {
        console.warn('[coding-sandbox-policy] unshare probe failed:', String(err?.message || err));
        usableUnshare = false;
      }
    }

    const probeLinuxSeccomp = () => {
      if (process.platform !== 'linux') return false;
      try {
        const status = fs.readFileSync('/proc/self/status', 'utf8');
        return /^Seccomp:/m.test(status);
      } catch (err) {
        console.warn('[coding-sandbox-policy] seccomp probe failed:', String(err?.message || err));
        return false;
      }
    };
    const probeLinuxLandlock = () => {
      if (process.platform !== 'linux') return false;
      try {
        const release = os.release();
        const parts = release.split('.').map(n => parseInt(n, 10));
        // Landlock LSM landed in Linux 5.13+.
        return parts[0] > 5 || (parts[0] === 5 && (parts[1] || 0) >= 13);
      } catch (err) {
        console.warn('[coding-sandbox-policy] landlock probe failed:', String(err?.message || err));
        return false;
      }
    };
    const hasSeccomp = probeLinuxSeccomp();
    const hasLandlock = probeLinuxLandlock();
    const microVmAvail = Boolean(microVmWorker?.isAvailable?.());
    const egressAvail = Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl));
    const brokerAvail = Boolean(credentialBroker || typeof ensureCredentialBroker === 'function');

    let caps;
    if (usableBwrap) {
      caps = {
        backend: 'bwrap',
        label: 'Bubblewrap (bwrap) + Sandlock profile',
        isolationTier: microVmAvail ? 'microvm_worker' : 'bwrap_sandlock',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Full Linux mount/PID/IPC/UTS/network namespace isolation with read-only host mounts, real compound shell inside sandbox, and offline default egress.',
      };
    } else if (usableDocker) {
      caps = {
        backend: 'docker',
        label: `Docker Container Sandbox (${dockerImage})`,
        isolationTier: microVmAvail ? 'microvm_worker' : 'docker_container',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        dockerImage,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Read-only hardened Docker container with --cap-drop=ALL, no-new-privileges, --network=none offline default, and real compound shell inside workspace mount.',
      };
    } else if (hasSandboxExec) {
      caps = {
        backend: 'sandbox-exec',
        label: 'macOS Seatbelt (sandbox-exec)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'sandbox_exec',
        osIsolated: true,
        supportsCompoundShell: true,
        networkIsolated: true,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: false,
        seccompSupported: false,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'macOS Seatbelt profile confining writes to the active worktree and /tmp with real shell inside sandbox and offline default egress.',
      };
    } else if (usableUnshare) {
      caps = {
        backend: 'unshare',
        label: 'Linux unshare namespaces',
        isolationTier: microVmAvail ? 'microvm_worker' : 'unshare_net',
        osIsolated: true,
        supportsCompoundShell: false,
        networkIsolated: true,
        filesystemConfined: false,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: 'Unprivileged UTS/IPC/network namespace isolation with strict shell: false argv execution.',
      };
    } else {
      caps = {
        backend: 'constrained_exec',
        label: 'Constrained Allowlist Exec (shell: false)',
        isolationTier: microVmAvail ? 'microvm_worker' : 'constrained_exec',
        osIsolated: false,
        supportsCompoundShell: false,
        networkIsolated: false,
        filesystemConfined: true,
        defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
        landlockSupported: hasLandlock,
        seccompSupported: hasSeccomp,
        microVmWorkerAvailable: microVmAvail,
        egressProxyAvailable: egressAvail,
        credentialBrokerAvailable: brokerAvail,
        availableBinaries: available,
        notes: hasBwrap || hasDocker || hasUnshare
          ? 'Sandbox binary present but unavailable in current kernel/daemon (or Docker image not cached); enforcing fallback allowlist, worktree cwd confinement, and brokered secret redaction.'
          : 'No OS/container sandbox detected; enforcing fallback allowlist, worktree cwd confinement, and brokered secret redaction. Install bwrap, cache Docker sandbox image, or configure SANDBOX_WORKER_URL for full sandboxed shell grammar.',
      };
    }
    cachedSandboxCaps = caps;
    return caps;
  };

  const getWorkspacePermissionPolicy = (workspaceId = 'default') => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    let pol = permissionPolicies.get(ws);
    if (!pol) {
      pol = normalizePermissionPolicy(DEFAULT_PERMISSION_POLICY);
      permissionPolicies.set(ws, pol);
    }
    return pol;
  };

  const getPermissionPolicy = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    return {
      ok: true,
      workspaceId: ws,
      policy: getWorkspacePermissionPolicy(ws),
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const updatePermissionPolicy = ({ workspaceId = 'default', patch = {} } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const current = getWorkspacePermissionPolicy(ws);
    const merged = normalizePermissionPolicy({
      ...current,
      ...(patch && typeof patch === 'object' ? patch : {}),
      mode: patch?.mode !== undefined ? normalizePermissionMode(patch.mode) : current.mode,
      updatedAt: new Date().toISOString(),
    });
    permissionPolicies.set(ws, merged);
    persistCodingState();
    return {
      ok: true,
      workspaceId: ws,
      policy: merged,
      sandbox: getDetectedSandboxCaps(),
    };
  };

  const previewExecPermission = ({ workspaceId = 'default', commandLine = '', toolName = 'code_exec' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    const subject = String(commandLine || '').trim();
    const evaluation = evaluateExecutionPermission(policy, {
      toolName,
      subject,
      commandLine: subject,
      sandboxed: Boolean(policy.sandboxEnabled && sandbox.osIsolated),
    });
    return {
      ok: true,
      workspaceId: ws,
      evaluation,
      sandbox,
    };
  };

  const getSandboxStatus = ({ workspaceId = 'default' } = {}) => {
    const ws = normalizeWorkspaceId(workspaceId || 'default');
    const policy = getWorkspacePermissionPolicy(ws);
    const sandbox = getDetectedSandboxCaps();
    return {
      ok: true,
      workspaceId: ws,
      sandbox,
      policy,
      defaultNetworkPolicy: DEFAULT_EGRESS_NETWORK_POLICY,
      egressProxy: {
        available: Boolean(egressProxy && (typeof egressProxy.getProxyEnv === 'function' || egressProxy.proxyUrl)),
        allowlistCount: Array.isArray(policy.egressAllowlist) ? policy.egressAllowlist.length : 0,
      },
      credentialBroker: {
        available: Boolean(credentialBroker || typeof ensureCredentialBroker === 'function'),
        mode: 'isolated_unix_socket',
      },
      microVmWorker: {
        available: Boolean(microVmWorker?.isAvailable?.()),
      },
      allowedBinariesCount: ALLOWED_CODING_COMMANDS.size,
      allowlistEnforcedWhenUnsandboxed: true,
      compoundShellSupported: Boolean(sandbox.supportsCompoundShell),
      dockerImage: resolveSandboxDockerImage(),
      limits: {
        listFilesWalkCap: DEFAULT_LIST_FILES_WALK_CAP,
        listFilesMaxResults: MAX_LIST_FILES_RESULTS,
        nonGitCopyMaxFiles: DEFAULT_NON_GIT_COPY_MAX_FILES,
        maxWriteBytes: DEFAULT_MAX_WRITE_BYTES,
        maxPatchBytes: DEFAULT_MAX_PATCH_BYTES,
      },
    };
  };

  return {
    getDetectedSandboxCaps,
    getWorkspacePermissionPolicy,
    getPermissionPolicy,
    updatePermissionPolicy,
    previewExecPermission,
    getSandboxStatus,
  };
}
