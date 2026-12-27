/**
 * Server-side Persistent Cloud Workspace SandboxRuntime (Express backend).
 * Features:
 * - OS-level isolation via Linux bubblewrap (`bwrap`) when available (with Docker orchestration in server-runtime-adapters.mjs)
 * - Fail-closed strict mode option (`AIKB_STRICT_SANDBOX=1`) or explicit dev fallback with Node `--permission` (no unsafe `node:vm`)
 * - Offline-by-default networking with opt-in Unix-domain-socket SSRF egress proxy bridge
 * - Binary-safe `tar.gz` workspace snapshots & hibernation (with AES-256-GCM Vault archive helpers)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import {
  VM_EXEC_ALLOWED_COMMANDS,
  clampSandboxTimeout,
  normalizeSandboxLanguage,
  normalizeWorkspaceRelPath,
  sanitizeScratchFilename,
  sanitizeScratchThreadId,
  sanitizeSandboxResult,
  validateSandboxArgs,
  validateVmToolArgs,
} from './web/lib/sandbox-core.mjs';
import {
  MAX_TAR_ARCHIVE_FILES,
  MAX_TAR_COMPRESSED_BYTES,
  MAX_TAR_SINGLE_FILE_BYTES,
  MAX_TAR_TOTAL_UNCOMPRESSED_BYTES,
  buildUstarTar,
  isLikelyUtf8TextBytes,
  parseUstarTar,
} from './web/lib/sandbox-archive-core.mjs';
import {
  evaluateWorkspaceScriptAndExecGate,
  getWorkspaceTaintDigest,
  markWorkspaceFileTainted,
  normalizeWorkspaceTaintMap,
} from './web/lib/structural-policy-core.mjs';
import {
  classifyWorkspaceArtifactKind,
  endorseLibOsArtifact,
  evaluateLibOsOperationAdmission,
  normalizeWorkspaceProvenanceManifest,
  upsertWorkspaceArtifactProvenance,
} from './web/lib/agent-libos-core.mjs';
import { evaluateProgentToolCall } from './web/lib/progent-policy-core.mjs';
import { createFeavlDocHistoryStore } from './web/lib/feavl-core.mjs';
import {
  CRAB_DELTA_FORMAT,
  DEFAULT_EPOCH_HISTORY_LIMIT,
  DEFAULT_MAX_DELTA_BYTES,
  classifySandboxOperationSemantics,
  computeManifestFingerprint,
  diffWorkspaceManifests,
  isEphemeralWorkspacePath,
  normalizeManifestPath,
} from './web/lib/checkpoint-elision-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

const TABLE_SENTINEL = '__AIKB_TABLE_JSON__:';
const DEFAULT_WORKSPACE_ID = 'default';
const DEFAULT_IDLE_TTL_MS = 10 * 60 * 1000;
const ENCRYPTED_ARCHIVE_MAGIC = Buffer.from('AIKBSBX1', 'ascii');

export function normalizeWorkspaceId(raw = '') {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return clean || DEFAULT_WORKSPACE_ID;
}

export function normalizeNetworkPolicy(raw = '') {
  const clean = String(raw || '').trim().toLowerCase();
  return clean === 'egress_proxy' || clean === 'proxy' || clean === 'online' ? 'egress_proxy' : 'offline';
}

/**
 * Encrypt/decrypt a `.tar.gz` archive buffer using AES-256-GCM for B2/R2 Vault storage.
 */
export function encryptWorkspaceArchiveBuffer(tarGzBytes, secret = '') {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) throw new Error('Encryption secret is required for .tar.gz.enc archive.');
  const key = crypto.createHash('sha256').update(cleanSecret, 'utf8').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = Buffer.isBuffer(tarGzBytes) ? tarGzBytes : Buffer.from(tarGzBytes);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([ENCRYPTED_ARCHIVE_MAGIC, iv, tag, encrypted]);
}

export function decryptWorkspaceArchiveBuffer(encBytes, secret = '') {
  const buf = Buffer.isBuffer(encBytes) ? encBytes : Buffer.from(encBytes);
  if (buf.length < ENCRYPTED_ARCHIVE_MAGIC.length + 28) {
    throw new Error('Encrypted archive payload is too short.');
  }
  if (!buf.subarray(0, ENCRYPTED_ARCHIVE_MAGIC.length).equals(ENCRYPTED_ARCHIVE_MAGIC)) {
    throw new Error('Invalid encrypted archive magic header.');
  }
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) throw new Error('Decryption secret is required for .tar.gz.enc archive.');
  const key = crypto.createHash('sha256').update(cleanSecret, 'utf8').digest();
  const ivStart = ENCRYPTED_ARCHIVE_MAGIC.length;
  const iv = buf.subarray(ivStart, ivStart + 12);
  const tag = buf.subarray(ivStart + 12, ivStart + 28);
  const ciphertext = buf.subarray(ivStart + 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function resolveSandboxIsolationPolicy({
  env = typeof process !== 'undefined' && process.env ? process.env : {},
  requireIsolation = undefined,
  allowUnisolatedDev = undefined,
} = {}) {
  const sourceEnv = env && typeof env === 'object' ? env : {};
  const isProduction = String(sourceEnv.NODE_ENV || '').trim().toLowerCase() === 'production';
  const explicitStrictEnv = String(sourceEnv.AIKB_STRICT_SANDBOX || '').trim() === '1';
  const explicitDisableDevEnv = String(sourceEnv.AIKB_ALLOW_UNISOLATED_DEV || '').trim() === '0';
  const explicitEnableDevEnv = String(sourceEnv.AIKB_ALLOW_UNISOLATED_DEV || '').trim() === '1';

  if (isProduction) {
    return {
      isProduction: true,
      requireIsolation: true,
      allowUnisolatedDev: false,
      mode: 'strict_production',
    };
  }

  if (explicitStrictEnv || explicitDisableDevEnv) {
    return {
      isProduction: false,
      requireIsolation: true,
      allowUnisolatedDev: false,
      mode: 'strict_env',
    };
  }

  if (typeof requireIsolation === 'boolean') {
    return {
      isProduction: false,
      requireIsolation,
      allowUnisolatedDev: !requireIsolation,
      mode: requireIsolation ? 'strict_explicit' : 'dev_opt_in',
    };
  }

  const devOptIn = allowUnisolatedDev === true || explicitEnableDevEnv;
  return {
    isProduction: false,
    requireIsolation: !devOptIn,
    allowUnisolatedDev: devOptIn,
    mode: devOptIn ? 'dev_opt_in' : 'strict_default',
  };
}

function detectNodePermissionFlag(nodeBin = process.execPath || 'node') {
  const cleanEnv = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.cwd(),
    TMPDIR: '/tmp',
    LANG: 'C.UTF-8',
  };
  try {
    const res = spawnSync(nodeBin, ['--permission', '--allow-fs-read=.', '-e', 'process.exit(0)'], {
      stdio: 'ignore',
      env: cleanEnv,
      timeout: 3000,
    });
    if (res.status === 0) return '--permission';
  } catch (_err) { logSwallowed('server-sandbox:L172', _err); }
  try {
    const res = spawnSync(nodeBin, ['--experimental-permission', '--allow-fs-read=.', '-e', 'process.exit(0)'], {
      stdio: 'ignore',
      env: cleanEnv,
      timeout: 3000,
    });
    if (res.status === 0) return '--experimental-permission';
  } catch (_err) { logSwallowed('server-sandbox:L180', _err); }
  return '';
}

export function probeBwrapAvailability({ bwrapBin = process.env.AIKB_BWRAP_BIN || 'bwrap', spawnSyncImpl = spawnSync } = {}) {
  try {
    const whichRes = spawnSyncImpl(bwrapBin, ['--version'], { stdio: 'pipe', timeout: 3000, encoding: 'utf8' });
    if (whichRes.error || whichRes.status !== 0) {
      return { available: false, reason: String(whichRes.error?.message || whichRes.stderr || 'bwrap not found').trim() };
    }
    const args = buildBwrapMountArgs({
      workspaceHostDir: process.cwd(),
      allowNetwork: false,
      command: 'true',
      commandArgs: [],
    });
    const testRes = spawnSyncImpl(bwrapBin, args, { stdio: 'pipe', timeout: 4000, encoding: 'utf8' });
    if (testRes.status === 0) {
      return { available: true, version: String(whichRes.stdout || '').trim(), reason: '' };
    }
    return {
      available: false,
      reason: String(testRes.stderr || `bwrap probe exited ${testRes.status}`).trim().slice(0, 200),
    };
  } catch (err) {
    return { available: false, reason: String(err?.message || 'bwrap probe failed') };
  }
}

const BWRAP_RO_SYSTEM_DIRS = ['/usr', '/bin', '/lib', '/lib64', '/sbin', '/etc/ssl', '/etc/alternatives'];

export function buildBwrapMountArgs({
  workspaceHostDir,
  netHostDir = '',
  allowNetwork = false,
  cwdInWorkspace = '/workspace',
  command,
  commandArgs = [],
  existingPathsCheck = fs.existsSync,
} = {}) {
  const args = [
    '--unshare-user',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--unshare-cgroup',
    '--unshare-net',
    '--die-with-parent',
    '--new-session',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
  ];

  for (const sysDir of BWRAP_RO_SYSTEM_DIRS) {
    if (existingPathsCheck(sysDir)) {
      args.push('--ro-bind', sysDir, sysDir);
    }
  }
  if (existingPathsCheck('/etc/ld.so.cache')) {
    args.push('--ro-bind', '/etc/ld.so.cache', '/etc/ld.so.cache');
  }

  args.push('--bind', workspaceHostDir, '/workspace');
  if (allowNetwork && netHostDir) {
    args.push('--bind', netHostDir, '/run/aikb-net');
  }

  args.push('--chdir', cwdInWorkspace || '/workspace');
  args.push('--', command, ...(Array.isArray(commandArgs) ? commandArgs : []));
  return args;
}

function buildSanitizedEnv({ homeDir = '/workspace', tmpDir = '/tmp', proxyEnv = null, extraEnv = null } = {}) {
  return {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: homeDir,
    TMPDIR: tmpDir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    NODE_NO_WARNINGS: '1',
    ...(proxyEnv && typeof proxyEnv === 'object' ? proxyEnv : {}),
    ...(extraEnv && typeof extraEnv === 'object' ? extraEnv : {}),
  };
}

const RESTRICTED_BROWSER_PROFILE_PATTERNS = [
  /\/var\/lib\/browser-profiles/i,
  /aikb-browser-profiles/i,
  /browser-profiles/i,
  /user-data-dir/i,
];

export function isRestrictedBrowserProfileArg(rawArg = '') {
  const str = String(rawArg || '').trim();
  if (!str) return false;
  const envProfiles = String(process.env.AIKB_BROWSER_PROFILES_DIR || '').trim();
  if (envProfiles && str.includes(envProfiles)) return true;
  return RESTRICTED_BROWSER_PROFILE_PATTERNS.some(re => re.test(str));
}

function listFilesRecursive(baseReal, currentDir = baseReal, relPrefix = '', out = [], limit = 2000) {
  if (out.length >= limit) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (out.length >= limit) break;
    if (ent.name.startsWith('.')) continue;
    const full = path.join(currentDir, ent.name);
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      listFilesRecursive(baseReal, full, rel, out, limit);
    } else if (ent.isFile()) {
      try {
        const st = fs.statSync(full);
        out.push({
          path: rel,
          bytes: st.size,
          mode: st.mode & 0o777,
          updatedAt: new Date(st.mtimeMs).toISOString(),
          mtimeMs: Math.round(st.mtimeMs),
        });
      } catch (_err) { logSwallowed('server-sandbox:L310', _err); }
    }
  }
  return out;
}

function runSubprocess({ command, args, cwd, env, timeoutMs, spawnImpl = spawn }) {
  return new Promise(resolve => {
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawnImpl(command, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch (_err) { logSwallowed('server-sandbox:L335', _err); }
    }, timeoutMs);

    child.stdout?.on('data', chunk => {
      if (stdout.length < 24_000) {
        stdout += chunk.toString('utf8').slice(0, 24_000 - stdout.length);
      }
    });

    child.stderr?.on('data', chunk => {
      if (stderr.length < 12_000) {
        stderr += chunk.toString('utf8').slice(0, 12_000 - stderr.length);
      }
    });

    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve({
        ok: false,
        exitCode: -1,
        stdout,
        stderr: stderr || String(err?.message || 'Failed to launch process'),
        durationMs: Date.now() - t0,
        timedOut,
      });
    });

    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      resolve({
        ok: !timedOut && code === 0,
        exitCode: typeof code === 'number' ? code : -1,
        stdout,
        stderr: timedOut ? `${stderr}\nProcess timed out after ${timeoutMs}ms`.trim() : stderr,
        durationMs: Date.now() - t0,
        timedOut,
      });
    });
  });
}

