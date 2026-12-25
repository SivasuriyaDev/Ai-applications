import type {
  ConnectivitySettings,
  WebsiteHealthRecord,
  WebsiteOverallStatus,
} from './connectivityTypes.ts';
import {
  getConnectivitySettings,
  isValidPublicExternalUrl,
  readPersistedHealthRecords,
  writePersistedHealthRecords,
} from './connectivityStore.ts';
import { diagnoseWebsiteConnection, type ConnectivityEngineDeps } from './fallbackEngine.ts';
import { normalizeHostname } from './dnsManager.ts';

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let monitorRunning = false;
const healthRecordMap = new Map<string, WebsiteHealthRecord>();
let initializedFromDisk = false;

function ensureHealthLoaded(): void {
  if (initializedFromDisk) return;
  initializedFromDisk = true;
  const saved = readPersistedHealthRecords();
  for (const [url, rec] of Object.entries(saved)) {
    if (rec && typeof rec.url === 'string') {
      healthRecordMap.set(url, rec);
    }
  }
}

function persistHealthSnapshot(): void {
  const out: Record<string, WebsiteHealthRecord> = {};
  for (const [k, v] of healthRecordMap.entries()) {
    out[k] = v;
  }
  writePersistedHealthRecords(out);
}

export async function checkSingleWebsiteHealth(
  url: string,
  settings: ConnectivitySettings = getConnectivitySettings(),
  deps?: ConnectivityEngineDeps
): Promise<WebsiteHealthRecord> {
  ensureHealthLoaded();
  const trimmed = url.trim();
  const prev = healthRecordMap.get(trimmed);
  const diag = await diagnoseWebsiteConnection(trimmed, settings, deps);

  const overall: WebsiteOverallStatus = diag.ok
    ? diag.dns.ispDnsBlocked || diag.responseTimeMs > 3500
      ? 'degraded'
      : 'healthy'
    : 'down';

  const now = Date.now();
  const record: WebsiteHealthRecord = {
    url: trimmed,
    hostname: diag.hostname || (() => {
      try { return normalizeHostname(new URL(trimmed).hostname); } catch { return trimmed; }
    })(),
    status: overall,
    dnsStatus: diag.dns.status,
    sslStatus: diag.ssl.status,
    serverStatus: diag.server.status,
    httpStatus: diag.httpStatus,
    responseTimeMs: diag.responseTimeMs,
    ispDnsBlocked: diag.dns.ispDnsBlocked,
    lastCheckedAt: now,
    lastSuccessAt: diag.ok ? now : (prev?.lastSuccessAt ?? null),
    lastFailureAt: diag.ok ? (prev?.lastFailureAt ?? null) : now,
    consecutiveFailures: diag.ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1,
    errorCode: diag.ok ? (diag.dns.ispDnsBlocked ? 'isp_dns_failure' : null) : diag.reason,
    errorMessage: diag.ok && !diag.dns.ispDnsBlocked ? null : diag.userMessage,
  };

  healthRecordMap.set(trimmed, record);
  return record;
}

/**
 * Checks all monitored websites with bounded concurrency (= 2) so 4GB RAM / low-end
 * devices and slow internet links are never saturated.
 */
export async function runHealthMonitorSweep(
  targetUrl?: string,
  settings: ConnectivitySettings = getConnectivitySettings(),
  deps?: ConnectivityEngineDeps
): Promise<WebsiteHealthRecord[]> {
  ensureHealthLoaded();
  if (targetUrl) {
    if (!deps?.allowLoopbackForTest && !isValidPublicExternalUrl(targetUrl)) {
      throw new Error('Target URL must be a valid public http(s) URL.');
    }
    const rec = await checkSingleWebsiteHealth(targetUrl, settings, deps);
    persistHealthSnapshot();
    return [rec];
  }

  const targets = settings.monitoredWebsites.filter((u) => isValidPublicExternalUrl(u));
  const results: WebsiteHealthRecord[] = [];
  // Staggered batches of max 2 concurrent checks
  for (let i = 0; i < targets.length; i += 2) {
    const batch = targets.slice(i, i + 2);
    const batchOut = await Promise.all(
      batch.map((u) => checkSingleWebsiteHealth(u, settings, deps))
    );
    results.push(...batchOut);
  }
  persistHealthSnapshot();
  return results;
}

export function getHealthMonitorSnapshot(): WebsiteHealthRecord[] {
  ensureHealthLoaded();
  const settings = getConnectivitySettings();
  // Ensure configured URLs appear even before the first sweep finishes
  for (const url of settings.monitoredWebsites) {
    if (!healthRecordMap.has(url)) {
      let hostname = url;
      try { hostname = normalizeHostname(new URL(url).hostname); } catch {}
      healthRecordMap.set(url, {
        url,
        hostname,
        status: 'unknown',
        dnsStatus: 'unknown',
        sslStatus: 'unknown',
        serverStatus: 'unknown',
        responseTimeMs: 0,
        ispDnsBlocked: false,
        lastCheckedAt: 0,
        lastSuccessAt: null,
        lastFailureAt: null,
        consecutiveFailures: 0,
        errorCode: null,
        errorMessage: null,
      });
    }
  }
  return Array.from(healthRecordMap.values());
}

export function stopWebsiteHealthMonitorScheduler(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

export function syncWebsiteHealthMonitorScheduler(): void {
  stopWebsiteHealthMonitorScheduler();
  const settings = getConnectivitySettings();
  if (!settings.masterEnabled || !settings.healthMonitorEnabled) {
    return;
  }
  const intervalMs = Math.max(30_000, settings.healthMonitorIntervalSec * 1000);
  monitorTimer = setInterval(() => {
    if (monitorRunning) return;
    const latest = getConnectivitySettings();
    if (!latest.masterEnabled || !latest.healthMonitorEnabled) return;
    monitorRunning = true;
    runHealthMonitorSweep(undefined, latest)
      .catch(() => {})
      .finally(() => {
        monitorRunning = false;
      });
  }, intervalMs);
  if (typeof monitorTimer.unref === 'function') {
    monitorTimer.unref();
  }
}
