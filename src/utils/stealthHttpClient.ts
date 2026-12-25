import crypto from 'crypto';
import { fetchWithSniBypass } from './sniBypass.ts';
import { assertSafeExternalUrlWithDns } from './ssrfGuard.ts';
import { isSafeExternalHttpUrl } from './videoExtractor.ts';

export interface BrowserFingerprintProfile {
  id: string;
  userAgent: string;
  secChUa?: string;
  secChUaMobile?: string;
  secChUaPlatform?: string;
  acceptLanguage: string;
  acceptHtml: string;
  acceptJson: string;
}

const FINGERPRINT_PROFILES: BrowserFingerprintProfile[] = [
  {
    id: 'chrome-win-133',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    secChUa: '"Not(A:Brand";v="99", "Google Chrome";v="133", "Chromium";v="133"',
    secChUaMobile: '?0',
    secChUaPlatform: '"Windows"',
    acceptLanguage: 'en-US,en;q=0.9,ta;q=0.8',
    acceptHtml:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
  {
    id: 'chrome-mac-132',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
    secChUa: '"Not A(Brand";v="8", "Chromium";v="132", "Google Chrome";v="132"',
    secChUaMobile: '?0',
    secChUaPlatform: '"macOS"',
    acceptLanguage: 'en-GB,en-US;q=0.9,en;q=0.8',
    acceptHtml:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
  {
    id: 'edge-win-133',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.0.0',
    secChUa: '"Not(A:Brand";v="99", "Microsoft Edge";v="133", "Chromium";v="133"',
    secChUaMobile: '?0',
    secChUaPlatform: '"Windows"',
    acceptLanguage: 'en-US,en;q=0.9',
    acceptHtml:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
  {
    id: 'chrome-android-133',
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.89 Mobile Safari/537.36',
    secChUa: '"Not(A:Brand";v="99", "Google Chrome";v="133", "Chromium";v="133"',
    secChUaMobile: '?1',
    secChUaPlatform: '"Android"',
    acceptLanguage: 'en-IN,en-US;q=0.9,en;q=0.8,ta;q=0.7',
    acceptHtml:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
  {
    id: 'firefox-win-135',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0',
    acceptLanguage: 'en-US,en;q=0.8',
    acceptHtml: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
  {
    id: 'chrome-linux-131',
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    secChUa: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    secChUaMobile: '?0',
    secChUaPlatform: '"Linux"',
    acceptLanguage: 'en-US,en;q=0.9',
    acceptHtml:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    acceptJson: 'application/json, text/plain, */*',
  },
];

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'dclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  'igshid',
]);

export function stripTrackingParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    let mutated = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (TRACKING_QUERY_PARAMS.has(lower) || lower.startsWith('utm_')) {
        parsed.searchParams.delete(key);
        mutated = true;
      }
    }
    return mutated ? parsed.toString() : rawUrl;
  } catch {
    return rawUrl;
  }
}

/**
 * Picks a coherent browser fingerprint. When a host is provided, binds a rotating
 * session fingerprint per host for a short window so requests within the same
 * browsing burst look like one real visitor instead of flipping OS every millisecond.
 */
const hostProfileCache = new Map<
  string,
  { profile: BrowserFingerprintProfile; expiresAt: number }
>();

export function pickBrowserProfile(hostHint?: string): BrowserFingerprintProfile {
  if (!hostHint) {
    const idx = crypto.randomInt(0, FINGERPRINT_PROFILES.length);
    return FINGERPRINT_PROFILES[idx];
  }
  const cleanHost = hostHint.toLowerCase();
  const now = Date.now();
  const existing = hostProfileCache.get(cleanHost);
  if (existing && existing.expiresAt > now) {
    return existing.profile;
  }
  const idx = crypto.randomInt(0, FINGERPRINT_PROFILES.length);
  const profile = FINGERPRINT_PROFILES[idx];
  if (hostProfileCache.size > 250) hostProfileCache.clear();
  // Rotate persona naturally every 12-20 minutes per host
  hostProfileCache.set(cleanHost, {
    profile,
    expiresAt: now + (12 + crypto.randomInt(0, 9)) * 60 * 1000,
  });
  return profile;
}

