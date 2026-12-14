/**
 * Outbound HTTP/HTTPS Egress Proxy enforcing public-web SSRF and DNS-rebinding checks.
 * Shared across Chromium (`--proxy-server`), Node/Python sandboxes (`HTTP_PROXY`/`HTTPS_PROXY`),
 * eliminating per-subresource CDP `Fetch.enable('*')` pause latency while protecting all egress.
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import dns from 'node:dns/promises';
import { validatePublicWebUrl } from './web/lib/web-runner-core.mjs';
import { inspectStreamingPayloadDlp } from './web/lib/security-core.mjs';

export function isPrivateOrBlockedIpAddress(rawIp = '', { allowLoopbackForTest = false } = {}) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return 'Empty IP address';

  if (allowLoopbackForTest && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1')) {
    return '';
  }

  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (mapped.includes('.')) {
      return isPrivateOrBlockedIpAddress(mapped, { allowLoopbackForTest });
    }
    return `Blocked IPv4-mapped IPv6 address: ${ip}`;
  }

  if (net.isIPv4(ip)) {
    const octets = ip.split('.').map(Number);
    if (octets.length !== 4 || octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
      return `Invalid IPv4 address: ${ip}`;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return `Blocked private/loopback IPv4: ${ip}`;
    if (a === 169 && b === 254) return `Blocked link-local/metadata IPv4: ${ip}`;
    if (a === 172 && b >= 16 && b <= 31) return `Blocked private IPv4 (172.16/12): ${ip}`;
    if (a === 192 && b === 168) return `Blocked private IPv4 (192.168/16): ${ip}`;
    if (a === 100 && b >= 64 && b <= 127) return `Blocked CGNAT IPv4: ${ip}`;
    if (a >= 224) return `Blocked multicast/reserved IPv4: ${ip}`;
    return '';
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::0' || (!allowLoopbackForTest && ip === '::1')) {
      return `Blocked non-public IPv6 address: ${ip}`;
    }
    if (/^(?:fc|fd|fe[89ab]|ff)/i.test(ip)) {
      return `Blocked non-public IPv6 range: ${ip}`;
    }
    return '';
  }

  return `Invalid IP address literal: ${ip}`;
}

/**
 * Validate a destination hostname against syntactic SSRF rules and DNS resolution
 * results so DNS rebinding to internal/metadata/loopback IPs is blocked.
 */
export async function resolveAndValidatePublicHost(
  hostname = '',
  { allowLoopbackForTest = false, lookupFn = dns.lookup } = {}
) {
  const cleanHost = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const syntaxCheck = validatePublicWebUrl(`https://${cleanHost}`, { allowLoopbackForTest });
  if (!syntaxCheck.ok) {
    return { ok: false, error: syntaxCheck.error, addresses: [] };
  }

  if (net.isIP(cleanHost)) {
    const ipErr = isPrivateOrBlockedIpAddress(cleanHost, { allowLoopbackForTest });
    if (ipErr) return { ok: false, error: ipErr, addresses: [] };
    return { ok: true, error: '', addresses: [cleanHost] };
  }

  if (allowLoopbackForTest && cleanHost === 'localhost') {
    return { ok: true, error: '', addresses: ['127.0.0.1'] };
  }

  let resolved = [];
  try {
    resolved = await lookupFn(cleanHost, { all: true, verbatim: true });
  } catch (err) {
    return {
      ok: false,
      error: `DNS lookup failed for ${cleanHost}: ${String(err?.message || 'ENOTFOUND')}`,
      addresses: [],
    };
  }

  const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
  if (!list.length) {
    return { ok: false, error: `No DNS records returned for ${cleanHost}`, addresses: [] };
  }

  const verifiedIps = [];
  for (const entry of list) {
    const addr = String(entry?.address || entry || '').trim();
    const ipErr = isPrivateOrBlockedIpAddress(addr, { allowLoopbackForTest });
    if (ipErr) {
      return {
        ok: false,
        error: `DNS rebinding / non-public resolution blocked for ${cleanHost} -> ${ipErr}`,
        addresses: [],
      };
    }
    verifiedIps.push(addr);
  }

  return { ok: true, error: '', addresses: verifiedIps };
}

function isDomainAllowed(hostname = '', allowlist = []) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return true;
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return allowlist.some(rawDom => {
    const dom = String(rawDom || '').trim().toLowerCase();
    return dom && (host === dom || host.endsWith(`.${dom}`));
  });
}

function readBoundedRequestBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error(`Proxy payload exceeds ${maxBytes} byte inspection limit.`), { tooLarge: true }));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function buildSsrfProxyHttpServer({
  allowLoopbackForTest = false,
  lookupFn = dns.lookup,
  connectTimeoutMs = 12_000,
  maxBodyInspectBytes = 2 * 1024 * 1024,
  getAllowedDomains = () => [],
  stats,
  recordBlock,
}) {
  const server = http.createServer(async (req, res) => {
    const rawTarget = String(req.url || '');
    const check = validatePublicWebUrl(rawTarget, { allowLoopbackForTest });
    if (!check.ok) {
      recordBlock(check.error);
      res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'ssrf' });
      res.end(`Egress blocked: ${check.error}`);
      return;
    }

    const parsed = new URL(check.url);
    const allowedDomains = getAllowedDomains();
    if (!isDomainAllowed(parsed.hostname, allowedDomains)) {
      stats.domainBlockedRequests += 1;
      const reason = `Domain "${parsed.hostname}" is not in allowed egress domains.`;
      recordBlock(reason);
      res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'domain-allowlist' });
      res.end(`Egress blocked: ${reason}`);
      return;
    }

    const dnsCheck = await resolveAndValidatePublicHost(parsed.hostname, {
      allowLoopbackForTest,
      lookupFn,
    });
    if (!dnsCheck.ok || !dnsCheck.addresses.length) {
      recordBlock(dnsCheck.error);
      res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'dns-ssrf' });
      res.end(`Egress blocked: ${dnsCheck.error}`);
      return;
    }

    let bodyBuf = Buffer.alloc(0);
    try {
      bodyBuf = await readBoundedRequestBody(req, maxBodyInspectBytes);
    } catch (bodyErr) {
      const code = bodyErr?.tooLarge ? 413 : 400;
      recordBlock(bodyErr?.message || 'Invalid request body');
      res.writeHead(code, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': bodyErr?.tooLarge ? 'dlp-size-limit' : 'bad-request' });
      res.end(`Egress blocked: ${String(bodyErr?.message || 'Body read failed')}`);
      return;
    }

    const dlpCheck = inspectStreamingPayloadDlp({
      method: req.method || 'GET',
      url: check.url,
      headers: req.headers,
      bodyText: bodyBuf.length > 0 ? bodyBuf.toString('utf8') : '',
      allowedDomains,
    });
    if (dlpCheck.blocked) {
      if (dlpCheck.reasonCode === 'domain_allowlist') stats.domainBlockedRequests += 1;
      else stats.dlpBlockedRequests += 1;
      recordBlock(dlpCheck.blockReason);
      res.writeHead(403, {
        'Content-Type': 'text/plain',
        'X-Egress-Blocked': dlpCheck.reasonCode === 'domain_allowlist' ? 'domain-allowlist' : 'dlp',
      });
      res.end(`Egress blocked: ${dlpCheck.blockReason}`);
      return;
    }

    stats.allowedRequests += 1;
    const targetPort = Number(parsed.port || 80);
    const targetIp = dnsCheck.addresses[0];
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    headers.host = parsed.host;
    if (bodyBuf.length > 0) {
      headers['content-length'] = String(bodyBuf.length);
    }

    const upstreamReq = http.request(
      {
        host: targetIp,
        port: targetPort,
        method: req.method,
        path: `${parsed.pathname}${parsed.search}`,
        headers,
        timeout: connectTimeoutMs,
      },
      upstreamRes => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );

    upstreamReq.on('error', err => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain' });
      }
      res.end(`Upstream error: ${String(err?.message || 'Bad Gateway')}`);
    });
    if (bodyBuf.length > 0) {
      upstreamReq.write(bodyBuf);
    }
    upstreamReq.end();
  });

  server.on('connect', async (req, clientSocket, head) => {
    const authority = String(req.url || '').trim();
    const lastColon = authority.lastIndexOf(':');
    const rawHost = lastColon > 0 ? authority.slice(0, lastColon) : authority;
    const rawPort = lastColon > 0 ? Number(authority.slice(lastColon + 1)) : 443;
    const cleanHost = rawHost.replace(/^\[|\]$/g, '');

    if (!cleanHost || !Number.isInteger(rawPort) || rawPort <= 0 || rawPort > 65535) {
      recordBlock(`Invalid CONNECT target: ${authority}`);
      clientSocket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const allowedDomains = getAllowedDomains();
    if (!isDomainAllowed(cleanHost, allowedDomains)) {
      stats.domainBlockedRequests += 1;
      const reason = `CONNECT domain "${cleanHost}" is not in allowed egress domains.`;
      recordBlock(reason);
      clientSocket.write(
        `HTTP/1.1 403 Forbidden\r\nX-Egress-Blocked: domain-allowlist\r\nConnection: close\r\n\r\n${reason}`
      );
      clientSocket.destroy();
      return;
    }

    const dnsCheck = await resolveAndValidatePublicHost(cleanHost, {
      allowLoopbackForTest,
      lookupFn,
    });
    if (!dnsCheck.ok || !dnsCheck.addresses.length) {
      recordBlock(dnsCheck.error);
      clientSocket.write(
        `HTTP/1.1 403 Forbidden\r\nX-Egress-Blocked: ssrf\r\nConnection: close\r\n\r\n${dnsCheck.error}`
      );
      clientSocket.destroy();
      return;
    }

    stats.allowedRequests += 1;
    const upstream = net.connect({
      host: dnsCheck.addresses[0],
      port: rawPort,
      timeout: connectTimeoutMs,
    });

    upstream.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\nConnection: keep-alive\r\n\r\n');
      if (head && head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });

    const abortSockets = () => {
      try { upstream.destroy(); } catch {}
      try { clientSocket.destroy(); } catch {}
    };
    upstream.on('error', abortSockets);
    upstream.on('timeout', abortSockets);
    clientSocket.on('error', abortSockets);
  });

  return server;
}

