import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import tls from 'tls';
import { isPrivateOrReservedIp } from '../utils/videoExtractor.ts';
import type {
  ConnectivitySettings,
  DnsProtocol,
  DnsProviderDescriptor,
  DnsProviderHealth,
  DnsProviderId,
  DnsResolutionResult,
} from './connectivityTypes.ts';

export const TRUSTED_DNS_PROVIDERS: Record<DnsProviderId, DnsProviderDescriptor> = {
  system: {
    id: 'system',
    label: 'System DNS',
    description: 'Device / OS default DNS resolver',
    supportsDoh: false,
    supportsDot: false,
    trusted: true,
  },
  cloudflare: {
    id: 'cloudflare',
    label: 'Cloudflare (1.1.1.1)',
    description: 'Trusted encrypted DNS over HTTPS & TLS',
    dohEndpoint: 'https://1.1.1.1/dns-query',
    dotHost: '1.1.1.1',
    dotPort: 853,
    dotServername: 'cloudflare-dns.com',
    supportsDoh: true,
    supportsDot: true,
    trusted: true,
  },
  google: {
    id: 'google',
    label: 'Google Public DNS (8.8.8.8)',
    description: 'Trusted encrypted DNS over HTTPS & TLS',
    dohEndpoint: 'https://8.8.8.8/resolve',
    dotHost: '8.8.8.8',
    dotPort: 853,
    dotServername: 'dns.google',
    supportsDoh: true,
    supportsDot: true,
    trusted: true,
  },
  quad9: {
    id: 'quad9',
    label: 'Quad9 Security (9.9.9.9)',
    description: 'Malware-blocking encrypted DoH & DoT',
    dohEndpoint: 'https://9.9.9.9:5053/dns-query',
    dotHost: '9.9.9.9',
    dotPort: 853,
    dotServername: 'dns.quad9.net',
    supportsDoh: true,
    supportsDot: true,
    trusted: true,
  },
  adguard: {
    id: 'adguard',
    label: 'AdGuard DNS (94.140.14.14)',
    description: 'Encrypted DNS over HTTPS & TLS',
    dohEndpoint: 'https://dns.adguard-dns.com/dns-query',
    dotHost: '94.140.14.14',
    dotPort: 853,
    dotServername: 'dns.adguard-dns.com',
    supportsDoh: true,
    supportsDot: true,
    trusted: true,
  },
};

const MAX_DNS_CACHE_ENTRIES = 250;
const DNS_CACHE_TTL_MS = 10 * 60 * 1000;
const dnsCache = new Map<
  string,
  { ips: string[]; provider: DnsProviderId; protocol: DnsProtocol; expiresAt: number }
>();

export function clearConnectivityDnsCache(): void {
  dnsCache.clear();
}

export function normalizeHostname(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
}

export function isTrustedDnsProviderId(id: string): id is DnsProviderId {
  return Object.prototype.hasOwnProperty.call(TRUSTED_DNS_PROVIDERS, id);
}

/**
 * Pure RFC 1035 DNS wire query encoder for A (type=1) or AAAA (type=28).
 */
export function encodeDnsQueryWire(
  hostname: string,
  recordType: 1 | 28 = 1,
  transactionId = crypto.randomInt(1, 65535)
): Buffer {
  const cleanHost = normalizeHostname(hostname);
  const labels = cleanHost.split('.').filter(Boolean);
  if (labels.length === 0) {
    throw new Error('Cannot encode empty DNS hostname');
  }

  const questionParts: Buffer[] = [];
  for (const label of labels) {
    const labelBuf = Buffer.from(label, 'ascii');
    if (labelBuf.length === 0 || labelBuf.length > 63) {
      throw new Error('Invalid DNS label length');
    }
    questionParts.push(Buffer.from([labelBuf.length]), labelBuf);
  }
  questionParts.push(Buffer.from([0])); // root terminator

  const qTypeClass = Buffer.allocUnsafe(4);
  qTypeClass.writeUInt16BE(recordType, 0);
  qTypeClass.writeUInt16BE(1, 2); // IN class

  const header = Buffer.allocUnsafe(12);
  header.writeUInt16BE(transactionId & 0xffff, 0);
  header.writeUInt16BE(0x0100, 2); // Standard query, Recursion Desired (RD=1)
  header.writeUInt16BE(1, 4); // QDCOUNT
  header.writeUInt16BE(0, 6); // ANCOUNT
  header.writeUInt16BE(0, 8); // NSCOUNT
  header.writeUInt16BE(0, 10); // ARCOUNT

  return Buffer.concat([header, ...questionParts, qTypeClass]);
}

