import * as cheerio from 'cheerio';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import { assertSafeExternalUrlWithDns } from '../utils/ssrfGuard.ts';
import { buildStealthHeaders, pickBrowserProfile, throttledFetch } from '../utils/stealthHttpClient.ts';
import type { MovieCatalogItem, SeriesEpisodeOption, SeriesEpisodesResponse } from './moviesTypes.ts';
import {
  normalizeMovieTitleForMatch,
  registerDirectStreamSession,
  type HopFetcher,
  type MockableFetchResponse,
  type MultiHopResolveResult,
} from './tamilMvDirectResolver.ts';
import {
  discoverActiveMirrorOrigin,
  getCachedMirrorOrigin,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';

export const MOVIESDA_BASE_URL = 'https://moviesda37.com';
export const MOVIESDA_SERIES_INDEX_URL = `${MOVIESDA_BASE_URL}/tamil-web-series-download/`;
export function getActiveMoviesdaBaseUrl(): string {
  return getCachedMirrorOrigin('moviesda');
}

const MOVIESDA_HOST_REGEX =
  /(?:^|\.)(?:moviesda(?:movies|hd|web|tv|\d*)|moviespage|downloadpage|uptomkv|onestream|fastbytes)\.[a-z0-9-]+$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)/i;
const RESOLUTION_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SIZE_REGEX = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i;
const YEAR_REGEX = /\b(19\d{2}|20\d{2})\b/;
const MAX_HTML_BYTES = 750_000;
const CATALOG_CACHE_TTL_MS = 20 * 60 * 1000;
const EPISODES_CACHE_TTL_MS = 15 * 60 * 1000;

export interface MoviesdaSeriesEntry {
  id: string;
  slug: string;
  url: string;
  title: string;
  year?: string;
}

export interface MoviesdaEpisodeCandidate {
  downloadPageUrl: string;
  sourcePageUrl: string;
  season: number;
  episode: number;
  label: string;
  episodeTitle?: string;
  qualityLabel: string;
  sizeLabel?: string;
  filename: string;
}

export interface MoviesdaFetchOptions {
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
  skipCache?: boolean;
}

let cachedSeriesCatalog: { items: MoviesdaSeriesEntry[]; fetchedAt: number } | null = null;
const episodesCache = new Map<
  string,
  { response: SeriesEpisodesResponse; fetchedAt: number }
>();

function getDefaultFetcher(): HopFetcher {
  return async (url, init) => {
    const res = await throttledFetch(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: 'manual',
      signal: init.signal,
    });
    const hdrs = res.headers as Headers & { getSetCookie?: () => string[] };
    return {
      status: res.status,
      ok: res.ok,
      url: res.url || url,
      headers: {
        get: (name: string) => res.headers.get(name),
        getSetCookie:
          typeof hdrs.getSetCookie === 'function' ? () => hdrs.getSetCookie!() : undefined,
      },
      text: () => res.text(),
      body: res.body,
    };
  };
}

function encodeSpacesInUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/ /g, '%20');
}

export function isMoviesdaRelatedUrl(rawUrl: string): boolean {
  if (!rawUrl || !isSafeExternalHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return MOVIESDA_HOST_REGEX.test(host);
  } catch {
    return false;
  }
}

export function normalizeMoviesdaQualityLabel(text: string): string {
  const m = RESOLUTION_REGEX.exec(text)?.[1]?.toUpperCase();
  if (!m) {
    if (/\b1280x\d{3,4}\b/i.test(text)) return '720p';
    if (/\b1920x\d{3,4}\b/i.test(text)) return '1080p';
    if (/\b640x\d{3,4}\b/i.test(text)) return '360p';
    return 'HD';
  }
  if (m === '2160P' || m === '4K') return '4K';
  if (m === '1440P') return '1440p';
  if (m === '1080P') return '1080p';
  if (m === '720P') return '720p';
  if (m === '576P') return '576p';
  if (m === '480P') return '480p';
  if (m === '360P') return '360p';
  return 'HD';
}

export function parseMoviesdaSeasonEpisode(
  text: string,
  fallbackEpisode = 1
): { season: number; episode: number } {
  const sMatch =
    /\b(?:season|s)\s*0*(\d{1,2})\b/i.exec(text) ||
    /[-_\s]season[-_\s]0*(\d{1,2})\b/i.exec(text);
  const eMatch =
    /\b(?:episode|epi|ep|e)\s*0*(\d{1,3})\b/i.exec(text) ||
    /[-_\s]epi?[-_\s]0*(\d{1,3})\b/i.exec(text) ||
    /\bs0*\d{1,2}\s*e0*(\d{1,3})\b/i.exec(text);

  const season = sMatch?.[1] ? Math.max(1, Number(sMatch[1])) : 1;
  const episode = eMatch?.[1] ? Math.max(1, Number(eMatch[1])) : fallbackEpisode;
  return { season, episode };
}

