// Secret sealing, subprocess env hygiene, and Streamable HTTP RPC helpers extracted from server-mcp.mjs.
import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import {
  parseStreamableHttpMcpBody,
  validateMcpEndpointUrl,
} from "../web/lib/mcp-core.mjs";
import {
  buildMcpRequestHeaders,
  MCP_PROTOCOL_LEGACY,
} from "../web/lib/mcp-protocol-core.mjs";

export const SEAL_PREFIX = "enc:v1:";

export function resolveMcpSealKeyBytes({ encryptionSecret = "", persistDir = "" } = {}) {
  const envSecret = String(
    encryptionSecret ||
      process.env.MCP_ENCRYPTION_SECRET ||
      process.env.WORKSPACE_AUTH_SECRET ||
      process.env.SESSION_SIGNING_SECRET ||
      ""
  ).trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret, "utf8").digest();
  }
  const keyFile = persistDir ? path.join(persistDir, ".mcp-seal.key") : "";
  if (keyFile) {
    try {
      if (fs.existsSync(keyFile)) {
        const existing = fs.readFileSync(keyFile, "utf8").trim();
        if (/^[0-9a-f]{64}$/i.test(existing)) {
          return Buffer.from(existing, "hex");
        }
      }
      if (!fs.existsSync(persistDir)) fs.mkdirSync(persistDir, { recursive: true });
      const rawHex = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(keyFile, rawHex, { encoding: "utf8", mode: 0o600 });
      return Buffer.from(rawHex, "hex");
    } catch (err) {
      console.warn("[server-mcp] Failed persisting MCP encryption key file:", String(err?.message || err));
    }
  }
  return crypto.randomBytes(32);
}

export function sealSecretObjectSync(obj, keyBytes) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBytes, iv);
  const plain = Buffer.from(JSON.stringify(obj), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);
  return `${SEAL_PREFIX}${iv.toString("base64")}:${combined.toString("base64")}`;
}

export function unsealSecretObjectSync(sealed, keyBytes) {
  if (typeof sealed !== "string" || !sealed.startsWith(SEAL_PREFIX)) return null;
  const parts = sealed.split(":");
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[2], "base64");
    const combined = Buffer.from(parts[3], "base64");
    if (iv.length !== 12 || combined.length < 17) return null;
    const ct = combined.subarray(0, combined.length - 16);
    const tag = combined.subarray(combined.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBytes, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plain);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function buildSafeSubprocessEnv(extraEnv = {}) {
  const env = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env.HOME || "/tmp",
    NODE_ENV: process.env.NODE_ENV || "production",
  };
  if (extraEnv && typeof extraEnv === "object" && !Array.isArray(extraEnv)) {
    for (const [k, v] of Object.entries(extraEnv).slice(0, 12)) {
      if (!/^[A-Z0-9_]{2,48}$/i.test(k)) continue;
      if (/GEMINI|SECRET|TOKEN|KEY|PASSWORD/i.test(k)) continue;
      env[k] = String(v ?? "").slice(0, 300);
    }
  }
  return env;
}

export function computeStdioConfigFingerprint(command = "", args = [], envVars = {}) {
  const payload = JSON.stringify({
    command: String(command || ""),
    args: Array.isArray(args) ? args : [],
    envVars: envVars && typeof envVars === "object" ? Object.entries(envVars).sort() : [],
  });
  return crypto.createHash("sha1").update(payload).digest("hex").slice(0, 16);
}

export async function callStreamableHttpRpc(
  connector,
  payload,
  {
    sessionId = "",
    protocolVersion = MCP_PROTOCOL_LEGACY,
    timeoutMs = 12_000,
    allowLocalhost = true,
    signal = null,
    credentialBroker = null,
  } = {}
) {
  const urlCheck = validateMcpEndpointUrl(connector.endpoint, { allowLocalhost });
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error);
  }
  if (connector?.authHandle && credentialBroker?.isReady?.()) {
    if (signal?.aborted) {
      throw new Error("MCP request aborted.");
    }
    const rpcPromise = credentialBroker.mcpHttpRpc({
      handle: connector.authHandle,
      endpoint: urlCheck.url,
      protocolVersion,
      sessionId,
      payload,
      timeoutMs,
      allowLocalhost,
    });
    if (!signal) {
      return await rpcPromise;
    }
    return await new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error("MCP request aborted."));
      signal.addEventListener("abort", onAbort, { once: true });
      rpcPromise.then(
        val => {
          signal.removeEventListener("abort", onAbort);
          resolve(val);
        },
        err => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        }
      );
    });
  }
  const headers = buildMcpRequestHeaders({
    protocolVersion,
    sessionId,
    customHeaders: connector.headers,
    authToken: connector.authToken,
  });

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const fetchSignal = signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, timeoutSignal])
    : (signal || timeoutSignal);

  const resp = await fetch(urlCheck.url, {
    method: "POST",
    headers,
    redirect: "error",
    signal: fetchSignal,
    body: JSON.stringify(payload),
  });
  const nextSessionId = resp.headers.get("Mcp-Session-Id") || resp.headers.get("mcp-session-id") || sessionId;
  const ct = resp.headers.get("content-type") || "";
  const rawText = await resp.text().catch(() => "");

  if (!resp.ok) {
    const err = new Error(`MCP server HTTP ${resp.status}: ${rawText.slice(0, 240) || resp.statusText}`);
    err.httpStatus = resp.status;
    throw err;
  }
  if (payload.id === undefined || payload.id === null) {
    return { ok: true, result: null, sessionId: nextSessionId };
  }
  const parsed = parseStreamableHttpMcpBody(ct, rawText, payload.id);
  if (!parsed.ok) {
    throw new Error(parsed.error || "Invalid MCP response");
  }
  return { ok: true, result: parsed.result, sessionId: nextSessionId };
}