function skipDnsName(buf: Buffer, startOffset: number): number {
  let offset = startOffset;
  let hops = 0;
  while (offset < buf.length && hops < 64) {
    const len = buf[offset];
    if (len === 0) {
      return offset + 1;
    }
    if ((len & 0xc0) === 0xc0) {
      return offset + 2;
    }
    offset += 1 + len;
    hops += 1;
  }
  return buf.length;
}

export interface ParsedDnsWireResponse {
  transactionId: number;
  rcode: number;
  ips: string[];
}

/**
 * Pure RFC 1035 DNS binary packet parser returning validated public A/AAAA IPs.
 */
export function parseDnsResponseWire(packet: Buffer): ParsedDnsWireResponse {
  if (!Buffer.isBuffer(packet) || packet.length < 12) {
    throw new Error('Malformed DNS packet');
  }
  const transactionId = packet.readUInt16BE(0);
  const flags = packet.readUInt16BE(2);
  const rcode = flags & 0x0f;
  const qdCount = packet.readUInt16BE(4);
  const anCount = packet.readUInt16BE(6);

  let offset = 12;
  for (let q = 0; q < qdCount && offset < packet.length; q++) {
    offset = skipDnsName(packet, offset);
    offset += 4; // QTYPE + QCLASS
  }

  const ips: string[] = [];
  for (let a = 0; a < anCount && offset + 10 <= packet.length; a++) {
    offset = skipDnsName(packet, offset);
    if (offset + 10 > packet.length) break;
    const type = packet.readUInt16BE(offset);
    const rdLength = packet.readUInt16BE(offset + 8);
    offset += 10;
    if (offset + rdLength > packet.length) break;

    if (type === 1 && rdLength === 4) {
      const ip = `${packet[offset]}.${packet[offset + 1]}.${packet[offset + 2]}.${packet[offset + 3]}`;
      if (net.isIPv4(ip) && !isPrivateOrReservedIp(ip) && !ips.includes(ip)) {
        ips.push(ip);
      }
    } else if (type === 28 && rdLength === 16) {
      const groups: string[] = [];
      for (let g = 0; g < 16; g += 2) {
        groups.push(packet.readUInt16BE(offset + g).toString(16));
      }
      const ipv6 = groups.join(':');
      if (net.isIPv6(ipv6) && !isPrivateOrReservedIp(ipv6) && !ips.includes(ipv6)) {
        ips.push(ipv6);
      }
    }
    offset += rdLength;
  }

  return { transactionId, rcode, ips };
}

function parseDohJsonSafe(jsonText: string): string[] {
  try {
    const parsed = JSON.parse(jsonText) as {
      Status?: number;
      Answer?: Array<{ type?: number; data?: string }>;
    };
    if (typeof parsed.Status === 'number' && parsed.Status !== 0) {
      return [];
    }
    if (!Array.isArray(parsed.Answer)) return [];
    const ips: string[] = [];
    for (const ans of parsed.Answer) {
      if ((ans.type === 1 || ans.type === 28) && typeof ans.data === 'string') {
        const ip = ans.data.trim();
        if (net.isIP(ip) && !isPrivateOrReservedIp(ip) && !ips.includes(ip)) {
          ips.push(ip);
        }
      }
    }
    return ips;
  } catch {
    return [];
  }
}

export interface DnsQueryDeps {
  systemLookup?: (
    hostname: string
  ) => Promise<Array<{ address: string; family?: number }>>;
  dohQuery?: (
    hostname: string,
    provider: DnsProviderDescriptor,
    timeoutMs: number
  ) => Promise<string[]>;
  dotQuery?: (
    hostname: string,
    provider: DnsProviderDescriptor,
    timeoutMs: number
  ) => Promise<string[]>;
}

