import dns from 'dns';
import net from 'net';
import tls from 'tls';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { sanitizeErrorMessage } from '../utils/ssrfGuard.ts';
import { DomainCookieJar } from '../utils/stealthHttpClient.ts';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import type {
  BackendFetchResponse,
  ConnectivitySettings,
  DiagnosticFailureReason,
} from './connectivityTypes.ts';
import { appendConnectivityLog } from './connectivityStore.ts';
import { normalizeHostname, resolveHostWithPolicy, type DnsQueryDeps } from './dnsManager.ts';

const MAX_RESPONSE_CACHE_ENTRIES = 64;
const RESPONSE_CACHE_TTL_MS = 60_000;
const MAX_BODY_READ_BYTES = 2 * 1024 * 1024; // 2 MB cap to stay lightweight on 4 GB RAM / low-end devices
const RATE_WINDOW_MS = 60_000;
const MAX_FETCH_PER_HOST_WINDOW = 25;

interface CachedFetchEntry {
  expiresAt: number;
  response: BackendFetchResponse;
}

const backendFetchCache = new Map<string, CachedFetchEntry>();
const hostRateMap = new Map<string, { count: number; resetAt: number }>();
const connectivityCookieJar = new DomainCookieJar();

export function clearBackendFetchCache(): void {
  backendFetchCache.clear();
}

export interface ClassifiedNetworkError {
  reason: DiagnosticFailureReason;
  userMessage: string;
  code: string;
}

/**
 * Maps raw Node/Undici/TLS/HTTP errors into clear diagnostic classifications
 * and meaningful human-readable error messages.
 */
export function classifyNetworkError(err: unknown, contextUrl = ''): ClassifiedNetworkError {
  const errObj = err as {
    code?: string;
    message?: string;
    name?: string;
    cause?: { code?: string; message?: string; name?: string };
  };
  const code = String(errObj?.cause?.code || errObj?.code || errObj?.name || '').toUpperCase();
  const msg = String(errObj?.cause?.message || errObj?.message || err || '').toLowerCase();

  if (
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'CERT_HAS_EXPIRED' ||
    code === 'CERT_NOT_YET_VALID' ||
    code === 'CERT_REVOKED' ||
    code === 'ERR_TLS_HANDSHAKE_TIMEOUT' ||
    msg.includes('certificate') ||
    msg.includes('ssl') ||
    msg.includes('tls') ||
    msg.includes('self-signed') ||
    msg.includes('hostname/ip does not match')
  ) {
    return {
      reason: 'ssl_error',
      code: code || 'SSL_ERROR',
      userMessage:
        'SSL/TLS certificate verification failed. The website certificate is untrusted, expired, or does not match its domain.',
    };
  }

  if (
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETDOWN' ||
    msg.includes('network is unreachable')
  ) {
    return {
      reason: 'network_unavailable',
      code: code || 'NETWORK_UNAVAILABLE',
      userMessage: 'Device or server network connection is unavailable. Check Wi-Fi or mobile data.',
    };
  }

  if (code === 'ECONNREFUSED' || msg.includes('econnrefused')) {
    return {
      reason: 'connection_refused',
      code: 'ECONNREFUSED',
      userMessage: 'Connection refused by the remote website server. The service may be offline or blocking traffic.',
    };
  }

  if (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'UND_ERR_SOCKET' ||
    msg.includes('socket hang up') ||
    msg.includes('connection reset')
  ) {
    return {
      reason: 'server_unavailable',
      code: code || 'CONNECTION_RESET',
      userMessage:
        'Connection was reset before the website responded. This can indicate server unavailability or network filtering.',
    };
  }

  if (
    code === 'ABORT_ERR' ||
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  ) {
    return {
      reason: 'timeout',
      code: code || 'ETIMEDOUT',
      userMessage:
        'Connection timed out waiting for the website to respond. Your internet may be slow or the server is overloaded.',
    };
  }

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ENODATA' ||
    msg.includes('getaddrinfo') ||
    msg.includes('dns')
  ) {
    return {
      reason: 'dns_error',
      code: code || 'ENOTFOUND',
      userMessage:
        'DNS lookup failed for this domain. Verify the domain name or switch to DoH/DoT DNS.',
    };
  }

  if (msg.includes('blocked unsafe') || msg.includes('private') || msg.includes('ssrf')) {
    return {
      reason: 'ssrf_blocked',
      code: 'SSRF_BLOCKED',
      userMessage: 'Access blocked because the target URL or redirect resolves to an internal or restricted IP.',
    };
  }

  return {
    reason: 'unknown',
    code: code || 'UNKNOWN',
    userMessage: sanitizeErrorMessage(
      err,
      `Failed to connect${contextUrl ? ` to ${contextUrl}` : ''}.`
    ),
  };
}

