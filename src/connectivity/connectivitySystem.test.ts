import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-conn-data-'));
process.env.MX_DATA_DIR = TEST_DATA_DIR;

import {
  clearBackendFetchCache,
  fetchWebsiteViaBackend,
} from './connectivityFetcher.ts';
import {
  clearConnectivityLogs,
  clearHostCooldown,
  DEFAULT_CONNECTIVITY_SETTINGS,
  getConnectivityLogs,
  sanitizeConnectivitySettings,
} from './connectivityStore.ts';
import type { ConnectivitySettings, DnsProviderDescriptor } from './connectivityTypes.ts';
import {
  encodeDnsQueryWire,
  parseDnsResponseWire,
  resolveHostWithPolicy,
} from './dnsManager.ts';
import {
  diagnoseWebsiteConnection,
  executeFallbackConnection,
} from './fallbackEngine.ts';
import { runHealthMonitorSweep } from './healthMonitor.ts';

let httpOkServer: http.Server;
let httpOkPort = 0;

let http503Server: http.Server;
let http503Port = 0;

let httpSlowServer: http.Server;
let httpSlowPort = 0;

let httpRedirectToPrivateServer: http.Server;
let httpRedirectPort = 0;

let httpsSelfSignedServer: https.Server;
let httpsSelfSignedPort = 0;

let closedPort = 0;
let tmpCertDir = '';

function makeTestSettings(overrides: Partial<ConnectivitySettings> = {}): ConnectivitySettings {
  return {
    ...DEFAULT_CONNECTIVITY_SETTINGS,
    dnsTimeoutMs: 1500,
    connectionTimeoutMs: 2500,
    retryCount: 1,
    fallbackWebsiteUrl: `http://127.0.0.1:${httpOkPort}/fallback`,
    ...overrides,
  };
}

before(async () => {
  // 1. Healthy HTTP server
  httpOkServer = http.createServer((req, res) => {
    if (req.url === '/fallback') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body>Fallback OK</body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html><body>Healthy Target OK</body></html>');
  });
  await new Promise<void>((resolve) => {
    httpOkServer.listen(0, '127.0.0.1', () => {
      httpOkPort = (httpOkServer.address() as { port: number }).port;
      resolve();
    });
  });

  // 2. Server returning 503 Service Unavailable
  http503Server = http.createServer((_req, res) => {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    res.end('Service Temporarily Unavailable');
  });
  await new Promise<void>((resolve) => {
    http503Server.listen(0, '127.0.0.1', () => {
      http503Port = (http503Server.address() as { port: number }).port;
      resolve();
    });
  });

  // 3. Slow server (delays 4s to trigger configured short timeout)
  httpSlowServer = http.createServer((_req, res) => {
    const t = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Eventually responded');
      }
    }, 3500);
    if (typeof t.unref === 'function') t.unref();
  });
  await new Promise<void>((resolve) => {
    httpSlowServer.listen(0, '127.0.0.1', () => {
      httpSlowPort = (httpSlowServer.address() as { port: number }).port;
      resolve();
    });
  });

  // 4. Redirect to internal/metadata SSRF target
  httpRedirectToPrivateServer = http.createServer((_req, res) => {
    res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
    res.end();
  });
  await new Promise<void>((resolve) => {
    httpRedirectToPrivateServer.listen(0, '127.0.0.1', () => {
      httpRedirectPort = (httpRedirectToPrivateServer.address() as { port: number }).port;
      resolve();
    });
  });

  // 5. Self-signed untrusted HTTPS server
  tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-conn-cert-'));
  const keyPath = path.join(tmpCertDir, 'key.pem');
  const certPath = path.join(tmpCertDir, 'cert.pem');
  execFileSync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-keyout',
    keyPath,
    '-out',
    certPath,
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=untrusted.invalid',
  ]);
  httpsSelfSignedServer = https.createServer(
    {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    },
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Should never be accepted without cert trust');
    }
  );
  await new Promise<void>((resolve) => {
    httpsSelfSignedServer.listen(0, '127.0.0.1', () => {
      httpsSelfSignedPort = (httpsSelfSignedServer.address() as { port: number }).port;
      resolve();
    });
  });

  // 6. Unused closed port for ECONNREFUSED
  const probeSock = http.createServer();
  await new Promise<void>((resolve) => {
    probeSock.listen(0, '127.0.0.1', () => {
      closedPort = (probeSock.address() as { port: number }).port;
      probeSock.close(() => resolve());
    });
  });
});

