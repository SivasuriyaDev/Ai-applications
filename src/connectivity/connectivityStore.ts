import net from 'net';
import { readJsonFile, writeJsonFile } from '../utils/jsonStore.ts';
import { sanitizeErrorMessage } from '../utils/ssrfGuard.ts';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import type {
  ConnectivityLogEntry,
  ConnectivitySettings,
  DiagnosticFailureReason,
  DnsProtocol,
  DnsProviderId,
  WebsiteHealthRecord,
} from './connectivityTypes.ts';
import { isTrustedDnsProviderId } from './dnsManager.ts';

const SETTINGS_FILE = 'connectivity-settings.json';
const HEALTH_FILE = 'connectivity-health.json';
const MAX_LOGS = 120;
const MAX_MONITORED_WEBSITES = 12;

export const DEFAULT_CONNECTIVITY_SETTINGS: ConnectivitySettings = {
  masterEnabled: true,
  preferredDnsProvider: 'cloudflare',
  dnsProtocol: 'doh',
  dnsFallbackEnabled: true,
  dnsFallbackProvider: 'google',
  dnsTimeoutMs: 4000,
  connectionTimeoutMs: 8000,
  retryCount: 2,
  backendFetchEnabled: true,
  webViewDebugging: false,
  healthMonitorEnabled: true,
  healthMonitorIntervalSec: 180,
  fallbackWebsiteUrl: 'https://cloudflare-dns.com/',
  monitoredWebsites: [
    'https://cloudflare-dns.com/',
    'https://dns.google/',
    'https://github.com/',
  ],
};

let cachedSettings: ConnectivitySettings | null = null;
const connectivityLogs: ConnectivityLogEntry[] = [];
const hostCooldownMap = new Map<
  string,
  { until: number; failures: number; lastReason: DiagnosticFailureReason; lastMessage: string }
>();

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function isValidPublicExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isPrivateOrReservedIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeConnectivitySettings(
  patch: Partial<ConnectivitySettings>,
  base: ConnectivitySettings = DEFAULT_CONNECTIVITY_SETTINGS
): ConnectivitySettings {
  const preferredDnsProvider: DnsProviderId =
    typeof patch.preferredDnsProvider === 'string' &&
    isTrustedDnsProviderId(patch.preferredDnsProvider)
      ? patch.preferredDnsProvider
      : base.preferredDnsProvider;

  const rawFallback =
    typeof patch.dnsFallbackProvider === 'string' &&
    isTrustedDnsProviderId(patch.dnsFallbackProvider) &&
    patch.dnsFallbackProvider !== 'system'
      ? patch.dnsFallbackProvider
      : base.dnsFallbackProvider;

  const dnsProtocol: DnsProtocol =
    patch.dnsProtocol === 'system' ||
    patch.dnsProtocol === 'doh' ||
    patch.dnsProtocol === 'dot'
      ? patch.dnsProtocol
      : base.dnsProtocol;

  let fallbackWebsiteUrl = base.fallbackWebsiteUrl;
  if (typeof patch.fallbackWebsiteUrl === 'string') {
    const trimmed = patch.fallbackWebsiteUrl.trim();
    if (trimmed === '') {
      fallbackWebsiteUrl = '';
    } else if (isValidPublicExternalUrl(trimmed)) {
      fallbackWebsiteUrl = trimmed;
    }
  }

  let monitoredWebsites = base.monitoredWebsites;
  if (Array.isArray(patch.monitoredWebsites)) {
    const unique: string[] = [];
    for (const entry of patch.monitoredWebsites) {
      if (typeof entry !== 'string') continue;
      const trimmed = entry.trim();
      if (trimmed && isValidPublicExternalUrl(trimmed) && !unique.includes(trimmed)) {
        unique.push(trimmed);
      }
      if (unique.length >= MAX_MONITORED_WEBSITES) break;
    }
    monitoredWebsites = unique;
  }

  return {
    masterEnabled:
      typeof patch.masterEnabled === 'boolean' ? patch.masterEnabled : base.masterEnabled,
    preferredDnsProvider,
    dnsProtocol: preferredDnsProvider === 'system' ? 'system' : dnsProtocol === 'system' ? 'doh' : dnsProtocol,
    dnsFallbackEnabled:
      typeof patch.dnsFallbackEnabled === 'boolean'
        ? patch.dnsFallbackEnabled
        : base.dnsFallbackEnabled,
    dnsFallbackProvider: rawFallback === preferredDnsProvider
      ? (preferredDnsProvider === 'google' ? 'cloudflare' : 'google')
      : rawFallback,
    dnsTimeoutMs: clampInt(patch.dnsTimeoutMs, 1000, 15000, base.dnsTimeoutMs),
    connectionTimeoutMs: clampInt(patch.connectionTimeoutMs, 2000, 30000, base.connectionTimeoutMs),
    retryCount: clampInt(patch.retryCount, 0, 5, base.retryCount),
    backendFetchEnabled:
      typeof patch.backendFetchEnabled === 'boolean'
        ? patch.backendFetchEnabled
        : base.backendFetchEnabled,
    webViewDebugging:
      typeof patch.webViewDebugging === 'boolean'
        ? patch.webViewDebugging
        : base.webViewDebugging,
    healthMonitorEnabled:
      typeof patch.healthMonitorEnabled === 'boolean'
        ? patch.healthMonitorEnabled
        : base.healthMonitorEnabled,
    healthMonitorIntervalSec: clampInt(
      patch.healthMonitorIntervalSec,
      30,
      3600,
      base.healthMonitorIntervalSec
    ),
    fallbackWebsiteUrl,
    monitoredWebsites,
  };
}