function extractTableMarkers(rawStdout = '') {
  const lines = String(rawStdout || '').split(/\r?\n/);
  const kept = [];
  let tableData = null;
  for (const line of lines) {
    if (line.startsWith(TABLE_SENTINEL)) {
      try {
        tableData = JSON.parse(line.slice(TABLE_SENTINEL.length));
      } catch (_err) { logSwallowed('server-sandbox:L388', _err); }
    } else {
      kept.push(line);
    }
  }
  return { cleanStdout: kept.join('\n').trimEnd(), tableData };
}

const PYTHON_AST_PREFLIGHT_SCRIPT = `
import ast, json, sys
src = sys.stdin.read()
try:
    tree = ast.parse(src)
except SyntaxError as exc:
    print(json.dumps({"ok": True, "syntaxError": str(exc), "violations": []}))
    sys.exit(0)

FORBIDDEN_MODS = {
    "subprocess", "pty", "ctypes", "importlib", "socket", "urllib",
    "requests", "httpx", "aiohttp", "webbrowser", "ftplib", "smtplib", "multiprocessing"
}
DANGEROUS_CALLS = {"eval", "exec", "compile", "__import__", "getattr", "setattr", "delattr"}
DANGEROUS_ATTRS = {"__builtins__", "__subclasses__", "__globals__", "__code__", "__mro__", "__loader__", "__spec__"}
violations = []

for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            root = (alias.name or "").split(".")[0]
            if root in FORBIDDEN_MODS:
                violations.append({"kind": "ast_import", "symbol": alias.name, "line": getattr(node, "lineno", 0)})
    elif isinstance(node, ast.ImportFrom):
        root = (node.module or "").split(".")[0]
        if root in FORBIDDEN_MODS:
            violations.append({"kind": "ast_import_from", "symbol": node.module, "line": getattr(node, "lineno", 0)})
    elif isinstance(node, ast.Call):
        fn = node.func
        if isinstance(fn, ast.Name) and fn.id in DANGEROUS_CALLS:
            violations.append({"kind": "ast_dynamic_call", "symbol": fn.id, "line": getattr(node, "lineno", 0)})
        elif isinstance(fn, ast.Attribute) and fn.attr in {"system", "popen", "posix_spawn", "dlopen", "import_module"}:
            violations.append({"kind": "ast_method_call", "symbol": fn.attr, "line": getattr(node, "lineno", 0)})
    elif isinstance(node, ast.Attribute):
        if node.attr in DANGEROUS_ATTRS:
            violations.append({"kind": "ast_dunder_attr", "symbol": node.attr, "line": getattr(node, "lineno", 0)})

print(json.dumps({"ok": len(violations) == 0, "violations": violations[:24]}))
`;

/**
 * Run a zero-execution Python `ast.parse` inspection via `python3 -I` on stdin.
 * Catches dynamic reflection (`getattr`, `importlib`, `__subclasses__`) and hidden imports
 * before any script executes.
 */
export function inspectPythonAstWithInterpreter(code = '', { pythonBin = process.env.AIKB_PYTHON_BIN || 'python3', spawnSyncImpl = spawnSync } = {}) {
  const src = String(code || '');
  if (!src.trim()) return { ok: true, available: true, violations: [] };
  try {
    const res = spawnSyncImpl(pythonBin, ['-I', '-c', PYTHON_AST_PREFLIGHT_SCRIPT], {
      input: src,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 3000,
    });
    if (res.error || res.status !== 0) {
      return { ok: true, available: false, violations: [] };
    }
    const parsed = JSON.parse(String(res.stdout || '{}').trim() || '{}');
    const violations = Array.isArray(parsed.violations) ? parsed.violations : [];
    return {
      ok: violations.length === 0,
      available: true,
      violations,
    };
  } catch {
    return { ok: true, available: false, violations: [] };
  }
}

/**
 * Build isolated Python or Node.js wrapper script placed inside `<workspaceRoot>/.tmp/`.
 * Installs runtime enforcement hooks (`sys.addaudithook` in Python; frozen bindings & network
 * guards in Node) in addition to OS namespaces and `--permission`.
 */
export function buildRunnerScriptContent(language, code, { useUdsEgressRelay = false, allowNetwork = false } = {}) {
  if (language === 'python') {
    const relayLines = useUdsEgressRelay
      ? [
          'import os as _aikb_os, socket as _aikb_sock, threading as _aikb_thr',
          'def _aikb_start_uds_proxy():',
          '    sock_path = "/run/aikb-net/proxy.sock"',
          '    if not _aikb_os.path.exists(sock_path): return',
          '    srv = _aikb_sock.socket(_aikb_sock.AF_INET, _aikb_sock.SOCK_STREAM)',
          '    srv.bind(("127.0.0.1", 0))',
          '    srv.listen(32)',
          '    port = srv.getsockname()[1]',
          '    proxy_url = f"http://127.0.0.1:{port}"',
          '    for k in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):',
          '        _aikb_os.environ[k] = proxy_url',
          '    def _pipe(a, b):',
          '        try:',
          '            while True:',
          '                d = a.recv(16384)',
          '                if not d: break',
          '                b.sendall(d)',
          '        except Exception: pass',
          '        finally:',
          '            try: a.close()',
          '            except Exception: pass',
          '            try: b.close()',
          '            except Exception: pass',
          '    def _serve():',
          '        while True:',
          '            try:',
          '                cli, _ = srv.accept()',
          '                up = _aikb_sock.socket(_aikb_sock.AF_UNIX, _aikb_sock.SOCK_STREAM)',
          '                up.connect(sock_path)',
          '                _aikb_thr.Thread(target=_pipe, args=(cli, up), daemon=True).start()',
          '                _aikb_thr.Thread(target=_pipe, args=(up, cli), daemon=True).start()',
          '            except Exception: break',
          '    _aikb_thr.Thread(target=_serve, daemon=True).start()',
          '_aikb_start_uds_proxy()',
        ]
      : [];
    const auditHookLines = [
      'def _aikb_install_audit_hook():',
      `    allow_net = ${allowNetwork ? 'True' : 'False'}`,
      `    use_uds = ${useUdsEgressRelay ? 'True' : 'False'}`,
      '    restricted_paths = ("/etc/passwd", "/etc/shadow", "/etc/sudoers", "/proc/self/environ", "/.ssh/", "browser-profiles")',
      '    def _hook(event, args):',
      '        if event in ("subprocess.Popen", "os.system", "os.posix_spawn", "os.fork", "os.exec", "pty.spawn", "ctypes.dlopen"):',
      '            raise PermissionError(f"Sandbox audit hook blocked privileged event: {event}")',
      '        if event == "open" and args:',
      '            p = str(args[0] or "")',
      '            for bad in restricted_paths:',
      '                if bad in p:',
      '                    raise PermissionError(f"Sandbox audit hook blocked restricted path read: {p}")',
      '        if not allow_net and event in ("socket.connect", "socket.bind", "socket.getaddrinfo", "urllib.Request", "http.client.connect"):',
      '            if use_uds and args and str(args[0]) == "/run/aikb-net/proxy.sock":',
      '                return',
      '            raise PermissionError(f"Sandbox audit hook blocked offline network event: {event}")',
      '    sys.addaudithook(_hook)',
      '_aikb_install_audit_hook()',
      'del _aikb_install_audit_hook',
    ];
    return [
      'import json, sys',
      ...relayLines,
      ...auditHookLines,
      'def aikb_table(rows):',
      `    print("${TABLE_SENTINEL}" + json.dumps(rows, default=str))`,
      'def outputTable(rows):',
      '    aikb_table(rows)',
      code,
    ].join('\n');
  }

  const nodeGuardLines = [
    `(() => {`,
    `  const origBinding = process.binding;`,
    `  process.binding = function(name) {`,
    `    if (/^(?:spawn_sync|process_wrap|tcp_wrap|pipe_wrap|cares_wrap|inspector)$/i.test(String(name || ''))) {`,
    `      throw new Error('Sandbox runtime permission denied for restricted process.binding: ' + name);`,
    `    }`,
    `    return origBinding.apply(process, arguments);`,
    `  };`,
    `  process.dlopen = function() { throw new Error('Sandbox runtime permission denied for process.dlopen'); };`,
    ...(!allowNetwork
      ? [
          `  const Mod = require('module');`,
          `  const origLoad = Mod._load;`,
          `  const BLOCKED_NET = new Set(['net', 'http', 'https', 'http2', 'tls', 'dgram', 'dns', 'child_process', 'worker_threads', 'inspector', 'node:net', 'node:http', 'node:https', 'node:http2', 'node:tls', 'node:dgram', 'node:dns', 'node:child_process', 'node:worker_threads', 'node:inspector']);`,
          `  Mod._load = function(request) {`,
          `    if (BLOCKED_NET.has(String(request || ''))) {`,
          `      throw new Error('Sandbox runtime permission denied (offline module blocked): ' + request);`,
          `    }`,
          `    return origLoad.apply(this, arguments);`,
          `  };`,
          `  globalThis.fetch = async () => { throw new Error('Sandbox runtime permission denied: offline fetch() is disabled'); };`,
          `  globalThis.WebSocket = class { constructor() { throw new Error('Sandbox runtime permission denied: offline WebSocket is disabled'); } };`,
        ]
      : []),
    `})();`,
  ];

  return [
    ...nodeGuardLines,
    `globalThis.require = require;`,
    `globalThis.outputTable = function(rows) { process.stdout.write(${JSON.stringify(TABLE_SENTINEL)} + JSON.stringify(rows) + "\\n"); };`,
    `globalThis.aikb_table = globalThis.outputTable;`,
    `const _ret = (0, eval)(${JSON.stringify(code)});`,
    `if (_ret !== undefined && _ret !== null && typeof _ret !== 'function') {`,
    `  try { process.stdout.write("\\n__AIKB_RET__:" + (typeof _ret === 'object' ? JSON.stringify(_ret) : String(_ret))); } catch {}`,
    `}`,
  ].join('\n');
}