export async function querySystemDns(
  hostname: string,
  timeoutMs: number,
  customLookup?: DnsQueryDeps['systemLookup']
): Promise<{ ok: boolean; ips: string[]; allReturnedPrivate: boolean; errorCode?: string; error?: string }> {
  const clean = normalizeHostname(hostname);
  if (!clean) {
    return { ok: false, ips: [], allReturnedPrivate: false, errorCode: 'INVALID_HOST', error: 'Invalid hostname' };
  }
  if (net.isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      return { ok: false, ips: [], allReturnedPrivate: true, errorCode: 'SSRF_BLOCKED', error: 'Private IP blocked' };
    }
    return { ok: true, ips: [clean], allReturnedPrivate: false };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const lookupPromise = customLookup
      ? customLookup(clean)
      : dns.promises.lookup(clean, { all: true, verbatim: true });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error('System DNS query timed out') as Error & { code?: string };
        err.code = 'ETIMEDOUT';
        reject(err);
      }, timeoutMs);
    });

    const records = await Promise.race([lookupPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    const rawIps = records.map((r) => r.address).filter((ip) => net.isIP(ip) !== 0);
    const publicIps = Array.from(new Set(rawIps.filter((ip) => !isPrivateOrReservedIp(ip))));
    const allPrivate = rawIps.length > 0 && publicIps.length === 0;

    return {
      ok: publicIps.length > 0,
      ips: publicIps,
      allReturnedPrivate: allPrivate,
      errorCode: allPrivate ? 'ISP_POISON_PRIVATE_IP' : publicIps.length === 0 ? 'ENODATA' : undefined,
      error: allPrivate
        ? 'System DNS resolved only private/sinkhole IP addresses.'
        : publicIps.length === 0
          ? 'System DNS returned no public addresses.'
          : undefined,
    };
  } catch (err) {
    if (timer) clearTimeout(timer);
    const code = (err as { code?: string })?.code || 'DNS_ERROR';
    const message = err instanceof Error ? err.message : 'System DNS lookup failed';
    return {
      ok: false,
      ips: [],
      allReturnedPrivate: false,
      errorCode: code,
      error: message,
    };
  }
}

/**
 * Resolves A records over DNS-over-HTTPS (DoH) using verified provider TLS certificates.
 */
export async function queryDohDns(
  hostname: string,
  provider: DnsProviderDescriptor,
  timeoutMs: number
): Promise<string[]> {
  if (!provider.supportsDoh || !provider.dohEndpoint) {
    throw new Error(`${provider.label} does not support DNS-over-HTTPS`);
  }
  const clean = normalizeHostname(hostname);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Support RFC 8484 JSON endpoints (Cloudflare/Google) AND RFC 8484 wire DNS (Quad9/AdGuard)
    if (provider.id === 'cloudflare' || provider.id === 'google') {
      const url = `${provider.dohEndpoint}?name=${encodeURIComponent(clean)}&type=A`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/dns-json' },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        throw new Error(`DoH HTTP ${res.status}`);
      }
      const text = await res.text();
      return parseDohJsonSafe(text);
    }

    const wireQuery = encodeDnsQueryWire(clean, 1);
    const res = await fetch(provider.dohEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/dns-message',
        Accept: 'application/dns-message',
      },
      body: new Uint8Array(wireQuery),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      throw new Error(`DoH HTTP ${res.status}`);
    }
    const ab = await res.arrayBuffer();
    const parsed = parseDnsResponseWire(Buffer.from(ab));
    return parsed.ips;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves A records over RFC 7858 DNS-over-TLS (port 853) with strict TLS verification
 * (`rejectUnauthorized: true` is NEVER relaxed).
 */
