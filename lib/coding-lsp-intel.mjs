/**
 * lib/coding-lsp-intel.mjs
 *
 * Extracted TypeScript LSP daemon pool & navigation/atomic-rename subsystem
 * from server-coding.mjs (Step 8).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import {
  computeRenamePreviewSummary,
  evaluateExpectedWorktreeEpoch,
  formatLspSymbolKind,
  getLspServerForPath,
  offsetFromLineCol,
  parseLspConfigJson,
  sanitizeSandboxEnv,
} from '../web/lib/coding-session-core.mjs';

export function createCodingLspManager({
  resolveIntelRoot,
  resolveInsideDir,
  sanitizeRelPath,
  SKIP_DIRS,
  lspDaemonPool,
  closeLspDaemon,
  touchLspDaemonIdleTimer,
  lspPreloadMaxFiles = 160,
  snapshotWorkspaceFiles,
  bumpWorktreeEpoch,
  persistCodingState,
  emitSessionEvent,
}) {
  const loadLspConfig = ({ workspaceId = 'default', sessionId = '' } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    const { rootDir, mode } = rootRes;
    let parsed = parseLspConfigJson('', '.lsp.json');
    let configExists = false;
    try {
      const cfg = resolveInsideDir(rootDir, '.lsp.json');
      if (fs.existsSync(cfg.absPath) && fs.statSync(cfg.absPath).isFile()) {
        const stat = fs.statSync(cfg.absPath);
        if (stat.size <= 64 * 1024) {
          configExists = true;
          parsed = parseLspConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.lsp.json');
        }
      }
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'Invalid .lsp.json path') };
    }
    const builtinServer = {
      id: 'builtin-typescript',
      command: 'typescript-language-service',
      args: ['in-process'],
      extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'],
      languages: ['typescript', 'javascript'],
      builtin: true,
    };
    return {
      ok: parsed.ok,
      mode,
      configExists,
      sourcePath: '.lsp.json',
      builtinAvailable: true,
      servers: [builtinServer, ...(parsed.servers || [])],
      customServers: parsed.servers || [],
      rejected: parsed.rejected || [],
      ...(parsed.error ? { error: parsed.error } : {}),
    };
  };

  const collectCodeFilesForTs = (rootDir, ensureRelPath = '', maxFiles = lspPreloadMaxFiles) => {
    const realRoot = fs.realpathSync(rootDir);
    const out = new Set();
    const walk = (dir, depth = 0) => {
      if (depth > 6 || out.size >= maxFiles) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') {
          console.warn(`[coding-lsp-intel] Failed listing directory ${dir}:`, String(err?.message || err));
        }
        return;
      }
      for (const ent of entries) {
        if (out.size >= maxFiles) break;
        if (ent.name.startsWith('.') && ent.name !== '.') continue;
        if (ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(abs, depth + 1);
        } else if (ent.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(ent.name)) {
          try {
            const rel = path.relative(realRoot, abs).replace(/\\/g, '/');
            const st = fs.statSync(abs);
            if (st.size <= 250_000) out.add(rel);
          } catch (err) {
            if (err?.code !== 'ENOENT') {
              console.warn(`[coding-lsp-intel] Failed inspecting candidate file ${abs}:`, String(err?.message || err));
            }
          }
        }
      }
    };
    if (ensureRelPath) {
      try {
        const safe = resolveInsideDir(realRoot, ensureRelPath);
        if (fs.existsSync(safe.absPath) && fs.statSync(safe.absPath).isFile()) {
          out.add(safe.relPath);
        }
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-lsp-intel] Failed resolving target path ${ensureRelPath}:`, String(err?.message || err));
        }
      }
    }
    walk(realRoot, 0);
    return { realRoot, files: Array.from(out) };
  };

  const resolveLocalTscBin = () => {
    const candidates = [
      path.join(process.cwd(), 'node_modules', '.bin', 'tsc'),
      path.join(process.cwd(), 'node_modules', 'typescript', 'bin', 'tsc'),
    ];
    return candidates.find(p => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-lsp-intel] Failed probing tsc binary ${p}:`, String(err?.message || err));
        }
        return false;
      }
    }) || '';
  };

  const langIdForTsPath = relPath => {
    const low = String(relPath || '').toLowerCase();
    if (low.endsWith('.tsx')) return 'typescriptreact';
    if (low.endsWith('.jsx')) return 'javascriptreact';
    if (low.endsWith('.js') || low.endsWith('.mjs') || low.endsWith('.cjs')) return 'javascript';
    return 'typescript';
  };

  const lspSymbolKindName = num => {
    const map = {
      1: 'file', 2: 'module', 3: 'namespace', 4: 'package', 5: 'class',
      6: 'method', 7: 'property', 8: 'field', 9: 'constructor', 10: 'enum',
      11: 'interface', 12: 'function', 13: 'variable', 14: 'constant',
      15: 'string', 16: 'number', 17: 'boolean', 18: 'array', 19: 'object',
      20: 'key', 21: 'null', 22: 'enumMember', 23: 'struct', 24: 'event',
      25: 'operator', 26: 'typeParameter',
    };
    return map[Number(num)] || 'symbol';
  };

  const readLspConfigSafe = realRoot => {
    try {
      const cfg = resolveInsideDir(realRoot, '.lsp.json');
      if (fs.existsSync(cfg.absPath) && fs.statSync(cfg.absPath).isFile()) {
        const stat = fs.statSync(cfg.absPath);
        if (stat.size <= 64 * 1024) {
          return parseLspConfigJson(fs.readFileSync(cfg.absPath, 'utf8'), '.lsp.json');
        }
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn('[coding-lsp-intel] Failed loading .lsp.json config:', String(err?.message || err));
      }
    }
    return parseLspConfigJson('', '.lsp.json');
  };

  const getOrCreateLspDaemon = (realRoot, tscBin) => {
    const existing = lspDaemonPool.get(realRoot);
    if (existing && !existing.closed && !existing.disposing) {
      existing.reuseCount += 1;
      return existing;
    }
    if (existing) {
      closeLspDaemon(existing);
    }

    const proc = spawn(tscBin, ['--lsp', '--stdio'], {
      cwd: realRoot,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: sanitizeSandboxEnv(process.env),
    });

    let nextId = 1;
    let recvBuf = Buffer.alloc(0);
    const pending = new Map();
    const nowIso = new Date().toISOString();

    const daemon = {
      realRoot,
      proc,
      pid: proc.pid || null,
      closed: false,
      disposing: false,
      idleTimer: null,
      openDocs: new Map(),
      queue: Promise.resolve(),
      reuseCount: 0,
      didOpenCount: 0,
      didChangeCount: 0,
      requestCount: 0,
      createdAt: nowIso,
      lastUsedAt: nowIso,
      notify: () => {},
      request: () => Promise.reject(new Error('LSP daemon not ready.')),
      initPromise: null,
    };

    const rejectAll = err => {
      for (const p of pending.values()) p.reject(err);
      pending.clear();
    };

    const writeMsg = obj => {
      if (daemon.closed || proc.stdin.destroyed) return;
      const bodyBuf = Buffer.from(JSON.stringify(obj), 'utf8');
      const hdrBuf = Buffer.from(`Content-Length: ${bodyBuf.length}\r\n\r\n`, 'ascii');
      proc.stdin.write(Buffer.concat([hdrBuf, bodyBuf]));
    };

    const notify = (method, params) => writeMsg({ jsonrpc: '2.0', method, params });

    const request = (method, params, timeoutMs = 10_000) =>
      new Promise((resolve, reject) => {
        if (daemon.closed) return reject(new Error('LSP process is not running.'));
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`LSP request "${method}" timed out.`));
        }, timeoutMs);
        pending.set(id, {
          resolve: val => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: err => {
            clearTimeout(timer);
            reject(err);
          },
        });
        writeMsg({ jsonrpc: '2.0', id, method, params });
      });

    daemon.notify = notify;
    daemon.request = request;

    const handleExit = err => {
      if (daemon.closed) return;
      daemon.closed = true;
      if (daemon.idleTimer) {
        clearTimeout(daemon.idleTimer);
        daemon.idleTimer = null;
      }
      if (lspDaemonPool.get(realRoot) === daemon) {
        lspDaemonPool.delete(realRoot);
      }
      rejectAll(err || new Error('TypeScript LSP process closed unexpectedly.'));
    };

    proc.on('error', err => handleExit(err));
    proc.on('close', () => handleExit(new Error('TypeScript LSP process closed unexpectedly.')));

    proc.stdout.on('data', chunk => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      while (true) {
        const headerEnd = recvBuf.indexOf('\r\n\r\n');
        if (headerEnd < 0) break;
        const headerStr = recvBuf.subarray(0, headerEnd).toString('ascii');
        const m = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          recvBuf = recvBuf.subarray(headerEnd + 4);
          continue;
        }
        const len = Number(m[1]);
        if (recvBuf.length < headerEnd + 4 + len) break;
        const body = recvBuf.subarray(headerEnd + 4, headerEnd + 4 + len).toString('utf8');
        recvBuf = recvBuf.subarray(headerEnd + 4 + len);
        try {
          const msg = JSON.parse(body);
          if (msg && msg.id !== undefined && msg.method) {
            writeMsg({
              jsonrpc: '2.0',
              id: msg.id,
              result: msg.method === 'workspace/configuration' ? [] : null,
            });
          } else if (msg && msg.id !== undefined && pending.has(msg.id)) {
            const p = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message || 'LSP request failed'));
            else p.resolve(msg.result);
          }
        } catch (err) {
          console.warn('[coding-lsp-intel] Failed parsing LSP JSON-RPC payload:', String(err?.message || err));
        }
      }
    });

    daemon.initPromise = request('initialize', {
      processId: process.pid,
      rootUri: pathToFileURL(realRoot).href,
      workspaceFolders: [{ uri: pathToFileURL(realRoot).href, name: path.basename(realRoot) || 'workspace' }],
      capabilities: {
        textDocument: {
          hover: { contentFormat: ['markdown', 'plaintext'] },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          definition: {},
          references: {},
          rename: { prepareSupport: true },
        },
      },
    }).then(() => {
      notify('initialized', {});
    }).catch(err => {
      closeLspDaemon(daemon);
      throw err;
    });

    lspDaemonPool.set(realRoot, daemon);
    touchLspDaemonIdleTimer(daemon);
    return daemon;
  };

  const syncLspDocument = (daemon, abs, rel, text) => {
    const uri = pathToFileURL(abs).href;
    const prev = daemon.openDocs.get(abs);
    if (!prev) {
      const languageId = langIdForTsPath(rel);
      daemon.openDocs.set(abs, { uri, languageId, version: 1, text });
      daemon.didOpenCount += 1;
      daemon.notify('textDocument/didOpen', {
        textDocument: { uri, languageId, version: 1, text },
      });
      return;
    }
    if (prev.text !== text) {
      prev.version += 1;
      prev.text = text;
      daemon.didChangeCount += 1;
      daemon.notify('textDocument/didChange', {
        textDocument: { uri: prev.uri, version: prev.version },
        contentChanges: [{ text }],
      });
    }
  };

  const runTsLspSession = async (rootDir, ensureRelPath, actionFn, opts = {}) => {
    const session = opts?.session || null;
    const expectedEpoch = opts?.expectedEpoch;
    const tscBin = resolveLocalTscBin();
    if (!tscBin) {
      throw new Error('Local TypeScript compiler binary (node_modules/.bin/tsc) not found.');
    }
    const { realRoot, files } = collectCodeFilesForTs(rootDir, ensureRelPath, lspPreloadMaxFiles);
    const absByRel = new Map();
    const relByAbs = new Map();
    const contentByAbs = new Map();
    for (const rel of files) {
      const abs = path.resolve(realRoot, rel);
      try {
        const txt = fs.readFileSync(abs, 'utf8');
        absByRel.set(rel, abs);
        relByAbs.set(abs, rel);
        contentByAbs.set(abs, txt);
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          console.warn(`[coding-lsp-intel] Failed reading indexed file ${rel}:`, String(err?.message || err));
        }
      }
    }

    const resolveTarget = relPath => {
      const clean = sanitizeRelPath(relPath);
      if (!clean) return { ok: false, status: 400, error: 'File path is required.' };
      const safe = resolveInsideDir(realRoot, clean);
      if (!contentByAbs.has(safe.absPath)) {
        if (!fs.existsSync(safe.absPath) || !fs.statSync(safe.absPath).isFile()) {
          return { ok: false, status: 404, error: `File not found: ${clean}` };
        }
        if (!/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(safe.relPath)) {
          const cfg = readLspConfigSafe(realRoot);
          const matched = getLspServerForPath(cfg, safe.relPath);
          return {
            ok: false,
            status: 400,
            error: matched
              ? `External LSP server "${matched.id}" configured for ${safe.relPath}.`
              : `Built-in LSP supports TS/JS/JSX/TSX/MJS/CJS files. Configure .lsp.json for ${safe.relPath}.`,
          };
        }
        const txt = fs.readFileSync(safe.absPath, 'utf8');
        contentByAbs.set(safe.absPath, txt);
        absByRel.set(safe.relPath, safe.absPath);
        relByAbs.set(safe.absPath, safe.relPath);
      }
      return {
        ok: true,
        relPath: safe.relPath,
        absPath: safe.absPath,
        uri: pathToFileURL(safe.absPath).href,
        text: contentByAbs.get(safe.absPath) || '',
      };
    };

    const getPreviewLine = (abs, line) => {
      let txt = contentByAbs.get(abs);
      if (txt === undefined) {
        try {
          if (abs.startsWith(realRoot + path.sep) && !fs.lstatSync(abs).isSymbolicLink()) {
            txt = fs.readFileSync(abs, 'utf8');
            contentByAbs.set(abs, txt);
          }
        } catch (err) {
          if (err?.code !== 'ENOENT') {
            console.warn(`[coding-lsp-intel] Failed lazy-reading file ${abs}:`, String(err?.message || err));
          }
        }
      }
      const lines = String(txt || '').split(/\r?\n/);
      return String(lines[Math.max(0, line - 1)] || '').trim().slice(0, 180);
    };

    const confinedAbsFromUri = uri => {
      if (!uri || !String(uri).startsWith('file://')) return null;
      try {
        const abs = path.resolve(fileURLToPath(uri));
        if (!abs.startsWith(realRoot + path.sep)) return null;
        return abs;
      } catch (err) {
        console.warn(`[coding-lsp-intel] Invalid LSP file URI ${String(uri)}:`, String(err?.message || err));
        return null;
      }
    };

    const tgtCheck = resolveTarget(ensureRelPath);
    if (!tgtCheck.ok) return tgtCheck;

    const daemon = getOrCreateLspDaemon(realRoot, tscBin);
    const runTask = async () => {
      if (daemon.closed || daemon.disposing) {
        throw new Error('TypeScript LSP daemon is shutting down.');
      }
      if (daemon.idleTimer) {
        clearTimeout(daemon.idleTimer);
        daemon.idleTimer = null;
      }
      try {
        await daemon.initPromise;
        if (session) {
          const epAfterWait = evaluateExpectedWorktreeEpoch(session.worktreeEpoch, expectedEpoch);
          if (!epAfterWait.ok) return epAfterWait;
          daemon.worktreeEpoch = Math.max(0, Number(session.worktreeEpoch) || 0);
        }
        syncLspDocument(daemon, tgtCheck.absPath, tgtCheck.relPath, contentByAbs.get(tgtCheck.absPath) || '');
        let synced = 1;
        for (const [abs, txt] of contentByAbs.entries()) {
          if (abs === tgtCheck.absPath) continue;
          if (synced >= lspPreloadMaxFiles) break;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          syncLspDocument(daemon, abs, rel, txt || '');
          synced += 1;
        }
        daemon.requestCount += 1;
        daemon.lastUsedAt = new Date().toISOString();
        const worktreeEpoch = session ? Math.max(0, Number(session.worktreeEpoch) || 0) : undefined;
        return await actionFn({
          realRoot,
          tgt: tgtCheck,
          request: daemon.request,
          confinedAbsFromUri,
          relByAbs,
          contentByAbs,
          getPreviewLine,
          worktreeEpoch,
        });
      } finally {
        touchLspDaemonIdleTimer(daemon);
      }
    };

    const nextPromise = daemon.queue.then(runTask, runTask);
    daemon.queue = nextPromise.catch(err => {
      console.warn('[coding-lsp-intel] LSP queued task failed:', String(err?.message || err));
    });
    return nextPromise;
  };

  const formatLspHoverContents = contents => {
    if (!contents) return { signature: '', documentation: '' };
    const raw =
      typeof contents === 'string'
        ? contents
        : Array.isArray(contents)
          ? contents.map(c => (typeof c === 'string' ? c : c?.value || '')).join('\n\n')
          : contents.value || '';
    const cleaned = String(raw || '').trim();
    const fence = cleaned.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
    if (fence) {
      const signature = fence[1].trim();
      const rest = cleaned.replace(fence[0], '').trim();
      return { signature, documentation: rest };
    }
    return { signature: cleaned, documentation: '' };
  };

  const lspHover = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ tgt, request, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/hover', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
        });
        const epochField = worktreeEpoch !== undefined ? { worktreeEpoch } : {};
        if (!res || !res.contents) {
          return { ok: true, found: false, path: tgt.relPath, line: Number(line) || 1, column: Number(column) || 1, ...epochField };
        }
        const { signature, documentation } = formatLspHoverContents(res.contents);
        const hoverLine = (res.range?.start?.line ?? l0) + 1;
        const hoverCol = (res.range?.start?.character ?? c0) + 1;
        return {
          ok: true,
          found: true,
          path: tgt.relPath,
          line: hoverLine,
          column: hoverCol,
          kind: 'type',
          signature,
          documentation,
          preview: getPreviewLine(tgt.absPath, hoverLine),
          ...epochField,
        };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP hover failed') };
    }
  };

  const lspDefinition = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/definition', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
        });
        const rawList = Array.isArray(res) ? res : res ? [res] : [];
        const locations = [];
        for (const d of rawList.slice(0, 20)) {
          const uri = d.targetUri || d.uri;
          const range = d.targetSelectionRange || d.targetRange || d.range;
          const abs = confinedAbsFromUri(uri);
          if (!abs || !range) continue;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const ln = (range.start?.line ?? 0) + 1;
          const col = (range.start?.character ?? 0) + 1;
          locations.push({
            path: rel,
            line: ln,
            column: col,
            name: '',
            kind: 'def',
            preview: getPreviewLine(abs, ln),
          });
        }
        return { ok: true, path: tgt.relPath, locations, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP definition lookup failed') };
    }
  };

  const lspReferences = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', line = 1, column = 1, expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, getPreviewLine, worktreeEpoch }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        const res = await request('textDocument/references', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
          context: { includeDeclaration: true },
        });
        const rawList = Array.isArray(res) ? res : [];
        const locations = [];
        for (const ref of rawList.slice(0, 100)) {
          const abs = confinedAbsFromUri(ref.uri);
          if (!abs || !ref.range) continue;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const ln = (ref.range.start?.line ?? 0) + 1;
          const col = (ref.range.start?.character ?? 0) + 1;
          locations.push({
            path: rel,
            line: ln,
            column: col,
            isDefinition: false,
            isWriteAccess: false,
            preview: getPreviewLine(abs, ln),
          });
        }
        return { ok: true, path: tgt.relPath, count: locations.length, locations, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP references lookup failed') };
    }
  };

  const lspSymbols = async ({ workspaceId = 'default', sessionId = '', path: relPath = '', expectedEpoch = undefined } = {}) => {
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (rootRes.session) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ tgt, request, worktreeEpoch }) => {
        const res = await request('textDocument/documentSymbol', {
          textDocument: { uri: tgt.uri },
        });
        const symbols = [];
        const visit = (item, container = '') => {
          if (!item || symbols.length >= 160) return;
          const name = String(item.name || '').trim();
          const range = item.selectionRange || item.range || item.location?.range;
          const rawKind = lspSymbolKindName(item.kind);
          if (name && range) {
            symbols.push({
              name,
              kind: formatLspSymbolKind(rawKind),
              rawKind,
              line: (range.start?.line ?? 0) + 1,
              column: (range.start?.character ?? 0) + 1,
              containerName: item.containerName || container,
            });
          }
          if (Array.isArray(item.children)) {
            for (const ch of item.children) visit(ch, name || container);
          }
        };
        if (Array.isArray(res)) {
          for (const item of res) visit(item, '');
        }
        return { ok: true, path: tgt.relPath, count: symbols.length, symbols, ...(worktreeEpoch !== undefined ? { worktreeEpoch } : {}) };
      }, { session: rootRes.session, expectedEpoch });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP symbols lookup failed') };
    }
  };

  const lspRename = async ({
    workspaceId = 'default',
    sessionId = '',
    path: relPath = '',
    line = 1,
    column = 1,
    newName = '',
    dryRun = true,
    expectedEpoch = undefined,
  } = {}) => {
    const cleanNew = String(newName || '').trim();
    if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(cleanNew)) {
      return { ok: false, status: 400, error: `Invalid identifier name "${cleanNew}".` };
    }
    const rootRes = resolveIntelRoot(workspaceId, sessionId);
    if (!rootRes.ok) return rootRes;
    if (!dryRun && !rootRes.session) {
      return { ok: false, status: 400, error: 'Applying cross-file rename requires an active coding worktree session.' };
    }
    if (rootRes.session && (!dryRun || expectedEpoch !== undefined)) {
      const epChk = evaluateExpectedWorktreeEpoch(rootRes.session.worktreeEpoch, expectedEpoch);
      if (!epChk.ok) return epChk;
    }
    try {
      return await runTsLspSession(rootRes.rootDir, relPath, async ({ realRoot, tgt, request, confinedAbsFromUri, relByAbs, contentByAbs, getPreviewLine }) => {
        const l0 = Math.max(0, (Number(line) || 1) - 1);
        const c0 = Math.max(0, (Number(column) || 1) - 1);
        let oldName = '';
        try {
          const prep = await request('textDocument/prepareRename', {
            textDocument: { uri: tgt.uri },
            position: { line: l0, character: c0 },
          });
          if (prep && typeof prep.placeholder === 'string') oldName = prep.placeholder;
        } catch (err) {
          console.warn('[coding-lsp-intel] textDocument/prepareRename failed:', String(err?.message || err));
        }

        const edit = await request('textDocument/rename', {
          textDocument: { uri: tgt.uri },
          position: { line: l0, character: c0 },
          newName: cleanNew,
        });
        if (!edit || (!edit.changes && !Array.isArray(edit.documentChanges))) {
          return { ok: false, status: 400, error: 'Symbol cannot be renamed at this position.' };
        }

        const editsByAbs = new Map();
        const addEditList = (uri, textEdits) => {
          const abs = confinedAbsFromUri(uri);
          if (!abs || !Array.isArray(textEdits)) return;
          const rel = relByAbs.get(abs) || path.relative(realRoot, abs).replace(/\\/g, '/');
          const arr = editsByAbs.get(abs) || [];
          for (const te of textEdits) {
            if (!te?.range) continue;
            arr.push({
              rel,
              range: te.range,
              newText: String(te.newText ?? cleanNew),
            });
          }
          if (arr.length) editsByAbs.set(abs, arr);
        };

        if (edit.changes && typeof edit.changes === 'object') {
          for (const [uri, list] of Object.entries(edit.changes)) addEditList(uri, list);
        }
        if (Array.isArray(edit.documentChanges)) {
          for (const dc of edit.documentChanges) {
            if (dc?.textDocument?.uri && Array.isArray(dc.edits)) {
              addEditList(dc.textDocument.uri, dc.edits);
            }
          }
        }

        const previewLocs = [];
        for (const [abs, list] of editsByAbs.entries()) {
          for (const item of list) {
            const ln = (item.range.start?.line ?? 0) + 1;
            const col = (item.range.start?.character ?? 0) + 1;
            previewLocs.push({ path: item.rel, line: ln, column: col, preview: getPreviewLine(abs, ln) });
          }
        }
        const preview = computeRenamePreviewSummary(previewLocs, oldName || 'symbol', cleanNew);
        if (dryRun) {
          return {
            ok: true,
            dryRun: true,
            applied: false,
            oldName: oldName || 'symbol',
            newName: cleanNew,
            fileCount: preview.fileCount,
            preview,
            locations: previewLocs,
          };
        }

        snapshotWorkspaceFiles(rootRes.session, 'pre_rename');
        const modifiedFiles = [];
        for (const [abs, list] of editsByAbs.entries()) {
          const rel = list[0].rel;
          const safe = resolveInsideDir(realRoot, rel);
          let text = contentByAbs.get(abs) ?? fs.readFileSync(safe.absPath, 'utf8');
          const spans = list
            .map(item => ({
              start: offsetFromLineCol(text, (item.range.start?.line ?? 0) + 1, (item.range.start?.character ?? 0) + 1),
              end: offsetFromLineCol(text, (item.range.end?.line ?? 0) + 1, (item.range.end?.character ?? 0) + 1),
              newText: item.newText,
            }))
            .sort((a, b) => b.start - a.start);
          for (const sp of spans) {
            text = text.slice(0, sp.start) + sp.newText + text.slice(sp.end);
          }
          fs.writeFileSync(safe.absPath, text, 'utf8');
          modifiedFiles.push(rel);
        }
        snapshotWorkspaceFiles(rootRes.session, 'post_rename');
        const worktreeEpoch = bumpWorktreeEpoch(rootRes.session, 'code_lsp_rename');
        persistCodingState();
        emitSessionEvent(rootRes.session.sessionId, {
          type: 'lsp_rename',
          sessionId: rootRes.session.sessionId,
          oldName: oldName || 'symbol',
          newName: cleanNew,
          modifiedFiles,
          worktreeEpoch,
        });
        return {
          ok: true,
          dryRun: false,
          applied: true,
          oldName: oldName || 'symbol',
          newName: cleanNew,
          fileCount: modifiedFiles.length,
          modifiedFiles,
          worktreeEpoch,
          preview,
        };
      });
    } catch (err) {
      return { ok: false, status: 400, error: String(err?.message || 'LSP rename failed') };
    }
  };

  return {
    loadLspConfig,
    lspHover,
    lspDefinition,
    lspReferences,
    lspSymbols,
    lspRename,
    resolveLocalTscBin,
    runTsLspSession,
  };
}