export function buildStealthHeaders(options: {
  url: string;
  referer?: string;
  kind?: 'html' | 'json' | 'binary';
  profile?: BrowserFingerprintProfile;
  extraHeaders?: Record<string, string>;
}): Record<string, string> {
  const parsed = new URL(options.url);
  const profile = options.profile || pickBrowserProfile(parsed.hostname);
  const kind = options.kind || 'html';

  let secFetchSite = 'none';
  if (options.referer) {
    try {
      const refOrigin = new URL(options.referer).origin;
      secFetchSite = refOrigin === parsed.origin ? 'same-origin' : 'cross-site';
    } catch {
      secFetchSite = 'none';
    }
  }

  const headers: Record<string, string> = {
    'User-Agent': profile.userAgent,
    Accept:
      kind === 'json'
        ? profile.acceptJson
        : kind === 'binary'
          ? 'application/x-bittorrent,application/octet-stream,*/*;q=0.8'
          : profile.acceptHtml,
    'Accept-Language': profile.acceptLanguage,
  };

  if (profile.secChUa) {
    headers['Sec-Ch-Ua'] = profile.secChUa;
    headers['Sec-Ch-Ua-Mobile'] = profile.secChUaMobile || '?0';
    headers['Sec-Ch-Ua-Platform'] = profile.secChUaPlatform || '"Windows"';
  }

  if (kind === 'html') {
    headers['Sec-Fetch-Dest'] = 'document';
    headers['Sec-Fetch-Mode'] = 'navigate';
    headers['Sec-Fetch-Site'] = secFetchSite;
    headers['Sec-Fetch-User'] = '?1';
    headers['Upgrade-Insecure-Requests'] = '1';
  } else {
    headers['Sec-Fetch-Dest'] = 'empty';
    headers['Sec-Fetch-Mode'] = 'cors';
    headers['Sec-Fetch-Site'] = secFetchSite;
  }

  if (options.referer && isSafeExternalHttpUrl(options.referer)) {
    headers.Referer = options.referer;
  }

  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) {
      if (k && v && !/[\r\n\0:]/.test(k)) {
        headers[k.trim()] = v.replace(/[\r\n\0]+/g, ' ').trim();
      }
    }
  }
  return headers;
}

interface StoredCookie {
  value: string;
  domain: string;
  expiresAt?: number;
}

export class DomainCookieJar {
  private readonly store = new Map<string, Map<string, StoredCookie>>();

  ingest(headers: Headers, requestUrl: string): void {
    let host = '';
    try {
      host = new URL(requestUrl).hostname.toLowerCase();
    } catch {
      return;
    }
    if (!host) return;

    const hdrs = headers as Headers & { getSetCookie?: () => string[] };
    const setCookies: string[] =
      typeof hdrs.getSetCookie === 'function'
        ? hdrs.getSetCookie()
        : headers.get('set-cookie')
          ? [headers.get('set-cookie') as string]
          : [];

    if (setCookies.length === 0) return;
    if (this.store.size > 200) {
      this.store.clear();
    }

    for (const raw of setCookies) {
      const parts = raw.split(';').map((p) => p.trim());
      const first = parts[0];
      if (!first) continue;
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const val = first.slice(eq + 1).trim();
      if (!name) continue;

      let domainKey = host;
      let expiresAt: number | undefined;
      for (let i = 1; i < parts.length; i++) {
        const attr = parts[i];
        const lower = attr.toLowerCase();
        if (lower.startsWith('domain=')) {
          const d = attr.slice(7).trim().replace(/^\./, '').toLowerCase();
          if (d && (host === d || host.endsWith(`.${d}`))) {
            domainKey = d;
          }
        } else if (lower.startsWith('max-age=')) {
          const secs = Number(attr.slice(8).trim());
          if (Number.isFinite(secs)) {
            expiresAt = Date.now() + secs * 1000;
          }
        }
      }

      let jar = this.store.get(domainKey);
      if (!jar) {
        jar = new Map<string, StoredCookie>();
        this.store.set(domainKey, jar);
      }
      if (!val || (expiresAt !== undefined && expiresAt <= Date.now())) {
        jar.delete(name);
      } else {
        jar.set(name, { value: val, domain: domainKey, expiresAt });
      }
    }
  }