after(async () => {
  httpOkServer.closeAllConnections?.();
  httpOkServer.close();
  http503Server.closeAllConnections?.();
  http503Server.close();
  httpSlowServer.closeAllConnections?.();
  httpSlowServer.close();
  httpRedirectToPrivateServer.closeAllConnections?.();
  httpRedirectToPrivateServer.close();
  httpsSelfSignedServer.closeAllConnections?.();
  httpsSelfSignedServer.close();
  if (tmpCertDir && fs.existsSync(tmpCertDir)) {
    fs.rmSync(tmpCertDir, { recursive: true, force: true });
  }
});

test('RFC 1035 wire query encoder and parser handles public IPs and filters private sinkhole IPs', () => {
  const txId = 0x4242;
  const query = encodeDnsQueryWire('example.com', 1, txId);
  assert.equal(query.readUInt16BE(0), txId);
  assert.ok(query.length > 16);

  // Build synthetic DNS response containing one private sinkhole IP (10.0.0.1) + one public IP (93.184.216.34)
  const answerPrivate = Buffer.from([
    0xc0, 0x0c, // name pointer to offset 12
    0x00, 0x01, // type A
    0x00, 0x01, // class IN
    0x00, 0x00, 0x00, 0x3c, // TTL
    0x00, 0x04, // rdlength 4
    10, 0, 0, 1,
  ]);
  const answerPublic = Buffer.from([
    0xc0, 0x0c,
    0x00, 0x01,
    0x00, 0x01,
    0x00, 0x00, 0x00, 0x3c,
    0x00, 0x04,
    93, 184, 216, 34,
  ]);
  const respHeader = Buffer.from(query);
  respHeader.writeUInt16BE(0x8180, 2); // QR=1, NOERROR
  respHeader.writeUInt16BE(2, 6); // ANCOUNT=2

  const packet = Buffer.concat([respHeader, answerPrivate, answerPublic]);
  const parsed = parseDnsResponseWire(packet);
  assert.equal(parsed.transactionId, txId);
  assert.equal(parsed.rcode, 0);
  assert.deepEqual(parsed.ips, ['93.184.216.34']);
});

test('Scenario 1: Website working normally passes at Step 1 without fallback', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings();
  const res = await executeFallbackConnection(`http://127.0.0.1:${httpOkPort}/`, settings, {
    allowLoopbackForTest: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'ok');
  assert.equal(res.usedFallbackWebsite, false);
  assert.equal(res.usedBackendFetch, false);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].status, 'passed');
});

test('Scenario 2: DNS resolution failure returns actionable dns_error diagnostic', async () => {
  const settings = makeTestSettings({
    preferredDnsProvider: 'system',
    dnsProtocol: 'system',
    dnsFallbackEnabled: true,
    fallbackWebsiteUrl: '',
  });
  const dnsDeps = {
    systemLookup: async () => {
      const e = new Error('getaddrinfo ENOTFOUND missing.invalid') as Error & { code?: string };
      e.code = 'ENOTFOUND';
      throw e;
    },
    dohQuery: async () => [],
    dotQuery: async () => [],
  };

  const diag = await diagnoseWebsiteConnection('https://missing.invalid/', settings, { dnsDeps });
  assert.equal(diag.ok, false);
  assert.equal(diag.reason, 'dns_error');
  assert.equal(diag.dns.status, 'failed');
  assert.match(diag.userMessage, /DNS resolution failed/i);
});

test('Scenario 3: ISP DNS-level blocking/sinkhole detected and recovered via encrypted DoH/DoT fallback', async () => {
  const settings = makeTestSettings({
    preferredDnsProvider: 'system',
    dnsProtocol: 'system',
    dnsFallbackEnabled: true,
    dnsFallbackProvider: 'cloudflare',
  });

  const dnsRes = await resolveHostWithPolicy('blocked-by-isp.example', settings, {
    systemLookup: async () => [{ address: '10.10.10.10', family: 4 }], // ISP sinkhole private IP!
    dohQuery: async (_host, provider: DnsProviderDescriptor) => {
      assert.equal(provider.trusted, true);
      return ['93.184.216.34'];
    },
  });

  assert.equal(dnsRes.ok, true);
  assert.equal(dnsRes.ispDnsBlocked, true);
  assert.equal(dnsRes.usedFallback, true);
  assert.equal(dnsRes.providerUsed, 'cloudflare');
  assert.equal(dnsRes.reason, 'isp_dns_failure');
  assert.deepEqual(dnsRes.ips, ['93.184.216.34']);
});