export async function queryDotDns(
  hostname: string,
  provider: DnsProviderDescriptor,
  timeoutMs: number
): Promise<string[]> {
  if (!provider.supportsDot || !provider.dotHost || !provider.dotServername) {
    throw new Error(`${provider.label} does not support DNS-over-TLS`);
  }
  const clean = normalizeHostname(hostname);
  const wireQuery = encodeDnsQueryWire(clean, 1);
  const framedQuery = Buffer.allocUnsafe(2 + wireQuery.length);
  framedQuery.writeUInt16BE(wireQuery.length, 0);
  wireQuery.copy(framedQuery, 2);

  return new Promise<string[]>((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let expectedLen = -1;

    const socket = tls.connect(
      {
        host: provider.dotHost!,
        port: provider.dotPort ?? 853,
        servername: provider.dotServername!,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        timeout: timeoutMs,
      },
      () => {
        socket.write(framedQuery);
      }
    );

    const finish = (err: Error | null, ips?: string[]) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(ips ?? []);
    };

    const timer = setTimeout(() => {
      finish(new Error('DNS-over-TLS connection timed out'));
    }, timeoutMs);

    socket.on('timeout', () => {
      clearTimeout(timer);
      finish(new Error('DNS-over-TLS socket timed out'));
    });

    socket.on('error', (err) => {
      clearTimeout(timer);
      finish(err);
    });

    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      const combined = Buffer.concat(chunks);
      if (expectedLen < 0 && combined.length >= 2) {
        expectedLen = combined.readUInt16BE(0);
      }
      if (expectedLen >= 0 && combined.length >= 2 + expectedLen) {
        clearTimeout(timer);
        try {
          const payload = combined.subarray(2, 2 + expectedLen);
          const parsed = parseDnsResponseWire(payload);
          finish(null, parsed.ips);
        } catch (err) {
          finish(err instanceof Error ? err : new Error('Failed to parse DoT response'));
        }
      }
    });
  });
}

async function resolveViaSpecificProvider(
  hostname: string,
  providerId: DnsProviderId,
  protocol: DnsProtocol,
  timeoutMs: number,
  deps?: DnsQueryDeps
): Promise<{
  ok: boolean;
  ips: string[];
  protocolUsed: DnsProtocol;
  allReturnedPrivate?: boolean;
  errorCode?: string;
  error?: string;
}> {
  if (providerId === 'system' || protocol === 'system') {
    const sys = await querySystemDns(hostname, timeoutMs, deps?.systemLookup);
    return {
      ok: sys.ok,
      ips: sys.ips,
      protocolUsed: 'system',
      allReturnedPrivate: sys.allReturnedPrivate,
      errorCode: sys.errorCode,
      error: sys.error,
    };
  }

  const descriptor = TRUSTED_DNS_PROVIDERS[providerId];
  if (!descriptor || !descriptor.trusted) {
    return {
      ok: false,
      ips: [],
      protocolUsed: protocol,
      errorCode: 'UNTRUSTED_PROVIDER',
      error: 'Untrusted DNS provider rejected.',
    };
  }

  try {
    if (protocol === 'dot' && descriptor.supportsDot) {
      const ips = deps?.dotQuery
        ? await deps.dotQuery(hostname, descriptor, timeoutMs)
        : await queryDotDns(hostname, descriptor, timeoutMs);
      const safeIps = ips.filter((ip) => net.isIP(ip) !== 0 && !isPrivateOrReservedIp(ip));
      return {
        ok: safeIps.length > 0,
        ips: safeIps,
        protocolUsed: 'dot',
        errorCode: safeIps.length > 0 ? undefined : 'ENODATA',
        error: safeIps.length > 0 ? undefined : `No valid public IP via ${descriptor.label} (DoT)`,
      };
    }

    const ips = deps?.dohQuery
      ? await deps.dohQuery(hostname, descriptor, timeoutMs)
      : await queryDohDns(hostname, descriptor, timeoutMs);
    const safeIps = ips.filter((ip) => net.isIP(ip) !== 0 && !isPrivateOrReservedIp(ip));
    return {
      ok: safeIps.length > 0,
      ips: safeIps,
      protocolUsed: 'doh',
      errorCode: safeIps.length > 0 ? undefined : 'ENODATA',
      error: safeIps.length > 0 ? undefined : `No valid public IP via ${descriptor.label} (DoH)`,
    };
  } catch (err) {
    return {
      ok: false,
      ips: [],
      protocolUsed: protocol,
      errorCode: (err as { code?: string })?.code || 'DNS_PROVIDER_FAILED',
      error: err instanceof Error ? err.message : 'Encrypted DNS query failed',
    };
  }
}

/**
 * Resolves a hostname using the configured primary DNS provider & protocol,
 * detects ISP DNS-level blocking/sinkholing, and optionally fails over to
 * the configured trusted fallback DNS provider.
 */
