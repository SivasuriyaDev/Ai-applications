import * as cheerio from 'cheerio';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import { assertSafeExternalUrlWithDns } from '../utils/ssrfGuard.ts';
import { buildStealthHeaders, pickBrowserProfile, throttledFetch } from '../utils/stealthHttpClient.ts';
import {
  normalizeMovieTitleForMatch,
  registerDirectStreamSession,
  type HopFetcher,
  type MockableFetchResponse,
  type MultiHopResolveResult,
} from './tamilMvDirectResolver.ts';
import type { MovieCatalogItem } from './moviesTypes.ts';
import {
  discoverActiveMirrorOrigin,
  getCachedMirrorOrigin,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
} from './domainMirrorManager.ts';

export const DEFAULT_KUTTYMOVIES_MIRROR = 'https://www.kuttymovies.love';

export function getActiveKuttyMoviesBaseUrl(): string {
  return getCachedMirrorOrigin('kuttymovies');
}

const KUTTYMOVIES_HOST_REGEX =
  /(?:^|\.)(?:kuttymovies(?:hd|web|tv|app|\d*)|downloadkutty|kuttyload)\.[a-z0-9-]+$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)/i;
const RESOLUTION_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SIZE_REGEX = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i;
const YEAR_REGEX = /\b(19\d{2}|20\d{2})\b/;
const MAX_HTML_BYTES = 750_000;
const CATALOG_CACHE_TTL_MS = 20 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

export interface KuttyMoviesListingEntry {
  id: string;
  slug: string;
  url: string;
  title: string;
  year?: string;
  qualityBadge?: string;
  posterUrl?: string;
  isDubbed: boolean;
}

export interface KuttyMoviesDirectLinkCandidate {
  downloadPageUrl: string;
  sourcePageUrl: string;
  title: string;
  qualityLabel: string;
  sizeLabel?: string;
  filename: string;
  priorityScore: number;
}

export interface KuttyMoviesFetchOptions {
  maxPages?: number;
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
  skipCache?: boolean;
}

export interface KuttyMoviesSearchOptions {
  title: string;
  year?: string;
  moviePageUrl?: string;
  maxResults?: number;
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
  skipCache?: boolean;
}

export interface KuttyMoviesResolveOptions {
  referer?: string;
  maxHops?: number;
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
}

let cachedCatalog: { items: KuttyMoviesListingEntry[]; fetchedAt: number } | null = null;
const movieSearchCache = new Map<
  string,
  { items: KuttyMoviesDirectLinkCandidate[]; fetchedAt: number }
>();

function encodeSpacesInUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/ /g, '%20');
}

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

export function isKuttyMoviesRelatedUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const encoded = encodeSpacesInUrl(rawUrl);
  if (!isSafeExternalHttpUrl(encoded)) return false;
  try {
    const host = new URL(encoded).hostname.toLowerCase();
    return KUTTYMOVIES_HOST_REGEX.test(host);
  } catch {
    return false;
  }
}

export function normalizeKuttyMoviesQualityLabel(text: string): string {
  if (/\b(?:1920x1080|full[\s._-]*hd|fhd)\b/i.test(text)) return '1080p';
  if (/\b(?:1280x720)\b/i.test(text)) return '720p';
  if (/\b(?:640x360|360x\d{3})\b/i.test(text)) return '360p';
  const m = RESOLUTION_REGEX.exec(text)?.[1]?.toUpperCase();
  if (!m) return 'HD';
  if (m === '2160P' || m === '4K') return '4K';
  if (m === '1440P') return '1440p';
  if (m === '1080P') return '1080p';
  if (m === '720P') return '720p';
  if (m === '576P') return '576p';
  if (m === '480P') return '480p';
  if (m === '360P') return '360p';
  return 'HD';
}

function qualityScore(q: string): number {
  switch (q) {
    case '1080p':
      return 340;
    case '720p':
      return 260;
    case 'HD':
      return 180;
    case '4K':
      return 140;
    case '480p':
      return 110;
    case '360p':
      return 70;
    default:
      return 120;
  }
}