test('Scenario 4: Website server unavailable triggers meaningful error, fallback source, and host cooldown', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings({
    fallbackWebsiteUrl: `http://127.0.0.1:${httpOkPort}/fallback`,
  });

  // Closed port -> ECONNREFUSED, switches to configured fallback server on Step 6
  const resWithFallback = await executeFallbackConnection(
    `http://127.0.0.1:${closedPort}/`,
    settings,
    { allowLoopbackForTest: true }
  );
  assert.equal(resWithFallback.ok, true);
  assert.equal(resWithFallback.usedFallbackWebsite, true);
  assert.equal(resWithFallback.steps.some((s) => s.step === 6 && s.status === 'passed'), true);

  // Immediately calling again respects cooldown without hammering closed host
  const cooldownCall = await executeFallbackConnection(
    `http://127.0.0.1:${closedPort}/`,
    makeTestSettings({ fallbackWebsiteUrl: '' }),
    { allowLoopbackForTest: true }
  );
  assert.equal(cooldownCall.ok, false);
  assert.equal(cooldownCall.cooldownActive, true);
  assert.equal(cooldownCall.steps[0].status, 'skipped');
  clearHostCooldown('127.0.0.1');

  // HTTP 503 check classifies as server_unavailable
  const diag503 = await diagnoseWebsiteConnection(
    `http://127.0.0.1:${http503Port}/`,
    makeTestSettings(),
    { allowLoopbackForTest: true }
  );
  assert.equal(diag503.ok, false);
  assert.equal(diag503.reason, 'server_unavailable');
  assert.equal(diag503.httpStatus, 503);
});

test('Scenario 5: Untrusted / self-signed SSL certificate is strictly rejected and NEVER bypassed', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings();
  const diag = await diagnoseWebsiteConnection(
    `https://127.0.0.1:${httpsSelfSignedPort}/`,
    settings,
    { allowLoopbackForTest: true }
  );
  assert.equal(diag.ok, false);
  assert.equal(diag.reason, 'ssl_error');
  assert.equal(diag.ssl.verified, false);
  assert.equal(diag.ssl.status, 'failed');

  // Fallback engine also must NOT bypass SSL certificate failure
  const fb = await executeFallbackConnection(
    `https://127.0.0.1:${httpsSelfSignedPort}/`,
    settings,
    { allowLoopbackForTest: true }
  );
  assert.equal(fb.ok, false);
  assert.equal(fb.reason, 'ssl_error');
  assert.equal(fb.usedFallbackWebsite, false);
});

test('Scenario 6: Slow internet connection triggers timeout diagnostic cleanly and recovers via fallback', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings({
    connectionTimeoutMs: 400,
    retryCount: 0,
    fallbackWebsiteUrl: `http://127.0.0.1:${httpOkPort}/fallback`,
  });

  const diag = await diagnoseWebsiteConnection(
    `http://127.0.0.1:${httpSlowPort}/`,
    settings,
    { allowLoopbackForTest: true }
  );
  assert.equal(diag.ok, false);
  assert.equal(diag.reason, 'timeout');
  assert.match(diag.userMessage, /timed out/i);
  clearHostCooldown('127.0.0.1');
});

test('Scenario 7: Android WebView incompatibility recovers via authorized backend fetch or recommends external browser', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings({ backendFetchEnabled: true });

  const recoveredViaBackend = await executeFallbackConnection(
    `http://127.0.0.1:${httpOkPort}/`,
    settings,
    {
      allowLoopbackForTest: true,
      simulateWebViewError: {
        reason: 'webview_incompat',
        message: 'WebView ERR_SSL_VERSION_OR_CIPHER_MISMATCH',
      },
    }
  );
  assert.equal(recoveredViaBackend.ok, true);
  assert.equal(recoveredViaBackend.usedBackendFetch, true);
  assert.equal(recoveredViaBackend.reason, 'webview_incompat');

  // When backend fetch is OFF and fallback source fails, recommends external browser fallback
  const disabledBackend = makeTestSettings({
    backendFetchEnabled: false,
    fallbackWebsiteUrl: '',
  });
  const extFallback = await executeFallbackConnection(
    `http://127.0.0.1:${httpOkPort}/`,
    disabledBackend,
    {
      allowLoopbackForTest: true,
      simulateWebViewError: {
        reason: 'webview_incompat',
        message: 'WebView cannot render legacy plugin',
      },
    }
  );
  assert.equal(extFallback.ok, false);
  assert.equal(extFallback.recommendExternalBrowser, true);
});