export async function resolveHostWithPolicy(
  hostname: string,
  settings: ConnectivitySettings,
  deps?: DnsQueryDeps
): Promise<DnsResolutionResult> {
  const startedAt = Date.now();
  const clean = normalizeHostname(hostname);

  if (!clean) {
    return {
      ok: false,
      hostname: clean,
      ips: [],
      providerUsed: settings.preferredDnsProvider,
      protocolUsed: settings.dnsProtocol,
      usedFallback: false,
      ispDnsBlocked: false,
      latencyMs: 0,
      reason: 'dns_error',
      message: 'Hostname is empty or invalid.',
    };
  }

  if (net.isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      return {
        ok: false,
        hostname: clean,
        ips: [],
        providerUsed: settings.preferredDnsProvider,
        protocolUsed: settings.dnsProtocol,
        usedFallback: false,
        ispDnsBlocked: false,
        latencyMs: Date.now() - startedAt,
        reason: 'ssrf_blocked',
        message: 'Access to private, loopback, or reserved IP addresses is blocked.',
      };
    }
    return {
      ok: true,
      hostname: clean,
      ips: [clean],
      providerUsed: 'system',
      protocolUsed: 'system',
      usedFallback: false,
      ispDnsBlocked: false,
      latencyMs: 0,
      reason: 'ok',
      message: 'Direct public IP address validated.',
    };
  }

  const cacheKey = `${settings.preferredDnsProvider}:${settings.dnsProtocol}:${clean}`;
  if (!deps) {
    const cached = dnsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: true,
        hostname: clean,
        ips: cached.ips,
        providerUsed: cached.provider,
        protocolUsed: cached.protocol,
        usedFallback: false,
        ispDnsBlocked: false,
        latencyMs: 1,
        reason: 'ok',
        message: `Resolved from DNS cache (${TRUSTED_DNS_PROVIDERS[cached.provider].label}).`,
      };
    }
  }

  const primaryProvider = settings.preferredDnsProvider;
  const primaryProtocol: DnsProtocol =
    primaryProvider === 'system' ? 'system' : settings.dnsProtocol;

  const primary = await resolveViaSpecificProvider(
    clean,
    primaryProvider,
    primaryProtocol,
    settings.dnsTimeoutMs,
    deps
  );

  if (primary.ok && primary.ips.length > 0) {
    if (!deps) {
      if (dnsCache.size >= MAX_DNS_CACHE_ENTRIES) dnsCache.clear();
      dnsCache.set(cacheKey, {
        ips: primary.ips,
        provider: primaryProvider,
        protocol: primary.protocolUsed,
        expiresAt: Date.now() + DNS_CACHE_TTL_MS,
      });
    }
    return {
      ok: true,
      hostname: clean,
      ips: primary.ips,
      providerUsed: primaryProvider,
      protocolUsed: primary.protocolUsed,
      usedFallback: false,
      ispDnsBlocked: false,
      latencyMs: Date.now() - startedAt,
      reason: 'ok',
      message: `Resolved ${clean} via ${TRUSTED_DNS_PROVIDERS[primaryProvider].label}.`,
    };
  }

  // Primary failed or returned private sinkhole IPs — try approved fallback DNS if enabled
  const fallbackProvider: DnsProviderId =
    settings.dnsFallbackProvider && settings.dnsFallbackProvider !== 'system'
      ? settings.dnsFallbackProvider
      : primaryProvider === 'cloudflare'
        ? 'google'
        : 'cloudflare';

  const fallbackProtocol: DnsProtocol =
    settings.dnsProtocol === 'dot' && TRUSTED_DNS_PROVIDERS[fallbackProvider].supportsDot
      ? 'dot'
      : 'doh';

  if (settings.dnsFallbackEnabled) {
    const fallbackRes = await resolveViaSpecificProvider(
      clean,
      fallbackProvider,
      fallbackProtocol,
      settings.dnsTimeoutMs,
      deps
    );

    if (fallbackRes.ok && fallbackRes.ips.length > 0) {
      // Heuristic: if primary was system DNS and failed or returned private sinkhole IP while trusted DoH/DoT succeeded -> ISP DNS failure/blocking
      const ispBlocked =
        primaryProvider === 'system' &&
        (primary.allReturnedPrivate === true ||
          primary.errorCode === 'ENOTFOUND' ||
          primary.errorCode === 'EAI_AGAIN' ||
          primary.errorCode === 'ISP_POISON_PRIVATE_IP' ||
          primary.errorCode === 'ETIMEDOUT');

      return {
        ok: true,
        hostname: clean,
        ips: fallbackRes.ips,
        providerUsed: fallbackProvider,
        protocolUsed: fallbackRes.protocolUsed,
        usedFallback: true,
        ispDnsBlocked: ispBlocked,
        latencyMs: Date.now() - startedAt,
        reason: ispBlocked ? 'isp_dns_failure' : 'ok',
        message: ispBlocked
          ? `ISP DNS resolution blocked or sinkholed ${clean}; recovered via ${TRUSTED_DNS_PROVIDERS[fallbackProvider].label} (${fallbackRes.protocolUsed.toUpperCase()}).`
          : `Primary DNS failed (${primary.error ?? 'error'}); resolved via fallback ${TRUSTED_DNS_PROVIDERS[fallbackProvider].label}.`,
      };
    }

    // Even a third trusted encrypted provider check (Google <-> Quad9) if both failed transiently
    const secondaryAlt: DnsProviderId = fallbackProvider === 'quad9' ? 'google' : 'quad9';
    if (secondaryAlt !== primaryProvider && secondaryAlt !== fallbackProvider) {
      const altRes = await resolveViaSpecificProvider(
        clean,
        secondaryAlt,
        'doh',
        settings.dnsTimeoutMs,
        deps
      );
      if (altRes.ok && altRes.ips.length > 0) {
        const ispBlocked = primaryProvider === 'system';
        return {
          ok: true,
          hostname: clean,
          ips: altRes.ips,
          providerUsed: secondaryAlt,
          protocolUsed: 'doh',
          usedFallback: true,
          ispDnsBlocked: ispBlocked,
          latencyMs: Date.now() - startedAt,
          reason: ispBlocked ? 'isp_dns_failure' : 'ok',
          message: `Recovered DNS for ${clean} via secondary trusted resolver (${TRUSTED_DNS_PROVIDERS[secondaryAlt].label}).`,
        };
      }
    }
  }

  return {
    ok: false,
    hostname: clean,
    ips: [],
    providerUsed: primaryProvider,
    protocolUsed: primary.protocolUsed,
    usedFallback: settings.dnsFallbackEnabled,
    ispDnsBlocked: primary.allReturnedPrivate === true,
    latencyMs: Date.now() - startedAt,
    reason: primary.allReturnedPrivate ? 'isp_dns_failure' : 'dns_error',
    message: primary.allReturnedPrivate
      ? `ISP DNS returned a private sinkhole address for ${clean} and fallback resolvers could not recover a public IP.`
      : `DNS resolution failed for ${clean}: ${primary.error ?? 'NXDOMAIN / unreachable resolver'}.`,
  };
}