export function slugifyKuttyMoviesTitle(rawTitle: string): string {
  const preStripped = rawTitle
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/\b(?:tamil|dubbed|hdrip|web-?dl|bluray|dvdrip|movie)\b/gi, ' ');
  const cleaned = normalizeMovieTitleForMatch(preStripped)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (cleaned) return cleaned;
  return rawTitle
    .toLowerCase()
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function buildKuttyMoviesSlugCandidates(
  origin: string,
  title: string,
  year?: string
): string[] {
  const base = origin.replace(/\/+$/, '');
  const primarySlug = slugifyKuttyMoviesTitle(title);
  const altSlug = normalizeMovieTitleForMatch(title)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  const dashSlug = primarySlug.replace(/_/g, '-');
  const slugs = Array.from(new Set([primarySlug, altSlug, dashSlug].filter((s) => s.length >= 2)));
  const cleanYear = year?.match(YEAR_REGEX)?.[1];
  const urls: string[] = [];

  for (const s of slugs) {
    if (cleanYear) {
      urls.push(`${base}/kuttymovies/${s}_${cleanYear}.html`);
      urls.push(`${base}/kuttymovies/${s}_${cleanYear}_movie.html`);
      urls.push(`${base}/kuttymovies/${s}_(${cleanYear}).html`);
    }
    urls.push(`${base}/kuttymovies/${s}.html`);
    urls.push(`${base}/kuttymovies/${s}_movie.html`);
  }
  return Array.from(new Set(urls));
}

function isCategoryOrNavKuttyUrl(lowerUrl: string, text: string): boolean {
  if (/\/(?:tamil_new_movies|tamil_dubbed_new_movies|english_new_movies|kuttymovies_)/i.test(lowerUrl)) {
    return true;
  }
  if (/\/kuttymovies\/(?:download_)?tamil_.*movies/i.test(lowerUrl)) return true;
  if (/\/kuttymovies\/\d+\.html$/i.test(lowerUrl)) return true;
  if (/\/movies\/download\/\d+/i.test(lowerUrl)) return true;
  if (/[?&]page=\d+/i.test(lowerUrl)) return true;
  if (/^(home|contact us|dmca|privacy policy|top|next|prev|\d+)$/i.test(text.trim())) return true;
  return false;
}

export function cleanKuttyMoviesListingTitle(rawText: string): {
  title: string;
  year?: string;
  qualityBadge?: string;
  isDubbed: boolean;
} {
  const year = YEAR_REGEX.exec(rawText)?.[1];
  const qualityBadge = /\b(HDTV|HDRip|WEB-DL|WEBRip|BluRay|PreDVD|DVDRip|HQ\s*PreDVD|HQ\s*DVDScr)\b/i.exec(
    rawText
  )?.[1];
  const isDubbed = /\bdubbed\b/i.test(rawText);

  let title = rawText
    .replace(/\bdownload\s*now\b/gi, ' ')
    .replace(/\bmovie\s*latest\s*added\b/gi, ' ')
    .replace(/\blatest\s*added\b/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(?:19|20)\d{2}\s*\).*/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b.*/g, ' ')
    .replace(/\b(?:HDTV|HDRip|WEB-?DL|WEBRip|BluRay|PreDVD|DVDRip|Tamil\s*Dubbed|Tamil|English)\b.*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!title) {
    title = rawText.replace(/\s+/g, ' ').trim();
  }

  return { title, year, qualityBadge, isDubbed };
}

