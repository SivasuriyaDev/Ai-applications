import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Globe,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sliders,
  Trash2,
} from 'lucide-react';
import { getAndroidBridge, resolveNativePlayableUrl } from '../utils/androidBridge';

type MirrorSourceKey = 'tamilmv' | 'tamilblasters' | 'netmirror' | 'moviesda' | 'isaidub' | 'kuttymovies';

interface MirrorStatusItem {
  source: MirrorSourceKey;
  origin: string;
  defaultOrigin: string;
  discoveredAt: number;
  verifiedAt: number;
  via: string;
  candidatesCount: number;
  configured: boolean;
}

interface ScraperSourceEntry {
  name?: string;
  url: string;
  itemSelector?: string;
  titleSelector?: string;
  linkSelector?: string;
  thumbnailSelector?: string;
}

interface ScraperConfigPayload {
  name: string;
  timeoutMs: number;
  maxRetries: number;
  userAgent: string;
  defaultReferer: string;
  sources: ScraperSourceEntry[];
  detail: {
    qualityLinkSelector: string;
    fallbackVideoSelector: string;
  };
  validation: {
    allowedExtensions: string[];
    checkContentType: boolean;
  };
}

const MIRROR_LABELS: Record<MirrorSourceKey, { label: string; role: string }> = {
  tamilmv: { label: '1TamilMV', role: 'Movies & Torrents / Direct Links' },
  tamilblasters: { label: '1TamilBlasters', role: 'Movies & Dual-Audio Releases' },
  netmirror: { label: 'NetMirror', role: 'Direct OTT & Multi-Quality Streams' },
  moviesda: { label: 'Moviesda', role: 'Tamil Movies & Tamil Web Series' },
  isaidub: { label: 'isaiDub', role: 'Tamil Dubbed Movies & Series' },
  kuttymovies: { label: 'KuttyMovies', role: 'Tamil, Dubbed & English HD Direct MP4' },
};

const CLEAN_DEFAULT_CONFIG: ScraperConfigPayload = {
  name: 'MX Studio Media Scraper',
  timeoutMs: 15000,
  maxRetries: 3,
  userAgent: '',
  defaultReferer: '',
  sources: [],
  detail: {
    qualityLinkSelector: '',
    fallbackVideoSelector: '',
  },
  validation: {
    allowedExtensions: ['.mp4', '.mkv', '.webm', '.mov', '.ts', '.m4v', '.avi', '.m3u8'],
    checkContentType: false,
  },
};

function resolveApiUrl(path: string): string {
  const baseUrl = getAndroidBridge()?.getBaseUrl?.() || '';
  return resolveNativePlayableUrl(path, baseUrl);
}

