import { isPrivateOrReservedIp } from './videoExtractor.ts';

export type LiveTvProxyRouteMode = 'geo-only' | 'all';

export interface LiveTvProxyPublicStatus {
  configured: boolean;
  source: 'env' | 'runtime' | 'none';
  maskedUrl: string;
  scheme: string;
  routeMode: LiveTvProxyRouteMode;
  ffmpegSupported: boolean;
}

export interface ValidatedProxyResult {
  ok: true;
  normalizedUrl: string;
  scheme: 'http' | 'https' | 'socks5' | 'socks5h' | 'socks4' | 'socks4a';
  hostname: string;
  port: number;
  hasAuth: boolean;
  ffmpegSupported: boolean;
}

export interface InvalidProxyResult {
  ok: false;
  error: string;
}

const ALLOWED_PROXY_SCHEMES = new Set([
  'http:',
  'https:',
  'socks5:',
  'socks5h:',
  'socks4:',
  'socks4a:',
]);

const BLOCKED_PROXY_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

export function normalizeProxyRouteMode(raw: unknown): LiveTvProxyRouteMode {
  return raw === 'all' ? 'all' : 'geo-only';
}

export function parseAndValidateProxyUrl(
  raw: string,
  options: { allowPrivateHost?: boolean } = {}
): ValidatedProxyResult | InvalidProxyResult {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) {
    return { ok: false, error: 'Enter a proxy URL (http://, https://, or socks5://).' };
  }
  if (trimmed.length > 512 || /[\r\n\0\s]/.test(trimmed)) {
    return { ok: false, error: 'Proxy URL contains invalid whitespace or control characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid proxy URL format. Example: http://user:pass@proxy:8080' };
  }

  const protocolLower = parsed.protocol.toLowerCase();
  if (!ALLOWED_PROXY_SCHEMES.has(protocolLower)) {
    return {
      ok: false,
      error: 'Unsupported proxy protocol. Use http://, https://, socks5://, or socks4://.',
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!hostname) {
    return { ok: false, error: 'Proxy URL must include a valid hostname or IP.' };
  }

  if (!options.allowPrivateHost) {
    if (
      BLOCKED_PROXY_HOSTNAMES.has(hostname) ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.home.arpa') ||
      isPrivateOrReservedIp(hostname)
    ) {
      return {
        ok: false,
        error: 'Private, loopback, and local-network proxy addresses are blocked for security.',
      };
    }
    const dotParts = hostname.split('.');
    if (dotParts.length >= 2 && dotParts.every((p) => /^(0x[0-9a-f]+|\d+)$/i.test(p))) {
      if (
        dotParts.length !== 4 ||
        dotParts.some((p) => p.startsWith('0x') || (p.length > 1 && p.startsWith('0')))
      ) {
        return {
          ok: false,
          error: 'Obfuscated IPv4 proxy hostnames are blocked for security.',
        };
      }
    }
  }

  const scheme = protocolLower.slice(0, -1) as ValidatedProxyResult['scheme'];
  const defaultPort = scheme === 'https' ? 443 : scheme === 'http' ? 80 : 1080;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Proxy port must be between 1 and 65535.' };
  }

  const hasAuth = Boolean(parsed.username || parsed.password);
  const authPart = hasAuth
    ? `${encodeURIComponent(decodeURIComponent(parsed.username))}${
        parsed.password ? `:${encodeURIComponent(decodeURIComponent(parsed.password))}` : ''
      }@`
    : '';
  const hostDisplay = parsed.hostname.includes(':') && !parsed.hostname.startsWith('[')
    ? `[${hostname}]`
    : hostname;
  const normalizedUrl = `${scheme}://${authPart}${hostDisplay}:${port}`;

  return {
    ok: true,
    normalizedUrl,
    scheme,
    hostname,
    port,
    hasAuth,
    ffmpegSupported: scheme === 'http' || scheme === 'https',
  };
}

export function maskProxyUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    const hasAuth = Boolean(parsed.username || parsed.password);
    const portPart = parsed.port ? `:${parsed.port}` : '';
    return `${scheme}://${hasAuth ? '***@' : ''}${parsed.hostname}${portPart}`;
  } catch {
    return '';
  }
}

export function isGeoRestrictedLiveTvHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const fullLower = rawUrl.toLowerCase();

    if (
      host === 'jio.com' ||
      host.endsWith('.jio.com') ||
      host === 'jiocinema.com' ||
      host.endsWith('.jiocinema.com') ||
      host === 'sunnxt.com' ||
      host.endsWith('.sunnxt.com') ||
      host === 'zee5.com' ||
      host.endsWith('.zee5.com') ||
      host === 'hotstar.com' ||
      host.endsWith('.hotstar.com') ||
      host === 'sonyliv.com' ||
      host.endsWith('.sonyliv.com') ||
      host === 'tataplay.com' ||
      host.endsWith('.tataplay.com') ||
      host === 'airtelxstream.in' ||
      host.endsWith('.airtelxstream.in') ||
      host === 'airtel.tv' ||
      host.endsWith('.airtel.tv') ||
      host === 'mxplay.com' ||
      host.endsWith('.mxplay.com') ||
      host.includes('jiotv') ||
      host.includes('jioedge')
    ) {
      return true;
    }

    if (
      (host.endsWith('.akamaized.net') || host.endsWith('.edgesuite.net')) &&
      /(?:jiotv|jio|hotstar|zee5|sonyliv|tataplay|tatasky|sunnxt|viacom18)/i.test(fullLower)
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

export function shouldRouteViaUpstreamProxy(
  targetUrl: string,
  routeMode: LiveTvProxyRouteMode
): boolean {
  try {
    const parsed = new URL(targetUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
  } catch {
    return false;
  }
  if (routeMode === 'all') return true;
  return isGeoRestrictedLiveTvHost(targetUrl);
}