export function getConnectivitySettings(): ConnectivitySettings {
  if (cachedSettings) return cachedSettings;
  const loaded = readJsonFile<Partial<ConnectivitySettings>>(SETTINGS_FILE) ?? {};
  cachedSettings = sanitizeConnectivitySettings(loaded, DEFAULT_CONNECTIVITY_SETTINGS);
  return cachedSettings;
}

export function updateConnectivitySettings(
  patch: Partial<ConnectivitySettings>
): ConnectivitySettings {
  const current = getConnectivitySettings();
  const next = sanitizeConnectivitySettings(patch, current);
  cachedSettings = next;
  writeJsonFile(SETTINGS_FILE, next);
  appendConnectivityLog({
    level: 'info',
    category: 'settings',
    reason: 'ok',
    message: `Updated connectivity config: master=${next.masterEnabled ? 'ON' : 'OFF'}, DNS=${next.preferredDnsProvider} (${next.dnsProtocol.toUpperCase()}), backendFetch=${next.backendFetchEnabled ? 'ON' : 'OFF'}.`,
  });
  return next;
}

export function appendConnectivityLog(
  entry: Omit<ConnectivityLogEntry, 'id' | 'timestamp'>
): ConnectivityLogEntry {
  const full: ConnectivityLogEntry = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    level: entry.level,
    category: entry.category,
    target: entry.target ? sanitizeErrorMessage(entry.target, '[target]') : undefined,
    reason: entry.reason,
    message: sanitizeErrorMessage(entry.message, 'Connectivity event logged.'),
    durationMs: entry.durationMs,
  };
  connectivityLogs.unshift(full);
  if (connectivityLogs.length > MAX_LOGS) {
    connectivityLogs.length = MAX_LOGS;
  }
  return full;
}

export function getConnectivityLogs(limit = 50): ConnectivityLogEntry[] {
  const safeLimit = Math.max(1, Math.min(MAX_LOGS, limit));
  return connectivityLogs.slice(0, safeLimit);
}

export function clearConnectivityLogs(): void {
  connectivityLogs.length = 0;
}

export function readPersistedHealthRecords(): Record<string, WebsiteHealthRecord> {
  return readJsonFile<Record<string, WebsiteHealthRecord>>(HEALTH_FILE) ?? {};
}

export function writePersistedHealthRecords(records: Record<string, WebsiteHealthRecord>): void {
  writeJsonFile(HEALTH_FILE, records);
}

export function getHostCooldown(hostname: string): {
  active: boolean;
  remainingMs: number;
  failures: number;
  lastReason?: DiagnosticFailureReason;
  lastMessage?: string;
} {
  const key = hostname.trim().toLowerCase();
  const entry = hostCooldownMap.get(key);
  if (!entry) return { active: false, remainingMs: 0, failures: 0 };
  const remaining = entry.until - Date.now();
  if (remaining <= 0) {
    return { active: false, remainingMs: 0, failures: entry.failures };
  }
  return {
    active: true,
    remainingMs: remaining,
    failures: entry.failures,
    lastReason: entry.lastReason,
    lastMessage: entry.lastMessage,
  };
}

export function recordHostFailureForCooldown(
  hostname: string,
  reason: DiagnosticFailureReason,
  message: string
): void {
  if (
    reason !== 'connection_refused' &&
    reason !== 'server_unavailable' &&
    reason !== 'timeout'
  ) {
    return;
  }
  const key = hostname.trim().toLowerCase();
  const prev = hostCooldownMap.get(key);
  const failures = (prev?.failures ?? 0) + 1;
  // Exponential backoff cooldown: 15s -> 30s -> 60s max so unavailable websites are not hammered
  const cooldownMs = Math.min(60_000, 15_000 * Math.pow(2, Math.max(0, failures - 1)));
  if (hostCooldownMap.size >= 200) hostCooldownMap.clear();
  hostCooldownMap.set(key, {
    until: Date.now() + cooldownMs,
    failures,
    lastReason: reason,
    lastMessage: sanitizeErrorMessage(message),
  });
}

export function clearHostCooldown(hostname: string): void {
  hostCooldownMap.delete(hostname.trim().toLowerCase());
}