export function ScraperConfigPanel() {
  const [config, setConfig] = useState<ScraperConfigPayload>(CLEAN_DEFAULT_CONFIG);
  const [extensionsDraft, setExtensionsDraft] = useState(
    CLEAN_DEFAULT_CONFIG.validation.allowedExtensions.join(', ')
  );
  const [mirrors, setMirrors] = useState<MirrorStatusItem[]>([]);
  const [mirrorInputs, setMirrorInputs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [busySource, setBusySource] = useState<string | null>(null);
  const [discoveringAll, setDiscoveringAll] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [newItemSelector, setNewItemSelector] = useState('');
  const [newTitleSelector, setNewTitleSelector] = useState('');
  const [newLinkSelector, setNewLinkSelector] = useState('');
  const [newThumbSelector, setNewThumbSelector] = useState('');

  const syncMirrorsState = useCallback((list: MirrorStatusItem[]) => {
    setMirrors(list);
    const nextInputs: Record<string, string> = {};
    for (const item of list) {
      nextInputs[item.source] = item.configured ? item.origin : '';
    }
    setMirrorInputs(nextInputs);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, mirRes] = await Promise.all([
        fetch(resolveApiUrl('/api/scraper/config')),
        fetch(resolveApiUrl('/api/movies/mirrors')),
      ]);
      if (cfgRes.ok) {
        const cfgData = (await cfgRes.json()) as Partial<ScraperConfigPayload>;
        const merged: ScraperConfigPayload = {
          name: cfgData.name || CLEAN_DEFAULT_CONFIG.name,
          timeoutMs: Number(cfgData.timeoutMs) || 15000,
          maxRetries: Number.isFinite(Number(cfgData.maxRetries)) ? Number(cfgData.maxRetries) : 3,
          userAgent: cfgData.userAgent || '',
          defaultReferer: cfgData.defaultReferer || '',
          sources: Array.isArray(cfgData.sources) ? cfgData.sources : [],
          detail: {
            qualityLinkSelector: cfgData.detail?.qualityLinkSelector || '',
            fallbackVideoSelector: cfgData.detail?.fallbackVideoSelector || '',
          },
          validation: {
            allowedExtensions: Array.isArray(cfgData.validation?.allowedExtensions)
              ? cfgData.validation!.allowedExtensions
              : CLEAN_DEFAULT_CONFIG.validation.allowedExtensions,
            checkContentType: Boolean(cfgData.validation?.checkContentType),
          },
        };
        setConfig(merged);
        setExtensionsDraft(merged.validation.allowedExtensions.join(', '));
      }
      if (mirRes.ok) {
        const mirData = await mirRes.json();
        if (Array.isArray(mirData?.mirrors)) {
          syncMirrorsState(mirData.mirrors as MirrorStatusItem[]);
        }
      }
    } catch {
      // Keep graceful defaults when server unreachable
    } finally {
      setLoading(false);
    }
  }, [syncMirrorsState]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (overrideConfig?: ScraperConfigPayload) => {
    setSavingConfig(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const targetCfg = overrideConfig || config;
      const parsedExts = extensionsDraft
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^\.[a-z0-9]{1,8}$/.test(s));

      const payload: ScraperConfigPayload = {
        ...targetCfg,
        validation: {
          ...targetCfg.validation,
          allowedExtensions:
            parsedExts.length > 0 ? parsedExts : CLEAN_DEFAULT_CONFIG.validation.allowedExtensions,
        },
      };

      const res = await fetch(resolveApiUrl('/api/scraper/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Could not save scraper configuration.');
        return;
      }
      if (data.config) {
        setConfig(data.config as ScraperConfigPayload);
        setExtensionsDraft(
          (data.config as ScraperConfigPayload).validation.allowedExtensions.join(', ')
        );
      }
      setNotice('Scraper configuration saved.');
    } catch {
      setErrorMsg('Failed to reach scraper configuration service.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddSource = async () => {
    const trimmedUrl = newSourceUrl.trim();
    if (!trimmedUrl) {
      setErrorMsg('Enter a valid HTTPS URL for the new scraper source.');
      return;
    }
    const nextEntry: ScraperSourceEntry = {
      name: newSourceName.trim() || 'Custom Source',
      url: trimmedUrl,
      ...(newItemSelector.trim() ? { itemSelector: newItemSelector.trim() } : {}),
      ...(newTitleSelector.trim() ? { titleSelector: newTitleSelector.trim() } : {}),
      ...(newLinkSelector.trim() ? { linkSelector: newLinkSelector.trim() } : {}),
      ...(newThumbSelector.trim() ? { thumbnailSelector: newThumbSelector.trim() } : {}),
    };
    const nextCfg: ScraperConfigPayload = {
      ...config,
      sources: [...config.sources, nextEntry],
    };
    setConfig(nextCfg);
    setNewSourceName('');
    setNewSourceUrl('');
    setNewItemSelector('');
    setNewTitleSelector('');
    setNewLinkSelector('');
    setNewThumbSelector('');
    await handleSaveConfig(nextCfg);
  };

  const handleRemoveSource = async (idx: number) => {
    const nextCfg: ScraperConfigPayload = {
      ...config,
      sources: config.sources.filter((_, i) => i !== idx),
    };
    setConfig(nextCfg);
    await handleSaveConfig(nextCfg);
  };

  const handleSaveMirror = async (source: MirrorSourceKey, clear = false) => {
    setBusySource(source);
    setErrorMsg(null);
    setNotice(null);
    try {
      const origin = clear ? '' : (mirrorInputs[source] || '').trim();
      const res = await fetch(resolveApiUrl('/api/movies/mirrors/configure'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, origin, clear: clear || !origin }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || `Failed to update ${MIRROR_LABELS[source].label} mirror.`);
        return;
      }
      if (Array.isArray(data.mirrors)) {
        syncMirrorsState(data.mirrors as MirrorStatusItem[]);
      }
      setNotice(
        clear || !origin
          ? `${MIRROR_LABELS[source].label} mirror cleared.`
          : `${MIRROR_LABELS[source].label} configured to ${data.savedOrigin || origin}.`
      );
    } catch {
      setErrorMsg(`Failed to update ${MIRROR_LABELS[source].label} mirror.`);
    } finally {
      setBusySource(null);
    }
  };

  const handleDiscoverMirror = async (source?: MirrorSourceKey) => {
    if (source) setBusySource(source);
    else setDiscoveringAll(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch(resolveApiUrl('/api/movies/mirrors/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(source ? { source } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Auto-discovery could not probe scraper domains.');
        return;
      }
      if (Array.isArray(data.mirrors)) {
        syncMirrorsState(data.mirrors as MirrorStatusItem[]);
      }
      setNotice(
        source
          ? `Discovered active mirror for ${MIRROR_LABELS[source].label}.`
          : 'Auto-discovery sweep completed for all movie scrapers.'
      );
    } catch {
      setErrorMsg('Mirror auto-discovery request failed.');
    } finally {
      setBusySource(null);
      setDiscoveringAll(false);
    }
  };

  const handleResetAll = async () => {
    if (!confirmResetAll) {
      setConfirmResetAll(true);
      return;
    }
    setResettingAll(true);
    setConfirmResetAll(false);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch(resolveApiUrl('/api/scraper/reset-all'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Could not reset scraper configurations.');
        return;
      }
      const nextCfg = (data.config as ScraperConfigPayload) || CLEAN_DEFAULT_CONFIG;
      setConfig(nextCfg);
      setExtensionsDraft(nextCfg.validation.allowedExtensions.join(', '));
      if (Array.isArray(data.mirrors)) {
        syncMirrorsState(data.mirrors as MirrorStatusItem[]);
      }
      setNotice('All scraper configurations and mirror caches reset. Ready to configure from scratch.');
    } catch {
      setErrorMsg('Failed to reset scraper configurations.');
    } finally {
      setResettingAll(false);
    }
  };

  const configuredMirrorCount = mirrors.filter((m) => m.configured).length;

  return (
    <section className="space-y-6 rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
            <Database className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Scraper Configuration &amp; Mirror Setup</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            All scraper engines remain active. Configure mirror domains, scraping sources, CSS selectors, and request headers from scratch or reset everything back to zero.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={discoveringAll || loading}
            onClick={() => void handleDiscoverMirror()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/12 px-3.5 text-xs font-semibold text-cyan-300 transition-colors hover:bg-cyan-400/20 disabled:opacity-50 cursor-pointer"
          >
            <Search className={`h-3.5 w-3.5 ${discoveringAll ? 'animate-spin' : ''}`} aria-hidden="true" />
            {discoveringAll ? 'Probing...' : 'Auto-Discover Mirrors'}
          </button>

          {confirmResetAll ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={resettingAll}
                onClick={() => void handleResetAll()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-rose-500 px-3.5 text-xs font-bold text-white transition-colors hover:bg-rose-400 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {resettingAll ? 'Resetting...' : 'Confirm Reset All'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetAll(false)}
                className="inline-flex min-h-[38px] items-center rounded-full border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={resettingAll || loading}
              onClick={() => setConfirmResetAll(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/12 px-3.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset All Configs
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* 1. Built-In Site Scrapers (Mirrors) */}
      <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Globe className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            <span>Movie Scraper Mirror Domains ({configuredMirrorCount}/{mirrors.length || 6} configured)</span>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            {configuredMirrorCount === 0
              ? 'Clean Reset State · Enter custom URLs or Auto-Discover'
              : 'Active mirror overrides saved'}
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {mirrors.map((item) => {
            const meta = MIRROR_LABELS[item.source] || { label: item.source, role: 'Scraper' };
            const isBusy = busySource === item.source;
            return (
              <div
                key={item.source}
                className="space-y-2.5 rounded-2xl border border-white/[0.07] bg-[#07090E] p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white">{meta.label}</div>
                    <div className="text-[11px] text-slate-500">{meta.role}</div>
                  </div>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      item.configured
                        ? 'border border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                        : 'border border-amber-400/25 bg-amber-400/10 text-amber-300'
                    }`}
                  >
                    {item.configured ? `Configured · ${item.via}` : 'Unconfigured'}
                  </span>
                </div>

                <input
                  type="url"
                  value={mirrorInputs[item.source] ?? ''}
                  onChange={(e) =>
                    setMirrorInputs((prev) => ({ ...prev, [item.source]: e.target.value }))
                  }
                  placeholder={`Default: ${item.defaultOrigin}`}
                  aria-label={`${meta.label} mirror URL`}
                  className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
                />

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleSaveMirror(item.source, false)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-bold text-slate-950 hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="h-3 w-3" aria-hidden="true" />
                    Save
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDiscoverMirror(item.source)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-[11px] font-medium text-cyan-300 hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Probe
                  </button>
                  {item.configured && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveMirror(item.source, true)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      Clear
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Modular Scraper General & Selector Configuration */}
      <div className="space-y-4 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Sliders className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
            <span>Modular Scraper Rules &amp; Sources ({config.sources.length} sources)</span>
          </div>
          <button
            type="button"
            disabled={savingConfig || loading}
            onClick={() => void handleSaveConfig()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            {savingConfig ? 'Saving...' : 'Save Rules'}
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Profile Name</span>
            <input
              type="text"
              value={config.name}
              onChange={(e) => setConfig((c) => ({ ...c, name: e.target.value }))}
              className="glass-input h-9 w-full rounded-xl px-3 text-xs text-white focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Timeout (ms)</span>
            <input
              type="number"
              min={2000}
              max={60000}
              step={500}
              value={config.timeoutMs}
              onChange={(e) =>
                setConfig((c) => ({ ...c, timeoutMs: Number(e.target.value) || 15000 }))
              }
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Max Retries</span>
            <input
              type="number"
              min={0}
              max={5}
              value={config.maxRetries}
              onChange={(e) =>
                setConfig((c) => ({ ...c, maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) }))
              }
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Default Referer</span>
            <input
              type="url"
              value={config.defaultReferer}
              placeholder="https://..."
              onChange={(e) => setConfig((c) => ({ ...c, defaultReferer: e.target.value }))}
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Custom User-Agent (optional — auto browser profile if blank)</span>
            <input
              type="text"
              value={config.userAgent}
              placeholder="Auto-rotating stealth browser profile"
              onChange={(e) => setConfig((c) => ({ ...c, userAgent: e.target.value }))}
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Allowed Video Extensions (comma-separated)</span>
            <input
              type="text"
              value={extensionsDraft}
              onChange={(e) => setExtensionsDraft(e.target.value)}
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white focus:outline-none"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Detail Quality Link CSS Selector</span>
            <input
              type="text"
              value={config.detail.qualityLinkSelector}
              placeholder="e.g. a[href$='.mp4'], a[href*='magnet:']"
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  detail: { ...c.detail, qualityLinkSelector: e.target.value },
                }))
              }
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
          </label>
          <label className="space-y-1 text-[11px] font-medium text-slate-300">
            <span>Fallback Video CSS Selector</span>
            <input
              type="text"
              value={config.detail.fallbackVideoSelector}
              placeholder="e.g. video source, a[href$='.mkv']"
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  detail: { ...c.detail, fallbackVideoSelector: e.target.value },
                }))
              }
              className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
          </label>
        </div>

        {/* Custom Sources */}
        <div className="space-y-2.5 border-t border-white/[0.07] pt-3">
          <div className="text-[11px] font-semibold text-slate-200">
            Configured Custom Listing Sources
          </div>
          {config.sources.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-[#07090E] px-3.5 py-3 text-xs text-slate-400">
              No custom scraper sources configured yet. Add a source URL &amp; CSS selectors below to start configuring from scratch.
            </div>
          ) : (
            <div className="space-y-2">
              {config.sources.map((src, idx) => (
                <div
                  key={`${src.url}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#07090E] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-white">
                      {src.name || 'Custom Source'}
                    </div>
                    <div className="truncate font-mono text-[11px] text-cyan-300">{src.url}</div>
                    {(src.itemSelector || src.linkSelector) && (
                      <div className="truncate font-mono text-[10px] text-slate-500">
                        {src.itemSelector || '*'} → {src.linkSelector || 'a'}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemoveSource(idx)}
                    aria-label={`Remove ${src.name || src.url}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Add New Source Form */}
          <div className="grid gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-3">
            <input
              type="text"
              value={newSourceName}
              onChange={(e) => setNewSourceName(e.target.value)}
              placeholder="Source Name (e.g. TamilMV)"
              className="glass-input h-9 rounded-xl px-3 text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <input
              type="url"
              value={newSourceUrl}
              onChange={(e) => setNewSourceUrl(e.target.value)}
              placeholder="Source URL (https://...)"
              className="glass-input h-9 rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <input
              type="text"
              value={newItemSelector}
              onChange={(e) => setNewItemSelector(e.target.value)}
              placeholder="Item Selector (optional)"
              className="glass-input h-9 rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <input
              type="text"
              value={newTitleSelector}
              onChange={(e) => setNewTitleSelector(e.target.value)}
              placeholder="Title Selector (optional)"
              className="glass-input h-9 rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <input
              type="text"
              value={newLinkSelector}
              onChange={(e) => setNewLinkSelector(e.target.value)}
              placeholder="Link Selector (optional)"
              className="glass-input h-9 rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={newThumbSelector}
                onChange={(e) => setNewThumbSelector(e.target.value)}
                placeholder="Thumbnail Selector (optional)"
                className="glass-input h-9 min-w-0 flex-1 rounded-xl px-3 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleAddSource()}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-emerald-400 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-300 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
