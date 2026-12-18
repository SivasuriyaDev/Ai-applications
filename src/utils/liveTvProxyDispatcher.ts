import dns from 'dns';
import tls from 'tls';
import { Agent, ProxyAgent, type Dispatcher } from 'undici';
import { SocksClient } from 'socks';
import {
  maskProxyUrl,
  normalizeProxyRouteMode,
  parseAndValidateProxyUrl,
  shouldRouteViaUpstreamProxy,
  type LiveTvProxyPublicStatus,
  type LiveTvProxyRouteMode,
} from './liveTvProxy.ts';
import { readJsonFile, writeJsonFile } from './jsonStore.ts';
import { isPrivateOrReservedIp } from './videoExtractor.ts';

const LIVE_TV_PROXY_CONFIG_FILE = 'live-tv-proxy.json';

interface StoredLiveTvProxyConfig {
  proxyUrl?: string;
  routeMode?: LiveTvProxyRouteMode;
  updatedAt?: number;
}

const dispatcherCache = new Map<string, Dispatcher>();

export interface ActiveLiveTvProxyState {
  proxyUrl: string | null;
  source: 'env' | 'runtime' | 'none';
  routeMode: LiveTvProxyRouteMode;
  scheme: string;
  ffmpegSupported: boolean;
}

export async function assertSafeProxyUrlWithDns(
  rawUrl: string,
  options: { allowPrivateHost?: boolean } = {}
): Promise<{ ok: true; normalizedUrl: string; scheme: string; ffmpegSupported: boolean } | { ok: false; error: string }> {
  const parsed = parseAndValidateProxyUrl(rawUrl, options);
  if (!parsed.ok) return parsed;

  if (!options.allowPrivateHost && isPrivateOrReservedIp(parsed.hostname) === false) {
    try {
      const records = await dns.promises.lookup(parsed.hostname, { all: true, verbatim: true });
      if (records.length === 0) {
        return { ok: false, error: 'Could not resolve proxy hostname via DNS.' };
      }
      if (records.some((rec) => isPrivateOrReservedIp(rec.address))) {
        return {
          ok: false,
          error: 'Proxy hostname resolved to a private or loopback IP address.',
        };
      }
    } catch {
      return { ok: false, error: 'Failed to resolve proxy hostname via DNS.' };
    }
  }

  return {
    ok: true,
    normalizedUrl: parsed.normalizedUrl,
    scheme: parsed.scheme,
    ffmpegSupported: parsed.ffmpegSupported,
  };
}

export function getActiveLiveTvProxyState(): ActiveLiveTvProxyState {
  const stored = readJsonFile<StoredLiveTvProxyConfig>(LIVE_TV_PROXY_CONFIG_FILE);
  const envRaw = typeof process.env.LIVE_TV_UPSTREAM_PROXY === 'string'
    ? process.env.LIVE_TV_UPSTREAM_PROXY.trim()
    : '';
  const envRouteMode = normalizeProxyRouteMode(process.env.LIVE_TV_PROXY_MODE);
  const allowPrivateEnv = process.env.LIVE_TV_ALLOW_LOCAL_PROXY === '1';

  if (stored?.proxyUrl) {
    const validated = parseAndValidateProxyUrl(stored.proxyUrl, { allowPrivateHost: false });
    if (validated.ok) {
      return {
        proxyUrl: validated.normalizedUrl,
        source: 'runtime',
        routeMode: normalizeProxyRouteMode(stored.routeMode),
        scheme: validated.scheme,
        ffmpegSupported: validated.ffmpegSupported,
      };
    }
  }

  if (envRaw) {
    const validatedEnv = parseAndValidateProxyUrl(envRaw, { allowPrivateHost: allowPrivateEnv });
    if (validatedEnv.ok) {
      return {
        proxyUrl: validatedEnv.normalizedUrl,
        source: 'env',
        routeMode: stored?.routeMode ? normalizeProxyRouteMode(stored.routeMode) : envRouteMode,
        scheme: validatedEnv.scheme,
        ffmpegSupported: validatedEnv.ffmpegSupported,
      };
    }
  }

  return {
    proxyUrl: null,
    source: 'none',
    routeMode: stored?.routeMode ? normalizeProxyRouteMode(stored.routeMode) : envRouteMode,
    scheme: '',
    ffmpegSupported: false,
  };
}