export function extractKuttyMoviesFromListingHtml(
  html: string,
  baseUrl: string,
  isDubbedHint = false
): KuttyMoviesListingEntry[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const entries: KuttyMoviesListingEntry[] = [];

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const rawHref = ($el.attr('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
    let absUrl = '';
    try {
      absUrl = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    if (!isSafeExternalHttpUrl(absUrl)) return;
    const lowerUrl = absUrl.toLowerCase();
    if (!lowerUrl.includes('/kuttymovies/')) return;
    if (seen.has(absUrl)) return;

    const anchorText = $el.text().replace(/\s+/g, ' ').trim();
    if (isCategoryOrNavKuttyUrl(lowerUrl, anchorText)) return;

    let displayBlockText = anchorText;
    if (/^(?:download\s*now|watch\s*now|view|click\s*here)$/i.test(anchorText) || anchorText.length < 4) {
      const $container = $el.closest('.menu, .list, li, tr, div');
      const boldText = $container.find('b').first().text().replace(/\s+/g, ' ').trim();
      const containerText = $container.text().replace(/\s+/g, ' ').trim();
      displayBlockText = boldText.length >= 4 ? boldText : containerText;
    }

    if (!displayBlockText || displayBlockText.length < 3) return;
    const cleaned = cleanKuttyMoviesListingTitle(displayBlockText);
    if (!cleaned.title || cleaned.title.length < 2) return;

    const slug =
      lowerUrl
        .replace(/.*\/kuttymovies\//i, '')
        .replace(/\.html?.*$/i, '')
        .replace(/[^a-z0-9_-]+/g, '') || slugifyKuttyMoviesTitle(cleaned.title);

    seen.add(absUrl);
    entries.push({
      id: `km:${slug}`,
      slug,
      url: absUrl,
      title: cleaned.title,
      year: cleaned.year || YEAR_REGEX.exec(lowerUrl)?.[1],
      qualityBadge: cleaned.qualityBadge || 'HDRip',
      isDubbed: isDubbedHint || cleaned.isDubbed || /dubbed/i.test(baseUrl),
    });
  });

  return entries;
}

export function kuttyMoviesEntryToCatalogItem(entry: KuttyMoviesListingEntry): MovieCatalogItem {
  return {
    id: entry.id,
    topicUrl: entry.url,
    name: entry.title,
    posterUrl: entry.posterUrl,
    backgroundUrl: entry.posterUrl,
    releaseYear: entry.year,
    description: `${entry.title}${entry.year ? ` (${entry.year})` : ''} · KuttyMovies ${entry.isDubbed ? 'Tamil Dubbed' : 'Tamil'} ${entry.qualityBadge || 'HD'}`,
    catalogSource: 'KuttyMovies · Direct',
    qualityBadge: entry.qualityBadge || 'HD',
    audioBadge: entry.isDubbed ? 'TAMIL DUB' : 'TAMIL',
    isMultiAudio: false,
    hasTamilAudio: true,
    isSeries: false,
    isDubbed: entry.isDubbed,
    isDailyRelease: true,
    contentCategory: entry.isDubbed ? 'dubbed_movie' : 'tamil_movie',
  };
}

export function scoreKuttyMoviesTitleMatch(
  targetTitle: string,
  targetYear: string | undefined,
  candidateTitle: string,
  candidateUrl: string
): number {
  const normTarget = normalizeMovieTitleForMatch(targetTitle);
  const urlSlug = candidateUrl
    .replace(/.*\/kuttymovies\//i, '')
    .replace(/\.html?.*$/i, '')
    .replace(/_(?:19|20)\d{2}$/i, '')
    .replace(/[_-]+/g, ' ');
  const normCandTitle = normalizeMovieTitleForMatch(candidateTitle);
  const normCandSlug = normalizeMovieTitleForMatch(urlSlug);
  const normCand = normCandTitle || normCandSlug;
  if (!normTarget || !normCand) return 0;

  const tSeq = /\b([2-9])\s*$/.exec(normTarget)?.[1] ?? null;
  const cSeq = /\b([2-9])\s*$/.exec(normCand)?.[1] ?? null;
  if (tSeq !== cSeq) return 0;

  let score = 0;
  if (normTarget === normCandTitle || normTarget === normCandSlug) {
    score += 1000;
  } else {
    const targetTokens = normTarget.split(' ').filter((t) => t.length >= 1);
    const candTokens = normCand.split(' ').filter((t) => t.length >= 1);
    if (targetTokens.length <= 1 || candTokens.length <= 1) {
      return 0;
    }
    const candSet = new Set(candTokens);
    let overlap = 0;
    for (const tok of new Set(targetTokens)) {
      if (candSet.has(tok)) overlap++;
    }
    const recall = overlap / new Set(targetTokens).size;
    const precision = overlap / new Set(candTokens).size;
    if (recall === 1 && precision >= 0.8) score += 880;
    else if (recall >= 0.8 && precision >= 0.75) score += 680;
    else return 0;
  }

  const targetYr = targetYear?.match(YEAR_REGEX)?.[1];
  const candYr = YEAR_REGEX.exec(`${candidateTitle} ${candidateUrl}`)?.[1];
  if (targetYr && candYr) {
    const diff = Math.abs(Number(targetYr) - Number(candYr));
    if (diff === 0) score += 320;
    else if (diff === 1) score += 40;
    else score -= 900;
  }

  return score;
}

export interface KuttyMoviesDetailParsed {
  posterUrl?: string;
  downloadLinks: KuttyMoviesDirectLinkCandidate[];
  childPages: Array<{ url: string; label: string; priorityScore: number }>;
}

export function parseKuttyMoviesDetailPageHtml(
  html: string,
  pageUrl: string
): KuttyMoviesDetailParsed {
  const $ = cheerio.load(html);
  const downloadLinks: KuttyMoviesDirectLinkCandidate[] = [];
  const childPages: Array<{ url: string; label: string; priorityScore: number }> = [];
  const seenDownloads = new Set<string>();
  const seenChildren = new Set<string>();

  let posterUrl: string | undefined;
  const posterSrc = ($('img.pr').first().attr('src') || $('meta[property="og:image"]').attr('content') || '').trim();
  if (posterSrc) {
    try {
      const absPoster = new URL(posterSrc, pageUrl).toString();
      if (isSafeExternalHttpUrl(absPoster)) posterUrl = absPoster;
    } catch {
      // ignore
    }
  }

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
    if (!isSafeExternalHttpUrl(absUrl) || absUrl === pageUrl) return;
    const lowerAbs = absUrl.toLowerCase();
    const label = $el.text().replace(/\s+/g, ' ').trim();
    if (!label) return;
    if (/^(home|contact us|dmca|privacy policy|top)$/i.test(label)) return;

    // Direct /movies/download/<id> link
    if (/\/movies\/download\/\d+/i.test(lowerAbs)) {
      if (seenDownloads.has(absUrl)) return;
      if (/\b(trailer|teaser|sample)\b/i.test(label)) return;
      seenDownloads.add(absUrl);

      const q = normalizeKuttyMoviesQualityLabel(`${label} ${pageUrl}`);
      const sizeMatch = SIZE_REGEX.exec(label);
      const priorityScore = qualityScore(q) + (/\bsingle[\s._-]*part\b/i.test(label) ? 60 : 0);
      const cleanName = label.replace(/\.mp4$/i, '').trim() || 'KuttyMovies Direct';

      downloadLinks.push({
        downloadPageUrl: absUrl,
        sourcePageUrl: pageUrl,
        title: cleanName,
        qualityLabel: q,
        sizeLabel: sizeMatch?.[1]?.toUpperCase(),
        filename: /\.mp4$/i.test(label) ? label : `${cleanName}.mp4`,
        priorityScore,
      });
      return;
    }

    // Folder sub-pages (/kuttymovies/<numericId>.html)
    if (/\/kuttymovies\/\d+\.html$/i.test(lowerAbs)) {
      if (seenChildren.has(absUrl)) return;
      if (/\b(trailer|teaser|sample)\b/i.test(label)) return;
      seenChildren.add(absUrl);

      const q = normalizeKuttyMoviesQualityLabel(label);
      let priority = qualityScore(q);
      if (/\b(hdrip|web-?dl|bluray|hq|original)\b/i.test(label)) priority += 140;
      if (/\bsingle\s*part\b/i.test(label)) priority += 50;
      childPages.push({ url: absUrl, label, priorityScore: priority });
    }
  });

  downloadLinks.sort((a, b) => b.priorityScore - a.priorityScore);
  childPages.sort((a, b) => b.priorityScore - a.priorityScore);
  return { posterUrl, downloadLinks, childPages };
}

async function fetchHtmlWithGuards(
  url: string,
  options: {
    referer?: string;
    timeoutMs: number;
    fetcher: HopFetcher;
    verifySafeUrl: (candidate: string) => Promise<boolean>;
    sessionProfile: ReturnType<typeof pickBrowserProfile>;
  }
): Promise<{ ok: boolean; status: number; finalUrl: string; html: string }> {
  let currentUrl = url;
  let currentReferer = options.referer;
  const deadline = Date.now() + options.timeoutMs;

  for (let hop = 0; hop < 4; hop++) {
    if (!(await options.verifySafeUrl(currentUrl))) {
      return { ok: false, status: 403, finalUrl: currentUrl, html: '' };
    }
    const remaining = Math.max(800, deadline - Date.now());
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), remaining);
    try {
      const headers = buildStealthHeaders({
        url: currentUrl,
        referer: currentReferer,
        kind: 'html',
        profile: options.sessionProfile,
      });
      const res = await options.fetcher(currentUrl, {
        method: 'GET',
        headers,
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel?.().catch(() => {});
        if (!loc) return { ok: false, status: res.status, finalUrl: currentUrl, html: '' };
        currentReferer = currentUrl;
        currentUrl = encodeSpacesInUrl(new URL(loc, currentUrl).toString());
        continue;
      }

      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        return { ok: false, status: res.status, finalUrl: currentUrl, html: '' };
      }

      const html = (await res.text()).slice(0, MAX_HTML_BYTES);
      return { ok: true, status: res.status, finalUrl: res.url || currentUrl, html };
    } catch {
      clearTimeout(timer);
      return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
    }
  }
  return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
}

