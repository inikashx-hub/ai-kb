import {
  getSandboxLanguageForTool,
  normalizeWorkspaceRelPath,
  sanitizeSandboxResult,
  validateVmToolArgs,
} from "../../../web/lib/sandbox-core.mjs";
import {
  buildUstarTar,
  isLikelyUtf8TextBytes,
  parseUstarTar,
} from "../../../web/lib/sandbox-archive-core.mjs";
import { selectSandboxRuntimeAdapter } from "../../../web/lib/runtime-adapters-core.mjs";
import {
  classifyWorkspaceArtifactKind,
  evaluateLibOsOperationAdmission,
  normalizeWorkspaceProvenanceManifest,
} from "../../../web/lib/agent-libos-core.mjs";
import { logSwallowed } from './error-log.mjs';

export function createWorkerWorkspaceSandbox({ WORKSPACE_SNAPSHOT_VAULT_KEY, WORKSPACE_ARCHIVE_VAULT_KEY, MAX_WORKER_VM_FILE_BYTES, MAX_WORKER_VM_BINARY_BYTES, enc, callB2Vault } = {}) {
  function resolveSafeWorkerPath(rawPath = "", { allowRoot = false } = {}) {
    const trimmed = String(rawPath ?? "").trim();
    const cleanRaw = trimmed === "." ? "" : trimmed;
    const norm = normalizeWorkspaceRelPath(cleanRaw, { allowEmpty: allowRoot });
    if (norm === null || (!allowRoot && !norm)) {
      return { ok: false, error: `Invalid workspace path: "${String(rawPath || "")}"` };
    }
    return { ok: true, relPath: norm };
  }

  async function gzipBytes(u8) {
    if (typeof CompressionStream === "function") {
      const cs = new CompressionStream("gzip");
      const writer = cs.writable.getWriter();
      await writer.write(u8);
      await writer.close();
      return new Uint8Array(await new Response(cs.readable).arrayBuffer());
    }
    const { gzipSync } = await import("node:zlib");
    return new Uint8Array(gzipSync(u8));
  }

  async function gunzipBytes(gzU8) {
    if (typeof DecompressionStream === "function") {
      const ds = new DecompressionStream("gzip");
      const writer = ds.writable.getWriter();
      await writer.write(gzU8);
      await writer.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    const { gunzipSync } = await import("node:zlib");
    return new Uint8Array(gunzipSync(gzU8));
  }

  function bytesToBase64(u8) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode(...u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || "").trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function packWorkspaceTarGz() {
    const textRows = this.sql.exec("SELECT path, content, updated_at FROM workspace_files ORDER BY path ASC").toArray();
    const blobRows = this.sql.exec("SELECT path, data_b64, updated_at FROM workspace_blobs ORDER BY path ASC").toArray();
    const entries = [];
    for (const r of textRows) {
      entries.push({
        path: r.path,
        data: enc.encode(String(r.content || "")),
        mtimeMs: Date.parse(r.updated_at || "") || Date.now(),
      });
    }
    for (const b of blobRows) {
      try {
        entries.push({
          path: b.path,
          data: this.base64ToBytes(b.data_b64),
          mtimeMs: Date.parse(b.updated_at || "") || Date.now(),
        });
      } catch (_err) { logSwallowed('workspace-sandbox:L88', _err); }
    }
    const tar = buildUstarTar(entries);
    return this.gzipBytes(tar);
  }

  async function restoreWorkspaceFromTarGz(gzBytes) {
    const tar = await this.gunzipBytes(gzBytes instanceof Uint8Array ? gzBytes : new Uint8Array(gzBytes));
    const entries = parseUstarTar(tar);
    let restored = 0;
    let binaryCount = 0;
    for (const e of entries) {
      const check = this.resolveSafeWorkerPath(e.path);
      if (!check.ok || !check.relPath) continue;
      const updatedAt = new Date(e.mtimeMs || Date.now()).toISOString();
      if (isLikelyUtf8TextBytes(e.data) && e.bytes <= MAX_WORKER_VM_FILE_BYTES) {
        const text = new TextDecoder().decode(e.data);
        this.sql.exec(
          "INSERT INTO workspace_files (path, content, bytes, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET content=excluded.content, bytes=excluded.bytes, updated_at=excluded.updated_at",
          check.relPath,
          text,
          e.bytes,
          updatedAt
        );
        this.sql.exec("DELETE FROM workspace_blobs WHERE path = ?", check.relPath);
      } else if (e.bytes <= MAX_WORKER_VM_BINARY_BYTES) {
        this.sql.exec(
          "INSERT INTO workspace_blobs (path, data_b64, bytes, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data_b64=excluded.data_b64, bytes=excluded.bytes, updated_at=excluded.updated_at",
          check.relPath,
          this.bytesToBase64(e.data),
          e.bytes,
          updatedAt
        );
        this.sql.exec("DELETE FROM workspace_files WHERE path = ?", check.relPath);
        binaryCount += 1;
      }
      restored += 1;
    }
    return { restoredCount: restored, binaryCount };
  }

  async function hydrateWorkspaceFromVault({ force = false } = {}) {
    if (!force) {
      const cntText = this.sql.exec("SELECT COUNT(*) AS cnt FROM workspace_files").toArray();
      const cntBlob = this.sql.exec("SELECT COUNT(*) AS cnt FROM workspace_blobs").toArray();
      if (Number(cntText?.[0]?.cnt || 0) + Number(cntBlob?.[0]?.cnt || 0) > 0) {
        return { ok: true, restoredCount: 0, alreadyPopulated: true };
      }
    }

    // Prefer binary-safe tar.gz archive in B2/R2 Vault
    const tarResp = await callB2Vault(this.env, this.getTenantB2Key(WORKSPACE_ARCHIVE_VAULT_KEY), { method: "GET" }).catch(() => null);
    if (tarResp && tarResp.ok) {
      try {
        const rawBytes = new Uint8Array(await tarResp.arrayBuffer());
        if (rawBytes.byteLength > 0) {
          const out = await this.restoreWorkspaceFromTarGz(rawBytes);
          if (out.restoredCount > 0) {
            this.setMeta("vmLastHydratedAt", new Date().toISOString(), new Date().toISOString());
            return { ok: true, format: "tar.gz", ...out };
          }
        }
      } catch (_err) { logSwallowed('workspace-sandbox:L150', _err); }
    }

    const resp = await callB2Vault(this.env, this.getTenantB2Key(WORKSPACE_SNAPSHOT_VAULT_KEY), { method: "GET" }).catch(() => null);
    if (!resp || resp.status === 404 || !resp.ok) {
      return { ok: true, restoredCount: 0 };
    }
      const data = await resp.json().catch(() => null);
    const filesMap = data?.files && typeof data.files === "object" ? data.files : {};
    let restoredCount = 0;
    const nowIso = new Date().toISOString();
    for (const [rawPath, entry] of Object.entries(filesMap)) {
      const check = this.resolveSafeWorkerPath(rawPath);
      if (!check.ok || !check.relPath) continue;
      const content = typeof entry === "string" ? entry : String(entry?.content ?? "");
      const bytes = enc.encode(content).byteLength;
      if (bytes > MAX_WORKER_VM_FILE_BYTES) continue;
      const updatedAt = String(entry?.updatedAt || nowIso);
      this.sql.exec(
        "INSERT INTO workspace_files (path, content, bytes, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET content=excluded.content, bytes=excluded.bytes, updated_at=excluded.updated_at",
        check.relPath,
        content,
        bytes,
        updatedAt
      );
      restoredCount += 1;
    }
    if (data?.provenanceManifest && typeof data.provenanceManifest === "object") {
      const normManifest = normalizeWorkspaceProvenanceManifest(data.provenanceManifest);
      for (const rec of Object.values(normManifest.artifacts || {})) {
        try {
          this.recordWorkspaceArtifactProvenanceSync(rec);
        } catch (_err) { logSwallowed('workspace-sandbox:L182', _err); }
      }
    }
    if (restoredCount > 0) this.setMeta("vmLastHydratedAt", nowIso, nowIso);
    return { ok: true, format: "json_legacy", restoredCount };
  }

  async function snapshotWorkspaceToVault() {
    const rows = this.sql.exec("SELECT path, content, bytes, updated_at FROM workspace_files ORDER BY path ASC").toArray();
    const blobRows = this.sql.exec("SELECT path, bytes, updated_at FROM workspace_blobs ORDER BY path ASC").toArray();
    const snapshotAt = new Date().toISOString();

    let gzBytes = null;
    try {
      gzBytes = await this.packWorkspaceTarGz();
    } catch (_err) { logSwallowed('workspace-sandbox:L197', _err); }

    const archiveKey = this.getTenantB2Key(WORKSPACE_ARCHIVE_VAULT_KEY);
    const snapshotKey = this.getTenantB2Key(WORKSPACE_SNAPSHOT_VAULT_KEY);
    const wsIdLabel = this.workspaceId && this.workspaceId !== "default-workspace" ? this.workspaceId : "default";
    let tarResp = null;
    if (gzBytes) {
      tarResp = await callB2Vault(this.env, archiveKey, {
        method: "PUT",
        body: gzBytes,
        contentType: "application/gzip",
      }).catch(() => null);
    }

    const files = {};
    for (const r of rows) {
      files[r.path] = { content: String(r.content || ""), bytes: Number(r.bytes || 0), updatedAt: r.updated_at };
    }
    const payload = {
      version: 3,
      format: gzBytes ? "tar.gz" : "json",
      workspaceId: wsIdLabel,
      snapshotAt,
      binaryCount: blobRows.length,
      provenanceManifest: this.getWorkspaceProvenanceManifestSync(),
      files,
    };
    const resp = await callB2Vault(this.env, snapshotKey, {
      method: "PUT",
      body: JSON.stringify(payload),
      contentType: "application/json; charset=utf-8",
    }).catch(() => null);
    if ((tarResp && tarResp.ok) || (resp && resp.ok)) {
      this.setMeta("vmLastSnapshotAt", snapshotAt, snapshotAt);
      return {
        ok: true,
        format: tarResp?.ok ? "tar.gz" : "json",
        workspaceId: wsIdLabel,
        fileCount: rows.length + blobRows.length,
        binaryFileCount: blobRows.length,
        vaultKey: tarResp?.ok ? archiveKey : snapshotKey,
        snapshotAt,
      };
    }
    return {
      ok: false,
      workspaceId: "default",
      fileCount: rows.length + blobRows.length,
      error: "B2 Vault unavailable for VM snapshot (files remain saved in Durable Object SQLite).",
    };
  }

  async function listWorkspaceFiles(dirPath = ".") {
    await this.hydrateWorkspaceFromVault();
    const check = this.resolveSafeWorkerPath(dirPath || ".", { allowRoot: true });
    if (!check.ok) return { ok: false, error: check.error };
    const prefix = check.relPath ? `${check.relPath}/` : "";
    const rows = this.sql.exec("SELECT path, bytes, updated_at FROM workspace_files ORDER BY path ASC LIMIT 500").toArray();
    const blobRows = this.sql.exec("SELECT path, bytes, updated_at FROM workspace_blobs ORDER BY path ASC LIMIT 500").toArray();
    const files = [];
    for (const r of rows) {
      if (!prefix || r.path === check.relPath || r.path.startsWith(prefix)) {
        files.push({ path: r.path, sizeBytes: Number(r.bytes || 0), binary: false, updatedAt: r.updated_at });
      }
    }
    for (const b of blobRows) {
      if (!prefix || b.path === check.relPath || b.path.startsWith(prefix)) {
        files.push({ path: b.path, sizeBytes: Number(b.bytes || 0), binary: true, updatedAt: b.updated_at });
      }
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    return {
      ok: true,
      workspaceId: "default",
      runtime: "worker-vm",
      path: check.relPath || ".",
      files,
      lastSnapshotAt: this.getMeta("vmLastSnapshotAt", ""),
    };
  }

  async function readWorkspaceFile(relPath, maxChars = 32000, opts = {}) {
    await this.hydrateWorkspaceFromVault();
    const check = this.resolveSafeWorkerPath(relPath);
    if (!check.ok) return { ok: false, error: check.error };
    const rows = this.sql.exec("SELECT path, content, bytes, updated_at FROM workspace_files WHERE path = ?", check.relPath).toArray();
    if (!rows.length) return { ok: false, error: `File not found in /workspace: ${check.relPath}` };
    const raw = String(rows[0].content || "");
    const existingProv = this.getWorkspaceArtifactProvenanceSync(check.relPath);
    if (existingProv && (opts.enforceAdmission || opts.claimedTrustRole || existingProv.artifactKind === "workspace_skill")) {
      const adm = evaluateLibOsOperationAdmission({
        toolName: "vm_read_file",
        args: { path: check.relPath },
        currentRunId: String(opts.currentRunId || opts.runId || ""),
        authorRole: String(opts.authorRole || "worker"),
        claimedTrustRole: String(opts.claimedTrustRole || ""),
        workspaceProvenance: this.getWorkspaceProvenanceManifestSync(),
        targetArtifactProvenance: existingProv,
        targetContentsByPath: { [check.relPath]: raw },
        confirmed: Boolean(opts.confirmed),
      });
      if (adm.tampered || adm.privilegeEscalationDetected || (opts.claimedTrustRole && !adm.allowed)) {
        return {
          ok: false,
          error: adm.reason,
          tampered: Boolean(adm.tampered),
          privilegeEscalationDetected: Boolean(adm.privilegeEscalationDetected),
          requiresEndorsement: Boolean(adm.requiresEndorsement),
          policy: adm.policy,
        };
      }
    }
    const cap = Math.min(64000, Math.max(200, Number(maxChars) || 32000));
    const truncated = raw.length > cap;
    return {
      ok: true,
      workspaceId: "default",
      path: rows[0].path,
      content: truncated ? `${raw.slice(0, cap)}\n\n...[truncated]` : raw,
      truncated,
      bytes: Number(rows[0].bytes || 0),
      updatedAt: rows[0].updated_at,
      ...(existingProv ? { provenance: existingProv } : {}),
    };
  }

  async function writeWorkspaceFile(relPath, content, opts = {}) {
    await this.hydrateWorkspaceFromVault();
    const check = this.resolveSafeWorkerPath(relPath);
    if (!check.ok) return { ok: false, error: check.error };
    if (check.relPath === ".aikb-provenance.json" || check.relPath === ".aikb-taint.json" || check.relPath.startsWith(".aikb-net/")) {
      return { ok: false, error: `Access denied: reserved security metadata file "${check.relPath}".` };
    }
    const claimedRole = String(opts.claimedTrustRole || opts.trustRole || "").trim();
    if (claimedRole && !opts.confirmed) {
      const preAdm = evaluateLibOsOperationAdmission({
        toolName: "vm_write_file",
        args: { path: check.relPath, content },
        currentRunId: String(opts.currentRunId || opts.runId || ""),
        authorRole: String(opts.authorRole || "worker"),
        claimedTrustRole: claimedRole,
        workspaceProvenance: this.getWorkspaceProvenanceManifestSync(),
        targetArtifactProvenance: this.getWorkspaceArtifactProvenanceSync(check.relPath) || {
          artifactKey: check.relPath,
          artifactKind: classifyWorkspaceArtifactKind(check.relPath),
          selfAuthored: true,
          endorsed: false,
          authorRole: String(opts.authorRole || "worker"),
        },
        confirmed: false,
      });
      if (!preAdm.allowed) {
        return {
          ok: false,
          error: preAdm.reason,
          policy: preAdm.policy,
          privilegeEscalationDetected: Boolean(preAdm.privilegeEscalationDetected),
          requiresEndorsement: Boolean(preAdm.requiresEndorsement),
        };
      }
    }
    const text = String(content ?? "");
    const bytes = enc.encode(text).byteLength;
    if (bytes > MAX_WORKER_VM_FILE_BYTES) {
      return { ok: false, error: `File exceeds Worker VM limit (${MAX_WORKER_VM_FILE_BYTES} bytes).` };
    }
    const nowIso = new Date().toISOString();
    this.sql.exec(
      "INSERT INTO workspace_files (path, content, bytes, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET content=excluded.content, bytes=excluded.bytes, updated_at=excluded.updated_at",
      check.relPath,
      text,
      bytes,
      nowIso
    );
    let provenance = null;
    try {
      const provRes = this.recordWorkspaceArtifactProvenanceSync({
        artifactKey: check.relPath,
        artifactKind: classifyWorkspaceArtifactKind(check.relPath),
        content: text,
        runId: String(opts.runId || opts.currentRunId || ""),
        jobId: String(opts.jobId || ""),
        stepSeq: Number(opts.stepSeq || 0),
        round: Number(opts.round || 0),
        toolName: String(opts.toolName || "vm_write_file"),
        authorRole: String(opts.authorRole || "worker"),
        claimedTrustRole: claimedRole,
        stepEvidenceHash: String(opts.stepEvidenceHash || ""),
        tainted: Boolean(opts.tainted),
        taintReason: String(opts.taintReason || ""),
        createdAt: nowIso,
      });
      provenance = provRes?.record || null;
    } catch (_err) { logSwallowed('workspace-sandbox:L390', _err); }
    let feavl = null;
    try {
      const committed = this.docHistory.commitDoc({
        keyPath: `workspace_files/${check.relPath}`,
        content: text,
        source: "worker_file_write",
        reason: `writeWorkspaceFile:${check.relPath}`,
        updatedAt: nowIso,
        updateWorkspaceDocs: false,
      });
      feavl = {
        docKey: `workspace_files/${check.relPath}`,
        version: committed.version,
        hash61: committed.hash61,
        deduplicated: committed.deduplicated,
      };
    } catch (_err) { logSwallowed('workspace-sandbox:L407', _err); }
    try {
      this.speculativeCache?.invalidateWorkspaceNamespace?.("default", "vm_write_file");
    } catch (_err) { logSwallowed('workspace-sandbox:L410', _err); }
    return {
      ok: true,
      workspaceId: "default",
      path: check.relPath,
      bytes,
      updatedAt: nowIso,
      ...(provenance ? { provenance } : {}),
      ...(feavl ? { feavl } : {}),
    };
  }

  async function editWorkspaceFile(relPath, oldText, newText, opts = {}) {
    await this.hydrateWorkspaceFromVault();
    const check = this.resolveSafeWorkerPath(relPath);
    if (!check.ok) return { ok: false, error: check.error };
    const rows = this.sql.exec("SELECT content FROM workspace_files WHERE path = ?", check.relPath).toArray();
    if (!rows.length) return { ok: false, error: `File not found in /workspace: ${check.relPath}` };
    const raw = String(rows[0].content || "");
    if (!oldText || !raw.includes(oldText)) {
      return { ok: false, error: "oldText snippet not found in target file." };
    }
    const updated = raw.replace(oldText, String(newText ?? ""));
    return this.writeWorkspaceFile(check.relPath, updated, { ...opts, toolName: opts.toolName || "vm_edit_file" });
  }

  function hasRemoteSandboxBinding() {
    return Boolean(
      (this.env.SANDBOX && typeof this.env.SANDBOX.fetch === "function") ||
      String(this.env.SANDBOX_URL || "").trim()
    );
  }

  async function delegateToRemoteWorkerSandbox(payload, endpointPath = "/run") {
    const cleanEndpoint = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
    const secret = String(this.env.SANDBOX_SECRET || this.env.WORKSPACE_AUTH_SECRET || "").trim();
    const headers = {
      "Content-Type": "application/json",
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    };
    if (this.env.SANDBOX && typeof this.env.SANDBOX.fetch === "function") {
      const resp = await this.env.SANDBOX.fetch(`https://sandbox.internal${cleanEndpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`Remote Sandbox returned HTTP ${resp.status}`);
      return await resp.json();
    }
    const urlStr = String(this.env.SANDBOX_URL || "").trim().replace(/\/+$/, "");
    if (urlStr) {
      const fetcher = typeof this.env.__FETCH_SANDBOX === "function" ? this.env.__FETCH_SANDBOX : fetch;
      const targetUrl = /\/(?:run|vm-tool)$/i.test(urlStr) ? urlStr : `${urlStr}${cleanEndpoint}`;
      const resp = await fetcher(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error(`Remote SANDBOX_URL returned HTTP ${resp.status}`);
      return await resp.json();
    }
    return null;
  }

  async function delegateToRemoteBrowserRunner(endpointPath, payload) {
    const cleanEndpoint = endpointPath.startsWith("/") ? endpointPath : `/${endpointPath}`;
    const secret = String(this.env.SANDBOX_SECRET || this.env.WORKSPACE_AUTH_SECRET || "").trim();
    const headers = {
      "Content-Type": "application/json",
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    };
    if (this.env.SANDBOX && typeof this.env.SANDBOX.fetch === "function") {
      const resp = await this.env.SANDBOX.fetch(`https://sandbox.internal${cleanEndpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        if (resp.status === 422 && data && data.ok === false) return data;
        const err = new Error(data?.error || `Remote Sandbox browser returned HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      return data;
    }
    const rawUrl = String(this.env.SANDBOX_URL || "").trim().replace(/\/+$/, "");
    if (rawUrl) {
      const baseUrl = rawUrl.replace(/\/(?:run|vm-tool)$/i, "");
      const fetcher = typeof this.env.__FETCH_SANDBOX === "function" ? this.env.__FETCH_SANDBOX : fetch;
      const resp = await fetcher(`${baseUrl}${cleanEndpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok) {
        if (resp.status === 422 && data && data.ok === false) return data;
        const err = new Error(data?.error || `Remote SANDBOX_URL browser returned HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      return data;
    }
    return null;
  }

  async function execWorkspaceCommand(args = {}, opts = {}) {
    await this.hydrateWorkspaceFromVault();
    const normArgs = args && typeof args === "object"
      ? { ...args, command: args.command || args.cmd || "" }
      : {};
    const v = validateVmToolArgs("vm_exec", normArgs);
    if (!v.ok) return { ok: false, error: v.error };
    const { command: cmd, args: subArgs } = v;
    const manifest = this.getWorkspaceProvenanceManifestSync();
    const targetContentsByPath = {};
    for (const a of subArgs.slice(0, 4)) {
      const rawA = String(a || "").trim();
      if (!rawA || rawA.startsWith("-")) continue;
      const chk = this.resolveSafeWorkerPath(rawA);
      if (chk.ok && chk.relPath) {
        const rows = this.sql.exec("SELECT content FROM workspace_files WHERE path = ?", chk.relPath).toArray();
        if (rows.length) targetContentsByPath[chk.relPath] = String(rows[0].content ?? "");
      }
    }
    const libosAdm = evaluateLibOsOperationAdmission({
      toolName: "vm_exec",
      args: { command: cmd, args: subArgs },
      currentRunId: String(opts.currentRunId || opts.runId || args?.currentRunId || ""),
      authorRole: String(opts.authorRole || args?.authorRole || "worker"),
      claimedTrustRole: String(opts.claimedTrustRole || args?.claimedTrustRole || ""),
      workspaceProvenance: manifest,
      targetContentsByPath,
      confirmed: Boolean(opts.confirmed || args?.confirmed),
    });
    if (!libosAdm.allowed) {
      return {
        ok: false,
        cmd,
        exitCode: 126,
        error: libosAdm.reason,
        policy: libosAdm.policy,
        requireHitl: Boolean(libosAdm.requireHitl),
        requiresPasskey: Boolean(libosAdm.requiresPasskey),
        requiresEndorsement: Boolean(libosAdm.requiresEndorsement),
        tampered: Boolean(libosAdm.tampered),
        privilegeEscalationDetected: Boolean(libosAdm.privilegeEscalationDetected),
      };
    }
    if (cmd === "pwd") return { ok: true, cmd, exitCode: 0, stdout: "/workspace", stderr: "" };
    if (cmd === "echo") return { ok: true, cmd, exitCode: 0, stdout: subArgs.join(" "), stderr: "" };
    if (cmd === "ls" || cmd === "find") {
      const target = subArgs.find((a) => !a.startsWith("-")) || ".";
      const listed = await this.listWorkspaceFiles(target);
      if (!listed.ok) return listed;
      return { ok: true, cmd, exitCode: 0, stdout: listed.files.map((f) => f.path).join("\n"), stderr: "" };
    }
    if (cmd === "cat" || cmd === "head" || cmd === "tail" || cmd === "wc" || cmd === "stat") {
      const target = subArgs.find((a) => !a.startsWith("-")) || "";
      if (!target) return { ok: false, error: `${cmd} requires a file path.` };
      const rd = await this.readWorkspaceFile(target, 64000, opts);
      if (!rd.ok) return rd;
      const lines = rd.content.split(/\r?\n/);
      let stdout = rd.content;
      if (cmd === "head") stdout = lines.slice(0, 20).join("\n");
      else if (cmd === "tail") stdout = lines.slice(-20).join("\n");
      else if (cmd === "wc") {
        const words = rd.content.trim() ? rd.content.trim().split(/\s+/).length : 0;
        stdout = `${lines.length} ${words} ${rd.bytes} ${rd.path}`;
      } else if (cmd === "stat") {
        stdout = `File: ${rd.path}\nSize: ${rd.bytes} bytes\nModified: ${rd.updatedAt}`;
      }
      return { ok: true, cmd, exitCode: 0, stdout, stderr: "" };
    }
    if (cmd === "grep") {
      const pattern = subArgs.find((a) => !a.startsWith("-")) || "";
      if (!pattern) return { ok: false, error: "grep requires a pattern." };
      const rows = this.sql.exec("SELECT path, content FROM workspace_files ORDER BY path ASC LIMIT 100").toArray();
      const hits = [];
      for (const r of rows) {
        const lines = String(r.content || "").split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (line.includes(pattern) && hits.length < 60) {
            hits.push(`${r.path}:${idx + 1}:${line.slice(0, 160)}`);
          }
        });
      }
      return { ok: true, cmd, exitCode: 0, stdout: hits.join("\n"), stderr: "" };
    }
    if (cmd === "touch") {
      const target = subArgs.find((a) => !a.startsWith("-")) || "";
      if (!target) return { ok: false, error: "touch requires a file path." };
      const check = this.resolveSafeWorkerPath(target);
      if (!check.ok) return { ok: false, error: check.error };
      const exists = this.sql.exec("SELECT path FROM workspace_files WHERE path = ?", check.relPath).toArray();
      if (!exists.length) await this.writeWorkspaceFile(check.relPath, "", opts);
      return { ok: true, cmd, exitCode: 0, stdout: "", stderr: "" };
    }
    if (cmd === "cp" || cmd === "mv") {
      const nonFlags = subArgs.filter((a) => !a.startsWith("-"));
      if (nonFlags.length < 2) return { ok: false, error: `${cmd} requires source and destination paths.` };
      const rd = await this.readWorkspaceFile(nonFlags[0], 64000, opts);
      if (!rd.ok) return rd;
      const wr = await this.writeWorkspaceFile(nonFlags[1], rd.content, opts);
      if (!wr.ok) return wr;
      if (cmd === "mv") {
        const srcNorm = this.resolveSafeWorkerPath(nonFlags[0]);
        if (srcNorm.ok) this.sql.exec("DELETE FROM workspace_files WHERE path = ?", srcNorm.relPath);
      }
      return { ok: true, cmd, exitCode: 0, stdout: "", stderr: "" };
    }
    if (cmd === "mkdir") {
      return { ok: true, cmd, exitCode: 0, stdout: "", stderr: "" };
    }
    const hasRemote = Boolean(
      (this.env.SANDBOX && typeof this.env.SANDBOX.fetch === "function") ||
      String(this.env.SANDBOX_URL || "").trim()
    );
    if (hasRemote) {
      await this.hydrateWorkspaceFromVault();
      let workspaceSnapshotB64 = "";
      try {
        workspaceSnapshotB64 = this.bytesToBase64(await this.packWorkspaceTarGz());
      } catch (_err) { logSwallowed('workspace-sandbox:L634', _err); }
      const remote = await this.delegateToRemoteWorkerSandbox(
        {
          type: "exec",
          workspaceId: "default",
          toolName: "vm_exec",
          args: { command: cmd, args: subArgs, cwd: v.cwd || "", timeoutMs: v.timeoutMs },
          cmd,
          workspaceSnapshotB64,
          includeArchiveB64: true,
        },
        "/vm-tool"
      ).catch((e) => ({
        ok: false,
        error: String(e?.message || "Remote container exec failed"),
      }));
      if (remote) {
        if (typeof remote.archiveB64 === "string" && remote.archiveB64.trim()) {
          await this.restoreWorkspaceFromTarGz(this.base64ToBytes(remote.archiveB64)).catch(() => {});
        }
        return remote;
      }
    }
    return {
      ok: false,
      cmd,
      exitCode: 1,
      error: `Command "${cmd}" requires a connected Sandbox Runner (SANDBOX / SANDBOX_URL) or paired Companion Node on Cloudflare Worker.`,
    };
  }

  function selectWorkerSandboxRuntime({ isAutonomous = false, preferredRuntime = "" } = {}) {
    const leaseStatus = this.getLocalNodeStatus();
    const hasContainerBinding = Boolean(
      (this.env.SANDBOX && typeof this.env.SANDBOX.fetch === "function") ||
      String(this.env.SANDBOX_URL || "").trim()
    );
    const decision = selectSandboxRuntimeAdapter({
      preferred: preferredRuntime,
      companionNodeStatus: leaseStatus,
      hasCompanionConnection: this.companionManager.isAvailable(),
      hasCloudflareSandbox: hasContainerBinding,
      hasDockerOrLocalServer: false,
      isAutonomous,
    });
    const containerOrWorkerAdapter = {
      type: decision.adapter === "cloudflare_container" ? "cloudflare_container" : "worker_local",
      isAvailable: () => true,
      runCode: async (_workspaceId, lang, args, runOpts) => this.executeRemoteWorkerSandboxDirect(lang, args, runOpts),
      executeVmTool: async (toolName, args, vmOpts) => this.execWorkerSqlVmTool(toolName, args, vmOpts),
    };
    const adapter = decision.adapter === "companion_node"
      ? this.companionManager
      : containerOrWorkerAdapter;
    return { decision, adapter };
  }

  async function execWorkerSqlVmTool(toolName, args = {}, opts = {}) {
    const t0 = Date.now();
    const normArgs = toolName === "vm_exec"
      ? { ...args, command: args?.command || args?.cmd || "" }
      : toolName === "vm_list_files"
        ? { ...args, dirPath: (args?.dirPath ?? args?.path ?? "") === "." ? "" : (args?.dirPath ?? args?.path ?? "") }
        : args;
    const v = validateVmToolArgs(toolName, normArgs);
    if (!v.ok) return { ok: false, error: v.error, durationMs: Date.now() - t0 };
    if (toolName === "vm_list_files") return await this.listWorkspaceFiles(v.dirPath || ".");
    if (toolName === "vm_read_file") return await this.readWorkspaceFile(v.path, v.maxChars, opts);
    if (toolName === "vm_write_file") return await this.writeWorkspaceFile(v.path, v.content, opts);
    if (toolName === "vm_edit_file") return await this.editWorkspaceFile(v.path, v.oldText, v.newText, opts);
    if (toolName === "vm_exec") return await this.execWorkspaceCommand(v, opts);
    return { ok: false, error: `Unknown VM tool: ${toolName}`, durationMs: Date.now() - t0 };
  }

  async function executeWorkerVmTool(toolName, args = {}, opts = {}) {
    const t0 = Date.now();
    const normArgs = toolName === "vm_exec"
      ? { ...args, command: args?.command || args?.cmd || "" }
      : toolName === "vm_list_files"
        ? { ...args, dirPath: (args?.dirPath ?? args?.path ?? "") === "." ? "" : (args?.dirPath ?? args?.path ?? "") }
        : args;
    const v = validateVmToolArgs(toolName, normArgs);
    if (!v.ok) {
      return {
        toolResult: { ok: false, error: v.error },
        summary: v.error.slice(0, 90),
        layerLabel: "Cloud VM · Guard",
        durationMs: Date.now() - t0,
      };
    }
    const { decision, adapter } = this.selectWorkerSandboxRuntime({
      isAutonomous: Boolean(opts.isAutonomous),
      preferredRuntime: opts.preferredRuntime || "",
    });
    const res = await adapter.executeVmTool(toolName, normArgs, { workspaceId: "default", ...opts });
    const runtimeBadge = decision.adapter === "companion_node"
      ? "Companion Node"
      : decision.adapter === "cloudflare_container"
        ? "CF Container"
        : "Cloud VM";
    const labelMap = {
      vm_list_files: `${runtimeBadge} · List Files`,
      vm_read_file: `${runtimeBadge} · Read File`,
      vm_write_file: `${runtimeBadge} · Write File`,
      vm_edit_file: `${runtimeBadge} · Edit File`,
      vm_exec: `${runtimeBadge} · Exec`,
    };
    return {
      toolResult: { ...res, runtime: decision.adapter },
      summary: res.ok
        ? (toolName === "vm_list_files"
            ? `${res.files?.length || 0} file(s) in /workspace`
            : toolName === "vm_exec"
              ? `${v.command} -> exit ${res.exitCode ?? 0}`
              : `${res.path || "workspace"} (${res.bytes ?? 0} B)`)
        : String(res.error || "VM tool error").slice(0, 90),
      layerLabel: labelMap[toolName] || runtimeBadge,
      durationMs: Number(res.durationMs || Date.now() - t0),
    };
  }

  async function executeRemoteWorkerSandboxDirect(lang, args = {}, opts = {}) {
    const t0 = Date.now();
    await this.hydrateWorkspaceFromVault();
    let workspaceSnapshotB64 = "";
    try {
      workspaceSnapshotB64 = this.bytesToBase64(await this.packWorkspaceTarGz());
    } catch (_err) { logSwallowed('workspace-sandbox:L761', _err); }
    const remote = await this.delegateToRemoteWorkerSandbox(
      {
        type: "code",
        workspaceId: "default",
        language: lang,
        code: String(args?.code || ""),
        inputFiles: args?.inputFiles && typeof args.inputFiles === "object" ? args.inputFiles : undefined,
        inputJson: args?.inputJson ? String(args.inputJson) : "",
        allowNetwork: Boolean(args?.allowNetwork),
        timeoutMs: args?.timeoutMs,
        workspaceSnapshotB64,
        includeArchiveB64: true,
      },
      "/run"
    ).catch((err) => ({ ok: false, error: String(err?.message || "Remote sandbox execution failed") }));
    if (remote) {
      const sanitized = sanitizeSandboxResult(remote, {
        toolName: lang === "javascript" ? "wasm_run_js" : "wasm_run_python",
        language: lang,
      });
      if (typeof remote.archiveB64 === "string" && remote.archiveB64.trim()) {
        await this.restoreWorkspaceFromTarGz(this.base64ToBytes(remote.archiveB64)).catch(() => {});
      } else if (Array.isArray(remote.createdFilesContent)) {
        for (const f of remote.createdFilesContent) {
          if (f?.path) await this.writeWorkspaceFile(f.path, String(f.content ?? ""), opts).catch(() => {});
        }
      }
      if (Array.isArray(sanitized.filesCreated)) {
        for (const createdPath of sanitized.filesCreated) {
          const chk = this.resolveSafeWorkerPath(String(createdPath || ""));
          if (!chk.ok || !chk.relPath) continue;
          const rows = this.sql.exec("SELECT content FROM workspace_files WHERE path = ?", chk.relPath).toArray();
          const content = rows.length ? String(rows[0].content ?? "") : undefined;
          try {
            this.recordWorkspaceArtifactProvenanceSync({
              artifactKey: chk.relPath,
              artifactKind: classifyWorkspaceArtifactKind(chk.relPath),
              content: content !== undefined ? content : chk.relPath,
              runId: String(opts.runId || opts.currentRunId || ""),
              jobId: String(opts.jobId || ""),
              stepSeq: Number(opts.stepSeq || 0),
              round: Number(opts.round || 0),
              toolName: lang === "javascript" ? "wasm_run_js" : "wasm_run_python",
              authorRole: String(opts.authorRole || "worker"),
              stepEvidenceHash: String(opts.stepEvidenceHash || ""),
              tainted: Boolean(opts.tainted),
              taintReason: String(opts.taintReason || ""),
            });
          } catch (_err) { logSwallowed('workspace-sandbox:L810', _err); }
        }
      }
      return { ...sanitized, runtime: remote.runtime || "cloudflare_container" };
    }
    return sanitizeSandboxResult(
      {
        ok: false,
        language: lang,
        error: `Cloudflare Worker isolate cannot spawn ${lang} without a Remote Sandbox Runner (SANDBOX_URL / SANDBOX) or paired Companion Node tunnel.`,
        durationMs: Date.now() - t0,
      },
      { toolName: lang === "javascript" ? "wasm_run_js" : "wasm_run_python", language: lang }
    );
  }

  async function executeWorkerSandboxTool(toolName, args = {}, opts = {}) {
    const t0 = Date.now();
    const lang = getSandboxLanguageForTool(toolName) || "python";
    const { decision, adapter } = this.selectWorkerSandboxRuntime({
      isAutonomous: Boolean(opts.isAutonomous),
      preferredRuntime: opts.preferredRuntime || "",
    });
    const out = await adapter.runCode("default", lang, args || {}, opts);
    const sanitized = sanitizeSandboxResult(out || {}, { toolName, language: lang });
    return {
      sanitized: { ...sanitized, runtime: out?.runtime || decision.adapter },
      runtime: decision.adapter,
      durationMs: Number(sanitized.durationMs || Date.now() - t0),
    };
  }

  return {
    resolveSafeWorkerPath,
    gzipBytes,
    gunzipBytes,
    bytesToBase64,
    base64ToBytes,
    packWorkspaceTarGz,
    restoreWorkspaceFromTarGz,
    hydrateWorkspaceFromVault,
    snapshotWorkspaceToVault,
    listWorkspaceFiles,
    readWorkspaceFile,
    writeWorkspaceFile,
    editWorkspaceFile,
    hasRemoteSandboxBinding,
    delegateToRemoteWorkerSandbox,
    delegateToRemoteBrowserRunner,
    execWorkspaceCommand,
    selectWorkerSandboxRuntime,
    execWorkerSqlVmTool,
    executeWorkerVmTool,
    executeRemoteWorkerSandboxDirect,
    executeWorkerSandboxTool,
  };
}