export function checkHostRateLimit(hostname: string): boolean {
  const key = normalizeHostname(hostname);
  const now = Date.now();
  const bucket = hostRateMap.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (hostRateMap.size >= 250) hostRateMap.clear();
    hostRateMap.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= MAX_FETCH_PER_HOST_WINDOW) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export interface PinnedSafeDispatcherOptions {
  pinnedIps?: string[];
  allowLoopbackForTest?: boolean;
  timeoutMs: number;
}

/**
 * Builds an Undici Agent enforcing TLS certificate validation (`rejectUnauthorized: true`)
 * while binding DNS lookups to approved public IPs (or optional test loopback only in isolated tests).
 */
export function createSafePinnedDispatcher(opts: PinnedSafeDispatcherOptions): Dispatcher {
  const pinnedIps = (opts.pinnedIps ?? []).filter(
    (ip) => net.isIP(ip) !== 0 && (opts.allowLoopbackForTest || !isPrivateOrReservedIp(ip))
  );

  const customLookup = (
    hostname: string,
    lookupOpts: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number
    ) => void
  ) => {
    const clean = normalizeHostname(hostname);
    if (pinnedIps.length > 0) {
      if (lookupOpts && lookupOpts.all) {
        callback(
          null,
          pinnedIps.map((ip) => ({ address: ip, family: net.isIPv6(ip) ? 6 : 4 }))
        );
      } else {
        const chosen = pinnedIps[0];
        callback(null, chosen, net.isIPv6(chosen) ? 6 : 4);
      }
      return;
    }

    dns.lookup(clean, { ...lookupOpts, all: true }, (err, records) => {
      if (err) {
        callback(err, '');
        return;
      }
      const list = Array.isArray(records) ? records : [];
      const safeList = opts.allowLoopbackForTest
        ? list
        : list.filter((rec) => !isPrivateOrReservedIp(rec.address));
      if (safeList.length === 0) {
        const ssrfErr = new Error('Blocked unsafe DNS target address') as NodeJS.ErrnoException;
        ssrfErr.code = 'SSRF_BLOCKED';
        callback(ssrfErr, '');
        return;
      }
      if (lookupOpts && lookupOpts.all) {
        callback(null, safeList);
      } else {
        callback(null, safeList[0].address, safeList[0].family);
      }
    });
  };

  return new Agent({
    connectTimeout: opts.timeoutMs,
    bodyTimeout: opts.timeoutMs,
    headersTimeout: opts.timeoutMs,
    connect: {
      rejectUnauthorized: true,
      lookup: customLookup as never,
    },
  });
}

export function isPermittedTargetUrl(rawUrl: string, allowLoopbackForTest = false): boolean {
  if (isSafeExternalHttpUrl(rawUrl)) return true;
  if (!allowLoopbackForTest) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const h = normalizeHostname(parsed.hostname);
    return h === '127.0.0.1' || h === '::1';
  } catch {
    return false;
  }
}