  getCookieHeader(requestUrl: string): string {
    let host = '';
    try {
      host = new URL(requestUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
    if (!host) return '';
    const now = Date.now();
    const matched = new Map<string, string>();
    for (const [domain, cookies] of this.store.entries()) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        for (const [name, entry] of cookies.entries()) {
          if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
            cookies.delete(name);
            continue;
          }
          matched.set(name, entry.value);
        }
      }
    }
    if (matched.size === 0) return '';
    return Array.from(matched.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

const sharedCookieJar = new DomainCookieJar();

interface HostLimiterState {
  active: number;
  lastRequestAt: number;
  cooldownUntil: number;
  consecutiveRateLimits: number;
  queue: Array<() => void>;
}

const hostLimiterMap = new Map<string, HostLimiterState>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const textResponseCache = new Map<string, { value: string; expiresAt: number }>();

const TEXT_CACHE_MAX_ENTRIES = 150;
const HTML_CACHE_TTL_MS = 90 * 1000;
const JSON_CACHE_TTL_MS = 60 * 1000;
const MIN_COOLDOWN_MS = 2_000;
const MAX_COOLDOWN_MS = 120_000;
const FAST_FAIL_COOLDOWN_THRESHOLD_MS = 2_500;

function getHostLimiter(host: string): HostLimiterState {
  const key = host.toLowerCase();
  let state = hostLimiterMap.get(key);
  if (!state) {
    if (hostLimiterMap.size > 300) hostLimiterMap.clear();
    state = {
      active: 0,
      lastRequestAt: 0,
      cooldownUntil: 0,
      consecutiveRateLimits: 0,
      queue: [],
    };
    hostLimiterMap.set(key, state);
  }
  return state;
}

function getCachedText(key: string): string | null {
  const entry = textResponseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    textResponseCache.delete(key);
    return null;
  }
  // Refresh insertion order for simple LRU eviction
  textResponseCache.delete(key);
  textResponseCache.set(key, entry);
  return entry.value;
}

function setCachedText(key: string, value: string, ttlMs: number): void {
  if (!value || ttlMs <= 0) return;
  if (textResponseCache.size >= TEXT_CACHE_MAX_ENTRIES) {
    const oldestKey = textResponseCache.keys().next().value;
    if (oldestKey) textResponseCache.delete(oldestKey);
  }
  textResponseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseRetryAfterMs(
  retryAfterHeader: string | null,
  status: number,
  consecutiveHits = 1
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const numericSec = Number(trimmed);
    if (Number.isFinite(numericSec) && numericSec > 0) {
      return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, Math.round(numericSec * 1000)));
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      const deltaMs = parsedDate - Date.now();
      if (deltaMs > 0) {
        return Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, deltaMs));
      }
    }
  }
  const exp = Math.min(5, Math.max(0, consecutiveHits - 1));
  const baseMs = status === 429 ? 5_000 : status === 503 ? 3_000 : 1_500;
  return Math.min(MAX_COOLDOWN_MS, baseMs * Math.pow(2, exp));
}

export function getHostCooldownRemainingMs(host: string): number {
  const state = hostLimiterMap.get(host.toLowerCase());
  if (!state) return 0;
  return Math.max(0, state.cooldownUntil - Date.now());
}