export function slugifyMoviesdaTitle(rawTitle: string): string {
  const preStripped = rawTitle
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/\(\s*(?:season|s)\s*\d+\s*\)/gi, ' ')
    .replace(/\b(?:tamil|web[\s._-]*series|webseries|season\s*\d+|dubbed|movie)\b/gi, ' ');
  const cleaned = normalizeMovieTitleForMatch(preStripped)
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned) return cleaned;
  return preStripped
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function extractMoviesdaSeriesFromIndexHtml(
  html: string,
  baseUrl = MOVIESDA_SERIES_INDEX_URL
): MoviesdaSeriesEntry[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const out: MoviesdaSeriesEntry[] = [];

  $('.f a[href], main a[href]').each((_, el) => {
    const $el = $(el);
    const rawHref = ($el.attr('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;

    let absUrl = '';
    try {
      absUrl = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    if (!isMoviesdaRelatedUrl(absUrl)) return;

    let parsed: URL;
    try {
      parsed = new URL(absUrl);
    } catch {
      return;
    }
    const pathname = parsed.pathname.toLowerCase();
    if (
      pathname === '/' ||
      pathname.includes('/tamil-web-series-download') ||
      pathname.includes('/tamil-movies/') ||
      pathname.includes('/tamil-atoz-movies') ||
      pathname.includes('/tamil-dubbed-movies') ||
      pathname.includes('/page/') ||
      pathname.includes('/download/') ||
      parsed.search.includes('get-page=')
    ) {
      return;
    }

    const slug = pathname.replace(/^\/+|\/+$/g, '');
    if (!slug || slug.includes('/')) return;
    if (seen.has(slug)) return;

    const rawText = $el.text().replace(/\s+/g, ' ').trim();
    if (rawText.length < 2) return;

    const yearMatch = YEAR_REGEX.exec(rawText) || /-((?:19|20)\d{2})-/.exec(slug);
    const year = yearMatch?.[1];
    const cleanTitle = rawText
      .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
      .replace(/\(\s*Tamil\s*Web\s*Series\s*\)/gi, '')
      .replace(/\s*(?:Tamil\s*)?Web\s*Series\s*$/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    seen.add(slug);
    out.push({
      id: `mda:${slug}`,
      slug,
      url: absUrl,
      title: cleanTitle || rawText,
      year,
    });
  });

  return out;
}

export function extractMoviesdaPageItems(
  html: string,
  pageUrl: string
): {
  episodes: MoviesdaEpisodeCandidate[];
  subFolders: Array<{ url: string; label: string; seasonHint?: number; qualityScore: number }>;
  paginationUrls: string[];
} {
  const $ = cheerio.load(html);
  const episodes: MoviesdaEpisodeCandidate[] = [];
  const subFolders: Array<{
    url: string;
    label: string;
    seasonHint?: number;
    qualityScore: number;
  }> = [];
  const paginationUrls: string[] = [];

  const seenEpisodes = new Set<string>();
  const seenFolders = new Set<string>();
  const seenPages = new Set<string>();

  const pageLower = pageUrl.toLowerCase();
  const { season: pageSeason } = parseMoviesdaSeasonEpisode(pageLower, 1);

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const rawHref = ($el.attr('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;

    let absUrl = '';
    try {
      absUrl = new URL(rawHref, pageUrl).toString();
    } catch {
      return;
    }
    if (!isMoviesdaRelatedUrl(absUrl) || absUrl === pageUrl) return;

    let parsed: URL;
    try {
      parsed = new URL(absUrl);
    } catch {
      return;
    }
    const lowerPath = parsed.pathname.toLowerCase();
    const label = $el.text().replace(/\s+/g, ' ').trim();

    if ($el.closest('.pagination').length > 0 || /[?&]page=\d+/i.test(parsed.search)) {
      if (!seenPages.has(absUrl) && /[?&]page=\d+/i.test(parsed.search)) {
        seenPages.add(absUrl);
        paginationUrls.push(absUrl);
      }
      return;
    }

    if (lowerPath.startsWith('/download/')) {
      const combined = `${label} ${lowerPath}`;
      if (/\b(?:trailer|sample|promo)\b/i.test(combined)) return;
      if (seenEpisodes.has(absUrl)) return;
      seenEpisodes.add(absUrl);

      const parsedSE = parseMoviesdaSeasonEpisode(combined, episodes.length + 1);
      const season = /\b(?:season|s)\s*0*\d/i.test(combined) ? parsedSE.season : pageSeason;
      const episode = parsedSE.episode;
      const qualityLabel = normalizeMoviesdaQualityLabel(combined);
      const cleanName = label
        .replace(/^Moviesda\.[a-z]+\s*-\s*/i, '')
        .replace(/\.(mp4|mkv|avi)$/i, '')
        .trim();

      episodes.push({
        downloadPageUrl: absUrl,
        sourcePageUrl: pageUrl,
        season,
        episode,
        label: `Episode ${episode}`,
        episodeTitle: cleanName || undefined,
        qualityLabel: qualityLabel === 'HD' ? '720p' : qualityLabel,
        filename: cleanName ? `${cleanName}.mp4` : `Episode_${episode}.mp4`,
      });
      return;
    }

    const inNavChrome = $el.closest('header, footer, nav').length > 0;
    const isFolderContainer = $el.closest('.f').length > 0;
    if (inNavChrome) return;
    if (
      lowerPath === '/' ||
      lowerPath.includes('/tamil-movies/') ||
      lowerPath.includes('/tamil-web-series-download') ||
      lowerPath.includes('/tamil-dubbed-movies') ||
      lowerPath.includes('/tamil-atoz-movies') ||
      lowerPath.includes('/page/') ||
      /contact|privacy|dmca|telegram/i.test(lowerPath)
    ) {
      return;
    }
    if (seenFolders.has(absUrl)) return;

    const combined = `${label} ${lowerPath}`;
    const isSeasonOrSeries =
      /\b(?:season|s)\s*0*\d/i.test(combined) ||
      lowerPath.includes('web-series') ||
      (isFolderContainer && (RESOLUTION_REGEX.test(combined) || /\b(?:hd|mp4|single-part|original)\b/i.test(combined)));
    if (!isSeasonOrSeries) return;
    seenFolders.add(absUrl);

    const seasonMatch = /\b(?:season|s)\s*0*(\d{1,2})\b/i.exec(combined);
    const seasonHint = seasonMatch?.[1] ? Number(seasonMatch[1]) : undefined;
    const q = normalizeMoviesdaQualityLabel(combined);
    const qScore =
      q === '1080p' ? 300 : q === '720p' ? 250 : q === 'HD' ? 200 : q === '480p' ? 120 : 80;

    subFolders.push({
      url: absUrl,
      label,
      seasonHint,
      qualityScore: qScore,
    });
  });

  return { episodes, subFolders, paginationUrls };
}

async function fetchHtmlWithGuards(
  url: string,
  options: {
    referer?: string;
    timeoutMs?: number;
    fetcher: HopFetcher;
    verifySafeUrl: (candidate: string) => Promise<boolean>;
    learnRedirects?: boolean;
  }
): Promise<{ ok: boolean; status: number; finalUrl: string; html: string }> {
  const { fetcher, verifySafeUrl } = options;
  const timeoutMs = options.timeoutMs ?? 6000;
  let currentUrl = encodeSpacesInUrl(url);
  let currentReferer = options.referer;
  const profile = pickBrowserProfile();
  let redirected = false;

  for (let hop = 0; hop < 4; hop++) {
    if (!(await verifySafeUrl(currentUrl))) {
      return { ok: false, status: 403, finalUrl: currentUrl, html: '' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(4500, timeoutMs));
    try {
      const headers = buildStealthHeaders({
        url: currentUrl,
        referer: currentReferer,
        kind: 'html',
        profile,
      });
      const res = await fetcher(currentUrl, {
        method: 'GET',
        headers,
        signal: ctrl.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel?.().catch(() => {});
        if (!loc) return { ok: false, status: res.status, finalUrl: currentUrl, html: '' };
        redirected = true;
        currentReferer = currentUrl;
        currentUrl = new URL(encodeSpacesInUrl(loc), currentUrl).toString();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        return { ok: false, status: res.status, finalUrl: currentUrl, html: '' };
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.includes('text/html') && !ct.includes('application/xhtml')) {
        await res.body?.cancel?.().catch(() => {});
        return { ok: false, status: res.status, finalUrl: currentUrl, html: '' };
      }
      const html = (await res.text()).slice(0, MAX_HTML_BYTES);
      if (options.learnRedirects && redirected && isAllowedMirrorOrigin('moviesda', currentUrl)) {
        void recordDiscoveredMirror('moviesda', currentUrl, 'redirect', {
          dnsChecker: verifySafeUrl,
        });
      }
      return { ok: true, status: res.status, finalUrl: currentUrl, html };
    } catch {
      return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
}

export async function fetchMoviesdaTamilWebSeriesCatalog(
  options: MoviesdaFetchOptions & { maxPages?: number } = {}
): Promise<MoviesdaSeriesEntry[]> {
  if (!options.skipCache && cachedSeriesCatalog) {
    if (Date.now() - cachedSeriesCatalog.fetchedAt < CATALOG_CACHE_TTL_MS) {
      return cachedSeriesCatalog.items;
    }
  }

  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  let activeBase = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('moviesda', { timeoutMs: 3600 })
    : getActiveMoviesdaBaseUrl();
  const maxPages = Math.min(8, Math.max(1, options.maxPages ?? 4));

  const fetchCatalogPages = async (base: string): Promise<MoviesdaSeriesEntry[]> => {
    const indexUrl = `${base}/tamil-web-series-download/`;
    const pageUrls = Array.from({ length: maxPages }, (_, idx) =>
      idx === 0 ? indexUrl : `${indexUrl}?get-page=${idx + 1}`
    );
    const pageResults = await Promise.all(
      pageUrls.map((u) =>
        fetchHtmlWithGuards(u, {
          referer: `${base}/`,
          timeoutMs: options.timeoutMs ?? 6000,
          fetcher,
          verifySafeUrl,
          learnRedirects: useDefaultFetcher,
        })
      )
    );
    const seenSlugs = new Set<string>();
    const merged: MoviesdaSeriesEntry[] = [];
    for (const res of pageResults) {
      if (!res.ok || !res.html) continue;
      for (const item of extractMoviesdaSeriesFromIndexHtml(res.html, res.finalUrl)) {
        if (!seenSlugs.has(item.slug)) {
          seenSlugs.add(item.slug);
          merged.push(item);
        }
      }
    }
    return merged;
  };

  let merged = await fetchCatalogPages(activeBase);
  if (merged.length === 0 && useDefaultFetcher) {
    const rotated = await markMirrorUnhealthyAndRotate('moviesda', activeBase, {
      timeoutMs: 3600,
    });
    if (rotated && rotated !== activeBase) {
      activeBase = rotated;
      merged = await fetchCatalogPages(activeBase);
    }
  }

  if (merged.length > 0 && useDefaultFetcher) {
    cachedSeriesCatalog = { items: merged, fetchedAt: Date.now() };
  }
  return merged;
}

export function moviesdaEntryToCatalogItem(entry: MoviesdaSeriesEntry): MovieCatalogItem {
  return {
    id: entry.id,
    topicUrl: entry.url,
    name: entry.title,
    releaseYear: entry.year,
    description: `${entry.title}${entry.year ? ` (${entry.year})` : ''} · Tamil Web Series (Moviesda Direct MP4 Episodes)`,
    genres: ['Web Series', 'Tamil'],
    catalogSource: 'Moviesda · Tamil Web Series',
    qualityBadge: '720p',
    audioBadge: 'TAMIL SERIES',
    isMultiAudio: false,
    hasTamilAudio: true,
    isSeries: true,
  };
}

function scoreSeriesTitleMatch(
  targetTitle: string,
  targetYear: string | undefined,
  candidateTitle: string,
  candidateUrl: string
): number {
  const normTarget = normalizeMovieTitleForMatch(targetTitle);
  const normCand = normalizeMovieTitleForMatch(candidateTitle);
  const normSlug = normalizeMovieTitleForMatch(
    candidateUrl
      .replace(/^https?:\/\/[^/]+\//i, '')
      .replace(/-(?:tamil-web-series|tamil-movie|web-series|movie)\/?$/i, '')
      .replace(/-(?:19|20)\d{2}/g, ' ')
      .replace(/-/g, ' ')
  );
  if (!normTarget) return 0;

  const tSeq = /\b([2-9])\s*$/.exec(normTarget)?.[1] ?? null;
  const cSeq = /\b([2-9])\s*$/.exec(normCand || normSlug)?.[1] ?? null;
  if (tSeq !== cSeq) return 0;

  let score = 0;
  if (normTarget === normCand || normTarget === normSlug) {
    score += 1000;
  } else {
    const tTokens = normTarget.split(' ').filter((t) => t.length >= 1);
    const cTokens = (normCand || normSlug).split(' ').filter((t) => t.length >= 1);
    if (tTokens.length <= 1 || cTokens.length <= 1) {
      return 0;
    }
    const cSet = new Set(cTokens);
    const overlap = tTokens.filter((t) => cSet.has(t)).length;
    const recall = overlap / tTokens.length;
    const precision = overlap / cSet.size;
    if (recall === 1 && precision >= 0.8) score += 880;
    else if (recall >= 0.8 && precision >= 0.75) score += 680;
    else return 0;
  }

  const tYr = targetYear ? Number(YEAR_REGEX.exec(targetYear)?.[1]) : undefined;
  const cYr = Number(YEAR_REGEX.exec(`${candidateTitle} ${candidateUrl}`)?.[1]);
  if (tYr && cYr) {
    const diff = Math.abs(tYr - cYr);
    if (diff === 0) score += 260;
    else if (diff === 1) score += 60;
    else score -= 600;
  }
  return score;
}

export async function searchMoviesdaTamilSeries(
  query: string,
  year?: string,
  options: MoviesdaFetchOptions = {}
): Promise<MoviesdaSeriesEntry[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  const catalog = await fetchMoviesdaTamilWebSeriesCatalog({
    ...options,
    maxPages: 6,
  });

  const scored = catalog
    .map((entry) => ({
      entry,
      score: scoreSeriesTitleMatch(cleanQuery, year, entry.title, entry.url),
    }))
    .filter((x) => x.score >= 520)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.entry);

  if (scored.length > 0) return scored;

  // Fallback: direct slug probing on active Moviesda mirror
  const slug = slugifyMoviesdaTitle(cleanQuery);
  if (slug.length < 2) return [];
  const yr = year ? YEAR_REGEX.exec(year)?.[1] : undefined;
  const activeBase = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('moviesda', { timeoutMs: 3600 })
    : getActiveMoviesdaBaseUrl();
  const probeUrls = Array.from(
    new Set(
      [
        yr ? `${activeBase}/${slug}-${yr}-tamil-web-series/` : '',
        `${activeBase}/${slug}-tamil-web-series/`,
        yr ? `${activeBase}/${slug}-${yr}-tamil-movie/` : '',
        `${activeBase}/${slug}-season-01-web-series/`,
      ].filter(Boolean)
    )
  );

  const probeHits = await Promise.all(
    probeUrls.map(async (u): Promise<MoviesdaSeriesEntry | null> => {
      const res = await fetchHtmlWithGuards(u, {
        referer: `${activeBase}/`,
        timeoutMs: 4000,
        fetcher,
        verifySafeUrl,
        learnRedirects: useDefaultFetcher,
      });
      if (!res.ok || !res.html) return null;
      if (!res.html.includes('/download/') && !res.html.includes('season-')) return null;
      const slugPart = new URL(res.finalUrl).pathname.replace(/^\/+|\/+$/g, '');
      return {
        id: `mda:${slugPart}`,
        slug: slugPart,
        url: res.finalUrl,
        title: cleanQuery,
        year: yr,
      };
    })
  );

  return probeHits.filter((x): x is MoviesdaSeriesEntry => x !== null);
}

export async function fetchMoviesdaSeriesEpisodes(opts: {
  seriesId: string;
  url?: string;
  title?: string;
  year?: string;
  requestedQuality?: string;
  skipCache?: boolean;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
}): Promise<SeriesEpisodesResponse | null> {
  const { seriesId, requestedQuality = '1080p', skipCache = false } = opts;
  const cacheKey = `${seriesId.toLowerCase()}::${(opts.title || '').toLowerCase()}`;
  if (!skipCache) {
    const cached = episodesCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < EPISODES_CACHE_TTL_MS) {
      return cached.response;
    }
  }

  const fetcher = opts.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !opts.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (opts.dnsChecker) return opts.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  const activeBase = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('moviesda', { timeoutMs: 3600 })
    : getActiveMoviesdaBaseUrl();
  let rootUrl = opts.url && isMoviesdaRelatedUrl(opts.url)
    ? (useDefaultFetcher ? rewriteUrlToActiveMirror('moviesda', opts.url) : opts.url)
    : '';
  if (!rootUrl && seriesId.startsWith('mda:')) {
    const slug = seriesId.slice(4).replace(/^\/+|\/+$/g, '');
    if (slug) rootUrl = `${activeBase}/${slug}/`;
  }
  if (!rootUrl && opts.title && opts.title.trim().length >= 2) {
    const matches = await searchMoviesdaTamilSeries(opts.title, opts.year, {
      fetcher,
      dnsChecker: opts.dnsChecker,
      skipCache,
    });
    if (matches.length > 0) {
      rootUrl = matches[0].url;
    }
  }
  if (!rootUrl) return null;

  const collected = new Map<string, MoviesdaEpisodeCandidate>();
  const visited = new Set<string>();
  const queue: Array<{ url: string; depth: number }> = [{ url: rootUrl, depth: 0 }];
  let pageBudget = 14;

  while (queue.length > 0 && pageBudget > 0) {
    const batch = queue.splice(0, 2);
    const pages = await Promise.all(
      batch.map(async (node) => {
        if (visited.has(node.url) || pageBudget <= 0) return null;
        visited.add(node.url);
        pageBudget--;
        const res = await fetchHtmlWithGuards(node.url, {
          referer: `${activeBase}/`,
          timeoutMs: 5500,
          fetcher,
          verifySafeUrl,
          learnRedirects: useDefaultFetcher,
        });
        if (!res.ok || !res.html) return null;
        return { node, parsed: extractMoviesdaPageItems(res.html, res.finalUrl) };
      })
    );

    for (const item of pages) {
      if (!item) continue;
      const { node, parsed } = item;
      for (const ep of parsed.episodes) {
        const epKey = `${ep.season}:${ep.episode}`;
        if (!collected.has(epKey)) {
          collected.set(epKey, ep);
        }
      }
      for (const pUrl of parsed.paginationUrls.slice(0, 5)) {
        if (!visited.has(pUrl)) {
          queue.push({ url: pUrl, depth: node.depth });
        }
      }
      if (node.depth < 2) {
        const sortedFolders = [...parsed.subFolders].sort((a, b) => {
          const sa = a.seasonHint ?? 1;
          const sb = b.seasonHint ?? 1;
          if (sa !== sb) return sa - sb;
          return b.qualityScore - a.qualityScore;
        });
        for (const folder of sortedFolders.slice(0, 6)) {
          if (!visited.has(folder.url)) {
            queue.push({ url: folder.url, depth: node.depth + 1 });
          }
        }
      }
    }
  }

  if (collected.size === 0) return null;

  const sortedRaw = Array.from(collected.values()).sort((a, b) =>
    a.season !== b.season ? a.season - b.season : a.episode - b.episode
  );

  const episodes: SeriesEpisodeOption[] = sortedRaw.map((ep) => {
    const cleanEpTitle = ep.episodeTitle || `Episode ${ep.episode}`;
    const qLabel = ep.qualityLabel || '720p';
    const qRank =
      qLabel === '4K' ? 500 : qLabel === '1080p' ? 400 : qLabel === '720p' ? 300 : 200;

    return {
      id: `mda_${seriesId}_s${ep.season}_e${ep.episode}`,
      season: ep.season,
      episode: ep.episode,
      label: `Episode ${ep.episode}`,
      episodeTitle: cleanEpTitle,
      sizeLabel: ep.sizeLabel,
      qualityLabel: qLabel,
      audioLabel: 'Tamil',
      audioLanguages: ['Tamil'],
      infoHash: '',
      filename: ep.filename,
      resolveOnPlay: false,
      stream: {
        id: `mda_stream_s${ep.season}_e${ep.episode}`,
        title: ep.filename,
        displayTitle: `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')} · ${cleanEpTitle}`,
        sourceAddon: 'Moviesda Direct',
        providerName: 'Moviesda · Direct',
        qualityLabel: qLabel,
        qualityRank: qRank,
        audioLabel: 'Tamil',
        audioLanguages: ['Tamil'],
        isTamilOrDual: true,
        isPureTamil: true,
        isMultiAudio: false,
        sizeLabel: ep.sizeLabel,
        seeders: 98,
        pendingResolveUrl: ep.downloadPageUrl,
        needsResolve: true,
        isGoogleDrive: false,
        isMultiHopAdLink: false,
        fallbackOpenUrl: ep.downloadPageUrl,
        filename: ep.filename,
        referer: ep.sourcePageUrl,
        sourcesTrackers: [],
        fastPlayScore: 5450,
        isFastRecommended: true,
      },
    };
  });

  const seasons = Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b);
  const availQualities = Array.from(new Set(episodes.map((e) => e.qualityLabel)));
  const selectedQuality = availQualities.includes(requestedQuality)
    ? requestedQuality
    : availQualities[0] || '720p';

  const response: SeriesEpisodesResponse = {
    seriesId,
    selectedQuality,
    preferredQuality: requestedQuality,
    usedFallbackQuality: false,
    availableQualities: availQualities.length > 0 ? availQualities : ['720p'],
    seasons: seasons.length > 0 ? seasons : [1],
    episodes,
  };

  if (useDefaultFetcher) {
    episodesCache.set(cacheKey, { response, fetchedAt: Date.now() });
  }
  return response;
}

export interface MoviesdaMovieCandidate {
  downloadPageUrl: string;
  sourcePageUrl: string;
  label: string;
  qualityLabel: string;
  sizeLabel?: string;
  filename: string;
}

const directMoviesCache = new Map<
  string,
  { items: MoviesdaMovieCandidate[]; fetchedAt: number }
>();

export async function searchMoviesdaDirectMovies(opts: {
  title: string;
  year?: string;
  maxResults?: number;
  timeoutMs?: number;
  skipCache?: boolean;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
}): Promise<MoviesdaMovieCandidate[]> {
  const cleanTitle = (opts.title || '').trim();
  const slug = slugifyMoviesdaTitle(cleanTitle);
  if (slug.length < 2) return [];

  const yr = opts.year ? YEAR_REGEX.exec(opts.year)?.[1] : undefined;
  const cacheKey = `${slug}::${yr || ''}`;
  if (!opts.skipCache && !opts.fetcher) {
    const cached = directMoviesCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < EPISODES_CACHE_TTL_MS) {
      return cached.items.slice(0, opts.maxResults ?? 8);
    }
  }

  const fetcher = opts.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !opts.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (opts.dnsChecker) return opts.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  let activeBase = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('moviesda', { timeoutMs: 3600 })
    : getActiveMoviesdaBaseUrl();

  const findMovieRoots = async (base: string) => {
    const probeUrls = Array.from(
      new Set(
        [
          yr ? `${base}/${slug}-${yr}-tamil-movie/` : '',
          yr ? `${base}/${slug}-tamil-${yr}-movie/` : '',
          yr ? `${base}/${slug}-${yr}-movie/` : '',
          `${base}/${slug}-tamil-movie/`,
          `${base}/${slug}-moviesda/`,
          `${base}/${slug}-tamil-moviesda/`,
        ].filter(Boolean)
      )
    );

    const probeRes = await Promise.all(
      probeUrls.map((u) =>
        fetchHtmlWithGuards(u, {
          referer: `${base}/`,
          timeoutMs: Math.min(opts.timeoutMs ?? 4500, 4200),
          fetcher,
          verifySafeUrl,
          learnRedirects: useDefaultFetcher,
        })
      )
    );

    const roots = probeRes.filter(
      (r) => r.ok && r.html && !/not\s*found|404/i.test(r.html.slice(0, 600))
    );
    const anyReachable = probeRes.some((r) => r.status > 0 && r.status < 500 && r.status !== 403);
    if (roots.length > 0 || !yr) {
      return { roots, anyReachable };
    }

    // Fallback: scan /tamil-<year>-movies/ listing when slug naming differs
    const yearIndexUrl = `${base}/tamil-${yr}-movies/`;
    const indexRes = await fetchHtmlWithGuards(yearIndexUrl, {
      referer: `${base}/`,
      timeoutMs: Math.min(opts.timeoutMs ?? 4500, 4200),
      fetcher,
      verifySafeUrl,
      learnRedirects: useDefaultFetcher,
    });
    if (!indexRes.ok || !indexRes.html) {
      return { roots: [], anyReachable: anyReachable || (indexRes.status > 0 && indexRes.status < 500 && indexRes.status !== 403) };
    }
    const $idx = cheerio.load(indexRes.html);
    const bestCandidates: Array<{ url: string; score: number }> = [];
    $idx('.f a[href], main a[href], a[href]').each((_, el) => {
      const $el = $idx(el);
      if ($el.closest('header, footer, nav').length > 0) return;
      const href = ($el.attr('href') || '').trim();
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
      let abs = '';
      try {
        abs = new URL(href, indexRes.finalUrl).toString();
      } catch {
        return;
      }
      if (!isMoviesdaRelatedUrl(abs)) return;
      let pathname = '';
      try {
        pathname = new URL(abs).pathname.toLowerCase();
      } catch {
        return;
      }
      if (
        pathname === '/' ||
        pathname.includes('/tamil-movies/') ||
        pathname.includes('/tamil-web-series') ||
        pathname.includes('/download/') ||
        /tamil-\d{4}-movies/i.test(pathname) ||
        /[?&]page=\d+/i.test(abs)
      ) {
        return;
      }
      const anchorText = $el.text().replace(/\s+/g, ' ').trim();
      if (anchorText.length < 2) return;
      const score = scoreSeriesTitleMatch(cleanTitle, yr, anchorText, abs);
      if (score >= 650) {
        bestCandidates.push({ url: abs, score });
      }
    });
    bestCandidates.sort((a, b) => b.score - a.score);
    if (bestCandidates[0]) {
      const hitRes = await fetchHtmlWithGuards(bestCandidates[0].url, {
        referer: yearIndexUrl,
        timeoutMs: 3800,
        fetcher,
        verifySafeUrl,
        learnRedirects: useDefaultFetcher,
      });
      if (hitRes.ok && hitRes.html && !/not\s*found|404/i.test(hitRes.html.slice(0, 600))) {
        return { roots: [hitRes], anyReachable: true };
      }
    }
    return { roots: [], anyReachable: true };
  };

  let { roots: matchedRoots, anyReachable } = await findMovieRoots(activeBase);
  if (matchedRoots.length === 0 && !anyReachable && useDefaultFetcher) {
    const rotated = await markMirrorUnhealthyAndRotate('moviesda', activeBase, {
      timeoutMs: 3600,
    });
    if (rotated && rotated !== activeBase) {
      activeBase = rotated;
      ({ roots: matchedRoots } = await findMovieRoots(activeBase));
    }
  }

  if (matchedRoots.length === 0) return [];

  const collected = new Map<string, MoviesdaMovieCandidate>();
  const visited = new Set<string>();
  const queue: Array<{ url: string; html?: string; depth: number }> = matchedRoots.map((r) => ({
    url: r.finalUrl,
    html: r.html,
    depth: 0,
  }));

  let budget = 8;
  while (queue.length > 0 && budget > 0) {
    const batch = queue.splice(0, 2);
    const pages = await Promise.all(
      batch.map(async (node) => {
        if (visited.has(node.url) || budget <= 0) return null;
        visited.add(node.url);
        budget--;
        let html = node.html;
        let finalUrl = node.url;
        if (!html) {
          const res = await fetchHtmlWithGuards(node.url, {
            referer: `${activeBase}/`,
            timeoutMs: 3600,
            fetcher,
            verifySafeUrl,
            learnRedirects: useDefaultFetcher,
          });
          if (!res.ok || !res.html) return null;
          html = res.html;
          finalUrl = res.finalUrl;
        }
        return { node, finalUrl, html };
      })
    );

    for (const page of pages) {
      if (!page) continue;
      const $ = cheerio.load(page.html);
      const subFolders: Array<{ url: string; qScore: number }> = [];

      $('a[href]').each((_, el) => {
        const $el = $(el);
        const rawHref = ($el.attr('href') || '').trim();
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
        let absUrl = '';
        try {
          absUrl = new URL(rawHref, page.finalUrl).toString();
        } catch {
          return;
        }
        if (!isMoviesdaRelatedUrl(absUrl) || absUrl === page.finalUrl) return;
        const label = $el.text().replace(/\s+/g, ' ').trim();
        const combined = `${label} ${absUrl}`;
        if (/\b(?:trailer|sample|promo)\b/i.test(combined)) return;

        let pathname = '';
        try {
          pathname = new URL(absUrl).pathname.toLowerCase();
        } catch {
          return;
        }

        if (pathname.startsWith('/download/') || VIDEO_EXT_REGEX.test(pathname)) {
          if (collected.has(absUrl)) return;
          const q = normalizeMoviesdaQualityLabel(combined);
          const qLabel = q === 'HD' ? '720p' : q;
          const sizeM = SIZE_REGEX.exec(combined)?.[1]?.toUpperCase();
          const cleanFile = label
            .replace(/^Moviesda\.[a-z]+\s*-\s*/i, '')
            .replace(/\.(mp4|mkv|avi)$/i, '')
            .trim();
          collected.set(absUrl, {
            downloadPageUrl: absUrl,
            sourcePageUrl: page.finalUrl,
            label: cleanFile || `${cleanTitle} (${qLabel})`,
            qualityLabel: qLabel,
            sizeLabel: sizeM,
            filename: cleanFile ? `${cleanFile}.mp4` : `${cleanTitle}.${qLabel}.mp4`,
          });
          return;
        }

        if (
          page.node.depth < 2 &&
          !visited.has(absUrl) &&
          $el.closest('header, footer, nav').length === 0 &&
          ($el.closest('.f').length > 0 ||
            RESOLUTION_REGEX.test(combined) ||
            /\b(?:original|hdrip|web|single[\s-]?part|tamil)\b/i.test(combined)) &&
          !/\/tamil-(?:movies|atoz|dubbed|web-series)/i.test(pathname)
        ) {
          const q = normalizeMoviesdaQualityLabel(combined);
          const qScore = q === '1080p' ? 400 : q === '720p' ? 300 : q === '480p' ? 150 : 200;
          subFolders.push({ url: absUrl, qScore });
        }
      });

      subFolders.sort((a, b) => b.qScore - a.qScore);
      for (const sf of subFolders.slice(0, 4)) {
        if (!visited.has(sf.url)) {
          queue.push({ url: sf.url, depth: page.node.depth + 1 });
        }
      }
    }
  }

  const out = Array.from(collected.values()).sort((a, b) => {
    const rank = (q: string) =>
      q === '1080p' ? 4 : q === '720p' ? 3 : q === '4K' ? 2 : q === '480p' ? 1 : 2;
    return rank(b.qualityLabel) - rank(a.qualityLabel);
  });

  if (useDefaultFetcher && out.length > 0) {
    directMoviesCache.set(cacheKey, { items: out, fetchedAt: Date.now() });
  }
  return out.slice(0, opts.maxResults ?? 8);
}

/**
 * Unwraps Moviesda download chain:
 *   moviesda37.com/download/<slug>/
 *     -> download.moviespage.xyz/download/file/<id>
 *     -> movies.downloadpage.xyz/download/page/<id>
 *     -> cdn.uptomkv.ch/download.php?dl=...
 *     -> 302 Location: https://mv1.uptomkv.ch/files/...mp4?h=...&e=...
 */
export async function resolveMoviesdaDownloadUrl(
  initialUrl: string,
  options: MoviesdaFetchOptions & { referer?: string; maxHops?: number } = {}
): Promise<MultiHopResolveResult> {
  const maxHops = options.maxHops ?? 8;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const deadline = Date.now() + timeoutMs;
  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const sessionProfile = pickBrowserProfile();
  const sessionUa = sessionProfile.userAgent;

  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  const cleanInitial = encodeSpacesInUrl(initialUrl);
  if (!(await verifySafeUrl(cleanInitial))) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [],
      error: 'Unsafe or invalid Moviesda URL.',
    };
  }

  let currentUrl = cleanInitial;
  let currentReferer =
    options.referer && (await verifySafeUrl(options.referer)) ? options.referer : undefined;
  const visited = new Set<string>();
  const hops: string[] = [];
  let detectedFilename: string | undefined;
  let detectedSizeLabel: string | undefined;

  const finalize = (
    finalUrl: string,
    contentType?: string,
    contentLength?: number,
    explicitFilename?: string
  ): MultiHopResolveResult => {
    const safeFinalUrl = encodeSpacesInUrl(finalUrl);
    const finalName = explicitFilename || detectedFilename;
    const lowerCheck = `${finalName || ''} ${safeFinalUrl}`.toLowerCase();
    const needsRemux =
      lowerCheck.includes('.mkv') ||
      lowerCheck.includes('.avi') ||
      /\b(x265|hevc|h\.?265|10[\s-]?bit|hi10p|ac3|eac3|dts|truehd)\b/i.test(lowerCheck) ||
      (contentType || '').toLowerCase().includes('matroska');

    const session = registerDirectStreamSession({
      finalUrl: safeFinalUrl,
      referer: currentReferer,
      userAgent: sessionUa,
      filename: finalName,
      contentType: contentType || 'video/mp4',
      contentLength,
      needsRemux,
    });

    return {
      ok: true,
      finalUrl: safeFinalUrl,
      streamUrl: `/api/movies/direct-stream/${session.token}`,
      token: session.token,
      filename: finalName,
      sizeLabel: detectedSizeLabel,
      contentType: contentType || 'video/mp4',
      contentLength,
      usedGDrive: false,
      needsRemux,
      hops,
    };
  };

  for (let hop = 0; hop < maxHops; hop++) {
    if (Date.now() > deadline) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        fallbackOpenUrl: currentUrl,
        error: 'Timed out while unwrapping Moviesda direct link.',
      };
    }

    if (!(await verifySafeUrl(currentUrl))) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe redirect hop from Moviesda.',
      };
    }

    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    try {
      const host = new URL(currentUrl).hostname.replace(/^www\./, '');
      if (hops[hops.length - 1] !== host) hops.push(host);
    } catch {
      // Ignore host label error
    }

    const ctrl = new AbortController();
    const timer = setTimeout(
      () => ctrl.abort(),
      Math.min(5500, Math.max(1000, deadline - Date.now()))
    );

    let res: MockableFetchResponse;
    try {
      const headers = buildStealthHeaders({
        url: currentUrl,
        referer: currentReferer,
        kind: 'html',
        profile: sessionProfile,
      });
      res = await fetcher(currentUrl, {
        method: 'GET',
        headers,
        signal: ctrl.signal,
      });
    } catch {
      clearTimeout(timer);
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        fallbackOpenUrl: currentUrl,
        error: 'Failed to connect to Moviesda download server.',
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel?.().catch(() => {});
      if (!loc) break;
      let nextUrl = '';
      try {
        nextUrl = new URL(encodeSpacesInUrl(loc), currentUrl).toString();
      } catch {
        break;
      }
      if (!(await verifySafeUrl(nextUrl))) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          error: 'Blocked unsafe redirect destination from Moviesda.',
        };
      }
      if (
        VIDEO_EXT_REGEX.test(nextUrl) ||
        /uptomkv\.ch\/files\/|r2\.cloudflarestorage\.com/i.test(nextUrl)
      ) {
        if (!hops.includes('Moviesda CDN Direct')) hops.push('Moviesda CDN Direct');
        return finalize(nextUrl, 'video/mp4', undefined, detectedFilename);
      }
      currentReferer = currentUrl;
      currentUrl = nextUrl;
      continue;
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const cd = res.headers.get('content-disposition') || '';
    const lenRaw = res.headers.get('content-length');
    const contentLength = lenRaw ? Number(lenRaw) : undefined;

    if (
      res.ok &&
      (ct.startsWith('video/') ||
        ct.includes('x-matroska') ||
        (VIDEO_EXT_REGEX.test(currentUrl) && !ct.includes('text/html')))
    ) {
      await res.body?.cancel?.().catch(() => {});
      const dispNameMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(cd);
      const dispName = dispNameMatch?.[1]
        ? decodeURIComponent(dispNameMatch[1].replace(/^["']|["']$/g, '').trim())
        : undefined;
      return finalize(currentUrl, ct || 'video/mp4', contentLength, dispName);
    }

    if (!res.ok) {
      await res.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        fallbackOpenUrl: currentUrl,
        error: `Moviesda server returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, MAX_HTML_BYTES);
    const $ = cheerio.load(html);

    const detailsText = $('.details').text().replace(/\s+/g, ' ').trim();
    const fileMatch =
      /File Name:\s*(.+?)(?=\s*(?:File Size:|Video Size:|Video Resolution:|Format:|Download Format:|Duration:|Added On:|$))/i.exec(
        detailsText
      );
    if (fileMatch?.[1]) {
      const cleanName = fileMatch[1].replace(/^Moviesda\.[a-z]+\s*-\s*/i, '').trim();
      if (cleanName.length >= 4) detectedFilename = cleanName;
    }
    const explicitSizeMatch =
      /File Size:\s*([\d.]+\s*(?:GB|MB|GiB|MiB))/i.exec(detailsText) ||
      SIZE_REGEX.exec(detailsText);
    if (explicitSizeMatch?.[1]) {
      detectedSizeLabel = explicitSizeMatch[1].replace(/([0-9.])([GM])/i, '$1 $2').toUpperCase();
    }

    // Check inline <video><source src="..."> if onestream player page is visited
    const videoSrc =
      $('video source[src]').first().attr('src') || $('video[src]').first().attr('src') || '';
    if (videoSrc) {
      try {
        const absVid = new URL(encodeSpacesInUrl(videoSrc), currentUrl).toString();
        if (await verifySafeUrl(absVid)) {
          return finalize(absVid, 'video/mp4', undefined, detectedFilename);
        }
      } catch {
        // Ignore invalid video src
      }
    }

    const candidates: Array<{ url: string; score: number }> = [];
    $('a[href]').each((_, el) => {
      const $el = $(el);
      const rawHref = ($el.attr('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
      let abs = '';
      try {
        abs = new URL(encodeSpacesInUrl(rawHref), currentUrl).toString();
      } catch {
        return;
      }
      if (!isSafeExternalHttpUrl(abs) || abs === currentUrl || visited.has(abs)) return;
      const lower = abs.toLowerCase();
      const text = $el.text().replace(/\s+/g, ' ').trim().toLowerCase();

      let score = 0;
      if (/download\.php\?(?:dl|url)=/i.test(lower)) score = 1000;
      else if (VIDEO_EXT_REGEX.test(lower)) score = 950;
      else if (/\/download\/page\/\d+/i.test(lower)) score = 900;
      else if (/\/download\/file\/\d+/i.test(lower)) score = 850;
      else if (/download\s*server/i.test(text)) score = 720;
      else if (/\/stream\/page\/\d+/i.test(lower)) score = 600;

      if (score > 0) candidates.push({ url: abs, score });
    });

    if (candidates.length === 0) break;
    candidates.sort((a, b) => b.score - a.score);
    currentReferer = currentUrl;
    currentUrl = candidates[0].url;
  }

  return {
    ok: false,
    usedGDrive: false,
    needsRemux: false,
    hops,
    fallbackOpenUrl: currentUrl,
    error: 'Could not unwrap a direct MP4 link from Moviesda.',
  };
}
