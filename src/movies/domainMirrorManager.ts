import * as cheerio from 'cheerio';
import { readJsonFile, writeJsonFile } from '../utils/jsonStore.ts';
import { assertSafeExternalUrlWithDns } from '../utils/ssrfGuard.ts';
import { buildStealthHeaders, pickBrowserProfile, throttledFetch } from '../utils/stealthHttpClient.ts';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import type { HopFetcher, MockableFetchResponse } from './tamilMvDirectResolver.ts';

export type MovieMirrorSource =
  | 'tamilmv'
  | 'tamilblasters'
  | 'netmirror'
  | 'moviesda'
  | 'isaidub'
  | 'kuttymovies';

export interface ActiveMirrorRecord {
  source: MovieMirrorSource;
  origin: string;
  discoveredAt: number;
  verifiedAt: number;
  via: 'seed' | 'redirect' | 'html' | 'probe' | 'manual';
}

export interface MirrorProbeOptions {
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
  timeoutMs?: number;
  forceProbe?: boolean;
  persist?: boolean;
}

const MIRRORS_JSON_FILE = 'active-mirrors.json';
const MIRROR_REFRESH_TTL_MS = 30 * 60 * 1000;
const MIRROR_PROBE_COOLDOWN_MS = 90 * 1000;
const FAILED_ORIGIN_COOLDOWN_MS = 3 * 60 * 1000;
const MAX_PROBE_HTML_BYTES = 350_000;

interface SourceConfig {
  defaultOrigin: string;
  hostRegex: RegExp;
  probePaths: string[];
  validHtmlRegex: RegExp;
  buildCandidates: (currentOrigin?: string) => string[];
}

const TAMILMV_TLDS = [
  'de',
  'pizza',
  'fi',
  'io',
  'yt',
  'fans',
  'nl',
  'vet',
  'cz',
  'wtf',
  'org',
  'ink',
  'cfd',
  'lol',
  'club',
  'icu',
  'biz',
  'net',
];

const TAMILBLASTERS_TLDS = [
  'store',
  'shop',
  'love',
  'art',
  'dad',
  'click',
  'bond',
  'cam',
  'lol',
  'top',
  'fans',
  'ink',
  'lat',
  'pm',
  'cx',
  'pro',
  'sbs',
  'ws',
  'org',
];

const NETMIRROR_TLDS = [
  'film',
  'movie',
  'app',
  'live',
  'tv',
  'cc',
  'me',
  'one',
  'gg',
  'to',
  'org',
  'net',
  'ink',
  'ws',
  'pro',
];

const INVALID_PAGE_MARKERS =
  /(?:<title>\s*(?:just a moment|attention required|404 not found|403 forbidden|domain for sale|suspended domain|account suspended)\b|buy this domain|this domain is parked|godaddy\.com\/domainsearch|sedoparking|afternic)/i;