/**
 * Health check across all built-in trusted DNS providers (System + DoH + DoT).
 */
export async function checkAllDnsProvidersHealth(
  protocolForEncrypted: DnsProtocol = 'doh',
  timeoutMs = 3500,
  sampleHost = 'example.com',
  deps?: DnsQueryDeps
): Promise<DnsProviderHealth[]> {
  const providers: Array<{ id: DnsProviderId; protocol: DnsProtocol }> = [
    { id: 'system', protocol: 'system' },
    { id: 'cloudflare', protocol: protocolForEncrypted === 'dot' ? 'dot' : 'doh' },
    { id: 'google', protocol: protocolForEncrypted === 'dot' ? 'dot' : 'doh' },
    { id: 'quad9', protocol: protocolForEncrypted === 'dot' ? 'dot' : 'doh' },
  ];

  return Promise.all(
    providers.map(async ({ id, protocol }) => {
      const started = Date.now();
      const desc = TRUSTED_DNS_PROVIDERS[id];
      const res = await resolveViaSpecificProvider(sampleHost, id, protocol, timeoutMs, deps);
      return {
        providerId: id,
        label: desc.label,
        protocol: res.protocolUsed,
        healthy: res.ok && res.ips.length > 0,
        latencyMs: Date.now() - started,
        resolvedSampleIp: res.ips[0],
        error: res.ok ? undefined : res.error,
        checkedAt: Date.now(),
      };
    })
  );
}
