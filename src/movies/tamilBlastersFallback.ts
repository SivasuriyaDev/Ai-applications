import crypto from 'crypto';
import * as cheerio from 'cheerio';
import { assertSafeExternalUrlWithDns } from '../utils/ssrfGuard.ts';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import { stealthFetchJson, stealthFetchTextWithMeta, throttledFetch } from '../utils/stealthHttpClient.ts';
import {
  discoverActiveMirrorOrigin,
  getCachedMirrorOrigin,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';
import {
  registerDirectStreamSession,
  type MockableFetchResponse,
  type MultiHopResolveResult,
} from './tamilMvDirectResolver.ts';
import type {
  MovieCatalogItem,
  MovieCategorySection,
  MovieStreamOption,
} from './moviesTypes.ts';

export const TAMILBLASTERS_BASE = 'https://www.tamilblasters.store';
export function getActiveTamilBlastersBase(): string {
  return getCachedMirrorOrigin('tamilblasters');
}

const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const SERIES_REGEX = /\b(s\d{1,3}\s*ep|ep\s*\(\d+|bigg\s*boss|season\s*\d+)\b/i;
const QUALITY_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SIZE_REGEX = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i;
const VIDEO_FILE_REGEX = /\.(mkv|mp4|webm|m4v|avi|mov)(?:[?#]|$)/i;

const LANGUAGE_TOKEN_MAP: Array<[RegExp, string]> = [
  [/\b(?:tamil|tam)\b/i, 'Tamil'],
  [/\b(?:telugu|tel)\b/i, 'Telugu'],
  [/\b(?:hindi|hin)\b/i, 'Hindi'],
  [/\b(?:malayalam|mal)\b/i, 'Malayalam'],
  [/\b(?:kannada|kan)\b/i, 'Kannada'],
  [/\b(?:english|eng)\b/i, 'English'],
  [/\b(?:gujarati|guj)\b/i, 'Gujarati'],
  [/\b(?:korean|kor)\b/i, 'Korean'],
  [/\b(?:japanese|jap)\b/i, 'Japanese'],
  [/\b(?:spanish|spa)\b/i, 'Spanish'],
];

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'movie',
  'film',
  'full',
  'download',
  'tamil',
  'telugu',
  'hindi',
  'malayalam',
  'kannada',
  'english',
  'dubbed',
  'tam',
  'tel',
  'hin',
  'mal',
  'kan',
  'eng',
  'guj',
]);

export interface TamilBlastersParsedEntry {
  slug: string;
  topicUrl: string;
  rawTitle: string;
  cleanName: string;
  year?: string;
  posterUrl?: string;
  audioLanguages: string[];
  isSeries: boolean;
  isTamil: boolean;
  isMultiAudio: boolean;
  isHollywood: boolean;
  isDubbed: boolean;
}

export interface TamilBlastersCatalogBundle {
  expiresAt: number;
  syncedAt: number;
  signature: string;
  tamil: MovieCatalogItem[];
  hollywood: MovieCatalogItem[];
  dubbed: MovieCatalogItem[];
  sections: MovieCategorySection[];
  mirrorUsed: string | null;
}

export type TamilBlastersHopFetcher = (
  url: string,
  init: {
    method: 'GET' | 'HEAD';
    headers: Record<string, string>;
    signal?: AbortSignal;
    redirect?: 'manual' | 'follow';
  }
) => Promise<MockableFetchResponse>;

export function sanitizeTrustedTamilBlastersUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!isAllowedMirrorOrigin('tamilblasters', parsed.origin)) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function isTamilBlastersRelatedUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!isSafeExternalHttpUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (isAllowedMirrorOrigin('tamilblasters', parsed.origin)) return true;
    const pathLower = `${parsed.pathname}${parsed.search}`.toLowerCase();
    // Swissupload-style wrapper links referenced directly from 1TamilBlasters movie pages
    return pathLower.includes('/files/') && pathLower.includes('1tamilblasters');
  } catch {
    return false;
  }
}