export function recordHostRateLimit(
  host: string,
  retryAfterHeader: string | null,
  status: number
): number {
  const state = getHostLimiter(host);
  state.consecutiveRateLimits = Math.min(8, state.consecutiveRateLimits + 1);
  const backoffMs = parseRetryAfterMs(retryAfterHeader, status, state.consecutiveRateLimits);
  state.cooldownUntil = Math.max(state.cooldownUntil, Date.now() + backoffMs);
  return backoffMs;
}

function recordHostSuccess(host: string): void {
  const state = hostLimiterMap.get(host.toLowerCase());
  if (state) {
    state.consecutiveRateLimits = 0;
  }
}

async function acquireHostSlot(
  host: string,
  maxConcurrent = 2,
  minSpacingMs = 350,
  signal?: AbortSignal
): Promise<void> {
  const state = getHostLimiter(host);
  const cooldownRem = state.cooldownUntil - Date.now();
  if (cooldownRem > FAST_FAIL_COOLDOWN_THRESHOLD_MS) {
    const secs = Math.max(1, Math.ceil(cooldownRem / 1000));
    throw new Error(`HTTP 429 cooldown active for ${host} (retry in ${secs}s)`);
  }

  if (state.active >= maxConcurrent) {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('Aborted'));
        return;
      }
      const onWake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const idx = state.queue.indexOf(onWake);
        if (idx >= 0) state.queue.splice(idx, 1);
        reject(signal?.reason ?? new Error('Aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      state.queue.push(onWake);
    });
  }
  state.active++;

  try {
    const afterQueueCooldown = state.cooldownUntil - Date.now();
    if (afterQueueCooldown > FAST_FAIL_COOLDOWN_THRESHOLD_MS) {
      const secs = Math.max(1, Math.ceil(afterQueueCooldown / 1000));
      throw new Error(`HTTP 429 cooldown active for ${host} (retry in ${secs}s)`);
    }
    if (afterQueueCooldown > 0) {
      await sleepMs(afterQueueCooldown, signal);
    }

    const elapsed = Date.now() - state.lastRequestAt;
    if (minSpacingMs > 0 && elapsed < minSpacingMs) {
      await sleepMs(minSpacingMs - elapsed, signal);
    }
    state.lastRequestAt = Date.now();
  } catch (err) {
    releaseHostSlot(host);
    throw err;
  }
}

function releaseHostSlot(host: string): void {
  const state = getHostLimiter(host);
  state.active = Math.max(0, state.active - 1);
  const next = state.queue.shift();
  if (next) next();
}

export async function throttledFetch(
  url: string,
  init: RequestInit = {},
  opts?: { maxConcurrent?: number; minSpacingMs?: number }
): Promise<Response> {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const isFastCdn = FAST_CDN_HOSTS.has(host);
  const maxConcurrent = opts?.maxConcurrent ?? (isFastCdn ? 14 : 4);
  const minSpacingMs = opts?.minSpacingMs ?? (isFastCdn ? 0 : 150);

  await acquireHostSlot(host, maxConcurrent, minSpacingMs, init.signal ?? undefined);
  try {
    const res = await fetchWithSniBypass(url, init);
    if (res.status === 429 || res.status === 503 || res.status === 502) {
      recordHostRateLimit(host, res.headers.get('retry-after'), res.status);
    } else if (res.ok) {
      recordHostSuccess(host);
    }
    return res;
  } finally {
    releaseHostSlot(host);
  }
}

export function clearStealthCachesForTests(): void {
  hostLimiterMap.clear();
  inFlightRequests.clear();
  textResponseCache.clear();
  hostProfileCache.clear();
}

export interface StealthFetchOptions {
  timeoutMs?: number;
  referer?: string;
  kind?: 'html' | 'json' | 'binary';
  maxRetries?: number;
  maxRedirects?: number;
  extraHeaders?: Record<string, string>;
  coalesceKey?: string;
  skipPacing?: boolean;
  skipCache?: boolean;
  cacheTtlMs?: number;
}