export async function createOutboundEgressProxy({
  allowLoopbackForTest = false,
  lookupFn = dns.lookup,
  connectTimeoutMs = 12_000,
  allowedDomains = [],
  maxBodyInspectBytes = 2 * 1024 * 1024,
} = {}) {
  let domainAllowlist = Array.isArray(allowedDomains)
    ? allowedDomains.map(d => String(d || '').trim().toLowerCase()).filter(Boolean)
    : [];

  const stats = {
    allowedRequests: 0,
    blockedRequests: 0,
    dlpBlockedRequests: 0,
    domainBlockedRequests: 0,
    lastBlockedReason: '',
  };

  const recordBlock = reason => {
    stats.blockedRequests += 1;
    stats.lastBlockedReason = String(reason || '').slice(0, 240);
  };

  const server = buildSsrfProxyHttpServer({
    allowLoopbackForTest,
    lookupFn,
    connectTimeoutMs,
    maxBodyInspectBytes,
    getAllowedDomains: () => domainAllowlist,
    stats,
    recordBlock,
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      server.unref?.();
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const proxyUrl = `http://127.0.0.1:${port}`;
  const unixBridges = new Map();

  const createUnixBridge = async socketPath => {
    const absSock = path.resolve(String(socketPath || ''));
    if (!absSock) throw new Error('Unix socket path is required');
    const existing = unixBridges.get(absSock);
    if (existing) return existing;

    fs.mkdirSync(path.dirname(absSock), { recursive: true });
    try {
      if (fs.existsSync(absSock)) fs.unlinkSync(absSock);
    } catch {}

    const bridgeServer = buildSsrfProxyHttpServer({
      allowLoopbackForTest,
      lookupFn,
      connectTimeoutMs,
      maxBodyInspectBytes,
      getAllowedDomains: () => domainAllowlist,
      stats,
      recordBlock,
    });

    await new Promise((resolve, reject) => {
      bridgeServer.once('error', reject);
      bridgeServer.listen(absSock, () => {
        bridgeServer.removeListener('error', reject);
        bridgeServer.unref?.();
        try { fs.chmodSync(absSock, 0o666); } catch {}
        resolve();
      });
    });

    const handle = {
      socketPath: absSock,
      close: () =>
        new Promise(resolve => {
          unixBridges.delete(absSock);
          try {
            bridgeServer.close(() => {
              try {
                if (fs.existsSync(absSock)) fs.unlinkSync(absSock);
              } catch {}
              resolve();
            });
          } catch {
            resolve();
          }
        }),
    };
    unixBridges.set(absSock, handle);
    return handle;
  };

  return {
    port,
    proxyUrl,
    setAllowedDomains(domains = []) {
      domainAllowlist = Array.isArray(domains)
        ? domains.map(d => String(d || '').trim().toLowerCase()).filter(Boolean)
        : [];
      return [...domainAllowlist];
    },
    getProxyEnv() {
      return {
        HTTP_PROXY: proxyUrl,
        HTTPS_PROXY: proxyUrl,
        http_proxy: proxyUrl,
        https_proxy: proxyUrl,
        NO_PROXY: '',
        no_proxy: '',
      };
    },
    createUnixBridge,
    getStats: () => ({ ...stats }),
    close: async () => {
      for (const b of Array.from(unixBridges.values())) {
        await b.close();
      }
      await new Promise(resolve => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    },
  };
}