export async function fetchKuttyMoviesCatalog(
  options: KuttyMoviesFetchOptions = {}
): Promise<KuttyMoviesListingEntry[]> {
  const useDefaultFetcher = !options.fetcher;
  if (
    !options.skipCache &&
    useDefaultFetcher &&
    cachedCatalog &&
    Date.now() - cachedCatalog.fetchedAt < CATALOG_CACHE_TTL_MS
  ) {
    return cachedCatalog.items;
  }

  const fetcher = options.fetcher || getDefaultFetcher();
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxPages = Math.max(1, Math.min(4, options.maxPages ?? 3));
  const sessionProfile = pickBrowserProfile();
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  let mirrorOrigin = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('kuttymovies', { timeoutMs: 3500 }).catch(() => getActiveKuttyMoviesBaseUrl())
    : DEFAULT_KUTTYMOVIES_MIRROR;

  const fetchCatalogFromOrigin = async (origin: string): Promise<KuttyMoviesListingEntry[]> => {
    const pages = [
      { path: '/tamil_new_movies', isDubbed: false },
      { path: '/tamil_dubbed_new_movies', isDubbed: true },
      { path: '/english_new_movies', isDubbed: false },
    ].slice(0, maxPages);

    const chunks = await Promise.all(
      pages.map(async (pg) => {
        const target = `${origin.replace(/\/+$/, '')}${pg.path}`;
        const res = await fetchHtmlWithGuards(target, {
          referer: `${origin}/`,
          timeoutMs,
          fetcher,
          verifySafeUrl,
          sessionProfile,
        });
        if (!res.ok || !res.html) return [];
        if (useDefaultFetcher && isAllowedMirrorOrigin('kuttymovies', res.finalUrl)) {
          void recordDiscoveredMirror('kuttymovies', res.finalUrl, 'redirect', {
            dnsChecker: verifySafeUrl,
          });
        }
        return extractKuttyMoviesFromListingHtml(res.html, res.finalUrl, pg.isDubbed);
      })
    );
    const deduped = new Map<string, KuttyMoviesListingEntry>();
    for (const item of chunks.flat()) {
      if (!deduped.has(item.id)) deduped.set(item.id, item);
    }
    return Array.from(deduped.values());
  };

  let items = await fetchCatalogFromOrigin(mirrorOrigin);
  if (items.length === 0 && useDefaultFetcher) {
    const rotated = await markMirrorUnhealthyAndRotate('kuttymovies', mirrorOrigin, {
      timeoutMs: 3500,
    });
    if (rotated && rotated !== mirrorOrigin) {
      mirrorOrigin = rotated;
      items = await fetchCatalogFromOrigin(mirrorOrigin);
    }
  }

  if (useDefaultFetcher && items.length > 0) {
    cachedCatalog = { items, fetchedAt: Date.now() };
  }
  return items;
}