const FAST_CDN_HOSTS = new Set([
  'v3-cinemeta.strem.io',
  'v3.sg.media-imdb.com',
  'images.metahub.space',
  'mediafusion.elfhosted.com',
  'torrentsdb.com',
  'torrentio.strem.fun',
  'comet.elfhosted.com',
]);

const MAX_STEALTH_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_STEALTH_BUFFER_BYTES = 25 * 1024 * 1024;

async function readBoundedBody(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    return Buffer.from(ab.slice(0, maxBytes));
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(Buffer.from(slice));
      total += slice.byteLength;
      if (value.byteLength > remaining) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

async function executeStealthRequest(
  rawUrl: string,
  responseMode: 'text' | 'buffer',
  options: StealthFetchOptions = {}
): Promise<{
  status: number;
  finalUrl: string;
  headers: Headers;
  text?: string;
  buffer?: Buffer;
}> {
  const cleanInitialUrl = stripTrackingParams(rawUrl);
  if (!(await assertSafeExternalUrlWithDns(cleanInitialUrl))) {
    throw new Error('Blocked unsafe upstream URL');
  }

  const timeoutMs = options.timeoutMs ?? 9500;
  const maxRetries = options.maxRetries ?? 1;
  const maxRedirects = options.maxRedirects ?? 4;
  const kind = options.kind ?? (responseMode === 'buffer' ? 'binary' : 'html');

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let currentUrl = cleanInitialUrl;
    let currentReferer = options.referer;
    const parsedStart = new URL(currentUrl);
    const profile = pickBrowserProfile(parsedStart.hostname);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      for (let hop = 0; hop <= maxRedirects; hop++) {
        if (!(await assertSafeExternalUrlWithDns(currentUrl))) {
          throw new Error('Blocked unsafe upstream destination');
        }
        const parsedHop = new URL(currentUrl);
        const isFastCdn = FAST_CDN_HOSTS.has(parsedHop.hostname.toLowerCase());
        const usePacing = !options.skipPacing;
        if (usePacing) {
          await acquireHostSlot(
            parsedHop.hostname,
            isFastCdn ? 14 : kind === 'json' ? 6 : 4,
            isFastCdn ? 0 : kind === 'json' ? 80 : 150,
            controller.signal
          );
        }

        let res: Response;
        try {
          const reqHeaders = buildStealthHeaders({
            url: currentUrl,
            referer: currentReferer,
            kind,
            profile,
            extraHeaders: options.extraHeaders,
          });
          const cookieHeader = sharedCookieJar.getCookieHeader(currentUrl);
          if (cookieHeader) {
            reqHeaders.Cookie = cookieHeader;
          }

          res = await fetchWithSniBypass(currentUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: reqHeaders,
          });
        } finally {
          if (usePacing) {
            releaseHostSlot(parsedHop.hostname);
          }
        }

        sharedCookieJar.ingest(res.headers, currentUrl);

        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          await res.body?.cancel().catch(() => {});
          if (!loc) {
            throw new Error(`HTTP ${res.status} without Location`);
          }
          const nextUrl = stripTrackingParams(new URL(loc, currentUrl).toString());
          if (!(await assertSafeExternalUrlWithDns(nextUrl))) {
            throw new Error('Blocked unsafe redirect');
          }
          currentReferer = currentUrl;
          currentUrl = nextUrl;
          continue;
        }

        if (res.status === 429 || res.status === 503 || res.status === 502 || res.status === 403) {
          await res.body?.cancel().catch(() => {});
          const backoffMs = recordHostRateLimit(
            parsedHop.hostname,
            res.headers.get('retry-after'),
            res.status
          );
          // Never immediately retry a 429 or 403: give the remote server its full cooldown window.
          if (res.status === 429 || res.status === 403 || attempt >= maxRetries) {
            throw new Error(`HTTP ${res.status}`);
          }
          if (backoffMs > FAST_FAIL_COOLDOWN_THRESHOLD_MS) {
            throw new Error(`HTTP ${res.status}`);
          }
          await sleepMs(backoffMs, controller.signal);
          break;
        }

        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw new Error(`HTTP ${res.status}`);
        }

        recordHostSuccess(parsedHop.hostname);

        if (responseMode === 'buffer') {
          const buffer = await readBoundedBody(res, MAX_STEALTH_BUFFER_BYTES);
          return {
            status: res.status,
            finalUrl: currentUrl,
            headers: res.headers,
            buffer,
          };
        }

        const buf = await readBoundedBody(res, MAX_STEALTH_TEXT_BYTES);
        return {
          status: res.status,
          finalUrl: currentUrl,
          headers: res.headers,
          text: buf.toString('utf8'),
        };
      }
    } catch (err) {
      lastError = err;
      if (
        err instanceof Error &&
        (err.message.includes('Blocked unsafe') ||
          err.message.includes('cooldown active') ||
          err.message === 'HTTP 429' ||
          err.message === 'HTTP 403' ||
          attempt >= maxRetries)
      ) {
        throw err;
      }
      await sleepMs(450 + crypto.randomInt(120, 450));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Upstream request failed');
}