const SOURCE_CONFIGS: Record<MovieMirrorSource, SourceConfig> = {
  tamilmv: {
    defaultOrigin: 'https://www.1tamilmv.de',
    hostRegex: /^(?:www\.)?1tamilmv\.[a-z]{2,10}$/i,
    probePaths: ['/'],
    validHtmlRegex: /\/forums\/topic\/|cTopicList|ipsLayout_content|1tamilmv/i,
    buildCandidates: (current) => {
      const list = [
        ...(current ? [current] : []),
        ...TAMILMV_TLDS.map((tld) => `https://www.1tamilmv.${tld}`),
      ];
      return Array.from(new Set(list));
    },
  },
  tamilblasters: {
    defaultOrigin: 'https://www.tamilblasters.store',
    hostRegex: /^(?:www\.)?1?tamilblasters\.[a-z]{2,10}$/i,
    probePaths: ['/', '/wp-json/wp/v2/posts?per_page=1&_fields=link'],
    validHtmlRegex:
      /<article\b[^>]*class=["'][^"']*post-card|class=["']post-card-image["']|"guid"\s*:\s*\{\s*"rendered"|"link"\s*:\s*"https?:\/\/[^"]*1?tamilblasters\.[a-z]{2,10}\/[^"]+"|wp-content\/themes\//i,
    buildCandidates: (current) => {
      const list = [
        ...(current ? [current] : []),
        'https://www.tamilblasters.store',
        ...TAMILBLASTERS_TLDS.map((tld) => `https://www.1tamilblasters.${tld}`),
      ];
      return Array.from(new Set(list));
    },
  },
  netmirror: {
    defaultOrigin: 'https://netmirror.film',
    hostRegex: /^(?:www\.)?netmirror\.[a-z]{2,10}$/i,
    probePaths: ['/browse/tamil-movies/', '/'],
    validHtmlRegex: /\/watch\/|js-card|data-dp=|netmirror/i,
    buildCandidates: (current) => {
      const list = [
        ...(current ? [current] : []),
        ...NETMIRROR_TLDS.map((tld) => `https://netmirror.${tld}`),
      ];
      return Array.from(new Set(list));
    },
  },
  moviesda: {
    defaultOrigin: 'https://moviesda37.com',
    hostRegex: /^(?:www\.)?moviesda(?:movies|hd|web|tv|\d*)\.[a-z0-9-]{2,10}$/i,
    probePaths: ['/tamil-web-series-download/', '/'],
    validHtmlRegex: /tamil-web-series|tamil-\d{4}-movies|\/download\/|class=["']f["']|moviesda/i,
    buildCandidates: (current) => {
      const out: string[] = [];
      if (current) out.push(current);
      const numMatch = /moviesda(\d+)\.([a-z0-9-]+)/i.exec(current || 'moviesda37.com');
      const curNum = numMatch ? Number(numMatch[1]) : 37;
      const curTld = numMatch?.[2] || 'com';
      // Try sequential numbers forward & backward around the active number (e.g. 37 -> 38..45, 36..35)
      out.push(`https://moviesda${curNum}.${curTld}`);
      for (let delta = 1; delta <= 7; delta++) {
        out.push(`https://moviesda${curNum + delta}.${curTld}`);
        if (curTld !== 'com') out.push(`https://moviesda${curNum + delta}.com`);
      }
      for (let delta = 1; delta <= 2; delta++) {
        if (curNum - delta > 0) {
          out.push(`https://moviesda${curNum - delta}.${curTld}`);
        }
      }
      for (const fallback of [
        'https://moviesda37.com',
        'https://moviesda38.com',
        'https://moviesda39.com',
        'https://moviesda40.com',
        'https://moviesda.com',
        'https://moviesda.net',
        'https://moviesda.org',
        'https://moviesda.io',
        'https://moviesdamovies.com',
        'https://moviesdaweb.com',
        'https://moviesdahd.com',
      ]) {
        out.push(fallback);
      }
      return Array.from(new Set(out));
    },
  },
  isaidub: {
    defaultOrigin: 'https://isaidubmovies.com',
    hostRegex: /^(?:www\.)?(?:isaiidub|isaidub)(?:movies|hd|web|tv|app|mirror\d*|\d*)\.[a-z0-9-]{2,10}$/i,
    probePaths: ['/recent-updates/', '/tamil-dubbed-web-series/', '/'],
    validHtmlRegex: /recent-updates|tamil-atoz-dubbed-movies|tamil-dubbed-web-series|\/movie\//i,
    buildCandidates: (current) => {
      const list = [
        ...(current ? [current] : []),
        'https://www.isaiidub.net',
        'https://isaidubmovies.com',
        'https://isaidub.cool',
        'https://isaidub.net',
        'https://isaidub.org',
        'https://isaidub.com',
        'https://isaidub.love',
        'https://isaidub.in',
        'https://isaidubhd.com',
        'https://isaidubweb.com',
      ];
      return Array.from(new Set(list));
    },
  },
  kuttymovies: {
    defaultOrigin: 'https://www.kuttymovies.love',
    hostRegex: /^(?:www\.)?kuttymovies(?:hd|web|tv|app|\d*)\.[a-z0-9-]{2,10}$/i,
    probePaths: ['/tamil_new_movies', '/tamil_dubbed_new_movies', '/'],
    validHtmlRegex: /tamil_new_movies|tamil_dubbed_new_movies|\/kuttymovies\/|kuttymovies/i,
    buildCandidates: (current) => {
      const list = [
        ...(current ? [current] : []),
        'https://www.kuttymovies.love',
        'https://www.kuttymovies.io',
        'https://kuttymovies.love',
        'https://kuttymovies.io',
        'https://kuttymovies.net',
        'https://kuttymovies.club',
        'https://kuttymovies.info',
      ];
      return Array.from(new Set(list));
    },
  },
};

const activeMirrors = new Map<MovieMirrorSource, ActiveMirrorRecord>();
const failedOriginsCooldown = new Map<string, number>();
const lastProbeAttemptAt = new Map<MovieMirrorSource, number>();
const inFlightDiscoveries = new Map<MovieMirrorSource, Promise<string>>();
let diskLoaded = false;

function normalizeOrigin(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:') return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedMirrorOrigin(source: MovieMirrorSource, rawUrl: string): boolean {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return SOURCE_CONFIGS[source].hostRegex.test(host);
  } catch {
    return false;
  }
}

function hydrateFromDisk(): void {
  if (diskLoaded) return;
  diskLoaded = true;
  const saved = readJsonFile<Partial<Record<MovieMirrorSource, ActiveMirrorRecord>>>(MIRRORS_JSON_FILE);
  if (!saved || typeof saved !== 'object') return;
  for (const source of Object.keys(SOURCE_CONFIGS) as MovieMirrorSource[]) {
    const rec = saved[source];
    if (!rec || typeof rec.origin !== 'string') continue;
    if (!isAllowedMirrorOrigin(source, rec.origin)) continue;
    const norm = normalizeOrigin(rec.origin);
    if (!norm) continue;
    activeMirrors.set(source, {
      source,
      origin: norm,
      discoveredAt: Number(rec.discoveredAt) || Date.now(),
      verifiedAt: Number(rec.verifiedAt) || Date.now(),
      via: rec.via || 'probe',
    });
  }
}

function persistToDisk(): void {
  const payload: Partial<Record<MovieMirrorSource, ActiveMirrorRecord>> = {};
  for (const [k, v] of activeMirrors.entries()) {
    payload[k] = v;
  }
  writeJsonFile(MIRRORS_JSON_FILE, payload);
}

export function getCachedMirrorOrigin(source: MovieMirrorSource): string {
  hydrateFromDisk();
  return activeMirrors.get(source)?.origin || SOURCE_CONFIGS[source].defaultOrigin;
}

export function getOrderedMirrorCandidates(source: MovieMirrorSource): string[] {
  hydrateFromDisk();
  const current = getCachedMirrorOrigin(source);
  const now = Date.now();
  const all = SOURCE_CONFIGS[source].buildCandidates(current);
  // Keep recently failed origins at the tail instead of dropping them completely
  const healthy: string[] = [];
  const cooling: string[] = [];
  for (const origin of all) {
    const key = `${source}::${origin}`;
    const until = failedOriginsCooldown.get(key) || 0;
    if (until > now) {
      cooling.push(origin);
    } else {
      healthy.push(origin);
    }
  }
  return [...healthy, ...cooling];
}

export function rewriteUrlToActiveMirror(source: MovieMirrorSource, rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const parsed = new URL(rawUrl.trim());
    if (!isAllowedMirrorOrigin(source, parsed.origin)) return rawUrl;
    const activeOrigin = getCachedMirrorOrigin(source);
    if (parsed.origin.toLowerCase() === activeOrigin.toLowerCase()) {
      return rawUrl;
    }
    const target = new URL(activeOrigin);
    parsed.protocol = target.protocol;
    parsed.hostname = target.hostname;
    parsed.port = target.port;
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export async function recordDiscoveredMirror(
  source: MovieMirrorSource,
  rawUrl: string,
  via: ActiveMirrorRecord['via'] = 'redirect',
  options?: { dnsChecker?: (u: string) => Promise<boolean>; persist?: boolean }
): Promise<string | null> {
  hydrateFromDisk();
  const origin = normalizeOrigin(rawUrl);
  if (!origin || !isAllowedMirrorOrigin(source, origin)) return null;

  const verifyDns = options?.dnsChecker ?? assertSafeExternalUrlWithDns;
  const safe = await verifyDns(origin).catch(() => false);
  if (!safe) return null;

  const existing = activeMirrors.get(source);
  const now = Date.now();
  failedOriginsCooldown.delete(`${source}::${origin}`);

  // Avoid unnecessary disk writes if the same origin was verified recently
  const changed = !existing || existing.origin !== origin;
  const record: ActiveMirrorRecord = {
    source,
    origin,
    discoveredAt: changed ? now : existing.discoveredAt,
    verifiedAt: now,
    via: changed ? via : existing.via,
  };
  activeMirrors.set(source, record);

  if (options?.persist !== false && (changed || now - (existing?.verifiedAt || 0) > 60_000)) {
    persistToDisk();
  }
  return origin;
}

export function extractMirrorOriginFromHtml(
  source: MovieMirrorSource,
  html: string,
  currentUrl?: string
): string | null {
  if (!html || typeof html !== 'string') return null;
  const $ = cheerio.load(html);
  const counts = new Map<string, number>();

  const bump = (rawHref: string | undefined, weight: number) => {
    if (!rawHref) return;
    const trimmed = rawHref.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return;
    try {
      const abs = currentUrl ? new URL(trimmed, currentUrl).toString() : trimmed;
      const origin = normalizeOrigin(abs);
      if (!origin || !isAllowedMirrorOrigin(source, origin)) return;
      counts.set(origin, (counts.get(origin) || 0) + weight);
    } catch {
      // Ignore invalid URL
    }
  };

  bump($('link[rel="canonical"]').attr('href'), 6);
  bump($('meta[property="og:url"]').attr('content'), 5);

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const href = ($el.attr('href') || '').trim();
    const text = $el.text().toLowerCase();
    let weight = 1;
    if (/new\s*domain|official|bookmark|recent-updates|tamil-web-series|\/forums\/topic\//i.test(`${text} ${href}`)) {
      weight = 4;
    }
    bump(href, weight);
  });

  if (counts.size === 0) return null;
  const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  return ranked[0][0];
}