export async function searchKuttyMoviesDirectMovies(
  options: KuttyMoviesSearchOptions
): Promise<KuttyMoviesDirectLinkCandidate[]> {
  const rawTitle = (options.title || '').trim();
  if (rawTitle.length < 2 && !options.moviePageUrl) return [];

  const maxResults = options.maxResults ?? 6;
  const timeoutMs = options.timeoutMs ?? 6500;
  const deadline = Date.now() + timeoutMs;
  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const sessionProfile = pickBrowserProfile();

  const verifySafeUrl = async (candidate: string) => {
    const encoded = encodeSpacesInUrl(candidate);
    if (!isSafeExternalHttpUrl(encoded)) return false;
    if (options.dnsChecker) return options.dnsChecker(encoded);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(encoded);
    return true;
  };

  const cacheKey = `${normalizeMovieTitleForMatch(rawTitle)}|${options.year || ''}|${options.moviePageUrl || ''}`;
  if (!options.skipCache && useDefaultFetcher) {
    const hit = movieSearchCache.get(cacheKey);
    if (hit && Date.now() - hit.fetchedAt < SEARCH_CACHE_TTL_MS) {
      return hit.items;
    }
  }

  let mirrorOrigin = useDefaultFetcher
    ? await discoverActiveMirrorOrigin('kuttymovies', {
        timeoutMs: Math.min(2800, Math.max(1200, deadline - Date.now())),
      }).catch(() => getActiveKuttyMoviesBaseUrl())
    : DEFAULT_KUTTYMOVIES_MIRROR;

  const cleanYear = options.year?.match(YEAR_REGEX)?.[1];
  const matchedPages = new Map<string, { url: string; html?: string; score: number }>();

  if (options.moviePageUrl && isKuttyMoviesRelatedUrl(options.moviePageUrl)) {
    matchedPages.set(options.moviePageUrl, { url: options.moviePageUrl, score: 1500 });
  }

  const discoverOnOrigin = async (origin: string): Promise<boolean> => {
    const slugUrls = buildKuttyMoviesSlugCandidates(origin, rawTitle, cleanYear);
    const listUrls = [
      `${origin}/tamil_new_movies`,
      `${origin}/tamil_dubbed_new_movies`,
    ];
    if (cleanYear) {
      listUrls.push(`${origin}/kuttymovies/tamil_${cleanYear}_movies.html`);
      listUrls.push(`${origin}/kuttymovies/tamil_${cleanYear}_dubbed_movies.html`);
    }

    let anyOk = false;
    const probeTasks = slugUrls.slice(0, 4).map(async (u) => {
      const rem = deadline - Date.now();
      if (rem <= 600) return;
      const res = await fetchHtmlWithGuards(u, {
        referer: `${origin}/`,
        timeoutMs: Math.min(3200, rem),
        fetcher,
        verifySafeUrl,
        sessionProfile,
      });
      if (res.ok && res.html && /\/kuttymovies\/\d+\.html|\/movies\/download\/\d+/i.test(res.html)) {
        anyOk = true;
        matchedPages.set(res.finalUrl, { url: res.finalUrl, html: res.html, score: 1200 });
      }
    });

    const listTasks = listUrls.map(async (idxUrl) => {
      const rem = deadline - Date.now();
      if (rem <= 600) return;
      const res = await fetchHtmlWithGuards(idxUrl, {
        referer: `${origin}/`,
        timeoutMs: Math.min(3200, rem),
        fetcher,
        verifySafeUrl,
        sessionProfile,
      });
      if (!res.ok || !res.html) return;
      anyOk = true;
      const items = extractKuttyMoviesFromListingHtml(res.html, res.finalUrl);
      for (const item of items) {
        const sc = scoreKuttyMoviesTitleMatch(rawTitle, cleanYear, item.title, item.url);
        if (sc >= 620) {
          const prev = matchedPages.get(item.url);
          if (!prev || sc > prev.score) {
            matchedPages.set(item.url, { url: item.url, html: prev?.html, score: sc });
          }
        }
      }
    });

    await Promise.all([...probeTasks, ...listTasks]);
    return anyOk;
  };

  const hadOk = await discoverOnOrigin(mirrorOrigin);
  if (!hadOk && matchedPages.size === 0 && useDefaultFetcher && deadline - Date.now() > 2200) {
    const rotated = await markMirrorUnhealthyAndRotate('kuttymovies', mirrorOrigin, {
      timeoutMs: Math.min(3000, Math.max(1000, deadline - Date.now() - 600)),
    });
    if (rotated && rotated !== mirrorOrigin) {
      mirrorOrigin = rotated;
      await discoverOnOrigin(mirrorOrigin);
    }
  }

  const topPages = Array.from(matchedPages.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
  if (topPages.length === 0) return [];

  const collected = new Map<string, KuttyMoviesDirectLinkCandidate>();
  const visited = new Set<string>();
  let budget = 10;

  for (const root of topPages) {
    const queue: Array<{ url: string; html?: string; depth: number; priority: number }> = [
      { url: root.url, html: root.html, depth: 0, priority: 1000 },
    ];
    while (queue.length > 0 && budget > 0 && Date.now() < deadline - 350) {
      queue.sort((a, b) => b.priority - a.priority);
      const node = queue.shift()!;
      if (visited.has(node.url)) continue;
      visited.add(node.url);

      let html = node.html;
      if (!html) {
        budget--;
        const res = await fetchHtmlWithGuards(node.url, {
          referer: `${mirrorOrigin}/`,
          timeoutMs: Math.min(3000, Math.max(700, deadline - Date.now())),
          fetcher,
          verifySafeUrl,
          sessionProfile,
        });
        if (!res.ok || !res.html) continue;
        html = res.html;
      }

      const parsed = parseKuttyMoviesDetailPageHtml(html, node.url);
      for (const dl of parsed.downloadLinks) {
        if (!collected.has(dl.downloadPageUrl)) {
          collected.set(dl.downloadPageUrl, dl);
        }
      }
      if (node.depth < 3) {
        for (const child of parsed.childPages.slice(0, 4)) {
          if (!visited.has(child.url)) {
            queue.push({
              url: child.url,
              depth: node.depth + 1,
              priority: child.priorityScore,
            });
          }
        }
      }
    }
  }

  const results = Array.from(collected.values())
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, maxResults);

  if (useDefaultFetcher && results.length > 0) {
    if (movieSearchCache.size > 200) movieSearchCache.clear();
    movieSearchCache.set(cacheKey, { items: results, fetchedAt: Date.now() });
  }
  return results;
}