export interface StealthTextMetaResult {
  text: string;
  finalUrl: string;
  status: number;
}

export async function stealthFetchTextWithMeta(
  url: string,
  options: StealthFetchOptions = {}
): Promise<StealthTextMetaResult> {
  const kind = options.kind || 'html';
  const cleanUrl = stripTrackingParams(url);
  const key = options.coalesceKey ?? `meta:${kind}:${cleanUrl}`;
  const ttlMs =
    options.cacheTtlMs ?? (kind === 'json' ? JSON_CACHE_TTL_MS : HTML_CACHE_TTL_MS);

  const existing = inFlightRequests.get(key) as Promise<StealthTextMetaResult> | undefined;
  if (existing) return existing;

  const task = executeStealthRequest(url, 'text', options)
    .then((r) => {
      const value = r.text ?? '';
      const result: StealthTextMetaResult = {
        text: value,
        finalUrl: r.finalUrl || cleanUrl,
        status: r.status,
      };
      if (!options.skipCache && value.length > 0 && value.length <= 1_500_000) {
        setCachedText(`txt:${kind}:${cleanUrl}`, value, ttlMs);
      }
      return result;
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });
  inFlightRequests.set(key, task);
  return task;
}

export async function stealthFetchText(
  url: string,
  options: StealthFetchOptions = {}
): Promise<string> {
  const kind = options.kind || 'html';
  const key = options.coalesceKey ?? `txt:${kind}:${stripTrackingParams(url)}`;
  if (!options.skipCache) {
    const cached = getCachedText(key);
    if (cached !== null) return cached;
  }

  const existing = inFlightRequests.get(key) as Promise<string> | undefined;
  if (existing) return existing;

  const ttlMs =
    options.cacheTtlMs ?? (kind === 'json' ? JSON_CACHE_TTL_MS : HTML_CACHE_TTL_MS);

  const task = executeStealthRequest(url, 'text', options)
    .then((r) => {
      const value = r.text ?? '';
      if (!options.skipCache && value.length > 0 && value.length <= 1_500_000) {
        setCachedText(key, value, ttlMs);
      }
      return value;
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });
  inFlightRequests.set(key, task);
  return task;
}

export async function stealthFetchJson<T>(
  url: string,
  options: StealthFetchOptions = {}
): Promise<T> {
  const text = await stealthFetchText(url, {
    ...options,
    kind: options.kind ?? 'json',
  });
  return JSON.parse(text) as T;
}

export async function stealthFetchBuffer(
  url: string,
  options: StealthFetchOptions = {}
): Promise<Buffer> {
  const res = await executeStealthRequest(url, 'buffer', {
    ...options,
    kind: options.kind ?? 'binary',
  });
  return res.buffer ?? Buffer.alloc(0);
}
