import express, { type Express } from 'express';
import { sanitizeErrorMessage } from '../utils/ssrfGuard.ts';
import { checkAllDnsProvidersHealth } from './dnsManager.ts';
import { fetchWebsiteViaBackend } from './connectivityFetcher.ts';
import { diagnoseWebsiteConnection, executeFallbackConnection } from './fallbackEngine.ts';
import {
  appendConnectivityLog,
  clearConnectivityLogs,
  getConnectivityLogs,
  getConnectivitySettings,
  isValidPublicExternalUrl,
  updateConnectivitySettings,
} from './connectivityStore.ts';
import {
  getHealthMonitorSnapshot,
  runHealthMonitorSweep,
  syncWebsiteHealthMonitorScheduler,
} from './healthMonitor.ts';

function getClientKey(req: express.Request): string {
  return (req.ip || req.socket.remoteAddress || 'local').slice(0, 64);
}

const routeBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimitConnectivity(maxReq: number, windowMs = 60_000): express.RequestHandler {
  return (req, res, next) => {
    const key = `${req.path}:${getClientKey(req)}`;
    const now = Date.now();
    const cur = routeBuckets.get(key);
    if (!cur || cur.resetAt <= now) {
      if (routeBuckets.size >= 500) routeBuckets.clear();
      routeBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (cur.count >= maxReq) {
      res.status(429).json({
        ok: false,
        error: 'Too many connectivity requests. Please wait a moment.',
      });
      return;
    }
    cur.count += 1;
    next();
  };
}

export function registerConnectivityRoutes(app: Express): void {
  // Start background monitor according to persisted config (respects low-interval & disabled states)
  syncWebsiteHealthMonitorScheduler();

  app.get('/api/connectivity/settings', rateLimitConnectivity(60), (_req, res) => {
    res.json({ ok: true, settings: getConnectivitySettings() });
  });

  app.post('/api/connectivity/settings', rateLimitConnectivity(30), (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (
        typeof body.fallbackWebsiteUrl === 'string' &&
        body.fallbackWebsiteUrl.trim() !== '' &&
        !isValidPublicExternalUrl(body.fallbackWebsiteUrl)
      ) {
        res.status(400).json({
          ok: false,
          error: 'Fallback website URL must be a valid public http:// or https:// address.',
        });
        return;
      }
      const next = updateConnectivitySettings(body);
      syncWebsiteHealthMonitorScheduler();
      res.json({ ok: true, settings: next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Invalid connectivity settings payload.'),
      });
    }
  });

  app.get('/api/connectivity/dns/health', rateLimitConnectivity(20), async (req, res) => {
    try {
      const settings = getConnectivitySettings();
      const proto = req.query.protocol === 'dot' ? 'dot' : 'doh';
      const providers = await checkAllDnsProvidersHealth(proto, settings.dnsTimeoutMs);
      res.json({ ok: true, protocol: proto, providers });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'DNS health check failed.'),
      });
    }
  });

  app.post('/api/connectivity/diagnose', rateLimitConnectivity(30), async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const useFallbackEngine = req.body?.useFallbackEngine !== false;
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'Enter a website URL to diagnose.' });
      return;
    }

    const settings = getConnectivitySettings();
    try {
      const diagnostic = await diagnoseWebsiteConnection(rawUrl, settings);
      const fallback = useFallbackEngine
        ? await executeFallbackConnection(rawUrl, settings)
        : undefined;
      res.json({ ok: diagnostic.ok || Boolean(fallback?.ok), diagnostic, fallback });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Diagnostics failed.'),
      });
    }
  });

  app.post('/api/connectivity/fetch', rateLimitConnectivity(30), async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const allowCookies = req.body?.allowCookies === true;
    const useFallback = req.body?.useFallback !== false;
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'Enter a website URL to fetch.' });
      return;
    }

    const settings = getConnectivitySettings();
    if (!settings.masterEnabled || !settings.backendFetchEnabled) {
      res.status(403).json({
        ok: false,
        error: !settings.masterEnabled
          ? 'Connectivity management system is turned OFF.'
          : 'Backend website fetching is disabled in Admin Settings.',
      });
      return;
    }

    if (useFallback) {
      const fallback = await executeFallbackConnection(rawUrl, settings);
      res.status(fallback.ok ? 200 : 502).json({
        ok: fallback.ok,
        fallback,
        fetchResult: fallback.fetchResult,
        error: fallback.ok ? undefined : fallback.userMessage,
      });
      return;
    }

    const result = await fetchWebsiteViaBackend(rawUrl, settings, { allowCookies });
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.get('/api/connectivity/health-monitor', rateLimitConnectivity(60), (_req, res) => {
    res.json({
      ok: true,
      enabled: getConnectivitySettings().healthMonitorEnabled,
      records: getHealthMonitorSnapshot(),
    });
  });

  app.post('/api/connectivity/health-monitor/check', rateLimitConnectivity(20), async (req, res) => {
    try {
      const targetUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : undefined;
      if (targetUrl && !isValidPublicExternalUrl(targetUrl)) {
        res.status(400).json({ ok: false, error: 'Enter a valid public http(s) URL.' });
        return;
      }
      const checked = await runHealthMonitorSweep(targetUrl);
      res.json({
        ok: true,
        checked,
        records: getHealthMonitorSnapshot(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Health check failed.'),
      });
    }
  });

  app.post('/api/connectivity/health-monitor/targets', rateLimitConnectivity(30), (req, res) => {
    const action = req.body?.action === 'remove' ? 'remove' : 'add';
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl || !isValidPublicExternalUrl(rawUrl)) {
      res.status(400).json({ ok: false, error: 'Enter a valid public http:// or https:// URL.' });
      return;
    }

    const current = getConnectivitySettings();
    const list =
      action === 'remove'
        ? current.monitoredWebsites.filter((u) => u !== rawUrl)
        : current.monitoredWebsites.includes(rawUrl)
          ? current.monitoredWebsites
          : [...current.monitoredWebsites, rawUrl];

    const updated = updateConnectivitySettings({ monitoredWebsites: list });
    res.json({
      ok: true,
      settings: updated,
      records: getHealthMonitorSnapshot(),
    });
  });

  app.get('/api/connectivity/logs', rateLimitConnectivity(60), (req, res) => {
    const limit = Number(req.query.limit) || 50;
    res.json({ ok: true, logs: getConnectivityLogs(limit) });
  });

  app.post('/api/connectivity/logs/clear', rateLimitConnectivity(20), (_req, res) => {
    clearConnectivityLogs();
    res.json({ ok: true, logs: [] });
  });

  app.post('/api/connectivity/webview-event', rateLimitConnectivity(45), (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason : 'webview_incompat';
    const message =
      typeof req.body?.message === 'string'
        ? req.body.message
        : 'WebView encountered a page loading error.';

    const entry = appendConnectivityLog({
      level: reason === 'ssl_error' ? 'error' : 'warn',
      category: 'webview',
      target: url,
      reason:
        reason === 'ssl_error' ||
        reason === 'timeout' ||
        reason === 'http_error' ||
        reason === 'network_unavailable' ||
        reason === 'dns_error'
          ? reason
          : 'webview_incompat',
      message,
    });
    res.json({ ok: true, log: entry });
  });
}