export function createExpressSandboxRuntime({
  baseDir = path.join(process.cwd(), '.data', 'workspaces'),
  snapshotsDir = path.join(process.cwd(), '.data', 'workspace-snapshots'),
  idleTtlMs = DEFAULT_IDLE_TTL_MS,
  pythonBin = process.env.AIKB_PYTHON_BIN || 'python3',
  nodeBin = process.execPath || 'node',
  bwrapBin = process.env.AIKB_BWRAP_BIN || 'bwrap',
  getProxyEnv = null,
  egressProxy = null,
  requireIsolation = undefined,
  allowUnisolatedDev = undefined,
  enableBwrap = String(process.env.AIKB_ENABLE_BWRAP || '1') !== '0',
  bwrapProbe = null,
  spawnImpl = spawn,
  onBeforeHibernate = null,
  objectStore = null,
  sealSecret = '',
} = {}) {
  const leases = new Map();
  const networkPolicies = new Map();
  const unixBridges = new Map();

  const isolationPolicy = resolveSandboxIsolationPolicy({
    requireIsolation,
    allowUnisolatedDev,
  });
  const effectiveRequireIsolation = isolationPolicy.requireIsolation;
  const effectiveAllowDev = isolationPolicy.allowUnisolatedDev;

  fs.mkdirSync(baseDir, { recursive: true });
  fs.mkdirSync(snapshotsDir, { recursive: true });

  const bwrapCheck = enableBwrap
    ? (bwrapProbe || probeBwrapAvailability({ bwrapBin }))
    : { available: false, reason: 'disabled' };
  const nodePermFlag = detectNodePermissionFlag(nodeBin);

  const resolveWorkspaceRoot = workspaceId => {
    const id = normalizeWorkspaceId(workspaceId);
    const target = path.resolve(baseDir, id);
    const baseReal = fs.realpathSync(baseDir);
    if (target !== baseReal && !target.startsWith(baseReal + path.sep)) {
      throw new Error('Workspace path escapes base directory.');
    }
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    const targetReal = fs.realpathSync(target);
    if (!targetReal.startsWith(baseReal + path.sep)) {
      throw new Error('Workspace realpath escapes base directory.');
    }
    for (const sub of ['.tmp', '.aikb-net', 'artifacts', path.join('handoff', 'downloads'), path.join('handoff', 'uploads')]) {
      const subDir = path.join(targetReal, sub);
      if (!fs.existsSync(subDir)) {
        fs.mkdirSync(subDir, { recursive: true });
      }
    }
    return { id, rootReal: targetReal };
  };

  const getHandoffDirs = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    return {
      workspaceId: id,
      downloadsDir: path.join(rootReal, 'handoff', 'downloads'),
      uploadsDir: path.join(rootReal, 'handoff', 'uploads'),
    };
  };

  const resolveSafeTarget = (rootReal, relPath, { allowEmpty = false, mustExistParent = false } = {}) => {
    const norm = normalizeWorkspaceRelPath(relPath, { allowEmpty });
    if (norm === null || (!allowEmpty && !norm)) {
      throw new Error(`Invalid workspace path: "${String(relPath || '')}"`);
    }
    if (!norm) return { relPath: '', absPath: rootReal };
    const absPath = path.resolve(rootReal, norm);
    if (absPath !== rootReal && !absPath.startsWith(rootReal + path.sep)) {
      throw new Error('Resolved path escapes workspace root.');
    }
    if (fs.existsSync(absPath)) {
      const lstat = fs.lstatSync(absPath);
      if (lstat.isSymbolicLink()) {
        throw new Error('Symbolic links inside workspace are not permitted.');
      }
      const real = fs.realpathSync(absPath);
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
        throw new Error('Target realpath escapes workspace root.');
      }
    } else if (mustExistParent) {
      const parent = path.dirname(absPath);
      if (fs.existsSync(parent)) {
        const parentReal = fs.realpathSync(parent);
        if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
          throw new Error('Parent realpath escapes workspace root.');
        }
      }
    }
    return { relPath: norm, absPath };
  };

  const resolveLocalIsolationTier = () => {
    if (bwrapCheck.available) return 'linux_bwrap';
    if (effectiveAllowDev && !effectiveRequireIsolation) return 'dev_opt_in';
    return 'isolation_blocked';
  };

  const touchLease = (id, state = 'warm') => {
    const now = Date.now();
    const prev = leases.get(id) || {};
    const entry = {
      workspaceId: id,
      status: state,
      networkPolicy: networkPolicies.get(id) || 'offline',
      isolationTier: resolveLocalIsolationTier(),
      createdAt: prev.createdAt || new Date(now).toISOString(),
      lastActivityAt: new Date(now).toISOString(),
      lastActivityMs: now,
      lastSnapshotAt: prev.lastSnapshotAt || '',
      lastSnapshotFormat: prev.lastSnapshotFormat || '',
    };
    leases.set(id, entry);
    return entry;
  };

  const taintStates = new Map();
  const feavlByWorkspace = new Map();
  const workspaceManifestStates = new Map();
  const elisionStats = {
    elidedSnapshots: 0,
    committedSnapshots: 0,
    estimatedBytesSaved: 0,
    noopWritesElided: 0,
    readOnlyOps: 0,
    deltasComputed: 0,
    deltasApplied: 0,
  };

  const getWorkspaceFeavlHistory = id => {
    let hist = feavlByWorkspace.get(id);
    if (!hist) {
      hist = createFeavlDocHistoryStore({ maxVersionsPerDoc: 40 });
      feavlByWorkspace.set(id, hist);
    }
    return hist;
  };

  const readWorkspaceTaintFile = (id, rootReal) => {
    const taintFile = path.join(rootReal, '.aikb-taint.json');
    if (fs.existsSync(taintFile)) {
      try {
        const parsed = normalizeWorkspaceTaintMap(JSON.parse(fs.readFileSync(taintFile, 'utf8')));
        taintStates.set(id, parsed);
        return parsed;
      } catch (_err) { logSwallowed('server-sandbox:L737', _err); }
    }
    const existing = taintStates.get(id);
    if (existing) return existing;
    const clean = normalizeWorkspaceTaintMap();
    taintStates.set(id, clean);
    return clean;
  };

  const writeWorkspaceTaintFile = (id, rootReal, nextState) => {
    const norm = normalizeWorkspaceTaintMap(nextState);
    taintStates.set(id, norm);
    try {
      fs.writeFileSync(path.join(rootReal, '.aikb-taint.json'), JSON.stringify(norm, null, 2), 'utf8');
    } catch (_err) { logSwallowed('server-sandbox:L751', _err); }
    if (norm.workspaceTainted) {
      networkPolicies.set(id, 'offline');
    }
    return norm;
  };

  const getWorkspaceTaintStatus = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const state = readWorkspaceTaintFile(id, rootReal);
    return {
      workspaceId: id,
      ...state,
      taintDigest: getWorkspaceTaintDigest(state),
    };
  };

  const markWorkspaceTainted = (workspaceId = DEFAULT_WORKSPACE_ID, { path: filePath = '', source = 'external', reason = '', contentDigest = '' } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const current = readWorkspaceTaintFile(id, rootReal);
    const updated = markWorkspaceFileTainted(current, filePath, { source, reason, contentDigest });
    return writeWorkspaceTaintFile(id, rootReal, updated);
  };

  const clearWorkspaceTaint = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const clean = normalizeWorkspaceTaintMap();
    taintStates.set(id, clean);
    try {
      const p = path.join(rootReal, '.aikb-taint.json');
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (_err) { logSwallowed('server-sandbox:L782', _err); }
    return clean;
  };

  const provenanceStates = new Map();

  const readWorkspaceProvenanceFile = (id, rootReal) => {
    const provFile = path.join(rootReal, '.aikb-provenance.json');
    if (fs.existsSync(provFile)) {
      try {
        const parsed = normalizeWorkspaceProvenanceManifest(JSON.parse(fs.readFileSync(provFile, 'utf8')));
        provenanceStates.set(id, parsed);
        return parsed;
      } catch (_err) { logSwallowed('server-sandbox:L795', _err); }
    }
    const existing = provenanceStates.get(id);
    if (existing) return existing;
    const empty = normalizeWorkspaceProvenanceManifest();
    provenanceStates.set(id, empty);
    return empty;
  };

  const writeWorkspaceProvenanceFile = (id, rootReal, nextManifest) => {
    const norm = normalizeWorkspaceProvenanceManifest(nextManifest);
    provenanceStates.set(id, norm);
    try {
      fs.writeFileSync(path.join(rootReal, '.aikb-provenance.json'), JSON.stringify(norm, null, 2), 'utf8');
    } catch (_err) { logSwallowed('server-sandbox:L809', _err); }
    return norm;
  };

  const getWorkspaceProvenanceStatus = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const manifest = readWorkspaceProvenanceFile(id, rootReal);
    return {
      ok: true,
      workspaceId: id,
      ...manifest,
    };
  };

  const endorseWorkspaceArtifact = (workspaceId = DEFAULT_WORKSPACE_ID, relPath = '', { endorsementId = '', endorsedBy = 'passkey_hitl' } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const norm = normalizeWorkspaceRelPath(relPath);
    if (!norm) return { ok: false, error: 'Invalid artifact path' };
    const manifest = readWorkspaceProvenanceFile(id, rootReal);
    const existing = manifest.artifacts?.[norm];
    if (!existing) {
      return { ok: false, error: `No provenance record found for "${norm}"` };
    }
    const { ok, provenance, error } = endorseLibOsArtifact(existing, { endorsementId, endorsedBy });
    if (!ok) return { ok: false, error: error || 'Endorsement failed' };
    manifest.artifacts[norm] = provenance;
    manifest.updatedAt = provenance.endorsedAt || new Date().toISOString();
    writeWorkspaceProvenanceFile(id, rootReal, manifest);
    return {
      ok: true,
      workspaceId: id,
      path: norm,
      provenance,
    };
  };

  const setWorkspaceNetworkPolicy = (workspaceId = DEFAULT_WORKSPACE_ID, policy = 'offline', { allowTaintedOverride = false } = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    let norm = normalizeNetworkPolicy(policy);
    const { rootReal } = resolveWorkspaceRoot(id);
    const taintState = readWorkspaceTaintFile(id, rootReal);
    if (taintState.workspaceTainted && norm === 'egress_proxy' && !allowTaintedOverride) {
      norm = 'offline';
    }
    networkPolicies.set(id, norm);
    touchLease(id, leases.get(id)?.status || 'warm');
    return { ok: true, workspaceId: id, networkPolicy: norm, forcedOfflineByTaint: Boolean(taintState.workspaceTainted && norm === 'offline') };
  };

  const getWorkspaceNetworkPolicy = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const id = normalizeWorkspaceId(workspaceId);
    const { rootReal } = resolveWorkspaceRoot(id);
    const taintState = readWorkspaceTaintFile(id, rootReal);
    if (taintState.workspaceTainted && networkPolicies.get(id) !== 'egress_proxy') {
      return 'offline';
    }
    return networkPolicies.get(id) || 'offline';
  };

  const ensureWorkspaceCaCertFile = (rootReal) => {
    const caPem = typeof egressProxy?.getCaCertPem === 'function' ? String(egressProxy.getCaCertPem() || '').trim() : '';
    if (!caPem) return '';
    const netDir = path.join(rootReal, '.aikb-net');
    fs.mkdirSync(netDir, { recursive: true });
    const caPath = path.join(netDir, 'ca.pem');
    try {
      const existing = fs.existsSync(caPath) ? fs.readFileSync(caPath, 'utf8') : '';
      if (existing !== caPem) {
        fs.writeFileSync(caPath, caPem, { encoding: 'utf8', mode: 0o644 });
      }
      return caPath;
    } catch (_err) { logSwallowed('server-sandbox:L880', _err); return ''; }
  };

  const ensureWorkspaceUnixEgressBridge = async (id, rootReal, runId = '') => {
    ensureWorkspaceCaCertFile(rootReal);
    if (!egressProxy) return null;
    const cleanRunId = String(runId || '').trim();
    const sockPath = path.join(rootReal, '.aikb-net', 'proxy.sock');
    if (cleanRunId && typeof egressProxy.createRunUnixBridge === 'function' && egressProxy.getRunAllowedDomains?.(cleanRunId)) {
      const bridge = await egressProxy.createRunUnixBridge(cleanRunId, sockPath);
      unixBridges.set(id, bridge);
      return bridge;
    }
    if (typeof egressProxy.createUnixBridge !== 'function') return null;
    const bridge = await egressProxy.createUnixBridge(sockPath);
    unixBridges.set(id, bridge);
    return bridge;
  };

  const closeWorkspaceUnixEgressBridge = async id => {
    const bridge = unixBridges.get(id);
    if (bridge) {
      unixBridges.delete(id);
      await bridge.close().catch(() => {});
    }
  };

  const enforceSandboxProgentPolicy = (toolName, args, opts = {}) => {
    if (!opts?.progentPolicy || opts?.progentAuthorized) return null;
    const verdict = evaluateProgentToolCall(opts.progentPolicy, toolName, args, opts);
    if (!verdict.ok && verdict.policyViolated) {
      return {
        ok: false,
        blocked: verdict.decision === 'deny',
        requiresApproval: verdict.requiresReauth,
        requiresPasskey: verdict.requiresReauth,
        progentReauth: verdict.requiresReauth,
        progentViolation: verdict.violationKind,
        policy: `progent:${verdict.violationKind}`,
        error: verdict.reason,
      };
    }
    return null;
  };

  const scanWorkspaceManifest = (id, rootReal) => {
    const listed = listFilesRecursive(rootReal, rootReal, '', [], MAX_TAR_ARCHIVE_FILES);
    const prev = workspaceManifestStates.get(id) || null;
    const prevFiles = prev?.files || {};
    const nextFiles = {};
    for (const f of listed) {
      if (isEphemeralWorkspacePath(f.path)) continue;
      const old = prevFiles[f.path];
      if (
        old &&
        old.size === f.bytes &&
        old.mtimeMs === f.mtimeMs &&
        old.mode === f.mode &&
        old.sha256
      ) {
        nextFiles[f.path] = old;
        continue;
      }
      const abs = path.join(rootReal, f.path);
      try {
        const lstat = fs.lstatSync(abs);
        if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
        if (lstat.size > MAX_TAR_SINGLE_FILE_BYTES) continue;
        const data = fs.readFileSync(abs);
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');
        nextFiles[f.path] = {
          path: f.path,
          size: f.bytes,
          mtimeMs: f.mtimeMs,
          mode: f.mode,
          sha256,
          binary: !isLikelyUtf8TextBytes(data),
        };
      } catch (_err) { logSwallowed('server-sandbox:L960', _err); }
    }

    const taintDigest = getWorkspaceTaintDigest(readWorkspaceTaintFile(id, rootReal));
    const manifestHash = computeManifestFingerprint(nextFiles, { taintDigest });

    if (!prev) {
      const initEpoch = Object.keys(nextFiles).length > 0 ? 1 : 0;
      const created = {
        workspaceId: id,
        stateEpoch: initEpoch,
        manifestHash,
        files: nextFiles,
        lastSnapshotEpoch: -1,
        lastSnapshotManifestHash: '',
        lastSnapshotMeta: null,
        epochHistory: new Map([[initEpoch, { files: nextFiles, manifestHash, at: Date.now() }]]),
      };
      workspaceManifestStates.set(id, created);
      const emptyDiff = diffWorkspaceManifests({}, nextFiles);
      return { state: created, diff: emptyDiff, initialized: true };
    }

    const diff = diffWorkspaceManifests(prev.files, nextFiles);
    const metaChanged = manifestHash !== prev.manifestHash;
    if (diff.changed || metaChanged) {
      prev.stateEpoch += 1;
      prev.files = nextFiles;
      prev.manifestHash = manifestHash;
      prev.epochHistory.set(prev.stateEpoch, {
        files: nextFiles,
        manifestHash,
        at: Date.now(),
      });
      if (prev.epochHistory.size > DEFAULT_EPOCH_HISTORY_LIMIT) {
        const oldestKey = prev.epochHistory.keys().next().value;
        if (oldestKey !== undefined) prev.epochHistory.delete(oldestKey);
      }
    } else {
      // Same byte contents & mode: refresh stat mtimeMs cache without bumping recovery epoch
      prev.files = nextFiles;
    }
    return { state: prev, diff, initialized: false };
  };

  const getWorkspaceStateEpoch = (workspaceId = DEFAULT_WORKSPACE_ID, { refresh = true } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const state = refresh || !workspaceManifestStates.has(id)
      ? scanWorkspaceManifest(id, rootReal).state
      : workspaceManifestStates.get(id);
    return {
      ok: true,
      workspaceId: id,
      stateEpoch: state.stateEpoch,
      manifestHash: state.manifestHash,
      fileCount: Object.keys(state.files || {}).length,
      lastSnapshotEpoch: state.lastSnapshotEpoch,
      dirty: state.stateEpoch !== state.lastSnapshotEpoch || state.manifestHash !== state.lastSnapshotManifestHash,
    };
  };

  const computeWorkspaceDelta = (
    workspaceId = DEFAULT_WORKSPACE_ID,
    { sinceEpoch = -1, sinceHash = '', maxDeltaBytes = DEFAULT_MAX_DELTA_BYTES } = {}
  ) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const { state } = scanWorkspaceManifest(id, rootReal);
    const parsedEpoch = Number(sinceEpoch);
    if (
      Number.isFinite(parsedEpoch) &&
      parsedEpoch >= 0 &&
      parsedEpoch === state.stateEpoch &&
      (!sinceHash || sinceHash === state.manifestHash)
    ) {
      return {
        ok: true,
        mode: 'none',
        format: CRAB_DELTA_FORMAT,
        workspaceId: id,
        baseEpoch: parsedEpoch,
        targetEpoch: state.stateEpoch,
        targetManifestHash: state.manifestHash,
        upserts: [],
        deletes: [],
        totalDeltaBytes: 0,
        fallbackToFull: false,
      };
    }

    const baseSnap = Number.isFinite(parsedEpoch) ? state.epochHistory.get(parsedEpoch) : null;
    if (!baseSnap) {
      return {
        ok: true,
        mode: 'full',
        format: CRAB_DELTA_FORMAT,
        workspaceId: id,
        baseEpoch: Number.isFinite(parsedEpoch) ? parsedEpoch : -1,
        targetEpoch: state.stateEpoch,
        targetManifestHash: state.manifestHash,
        upserts: [],
        deletes: [],
        totalDeltaBytes: 0,
        fallbackToFull: true,
      };
    }

    const diff = diffWorkspaceManifests(baseSnap.files, state.files);
    if (!diff.changed && state.manifestHash === baseSnap.manifestHash) {
      return {
        ok: true,
        mode: 'none',
        format: CRAB_DELTA_FORMAT,
        workspaceId: id,
        baseEpoch: parsedEpoch,
        targetEpoch: state.stateEpoch,
        targetManifestHash: state.manifestHash,
        upserts: [],
        deletes: [],
        totalDeltaBytes: 0,
        fallbackToFull: false,
      };
    }

    const upserts = [];
    let totalDeltaBytes = 0;
    let fallbackToFull = false;
    for (const relPath of [...diff.added, ...diff.modified]) {
      const abs = path.join(rootReal, relPath);
      try {
        const lstat = fs.lstatSync(abs);
        if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
        const buf = fs.readFileSync(abs);
        totalDeltaBytes += buf.byteLength;
        if (totalDeltaBytes > maxDeltaBytes) {
          fallbackToFull = true;
          break;
        }
        const entry = state.files[relPath];
        upserts.push({
          path: relPath,
          contentB64: buf.toString('base64'),
          sha256: entry?.sha256 || crypto.createHash('sha256').update(buf).digest('hex'),
          size: buf.byteLength,
          mode: lstat.mode & 0o777,
          mtimeMs: Math.round(lstat.mtimeMs),
          binary: entry?.binary ?? !isLikelyUtf8TextBytes(buf),
        });
      } catch {
        fallbackToFull = true;
        break;
      }
    }

    if (fallbackToFull) {
      return {
        ok: true,
        mode: 'full',
        format: CRAB_DELTA_FORMAT,
        workspaceId: id,
        baseEpoch: parsedEpoch,
        targetEpoch: state.stateEpoch,
        targetManifestHash: state.manifestHash,
        upserts: [],
        deletes: [],
        totalDeltaBytes,
        fallbackToFull: true,
      };
    }

    elisionStats.deltasComputed += 1;
    return {
      ok: true,
      mode: 'delta',
      format: CRAB_DELTA_FORMAT,
      workspaceId: id,
      baseEpoch: parsedEpoch,
      targetEpoch: state.stateEpoch,
      targetManifestHash: state.manifestHash,
      upserts,
      deletes: [...diff.deleted],
      totalDeltaBytes,
      fallbackToFull: false,
      taintState: readWorkspaceTaintFile(id, rootReal),
      provenanceManifest: readWorkspaceProvenanceFile(id, rootReal),
    };
  };

  const applyWorkspaceDelta = async (workspaceId = DEFAULT_WORKSPACE_ID, delta = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const upserts = Array.isArray(delta?.upserts) ? delta.upserts : [];
    const deletes = Array.isArray(delta?.deletes) ? delta.deletes : [];
    let appliedUpserts = 0;
    let appliedDeletes = 0;

    for (const delPathRaw of deletes) {
      const norm = normalizeManifestPath(delPathRaw);
      if (!norm) {
        return { ok: false, blocked: true, error: 'Rejected unsafe delete path in workspace delta.' };
      }
      if (norm === '.aikb-provenance.json' || norm === '.aikb-taint.json' || norm.startsWith('.aikb-net/')) continue;
      try {
        const { absPath } = resolveSafeTarget(rootReal, norm, { mustExistParent: true });
        if (fs.existsSync(absPath)) {
          const lstat = fs.lstatSync(absPath);
          if (!lstat.isSymbolicLink() && lstat.isFile()) {
            fs.unlinkSync(absPath);
            appliedDeletes += 1;
          }
        }
      } catch (_err) { logSwallowed('server-sandbox:L1169', _err); }
    }

    for (const item of upserts) {
      const norm = normalizeManifestPath(item?.path || '');
      if (!norm) {
        return { ok: false, blocked: true, error: 'Rejected unsafe upsert path in workspace delta.' };
      }
      if (norm === '.aikb-provenance.json' || norm === '.aikb-taint.json' || norm.startsWith('.aikb-net/')) continue;
      if (typeof item?.contentB64 !== 'string') continue;
      try {
        const data = Buffer.from(item.contentB64, 'base64');
        if (data.byteLength > MAX_TAR_SINGLE_FILE_BYTES) continue;
        const { absPath } = resolveSafeTarget(rootReal, norm, { mustExistParent: true });
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        const parentReal = fs.realpathSync(path.dirname(absPath));
        if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) continue;
        fs.writeFileSync(absPath, data);
        if (item.mode && (item.mode & 0o111)) {
          try { fs.chmodSync(absPath, item.mode); } catch (_err) { logSwallowed('server-sandbox:L1188', _err); }
        }
        appliedUpserts += 1;
      } catch (_err) { logSwallowed('server-sandbox:L1191', _err); }
    }

    if (delta?.taintState?.workspaceTainted) {
      writeWorkspaceTaintFile(id, rootReal, delta.taintState);
    }
    if (delta?.provenanceManifest && typeof delta.provenanceManifest === 'object') {
      writeWorkspaceProvenanceFile(id, rootReal, delta.provenanceManifest);
    }

    const scanRes = scanWorkspaceManifest(id, rootReal);
    elisionStats.deltasApplied += 1;
    touchLease(id, 'warm');
    return {
      ok: true,
      applied: true,
      format: CRAB_DELTA_FORMAT,
      workspaceId: id,
      upsertsCount: appliedUpserts,
      deletesCount: appliedDeletes,
      stateEpoch: scanRes.state.stateEpoch,
      manifestHash: scanRes.state.manifestHash,
    };
  };

  const getCheckpointElisionStats = (workspaceId = '') => {
    const id = workspaceId ? normalizeWorkspaceId(workspaceId) : '';
    const wsState = id ? workspaceManifestStates.get(id) || null : null;
    return {
      ...elisionStats,
      ...(wsState
        ? {
            workspaceId: id,
            stateEpoch: wsState.stateEpoch,
            manifestHash: wsState.manifestHash,
            lastSnapshotEpoch: wsState.lastSnapshotEpoch,
            dirty: wsState.stateEpoch !== wsState.lastSnapshotEpoch,
          }
        : {}),
    };
  };

  const ensureWorkspace = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const existingFiles = listFilesRecursive(rootReal);
    if (existingFiles.length === 0) {
      await hydrate(id).catch(() => {});
    }
    readWorkspaceTaintFile(id, rootReal);
    if (!workspaceManifestStates.has(id)) {
      scanWorkspaceManifest(id, rootReal);
    }
    const lease = touchLease(id, 'warm');
    return { workspaceId: id, rootDir: rootReal, lease };
  };

  const listFiles = async (workspaceId = DEFAULT_WORKSPACE_ID, dirPath = '', opts = {}) => {
    const progentBlock = enforceSandboxProgentPolicy('vm_list_files', { dirPath }, opts);
    if (progentBlock) return progentBlock;
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    const { absPath, relPath } = resolveSafeTarget(rootReal, dirPath === '.' ? '' : dirPath, { allowEmpty: true });
    touchLease(id, 'warm');
    elisionStats.readOnlyOps += 1;
    if (!fs.existsSync(absPath)) {
      return { ok: true, workspaceId: id, dirPath: relPath, files: [] };
    }
    const st = fs.statSync(absPath);
    if (!st.isDirectory()) {
      return { ok: false, error: 'Target path is not a directory.' };
    }
    const files = listFilesRecursive(rootReal, absPath, relPath, [], 2000);
    return { ok: true, workspaceId: id, dirPath: relPath, files };
  };

  const readFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, maxChars = 16_000, opts = {}) => {
    const progentBlock = enforceSandboxProgentPolicy('vm_read_file', { path: relPath, maxChars }, opts);
    if (progentBlock) return progentBlock;
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    let safeTarget;
    try {
      safeTarget = resolveSafeTarget(rootReal, relPath);
    } catch (err) {
      return { ok: false, error: String(err?.message || 'Invalid workspace file path') };
    }
    const { relPath: norm, absPath } = safeTarget;
    touchLease(id, 'warm');
    if (!fs.existsSync(absPath)) {
      return { ok: false, error: `File not found: ${norm}` };
    }
    const st = fs.statSync(absPath);
    if (!st.isFile()) {
      return { ok: false, error: `Path is not a file: ${norm}` };
    }
    if (st.size > 400_000) {
      return { ok: false, error: `File exceeds 400000 bytes read limit.` };
    }
    const rawBuf = fs.readFileSync(absPath);
    if (!isLikelyUtf8TextBytes(rawBuf)) {
      return {
        ok: false,
        binary: true,
        bytes: st.size,
        error: `File "${norm}" is binary (${st.size} bytes). Use Python or workspace tools to inspect binary artifacts.`,
      };
    }
    const raw = rawBuf.toString('utf8');
    const provManifest = readWorkspaceProvenanceFile(id, rootReal);
    if (provManifest.artifacts?.[norm] || classifyWorkspaceArtifactKind(norm) === 'workspace_skill' || opts?.claimedTrustRole) {
      const readAdmission = evaluateLibOsOperationAdmission({
        toolName: 'vm_read_file',
        args: { path: norm },
        currentRunId: String(opts?.runId || ''),
        authorRole: opts?.authorRole || 'worker',
        claimedTrustRole: opts?.claimedTrustRole || '',
        workspaceProvenance: provManifest,
        targetContentsByPath: { [norm]: raw },
        confirmed: Boolean(opts?.confirmed),
      });
      if (!readAdmission.allowed) {
        return {
          ok: false,
          workspaceId: id,
          blocked: readAdmission.decision === 'block',
          requiresApproval: Boolean(readAdmission.requireHitl),
          requiresPasskey: Boolean(readAdmission.requiresPasskey),
          requiresEndorsement: Boolean(readAdmission.requiresEndorsement),
          tampered: Boolean(readAdmission.tampered),
          privilegeEscalationDetected: Boolean(readAdmission.privilegeEscalationDetected),
          policy: readAdmission.policy,
          error: readAdmission.reason,
        };
      }
    }
    const cap = Math.max(256, Math.min(80_000, Number(maxChars) || 16_000));
    const truncated = raw.length > cap;
    return {
      ok: true,
      workspaceId: id,
      path: norm,
      bytes: st.size,
      truncated,
      content: truncated ? raw.slice(0, cap) : raw,
      ...(provManifest.artifacts?.[norm] ? { provenance: provManifest.artifacts[norm] } : {}),
      updatedAt: new Date(st.mtimeMs).toISOString(),
    };
  };

  const writeFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, content = '', opts = {}) => {
    const progentBlock = enforceSandboxProgentPolicy('vm_write_file', { path: relPath, content }, opts);
    if (progentBlock) return progentBlock;
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    let safeTarget;
    try {
      safeTarget = resolveSafeTarget(rootReal, relPath, { mustExistParent: true });
    } catch (err) {
      return { ok: false, error: String(err?.message || 'Invalid workspace file path') };
    }
    const { relPath: norm, absPath } = safeTarget;
    if (norm === '.aikb-provenance.json' || norm === '.aikb-taint.json' || norm.startsWith('.aikb-net/')) {
      return {
        ok: false,
        blocked: true,
        policy: 'agent_libos_manifest_protected',
        error: `Protected Agent libOS metadata file "${norm}" cannot be modified by workspace tools.`,
      };
    }
    const currentProv = readWorkspaceProvenanceFile(id, rootReal);
    const writeAdmission = evaluateLibOsOperationAdmission({
      toolName: 'vm_write_file',
      args: { path: norm },
      currentRunId: String(opts?.runId || ''),
      authorRole: opts?.authorRole || 'worker',
      claimedTrustRole: opts?.claimedTrustRole || '',
      workspaceProvenance: currentProv,
      confirmed: Boolean(opts?.confirmed),
    });
    if (!writeAdmission.allowed) {
      return {
        ok: false,
        workspaceId: id,
        blocked: writeAdmission.decision === 'block',
        requiresApproval: Boolean(writeAdmission.requireHitl),
        requiresPasskey: Boolean(writeAdmission.requiresPasskey),
        requiresEndorsement: Boolean(writeAdmission.requiresEndorsement),
        privilegeEscalationDetected: Boolean(writeAdmission.privilegeEscalationDetected),
        policy: writeAdmission.policy,
        error: writeAdmission.reason,
      };
    }
    const dataBuf = Buffer.isBuffer(content)
      ? content
      : content instanceof Uint8Array
        ? Buffer.from(content)
        : Buffer.from(typeof content === 'string' ? content : String(content ?? ''), 'utf8');
    if (dataBuf.byteLength > 2 * 1024 * 1024) {
      return { ok: false, error: 'File write exceeds 2MB workspace file limit.' };
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const parentReal = fs.realpathSync(path.dirname(absPath));
    if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
      return { ok: false, error: 'Target parent escapes workspace root.' };
    }
    const hist = getWorkspaceFeavlHistory(id);
    const isTextWrite = typeof content === 'string' || isLikelyUtf8TextBytes(dataBuf);
    let unchangedBytes = false;
    if (fs.existsSync(absPath)) {
      try {
        const prevBuf = fs.readFileSync(absPath);
        unchangedBytes = prevBuf.equals(dataBuf);
        if (isTextWrite && !hist.hasDoc(norm) && isLikelyUtf8TextBytes(prevBuf)) {
          hist.commitVersion(norm, prevBuf.toString('utf8'), { source: 'sandbox_base' });
        }
      } catch (_err) { logSwallowed('server-sandbox:L1403', _err); }
    }
    if (!unchangedBytes) {
      fs.writeFileSync(absPath, dataBuf);
    }
    const st = fs.statSync(absPath);
    let feavlMeta = null;
    if (isTextWrite) {
      const nextText = typeof content === 'string' ? content : dataBuf.toString('utf8');
      const rev = hist.commitVersion(norm, nextText, {
        source: opts?.source || 'sandbox_write',
        reason: opts?.reason || '',
        updatedAt: new Date(st.mtimeMs).toISOString(),
      });
      feavlMeta = {
        version: rev.version,
        rootId: rev.rootId,
        hash61: rev.hash61,
        deduplicated: rev.deduplicated,
      };
    }
    const contentSha256 = crypto.createHash('sha256').update(dataBuf).digest('hex');
    if (opts?.tainted) {
      markWorkspaceTainted(id, {
        path: norm,
        source: opts.taintSource || 'external',
        reason: opts.taintReason || 'Written during tainted execution context',
        contentDigest: contentSha256.slice(0, 16),
      });
    }
    const currentTaint = readWorkspaceTaintFile(id, rootReal);
    const provUpsert = upsertWorkspaceArtifactProvenance(readWorkspaceProvenanceFile(id, rootReal), {
      artifactKey: norm,
      artifactKind: opts?.artifactKind || classifyWorkspaceArtifactKind(norm),
      contentDigestSha256: contentSha256,
      runId: String(opts?.runId || ''),
      jobId: String(opts?.jobId || ''),
      stepSeq: Number(opts?.stepSeq || 0),
      round: Number(opts?.round || 0),
      toolName: opts?.toolName || (opts?.source === 'sandbox_edit' ? 'vm_edit_file' : 'vm_write_file'),
      authorRole: opts?.authorRole || (opts?.tainted ? 'external_untrusted' : 'worker'),
      claimedTrustRole: opts?.claimedTrustRole || '',
      selfAuthored: opts?.selfAuthored !== false,
      tainted: Boolean(opts?.tainted || currentTaint?.workspaceTainted),
      taintReason: opts?.taintReason || '',
      stepEvidenceHash: String(opts?.stepEvidenceHash || ''),
      parentEvidenceHash: String(opts?.parentEvidenceHash || ''),
      endorsed: Boolean(opts?.endorsed && opts?.endorsedBy),
      endorsedBy: String(opts?.endorsedBy || ''),
      endorsedAt: String(opts?.endorsedAt || ''),
      endorsementId: String(opts?.endorsementId || ''),
    });
    writeWorkspaceProvenanceFile(id, rootReal, provUpsert.manifest);
    const scanRes = scanWorkspaceManifest(id, rootReal);
    if (unchangedBytes && !scanRes.diff?.changed) {
      elisionStats.noopWritesElided += 1;
    }
    touchLease(id, 'warm');
    return {
      ok: true,
      workspaceId: id,
      path: norm,
      bytes: st.size,
      tainted: Boolean(opts?.tainted),
      provenance: provUpsert.record,
      updatedAt: new Date(st.mtimeMs).toISOString(),
      mutated: Boolean(scanRes.diff?.changed),
      noopWrite: Boolean(unchangedBytes && !scanRes.diff?.changed),
      stateEpoch: scanRes.state.stateEpoch,
      manifestHash: scanRes.state.manifestHash,
      ...(feavlMeta ? { feavl: feavlMeta } : {}),
    };
  };

  const editFile = async (workspaceId = DEFAULT_WORKSPACE_ID, relPath, oldText, newText, opts = {}) => {
    const progentBlock = enforceSandboxProgentPolicy('vm_edit_file', { path: relPath, oldText, newText }, opts);
    if (progentBlock) return progentBlock;
    const existing = await readFile(workspaceId, relPath, 400_000);
    if (!existing.ok) return existing;
    if (!existing.content.includes(oldText)) {
      return { ok: false, error: `Could not find target text in ${existing.path}.` };
    }
    const updated = existing.content.replace(oldText, newText);
    return writeFile(workspaceId, existing.path, updated, { ...opts, source: opts?.source || 'sandbox_edit' });
  };

  const getFileHistory = (workspaceId = DEFAULT_WORKSPACE_ID, relPath = '') => {
    const id = normalizeWorkspaceId(workspaceId);
    const hist = getWorkspaceFeavlHistory(id);
    if (relPath) {
      const norm = normalizeWorkspaceRelPath(relPath);
      if (!norm) return { ok: false, error: 'Invalid workspace file path' };
      return {
        ok: true,
        workspaceId: id,
        path: norm,
        versions: hist.listVersions(norm),
        stats: hist.getStats(norm),
      };
    }
    return {
      ok: true,
      workspaceId: id,
      files: hist.listDocKeys().map(p => ({ path: p, versions: hist.listVersions(p) })),
      stats: hist.getStats(),
    };
  };

  const diffFileVersions = (workspaceId = DEFAULT_WORKSPACE_ID, relPath = '', fromVer = 'base', toVer = 'latest') => {
    const id = normalizeWorkspaceId(workspaceId);
    const norm = normalizeWorkspaceRelPath(relPath);
    if (!norm) return { ok: false, error: 'Invalid workspace file path' };
    return getWorkspaceFeavlHistory(id).diffVersions(norm, fromVer, toVer);
  };

  const buildCommandExecutionSpec = async ({
    id,
    rootReal,
    command,
    args,
    cwdRel = '',
    allowNetwork = false,
    runId = '',
    extraEnv = null,
  }) => {
    const cleanRunId = String(runId || '').trim();
    const runScopeInfo = cleanRunId && egressProxy?.getRunAllowedDomains?.(cleanRunId)
      ? egressProxy.getRunAllowedDomains(cleanRunId)
      : null;
    const netAllowedByScope = runScopeInfo ? runScopeInfo.allowExternalNetwork !== false : true;
    const useEgress = Boolean(netAllowedByScope && (allowNetwork || getWorkspaceNetworkPolicy(id) === 'egress_proxy'));
    if (bwrapCheck.available) {
      let hostCaPath = '';
      if (useEgress) {
        await ensureWorkspaceUnixEgressBridge(id, rootReal, cleanRunId);
        hostCaPath = ensureWorkspaceCaCertFile(rootReal);
      }
      const inSandboxCwd = cwdRel ? `/workspace/${cwdRel}` : '/workspace';
      const bwrapArgs = buildBwrapMountArgs({
        workspaceHostDir: rootReal,
        netHostDir: useEgress ? path.join(rootReal, '.aikb-net') : '',
        allowNetwork: useEgress,
        cwdInWorkspace: inSandboxCwd,
        command,
        commandArgs: args,
      });
      const tlsCaEnv = useEgress && hostCaPath
        ? {
            SSL_CERT_FILE: '/run/aikb-net/ca.pem',
            REQUESTS_CA_BUNDLE: '/run/aikb-net/ca.pem',
            NODE_EXTRA_CA_CERTS: '/run/aikb-net/ca.pem',
          }
        : null;
      return {
        isolationTier: 'linux_bwrap',
        networkPolicy: useEgress ? 'egress_proxy' : 'offline',
        spawnCommand: bwrapBin,
        spawnArgs: bwrapArgs,
        cwd: rootReal,
        env: buildSanitizedEnv({
          homeDir: '/workspace',
          tmpDir: '/tmp',
          proxyEnv: null,
          extraEnv: { ...(tlsCaEnv || {}), ...(extraEnv || {}) },
        }),
        useUdsEgressRelay: useEgress,
      };
    }

    if (effectiveRequireIsolation) {
      const err = new Error(
        isolationPolicy.isProduction
          ? 'OS/MicroVM sandbox isolation unavailable in production (fail-closed): configure SANDBOX_WORKER_URL (gVisor/Firecracker) or Linux bubblewrap (bwrap).'
          : 'OS/MicroVM sandbox isolation unavailable (fail-closed): configure SANDBOX_WORKER_URL or bwrap, or set AIKB_ALLOW_UNISOLATED_DEV=1 for local dev.'
      );
      err.code = 'ISOLATION_UNAVAILABLE';
      throw err;
    }

    const cwdInfo = resolveSafeTarget(rootReal, cwdRel, { allowEmpty: true });
    const cmdCwd = fs.existsSync(cwdInfo.absPath) && fs.statSync(cwdInfo.absPath).isDirectory()
      ? cwdInfo.absPath
      : rootReal;
    const runProxyEnv = useEgress && runScopeInfo && typeof egressProxy?.getRunProxyEnv === 'function'
      ? egressProxy.getRunProxyEnv(cleanRunId)
      : null;
    const proxyEnv = runProxyEnv || (useEgress && typeof getProxyEnv === 'function' ? getProxyEnv() : null);
    const hostCaPath = useEgress ? ensureWorkspaceCaCertFile(rootReal) : '';
    const tlsCaEnv = useEgress && hostCaPath
      ? {
          SSL_CERT_FILE: hostCaPath,
          REQUESTS_CA_BUNDLE: hostCaPath,
          NODE_EXTRA_CA_CERTS: hostCaPath,
        }
      : null;
    return {
      isolationTier: 'dev_opt_in',
      networkPolicy: useEgress ? 'egress_proxy' : 'offline',
      spawnCommand: command,
      spawnArgs: args,
      cwd: cmdCwd,
      env: buildSanitizedEnv({
        homeDir: rootReal,
        tmpDir: path.join(rootReal, '.tmp'),
        proxyEnv,
        extraEnv: { ...(tlsCaEnv || {}), ...(extraEnv || {}) },
      }),
      useUdsEgressRelay: false,
    };
  };

  const prepareCommandExecutionSpec = async (workspaceId = DEFAULT_WORKSPACE_ID, { command, args = [], cwdRel = '', allowNetwork = false, runId = '', extraEnv = null } = {}) => {
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);
    return buildCommandExecutionSpec({
      id,
      rootReal,
      command,
      args,
      cwdRel,
      allowNetwork,
      runId,
      extraEnv,
    });
  };

  const exec = async (workspaceId = DEFAULT_WORKSPACE_ID, cmdOrOpts = {}, maybeArgs = undefined, maybeOpts = undefined) => {
    const normalizedOpts =
      typeof cmdOrOpts === 'string'
        ? {
            command: cmdOrOpts,
            args: Array.isArray(maybeArgs) ? maybeArgs : [],
            ...(maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {}),
          }
        : {
            ...(cmdOrOpts && typeof cmdOrOpts === 'object' ? cmdOrOpts : {}),
            command: cmdOrOpts?.command || cmdOrOpts?.cmd || '',
          };
    const checked = validateVmToolArgs('vm_exec', normalizedOpts);
    if (!checked.ok) return { ok: false, error: checked.error };
    const progentBlock = enforceSandboxProgentPolicy('vm_exec', checked, normalizedOpts);
    if (progentBlock) return progentBlock;
    const { workspaceId: id, rootDir: rootReal } = await ensureWorkspace(workspaceId);

    for (const arg of checked.args) {
      if (isRestrictedBrowserProfileArg(arg)) {
        return { ok: false, error: `Browser profile path access blocked: "${arg.slice(0, 60)}"` };
      }
      if (arg.startsWith('-')) continue;
      if (arg.includes('/') && !arg.startsWith('http')) {
        const cleanArg = normalizeWorkspaceRelPath(arg, { allowEmpty: true });
        if (cleanArg === null) {
          return { ok: false, error: `Unsafe path argument rejected: "${arg.slice(0, 60)}"` };
        }
      }
    }

    const taintState = readWorkspaceTaintFile(id, rootReal);
    const provManifest = readWorkspaceProvenanceFile(id, rootReal);
    let targetFileContent = '';
    const targetContentsByPath = {};
    for (const arg of checked.args) {
      if (!arg || arg.startsWith('-')) continue;
      try {
        const cleanArgPath = arg.replace(/^\.\//, '').replace(/\\/g, '/');
        const { absPath, relPath: normTarget } = resolveSafeTarget(rootReal, cleanArgPath);
        if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
          const fullText = fs.readFileSync(absPath, 'utf8');
          targetContentsByPath[normTarget || cleanArgPath] = fullText;
          targetFileContent += '\n' + fullText.slice(0, 65_536);
        }
      } catch (_err) { logSwallowed('server-sandbox:L1673', _err); }
    }

    const scriptGate = evaluateWorkspaceScriptAndExecGate({
      toolName: 'vm_exec',
      args: checked,
      workspaceTaint: taintState,
      workspaceProvenance: provManifest,
      targetContentsByPath,
      currentRunId: String(normalizedOpts.runId || ''),
      authorRole: normalizedOpts.authorRole || 'worker',
      claimedTrustRole: normalizedOpts.claimedTrustRole || '',
      confirmed: Boolean(normalizedOpts.confirmed),
      turnTainted: Boolean(normalizedOpts.turnTainted),
      turnTaintReasons: normalizedOpts.turnTaintReasons || [],
      targetFileContent,
    });
    if (scriptGate.decision === 'block') {
      return {
        ok: false,
        workspaceId: id,
        blocked: true,
        tampered: Boolean(scriptGate.tampered),
        privilegeEscalationDetected: Boolean(scriptGate.privilegeEscalationDetected),
        requiresEndorsement: Boolean(scriptGate.requiresEndorsement),
        policy: scriptGate.policy,
        error: scriptGate.reason,
      };
    }
    if (checked.command === 'python3' && targetFileContent && !normalizedOpts.confirmed) {
      const pyAst = inspectPythonAstWithInterpreter(targetFileContent, { pythonBin });
      if (!pyAst.ok && pyAst.violations.length > 0 && (taintState.workspaceTainted || normalizedOpts.turnTainted || pyAst.violations.some(v => v.kind === 'ast_dynamic_call' || v.kind === 'ast_dunder_attr'))) {
        return {
          ok: false,
          workspaceId: id,
          requiresApproval: true,
          requiresPasskey: true,
          policy: 'python_ast_gate',
          error: `Passkey approval required: Python AST inspection flagged ${pyAst.violations.map(v => v.symbol).join(', ')}.`,
        };
      }
    }
    if (scriptGate.decision === 'require_hitl' && !normalizedOpts.confirmed) {
      return {
        ok: false,
        workspaceId: id,
        requireHitl: true,
        requiresApproval: true,
        requiresPasskey: Boolean(scriptGate.requiresPasskey),
        requiresEndorsement: Boolean(scriptGate.requiresEndorsement),
        provenance: scriptGate.libosAdmission?.provenance || null,
        policy: scriptGate.policy,
        error: scriptGate.reason,
      };
    }

    const allowNetEffective =
      Boolean(normalizedOpts.allowNetwork) &&
      (!taintState.workspaceTainted || Boolean(normalizedOpts.taintOverrideApproved));

    const commandBin = checked.command === 'python3'
      ? pythonBin
      : checked.command === 'node'
        ? nodeBin
        : checked.command;

    let execSpec;
    try {
      execSpec = await buildCommandExecutionSpec({
        id,
        rootReal,
        command: commandBin,
        args: checked.args,
        cwdRel: checked.cwd || '',
        allowNetwork: allowNetEffective,
        runId: String(normalizedOpts.runId || ''),
      });
    } catch (err) {
      return { ok: false, workspaceId: id, error: String(err?.message || 'Sandbox isolation unavailable') };
    }

    touchLease(id, 'warm');
    const opSem = classifySandboxOperationSemantics('vm_exec', checked);
    const out = await runSubprocess({
      command: execSpec.spawnCommand,
      args: execSpec.spawnArgs,
      cwd: execSpec.cwd,
      env: execSpec.env,
      timeoutMs: checked.timeoutMs,
      spawnImpl,
    });
    let execMutated = false;
    let execEpochState = workspaceManifestStates.get(id);
    if (opSem.canMutateFs) {
      const scanRes = scanWorkspaceManifest(id, rootReal);
      execMutated = Boolean(scanRes.diff?.changed);
      execEpochState = scanRes.state;
    } else {
      elisionStats.readOnlyOps += 1;
      if (!execEpochState) execEpochState = scanWorkspaceManifest(id, rootReal).state;
    }
    return {
      ok: out.ok,
      workspaceId: id,
      isolationTier: execSpec.isolationTier,
      networkPolicy: execSpec.networkPolicy,
      command: checked.command,
      args: checked.args,
      exitCode: out.exitCode,
      stdout: out.stdout.slice(0, 16_000),
      stderr: out.stderr.slice(0, 6_000),
      durationMs: out.durationMs,
      timedOut: out.timedOut,
      mutated: execMutated,
      opSemantics: opSem.semantics,
      stateEpoch: execEpochState?.stateEpoch ?? 0,
      manifestHash: execEpochState?.manifestHash || '',
      ...(out.ok ? {} : { error: out.stderr || `Command exited with code ${out.exitCode}` }),
    };
  };

  const runCode = async (workspaceId = DEFAULT_WORKSPACE_ID, lang = 'python', rawArgs = {}) => {
    const normalizedLang = normalizeSandboxLanguage(lang) || 'python';
    const toolName = normalizedLang === 'python' ? 'wasm_run_python' : 'wasm_run_js';
    const checked = validateSandboxArgs(toolName, { ...rawArgs, language: normalizedLang });
    if (!checked.ok) {
      return sanitizeSandboxResult({ ok: false, error: checked.error, durationMs: 0 }, { toolName, language: normalizedLang });
    }
    const progentBlock = enforceSandboxProgentPolicy(toolName, checked, rawArgs);
    if (progentBlock) {
      return {
        ...sanitizeSandboxResult({ ok: false, error: progentBlock.error, durationMs: 0 }, { toolName, language: normalizedLang }),
        blocked: progentBlock.blocked,
        requiresApproval: progentBlock.requiresApproval,
        requiresPasskey: progentBlock.requiresPasskey,
        progentReauth: progentBlock.progentReauth,
        progentViolation: progentBlock.progentViolation,
        policy: progentBlock.policy,
      };
    }

    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    await ensureWorkspace(id);

    for (const [fname, content] of Object.entries(checked.inputFiles || {})) {
      const safeName = sanitizeScratchFilename(fname);
      if (!safeName) continue;
      await writeFile(id, safeName, content, {
        runId: String(rawArgs?.runId || ''),
        stepSeq: Number(rawArgs?.stepSeq || 0),
        round: Number(rawArgs?.round || 0),
        authorRole: rawArgs?.authorRole || 'worker',
        stepEvidenceHash: String(rawArgs?.stepEvidenceHash || ''),
        tainted: Boolean(rawArgs?.turnTainted),
        toolName,
      });
    }

    const beforeFiles = new Map(
      listFilesRecursive(rootReal).map(f => [f.path, f.mtimeMs])
    );

    const taintState = readWorkspaceTaintFile(id, rootReal);
    const provManifest = readWorkspaceProvenanceFile(id, rootReal);
    const codeGate = evaluateWorkspaceScriptAndExecGate({
      toolName,
      args: checked,
      workspaceTaint: taintState,
      workspaceProvenance: provManifest,
      currentRunId: String(rawArgs?.runId || ''),
      authorRole: rawArgs?.authorRole || 'worker',
      claimedTrustRole: rawArgs?.claimedTrustRole || '',
      confirmed: Boolean(rawArgs?.confirmed),
      turnTainted: Boolean(rawArgs?.turnTainted),
      turnTaintReasons: rawArgs?.turnTaintedReasons || rawArgs?.turnTaintReasons || [],
    });
    if (codeGate.decision === 'block') {
      return {
        ...sanitizeSandboxResult({ ok: false, error: codeGate.reason, durationMs: 0 }, { toolName, language: normalizedLang }),
        blocked: true,
        tampered: Boolean(codeGate.tampered),
        privilegeEscalationDetected: Boolean(codeGate.privilegeEscalationDetected),
        requiresEndorsement: Boolean(codeGate.requiresEndorsement),
        policy: codeGate.policy,
      };
    }
    if (normalizedLang === 'python' && !rawArgs?.confirmed) {
      const pyAst = inspectPythonAstWithInterpreter(checked.code, { pythonBin });
      if (!pyAst.ok && pyAst.violations.length > 0 && (taintState.workspaceTainted || rawArgs?.turnTainted || pyAst.violations.some(v => v.kind === 'ast_dynamic_call' || v.kind === 'ast_dunder_attr'))) {
        return {
          ...sanitizeSandboxResult({ ok: false, error: `Passkey approval required: Python AST flagged ${pyAst.violations.map(v => v.symbol).join(', ')}.`, durationMs: 0 }, { toolName, language: normalizedLang }),
          requiresApproval: true,
          requiresPasskey: true,
          policy: 'python_ast_gate',
        };
      }
    }
    if (codeGate.decision === 'require_hitl' && !rawArgs?.confirmed) {
      return {
        ...sanitizeSandboxResult({ ok: false, error: codeGate.reason, durationMs: 0 }, { toolName, language: normalizedLang }),
        requiresApproval: true,
        requiresPasskey: Boolean(codeGate.requiresPasskey),
        requiresEndorsement: Boolean(codeGate.requiresEndorsement),
        policy: codeGate.policy,
      };
    }

    const runnerFilename = `_aikb-sbx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${normalizedLang === 'python' ? 'py' : 'cjs'}`;
    const hostRunnerPath = path.join(rootReal, '.tmp', runnerFilename);
    const sandboxRunnerPath = bwrapCheck.available ? `/workspace/.tmp/${runnerFilename}` : hostRunnerPath;
    const allowFsRoot = bwrapCheck.available ? '/workspace' : rootReal;

    const taintBlocksNet = Boolean(taintState.workspaceTainted && !rawArgs?.taintOverrideApproved);
    const useEgress = !taintBlocksNet && Boolean(rawArgs?.allowNetwork || getWorkspaceNetworkPolicy(id) === 'egress_proxy');
    const scriptText = buildRunnerScriptContent(normalizedLang, checked.code, {
      useUdsEgressRelay: bwrapCheck.available && useEgress,
      allowNetwork: useEgress,
    });
    fs.writeFileSync(hostRunnerPath, scriptText, 'utf8');

    try {
      const bin = normalizedLang === 'python' ? pythonBin : nodeBin;
      const innerArgs = normalizedLang === 'python'
        ? ['-I', sandboxRunnerPath]
        : [
            ...(nodePermFlag ? [nodePermFlag, `--allow-fs-read=${allowFsRoot}`, `--allow-fs-write=${allowFsRoot}`] : []),
            sandboxRunnerPath,
          ];

      let execSpec;
      try {
        execSpec = await buildCommandExecutionSpec({
          id,
          rootReal,
          command: bin,
          args: innerArgs,
          allowNetwork: useEgress,
          runId: String(rawArgs?.runId || ''),
        });
      } catch (err) {
        return sanitizeSandboxResult({ ok: false, error: String(err?.message || 'Sandbox isolation unavailable'), durationMs: 0 }, { toolName, language: normalizedLang });
      }

      const runOut = await runSubprocess({
        command: execSpec.spawnCommand,
        args: execSpec.spawnArgs,
        cwd: execSpec.cwd,
        env: execSpec.env,
        timeoutMs: checked.timeoutMs,
        spawnImpl,
      });

      let rawStdout = runOut.stdout || '';
      let returnValue = '';
      if (normalizedLang === 'javascript') {
        const markerIdx = rawStdout.lastIndexOf('__AIKB_RET__:');
        if (markerIdx >= 0) {
          returnValue = rawStdout.slice(markerIdx + '__AIKB_RET__:'.length).trim();
          rawStdout = rawStdout.slice(0, markerIdx).trimEnd();
        }
      }
      const { cleanStdout, tableData } = extractTableMarkers(rawStdout);

      const afterFiles = listFilesRecursive(rootReal);
      const workspaceFilesCreated = afterFiles
        .filter(f => !beforeFiles.has(f.path) || beforeFiles.get(f.path) !== f.mtimeMs)
        .map(f => normalizeWorkspaceRelPath(f.path))
        .filter(Boolean);

      if (workspaceFilesCreated.length > 0) {
        let updatedManifest = readWorkspaceProvenanceFile(id, rootReal);
        for (const createdPath of workspaceFilesCreated) {
          try {
            const absCreated = path.join(rootReal, createdPath);
            if (!fs.existsSync(absCreated) || !fs.statSync(absCreated).isFile()) continue;
            const buf = fs.readFileSync(absCreated);
            const digest = crypto.createHash('sha256').update(buf).digest('hex');
            const up = upsertWorkspaceArtifactProvenance(updatedManifest, {
              artifactKey: createdPath,
              artifactKind: classifyWorkspaceArtifactKind(createdPath),
              contentDigestSha256: digest,
              runId: String(rawArgs?.runId || ''),
              jobId: String(rawArgs?.jobId || ''),
              stepSeq: Number(rawArgs?.stepSeq || 0),
              round: Number(rawArgs?.round || 0),
              toolName,
              authorRole: rawArgs?.authorRole || (rawArgs?.turnTainted ? 'external_untrusted' : 'worker'),
              selfAuthored: true,
              tainted: Boolean(rawArgs?.turnTainted || taintState?.workspaceTainted),
              stepEvidenceHash: String(rawArgs?.stepEvidenceHash || ''),
            });
            updatedManifest = up.manifest;
          } catch (_err) { logSwallowed('server-sandbox:L1965', _err); }
        }
        writeWorkspaceProvenanceFile(id, rootReal, updatedManifest);
      }

      const scanRes = scanWorkspaceManifest(id, rootReal);
      const runMutated = Boolean(scanRes.diff?.changed);
      if (!runMutated) {
        elisionStats.readOnlyOps += 1;
      }

      touchLease(id, 'warm');
      const sanitized = sanitizeSandboxResult(
        {
          ok: runOut.ok,
          language: normalizedLang,
          stdout: cleanStdout,
          stderr: runOut.stderr,
          returnValue,
          tableData,
          filesCreated: workspaceFilesCreated,
          durationMs: runOut.durationMs,
          ...(runOut.ok ? {} : { error: runOut.stderr || `Exited with status ${runOut.exitCode}` }),
        },
        { toolName, language: normalizedLang }
      );
      return {
        ...sanitized,
        filesCreated: workspaceFilesCreated,
        runtime: 'cloud_vm',
        isolationTier: execSpec.isolationTier,
        networkPolicy: execSpec.networkPolicy,
        workspaceId: id,
        mutated: runMutated,
        stateEpoch: scanRes.state.stateEpoch,
        manifestHash: scanRes.state.manifestHash,
      };
    } finally {
      try {
        if (fs.existsSync(hostRunnerPath)) fs.unlinkSync(hostRunnerPath);
      } catch (_err) { logSwallowed('server-sandbox:L2005', _err); }
    }
  };

  const buildWorkspaceArchiveBuffer = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const files = listFilesRecursive(rootReal, rootReal, '', [], MAX_TAR_ARCHIVE_FILES);
    const entries = [];
    let totalBytes = 0;
    let binaryFileCount = 0;

    for (const f of files) {
      if (totalBytes >= MAX_TAR_TOTAL_UNCOMPRESSED_BYTES) break;
      const abs = path.join(rootReal, f.path);
      try {
        const lstat = fs.lstatSync(abs);
        if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
        if (lstat.size > MAX_TAR_SINGLE_FILE_BYTES) continue;
        const data = fs.readFileSync(abs);
        if (totalBytes + data.byteLength > MAX_TAR_TOTAL_UNCOMPRESSED_BYTES) break;
        totalBytes += data.byteLength;
        if (!isLikelyUtf8TextBytes(data)) binaryFileCount += 1;
        entries.push({
          path: f.path,
          data,
          mode: lstat.mode & 0o777,
          mtimeMs: lstat.mtimeMs,
        });
      } catch (_err) { logSwallowed('server-sandbox:L2033', _err); }
    }

    const tarBytes = buildUstarTar(entries);
    const gzBytes = zlib.gzipSync(Buffer.from(tarBytes), { level: 6 });
    if (gzBytes.byteLength > MAX_TAR_COMPRESSED_BYTES) {
      throw new Error(`Compressed workspace snapshot exceeds ${MAX_TAR_COMPRESSED_BYTES} bytes limit.`);
    }
    const sha256 = crypto.createHash('sha256').update(gzBytes).digest('hex');
    return {
      workspaceId: id,
      gzBytes,
      fileCount: entries.length,
      binaryFileCount,
      totalBytes,
      compressedBytes: gzBytes.byteLength,
      sha256,
    };
  };

  const snapshot = async (workspaceId = DEFAULT_WORKSPACE_ID, { encryptSecret = '', force = false } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    const { state } = scanWorkspaceManifest(id, rootReal);
    const safeId = sanitizeScratchThreadId(id);
    const snapTarPath = path.join(snapshotsDir, `${safeId}.tar.gz`);
    const snapMetaPath = path.join(snapshotsDir, `${safeId}.meta.json`);
    const effEncryptSecret = String(encryptSecret || sealSecret || '').trim();
    const encPath = path.join(snapshotsDir, `${safeId}.tar.gz.enc`);
    const artifactExists = fs.existsSync(snapTarPath) && (!effEncryptSecret || fs.existsSync(encPath));

    if (
      !force &&
      artifactExists &&
      state.lastSnapshotEpoch >= 0 &&
      state.lastSnapshotEpoch === state.stateEpoch &&
      state.lastSnapshotManifestHash === state.manifestHash &&
      state.lastSnapshotMeta
    ) {
      elisionStats.elidedSnapshots += 1;
      elisionStats.estimatedBytesSaved += Number(state.lastSnapshotMeta.compressedBytes || 0);
      return {
        ok: true,
        elided: true,
        elisionReason: 'unchanged_manifest',
        format: 'tar.gz',
        workspaceId: id,
        snapshotPath: snapTarPath,
        stateEpoch: state.stateEpoch,
        manifestHash: state.manifestHash,
        ...state.lastSnapshotMeta,
      };
    }

    const built = buildWorkspaceArchiveBuffer(id);
    const snapshotAt = new Date().toISOString();

    fs.writeFileSync(snapTarPath, built.gzBytes);
    const currentTaint = readWorkspaceTaintFile(id, rootReal);
    const currentProvenance = readWorkspaceProvenanceFile(id, rootReal);
    const meta = {
      version: 3,
      format: 'tar.gz',
      workspaceId: id,
      snapshotAt,
      stateEpoch: state.stateEpoch,
      manifestHash: state.manifestHash,
      fileCount: built.fileCount,
      binaryFileCount: built.binaryFileCount,
      totalBytes: built.totalBytes,
      compressedBytes: built.compressedBytes,
      sha256: built.sha256,
      taintState: currentTaint,
      provenanceManifest: currentProvenance,
    };
    fs.writeFileSync(snapMetaPath, JSON.stringify(meta, null, 2), 'utf8');

    if (effEncryptSecret) {
      const encBytes = encryptWorkspaceArchiveBuffer(built.gzBytes, effEncryptSecret);
      fs.writeFileSync(encPath, encBytes);
      if (objectStore && typeof objectStore.putObject === 'function') {
        await objectStore
          .putObject(id, 'vm-snapshots', `${safeId}.tar.gz.enc`, encBytes, {
            contentType: 'application/octet-stream',
          })
          .catch(() => {});
      }
    } else if (objectStore && typeof objectStore.putObject === 'function') {
      await objectStore
        .putObject(id, 'vm-snapshots', `${safeId}.tar.gz`, built.gzBytes, {
          contentType: 'application/gzip',
        })
        .catch(() => {});
    }

    state.lastSnapshotEpoch = state.stateEpoch;
    state.lastSnapshotManifestHash = state.manifestHash;
    state.lastSnapshotMeta = {
      snapshotAt,
      fileCount: built.fileCount,
      binaryFileCount: built.binaryFileCount,
      totalBytes: built.totalBytes,
      compressedBytes: built.compressedBytes,
      sha256: built.sha256,
    };
    elisionStats.committedSnapshots += 1;

    const prev = leases.get(id) || touchLease(id, 'warm');
    prev.lastSnapshotAt = snapshotAt;
    prev.lastSnapshotFormat = 'tar.gz';
    leases.set(id, prev);

    return {
      ok: true,
      elided: false,
      format: 'tar.gz',
      workspaceId: id,
      snapshotPath: snapTarPath,
      snapshotAt,
      stateEpoch: state.stateEpoch,
      manifestHash: state.manifestHash,
      fileCount: built.fileCount,
      binaryFileCount: built.binaryFileCount,
      totalBytes: built.totalBytes,
      compressedBytes: built.compressedBytes,
      sha256: built.sha256,
    };
  };

  const restoreFromArchiveBuffer = async (workspaceId = DEFAULT_WORKSPACE_ID, gzBytes, { decryptSecret = '' } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    let raw = Buffer.isBuffer(gzBytes) ? gzBytes : Buffer.from(gzBytes);
    if (raw.subarray(0, ENCRYPTED_ARCHIVE_MAGIC.length).equals(ENCRYPTED_ARCHIVE_MAGIC)) {
      raw = decryptWorkspaceArchiveBuffer(raw, decryptSecret);
    }
    const tarBuf = zlib.gunzipSync(raw, { maxOutputLength: MAX_TAR_TOTAL_UNCOMPRESSED_BYTES });
    const entries = parseUstarTar(tarBuf);
    let restored = 0;
    let binaryFileCount = 0;

    for (const entry of entries) {
      const { absPath } = resolveSafeTarget(rootReal, entry.path, { mustExistParent: true });
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      const parentReal = fs.realpathSync(path.dirname(absPath));
      if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) {
        continue;
      }
      fs.writeFileSync(absPath, entry.data);
      if (entry.mode && (entry.mode & 0o111)) {
        try { fs.chmodSync(absPath, entry.mode); } catch (_err) { logSwallowed('server-sandbox:L2181', _err); }
      }
      if (!isLikelyUtf8TextBytes(entry.data)) binaryFileCount += 1;
      restored += 1;
    }

    const scanRes = scanWorkspaceManifest(id, rootReal);
    touchLease(id, 'warm');
    return {
      ok: true,
      hydrated: true,
      format: 'tar.gz',
      workspaceId: id,
      fileCount: restored,
      binaryFileCount,
      stateEpoch: scanRes.state.stateEpoch,
      manifestHash: scanRes.state.manifestHash,
    };
  };

  const getSnapshotArchiveBytes = (workspaceId = DEFAULT_WORKSPACE_ID, { encryptSecret = '' } = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    const safeId = sanitizeScratchThreadId(id);
    const snapTarPath = path.join(snapshotsDir, `${safeId}.tar.gz`);
    if (!fs.existsSync(snapTarPath)) return null;
    const raw = fs.readFileSync(snapTarPath);
    return encryptSecret ? encryptWorkspaceArchiveBuffer(raw, encryptSecret) : raw;
  };

  const hydrate = async (workspaceId = DEFAULT_WORKSPACE_ID, { archiveBytes = null, decryptSecret = '' } = {}) => {
    const { id, rootReal } = resolveWorkspaceRoot(workspaceId);
    if (archiveBytes) {
      return restoreFromArchiveBuffer(id, archiveBytes, { decryptSecret });
    }
    const safeId = sanitizeScratchThreadId(id);
    const snapTarPath = path.join(snapshotsDir, `${safeId}.tar.gz`);
    if (fs.existsSync(snapTarPath)) {
      const gzBytes = fs.readFileSync(snapTarPath);
      const restored = await restoreFromArchiveBuffer(id, gzBytes);
      const snapMetaPath = path.join(snapshotsDir, `${safeId}.meta.json`);
      if (fs.existsSync(snapMetaPath)) {
        try {
          const snapMeta = JSON.parse(fs.readFileSync(snapMetaPath, 'utf8'));
          if (snapMeta?.taintState?.workspaceTainted) {
            writeWorkspaceTaintFile(id, rootReal, snapMeta.taintState);
          }
          if (snapMeta?.provenanceManifest) {
            writeWorkspaceProvenanceFile(id, rootReal, snapMeta.provenanceManifest);
          }
        } catch (_err) { logSwallowed('server-sandbox:L2230', _err); }
      }
      return restored;
    }

    if (objectStore && typeof objectStore.getObject === 'function') {
      const effDecryptSecret = String(decryptSecret || sealSecret || '').trim();
      const remoteEnc = effDecryptSecret
        ? await objectStore.getObject(id, 'vm-snapshots', `${safeId}.tar.gz.enc`).catch(() => null)
        : null;
      if (remoteEnc?.bytes) {
        return restoreFromArchiveBuffer(id, remoteEnc.bytes, { decryptSecret: effDecryptSecret });
      }
      const remoteGz = await objectStore.getObject(id, 'vm-snapshots', `${safeId}.tar.gz`).catch(() => null);
      if (remoteGz?.bytes) {
        return restoreFromArchiveBuffer(id, remoteGz.bytes);
      }
    }

    // Legacy JSON fallback for backward compatibility with older snapshots
    const legacySnapPath = path.join(snapshotsDir, `${safeId}.json`);
    if (!fs.existsSync(legacySnapPath)) return { ok: true, hydrated: false, workspaceId: id, fileCount: 0 };
    const snap = JSON.parse(fs.readFileSync(legacySnapPath, 'utf8'));
    let restored = 0;
    for (const f of Array.isArray(snap?.files) ? snap.files : []) {
      const clean = normalizeWorkspaceRelPath(f?.path || '');
      if (!clean || typeof f.content !== 'string') continue;
      const { absPath } = resolveSafeTarget(rootReal, clean, { mustExistParent: true });
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, f.content, 'utf8');
      restored += 1;
    }
    touchLease(id, 'warm');
    return { ok: true, hydrated: true, format: 'json_legacy', workspaceId: id, fileCount: restored };
  };

  const hibernate = async (workspaceId = DEFAULT_WORKSPACE_ID, opts = {}) => {
    const id = normalizeWorkspaceId(workspaceId);
    if (typeof onBeforeHibernate === 'function') {
      await onBeforeHibernate(id).catch(() => {});
    }
    await closeWorkspaceUnixEgressBridge(id);
    const snapRes = await snapshot(id, opts);
    const { rootReal } = resolveWorkspaceRoot(id);
    try {
      fs.rmSync(rootReal, { recursive: true, force: true });
    } catch (_err) { logSwallowed('server-sandbox:L2276', _err); }
    workspaceManifestStates.delete(id);
    const prev = leases.get(id) || touchLease(id, 'hibernated');
    prev.status = 'hibernated';
    prev.lastSnapshotAt = snapRes.snapshotAt;
    prev.lastSnapshotFormat = 'tar.gz';
    leases.set(id, prev);
    return { ok: true, status: 'hibernated', ...snapRes };
  };

  const getLeaseStatus = (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const id = normalizeWorkspaceId(workspaceId);
    return leases.get(id) || {
      workspaceId: id,
      status: 'cold',
      networkPolicy: getWorkspaceNetworkPolicy(id),
      isolationTier: resolveLocalIsolationTier(),
      lastActivityAt: '',
      lastSnapshotAt: '',
    };
  };

  const getIsolationCapabilities = () => ({
    bwrapAvailable: Boolean(bwrapCheck.available),
    bwrapReason: bwrapCheck.reason || '',
    nodePermissionFlag: nodePermFlag,
    requireIsolation: Boolean(effectiveRequireIsolation),
    allowUnisolatedDev: Boolean(effectiveAllowDev),
    isProduction: Boolean(isolationPolicy.isProduction),
    policyMode: isolationPolicy.mode,
    isolationTier: resolveLocalIsolationTier(),
    defaultNetworkPolicy: 'offline',
    snapshotFormat: 'tar.gz',
  });

  const reapIdleWorkspaces = async () => {
    const now = Date.now();
    const hibernated = [];
    for (const [id, lease] of leases.entries()) {
      if (lease.status === 'warm' && lease.lastActivityMs && now - lease.lastActivityMs >= idleTtlMs) {
        const res = await hibernate(id).catch(() => null);
        if (res?.ok) hibernated.push(id);
      }
    }
    return hibernated;
  };

  const executeVmTool = async (
    toolName,
    args = {},
    {
      workspaceId = DEFAULT_WORKSPACE_ID,
      runId = '',
      jobId = '',
      stepSeq = 0,
      round = 0,
      authorRole = 'worker',
      claimedTrustRole = '',
      stepEvidenceHash = '',
      parentEvidenceHash = '',
      progentPolicy = null,
      progentAuthorized = false,
      confirmed = false,
      turnTainted = false,
      turnTaintReasons = [],
    } = {}
  ) => {
    const name = String(toolName || '').trim();
    const checked = validateVmToolArgs(name, args);
    if (!checked.ok) return { ok: false, error: checked.error };
    const progentBlock = enforceSandboxProgentPolicy(name, checked, { progentPolicy, progentAuthorized, runId });
    if (progentBlock) return progentBlock;
    if (name === 'vm_list_files') return listFiles(workspaceId, checked.dirPath, { progentPolicy, progentAuthorized, runId });
    if (name === 'vm_read_file') {
      return readFile(workspaceId, checked.path, checked.maxChars, {
        progentPolicy,
        progentAuthorized,
        runId,
        authorRole,
        claimedTrustRole,
        confirmed,
      });
    }
    if (name === 'vm_write_file') {
      return writeFile(workspaceId, checked.path, checked.content, {
        tainted: Boolean(turnTainted),
        taintReason: Array.isArray(turnTaintReasons) && turnTaintReasons[0] ? turnTaintReasons[0] : '',
        progentPolicy,
        progentAuthorized,
        runId,
        jobId,
        stepSeq,
        round,
        authorRole,
        claimedTrustRole,
        stepEvidenceHash,
        parentEvidenceHash,
        confirmed,
        toolName: name,
      });
    }
    if (name === 'vm_edit_file') {
      return editFile(workspaceId, checked.path, checked.oldText, checked.newText, {
        tainted: Boolean(turnTainted),
        taintReason: Array.isArray(turnTaintReasons) && turnTaintReasons[0] ? turnTaintReasons[0] : '',
        progentPolicy,
        progentAuthorized,
        runId,
        jobId,
        stepSeq,
        round,
        authorRole,
        claimedTrustRole,
        stepEvidenceHash,
        parentEvidenceHash,
        confirmed,
        toolName: name,
      });
    }
    if (name === 'vm_exec') {
      return exec(workspaceId, {
        ...checked,
        confirmed,
        turnTainted,
        turnTaintReasons,
        progentPolicy,
        progentAuthorized,
        runId,
        authorRole,
        claimedTrustRole,
      });
    }
    return { ok: false, error: `Unsupported VM tool: ${name}` };
  };

  const reaperTimer = setInterval(() => {
    void reapIdleWorkspaces();
  }, Math.max(30_000, Math.min(300_000, idleTtlMs / 2)));
  reaperTimer.unref?.();

  const dispose = () => {
    clearInterval(reaperTimer);
    for (const id of Array.from(unixBridges.keys())) {
      void closeWorkspaceUnixEgressBridge(id);
    }
  };

  return {
    ensureWorkspace,
    getHandoffDirs,
    exec,
    runCode,
    listFiles,
    readFile,
    writeFile,
    editFile,
    getFileHistory,
    diffFileVersions,
    snapshot,
    hydrate,
    hibernate,
    getSnapshotArchiveBytes,
    restoreFromArchiveBuffer,
    setWorkspaceNetworkPolicy,
    getWorkspaceNetworkPolicy,
    getWorkspaceTaintStatus,
    markWorkspaceTainted,
    clearWorkspaceTaint,
    getWorkspaceProvenanceStatus,
    endorseWorkspaceArtifact,
    ensureWorkspaceUnixEgressBridge,
    closeWorkspaceUnixEgressBridge,
    ensureWorkspaceCaCertFile,
    prepareCommandExecutionSpec,
    getIsolationCapabilities,
    getLeaseStatus,
    reapIdleWorkspaces,
    executeVmTool,
    getWorkspaceStateEpoch,
    computeWorkspaceDelta,
    applyWorkspaceDelta,
    getCheckpointElisionStats,
    dispose,
  };
}