export interface TlsHandshakeCheckResult {
  applicable: boolean;
  verified: boolean;
  protocol?: string;
  subjectCN?: string;
  validTo?: string;
  error?: string;
}

/**
 * Inspects TLS handshake & certificate validity directly with strict `rejectUnauthorized: true`.
 * Never relaxes certificate verification.
 */
export async function verifyTlsCertificate(
  hostname: string,
  port: number,
  connectIp: string | undefined,
  timeoutMs: number
): Promise<TlsHandshakeCheckResult> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = tls.connect(
      {
        host: connectIp || hostname,
        port,
        servername: net.isIP(hostname) ? undefined : hostname,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        timeout: timeoutMs,
      },
      () => {
        if (settled) return;
        settled = true;
        const cert = socket.getPeerCertificate();
        const proto = socket.getProtocol() || undefined;
        try {
          socket.end();
        } catch {
          // ignore
        }
        resolve({
          applicable: true,
          verified: socket.authorized !== false,
          protocol: proto,
          subjectCN: typeof cert?.subject?.CN === 'string' ? cert.subject.CN : undefined,
          validTo: typeof cert?.valid_to === 'string' ? cert.valid_to : undefined,
        });
      }
    );

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve({
        applicable: true,
        verified: false,
        error: 'TLS handshake timed out',
      });
    }, timeoutMs);

    socket.on('error', (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({
        applicable: true,
        verified: false,
        error: sanitizeErrorMessage(err, 'TLS verification failed'),
      });
    });

    socket.on('close', () => {
      clearTimeout(timer);
    });
  });
}

export interface SafeBackendFetchOptions {
  method?: 'GET' | 'HEAD';
  allowCookies?: boolean;
  bypassCache?: boolean;
  maxRedirects?: number;
  pinnedIps?: string[];
  dnsDeps?: DnsQueryDeps;
  /** Strictly for automated local loopback server tests; never exposed to HTTP API callers. */
  allowLoopbackForTest?: boolean;
  customHeaders?: Record<string, string>;
}

