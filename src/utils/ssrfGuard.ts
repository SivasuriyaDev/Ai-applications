import dns from 'dns';
import { fetch as undiciFetch, type Dispatcher } from 'undici';
import { resolveHostViaDoh } from './sniBypass.ts';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from './videoExtractor.ts';

const dnsSafetyCache = new Map<string, { safe: boolean; expiresAt: number }>();

/**
 * Validates URL syntax/protocol, credentials absence, IP literals, and resolves DNS
 * records to block loopback, RFC1918, link-local, cloud metadata, and CGNAT targets.
 * Falls back to Cloudflare/Google DoH when local ISP DNS fails on blocked domains.
 */
export async function assertSafeExternalUrlWithDns(rawUrl: string): Promise<boolean> {
  if (!isSafeExternalHttpUrl(rawUrl)) return false;
  let host: string;
  try {
    host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  } catch {
    return false;
  }
  if (!host) return false;

  const now = Date.now();
  const cached = dnsSafetyCache.get(host);
  if (cached && cached.expiresAt > now) {
    return cached.safe;
  }

  let safe = false;
  try {
    const records = await dns.promises.lookup(host, { all: true, verbatim: true });
    safe =
      records.length > 0 && records.every((rec) => !isPrivateOrReservedIp(rec.address));
  } catch {
    const dohIps = await resolveHostViaDoh(host, 2500).catch(() => []);
    safe = dohIps.length > 0 && dohIps.every((ip) => !isPrivateOrReservedIp(ip));
  }

  if (dnsSafetyCache.size > 600) {
    dnsSafetyCache.clear();
  }
  dnsSafetyCache.set(host, { safe, expiresAt: now + 60_000 });
  return safe;
}

/**
 * Manually resolves HTTP 3xx redirects with DNS-backed SSRF checks at every hop
 * before passing a URL to external native child processes (ffmpeg, ffprobe, yt-dlp).
 */
export async function resolveSafeExternalRedirectChain(
  initialUrl: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
  maxRedirects = 5,
  dispatcher?: Dispatcher
): Promise<{ finalUrl: string; ok: boolean; status: number }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safe = await assertSafeExternalUrlWithDns(currentUrl);
    if (!safe) {
      throw new Error('Blocked unsafe destination URL.');
    }

    const res = dispatcher
      ? ((await undiciFetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers,
          dispatcher,
        })) as unknown as Response)
      : await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers,
        });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location || hop === maxRedirects) {
        throw new Error('Too many or invalid redirects.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    await res.body?.cancel().catch(() => {});
    return {
      finalUrl: currentUrl,
      ok: res.ok || res.status === 206,
      status: res.status,
    };
  }
  throw new Error('Too many redirects.');
}

const MAX_CONCURRENT_TRANSCODES = 4;
let activeTranscodes = 0;

/**
 * Bounded semaphore slot for heavy child-process spawns (ffmpeg / yt-dlp) to prevent DoS.
 * Returns a release callback when a slot is available, or null when saturated.
 */
export function tryAcquireTranscodeSlot(): (() => void) | null {
  if (activeTranscodes >= MAX_CONCURRENT_TRANSCODES) {
    return null;
  }
  activeTranscodes += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      activeTranscodes = Math.max(0, activeTranscodes - 1);
    }
  };
}

export function getActiveTranscodeCount(): number {
  return activeTranscodes;
}

/**
 * Redacts embedded credentials, sensitive query tokens, and local filesystem paths
 * from error messages before sending them in HTTP JSON responses.
 */
export function sanitizeErrorMessage(err: unknown, fallback = 'Request failed.'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  if (!raw.trim()) return fallback;
  const cleaned = raw
    .replace(/(https?|socks5h?|socks4a?):\/\/[^/\s:@]+:[^@\s]+@/gi, '$1://[redacted]@')
    .replace(/(https?|socks5h?|socks4a?):\/\/[^/\s:@]+@/gi, '$1://[redacted]@')
    .replace(
      /([?&](?:api_?key|token|auth|password|pass|secret|cookie|hdnts|sig|signature|session|access_token)=)[^&\s"'<>]+/gi,
      '$1[redacted]'
    )
    .replace(/(?:[A-Za-z]:\\|\/(?:app|home|Users|var|tmp|etc)\/)[^\s"'<>]+/g, '[path]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}...` : cleaned;
}