export function getPublicLiveTvProxyStatus(): LiveTvProxyPublicStatus {
  const state = getActiveLiveTvProxyState();
  return {
    configured: Boolean(state.proxyUrl),
    source: state.source,
    maskedUrl: state.proxyUrl ? maskProxyUrl(state.proxyUrl) : '',
    scheme: state.scheme,
    routeMode: state.routeMode,
    ffmpegSupported: state.ffmpegSupported,
  };
}

export function saveRuntimeLiveTvProxyConfig(
  proxyUrl: string | null,
  routeMode: LiveTvProxyRouteMode
): boolean {
  if (!proxyUrl) {
    return writeJsonFile<StoredLiveTvProxyConfig>(LIVE_TV_PROXY_CONFIG_FILE, {
      routeMode,
      updatedAt: Date.now(),
    });
  }
  return writeJsonFile<StoredLiveTvProxyConfig>(LIVE_TV_PROXY_CONFIG_FILE, {
    proxyUrl,
    routeMode,
    updatedAt: Date.now(),
  });
}

export function getDispatcherForProxyUrl(proxyUrl: string): Dispatcher {
  const cached = dispatcherCache.get(proxyUrl);
  if (cached) return cached;

  const parsed = new URL(proxyUrl);
  const scheme = parsed.protocol.toLowerCase();
  let dispatcher: Dispatcher;

  if (scheme === 'http:' || scheme === 'https:') {
    dispatcher = new ProxyAgent({
      uri: proxyUrl,
      connectTimeout: 12_000,
    });
  } else {
    const proxyHost = parsed.hostname.replace(/^\[|\]$/g, '');
    const proxyPort = parsed.port ? Number(parsed.port) : 1080;
    const proxyType: 4 | 5 = scheme.startsWith('socks4') ? 4 : 5;
    const userId = parsed.username ? decodeURIComponent(parsed.username) : undefined;
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;

    dispatcher = new Agent({
      connect: (opts, callback) => {
        const targetHost = opts.hostname;
        const targetPort = Number(opts.port) || (opts.protocol === 'https:' ? 443 : 80);

        SocksClient.createConnection({
          proxy: {
            host: proxyHost,
            port: proxyPort,
            type: proxyType,
            ...(userId ? { userId } : {}),
            ...(password ? { password } : {}),
          },
          command: 'connect',
          destination: {
            host: targetHost,
            port: targetPort,
          },
          timeout: 12_000,
        })
          .then(({ socket }) => {
            if (opts.protocol === 'https:') {
              const tlsSocket = tls.connect({
                socket,
                servername: opts.servername || targetHost,
              });
              tlsSocket.once('secureConnect', () => callback(null, tlsSocket));
              tlsSocket.once('error', (err) => callback(err, null));
            } else {
              callback(null, socket);
            }
          })
          .catch((err) => {
            callback(err instanceof Error ? err : new Error('SOCKS proxy connection failed'), null);
          });
      },
    });
  }

  if (dispatcherCache.size > 16) {
    for (const [key, entry] of dispatcherCache.entries()) {
      void entry.close().catch(() => {});
      dispatcherCache.delete(key);
    }
  }
  dispatcherCache.set(proxyUrl, dispatcher);
  return dispatcher;
}

export function resolveLiveTvProxyDispatcher(targetUrl: string): {
  dispatcher?: Dispatcher;
  httpProxyForFfmpeg?: string;
} {
  const state = getActiveLiveTvProxyState();
  if (!state.proxyUrl) return {};
  if (!shouldRouteViaUpstreamProxy(targetUrl, state.routeMode)) return {};

  return {
    dispatcher: getDispatcherForProxyUrl(state.proxyUrl),
    httpProxyForFfmpeg: state.ffmpegSupported ? state.proxyUrl : undefined,
  };
}