export async function fetchWebsiteViaBackend(
  rawUrl: string,
  settings: ConnectivitySettings,
  opts: SafeBackendFetchOptions = {}
): Promise<BackendFetchResponse> {
  const startedAt = Date.now();
  const method = opts.method === 'HEAD' ? 'HEAD' : 'GET';
  const trimmed = rawUrl.trim();

  if (!settings.masterEnabled || !settings.backendFetchEnabled) {
    return {
      ok: false,
      url: trimmed,
      finalUrl: trimmed,
      statusCode: 0,
      contentType: '',
      bodyBytes: 0,
      fromCache: false,
      redirected: false,
      redirectCount: 0,
      reason: 'disabled',
      userMessage: !settings.masterEnabled
        ? 'Connectivity management system is currently turned OFF.'
        : 'Backend website fetching is turned OFF in Connectivity Settings.',
      responseTimeMs: 0,
    };
  }

  if (!isPermittedTargetUrl(trimmed, opts.allowLoopbackForTest)) {
    return {
      ok: false,
      url: trimmed,
      finalUrl: trimmed,
      statusCode: 0,
      contentType: '',
      bodyBytes: 0,
      fromCache: false,
      redirected: false,
      redirectCount: 0,
      reason: 'ssrf_blocked',
      userMessage: 'URL rejected: only public http:// or https:// websites are allowed.',
      responseTimeMs: 0,
    };
  }

  const initialHost = normalizeHostname(new URL(trimmed).hostname);
  if (!opts.allowLoopbackForTest && !checkHostRateLimit(initialHost)) {
    return {
      ok: false,
      url: trimmed,
      finalUrl: trimmed,
      statusCode: 429,
      contentType: '',
      bodyBytes: 0,
      fromCache: false,
      redirected: false,
      redirectCount: 0,
      reason: 'http_error',
      userMessage: `Rate limit reached for ${initialHost}. Wait a moment before retrying.`,
      responseTimeMs: 0,
    };
  }

  const cacheKey = `${method}:${settings.preferredDnsProvider}:${settings.dnsProtocol}:${trimmed}`;
  if (method === 'GET' && !opts.bypassCache && !opts.allowCookies) {
    const cached = backendFetchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.response,
        fromCache: true,
        responseTimeMs: 1,
      };
    }
  }

  const maxRedirects = opts.maxRedirects ?? 5;
  let currentUrl = trimmed;
  let redirectCount = 0;

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const parsed = new URL(currentUrl);
      const hopHost = normalizeHostname(parsed.hostname);

      if (!isPermittedTargetUrl(currentUrl, opts.allowLoopbackForTest)) {
        return {
          ok: false,
          url: trimmed,
          finalUrl: currentUrl,
          statusCode: 0,
          contentType: '',
          bodyBytes: 0,
          fromCache: false,
          redirected: redirectCount > 0,
          redirectCount,
          reason: 'ssrf_blocked',
          userMessage: 'Blocked redirect to unsafe or unsupported scheme.',
          responseTimeMs: Date.now() - startedAt,
        };
      }

      const isLoopbackAddr = hopHost === '127.0.0.1' || hopHost === '::1';
      if (net.isIP(hopHost) && isPrivateOrReservedIp(hopHost)) {
        if (!opts.allowLoopbackForTest || !isLoopbackAddr) {
          return {
            ok: false,
            url: trimmed,
            finalUrl: currentUrl,
            statusCode: 0,
            contentType: '',
            bodyBytes: 0,
            fromCache: false,
            redirected: redirectCount > 0,
            redirectCount,
            reason: 'ssrf_blocked',
            userMessage: 'Blocked access to private, loopback, or metadata IP address.',
            responseTimeMs: Date.now() - startedAt,
          };
        }
      }

      let resolvedIps: string[] = opts.pinnedIps && hop === 0 ? opts.pinnedIps : [];
      if (resolvedIps.length === 0 && !(opts.allowLoopbackForTest && isLoopbackAddr)) {
        const dnsRes = await resolveHostWithPolicy(hopHost, settings, opts.dnsDeps);
        if (!dnsRes.ok) {
          appendConnectivityLog({
            level: 'warn',
            category: 'fetch',
            target: currentUrl,
            reason: dnsRes.reason,
            message: dnsRes.message,
            durationMs: Date.now() - startedAt,
          });
          return {
            ok: false,
            url: trimmed,
            finalUrl: currentUrl,
            statusCode: 0,
            contentType: '',
            bodyBytes: 0,
            fromCache: false,
            redirected: redirectCount > 0,
            redirectCount,
            reason: dnsRes.reason,
            userMessage: dnsRes.message,
            responseTimeMs: Date.now() - startedAt,
          };
        }
        resolvedIps = dnsRes.ips;
      } else if (opts.allowLoopbackForTest && isLoopbackAddr && resolvedIps.length === 0) {
        resolvedIps = [hopHost];
      }

      const dispatcher = createSafePinnedDispatcher({
        pinnedIps: resolvedIps,
        allowLoopbackForTest: opts.allowLoopbackForTest,
        timeoutMs: settings.connectionTimeoutMs,
      });

      const reqHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/json,*/*;q=0.8',
        ...opts.customHeaders,
      };
      if (opts.allowCookies) {
        const cookieHdr = connectivityCookieJar.getCookieHeader(currentUrl);
        if (cookieHdr) reqHeaders.Cookie = cookieHdr;
      }

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), settings.connectionTimeoutMs);

      let res: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        res = await undiciFetch(currentUrl, {
          method,
          redirect: 'manual',
          signal: ctrl.signal,
          headers: reqHeaders,
          dispatcher,
        });
      } finally {
        clearTimeout(timer);
        await (dispatcher as Agent).close().catch(() => {});
      }

      if (opts.allowCookies) {
        connectivityCookieJar.ingest(res.headers as unknown as Headers, currentUrl);
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === maxRedirects) {
          return {
            ok: false,
            url: trimmed,
            finalUrl: currentUrl,
            statusCode: res.status,
            contentType: '',
            bodyBytes: 0,
            fromCache: false,
            redirected: redirectCount > 0,
            redirectCount,
            reason: 'http_error',
            userMessage:
              redirectCount >= maxRedirects
                ? 'Too many HTTP redirects encountered.'
                : 'Redirect response missing target Location header.',
            responseTimeMs: Date.now() - startedAt,
          };
        }
        currentUrl = new URL(location, currentUrl).toString();
        redirectCount += 1;
        continue;
      }

      let bodyBytes = 0;
      let bodyText: string | undefined;
      if (method === 'GET' && res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              const remaining = MAX_BODY_READ_BYTES - bodyBytes;
              if (remaining <= 0) break;
              const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
              chunks.push(slice);
              bodyBytes += slice.byteLength;
              if (bodyBytes >= MAX_BODY_READ_BYTES) {
                await reader.cancel().catch(() => {});
                break;
              }
            }
          }
        } catch {
          // ignore stream cancel
        }
        bodyText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      } else {
        await res.body?.cancel().catch(() => {});
      }

      const contentType = res.headers.get('content-type') || '';
      const isOk = res.status >= 200 && res.status < 400;
      const reason: DiagnosticFailureReason = isOk
        ? 'ok'
        : res.status === 502 || res.status === 503 || res.status === 504
          ? 'server_unavailable'
          : 'http_error';

      const result: BackendFetchResponse = {
        ok: isOk,
        url: trimmed,
        finalUrl: currentUrl,
        statusCode: res.status,
        contentType,
        bodyText,
        bodyBytes,
        fromCache: false,
        redirected: redirectCount > 0,
        redirectCount,
        reason,
        userMessage: isOk
          ? `Fetched HTTP ${res.status} successfully via backend.`
          : reason === 'server_unavailable'
            ? `Website server is temporarily unavailable (HTTP ${res.status}).`
            : `Website returned HTTP error ${res.status}.`,
        responseTimeMs: Date.now() - startedAt,
      };

      appendConnectivityLog({
        level: isOk ? 'info' : 'warn',
        category: 'fetch',
        target: currentUrl,
        reason,
        message: result.userMessage,
        durationMs: result.responseTimeMs,
      });

      if (isOk && method === 'GET' && !opts.allowCookies && bodyBytes <= 512 * 1024) {
        if (backendFetchCache.size >= MAX_RESPONSE_CACHE_ENTRIES) {
          backendFetchCache.clear();
        }
        backendFetchCache.set(cacheKey, {
          expiresAt: Date.now() + RESPONSE_CACHE_TTL_MS,
          response: result,
        });
      }

      return result;
    }

    return {
      ok: false,
      url: trimmed,
      finalUrl: currentUrl,
      statusCode: 0,
      contentType: '',
      bodyBytes: 0,
      fromCache: false,
      redirected: redirectCount > 0,
      redirectCount,
      reason: 'http_error',
      userMessage: 'Exceeded maximum allowed redirects.',
      responseTimeMs: Date.now() - startedAt,
    };
  } catch (err) {
    const classified = classifyNetworkError(err, currentUrl);
    appendConnectivityLog({
      level: 'error',
      category: 'fetch',
      target: currentUrl,
      reason: classified.reason,
      message: classified.userMessage,
      durationMs: Date.now() - startedAt,
    });
    return {
      ok: false,
      url: trimmed,
      finalUrl: currentUrl,
      statusCode: 0,
      contentType: '',
      bodyBytes: 0,
      fromCache: false,
      redirected: redirectCount > 0,
      redirectCount,
      reason: classified.reason,
      userMessage: classified.userMessage,
      responseTimeMs: Date.now() - startedAt,
    };
  }
}