function getDefaultFetcher(): HopFetcher {
  return async (url, init) => {
    const res = await throttledFetch(
      url,
      {
        method: init.method,
        headers: init.headers,
        body: init.body,
        redirect: 'manual',
        signal: init.signal,
      },
      { maxConcurrent: 4, minSpacingMs: 80 }
    );
    return {
      status: res.status,
      ok: res.ok,
      url: res.url || url,
      headers: {
        get: (name: string) => res.headers.get(name),
      },
      text: () => res.text(),
      body: res.body,
    } as MockableFetchResponse;
  };
}

function isValidHtmlForSource(source: MovieMirrorSource, html: string): boolean {
  if (!html || html.length < 40) return false;
  const cfg = SOURCE_CONFIGS[source];
  if (INVALID_PAGE_MARKERS.test(html.slice(0, 2500)) && !cfg.validHtmlRegex.test(html)) {
    return false;
  }
  return cfg.validHtmlRegex.test(html);
}

async function probeSingleMirrorOrigin(
  source: MovieMirrorSource,
  origin: string,
  options: {
    fetcher: HopFetcher;
    verifySafe: (candidate: string) => Promise<boolean>;
    timeoutMs: number;
  }
): Promise<{ ok: boolean; resolvedOrigin: string; via: ActiveMirrorRecord['via'] }> {
  const cfg = SOURCE_CONFIGS[source];
  const probePaths = cfg.probePaths.length > 0 ? cfg.probePaths : ['/'];
  const profile = pickBrowserProfile();

  for (const probePath of probePaths) {
    let currentUrl = `${origin.replace(/\/+$/, '')}${probePath}`;
    let currentReferer = `${origin.replace(/\/+$/, '')}/`;
    let redirected = false;

    for (let hop = 0; hop < 5; hop++) {
      if (!(await options.verifySafe(currentUrl))) {
        return { ok: false, resolvedOrigin: origin, via: 'probe' };
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), options.timeoutMs);
      try {
        const res = await options.fetcher(currentUrl, {
          method: 'GET',
          headers: buildStealthHeaders({
            url: currentUrl,
            referer: currentReferer,
            kind: 'html',
            profile,
          }),
          signal: ctrl.signal,
        });

        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          await res.body?.cancel?.().catch(() => {});
          if (!loc) break;
          const nextUrl = new URL(loc, currentUrl).toString();
          const nextOrigin = normalizeOrigin(nextUrl);
          if (!nextOrigin || !isAllowedMirrorOrigin(source, nextOrigin)) {
            return { ok: false, resolvedOrigin: origin, via: 'probe' };
          }
          redirected = true;
          currentReferer = currentUrl;
          currentUrl = nextUrl;
          continue;
        }

        if (!res.ok) {
          await res.body?.cancel?.().catch(() => {});
          break;
        }

        const html = (await res.text()).slice(0, MAX_PROBE_HTML_BYTES);
        const finalUrl = res.url && isSafeExternalHttpUrl(res.url) ? res.url : currentUrl;
        const finalOrigin = normalizeOrigin(finalUrl);
        if (!finalOrigin || !isAllowedMirrorOrigin(source, finalOrigin)) {
          return { ok: false, resolvedOrigin: origin, via: 'probe' };
        }

        if (isValidHtmlForSource(source, html)) {
          const extracted = extractMirrorOriginFromHtml(source, html, finalUrl);
          if (extracted && extracted !== finalOrigin && source === 'isaidub') {
            return { ok: true, resolvedOrigin: extracted, via: 'html' };
          }
          return {
            ok: true,
            resolvedOrigin: finalOrigin,
            via: redirected ? 'redirect' : 'probe',
          };
        }

        break;
      } catch {
        break;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  return { ok: false, resolvedOrigin: origin, via: 'probe' };
}

export async function discoverActiveMirrorOrigin(
  source: MovieMirrorSource,
  options: MirrorProbeOptions = {}
): Promise<string> {
  hydrateFromDisk();
  const useDefaultFetcher = !options.fetcher;
  const cached = activeMirrors.get(source);
  const now = Date.now();

  if (
    !options.forceProbe &&
    useDefaultFetcher &&
    cached &&
    now - cached.verifiedAt < MIRROR_REFRESH_TTL_MS &&
    (failedOriginsCooldown.get(`${source}::${cached.origin}`) || 0) <= now
  ) {
    return cached.origin;
  }

  if (!options.forceProbe && useDefaultFetcher) {
    const lastProbe = lastProbeAttemptAt.get(source) || 0;
    if (now - lastProbe < MIRROR_PROBE_COOLDOWN_MS && cached) {
      return cached.origin;
    }
  }

  if (useDefaultFetcher) {
    const pending = inFlightDiscoveries.get(source);
    if (pending) return pending;
  }

  const task = (async (): Promise<string> => {
    if (useDefaultFetcher) {
      lastProbeAttemptAt.set(source, Date.now());
    }
    const fetcher = options.fetcher || getDefaultFetcher();
    const verifySafe = async (candidate: string): Promise<boolean> => {
      if (!isSafeExternalHttpUrl(candidate)) return false;
      if (options.dnsChecker) return options.dnsChecker(candidate);
      if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
      return true;
    };
    const timeoutMs = options.timeoutMs ?? 4000;
    const candidates = getOrderedMirrorCandidates(source);

    // Probe in fast concurrent waves of 4
    const BATCH_SIZE = 4;
    for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
      const batch = candidates.slice(i, i + BATCH_SIZE);
      try {
        const winner = await Promise.any(
          batch.map(async (candOrigin) => {
            const res = await probeSingleMirrorOrigin(source, candOrigin, {
              fetcher,
              verifySafe,
              timeoutMs,
            });
            if (!res.ok) {
              failedOriginsCooldown.set(
                `${source}::${candOrigin}`,
                Date.now() + FAILED_ORIGIN_COOLDOWN_MS
              );
              throw new Error(`Probe failed for ${candOrigin}`);
            }
            return res;
          })
        );
        const saved = await recordDiscoveredMirror(source, winner.resolvedOrigin, winner.via, {
          dnsChecker: options.dnsChecker ?? (useDefaultFetcher ? assertSafeExternalUrlWithDns : async () => true),
          persist: options.persist ?? useDefaultFetcher,
        });
        if (saved) return saved;
      } catch {
        // Continue to next candidate wave
      }
    }

    return getCachedMirrorOrigin(source);
  })().finally(() => {
    if (useDefaultFetcher) {
      inFlightDiscoveries.delete(source);
    }
  });

  if (useDefaultFetcher) {
    inFlightDiscoveries.set(source, task);
  }
  return task;
}