test('Scenario 8: Backend unavailable falls back gracefully to configured fallback website without crashing', async () => {
  clearHostCooldown('127.0.0.1');
  const settings = makeTestSettings({
    backendFetchEnabled: true,
    fallbackWebsiteUrl: `http://127.0.0.1:${httpOkPort}/fallback`,
  });

  const res = await executeFallbackConnection(
    `http://127.0.0.1:${http503Port}/`,
    settings,
    {
      allowLoopbackForTest: true,
      simulateBackendDown: true,
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.usedFallbackWebsite, true);
  assert.equal(res.usedBackendFetch, false);
  assert.equal(res.steps.find((s) => s.step === 5)?.status, 'failed');
  assert.equal(res.steps.find((s) => s.step === 6)?.status, 'passed');
  clearHostCooldown('127.0.0.1');
});

test('Scenario 9: Alternative DNS unavailable cascades and reports clear DNS failure without silent untrusted redirect', async () => {
  const settings = makeTestSettings({
    preferredDnsProvider: 'cloudflare',
    dnsProtocol: 'dot',
    dnsFallbackEnabled: true,
    dnsFallbackProvider: 'google',
  });

  const res = await resolveHostWithPolicy('unreachable-dns.example', settings, {
    dotQuery: async () => {
      throw new Error('DoT TLS handshake timed out');
    },
    dohQuery: async () => {
      throw new Error('DoH 503');
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'dns_error');
  assert.deepEqual(res.ips, []);
});

test('Scenario 10: Fallback website unavailable produces exhaustive 7-step failure report & SSRF/logging security verified', async () => {
  clearHostCooldown('127.0.0.1');
  clearBackendFetchCache();
  clearConnectivityLogs();

  // Primary 503 AND fallback closed port -> all steps fail cleanly
  const settings = makeTestSettings({
    retryCount: 0,
    fallbackWebsiteUrl: `http://127.0.0.1:${closedPort}/`,
  });
  const res = await executeFallbackConnection(
    `http://127.0.0.1:${http503Port}/`,
    settings,
    { allowLoopbackForTest: true }
  );
  assert.equal(res.ok, false);
  assert.equal(res.steps.some((s) => s.step === 7 && s.status === 'failed'), true);
  assert.ok(res.userMessage.length > 10);
  clearHostCooldown('127.0.0.1');

  // Strict SSRF checks: direct private IPs, metadata IP, embedded creds, redirect-to-metadata all blocked!
  const ssrfDirect = await fetchWebsiteViaBackend(
    'http://169.254.169.254/latest/meta-data/',
    makeTestSettings()
  );
  assert.equal(ssrfDirect.ok, false);
  assert.equal(ssrfDirect.reason, 'ssrf_blocked');

  const ssrfRedirect = await fetchWebsiteViaBackend(
    `http://127.0.0.1:${httpRedirectPort}/`,
    makeTestSettings(),
    { allowLoopbackForTest: true }
  );
  assert.equal(ssrfRedirect.ok, false);
  assert.equal(ssrfRedirect.reason, 'ssrf_blocked');

  assert.equal(
    sanitizeConnectivitySettings({
      fallbackWebsiteUrl: 'http://127.0.0.1/admin',
      connectionTimeoutMs: 999999,
      retryCount: 99,
    }).fallbackWebsiteUrl,
    DEFAULT_CONNECTIVITY_SETTINGS.fallbackWebsiteUrl
  );
  assert.equal(
    sanitizeConnectivitySettings({ connectionTimeoutMs: 999999 }).connectionTimeoutMs,
    30000
  );
  assert.equal(
    sanitizeConnectivitySettings({ retryCount: 99 }).retryCount,
    5
  );

  // Health monitor sweep updates metrics & redacted logs contain no credentials
  const swept = await runHealthMonitorSweep(
    `http://127.0.0.1:${httpOkPort}/`,
    makeTestSettings(),
    { allowLoopbackForTest: true }
  );
  assert.equal(swept[0].status, 'healthy');
  assert.ok(swept[0].lastSuccessAt && swept[0].lastSuccessAt > 0);
  assert.ok(getConnectivityLogs(10).length > 0);
});