export function extractTamilBlastersAudioLanguages(rawText: string): string[] {
  const langs: string[] = [];
  for (const [regex, label] of LANGUAGE_TOKEN_MAP) {
    if (regex.test(rawText) && !langs.includes(label)) {
      langs.push(label);
    }
  }
  return langs;
}

function cleanTamilBlastersTitle(rawTitle: string): {
  title: string;
  year?: string;
  isSeries: boolean;
} {
  const normalized = rawTitle.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const isSeries = SERIES_REGEX.test(normalized);
  const yearMatch = /\((19\d{2}|20\d{2})\)/.exec(normalized);
  const year = yearMatch?.[1];
  let title = yearMatch
    ? normalized.slice(0, yearMatch.index).trim()
    : normalized
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\b(tamil|telugu|hindi|malayalam|kannada|english|tam|tel|hin|mal|kan|eng|guj|season\s*\d+|s\d+|ep.*)\b.*$/i, '')
        .trim();
  title = title.replace(/[-–:\[\]\s]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!title) title = normalized;
  return { title, year, isSeries };
}

function sanitizeSafePosterUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!isSafeExternalHttpUrl(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function parseTamilBlastersCatalogHtml(html: string): TamilBlastersParsedEntry[] {
  const $ = cheerio.load(html);
  const entries: TamilBlastersParsedEntry[] = [];
  const seenSlugs = new Set<string>();

  $('article').each((_, el) => {
    const $art = $(el);
    const titleAnchor = $art.find('h2 a, h3 a').first();
    const imageAnchor = $art.find('a.post-card-image').first();
    const rawHref = (titleAnchor.attr('href') || imageAnchor.attr('href') || '').trim();
    const topicUrl = sanitizeTrustedTamilBlastersUrl(rawHref);
    if (!topicUrl) return;

    let slug = '';
    try {
      const pathname = new URL(topicUrl).pathname.replace(/^\/+|\/+$/g, '');
      if (!pathname || pathname.startsWith('page/')) return;
      slug = pathname.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 96);
    } catch {
      return;
    }
    if (!slug || seenSlugs.has(slug)) return;

    const rawTitle = (
      titleAnchor.text() ||
      imageAnchor.attr('aria-label') ||
      $art.find('img').first().attr('alt') ||
      ''
    )
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (rawTitle.length < 3) return;

    const rawImg =
      $art.find('img').first().attr('src') ||
      $art.find('img').first().attr('data-src') ||
      undefined;
    const posterUrl = sanitizeSafePosterUrl(rawImg);

    const { title: cleanName, year, isSeries } = cleanTamilBlastersTitle(rawTitle);
    if (cleanName.length < 2) return;

    const audioLanguages = extractTamilBlastersAudioLanguages(`${rawTitle} ${slug.replace(/-/g, ' ')}`);
    const isTamil = audioLanguages.includes('Tamil');
    const isMultiAudio = audioLanguages.length > 1;
    const isHollywood = isTamil && audioLanguages.includes('English');
    const isDubbed = isTamil && (isMultiAudio || audioLanguages.some((l) => l !== 'Tamil'));

    seenSlugs.add(slug);
    entries.push({
      slug,
      topicUrl,
      rawTitle,
      cleanName,
      year,
      posterUrl,
      audioLanguages: audioLanguages.length > 0 ? audioLanguages : ['Tamil'],
      isSeries,
      isTamil,
      isMultiAudio,
      isHollywood,
      isDubbed,
    });
  });

  return entries;
}

function buildAudioBadge(langs: string[], isTamil: boolean): string {
  if (langs.length > 1 && isTamil) {
    return `TAM+${langs.length - 1}`;
  }
  if (isTamil) return 'TAMIL';
  return (langs[0] || 'MULTI').slice(0, 3).toUpperCase();
}