export async function markMirrorUnhealthyAndRotate(
  source: MovieMirrorSource,
  failedUrlOrOrigin: string,
  options: MirrorProbeOptions = {}
): Promise<string> {
  hydrateFromDisk();
  const norm = normalizeOrigin(failedUrlOrOrigin);
  if (norm) {
    failedOriginsCooldown.set(`${source}::${norm}`, Date.now() + FAILED_ORIGIN_COOLDOWN_MS);
  }
  return discoverActiveMirrorOrigin(source, { ...options, forceProbe: true });
}

export interface MirrorStatusEntry extends ActiveMirrorRecord {
  defaultOrigin: string;
  candidatesCount: number;
  configured: boolean;
}

export function isValidMirrorSource(source: string): source is MovieMirrorSource {
  return Object.prototype.hasOwnProperty.call(SOURCE_CONFIGS, source);
}

export function hasPersistedMirrorConfig(): boolean {
  hydrateFromDisk();
  return activeMirrors.size > 0;
}

export function getAllMirrorStatuses(): MirrorStatusEntry[] {
  hydrateFromDisk();
  return (Object.keys(SOURCE_CONFIGS) as MovieMirrorSource[]).map((source) => {
    const rec = activeMirrors.get(source);
    const defaultOrigin = SOURCE_CONFIGS[source].defaultOrigin;
    return {
      source,
      origin: rec?.origin || '',
      defaultOrigin,
      discoveredAt: rec?.discoveredAt || 0,
      verifiedAt: rec?.verifiedAt || 0,
      via: rec?.via || 'seed',
      candidatesCount: getOrderedMirrorCandidates(source).length,
      configured: Boolean(rec),
    };
  });
}

