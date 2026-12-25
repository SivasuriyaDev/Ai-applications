import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Server,
  Shield,
  ShieldAlert,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import type {
  ConnectionDiagnosticResult,
  ConnectivityLogEntry,
  ConnectivitySettings,
  DnsProtocol,
  DnsProviderHealth,
  DnsProviderId,
  FallbackConnectionResult,
  WebsiteHealthRecord,
} from '../connectivity/connectivityTypes';
import { getAndroidBridge, resolveNativePlayableUrl } from '../utils/androidBridge';

function resolveApiUrl(path: string): string {
  const baseUrl = getAndroidBridge()?.getBaseUrl?.() || '';
  return resolveNativePlayableUrl(path, baseUrl);
}

const FALLBACK_DEFAULT_SETTINGS: ConnectivitySettings = {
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

function formatTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function ConnectivityPanel() {
  const [settings, setSettings] = useState<ConnectivitySettings>(FALLBACK_DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [dnsHealth, setDnsHealth] = useState<DnsProviderHealth[]>([]);
  const [checkingDns, setCheckingDns] = useState(false);

  const [diagUrl, setDiagUrl] = useState('https://cloudflare-dns.com/');
  const [runningDiag, setRunningDiag] = useState(false);
  const [diagResult, setDiagResult] = useState<ConnectionDiagnosticResult | null>(null);
  const [fallbackResult, setFallbackResult] = useState<FallbackConnectionResult | null>(null);

  const [healthRecords, setHealthRecords] = useState<WebsiteHealthRecord[]>([]);
  const [checkingMonitor, setCheckingMonitor] = useState(false);
  const [newMonitorUrl, setNewMonitorUrl] = useState('');

  const [logs, setLogs] = useState<ConnectivityLogEntry[]>([]);
  const [webViewNotice, setWebViewNotice] = useState<{
    url: string;
    reason: string;
    message: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, mRes, lRes] = await Promise.all([
        fetch(resolveApiUrl('/api/connectivity/settings')),
        fetch(resolveApiUrl('/api/connectivity/health-monitor')),
        fetch(resolveApiUrl('/api/connectivity/logs?limit=30')),
      ]);
      if (sRes.ok) {
        const sJson = await sRes.json();
        if (sJson?.settings) setSettings(sJson.settings);
      }
      if (mRes.ok) {
        const mJson = await mRes.json();
        if (Array.isArray(mJson?.records)) setHealthRecords(mJson.records);
      }
      if (lRes.ok) {
        const lJson = await lRes.json();
        if (Array.isArray(lJson?.logs)) setLogs(lJson.logs);
      }
    } catch {
      // Keep graceful defaults when offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const w = window as unknown as {
      __mxOnWebViewNetworkError?: (url: string, reason: string, message: string) => void;
    };
    const prevHandler = w.__mxOnWebViewNetworkError;
    w.__mxOnWebViewNetworkError = (url: string, reason: string, message: string) => {
      setWebViewNotice({ url, reason, message });
      if (typeof prevHandler === 'function') prevHandler(url, reason, message);
    };
    return () => {
      w.__mxOnWebViewNetworkError = prevHandler;
    };
  }, [loadAll]);

  const persistSettings = useCallback(
    async (patch: Partial<ConnectivitySettings>, noticeText?: string) => {
      setSaving(true);
      setErrorMsg(null);
      setSaveNotice(null);
      try {
        const merged = { ...settings, ...patch };
        setSettings(merged);
        const res = await fetch(resolveApiUrl('/api/connectivity/settings'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok || !data?.ok) {
          setErrorMsg(data?.error || 'Could not update connectivity settings.');
          return;
        }
        if (data.settings) setSettings(data.settings);
        setSaveNotice(noticeText || 'Connectivity settings saved.');
      } catch {
        setErrorMsg('Failed to communicate with connectivity service.');
      } finally {
        setSaving(false);
      }
    },
    [settings]
  );

  const handleCheckDnsHealth = async () => {
    setCheckingDns(true);
    setErrorMsg(null);
    try {
      const proto = settings.dnsProtocol === 'dot' ? 'dot' : 'doh';
      const res = await fetch(resolveApiUrl(`/api/connectivity/dns/health?protocol=${proto}`));
      const data = await res.json();
      if (Array.isArray(data?.providers)) {
        setDnsHealth(data.providers);
      }
    } catch {
      setErrorMsg('Could not run DNS provider health check.');
    } finally {
      setCheckingDns(false);
    }
  };

  const handleRunDiagnostics = async () => {
    if (!diagUrl.trim()) return;
    setRunningDiag(true);
    setErrorMsg(null);
    try {
      const res = await fetch(resolveApiUrl('/api/connectivity/diagnose'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: diagUrl.trim(), useFallbackEngine: true }),
      });
      const data = await res.json();
      if (data?.diagnostic) setDiagResult(data.diagnostic);
      if (data?.fallback) setFallbackResult(data.fallback);
      if (!res.ok && data?.error) setErrorMsg(data.error);
      const lRes = await fetch(resolveApiUrl('/api/connectivity/logs?limit=30'));
      if (lRes.ok) {
        const lJson = await lRes.json();
        if (Array.isArray(lJson?.logs)) setLogs(lJson.logs);
      }
    } catch {
      setErrorMsg('Diagnostics request failed.');
    } finally {
      setRunningDiag(false);
    }
  };

  const handleRunHealthSweep = async () => {
    setCheckingMonitor(true);
    setErrorMsg(null);
    try {
      const res = await fetch(resolveApiUrl('/api/connectivity/health-monitor/check'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (Array.isArray(data?.records)) setHealthRecords(data.records);
      const lRes = await fetch(resolveApiUrl('/api/connectivity/logs?limit=30'));
      if (lRes.ok) {
        const lJson = await lRes.json();
        if (Array.isArray(lJson?.logs)) setLogs(lJson.logs);
      }
    } catch {
      setErrorMsg('Could not run website health sweep.');
    } finally {
      setCheckingMonitor(false);
    }
  };

  const handleMonitorTargetAction = async (action: 'add' | 'remove', targetUrl: string) => {
    if (!targetUrl.trim()) return;
    setErrorMsg(null);
    try {
      const res = await fetch(resolveApiUrl('/api/connectivity/health-monitor/targets'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, url: targetUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Invalid website URL.');
        return;
      }
      if (data.settings) setSettings(data.settings);
      if (Array.isArray(data.records)) setHealthRecords(data.records);
      if (action === 'add') setNewMonitorUrl('');
    } catch {
      setErrorMsg('Could not update monitored website list.');
    }
  };

  const handleClearLogs = async () => {
    try {
      const res = await fetch(resolveApiUrl('/api/connectivity/logs/clear'), {
        method: 'POST',
      });
      if (res.ok) setLogs([]);
    } catch {
      // ignore
    }
  };

  return (
    <section
      aria-label="Website Connectivity and ISP Block Detection Settings"
      className="space-y-6 rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6"
    >
      {/* Header + Master Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-white sm:text-base">
            <Wifi className="h-4 w-4 text-cyan-400 shrink-0" aria-hidden="true" />
            <span>Connectivity, DNS &amp; ISP Block Detection</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Configure DoH / DoT encrypted DNS, strict TLS verification, safe backend fetch, WebView hardening, and website health monitoring.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={settings.masterEnabled}
          disabled={loading || saving}
          onClick={() =>
            void persistSettings(
              { masterEnabled: !settings.masterEnabled },
              !settings.masterEnabled
                ? 'Connectivity Management System enabled.'
                : 'Connectivity Management System turned OFF.'
            )
          }
          className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-full px-4 text-xs font-bold transition-colors cursor-pointer ${
            settings.masterEnabled
              ? 'bg-emerald-400 text-slate-950'
              : 'border border-white/15 bg-white/[0.05] text-slate-300'
          }`}
        >
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          {settings.masterEnabled ? 'Master System ON' : 'Master System OFF'}
        </button>
      </div>

      {webViewNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold text-white">
                WebView Recovery Alert ({webViewNotice.reason})
              </div>
              <div className="mt-0.5 text-amber-200/90 break-words">{webViewNotice.message}</div>
            </div>
          </div>
          {webViewNotice.url && /^https?:\/\//i.test(webViewNotice.url) && (
            <button
              type="button"
              onClick={() => {
                const bridge = (
                  window as unknown as {
                    AndroidNativeBridge?: { openInExternalBrowserSafe?: (u: string) => boolean };
                  }
                ).AndroidNativeBridge;
                bridge?.openInExternalBrowserSafe?.(webViewNotice.url);
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-bold text-slate-950 cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Open in External Browser
            </button>
          )}
        </div>
      )}

      {(errorMsg || saveNotice) && (
        <div
          className={`rounded-2xl border px-4 py-2.5 text-xs font-medium ${
            errorMsg
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          {errorMsg || saveNotice}
        </div>
      )}

      {/* Admin Settings Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* DNS Provider & Protocol */}
        <div className="space-y-4 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Globe className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              DNS Resolution &amp; Fallback
            </div>
            <button
              type="button"
              onClick={() => void handleCheckDnsHealth()}
              disabled={checkingDns}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.1] cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${checkingDns ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {checkingDns ? 'Testing DNS...' : 'Test DNS Health'}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="conn-dns-provider"
                className="block text-[11px] font-medium text-slate-400"
              >
                Preferred DNS Provider
              </label>
              <select
                id="conn-dns-provider"
                value={settings.preferredDnsProvider}
                onChange={(e) => {
                  const provider = e.target.value as DnsProviderId;
                  const nextProto: DnsProtocol =
                    provider === 'system'
                      ? 'system'
                      : settings.dnsProtocol === 'system'
                        ? 'doh'
                        : settings.dnsProtocol;
                  void persistSettings({
                    preferredDnsProvider: provider,
                    dnsProtocol: nextProto,
                  });
                }}
                className="glass-input mt-1.5 h-10 w-full rounded-xl px-3 text-xs font-medium text-white focus:outline-none"
              >
                <option value="cloudflare" className="bg-[#0B0D13]">
                  Cloudflare (1.1.1.1)
                </option>
                <option value="google" className="bg-[#0B0D13]">
                  Google Public DNS (8.8.8.8)
                </option>
                <option value="quad9" className="bg-[#0B0D13]">
                  Quad9 Security (9.9.9.9)
                </option>
                <option value="adguard" className="bg-[#0B0D13]">
                  AdGuard DNS (94.140.14.14)
                </option>
                <option value="system" className="bg-[#0B0D13]">
                  System DNS (ISP Default)
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="conn-dns-protocol"
                className="block text-[11px] font-medium text-slate-400"
              >
                DNS Transport Mode
              </label>
              <select
                id="conn-dns-protocol"
                value={settings.dnsProtocol}
                disabled={settings.preferredDnsProvider === 'system'}
                onChange={(e) =>
                  void persistSettings({ dnsProtocol: e.target.value as DnsProtocol })
                }
                className="glass-input mt-1.5 h-10 w-full rounded-xl px-3 text-xs font-medium text-white focus:outline-none disabled:opacity-50"
              >
                <option value="doh" className="bg-[#0B0D13]">
                  DNS-over-HTTPS (DoH)
                </option>
                <option value="dot" className="bg-[#0B0D13]">
                  DNS-over-TLS (DoT :853)
                </option>
                <option value="system" className="bg-[#0B0D13]">
                  System Plain DNS
                </option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-black/25 px-3 py-2">
              <span className="text-xs font-medium text-slate-200">Auto DNS Fallback</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.dnsFallbackEnabled}
                onClick={() =>
                  void persistSettings({ dnsFallbackEnabled: !settings.dnsFallbackEnabled })
                }
                className={`rounded-full px-3 py-1 text-[11px] font-bold cursor-pointer ${
                  settings.dnsFallbackEnabled
                    ? 'bg-cyan-400 text-slate-950'
                    : 'border border-white/10 bg-white/[0.05] text-slate-400'
                }`}
              >
                {settings.dnsFallbackEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div>
              <select
                aria-label="Fallback DNS Provider"
                value={settings.dnsFallbackProvider}
                disabled={!settings.dnsFallbackEnabled}
                onChange={(e) =>
                  void persistSettings({ dnsFallbackProvider: e.target.value as DnsProviderId })
                }
                className="glass-input h-10 w-full rounded-xl px-3 text-xs font-medium text-white focus:outline-none disabled:opacity-50"
              >
                <option value="google" className="bg-[#0B0D13]">
                  Fallback: Google (8.8.8.8)
                </option>
                <option value="cloudflare" className="bg-[#0B0D13]">
                  Fallback: Cloudflare (1.1.1.1)
                </option>
                <option value="quad9" className="bg-[#0B0D13]">
                  Fallback: Quad9 (9.9.9.9)
                </option>
                <option value="adguard" className="bg-[#0B0D13]">
                  Fallback: AdGuard DNS
                </option>
              </select>
            </div>
          </div>

          {dnsHealth.length > 0 && (
            <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
              {dnsHealth.map((item) => (
                <div
                  key={item.providerId}
                  className="rounded-xl border border-white/[0.07] bg-black/30 p-2.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1 font-semibold text-white">
                    <span className="truncate">{item.providerId.toUpperCase()}</span>
                    {item.healthy ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    )}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-slate-400">
                    {item.healthy ? `${item.latencyMs} ms · ${item.protocol.toUpperCase()}` : 'Failed'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Timeouts, Backend Fetching, WebView & Fallback Source */}
        <div className="space-y-4 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Lock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            Fetching, Security &amp; Fallbacks
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label
                htmlFor="conn-timeout-ms"
                className="block text-[11px] font-medium text-slate-400"
              >
                Timeout (ms)
              </label>
              <input
                id="conn-timeout-ms"
                type="number"
                min={2000}
                max={30000}
                step={500}
                value={settings.connectionTimeoutMs}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    connectionTimeoutMs: Number(e.target.value) || 8000,
                  }))
                }
                className="glass-input mt-1 h-9 w-full rounded-xl px-2.5 font-mono text-xs text-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="conn-dns-timeout-ms"
                className="block text-[11px] font-medium text-slate-400"
              >
                DNS Wait (ms)
              </label>
              <input
                id="conn-dns-timeout-ms"
                type="number"
                min={1000}
                max={15000}
                step={500}
                value={settings.dnsTimeoutMs}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    dnsTimeoutMs: Number(e.target.value) || 4000,
                  }))
                }
                className="glass-input mt-1 h-9 w-full rounded-xl px-2.5 font-mono text-xs text-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="conn-retries"
                className="block text-[11px] font-medium text-slate-400"
              >
                Retries (0–5)
              </label>
              <input
                id="conn-retries"
                type="number"
                min={0}
                max={5}
                value={settings.retryCount}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    retryCount: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                  }))
                }
                className="glass-input mt-1 h-9 w-full rounded-xl px-2.5 font-mono text-xs text-white focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              role="switch"
              aria-checked={settings.backendFetchEnabled}
              onClick={() =>
                void persistSettings({ backendFetchEnabled: !settings.backendFetchEnabled })
              }
              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                settings.backendFetchEnabled
                  ? 'bg-emerald-400 text-slate-950'
                  : 'border border-white/10 bg-white/[0.04] text-slate-300'
              }`}
            >
              Backend Fetch: {settings.backendFetchEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.healthMonitorEnabled}
              onClick={() =>
                void persistSettings({ healthMonitorEnabled: !settings.healthMonitorEnabled })
              }
              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                settings.healthMonitorEnabled
                  ? 'bg-cyan-400 text-slate-950'
                  : 'border border-white/10 bg-white/[0.04] text-slate-300'
              }`}
            >
              Health Monitor: {settings.healthMonitorEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={settings.webViewDebugging}
              onClick={() =>
                void persistSettings({ webViewDebugging: !settings.webViewDebugging })
              }
              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer ${
                settings.webViewDebugging
                  ? 'bg-amber-400 text-slate-950'
                  : 'border border-white/10 bg-white/[0.04] text-slate-300'
              }`}
            >
              WebView Debug (Dev): {settings.webViewDebugging ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="basis-full sm:basis-auto sm:min-w-0 sm:flex-1">
              <label
                htmlFor="conn-fallback-url"
                className="block text-[11px] font-medium text-slate-400"
              >
                Configured Fallback Website URL
              </label>
              <input
                id="conn-fallback-url"
                type="url"
                value={settings.fallbackWebsiteUrl}
                onChange={(e) =>
                  setSettings((prev) => ({ ...prev, fallbackWebsiteUrl: e.target.value }))
                }
                placeholder="https://cloudflare-dns.com/"
                className="glass-input mt-1 h-9 w-full rounded-xl px-3 text-xs text-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="conn-monitor-interval"
                className="block text-[11px] font-medium text-slate-400"
              >
                Monitor Interval
              </label>
              <select
                id="conn-monitor-interval"
                value={settings.healthMonitorIntervalSec}
                onChange={(e) =>
                  void persistSettings({
                    healthMonitorIntervalSec: Number(e.target.value) || 180,
                  })
                }
                className="glass-input mt-1 h-9 rounded-xl px-2.5 text-xs text-white focus:outline-none"
              >
                <option value={60} className="bg-[#0B0D13]">
                  1 min
                </option>
                <option value={180} className="bg-[#0B0D13]">
                  3 min
                </option>
                <option value={300} className="bg-[#0B0D13]">
                  5 min
                </option>
                <option value={600} className="bg-[#0B0D13]">
                  10 min
                </option>
              </select>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void persistSettings({
                  connectionTimeoutMs: settings.connectionTimeoutMs,
                  dnsTimeoutMs: settings.dnsTimeoutMs,
                  retryCount: settings.retryCount,
                  fallbackWebsiteUrl: settings.fallbackWebsiteUrl,
                })
              }
              className="h-9 shrink-0 rounded-xl bg-white px-4 text-xs font-bold text-slate-950 hover:bg-slate-200 cursor-pointer"
            >
              Save
            </button>
          </div>
        </div>
      </div>

      {/* Live Diagnostics & 7-Step Fallback Engine Runner */}
      <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Activity className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          Connection Diagnostics &amp; 7-Step Fallback Engine
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            aria-label="Website URL to diagnose"
            value={diagUrl}
            onChange={(e) => setDiagUrl(e.target.value)}
            placeholder="https://example.com"
            className="glass-input h-10 min-w-0 flex-1 rounded-xl px-3 text-xs text-white focus:outline-none"
          />
          <button
            type="button"
            disabled={runningDiag}
            onClick={() => void handleRunDiagnostics()}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 text-xs font-bold text-slate-950 hover:bg-cyan-300 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${runningDiag ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {runningDiag ? 'Diagnosing...' : 'Diagnose & Run Fallback'}
          </button>
        </div>

        {diagResult && (
          <div className="space-y-3 rounded-xl border border-white/[0.08] bg-black/30 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-white">
                {diagResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
                )}
                <span>{diagResult.userMessage}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                {diagResult.responseTimeMs} ms · {diagResult.reason}
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-400">DNS Check</div>
                <div className="mt-1 font-medium text-white">
                  {diagResult.dns.ispDnsBlocked
                    ? 'ISP Block Recovered'
                    : diagResult.dns.status.toUpperCase()}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                  {diagResult.dns.providerUsed} ({diagResult.dns.protocolUsed})
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-400">
                  SSL / TLS Security
                </div>
                <div className="mt-1 font-medium text-white">
                  {diagResult.ssl.verified ? 'Verified Strict TLS' : 'Blocked / Unverified'}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                  {diagResult.ssl.protocol || diagResult.ssl.message}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-400">
                  Website Server
                </div>
                <div className="mt-1 font-medium text-white">
                  {diagResult.httpStatus ? `HTTP ${diagResult.httpStatus}` : diagResult.server.status}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                  {diagResult.server.message}
                </div>
              </div>
            </div>

            {fallbackResult && fallbackResult.steps.length > 0 && (
              <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                <div className="text-[11px] font-semibold text-slate-300">
                  Fallback Engine Execution Trace
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {fallbackResult.steps.map((st) => (
                    <div
                      key={`${st.step}-${st.name}`}
                      className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-slate-400">{st.step}. </span>
                        <span className="font-semibold text-slate-200">{st.name}</span>
                        <div className="truncate text-[10px] text-slate-400">{st.detail}</div>
                      </div>
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          st.status === 'passed'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : st.status === 'skipped'
                              ? 'bg-slate-500/20 text-slate-300'
                              : 'bg-rose-500/20 text-rose-300'
                        }`}
                      >
                        {st.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Website Health Monitor */}
      <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Server className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Website Health Monitor
          </div>

          <button
            type="button"
            disabled={checkingMonitor}
            onClick={() => void handleRunHealthSweep()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-emerald-300 cursor-pointer"
          >
            <RefreshCw
              className={`h-3 w-3 ${checkingMonitor ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {checkingMonitor ? 'Checking...' : 'Check All Now'}
          </button>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="url"
            aria-label="Add website to monitor"
            value={newMonitorUrl}
            onChange={(e) => setNewMonitorUrl(e.target.value)}
            placeholder="https://example.com"
            className="glass-input h-9 min-w-0 flex-1 rounded-xl px-3 text-xs text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleMonitorTargetAction('add', newMonitorUrl)}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Monitor Target
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-slate-400">
                <th className="py-2 pr-3">Website</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">DNS</th>
                <th className="py-2 pr-3">SSL</th>
                <th className="py-2 pr-3">Server</th>
                <th className="py-2 pr-3">Latency</th>
                <th className="py-2 pr-3">Last OK / Fail</th>
                <th className="py-2 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {healthRecords.map((rec) => (
                <tr key={rec.url} className="text-slate-200">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">{rec.hostname}</div>
                    {rec.errorMessage && (
                      <div className="max-w-[240px] truncate text-[10px] text-rose-300">
                        {rec.errorMessage}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        rec.status === 'healthy'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : rec.status === 'degraded'
                            ? 'bg-amber-500/20 text-amber-300'
                            : rec.status === 'down'
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-slate-500/20 text-slate-300'
                      }`}
                    >
                      {rec.status}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] uppercase">{rec.dnsStatus}</td>
                  <td className="py-2.5 pr-3 font-mono text-[11px] uppercase">{rec.sslStatus}</td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    {rec.httpStatus ? `HTTP ${rec.httpStatus}` : rec.serverStatus.toUpperCase()}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    {rec.responseTimeMs > 0 ? `${rec.responseTimeMs} ms` : '—'}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[10px] text-slate-400">
                    <div>OK: {formatTime(rec.lastSuccessAt)}</div>
                    <div>Fail: {formatTime(rec.lastFailureAt)}</div>
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      aria-label={`Remove ${rec.hostname} from health monitor`}
                      onClick={() => void handleMonitorTargetAction('remove', rec.url)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {healthRecords.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-4 text-center text-xs text-slate-500">
                    No websites configured for monitoring.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Redacted Event Logs */}
      <div className="space-y-2.5 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Recent Connectivity Logs ({logs.length})
          </span>
          {logs.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearLogs()}
              className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
            >
              Clear Logs
            </button>
          )}
        </div>

        <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
          {logs.slice(0, 12).map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-black/25 px-3 py-1.5 text-[11px]"
            >
              <div className="min-w-0 flex-1">
                <span className="font-mono text-[10px] text-slate-400">
                  [{formatTime(entry.timestamp)}] [{entry.category}]
                </span>{' '}
                <span className="text-slate-200">{entry.message}</span>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-slate-400">
                {entry.reason}
              </span>
            </div>
          ))}
          {logs.length === 0 && (
            <p className="text-xs text-slate-500">
              No connectivity events logged yet. Run diagnostics or a health check to view activity.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