function entryToCatalogItem(entry: TamilBlastersParsedEntry, catalogSource: string): MovieCatalogItem {
  const shortHash = crypto.createHash('sha1').update(entry.slug).digest('hex').slice(0, 10);
  return {
    id: `tb:${shortHash}`,
    topicUrl: entry.topicUrl,
    name: entry.cleanName,
    posterUrl: entry.posterUrl,
    backgroundUrl: entry.posterUrl,
    releaseYear: entry.year,
    description: `${entry.rawTitle} · Audio: ${entry.audioLanguages.join(' + ')}`,
    catalogSource,
    qualityBadge: 'HD',
    audioBadge: buildAudioBadge(entry.audioLanguages, entry.isTamil),
    isMultiAudio: entry.isMultiAudio,
    hasTamilAudio: entry.isTamil,
    isSeries: entry.isSeries,
  };
}

function dedupeByTitle(items: MovieCatalogItem[]): MovieCatalogItem[] {
  const seen = new Set<string>();
  const out: MovieCatalogItem[] = [];
  for (const item of items) {
    const key = `${item.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}::${item.releaseYear || ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

async function fetchHtmlWithTimeout(url: string, timeoutMs = 8500): Promise<string> {
  if (!isSafeExternalHttpUrl(url)) {
    throw new Error('Blocked unsafe URL');
  }
  const activeBase = getActiveTamilBlastersBase();
  const res = await stealthFetchTextWithMeta(url, {
    timeoutMs,
    referer: `${activeBase}/`,
    kind: 'html',
    maxRetries: 1,
  });
  if (res.finalUrl && isAllowedMirrorOrigin('tamilblasters', res.finalUrl)) {
    try {
      const reqOrigin = new URL(url).origin.toLowerCase();
      const finOrigin = new URL(res.finalUrl).origin.toLowerCase();
      if (finOrigin !== reqOrigin) {
        await recordDiscoveredMirror('tamilblasters', finOrigin, 'redirect');
      }
    } catch {
      // Ignore invalid URL parse
    }
  }
  return res.text;
}

export async function fetchTamilBlastersCatalogBundle(
  maxPages = 3
): Promise<TamilBlastersCatalogBundle | null> {
  const safeMaxPages = Math.max(1, Math.min(maxPages, 4));
  let activeBase = await discoverActiveMirrorOrigin('tamilblasters', { timeoutMs: 3800 });

  const loadPagesFromBase = async (base: string): Promise<TamilBlastersParsedEntry[]> => {
    const pageUrls = Array.from({ length: safeMaxPages }, (_, idx) =>
      idx === 0 ? `${base}/` : `${base}/page/${idx + 1}/`
    );
    const htmls = await Promise.all(
      pageUrls.map((url) => fetchHtmlWithTimeout(url, 8000).catch(() => ''))
    );
    const allEntries: TamilBlastersParsedEntry[] = [];
    const seen = new Set<string>();
    for (const html of htmls) {
      if (!html || !html.includes('<article')) continue;
      for (const entry of parseTamilBlastersCatalogHtml(html)) {
        if (!seen.has(entry.slug)) {
          seen.add(entry.slug);
          allEntries.push(entry);
        }
      }
    }
    return allEntries;
  };

  let allEntries = await loadPagesFromBase(activeBase);
  if (allEntries.length === 0) {
    const rotatedBase = await markMirrorUnhealthyAndRotate('tamilblasters', activeBase, {
      timeoutMs: 3800,
    });
    if (rotatedBase && rotatedBase !== activeBase) {
      activeBase = rotatedBase;
      allEntries = await loadPagesFromBase(activeBase);
    }
  }

  const tamilEntries = allEntries.filter((e) => e.isTamil);
  if (tamilEntries.length === 0) return null;

  const tamilMovies = dedupeByTitle(
    tamilEntries
      .filter((e) => !e.isSeries && !e.isHollywood)
      .map((e) => entryToCatalogItem(e, '1TamilBlasters · Tamil'))
  );
  const hollywoodMovies = dedupeByTitle(
    tamilEntries
      .filter((e) => !e.isSeries && e.isHollywood)
      .map((e) => entryToCatalogItem(e, '1TamilBlasters · Hollywood'))
  );
  const dubbedMovies = dedupeByTitle(
    tamilEntries
      .filter((e) => !e.isSeries && e.isDubbed)
      .map((e) => entryToCatalogItem(e, '1TamilBlasters · Dubbed'))
  );
  const dubbedSeriesItems = dedupeByTitle(
    tamilEntries
      .filter((e) => e.isSeries && e.isMultiAudio)
      .map((e) => entryToCatalogItem(e, '1TamilBlasters · Dubbed Series'))
  );
  const seriesItems = dedupeByTitle(
    tamilEntries
      .filter((e) => e.isSeries)
      .map((e) => entryToCatalogItem(e, '1TamilBlasters · Series'))
  );

  const sections: MovieCategorySection[] = [];
  if (tamilMovies.length > 0) {
    sections.push({
      id: 'tmv_tamil',
      title: '1TamilBlasters · Latest Tamil Movies',
      subtitle: `${tamilMovies.length} Tamil Audio (Fallback)`,
      sourceTag: '1TamilBlasters',
      movies: tamilMovies,
    });
  }
  if (hollywoodMovies.length > 0) {
    sections.push({
      id: 'tmv_hollywood',
      title: '1TamilBlasters · Hollywood Tamil',
      subtitle: `${hollywoodMovies.length} Multi-Audio (Fallback)`,
      sourceTag: '1TamilBlasters',
      movies: hollywoodMovies,
    });
  }
  if (dubbedMovies.length > 0) {
    sections.push({
      id: 'tmv_dubbed',
      title: '1TamilBlasters · Tamil Dubbed',
      subtitle: `${dubbedMovies.length} Dubbed HD (Fallback)`,
      sourceTag: '1TamilBlasters',
      movies: dubbedMovies,
    });
  }
  if (dubbedSeriesItems.length > 0) {
    sections.push({
      id: 'tmv_dubbed_series',
      title: '1TamilBlasters · Tamil Dubbed Web Series',
      subtitle: `${dubbedSeriesItems.length} Shows (Fallback)`,
      sourceTag: '1TamilBlasters',
      movies: dubbedSeriesItems,
    });
  }
  if (seriesItems.length > 0) {
    sections.push({
      id: 'tmv_series',
      title: '1TamilBlasters · Tamil Web Series',
      subtitle: `${seriesItems.length} Shows (Fallback)`,
      sourceTag: '1TamilBlasters',
      movies: seriesItems,
    });
  }

  if (sections.length === 0) return null;

  const syncedAt = Date.now();
  const signature = [
    ...tamilMovies.slice(0, 10),
    ...hollywoodMovies.slice(0, 8),
    ...dubbedMovies.slice(0, 8),
    ...seriesItems.slice(0, 4),
  ]
    .map((m) => m.id)
    .join(',');

  return {
    expiresAt: syncedAt + 90 * 1000,
    syncedAt,
    signature,
    tamil: tamilMovies,
    hollywood: hollywoodMovies,
    dubbed: dubbedMovies,
    sections,
    mirrorUsed: activeBase,
  };
}

export function parseSitemapLocs(xml: string): string[] {
  const locs: string[] = [];
  const regex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    locs.push(match[1].trim());
  }
  return locs;
}

function normalizeMatchTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t) && !/^(?:19|20)\d{2}$/.test(t));
}

export function scoreTamilBlastersSlugMatch(
  title: string,
  year: string | undefined,
  pageUrl: string
): number {
  const safeUrl = sanitizeTrustedTamilBlastersUrl(pageUrl);
  if (!safeUrl) return 0;

  let slug = '';
  try {
    slug = new URL(safeUrl).pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  } catch {
    return 0;
  }
  if (!slug || slug.startsWith('page/')) return 0;

  const slugWords = slug.replace(/[^a-z0-9]+/g, ' ').trim();
  const slugTokens = new Set(slugWords.split(/\s+/).filter(Boolean));
  const queryTokens = normalizeMatchTokens(title);
  if (queryTokens.length === 0) return 0;

  let matchedCount = 0;
  for (const tok of queryTokens) {
    if (slugTokens.has(tok)) matchedCount++;
  }
  const ratio = matchedCount / queryTokens.length;
  if (matchedCount === 0 || (queryTokens.length >= 2 && ratio < 0.7)) {
    return 0;
  }

  let score = ratio * 400 + matchedCount * 40;
  const queryPhrase = queryTokens.join(' ');
  if (slugWords.startsWith(queryPhrase) || slugWords.includes(` ${queryPhrase} `)) {
    score += 180;
  }

  // Year matching
  const slugYearMatch = /\b((?:19|20)\d{2})\b/.exec(slugWords);
  if (year && /^\d{4}$/.test(year)) {
    if (slugYearMatch?.[1] === year) {
      score += 220;
    } else if (slugYearMatch && slugYearMatch[1] !== year) {
      score -= 260;
    }
  }

  // Prefer Tamil / multi-audio Tamil releases
  const langs = extractTamilBlastersAudioLanguages(slugWords);
  if (langs.includes('Tamil')) {
    score += 160;
    if (langs.length === 1) score += 35;
  } else if (langs.length > 0) {
    score -= 180;
  }

  // Slight penalty for extra unrelated words in slug
  const extraTokens = Math.max(0, slugTokens.size - queryTokens.length - langs.length - 1);
  score -= Math.min(120, extraTokens * 22);

  return Math.round(score);
}

const SITEMAP_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedSitemapUrls: { urls: string[]; expiresAt: number } | null = null;
let inFlightSitemapLoad: Promise<string[]> | null = null;

async function getLatestTamilBlastersSitemapUrls(): Promise<string[]> {
  if (cachedSitemapUrls && Date.now() < cachedSitemapUrls.expiresAt) {
    return cachedSitemapUrls.urls;
  }
  if (inFlightSitemapLoad) return inFlightSitemapLoad;

  inFlightSitemapLoad = (async () => {
    try {
      const base = await discoverActiveMirrorOrigin('tamilblasters', { timeoutMs: 3600 });
      const indexXml = await fetchHtmlWithTimeout(`${base}/sitemap_index.xml`, 6000);
      const postSitemaps = parseSitemapLocs(indexXml)
        .filter((u) => /post-sitemap\d*\.xml$/i.test(u) && sanitizeTrustedTamilBlastersUrl(u))
        .sort((a, b) => {
          const na = Number(/post-sitemap(\d*)\.xml$/i.exec(a)?.[1] || '1');
          const nb = Number(/post-sitemap(\d*)\.xml$/i.exec(b)?.[1] || '1');
          return nb - na;
        });

      const targetSitemaps = postSitemaps.slice(0, 2);
      const xmls = await Promise.all(
        targetSitemaps.map((u) => fetchHtmlWithTimeout(u, 6500).catch(() => ''))
      );

      const seen = new Set<string>();
      const urls: string[] = [];
      for (const xml of xmls) {
        for (const loc of parseSitemapLocs(xml)) {
          const safe = sanitizeTrustedTamilBlastersUrl(loc);
          if (safe && !seen.has(safe)) {
            seen.add(safe);
            urls.push(safe);
          }
        }
      }

      if (urls.length > 0) {
        // Keep newest URLs first
        urls.reverse();
        cachedSitemapUrls = { urls, expiresAt: Date.now() + SITEMAP_CACHE_TTL_MS };
        return urls;
      }
    } catch {
      // Fallback to previously cached sitemap if available
    }
    return cachedSitemapUrls?.urls || [];
  })().finally(() => {
    inFlightSitemapLoad = null;
  });

  return inFlightSitemapLoad;
}

export async function searchTamilBlastersPagesByTitle(
  title: string,
  year?: string,
  maxMatches = 2
): Promise<string[]> {
  const cleanTitle = title.trim();
  if (cleanTitle.length < 2) return [];

  const sitemapUrls = await getLatestTamilBlastersSitemapUrls();
  const scorePool = (pool: string[]): string[] => {
    const scored: Array<{ url: string; score: number }> = [];
    for (const url of pool) {
      const score = scoreTamilBlastersSlugMatch(cleanTitle, year, url);
      if (score >= 460) {
        scored.push({ url, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, maxMatches)).map((item) => item.url);
  };

  if (sitemapUrls.length > 0) {
    const immediate = scorePool(sitemapUrls);
    if (immediate.length > 0) return immediate;
  }

  const activeBase = await discoverActiveMirrorOrigin('tamilblasters', { timeoutMs: 3000 });
  const wpSearchUrl = `${activeBase}/wp-json/wp/v2/posts?search=${encodeURIComponent(
    cleanTitle
  )}&per_page=6&_fields=link`;

  let wpUrls: string[] = [];
  try {
    if (await assertSafeExternalUrlWithDns(wpSearchUrl)) {
      const posts = await stealthFetchJson<Array<{ link?: string }>>(wpSearchUrl, {
        timeoutMs: 2200,
        kind: 'json',
        referer: `${activeBase}/`,
        maxRetries: 0,
      });
      if (Array.isArray(posts)) {
        wpUrls = posts
          .map((p) => sanitizeTrustedTamilBlastersUrl(p?.link))
          .filter((u): u is string => Boolean(u));
      }
    }
  } catch {
    wpUrls = [];
  }

  const candidatePool = Array.from(new Set([...wpUrls, ...sitemapUrls]));
  if (candidatePool.length === 0) return [];
  return scorePool(candidatePool);
}

export function parseTamilBlastersDetailStreamsHtml(
  html: string,
  pageUrl: string
): MovieStreamOption[] {
  const $ = cheerio.load(html);
  const streams: MovieStreamOption[] = [];
  const seenUrls = new Set<string>();
  const pageTitle = $('h1').first().text().replace(/\s+/g, ' ').trim() || '1TamilBlasters Stream';
  const pageLanguages = extractTamilBlastersAudioLanguages(pageTitle);
  const audioLanguages = pageLanguages.length > 0 ? pageLanguages : ['Tamil'];

  $('a[href]').each((idx, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || !isSafeExternalHttpUrl(href) || seenUrls.has(href)) return;
    if (!VIDEO_FILE_REGEX.test(href)) return;

    const labelText = $(el).text().replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const combined = `${labelText} ${href}`;
    const qMatch = QUALITY_REGEX.exec(combined);
    const rawQuality = qMatch?.[1]?.toLowerCase() || 'hd';
    const qualityLabel =
      rawQuality === '2160p' || rawQuality === '4k'
        ? '4K'
        : rawQuality === '1440p'
        ? '1440p'
        : rawQuality === '1080p'
        ? '1080p'
        : rawQuality === '720p'
        ? '720p'
        : rawQuality === '480p'
        ? '480p'
        : rawQuality === '360p'
        ? '360p'
        : 'HD';
    const qualityRank =
      qualityLabel === '4K'
        ? 500
        : qualityLabel === '1440p'
        ? 450
        : qualityLabel === '1080p'
        ? 400
        : qualityLabel === '720p'
        ? 300
        : 200;
    const sizeMatch = SIZE_REGEX.exec(combined);
    let filename = `${pageTitle} ${qualityLabel}.mkv`;
    let isWrapperPage = false;
    try {
      const parsed = new URL(href);
      const baseName = decodeURIComponent(parsed.pathname.split('/').pop() || '');
      if (baseName && VIDEO_FILE_REGEX.test(baseName)) filename = baseName;
      isWrapperPage =
        parsed.pathname.toLowerCase().includes('/files/') ||
        isTamilBlastersRelatedUrl(href);
    } catch {
      isWrapperPage = true;
    }

    seenUrls.add(href);
    streams.push({
      id: `tb_direct_${crypto.createHash('sha1').update(`${href}:${idx}`).digest('hex').slice(0, 10)}`,
      title: labelText || filename,
      displayTitle: `${qualityLabel} · ${filename}`,
      sourceAddon: '1TamilBlasters Direct',
      providerName: '1TamilBlasters',
      qualityLabel,
      qualityRank,
      audioLabel: audioLanguages.join(' + '),
      audioLanguages,
      isTamilOrDual: audioLanguages.includes('Tamil'),
      isPureTamil: audioLanguages.length === 1 && audioLanguages[0] === 'Tamil',
      isMultiAudio: audioLanguages.length > 1,
      sizeLabel: sizeMatch?.[1],
      seeders: 105,
      directUrl: isWrapperPage ? undefined : href,
      pendingResolveUrl: isWrapperPage ? href : undefined,
      needsResolve: isWrapperPage,
      fallbackOpenUrl: href,
      filename,
      referer: pageUrl,
      userAgent: DEFAULT_BROWSER_UA,
      sourcesTrackers: [],
      fastPlayScore:
        qualityLabel === '1080p'
          ? 5750
          : qualityLabel === '720p'
          ? 5550
          : 5380,
    });
  });

  return streams;
}

export async function fetchTamilBlastersPageStreams(
  pageUrl: string
): Promise<MovieStreamOption[]> {
  const safeUrl = sanitizeTrustedTamilBlastersUrl(pageUrl);
  if (!safeUrl) return [];
  const activeUrl = rewriteUrlToActiveMirror('tamilblasters', safeUrl);
  try {
    const html = await fetchHtmlWithTimeout(activeUrl, 7000);
    return parseTamilBlastersDetailStreamsHtml(html, activeUrl);
  } catch {
    try {
      const rotated = await markMirrorUnhealthyAndRotate('tamilblasters', activeUrl, {
        timeoutMs: 3600,
      });
      const retriedUrl = rewriteUrlToActiveMirror('tamilblasters', activeUrl);
      if (rotated && retriedUrl !== activeUrl) {
        const html = await fetchHtmlWithTimeout(retriedUrl, 7000);
        return parseTamilBlastersDetailStreamsHtml(html, retriedUrl);
      }
    } catch {
      // Ignore fallback rotation error
    }
    return [];
  }
}

export async function searchTamilBlastersDirectStreams(
  title: string,
  year?: string,
  maxMatches = 2
): Promise<MovieStreamOption[]> {
  try {
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2) return [];

    // Fast path: check cached sitemap URLs first to avoid 4s+ WordPress SQL search when possible
    const seenUrls = new Set<string>();
    const pageUrls = await searchTamilBlastersPagesByTitle(title, year, maxMatches);
    if (pageUrls.length === 0) return [];
    const results = await Promise.all(
      pageUrls.map((url) => fetchTamilBlastersPageStreams(url).catch(() => [] as MovieStreamOption[]))
    );
    const out: MovieStreamOption[] = [];
    for (const list of results) {
      for (const s of list) {
        const key = s.pendingResolveUrl || s.directUrl || s.id;
        if (!seenUrls.has(key)) {
          seenUrls.add(key);
          out.push(s);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function absorbCookies(res: MockableFetchResponse, jar: Map<string, string>): void {
  const rawList = res.headers.getSetCookie?.() || [];
  for (const entry of rawList) {
    const kv = entry.split(';')[0] || '';
    const eq = kv.indexOf('=');
    if (eq > 0) {
      jar.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
    }
  }
}

function formatCookieHeader(jar: Map<string, string>): string | undefined {
  if (jar.size === 0) return undefined;
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function inferFilenameFromUrl(url: string): string | undefined {
  try {
    const base = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return base || undefined;
  } catch {
    return undefined;
  }
}

const defaultHopFetcher: TamilBlastersHopFetcher = async (url, init) => {
  const res = await throttledFetch(url, {
    method: init.method,
    headers: init.headers,
    signal: init.signal,
    redirect: init.redirect ?? 'manual',
  });
  return res as unknown as MockableFetchResponse;
};

export async function resolveTamilBlastersDownloadUrl(
  inputUrl: string,
  options?: {
    referer?: string;
    timeoutMs?: number;
    fetcher?: TamilBlastersHopFetcher;
  }
): Promise<MultiHopResolveResult> {
  const fetcher = options?.fetcher ?? defaultHopFetcher;
  const timeoutMs = options?.timeoutMs ?? 12_000;
  const hops: string[] = [];
  const cookies = new Map<string, string>();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const checkSafe = async (candidate: string): Promise<boolean> => {
    if (options?.fetcher) {
      return isSafeExternalHttpUrl(candidate);
    }
    return assertSafeExternalUrlWithDns(candidate);
  };

  try {
    let currentUrl = inputUrl.trim();
    let referer =
      options?.referer && isSafeExternalHttpUrl(options.referer)
        ? options.referer
        : `${getActiveTamilBlastersBase()}/`;

    for (let step = 0; step < 5; step++) {
      if (!(await checkSafe(currentUrl))) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          error: 'Blocked unsafe destination URL.',
        };
      }
      hops.push(currentUrl);

      const reqHeaders: Record<string, string> = {
        'User-Agent': DEFAULT_BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,video/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: referer,
      };
      const cookieHeader = formatCookieHeader(cookies);
      if (cookieHeader) reqHeaders.Cookie = cookieHeader;

      // On download-now or final hop, request byte-range probe to avoid downloading full video
      if (currentUrl.includes('/download-now/')) {
        reqHeaders.Range = 'bytes=0-1023';
      }

      const res = await fetcher(currentUrl, {
        method: 'GET',
        headers: reqHeaders,
        signal: controller.signal,
        redirect: 'manual',
      });
      absorbCookies(res, cookies);

      // Follow HTTP redirects safely
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel?.().catch(() => {});
        if (!loc) {
          return {
            ok: false,
            usedGDrive: false,
            needsRemux: false,
            hops,
            error: 'Redirect missing location header.',
          };
        }
        referer = currentUrl;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isMediaResponse =
        res.status === 206 ||
        contentType.startsWith('video/') ||
        contentType.includes('application/octet-stream') ||
        contentType.includes('matroska');

      if (res.ok && isMediaResponse && !contentType.includes('text/html')) {
        await res.body?.cancel?.().catch(() => {});
        const contentRange = res.headers.get('content-range') || '';
        const totalMatch = /\/(\d+)$/.exec(contentRange);
        const contentLengthHeader = Number(res.headers.get('content-length') || '');
        const contentLength = totalMatch
          ? Number(totalMatch[1])
          : Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
          ? contentLengthHeader
          : undefined;
        const filename = inferFilenameFromUrl(currentUrl);
        const needsRemux =
          contentType.includes('matroska') ||
          Boolean(filename && /\.mkv$/i.test(filename));

        const session = registerDirectStreamSession({
          finalUrl: currentUrl,
          referer,
          cookieHeader: formatCookieHeader(cookies),
          userAgent: DEFAULT_BROWSER_UA,
          filename,
          contentType: contentType || 'video/x-matroska',
          contentLength,
          needsRemux,
        });

        return {
          ok: true,
          finalUrl: currentUrl,
          streamUrl: `/api/movies/direct-stream/${session.token}`,
          token: session.token,
          filename,
          contentType: contentType || 'video/x-matroska',
          contentLength,
          usedGDrive: false,
          needsRemux,
          hops,
        };
      }

      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {});
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          fallbackOpenUrl: inputUrl,
          error: `Upstream returned HTTP ${res.status}.`,
        };
      }

      const html = await res.text();
      const $ = cheerio.load(html);

      // Swissupload Hop 1 -> Hop 2 (/download/...) or Hop 2 -> Hop 3 (/download-now/...)
      const nextHref =
        $('a[href*="/download-now/"]').first().attr('href') ||
        $('a[href*="/download/"]').first().attr('href') ||
        $('a[href]').filter((_, el) => {
          const text = $(el).text().toLowerCase();
          return text.includes('continue to download') || text.includes('download file');
        }).first().attr('href');

      if (!nextHref) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          fallbackOpenUrl: inputUrl,
          error: 'Could not find downloadable file link on wrapper page.',
        };
      }

      const resolvedNext = new URL(nextHref, currentUrl).toString();
      if (resolvedNext === currentUrl) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          fallbackOpenUrl: inputUrl,
          error: 'Wrapper page looped back to itself.',
        };
      }

      referer = currentUrl;
      currentUrl = resolvedNext;
    }

    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops,
      fallbackOpenUrl: inputUrl,
      error: 'Exceeded maximum redirect hops while unwrapping 1TamilBlasters link.',
    };
  } catch (err) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops,
      fallbackOpenUrl: inputUrl,
      error: err instanceof Error ? err.message : 'Failed to unwrap 1TamilBlasters direct link.',
    };
  } finally {
    clearTimeout(timer);
  }
}