export async function refreshAllMirrors(
  forceProbe = true,
  onlySource?: MovieMirrorSource
): Promise<MirrorStatusEntry[]> {
  const sources = onlySource
    ? [onlySource]
    : (Object.keys(SOURCE_CONFIGS) as MovieMirrorSource[]);
  await Promise.allSettled(
    sources.map((src) => discoverActiveMirrorOrigin(src, { forceProbe, timeoutMs: 4200 }))
  );
  return getAllMirrorStatuses();
}

export function clearSingleMirror(
  source: MovieMirrorSource,
  options?: { persist?: boolean }
): MirrorStatusEntry[] {
  hydrateFromDisk();
  activeMirrors.delete(source);
  lastProbeAttemptAt.delete(source);
  for (const key of Array.from(failedOriginsCooldown.keys())) {
    if (key.startsWith(`${source}::`)) {
      failedOriginsCooldown.delete(key);
    }
  }
  if (options?.persist !== false) {
    persistToDisk();
  }
  return getAllMirrorStatuses();
}

export function resetAllMirrors(options?: { persist?: boolean }): MirrorStatusEntry[] {
  activeMirrors.clear();
  failedOriginsCooldown.clear();
  lastProbeAttemptAt.clear();
  inFlightDiscoveries.clear();
  diskLoaded = true;
  if (options?.persist !== false) {
    writeJsonFile(MIRRORS_JSON_FILE, {});
  }
  return getAllMirrorStatuses();
}

export function resetMirrorManagerForTests(): void {
  activeMirrors.clear();
  failedOriginsCooldown.clear();
  lastProbeAttemptAt.clear();
  inFlightDiscoveries.clear();
  diskLoaded = true; // Skip reading host data/active-mirrors.json during unit tests unless explicitly tested
}
