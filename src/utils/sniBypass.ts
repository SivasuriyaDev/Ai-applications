import dns from 'dns';
import net from 'net';
import { Duplex } from 'stream';
import tls from 'tls';
import { Agent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from './videoExtractor.ts';

export type SniBypassMode = 'tcp-split' | 'tls-record';

const DOH_CACHE_TTL_MS = 15 * 60 * 1000;
const SNI_MODE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;

const dohIpCache = new Map<string, { ips: string[]; expiresAt: number }>();
const sniBypassHostMode = new Map<string, { mode: SniBypassMode; updatedAt: number }>();
const dispatcherByMode = new Map<SniBypassMode, Dispatcher>();

const MOVIE_SOURCE_HOST_HINT_REGEX =
  /(?:^|\.)(?:1tamilmv|1tamilblasters|netmirror|moviesda\d*|moviesdamovies|moviesdahd|moviesdaweb|isaiidub|isaidub[a-z0-9-]*|dubpage|dubmv|dubshare|uptodub|moviespage|downloadpage|uptomkv|fastbytes|onestream|aoneroom|hakunaymatata|123movienow|tamilrockers|tamilprint)\.[a-z0-9-]+$/i;

export function isMovieSourceHostForSniBypass(host: string): boolean {
  return MOVIE_SOURCE_HOST_HINT_REGEX.test(host.trim().toLowerCase());
}

/**
 * Checks whether a buffer begins with a TLS Handshake ClientHello record:
 * ContentType=0x16, Version=0x03 0x00..0x04, HandshakeType=0x01.
 */
export function isTlsClientHelloRecord(chunk: Buffer): boolean {
  if (!Buffer.isBuffer(chunk) || chunk.length < 9) return false;
  return (
    chunk[0] === 0x16 &&
    chunk[1] === 0x03 &&
    chunk[2] <= 0x04 &&
    chunk[5] === 0x01
  );
}

/**
 * Splits a TLS ClientHello into small TCP segments so DPI middleboxes inspecting
 * the first packet cannot see the full SNI hostname at once.
 * Does NOT alter a single byte of the TLS payload — 100% compatible with all TLS servers.
 */
export function splitClientHelloTcpSegments(
  chunk: Buffer,
  chunkSizes: readonly number[] = [5, 16, 24, 32]
): Buffer[] {
  if (chunk.length <= 8) return [chunk];
  const segments: Buffer[] = [];
  let offset = 0;
  let sizeIdx = 0;
  while (offset < chunk.length && sizeIdx < chunkSizes.length) {
    const step = Math.max(1, chunkSizes[sizeIdx]);
    const end = Math.min(chunk.length, offset + step);
    segments.push(chunk.subarray(offset, end));
    offset = end;
    sizeIdx++;
  }
  if (offset < chunk.length) {
    segments.push(chunk.subarray(offset));
  }
  return segments;
}

/**
 * Fragments a single TLS Handshake ClientHello record into multiple smaller valid
 * TLS Handshake records (0x16 <ver> <len> <slice>) per RFC 5246 §6.2.1 / RFC 8446 §5.1.
 */
export function splitClientHelloTlsRecords(chunk: Buffer, fragmentSize = 28): Buffer[] {
  if (!isTlsClientHelloRecord(chunk) || chunk.length < 40) {
    return splitClientHelloTcpSegments(chunk);
  }
  const declaredPayloadLen = chunk.readUInt16BE(3);
  if (5 + declaredPayloadLen !== chunk.length) {
    return splitClientHelloTcpSegments(chunk);
  }

  const verMajor = chunk[1];
  const verMinor = chunk[2];
  const payload = chunk.subarray(5);
  const safeStep = Math.max(8, Math.min(128, fragmentSize));
  const records: Buffer[] = [];

  for (let offset = 0; offset < payload.length; offset += safeStep) {
    const slice = payload.subarray(offset, Math.min(payload.length, offset + safeStep));
    const header = Buffer.allocUnsafe(5);
    header[0] = 0x16;
    header[1] = verMajor;
    header[2] = verMinor;
    header.writeUInt16BE(slice.length, 3);
    records.push(Buffer.concat([header, slice]));
  }

  return records;
}

export function parseDohJsonAnswers(jsonText: string): string[] {
  try {
    const parsed = JSON.parse(jsonText) as {
      Answer?: Array<{ type?: number; data?: string }>;
    };
    if (!Array.isArray(parsed?.Answer)) return [];
    const out: string[] = [];
    for (const ans of parsed.Answer) {
      if (ans?.type !== 1 || typeof ans.data !== 'string') continue;
      const ip = ans.data.trim();
      if (net.isIPv4(ip) && !isPrivateOrReservedIp(ip) && !out.includes(ip)) {
        out.push(ip);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resolves a public IPv4 address using Cloudflare 1.1.1.1 / Google 8.8.8.8 JSON DoH
 * directly by IP so poisoned or blocking ISP DNS resolvers are bypassed.
 */
export async function resolveHostViaDoh(
  hostname: string,
  timeoutMs = 3500
): Promise<string[]> {
  const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!cleanHost) return [];
  if (net.isIP(cleanHost)) {
    return isPrivateOrReservedIp(cleanHost) ? [] : [cleanHost];
  }

  const now = Date.now();
  const cached = dohIpCache.get(cleanHost);
  if (cached && cached.expiresAt > now) {
    return cached.ips;
  }

  const dohEndpoints = [
    `https://1.1.1.1/dns-query?name=${encodeURIComponent(cleanHost)}&type=A`,
    `https://1.0.0.1/dns-query?name=${encodeURIComponent(cleanHost)}&type=A`,
    `https://8.8.8.8/resolve?name=${encodeURIComponent(cleanHost)}&type=A`,
  ];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const winnerIps = await Promise.any(
      dohEndpoints.map(async (endpoint) => {
        const res = await fetch(endpoint, {
          method: 'GET',
          headers: { Accept: 'application/dns-json' },
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
        const text = await res.text();
        const ips = parseDohJsonAnswers(text);
        if (ips.length === 0) throw new Error('No A records');
        return ips;
      })
    );

    if (dohIpCache.size >= MAX_CACHE_ENTRIES) dohIpCache.clear();
    dohIpCache.set(cleanHost, { ips: winnerIps, expiresAt: Date.now() + DOH_CACHE_TTL_MS });
    return winnerIps;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupPublicIpWithDohFallback(hostname: string): Promise<string | null> {
  const cleanHost = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!cleanHost) return null;
  if (net.isIP(cleanHost)) {
    return isPrivateOrReservedIp(cleanHost) ? null : cleanHost;
  }

  // Prefer DoH cache immediately for known ISP-blocked movie domains
  if (isMovieSourceHostForSniBypass(cleanHost)) {
    const dohIps = await resolveHostViaDoh(cleanHost);
    if (dohIps.length > 0) return dohIps[0];
  }

  try {
    const records = await dns.promises.lookup(cleanHost, { all: true, verbatim: true });
    if (records.length > 0) {
      if (records.some((r) => isPrivateOrReservedIp(r.address))) {
        return null;
      }
      const ipv4 = records.find((r) => net.isIPv4(r.address));
      return (ipv4 || records[0]).address;
    }
  } catch {
    // Fall through to DoH
  }

  const dohIps = await resolveHostViaDoh(cleanHost);
  return dohIps.length > 0 ? dohIps[0] : null;
}

/**
 * Wraps a connected TCP socket in a Node Duplex stream that fragments ONLY the
 * initial TLS ClientHello write before switching to zero-copy passthrough.
 */
export function createSniFragmentedSocket(
  rawSocket: net.Socket,
  mode: SniBypassMode = 'tcp-split'
): Duplex {
  rawSocket.setNoDelay(true);
  let clientHelloHandled = false;
  let closed = false;

  const duplex = new Duplex({
    read() {
      if (!closed) {
        rawSocket.resume();
      }
    },
    write(chunk: Buffer | string, encoding: BufferEncoding, callback: (err?: Error | null) => void) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
      if (!clientHelloHandled && isTlsClientHelloRecord(buf)) {
        clientHelloHandled = true;
        const fragments =
          mode === 'tls-record'
            ? splitClientHelloTlsRecords(buf, 28)
            : splitClientHelloTcpSegments(buf);

        let idx = 0;
        const writeNext = () => {
          if (closed || rawSocket.destroyed) {
            callback(new Error('Socket destroyed during SNI handshake'));
            return;
          }
          if (idx >= fragments.length) {
            callback();
            return;
          }
          const part = fragments[idx++];
          const delayMs = idx < fragments.length && idx <= 4 ? 1 : 0;
          rawSocket.write(part, (err) => {
            if (err) {
              callback(err);
              return;
            }
            if (delayMs > 0) {
              setTimeout(writeNext, delayMs);
            } else {
              writeNext();
            }
          });
        };
        writeNext();
        return;
      }

      clientHelloHandled = true;
      if (!rawSocket.write(buf)) {
        rawSocket.once('drain', () => callback());
      } else {
        callback();
      }
    },
    final(callback) {
      if (!rawSocket.destroyed) {
        rawSocket.end(() => callback());
      } else {
        callback();
      }
    },
    destroy(err, callback) {
      closed = true;
      if (!rawSocket.destroyed) {
        rawSocket.destroy(err ?? undefined);
      }
      callback(err);
    },
  });

  rawSocket.on('data', (data: Buffer) => {
    if (!closed && !duplex.push(data)) {
      rawSocket.pause();
    }
  });
  rawSocket.on('end', () => {
    if (!closed) {
      duplex.push(null);
    }
  });
  rawSocket.on('error', (err) => {
    if (!closed) {
      duplex.destroy(err);
    }
  });
  rawSocket.on('close', () => {
    closed = true;
    if (!duplex.destroyed) {
      duplex.destroy();
    }
  });

  return duplex;
}

export function getSniBypassDispatcher(mode: SniBypassMode = 'tcp-split'): Dispatcher {
  const existing = dispatcherByMode.get(mode);
  if (existing) return existing;

  const agent = new Agent({
    connect: (opts, callback) => {
      const targetHost = (opts.hostname || '').replace(/^\[|\]$/g, '');
      const targetPort = Number(opts.port) || (opts.protocol === 'https:' ? 443 : 80);

      lookupPublicIpWithDohFallback(targetHost)
        .then((resolvedIp) => {
          if (!resolvedIp || isPrivateOrReservedIp(resolvedIp)) {
            callback(new Error(`Blocked or unresolved host: ${targetHost}`), null);
            return;
          }

          const rawSocket = net.connect({
            host: resolvedIp,
            port: targetPort,
          });
          rawSocket.setNoDelay(true);

          const onConnectError = (err: Error) => {
            rawSocket.destroy();
            callback(err, null);
          };
          rawSocket.once('error', onConnectError);

          rawSocket.once('connect', () => {
            rawSocket.removeListener('error', onConnectError);

            if (opts.protocol === 'https:') {
              const fragmentedStream = createSniFragmentedSocket(rawSocket, mode);
              const tlsSocket = tls.connect({
                socket: fragmentedStream,
                servername: opts.servername || targetHost,
                rejectUnauthorized: true,
                ALPNProtocols: ['http/1.1'],
              });

              const onTlsError = (err: Error) => {
                tlsSocket.destroy();
                callback(err, null);
              };
              tlsSocket.once('error', onTlsError);
              tlsSocket.once('secureConnect', () => {
                tlsSocket.removeListener('error', onTlsError);
                callback(null, tlsSocket);
              });
            } else {
              callback(null, rawSocket);
            }
          });
        })
        .catch((err) => {
          callback(err instanceof Error ? err : new Error('SNI connect failed'), null);
        });
    },
  });

  dispatcherByMode.set(mode, agent);
  return agent;
}

export function isLikelyNetworkOrSniResetError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Error & { code?: string; cause?: { code?: string; message?: string } };
  const msg = `${e.message || ''} ${e.cause?.message || ''}`.toLowerCase();
  const code = `${e.code || ''} ${e.cause?.code || ''}`.toUpperCase();

  if (
    code.includes('ECONNRESET') ||
    code.includes('ECONNREFUSED') ||
    code.includes('ETIMEDOUT') ||
    code.includes('EPIPE') ||
    code.includes('ENOTFOUND') ||
    code.includes('EAI_AGAIN') ||
    code.includes('UND_ERR_CONNECT_TIMEOUT') ||
    code.includes('UND_ERR_SOCKET') ||
    code.includes('ERR_TLS') ||
    code.includes('EPROTO')
  ) {
    return true;
  }

  return (
    msg.includes('fetch failed') ||
    msg.includes('socket') ||
    msg.includes('econnreset') ||
    msg.includes('timed out') ||
    msg.includes('connect timeout') ||
    msg.includes('tls') ||
    msg.includes('handshake') ||
    msg.includes('network')
  );
}

export function rememberSniBypassMode(host: string, mode: SniBypassMode): void {
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost) return;
  if (sniBypassHostMode.size >= MAX_CACHE_ENTRIES) sniBypassHostMode.clear();
  sniBypassHostMode.set(cleanHost, { mode, updatedAt: Date.now() });
}

export function getRememberedSniBypassMode(host: string): SniBypassMode | null {
  const cleanHost = host.trim().toLowerCase();
  if (!cleanHost) return null;
  const rec = sniBypassHostMode.get(cleanHost);
  if (!rec) return null;
  if (Date.now() - rec.updatedAt > SNI_MODE_CACHE_TTL_MS) {
    sniBypassHostMode.delete(cleanHost);
    return null;
  }
  return rec.mode;
}

export function clearSniBypassCachesForTests(): void {
  dohIpCache.clear();
  sniBypassHostMode.clear();
}

/**
 * Drop-in `fetch()` replacement with automatic DoH resolution and two-stage SNI
 * ClientHello fragmentation (`tcp-split` -> `tls-record`) on ISP DPI resets/blocks.
 */
export async function fetchWithSniBypass(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  if (!isSafeExternalHttpUrl(url)) {
    throw new Error('Blocked unsafe upstream URL');
  }
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  const isHttps = parsed.protocol === 'https:';
  if (!isHttps) {
    return fetch(url, init);
  }

  const rememberedMode = getRememberedSniBypassMode(host);
  const preferProactiveSni = isMovieSourceHostForSniBypass(host);

  const attemptWithMode = async (mode: SniBypassMode): Promise<Response> => {
    const dispatcher = getSniBypassDispatcher(mode);
    const res = await undiciFetch(url, {
      ...(init as Parameters<typeof undiciFetch>[1]),
      dispatcher,
    });
    return res as unknown as Response;
  };

  if (rememberedMode) {
    try {
      return await attemptWithMode(rememberedMode);
    } catch (err) {
      if (init.signal?.aborted) throw err;
      if (isLikelyNetworkOrSniResetError(err)) {
        const nextMode: SniBypassMode = rememberedMode === 'tcp-split' ? 'tls-record' : 'tcp-split';
        const res = await attemptWithMode(nextMode);
        rememberSniBypassMode(host, nextMode);
        return res;
      }
      throw err;
    }
  }

  if (preferProactiveSni) {
    try {
      const res = await attemptWithMode('tcp-split');
      rememberSniBypassMode(host, 'tcp-split');
      return res;
    } catch (err) {
      if (init.signal?.aborted) throw err;
      if (isLikelyNetworkOrSniResetError(err)) {
        const res = await attemptWithMode('tls-record');
        rememberSniBypassMode(host, 'tls-record');
        return res;
      }
      throw err;
    }
  }

  // Standard hosts: fast direct fetch with automatic SNI fragmentation fallback on DPI reset
  try {
    return await fetch(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    if (!isLikelyNetworkOrSniResetError(err)) {
      throw err;
    }
    try {
      const res = await attemptWithMode('tcp-split');
      rememberSniBypassMode(host, 'tcp-split');
      return res;
    } catch (err2) {
      if (init.signal?.aborted) throw err2;
      if (isLikelyNetworkOrSniResetError(err2)) {
        const res = await attemptWithMode('tls-record');
        rememberSniBypassMode(host, 'tls-record');
        return res;
      }
      throw err2;
    }
  }
}
