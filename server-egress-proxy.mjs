/**
 * Outbound HTTP/HTTPS Egress Proxy enforcing public-web SSRF, DNS-rebinding,
 * domain allowlisting, and Sandbox-Scoped MITM TLS + Wire-Level DLP inspection.
 *
 * Shared across Chromium (`--proxy-server` + SPKI pin), Node/Python sandboxes
 * (`HTTP_PROXY`/`HTTPS_PROXY` + `SSL_CERT_FILE`/`NODE_EXTRA_CA_CERTS`),
 * and Bubblewrap UDS bridges so encrypted HTTPS egress cannot bypass DLP.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import dns from 'node:dns/promises';
import { validatePublicWebUrl } from './web/lib/web-runner-core.mjs';
import { inspectStreamingPayloadDlp } from './web/lib/security-core.mjs';
import {
  isDomainCoveredByList,
  narrowProgentPolicy,
  normalizeDomainToken,
  normalizeProgentPolicy,
  widenProgentPolicyWithAuthorization,
} from './web/lib/progent-policy-core.mjs';
import { logSwallowed } from './lib/error-log.mjs';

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

function matchesDomainList(hostname = '', list = []) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return list.some(rawDom => {
    const dom = String(rawDom || '').trim().toLowerCase();
    return dom && (host === dom || host.endsWith(`.${dom}`));
  });
}

function isDomainAllowed(hostname = '', allowlist = []) {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return true;
  return matchesDomainList(hostname, allowlist);
}

// --- Pure-Node ASN.1 DER X.509 v3 Certificate Authority for Ephemeral TLS MITM ---

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content || '');
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(...items) {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTlv(0x31, Buffer.concat(items));
}

function derInt(val) {
  if (typeof val === 'number') {
    if (val === 0) return derTlv(0x02, Buffer.from([0]));
    const bytes = [];
    let n = val;
    while (n > 0) {
      bytes.unshift(n & 0xff);
      n >>= 8;
    }
    if (bytes[0] & 0x80) bytes.unshift(0);
    return derTlv(0x02, Buffer.from(bytes));
  }
  let buf = Buffer.isBuffer(val) ? val : Buffer.from(val);
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0) i += 1;
  buf = buf.subarray(i);
  if (!buf.length) buf = Buffer.from([0]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTlv(0x02, buf);
}

function derOid(oid) {
  const parts = String(oid).split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let n = parts[i];
    if (n === 0) {
      out.push(0);
      continue;
    }
    const vlq = [];
    while (n > 0) {
      vlq.unshift(n & 0x7f);
      n >>= 7;
    }
    for (let j = 0; j < vlq.length - 1; j += 1) vlq[j] |= 0x80;
    out.push(...vlq);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derBitString(bytes, unusedBits = 0) {
  return derTlv(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function derUtf8(str) {
  return derTlv(0x0c, Buffer.from(String(str), 'utf8'));
}

function derTime(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const yr = d.getUTCFullYear();
  const body = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  if (yr >= 1950 && yr < 2050) {
    return derTlv(0x17, Buffer.from(`${pad(yr % 100)}${body}`, 'ascii'));
  }
  return derTlv(0x18, Buffer.from(`${yr}${body}`, 'ascii'));
}

function derExplicit(tagNum, inner) {
  return derTlv(0xa0 + tagNum, inner);
}

function derCnName(cn) {
  return derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(cn))));
}

function derExtension(oid, critical, innerValue) {
  const items = [derOid(oid)];
  if (critical) items.push(derTlv(0x01, Buffer.from([0xff])));
  items.push(derTlv(0x04, innerValue));
  return derSeq(...items);
}

function ipToBytes(ipStr) {
  const ip = String(ipStr || '').trim().replace(/^\[|\]$/g, '');
  if (net.isIPv4(ip)) {
    return Buffer.from(ip.split('.').map(Number));
  }
  if (net.isIPv6(ip)) {
    const [head, tail] = ip.split('::');
    const headParts = head ? head.split(':').filter(Boolean) : [];
    const tailParts = tail !== undefined ? tail.split(':').filter(Boolean) : [];
    const missing = Math.max(0, 8 - headParts.length - tailParts.length);
    const full = [...headParts, ...Array(missing).fill('0'), ...tailParts];
    const out = Buffer.alloc(16);
    for (let i = 0; i < 8; i += 1) {
      const val = parseInt(full[i] || '0', 16) || 0;
      out.writeUInt16BE(val, i * 2);
    }
    return out;
  }
  return null;
}

function derToPemCert(derBuf) {
  const b64 = derBuf.toString('base64').match(/.{1,64}/g)?.join('\n') || '';
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

const OID_ECDSA_SHA256 = derSeq(derOid('1.2.840.10045.4.3.2'));

function signX509Certificate({
  serialBuf,
  issuerDer,
  subjectDer,
  subjectSpkiDer,
  notBefore,
  notAfter,
  extensions,
  signingKey,
}) {
  const tbs = derSeq(
    derExplicit(0, derInt(2)), // v3
    derInt(serialBuf),
    OID_ECDSA_SHA256,
    issuerDer,
    derSeq(derTime(notBefore), derTime(notAfter)),
    subjectDer,
    subjectSpkiDer,
    derExplicit(3, derSeq(...extensions))
  );
  const signer = crypto.createSign('SHA256');
  signer.update(tbs);
  const sig = signer.sign(signingKey);
  const fullDer = derSeq(tbs, OID_ECDSA_SHA256, derBitString(sig, 0));
  return derToPemCert(fullDer);
}

export function createEphemeralMitmAuthority({ maxLeafCache = 256 } = {}) {
  const { publicKey: caPub, privateKey: caPriv } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const caSpkiDer = caPub.export({ type: 'spki', format: 'der' });
  const caSpkiSha256 = crypto.createHash('sha256').update(caSpkiDer).digest('base64');
  const caSubjectDer = derCnName('AIKB Sandbox Ephemeral Egress CA');

  const now = Date.now();
  const caNotBefore = new Date(now - 60_000);
  const caNotAfter = new Date(now + 24 * 60 * 60 * 1000);

  const caCertPem = signX509Certificate({
    serialBuf: crypto.randomBytes(16),
    issuerDer: caSubjectDer,
    subjectDer: caSubjectDer,
    subjectSpkiDer: caSpkiDer,
    notBefore: caNotBefore,
    notAfter: caNotAfter,
    extensions: [
      derExtension('2.5.29.19', true, derSeq(derTlv(0x01, Buffer.from([0xff])))), // BasicConstraints cA=true
      derExtension('2.5.29.15', true, derBitString(Buffer.from([0x86]), 1)), // digitalSignature | keyCertSign | cRLSign
    ],
    signingKey: caPriv,
  });

  // Share one ECDSA leaf keypair per authority instance for sub-millisecond leaf cert minting
  const { publicKey: leafPub, privateKey: leafPriv } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const leafSpkiDer = leafPub.export({ type: 'spki', format: 'der' });
  const leafKeyPem = leafPriv.export({ type: 'pkcs8', format: 'pem' });
  const leafCache = new Map();

  const getLeafCert = rawHost => {
    const cleanHost = String(rawHost || 'localhost').trim().toLowerCase().replace(/^\[|\]$/g, '');
    const cached = leafCache.get(cleanHost);
    if (cached && cached.expiresAtMs > Date.now() + 60_000) {
      leafCache.delete(cleanHost);
      leafCache.set(cleanHost, cached);
      return cached;
    }

    const leafNow = Date.now();
    const notBefore = new Date(leafNow - 60_000);
    const notAfter = new Date(leafNow + 12 * 60 * 60 * 1000);
    const sanItems = [];
    const ipBytes = net.isIP(cleanHost) ? ipToBytes(cleanHost) : null;
    if (ipBytes) {
      sanItems.push(derTlv(0x87, ipBytes)); // [7] iPAddress
    } else {
      sanItems.push(derTlv(0x82, Buffer.from(cleanHost, 'ascii'))); // [2] dNSName
    }

    const certPem = signX509Certificate({
      serialBuf: crypto.randomBytes(16),
      issuerDer: caSubjectDer,
      subjectDer: derCnName(cleanHost.slice(0, 64) || 'localhost'),
      subjectSpkiDer: leafSpkiDer,
      notBefore,
      notAfter,
      extensions: [
        derExtension('2.5.29.19', true, derSeq()), // BasicConstraints cA=false
        derExtension('2.5.29.15', true, derBitString(Buffer.from([0xa0]), 5)), // digitalSignature | keyEncipherment
        derExtension('2.5.29.37', false, derSeq(derOid('1.3.6.1.5.5.7.3.1'))), // id-kp-serverAuth
        derExtension('2.5.29.17', false, derSeq(...sanItems)), // SubjectAltName
      ],
      signingKey: caPriv,
    });

    const entry = {
      host: cleanHost,
      keyPem: leafKeyPem,
      certPem,
      expiresAtMs: notAfter.getTime(),
    };
    if (leafCache.size >= maxLeafCache) {
      const oldest = leafCache.keys().next().value;
      if (oldest) leafCache.delete(oldest);
    }
    leafCache.set(cleanHost, entry);
    return entry;
  };

  return {
    caCertPem,
    caSpkiSha256,
    getLeafCert,
  };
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
  isDomainPermitted = null,
  enableTlsMitm = true,
  tlsMitmBypassDomains = [],
  caAuthority = null,
  upstreamRejectUnauthorized = !allowLoopbackForTest,
  stats,
  recordBlock,
}) {
  const socketContextMap = new WeakMap();
  const checkHostPermitted = (cleanHost, allowedDomains) => {
    if (typeof isDomainPermitted === 'function') {
      return isDomainPermitted(cleanHost);
    }
    return isDomainAllowed(cleanHost, allowedDomains);
  };

  const tlsMitmHttpServer = http.createServer(async (req, res) => {
    const ctx = socketContextMap.get(req.socket);
    if (!ctx) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Missing TLS tunnel context');
      return;
    }

    const { cleanHost, rawPort, targetIp } = ctx;
    const reqHostHeader = String(req.headers.host || '').trim().toLowerCase();
    if (reqHostHeader) {
      const hostOnly = reqHostHeader.startsWith('[')
        ? reqHostHeader.slice(1, reqHostHeader.indexOf(']'))
        : reqHostHeader.split(':')[0];
      if (hostOnly && hostOnly !== cleanHost.toLowerCase()) {
        const reason = `TLS host-header mismatch ("${hostOnly}" != "${cleanHost}") blocked.`;
        recordBlock(reason);
        res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'domain-fronting' });
        res.end(`Egress blocked: ${reason}`);
        return;
      }
    }

    const rawPath = String(req.url || '/');
    const fullUrl = /^https?:\/\//i.test(rawPath)
      ? rawPath
      : `https://${cleanHost}${rawPort !== 443 ? `:${rawPort}` : ''}${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`;
    const check = validatePublicWebUrl(fullUrl, { allowLoopbackForTest });
    if (!check.ok) {
      recordBlock(check.error);
      res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'ssrf' });
      res.end(`Egress blocked: ${check.error}`);
      return;
    }

    const allowedDomains = getAllowedDomains();
    if (!checkHostPermitted(cleanHost, allowedDomains)) {
      stats.domainBlockedRequests += 1;
      const reason = `Domain "${cleanHost}" is not in allowed egress domains.`;
      recordBlock(reason);
      res.writeHead(403, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': 'domain-allowlist' });
      res.end(`Egress blocked: ${reason}`);
      return;
    }

    let bodyBuf = Buffer.alloc(0);
    try {
      bodyBuf = await readBoundedRequestBody(req, maxBodyInspectBytes);
    } catch (bodyErr) {
      const code = bodyErr?.tooLarge ? 413 : 400;
      recordBlock(bodyErr?.message || 'Invalid HTTPS request body');
      res.writeHead(code, { 'Content-Type': 'text/plain', 'X-Egress-Blocked': bodyErr?.tooLarge ? 'dlp-size-limit' : 'bad-request' });
      res.end(`Egress blocked: ${String(bodyErr?.message || 'Body read failed')}`);
      return;
    }

    const dlpCheck = inspectStreamingPayloadDlp({
      method: req.method || 'GET',
      url: fullUrl,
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
    stats.tlsInspectedRequests += 1;
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    headers.host = rawPort !== 443 ? `${cleanHost}:${rawPort}` : cleanHost;
    if (bodyBuf.length > 0) {
      headers['content-length'] = String(bodyBuf.length);
    }

    const parsedTarget = new URL(fullUrl);
    const upstreamReq = https.request(
      {
        host: targetIp,
        port: rawPort,
        method: req.method,
        path: `${parsedTarget.pathname}${parsedTarget.search}`,
        headers,
        servername: net.isIP(cleanHost) ? undefined : cleanHost,
        rejectUnauthorized: Boolean(upstreamRejectUnauthorized),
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
      res.end(`Upstream TLS error: ${String(err?.message || 'Bad Gateway')}`);
    });
    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(new Error('Upstream TLS request timed out'));
    });
    if (bodyBuf.length > 0) {
      upstreamReq.write(bodyBuf);
    }
    upstreamReq.end();
  });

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
    if (!checkHostPermitted(parsed.hostname, allowedDomains)) {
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
    if (!checkHostPermitted(cleanHost, allowedDomains)) {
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

    const shouldMitm = Boolean(
      enableTlsMitm &&
      caAuthority &&
      !matchesDomainList(cleanHost, tlsMitmBypassDomains)
    );

    if (shouldMitm) {
      let leaf;
      try {
        leaf = caAuthority.getLeafCert(cleanHost);
      } catch (certErr) {
        recordBlock(`TLS MITM cert mint failed: ${certErr?.message || 'unknown'}`);
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      clientSocket.write('HTTP/1.1 200 Connection Established\r\nConnection: keep-alive\r\n\r\n');
      if (head && head.length > 0) {
        clientSocket.unshift(head);
      }

      const secureContext = tls.createSecureContext({
        key: leaf.keyPem,
        cert: leaf.certPem,
      });
      const tlsSocket = new tls.TLSSocket(clientSocket, {
        isServer: true,
        secureContext,
        ALPNProtocols: ['http/1.1'],
      });
      socketContextMap.set(tlsSocket, {
        cleanHost,
        rawPort,
        targetIp: dnsCheck.addresses[0],
      });
      tlsSocket.on('error', () => {
        try { tlsSocket.destroy(); } catch (_err) { logSwallowed('server-egress-proxy:L733', _err); }
      });
      clientSocket.on('error', () => {
        try { tlsSocket.destroy(); } catch (_err) { logSwallowed('server-egress-proxy:L736', _err); }
      });
      tlsMitmHttpServer.emit('connection', tlsSocket);
      return;
    }

    // Legacy direct TCP tunnel (used only when AIKB_EGRESS_TLS_MITM=0 or explicit bypass domain)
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
      try { upstream.destroy(); } catch (_err) { logSwallowed('server-egress-proxy:L758', _err); }
      try { clientSocket.destroy(); } catch (_err) { logSwallowed('server-egress-proxy:L759', _err); }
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
  enableTlsMitm = String(process.env.AIKB_EGRESS_TLS_MITM ?? '1').trim() !== '0',
  tlsMitmBypassDomains = [],
  upstreamRejectUnauthorized = !allowLoopbackForTest,
} = {}) {
  let domainAllowlist = Array.isArray(allowedDomains)
    ? allowedDomains.map(d => String(d || '').trim().toLowerCase()).filter(Boolean)
    : [];

  const caAuthority = enableTlsMitm ? createEphemeralMitmAuthority() : null;

  const stats = {
    allowedRequests: 0,
    blockedRequests: 0,
    dlpBlockedRequests: 0,
    domainBlockedRequests: 0,
    tlsInspectedRequests: 0,
    tlsMitmEnabled: Boolean(enableTlsMitm && caAuthority),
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
    enableTlsMitm: Boolean(enableTlsMitm),
    tlsMitmBypassDomains,
    caAuthority,
    upstreamRejectUnauthorized,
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
  const runScopes = new Map();

  const buildUnixBridgeWithPolicy = async (socketPath, { getAllowedFn, isPermittedFn, bridgeRegistry }) => {
    const absSock = path.resolve(String(socketPath || ''));
    if (!absSock) throw new Error('Unix socket path is required');
    const existing = bridgeRegistry.get(absSock);
    if (existing) return existing;

    fs.mkdirSync(path.dirname(absSock), { recursive: true });
    try {
      if (fs.existsSync(absSock)) fs.unlinkSync(absSock);
    } catch (_err) { logSwallowed('server-egress-proxy:L838', _err); }

    const bridgeServer = buildSsrfProxyHttpServer({
      allowLoopbackForTest,
      lookupFn,
      connectTimeoutMs,
      maxBodyInspectBytes,
      getAllowedDomains: getAllowedFn,
      isDomainPermitted: isPermittedFn,
      enableTlsMitm: Boolean(enableTlsMitm),
      tlsMitmBypassDomains,
      caAuthority,
      upstreamRejectUnauthorized,
      stats,
      recordBlock,
    });

    await new Promise((resolve, reject) => {
      bridgeServer.once('error', reject);
      bridgeServer.listen(absSock, () => {
        bridgeServer.removeListener('error', reject);
        bridgeServer.unref?.();
        try { fs.chmodSync(absSock, 0o666); } catch (_err) { logSwallowed('server-egress-proxy:L860', _err); }
        resolve();
      });
    });

    const handle = {
      socketPath: absSock,
      close: () =>
        new Promise(resolve => {
          bridgeRegistry.delete(absSock);
          try {
            bridgeServer.close(() => {
              try {
                if (fs.existsSync(absSock)) fs.unlinkSync(absSock);
              } catch (_err) { logSwallowed('server-egress-proxy:L874', _err); }
              resolve();
            });
          } catch {
            resolve();
          }
        }),
    };
    bridgeRegistry.set(absSock, handle);
    return handle;
  };

  const createUnixBridge = async socketPath =>
    buildUnixBridgeWithPolicy(socketPath, {
      getAllowedFn: () => domainAllowlist,
      isPermittedFn: null,
      bridgeRegistry: unixBridges,
    });

  const isHostPermittedForRunPolicy = policy => host => {
    if (!policy) return isDomainAllowed(host, domainAllowlist);
    if (policy.allowExternalNetwork === false) return false;
    if (Array.isArray(policy.allowedDomains)) {
      if (policy.allowedDomains.length === 0) return false;
      if (!isDomainCoveredByList(host, policy.allowedDomains)) return false;
      if (domainAllowlist.length > 0 && !isDomainCoveredByList(host, domainAllowlist)) return false;
      return true;
    }
    return isDomainAllowed(host, domainAllowlist);
  };

  const getEffectiveDomainsArrayForRunPolicy = policy => {
    if (!policy || policy.allowExternalNetwork === false) return [];
    if (!Array.isArray(policy.allowedDomains)) return [...domainAllowlist];
    if (domainAllowlist.length === 0) return [...policy.allowedDomains];
    return policy.allowedDomains.filter(d => isDomainCoveredByList(d, domainAllowlist));
  };

  const narrowGlobalAllowedDomains = (domains = [], { strictRejectWidening = true } = {}) => {
    const clean = Array.isArray(domains)
      ? Array.from(new Set(domains.map(normalizeDomainToken).filter(Boolean)))
      : [];
    if (domainAllowlist.length === 0) {
      domainAllowlist = clean;
      return { ok: true, allowedDomains: [...domainAllowlist], rejectedWidenings: [] };
    }
    const rejectedWidenings = [];
    const next = [];
    for (const d of clean) {
      if (isDomainCoveredByList(d, domainAllowlist)) {
        if (!next.includes(d)) next.push(d);
      } else {
        rejectedWidenings.push(`allowedDomains:+${d}`);
      }
    }
    if (strictRejectWidening && rejectedWidenings.length > 0) {
      return {
        ok: false,
        widenedAttempted: true,
        rejectedWidenings,
        allowedDomains: [...domainAllowlist],
        error: `Egress allowlist monotonic confinement rejected widening attempt (${rejectedWidenings.join(', ')}).`,
      };
    }
    domainAllowlist = next;
    return { ok: true, allowedDomains: [...domainAllowlist], rejectedWidenings };
  };

  const openRunEgressScope = async (
    runId = '',
    { initialAllowedDomains = null, allowExternalNetwork = true, progentPolicy = null } = {}
  ) => {
    const cleanRunId = String(runId || '').trim();
    if (!cleanRunId) throw new Error('runId is required for openRunEgressScope');
    const existing = runScopes.get(cleanRunId);
    if (existing) {
      if (progentPolicy || initialAllowedDomains !== null || allowExternalNetwork === false) {
        const delta = progentPolicy
          ? {
              allowedDomains: progentPolicy.allowedDomains,
              allowExternalNetwork: progentPolicy.allowExternalNetwork,
            }
          : {
              ...(initialAllowedDomains !== null ? { allowedDomains: initialAllowedDomains } : {}),
              allowExternalNetwork,
            };
        existing.narrowAllowedDomains(delta.allowedDomains ?? undefined, {
          allowExternalNetwork: delta.allowExternalNetwork,
          strictRejectWidening: false,
        });
      }
      return existing.handle;
    }

    let scopePolicy = progentPolicy
      ? normalizeProgentPolicy(progentPolicy, cleanRunId)
      : normalizeProgentPolicy(
          {
            runId: cleanRunId,
            allowedDomains: initialAllowedDomains,
            allowExternalNetwork,
          },
          cleanRunId
        );
    const scopeUnixBridges = new Map();

    const scopeServer = buildSsrfProxyHttpServer({
      allowLoopbackForTest,
      lookupFn,
      connectTimeoutMs,
      maxBodyInspectBytes,
      getAllowedDomains: () => getEffectiveDomainsArrayForRunPolicy(scopePolicy),
      isDomainPermitted: host => isHostPermittedForRunPolicy(scopePolicy)(host),
      enableTlsMitm: Boolean(enableTlsMitm),
      tlsMitmBypassDomains,
      caAuthority,
      upstreamRejectUnauthorized,
      stats,
      recordBlock,
    });

    await new Promise((resolve, reject) => {
      scopeServer.once('error', reject);
      scopeServer.listen(0, '127.0.0.1', () => {
        scopeServer.removeListener('error', reject);
        scopeServer.unref?.();
        resolve();
      });
    });

    const scopeAddr = scopeServer.address();
    const scopePort = typeof scopeAddr === 'object' && scopeAddr ? scopeAddr.port : 0;
    const scopeProxyUrl = `http://127.0.0.1:${scopePort}`;

    const handle = {
      runId: cleanRunId,
      port: scopePort,
      proxyUrl: scopeProxyUrl,
      getPolicy: () => scopePolicy,
      getAllowedDomains: () => ({
        allowedDomains: scopePolicy.allowedDomains ? [...scopePolicy.allowedDomains] : null,
        effectiveDomains: getEffectiveDomainsArrayForRunPolicy(scopePolicy),
        allowExternalNetwork: scopePolicy.allowExternalNetwork,
        revision: scopePolicy.revision,
      }),
      getProxyEnv: () => ({
        HTTP_PROXY: scopeProxyUrl,
        HTTPS_PROXY: scopeProxyUrl,
        http_proxy: scopeProxyUrl,
        https_proxy: scopeProxyUrl,
        NO_PROXY: '',
        no_proxy: '',
      }),
      createUnixBridge: socketPath =>
        buildUnixBridgeWithPolicy(socketPath, {
          getAllowedFn: () => getEffectiveDomainsArrayForRunPolicy(scopePolicy),
          isPermittedFn: host => isHostPermittedForRunPolicy(scopePolicy)(host),
          bridgeRegistry: scopeUnixBridges,
        }),
      narrowAllowedDomains: (domains, opts = {}) => {
        const delta = {};
        if (domains !== undefined && domains !== null) delta.allowedDomains = domains;
        if (opts.allowExternalNetwork === false) delta.allowExternalNetwork = false;
        if (opts.allowExternalNetwork === true) delta.allowExternalNetwork = true;
        if (domains === null) delta.allowedDomains = null;
        const res = narrowProgentPolicy(scopePolicy, delta, {
          actor: opts.actor || 'proxy_scope',
          reason: opts.reason || 'Run egress domain narrowing',
          strictRejectWidening: opts.strictRejectWidening !== false,
        });
        if (!res.ok) return res;
        scopePolicy = res.policy;
        return {
          ok: true,
          policy: scopePolicy,
          allowedDomains: scopePolicy.allowedDomains ? [...scopePolicy.allowedDomains] : null,
          effectiveDomains: getEffectiveDomainsArrayForRunPolicy(scopePolicy),
          allowExternalNetwork: scopePolicy.allowExternalNetwork,
        };
      },
      widenAllowedDomains: (domains = [], authorization = null) => {
        const clean = Array.isArray(domains)
          ? domains.map(normalizeDomainToken).filter(Boolean)
          : domains
            ? [normalizeDomainToken(domains)].filter(Boolean)
            : [];
        const widenRes = widenProgentPolicyWithAuthorization(scopePolicy, {
          toolName: 'web_browse_extract',
          args: { urls: clean.map(d => `https://${d}/`) },
          violationKind: 'domain_outside_scope',
          authorization,
          reason: authorization?.reason || 'Authorized egress domain widening',
        });
        if (!widenRes.ok) return widenRes;
        scopePolicy = widenRes.policy;
        return {
          ok: true,
          policy: scopePolicy,
          allowedDomains: scopePolicy.allowedDomains ? [...scopePolicy.allowedDomains] : null,
          effectiveDomains: getEffectiveDomainsArrayForRunPolicy(scopePolicy),
          allowExternalNetwork: scopePolicy.allowExternalNetwork,
          grant: widenRes.grant,
        };
      },
      close: async () => {
        runScopes.delete(cleanRunId);
        for (const b of Array.from(scopeUnixBridges.values())) {
          await b.close();
        }
        try { scopeServer.closeAllConnections?.(); } catch (_err) { logSwallowed('server-egress-proxy:L1083', _err); }
        await new Promise(resolve => {
          try {
            scopeServer.close(() => resolve());
          } catch {
            resolve();
          }
        });
      },
    };

    runScopes.set(cleanRunId, { handle });
    return handle;
  };

  return {
    port,
    proxyUrl,
    enableTlsMitm: Boolean(enableTlsMitm && caAuthority),
    caCertPem: caAuthority?.caCertPem || '',
    caSpkiSha256: caAuthority?.caSpkiSha256 || '',
    getCaCertPem: () => caAuthority?.caCertPem || '',
    getAllowedDomains: () => [...domainAllowlist],
    setAllowedDomains(domains = []) {
      domainAllowlist = Array.isArray(domains)
        ? domains.map(d => String(d || '').trim().toLowerCase()).filter(Boolean)
        : [];
      return [...domainAllowlist];
    },
    narrowAllowedDomains: narrowGlobalAllowedDomains,
    openRunEgressScope,
    narrowRunAllowedDomains(runId, domains = [], opts = {}) {
      const entry = runScopes.get(String(runId || '').trim());
      if (!entry) return { ok: false, error: `No active egress scope for run "${runId}".` };
      return entry.handle.narrowAllowedDomains(domains, opts);
    },
    widenRunAllowedDomains(runId, domains = [], authorization = null) {
      const entry = runScopes.get(String(runId || '').trim());
      if (!entry) return { ok: false, error: `No active egress scope for run "${runId}".` };
      return entry.handle.widenAllowedDomains(domains, authorization);
    },
    getRunAllowedDomains(runId) {
      const entry = runScopes.get(String(runId || '').trim());
      return entry ? entry.handle.getAllowedDomains() : null;
    },
    getRunProxyEnv(runId) {
      const entry = runScopes.get(String(runId || '').trim());
      return entry ? entry.handle.getProxyEnv() : null;
    },
    createRunUnixBridge(runId, socketPath) {
      const entry = runScopes.get(String(runId || '').trim());
      if (!entry) return createUnixBridge(socketPath);
      return entry.handle.createUnixBridge(socketPath);
    },
    async closeRunEgressScope(runId) {
      const entry = runScopes.get(String(runId || '').trim());
      if (entry) await entry.handle.close();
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
      for (const entry of Array.from(runScopes.values())) {
        await entry.handle.close();
      }
      for (const b of Array.from(unixBridges.values())) {
        await b.close();
      }
      try { server.closeAllConnections?.(); } catch (_err) { logSwallowed('server-egress-proxy:L1160', _err); }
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