/**
 * Unwraps KuttyMovies' 4-hop direct MP4 chain:
 *   https://www.kuttymovies.love/movies/download/<id>
 *     -> https://page.downloadkutty.xyz/download-page/<id>
 *     -> https://download.downloadkutty.xyz/download/<id>
 *     -> https://y7.kuttyload.xyz/dload/dlshr.php?t=...&e=...&f=...
 *     -> <a href>/<iframe src> https://y7.kuttyload.xyz/downloadshr/.../<Movie>.mp4
 */
export async function resolveKuttyMoviesDownloadUrl(
  initialUrl: string,
  options: KuttyMoviesResolveOptions = {}
): Promise<MultiHopResolveResult> {
  const maxHops = options.maxHops ?? 8;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const deadline = Date.now() + timeoutMs;
  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const sessionProfile = pickBrowserProfile();
  const sessionUa = sessionProfile.userAgent;

  const verifySafeUrl = async (candidate: string) => {
    const encoded = encodeSpacesInUrl(candidate);
    if (!isSafeExternalHttpUrl(encoded)) return false;
    if (options.dnsChecker) return options.dnsChecker(encoded);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(encoded);
    return true;
  };

  if (!(await verifySafeUrl(initialUrl))) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [],
      error: 'Unsafe or invalid KuttyMovies URL.',
    };
  }

  let currentUrl = encodeSpacesInUrl(initialUrl);
  let currentReferer =
    options.referer && (await verifySafeUrl(options.referer))
      ? encodeSpacesInUrl(options.referer)
      : undefined;
  const visited = new Set<string>();
  const hops: string[] = [];
  let detectedFilename: string | undefined;
  let detectedSizeLabel: string | undefined;

  const finalize = async (
    rawFinalUrl: string,
    contentType?: string,
    contentLength?: number,
    explicitFilename?: string
  ): Promise<MultiHopResolveResult> => {
    const safeFinalUrl = encodeSpacesInUrl(rawFinalUrl);
    if (!(await verifySafeUrl(safeFinalUrl))) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe final video host from KuttyMovies.',
      };
    }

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
        error: 'Timed out while unwrapping KuttyMovies direct link.',
      };
    }

    if (!(await verifySafeUrl(currentUrl))) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe redirect hop from KuttyMovies.',
      };
    }

    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);

    try {
      const host = new URL(currentUrl).hostname.replace(/^www\./, '');
      if (hops[hops.length - 1] !== host) hops.push(host);
    } catch {
      // ignore
    }

    if (VIDEO_EXT_REGEX.test(currentUrl)) {
      return finalize(currentUrl, 'video/mp4', undefined, detectedFilename);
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
        error: 'Failed to connect to KuttyMovies download server.',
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
        nextUrl = encodeSpacesInUrl(new URL(loc, currentUrl).toString());
      } catch {
        break;
      }
      if (!(await verifySafeUrl(nextUrl))) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          error: 'Blocked unsafe redirect destination from KuttyMovies.',
        };
      }
      if (VIDEO_EXT_REGEX.test(nextUrl)) {
        if (!hops.includes('KuttyLoad Direct')) hops.push('KuttyLoad Direct');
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
      const dispMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(cd);
      const dispName = dispMatch?.[1]
        ? decodeURIComponent(dispMatch[1].replace(/^["']|["']$/g, '').trim())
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
        error: `KuttyMovies server returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, MAX_HTML_BYTES);
    const $ = cheerio.load(html);

    // Extract Movie Name / Size from KuttyMovies /movies/download/<id> info table
    const pageText = $('.menu1, table').text().replace(/\s+/g, ' ').trim();
    const nameMatch = /Movie\s*Name\s*[:\-]?\s*(.+?)(?=\s*(?:Movie\s*Size|Download\s*Server|Format|$))/i.exec(
      pageText
    );
    if (nameMatch?.[1]) {
      const cleanName = nameMatch[1].trim();
      if (cleanName.length >= 4) {
        detectedFilename = /\.mp4$/i.test(cleanName) ? cleanName : `${cleanName}.mp4`;
      }
    }
    const sizeMatch = /Movie\s*Size\s*[:\-]?\s*([\d.]+\s*(?:GB|MB|GiB|MiB))/i.exec(pageText) || SIZE_REGEX.exec(pageText);
    if (sizeMatch?.[1]) {
      detectedSizeLabel = sizeMatch[1].replace(/([0-9.])([GM])/i, '$1 $2').toUpperCase();
    }

    const candidates: Array<{ url: string; score: number; isVideo: boolean }> = [];

    const pushCandidate = (rawTarget: string | undefined, baseScore: number, label = '') => {
      if (!rawTarget) return;
      const trimmed = rawTarget.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) return;
      let abs = '';
      try {
        abs = encodeSpacesInUrl(new URL(trimmed, currentUrl).toString());
      } catch {
        return;
      }
      if (!isSafeExternalHttpUrl(abs) || abs === currentUrl || visited.has(abs)) return;

      const lower = abs.toLowerCase();
      const textLower = label.toLowerCase();
      const isDirectVideo = VIDEO_EXT_REGEX.test(lower) || /\/downloadshr\//i.test(lower);

      let score = baseScore;
      if (isDirectVideo) score += 1000;
      else if (/dlshr\.php/i.test(lower)) score += 900;
      else if (/download\.downloadkutty|\/download\/\d+/i.test(lower)) score += 850;
      else if (/download-page\/\d+|downloadkutty/i.test(lower)) score += 800;
      else if (/download\s*server|click\s*here\s*to\s*download/i.test(textLower)) score += 700;
      else return;

      candidates.push({ url: abs, score, isVideo: isDirectVideo });
    };

    $('a[href]').each((_, el) => {
      pushCandidate($(el).attr('href'), 20, $(el).text().replace(/\s+/g, ' ').trim());
    });
    $('iframe[src], video[src], video source[src]').each((_, el) => {
      pushCandidate($(el).attr('src'), 10);
    });

    if (candidates.length === 0) break;
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (best.isVideo) {
      if (!hops.includes('KuttyLoad Direct')) hops.push('KuttyLoad Direct');
      return finalize(best.url, 'video/mp4', undefined, detectedFilename);
    }

    currentReferer = currentUrl;
    currentUrl = best.url;
  }

  return {
    ok: false,
    usedGDrive: false,
    needsRemux: false,
    hops,
    fallbackOpenUrl: currentUrl,
    error: 'Could not unwrap a direct MP4 link from KuttyMovies.',
  };
}
