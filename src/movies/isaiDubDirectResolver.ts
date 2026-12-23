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
import type {
  MovieCatalogItem,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
} from './moviesTypes.ts';
import {
  discoverActiveMirrorOrigin,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';

export const ISAIDUB_ENTRY_URL = 'https://www.isaiidub.net/';
export const DEFAULT_ISAIDUB_MIRROR = 'https://isaidubmovies.com';

const ISAIDUB_HOST_REGEX =
  /(?:^|\.)(?:isaiidub(?:movies|hd|web|tv|app|mirror\d*|\d*)|isaidub(?:movies|hd|web|tv|app|mirror\d*|\d*)|dubpage|dubmv|dubshare|uptodub)\.[a-z0-9-]+$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)/i;
const RESOLUTION_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SIZE_REGEX = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i;
const MIRROR_CACHE_TTL_MS = 30 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_HTML_BYTES = 750_000;

export interface IsaiDubListingItem {
  url: string;
  title: string;
  year?: string;
  isSeries: boolean;
}

export interface IsaiDubDirectLinkCandidate {
  downloadPageUrl: string;
  title: string;
  qualityLabel: string;
  sizeLabel?: string;
  season?: number;
  episode?: number;
  sourcePageUrl: string;
  isSeries: boolean;
  priorityScore: number;
}

export interface IsaiDubDetailPageLinks {
  downloadLinks: IsaiDubDirectLinkCandidate[];
  childPages: Array<{
    url: string;
    label: string;
    qualityLabel?: string;
    season?: number;
    episode?: number;
    priorityScore: number;
  }>;
}

export interface IsaiDubSearchOptions {
  title: string;
  year?: string;
  isSeries?: boolean;
  season?: number;
  episode?: number;
  maxResults?: number;
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
  skipCache?: boolean;
}

export interface IsaiDubResolveOptions {
  referer?: string;
  maxHops?: number;
  timeoutMs?: number;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
}

let cachedMirrorOrigin: { origin: string; fetchedAt: number } | null = null;
const searchCache = new Map<string, { items: IsaiDubDirectLinkCandidate[]; fetchedAt: number }>();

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

export function isIsaiDubRelatedUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return ISAIDUB_HOST_REGEX.test(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export interface IsaiDubEligibilityInput {
  isSeries?: boolean;
  movieId?: string;
  catalogSource?: string;
  title?: string;
  description?: string;
  language?: string;
  country?: string;
}

const ISAIDUB_ALLOWED_SOURCE_OR_HINT_REGEX =
  /\b(hollywood|dubbed|marvel|multi[\s._-]*audio|dual[\s._-]*audio|isaidub)\b/i;
const ISAIDUB_FOREIGN_OR_REGIONAL_LANG_REGEX =
  /\b(english|eng|hindi|hin|telugu|tel|malayalam|mal|kannada|kan|korean|kor|japanese|jap|spanish|french|chinese|mandarin|german|italian|russian|turkish|thai|indonesian|arabic|persian|usa|united states|uk|united kingdom|south korea|japan|france|spain|germany|china)\b/i;
const ISAIDUB_NATIVE_TAMIL_SOURCE_REGEX =
  /^(?:moviesda(?:\s*·\s*tamil\s*web\s*series)?|1tamilmv\s*·\s*(?:tamil|predvd|tamil\s*web\s*series)|tamil\s*movies|tamil\s*hd|new\s*tamil|classic\s*tamil|tamil\s*web\s*series|mediafusion\s*·\s*(?:latest\s*tamil\s*hd|tamil\s*new\s*releases|classic\s*tamil\s*hits|tamil\s*web\s*series))$/i;

/**
 * Allows isaiDub direct resolution ONLY for:
 *  - Tamil Dubbed Movies & Hollywood Movies
 *  - Tamil Dubbed Web Series & Hollywood / Multi-Audio Web Series
 * Native Tamil movies & native Tamil web series (handled by Moviesda / 1TamilMV) never query isaiDub.
 */
export function isEligibleForIsaiDub(input: IsaiDubEligibilityInput): boolean {
  const movieId = (input.movieId || '').trim();
  if (movieId.startsWith('mda:')) return false;
  if (movieId.startsWith('idb:')) return true;

  const catalogSource = (input.catalogSource || '').trim();
  const title = (input.title || '').trim();
  const desc = (input.description || '').trim();
  const lang = (input.language || '').trim();
  const country = (input.country || '').trim();

  if (ISAIDUB_NATIVE_TAMIL_SOURCE_REGEX.test(catalogSource)) {
    return false;
  }

  if (
    ISAIDUB_ALLOWED_SOURCE_OR_HINT_REGEX.test(catalogSource) ||
    ISAIDUB_ALLOWED_SOURCE_OR_HINT_REGEX.test(title) ||
    ISAIDUB_ALLOWED_SOURCE_OR_HINT_REGEX.test(desc)
  ) {
    return true;
  }

  if (
    ISAIDUB_FOREIGN_OR_REGIONAL_LANG_REGEX.test(lang) ||
    ISAIDUB_FOREIGN_OR_REGIONAL_LANG_REGEX.test(country) ||
    ISAIDUB_FOREIGN_OR_REGIONAL_LANG_REGEX.test(title) ||
    ISAIDUB_FOREIGN_OR_REGIONAL_LANG_REGEX.test(desc)
  ) {
    return true;
  }

  if (/\btamil\b/i.test(lang)) {
    return false;
  }

  if (/global/i.test(catalogSource)) {
    return true;
  }

  return false;
}

export function normalizeQualityLabel(text: string): string {
  if (/\b(?:1920x1080|full[\s._-]*hd|fhd)\b/i.test(text)) return '1080p';
  if (/\b(?:1280x720)\b/i.test(text)) return '720p';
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

function qualityRankForCompare(q: string): number {
  switch (q.toLowerCase()) {
    case '1080p':
      return 5;
    case '4k':
      return 4;
    case '1440p':
      return 4;
    case '720p':
      return 3;
    case 'hd':
      return 2;
    case '576p':
    case '480p':
      return 1;
    default:
      return 0;
  }
}

/**
 * Strictly decides whether `candidate` should replace `prev` for the same (season, episode).
 * Never downgrades a matching requested quality (e.g. 1080p) to a lower resolution.
 */
export function shouldReplaceIsaiDubEpisode(
  prev: IsaiDubDirectLinkCandidate | undefined,
  candidate: IsaiDubDirectLinkCandidate,
  requestedQuality = '1080p'
): boolean {
  if (!prev) return true;
  const reqLower = requestedQuality.toLowerCase();
  const prevIsReq = prev.qualityLabel.toLowerCase() === reqLower;
  const nextIsReq = candidate.qualityLabel.toLowerCase() === reqLower;
  if (nextIsReq !== prevIsReq) return nextIsReq;

  const prevRank = qualityRankForCompare(prev.qualityLabel);
  const nextRank = qualityRankForCompare(candidate.qualityLabel);
  if (nextRank !== prevRank) return nextRank > prevRank;

  return candidate.priorityScore > prev.priorityScore;
}

export function parseSeasonEpisodeFromText(text: string): { season?: number; episode?: number } {
  const seasonMatch =
    /\b(?:season|s)\s*0*(\d{1,2})\b/i.exec(text) ||
    /[-_\s]season[-_\s]0*(\d{1,2})\b/i.exec(text);
  const epMatch =
    /\b(?:episode|epi|ep|e)\s*0*(\d{1,3})\b/i.exec(text) ||
    /\bs0*\d{1,2}\s*e0*(\d{1,3})\b/i.exec(text);
  const season = seasonMatch ? Number(seasonMatch[1]) : undefined;
  const episode = epMatch ? Number(epMatch[1]) : undefined;
  return {
    season: Number.isInteger(season) && (season as number) > 0 ? season : undefined,
    episode: Number.isInteger(episode) && (episode as number) > 0 ? episode : undefined,
  };
}

export function extractIsaiDubMirrorOriginFromHtml(
  html: string,
  entryUrl = ISAIDUB_ENTRY_URL
): string {
  const $ = cheerio.load(html);
  const candidateCounts = new Map<string, number>();

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') || '').trim();
    if (!rawHref || !/^https?:\/\//i.test(rawHref)) return;
    try {
      const u = new URL(rawHref);
      if (!isSafeExternalHttpUrl(u.toString())) return;
      const host = u.hostname.toLowerCase();
      if (!host.includes('isaidub') && !host.includes('isaiidub')) return;
      const pathLower = u.pathname.toLowerCase();
      if (
        pathLower.includes('recent-updates') ||
        pathLower.includes('tamil-atoz-dubbed-movies') ||
        pathLower.includes('tamil-dubbed-web-series') ||
        /tamil-20\d{2}-dubbed-movies/.test(pathLower) ||
        pathLower.includes('tamil-dubbed-hollywood-movies')
      ) {
        candidateCounts.set(u.origin, (candidateCounts.get(u.origin) || 0) + 1);
      }
    } catch {
      // Ignore malformed links
    }
  });

  if (candidateCounts.size > 0) {
    const ranked = Array.from(candidateCounts.entries()).sort((a, b) => b[1] - a[1]);
    return ranked[0][0];
  }

  try {
    return new URL(entryUrl).origin;
  } catch {
    return DEFAULT_ISAIDUB_MIRROR;
  }
}

export function slugifyIsaiDubTitle(rawTitle: string): string {
  const cleaned = normalizeMovieTitleForMatch(rawTitle)
    .replace(/\b(the)\b/g, 'the')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleaned) return cleaned;
  return rawTitle
    .toLowerCase()
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildIsaiDubSlugCandidates(
  origin: string,
  title: string,
  year?: string,
  isSeries?: boolean,
  season?: number
): string[] {
  const baseOrigin = origin.replace(/\/+$/, '');
  const slug = slugifyIsaiDubTitle(title);
  if (!slug || slug.length < 2) return [];
  const altSlug = title
    .toLowerCase()
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/['’]/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const slugs = Array.from(new Set([slug, altSlug].filter((s) => s.length >= 2)));
  const cleanYear = year?.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
  const validSeason =
    typeof season === 'number' && Number.isInteger(season) && season > 0 ? season : undefined;
  const seasonTags = validSeason
    ? Array.from(new Set([String(validSeason).padStart(2, '0'), String(validSeason)]))
    : [];
  const urls: string[] = [];

  for (const s of slugs) {
    const seasonSuffixes: string[] = [];
    if (isSeries && seasonTags.length > 0) {
      for (const st of seasonTags) {
        seasonSuffixes.push(`${s}-season-${st}-tamil-dubbed-movie`);
        if (cleanYear) {
          seasonSuffixes.push(`${s}-${cleanYear}-season-${st}-tamil-dubbed-movie`);
        }
        seasonSuffixes.push(`${s}-season-${st}-tamil-dubbed-web-series`);
        if (cleanYear) {
          seasonSuffixes.push(`${s}-${cleanYear}-season-${st}-tamil-dubbed-web-series`);
        }
      }
    }

    const suffixes = isSeries
      ? [
          ...(cleanYear ? [`${s}-${cleanYear}-tamil-dubbed-web-series`] : []),
          ...seasonSuffixes,
          `${s}-tamil-dubbed-web-series`,
          ...(cleanYear ? [`${s}-${cleanYear}-tamil-dubbed-movie`] : []),
          `${s}-tamil-dubbed-movie`,
        ]
      : [
          ...(cleanYear ? [`${s}-${cleanYear}-tamil-dubbed-movie`] : []),
          `${s}-tamil-dubbed-movie`,
          ...(cleanYear ? [`${s}-${cleanYear}-tamil-dubbed-web-series`] : []),
          `${s}-tamil-dubbed-web-series`,
          ...(cleanYear ? [`${s}-${cleanYear}-english-movie`] : []),
        ];
    for (const suf of suffixes) {
      urls.push(`${baseOrigin}/movie/${suf}/`);
    }
  }
  return Array.from(new Set(urls));
}

export function scoreIsaiDubTitleMatch(
  targetTitle: string,
  targetYear: string | undefined,
  candidateTitle: string,
  candidateUrl: string,
  isSeries?: boolean
): number {
  const normTarget = normalizeMovieTitleForMatch(targetTitle);
  const urlSlug = candidateUrl
    .replace(/.*\/movie\//i, '')
    .replace(/\/+$/, '')
    .replace(/-tamil-dubbed-(?:movie|web-series)$/i, '')
    .replace(/-english-movie$/i, '')
    .replace(/-season-0?\d{1,2}$/i, '')
    .replace(/-(?:19|20)\d{2}$/i, '')
    .replace(/-season-0?\d{1,2}$/i, '')
    .replace(/-/g, ' ');
  const cleanedCandTitle = candidateTitle
    .replace(/\(\s*season\s*0*\d{1,2}\s*\)/gi, ' ')
    .replace(/\bseason\s*0*\d{1,2}\b/gi, ' ');
  const normCandTitle = normalizeMovieTitleForMatch(cleanedCandTitle);
  const normCandSlug = normalizeMovieTitleForMatch(urlSlug);
  const normCand = normCandTitle || normCandSlug;
  if (!normTarget || !normCand) return 0;

  const candIsSeries =
    /web[\s._-]*series/i.test(candidateUrl) ||
    /web[\s._-]*series/i.test(candidateTitle) ||
    /\bseason[\s._-]*0?\d{1,2}\b/i.test(`${candidateUrl} ${candidateTitle}`);

  if (typeof isSeries === 'boolean' && isSeries !== candIsSeries) {
    return 0;
  }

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
    const uniqueTargetSize = new Set(targetTokens).size;
    const recall = overlap / uniqueTargetSize;
    const precision = overlap / new Set(candTokens).size;
    if (recall === 1 && precision >= 0.8) score += 880;
    else if (recall >= 0.8 && precision >= 0.75) score += 680;
    else return 0;
  }

  const targetYr = targetYear?.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
  const candYr =
    candidateTitle.match(/\((19\d{2}|20\d{2})\)/)?.[1] ||
    candidateUrl.match(/-(19\d{2}|20\d{2})-/)?.[1];
  if (targetYr && candYr) {
    const diff = Math.abs(Number(targetYr) - Number(candYr));
    if (diff === 0) score += 320;
    else if (diff === 1) score += 60;
    else if (isSeries || candIsSeries) score -= 240;
    else score -= 900;
  }

  if (typeof isSeries === 'boolean' && isSeries === candIsSeries) {
    score += 90;
  }

  return score;
}

export function extractIsaiDubListingItemsFromHtml(
  html: string,
  baseUrl: string
): IsaiDubListingItem[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const out: IsaiDubListingItem[] = [];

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
    if (!lowerUrl.includes('/movie/')) return;
    if (
      /tamil-dubbed-movies-(?:collections|download)|hollywood-movies-in-english/.test(lowerUrl)
    ) {
      return;
    }
    if (seen.has(absUrl)) return;

    const rawText = $el.text().replace(/\s+/g, ' ').trim();
    if (!rawText || rawText.length < 2) return;
    const cleanedTitle = rawText
      .replace(/\s*\[(?:Download|Watch|360p|720p|1080p)[^\]]*\]/gi, '')
      .replace(/\s*\(Original HD\).*$/i, '')
      .replace(/\s*NEW\b.*$/i, '')
      .trim();
    if (!cleanedTitle) return;

    seen.add(absUrl);
    const year =
      cleanedTitle.match(/\((19\d{2}|20\d{2})\)/)?.[1] ||
      absUrl.match(/-(19\d{2}|20\d{2})-/)?.[1];
    const isSeries =
      /web[\s._-]*series/i.test(lowerUrl) || /web[\s._-]*series/i.test(rawText);

    out.push({
      url: absUrl,
      title: cleanedTitle,
      year,
      isSeries,
    });
  });

  return out;
}

function qualityScore(q: string): number {
  switch (q) {
    case '1080p':
      return 340;
    case '720p':
      return 240;
    case 'HD':
      return 160;
    case '4K':
      return 130;
    case '480p':
      return 100;
    case '360p':
      return 70;
    default:
      return 120;
  }
}

export function parseIsaiDubDetailPageLinks(
  html: string,
  pageUrl: string,
  options: {
    isSeries?: boolean;
    targetSeason?: number;
    targetEpisode?: number;
  } = {}
): IsaiDubDetailPageLinks {
  const $ = cheerio.load(html);
  const downloadLinks: IsaiDubDirectLinkCandidate[] = [];
  const childPages: IsaiDubDetailPageLinks['childPages'] = [];
  const seenDownloads = new Set<string>();
  const seenChildren = new Set<string>();
  const pageTextLower = pageUrl.toLowerCase();
  const pageQuality = RESOLUTION_REGEX.test(pageTextLower)
    ? normalizeQualityLabel(pageTextLower)
    : undefined;
  const pageMeta = parseSeasonEpisodeFromText(pageTextLower);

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
    if (/^(home|contact us|dmca|dmca policy|telegram update page)$/i.test(label)) return;

    // Direct /download/page/<id>/ entry
    if (/\/download\/page\/\d+/i.test(lowerAbs)) {
      if (seenDownloads.has(absUrl)) return;
      seenDownloads.add(absUrl);

      const combined = `${label} ${pageUrl}`;
      const q = RESOLUTION_REGEX.test(label)
        ? normalizeQualityLabel(label)
        : pageQuality || normalizeQualityLabel(combined);
      const sizeMatch = SIZE_REGEX.exec(label);
      const meta = parseSeasonEpisodeFromText(combined);
      const season = meta.season ?? pageMeta.season;
      const episode = meta.episode ?? pageMeta.episode;

      let priorityScore = qualityScore(q);
      if (/\bsample\b/i.test(label)) priorityScore -= 400;
      if (options.targetSeason && season === options.targetSeason) priorityScore += 220;
      else if (options.targetSeason && season && season !== options.targetSeason) priorityScore -= 500;
      if (options.targetEpisode && episode === options.targetEpisode) priorityScore += 380;
      else if (options.targetEpisode && episode && episode !== options.targetEpisode) priorityScore -= 500;

      downloadLinks.push({
        downloadPageUrl: absUrl,
        title: label.replace(/^isaiDub\.[a-z]+\s*-\s*/i, '').trim() || label,
        qualityLabel: q,
        sizeLabel: sizeMatch?.[1]?.toUpperCase(),
        season,
        episode,
        sourcePageUrl: pageUrl,
        isSeries: Boolean(options.isSeries || season || episode || /web-series/.test(pageTextLower)),
        priorityScore,
      });
      return;
    }

    // Sub-folder navigation (/movie/.../ or pagination ?get-page=N) leading to Original, Season XX, Epi XX, 1080p HD, (640x360), etc.
    if (lowerAbs.includes('/movie/') || /[?&](?:get-page|page)=\d+/i.test(lowerAbs)) {
      if (
        /tamil-dubbed-movies-(?:collections|download)|hollywood-movies-in-english/.test(lowerAbs)
      ) {
        return;
      }
      if (seenChildren.has(absUrl)) return;
      const combined = `${label} ${lowerAbs}`;
      const isPagination = /[?&](?:get-page|page)=\d+/i.test(lowerAbs);
      const isSeasonLink = /\b(?:season|s)\s*0*\d{1,2}\b/i.test(combined);
      const isEpisodeLink = /\b(?:episode|epi|ep)\s*0*\d{1,3}\b/i.test(combined);
      const isDimensionLink = /\b\d{3,4}x\d{3,4}\b/i.test(combined);
      const isQualityLink =
        RESOLUTION_REGEX.test(combined) ||
        isDimensionLink ||
        /\b(original|full[\s._-]*hd|fhd|hd|hdrip|web-dl|bluray|dvdrip)\b/i.test(combined);
      if (!isPagination && !isSeasonLink && !isEpisodeLink && !isQualityLink) return;

      seenChildren.add(absUrl);
      const dimMatch = /\b\d{3,4}x(\d{3,4})\b/i.exec(combined)?.[1];
      const q =
        RESOLUTION_REGEX.test(combined) || /\b(?:1920x1080|full[\s._-]*hd|fhd)\b/i.test(combined)
          ? normalizeQualityLabel(combined)
          : dimMatch
          ? normalizeQualityLabel(`${dimMatch}p`)
          : pageQuality;
      const parsedMeta = parseSeasonEpisodeFromText(combined);
      const season = parsedMeta.season ?? pageMeta.season;
      const episode = parsedMeta.episode ?? pageMeta.episode;

      let priorityScore = isPagination ? 380 : 100;
      if (q) priorityScore += qualityScore(q);
      if (q === '1080p') priorityScore += 320;
      if (/\boriginal\b/i.test(combined)) priorityScore += 280;
      if (isSeasonLink) {
        if (options.targetSeason && season === options.targetSeason) priorityScore += 420;
        else if (options.targetSeason && season && season !== options.targetSeason) {
          priorityScore -= 600;
        } else {
          priorityScore += 240;
        }
      }
      if (isEpisodeLink) {
        if (options.targetEpisode && episode === options.targetEpisode) priorityScore += 500;
        else if (options.targetEpisode && episode && episode !== options.targetEpisode) {
          priorityScore -= 600;
        } else {
          priorityScore += 180;
        }
      }

      childPages.push({
        url: absUrl,
        label,
        qualityLabel: q,
        season,
        episode,
        priorityScore,
      });
    }
  });

  downloadLinks.sort((a, b) => b.priorityScore - a.priorityScore);
  childPages.sort((a, b) => b.priorityScore - a.priorityScore);
  return { downloadLinks, childPages };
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
      const res: MockableFetchResponse = await options.fetcher(currentUrl, {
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
        currentUrl = new URL(loc, currentUrl).toString();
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
      return { ok: true, status: res.status, finalUrl: currentUrl, html };
    } catch {
      clearTimeout(timer);
      return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
    }
  }
  return { ok: false, status: 0, finalUrl: currentUrl, html: '' };
}

export async function discoverIsaiDubMirrorOrigin(
  options: {
    fetcher?: HopFetcher;
    dnsChecker?: (url: string) => Promise<boolean>;
    timeoutMs?: number;
    skipCache?: boolean;
  } = {}
): Promise<string> {
  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  if (
    !options.skipCache &&
    useDefaultFetcher &&
    cachedMirrorOrigin &&
    Date.now() - cachedMirrorOrigin.fetchedAt < MIRROR_CACHE_TTL_MS
  ) {
    return cachedMirrorOrigin.origin;
  }

  const entryRes = await fetchHtmlWithGuards(ISAIDUB_ENTRY_URL, {
    timeoutMs: options.timeoutMs ?? 5500,
    fetcher,
    verifySafeUrl,
    sessionProfile: pickBrowserProfile(),
  });

  if (entryRes.ok && entryRes.html) {
    const discovered = extractIsaiDubMirrorOriginFromHtml(entryRes.html, entryRes.finalUrl);
    if (await verifySafeUrl(discovered)) {
      if (useDefaultFetcher) {
        cachedMirrorOrigin = { origin: discovered, fetchedAt: Date.now() };
        if (isAllowedMirrorOrigin('isaidub', discovered)) {
          await recordDiscoveredMirror('isaidub', discovered, 'html', {
            dnsChecker: verifySafeUrl,
          });
        }
      }
      return discovered;
    }
  }

  if (useDefaultFetcher) {
    const probed = await discoverActiveMirrorOrigin('isaidub', {
      timeoutMs: options.timeoutMs ?? 4000,
      forceProbe: Boolean(options.skipCache),
    });
    if (probed) {
      cachedMirrorOrigin = { origin: probed, fetchedAt: Date.now() };
      return probed;
    }
  }

  return DEFAULT_ISAIDUB_MIRROR;
}

/**
 * Searches https://www.isaiidub.net/ (and its active mirror origin) ONLY for direct
 * movie & web-series download page links (/download/page/<id>/).
 */
export async function searchIsaiDubDirectLinks(
  options: IsaiDubSearchOptions
): Promise<IsaiDubDirectLinkCandidate[]> {
  const rawTitle = (options.title || '').trim();
  if (rawTitle.length < 2) return [];

  const maxResults = options.maxResults ?? 10;
  const timeoutMs = options.timeoutMs ?? 9000;
  const deadline = Date.now() + timeoutMs;
  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const sessionProfile = pickBrowserProfile();

  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };

  const cacheKey = `${normalizeMovieTitleForMatch(rawTitle)}|${options.year || ''}|${
    options.isSeries ? 's' : 'm'
  }|${options.season || ''}|${options.episode || ''}`;

  if (!options.skipCache && useDefaultFetcher) {
    const hit = searchCache.get(cacheKey);
    if (hit && Date.now() - hit.fetchedAt < SEARCH_CACHE_TTL_MS) {
      return hit.items;
    }
  }

  let mirrorOrigin = await discoverIsaiDubMirrorOrigin({
    fetcher,
    dnsChecker: options.dnsChecker,
    timeoutMs: Math.min(3500, Math.max(1500, deadline - Date.now())),
    skipCache: options.skipCache,
  });

  const cleanYear = options.year?.match(/\b(201[89]|202[0-9])\b/)?.[1];
  const firstLetter = normalizeMovieTitleForMatch(rawTitle).charAt(0);
  const matchedMoviePages = new Map<
    string,
    { url: string; html?: string; score: number; isSeries: boolean }
  >();

  const runDiscoveryOnOrigin = async (origin: string): Promise<boolean> => {
    const slugUrls = buildIsaiDubSlugCandidates(
      origin,
      rawTitle,
      options.year,
      options.isSeries,
      options.season
    );
    const indexUrls: string[] = [`${origin}/recent-updates/`];
    if (options.isSeries) {
      indexUrls.push(`${origin}/tamil-dubbed-web-series/`);
      indexUrls.push(`${origin}/tamil-dubbed-web-series/?get-page=2`);
      indexUrls.push(`${origin}/tamil-dubbed-web-series/?get-page=3`);
    }
    if (cleanYear) {
      indexUrls.push(`${origin}/tamil-${cleanYear}-dubbed-movies/`);
    }
    if (/^[a-z]$/.test(firstLetter)) {
      indexUrls.push(`${origin}/tamil-atoz-dubbed-movies/${firstLetter}`);
    }

    let anyIndexOk = false;
    const probeLimit = options.isSeries ? 12 : 6;
    const probeTasks = slugUrls.slice(0, probeLimit).map(async (u) => {
      const remaining = deadline - Date.now();
      if (remaining <= 600) return;
      const res = await fetchHtmlWithGuards(u, {
        referer: `${origin}/`,
        timeoutMs: Math.min(3800, remaining),
        fetcher,
        verifySafeUrl,
        sessionProfile,
      });
      if (res.ok && res.html && /\/movie\/|\/download\/page\//i.test(res.html)) {
        anyIndexOk = true;
        const score = scoreIsaiDubTitleMatch(
          rawTitle,
          options.year,
          rawTitle,
          res.finalUrl,
          options.isSeries
        );
        matchedMoviePages.set(res.finalUrl, {
          url: res.finalUrl,
          html: res.html,
          score: Math.max(score, 900),
          isSeries: /web[\s._-]*series/i.test(res.finalUrl) || Boolean(options.isSeries),
        });
      }
    });

    const indexTasks = Array.from(new Set(indexUrls)).map(async (idxUrl) => {
      const remaining = deadline - Date.now();
      if (remaining <= 600) return;
      const res = await fetchHtmlWithGuards(idxUrl, {
        referer: `${origin}/`,
        timeoutMs: Math.min(3800, remaining),
        fetcher,
        verifySafeUrl,
        sessionProfile,
      });
      if (!res.ok || !res.html) return;
      anyIndexOk = true;
      if (useDefaultFetcher && isAllowedMirrorOrigin('isaidub', res.finalUrl)) {
        void recordDiscoveredMirror('isaidub', res.finalUrl, 'redirect', {
          dnsChecker: verifySafeUrl,
        });
      }
      const listings = extractIsaiDubListingItemsFromHtml(res.html, res.finalUrl);
      for (const item of listings) {
        const score = scoreIsaiDubTitleMatch(
          rawTitle,
          options.year,
          item.title,
          item.url,
          options.isSeries
        );
        if (score >= 520) {
          const prev = matchedMoviePages.get(item.url);
          if (!prev || score > prev.score) {
            matchedMoviePages.set(item.url, {
              url: item.url,
              html: prev?.html,
              score,
              isSeries: item.isSeries,
            });
          }
        }
      }
    });

    await Promise.all([...probeTasks, ...indexTasks]);
    return anyIndexOk;
  };

  const hadOkResponse = await runDiscoveryOnOrigin(mirrorOrigin);
  if (!hadOkResponse && matchedMoviePages.size === 0 && useDefaultFetcher && deadline - Date.now() > 2500) {
    const rotated = await markMirrorUnhealthyAndRotate('isaidub', mirrorOrigin, {
      timeoutMs: Math.min(3500, Math.max(1200, deadline - Date.now() - 800)),
    });
    if (rotated && rotated !== mirrorOrigin) {
      mirrorOrigin = rotated;
      cachedMirrorOrigin = { origin: mirrorOrigin, fetchedAt: Date.now() };
      await runDiscoveryOnOrigin(mirrorOrigin);
    }
  }

  const topPages = Array.from(matchedMoviePages.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, options.isSeries ? 4 : 2);

  if (topPages.length === 0) return [];

  // Phase 2: priority-ordered crawl of movie/series -> Original/Season -> 1080p -> Pagination -> Episode -> /download/page/<id>/
  const collected = new Map<string, IsaiDubDirectLinkCandidate>();
  const visitedPages = new Set<string>();
  const fullSeriesCrawl = Boolean(options.isSeries && !options.episode);
  let pageFetchBudget = fullSeriesCrawl ? 56 : options.isSeries ? 20 : 10;

  for (const rootPage of topPages) {
    const queue: Array<{
      url: string;
      html?: string;
      depth: number;
      seasonHint?: number;
      priority: number;
    }> = [{ url: rootPage.url, html: rootPage.html, depth: 0, priority: 1000 }];
    const maxDepth = rootPage.isSeries ? 5 : 3;

    while (queue.length > 0 && pageFetchBudget > 0 && Date.now() < deadline - 400) {
      queue.sort((a, b) => b.priority - a.priority);
      const node = queue.shift()!;
      if (visitedPages.has(node.url)) continue;
      visitedPages.add(node.url);

      let pageHtml = node.html;
      if (!pageHtml) {
        pageFetchBudget--;
        const res = await fetchHtmlWithGuards(node.url, {
          referer: `${mirrorOrigin}/`,
          timeoutMs: Math.min(3500, Math.max(800, deadline - Date.now())),
          fetcher,
          verifySafeUrl,
          sessionProfile,
        });
        if (!res.ok || !res.html) continue;
        pageHtml = res.html;
      }

      const parsed = parseIsaiDubDetailPageLinks(pageHtml, node.url, {
        isSeries: rootPage.isSeries,
        targetSeason: options.season,
        targetEpisode: options.episode,
      });

      for (const dl of parsed.downloadLinks) {
        const effSeason = dl.season ?? node.seasonHint;
        const normalizedDl =
          effSeason && dl.season !== effSeason ? { ...dl, season: effSeason } : dl;
        if (options.season && normalizedDl.season && normalizedDl.season !== options.season) continue;
        if (options.episode && normalizedDl.episode && normalizedDl.episode !== options.episode) {
          continue;
        }
        if (!collected.has(normalizedDl.downloadPageUrl)) {
          collected.set(normalizedDl.downloadPageUrl, normalizedDl);
        }
      }

      if (node.depth < maxDepth) {
        const maxBranch = fullSeriesCrawl ? 36 : rootPage.isSeries ? 8 : 4;
        const nextChildren = parsed.childPages
          .filter((c) => {
            const effSeason = c.season ?? node.seasonHint;
            if (options.season && effSeason && effSeason !== options.season) return false;
            if (options.episode && c.episode && c.episode !== options.episode) return false;
            return !visitedPages.has(c.url);
          })
          .slice(0, maxBranch);

        for (const child of nextChildren) {
          queue.push({
            url: child.url,
            depth: node.depth + 1,
            seasonHint: child.season ?? node.seasonHint,
            priority: child.priorityScore,
          });
        }
      }
    }
  }

  const results = Array.from(collected.values())
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, maxResults);

  if (useDefaultFetcher && results.length > 0) {
    if (searchCache.size > 200) searchCache.clear();
    searchCache.set(cacheKey, { items: results, fetchedAt: Date.now() });
  }

  return results;
}

/**
 * Unwraps an isaiDub download chain:
 *   isaidub.green/download/page/<id>/
 *     -> dubpage.xyz/download/view/<id>
 *     -> dubmv.xyz/download/file/<id>
 *     -> download.isaidub.dad/download.php?url=https://...dubshare.one/...mp4
 *     -> 302 Location: https://<bucket>.r2.cloudflarestorage.com/...mp4?X-Amz-...
 *
 * Preserves ALL query parameters (including AWS4 R2 signatures) and registers a
 * server-side stream token for HTTP Range playback through /api/movies/direct-stream/:token.
 */
export async function resolveIsaiDubDownloadUrl(
  initialUrl: string,
  options: IsaiDubResolveOptions = {}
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

  if (!(await verifySafeUrl(initialUrl))) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [],
      error: 'Unsafe or invalid isaiDub URL.',
    };
  }

  let currentUrl = initialUrl;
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
    // IMPORTANT: Keep full query string intact so Cloudflare R2 AWS4 signatures remain valid!
    const finalName = explicitFilename || detectedFilename;
    const lowerCheck = `${finalName || ''} ${finalUrl}`.toLowerCase();
    const needsRemux =
      lowerCheck.includes('.mkv') ||
      lowerCheck.includes('.avi') ||
      /\b(x265|hevc|h\.?265|10[\s-]?bit|hi10p|ac3|eac3|dts|truehd)\b/i.test(lowerCheck) ||
      (contentType || '').toLowerCase().includes('matroska');

    const session = registerDirectStreamSession({
      finalUrl,
      referer: currentReferer,
      userAgent: sessionUa,
      filename: finalName,
      contentType: contentType || 'video/mp4',
      contentLength,
      needsRemux,
    });

    return {
      ok: true,
      finalUrl,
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
        error: 'Timed out while unwrapping isaiDub direct link.',
      };
    }

    if (!(await verifySafeUrl(currentUrl))) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe redirect hop from isaiDub.',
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
        error: 'Failed to connect to isaiDub download server.',
      };
    } finally {
      clearTimeout(timer);
    }

    // Handle 3xx redirects (download.isaidub.dad/download.php?url=... -> signed R2 MP4 URL!)
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel?.().catch(() => {});
      if (!loc) break;
      let nextUrl = '';
      try {
        nextUrl = new URL(loc, currentUrl).toString();
      } catch {
        break;
      }
      if (!(await verifySafeUrl(nextUrl))) {
        return {
          ok: false,
          usedGDrive: false,
          needsRemux: false,
          hops,
          error: 'Blocked unsafe redirect destination from isaiDub.',
        };
      }
      // If redirected directly to a signed MP4/MKV storage URL (e.g. Cloudflare R2), return immediately!
      if (
        VIDEO_EXT_REGEX.test(nextUrl) ||
        /r2\.cloudflarestorage\.com|dubshare\.one/i.test(nextUrl)
      ) {
        if (!hops.includes('isaiDub R2 Direct')) hops.push('isaiDub R2 Direct');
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
        error: `isaiDub server returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, MAX_HTML_BYTES);
    const $ = cheerio.load(html);

    // Extract clean filename and size label from dubmv.xyz details block if present
    const detailsText = $('.details').text().replace(/\s+/g, ' ').trim();
    const fileMatch =
      /File Name:\s*(.+?)(?=\s*(?:File Size:|Video Size:|Format:|Duration:|Added On:|$))/i.exec(
        detailsText
      );
    if (fileMatch?.[1]) {
      const cleanName = fileMatch[1]
        .replace(/^isaiDub\.[a-z]+\s*-\s*/i, '')
        .replace(/\s*\([\d.]+\s*(?:GB|MB)\)\s*(?=\.[a-z0-9]+$|$)/i, '')
        .trim();
      if (cleanName.length >= 4) detectedFilename = cleanName;
    }
    const explicitSizeMatch =
      /File Size:\s*([\d.]+\s*(?:GB|MB|GiB|MiB))/i.exec(detailsText) ||
      SIZE_REGEX.exec(detailsText);
    if (explicitSizeMatch?.[1]) {
      detectedSizeLabel = explicitSizeMatch[1].replace(/([0-9.])([GM])/i, '$1 $2').toUpperCase();
    }

    // Rank next download links on isaiDub / dubpage / dubmv pages
    const candidates: Array<{ url: string; score: number }> = [];
    $('a[href]').each((_, el) => {
      const $el = $(el);
      const rawHref = ($el.attr('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
      let abs = '';
      try {
        abs = new URL(rawHref, currentUrl).toString();
      } catch {
        return;
      }
      if (!isSafeExternalHttpUrl(abs) || abs === currentUrl || visited.has(abs)) return;
      const lower = abs.toLowerCase();
      const text = $el.text().replace(/\s+/g, ' ').trim().toLowerCase();

      let score = 0;
      if (/download\.php\?url=/i.test(lower)) score = 1000;
      else if (VIDEO_EXT_REGEX.test(lower)) score = 950;
      else if (/\/download\/file\/\d+/i.test(lower)) score = 900;
      else if (/\/download\/view\/\d+/i.test(lower)) score = 850;
      else if (/\/download\/page\/\d+/i.test(lower)) score = 800;
      else if (/download\s*server/i.test(text)) score = 700;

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
    error: 'Could not unwrap a direct MP4 link from isaiDub.',
  };
}

export interface IsaiDubSeriesEntry {
  id: string;
  slug: string;
  url: string;
  title: string;
  year?: string;
}

const SERIES_CATALOG_CACHE_TTL_MS = 20 * 60 * 1000;
const SERIES_EPISODES_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedIsaiDubSeriesCatalog: { items: IsaiDubSeriesEntry[]; fetchedAt: number } | null = null;
const isaiDubSeriesEpisodesCache = new Map<
  string,
  { response: SeriesEpisodesResponse; fetchedAt: number }
>();

export async function fetchIsaiDubTamilWebSeriesCatalog(options: {
  maxPages?: number;
  skipCache?: boolean;
  fetcher?: HopFetcher;
  dnsChecker?: (url: string) => Promise<boolean>;
} = {}): Promise<IsaiDubSeriesEntry[]> {
  const useDefaultFetcher = !options.fetcher;
  if (
    !options.skipCache &&
    useDefaultFetcher &&
    cachedIsaiDubSeriesCatalog &&
    Date.now() - cachedIsaiDubSeriesCatalog.fetchedAt < SERIES_CATALOG_CACHE_TTL_MS
  ) {
    return cachedIsaiDubSeriesCatalog.items;
  }

  const fetcher = options.fetcher || getDefaultFetcher();
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };
  const sessionProfile = pickBrowserProfile();

  let mirrorOrigin = await discoverIsaiDubMirrorOrigin({
    fetcher,
    dnsChecker: options.dnsChecker,
    timeoutMs: 4500,
    skipCache: options.skipCache,
  });

  const maxPages = Math.max(1, Math.min(options.maxPages ?? 3, 5));
  const loadSeriesFromOrigin = async (origin: string) => {
    const pageUrls = Array.from({ length: maxPages }, (_, idx) =>
      idx === 0
        ? `${origin}/tamil-dubbed-web-series/`
        : `${origin}/tamil-dubbed-web-series/?get-page=${idx + 1}`
    );

    return Promise.all(
      pageUrls.map(async (u) => {
        const res = await fetchHtmlWithGuards(u, {
          referer: `${origin}/`,
          timeoutMs: 6500,
          fetcher,
          verifySafeUrl,
          sessionProfile,
        });
        if (!res.ok || !res.html) return [];
        if (useDefaultFetcher && isAllowedMirrorOrigin('isaidub', res.finalUrl)) {
          void recordDiscoveredMirror('isaidub', res.finalUrl, 'redirect', {
            dnsChecker: verifySafeUrl,
          });
        }
        return extractIsaiDubListingItemsFromHtml(res.html, res.finalUrl);
      })
    );
  };

  let pages = await loadSeriesFromOrigin(mirrorOrigin);
  if (pages.every((list) => list.length === 0) && useDefaultFetcher) {
    const rotated = await markMirrorUnhealthyAndRotate('isaidub', mirrorOrigin, {
      timeoutMs: 4000,
    });
    if (rotated && rotated !== mirrorOrigin) {
      mirrorOrigin = rotated;
      cachedMirrorOrigin = { origin: mirrorOrigin, fetchedAt: Date.now() };
      pages = await loadSeriesFromOrigin(mirrorOrigin);
    }
  }

  const merged = new Map<string, IsaiDubSeriesEntry>();
  for (const list of pages) {
    for (const item of list) {
      let slug = '';
      try {
        const pathname = new URL(item.url).pathname.replace(/^\/+|\/+$/g, '');
        slug = pathname.replace(/^movie\//i, '').trim();
      } catch {
        continue;
      }
      if (!slug || merged.has(slug)) continue;
      const cleanTitle = item.title
        .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
        .replace(/\(\s*Tamil\s*Dubbed\s*(?:Web\s*Series|Series)?\s*\)/gi, '')
        .replace(/\s*(?:Tamil\s*Dubbed\s*)?Web\s*Series\s*$/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      merged.set(slug, {
        id: `idb:${slug}`,
        slug,
        url: item.url,
        title: cleanTitle || item.title,
        year: item.year,
      });
    }
  }

  const items = Array.from(merged.values());
  if (useDefaultFetcher && items.length > 0) {
    cachedIsaiDubSeriesCatalog = { items, fetchedAt: Date.now() };
  }
  return items;
}

export function isaiDubSeriesEntryToCatalogItem(entry: IsaiDubSeriesEntry): MovieCatalogItem {
  return {
    id: entry.id,
    name: entry.title,
    posterUrl: undefined,
    backgroundUrl: undefined,
    releaseYear: entry.year,
    description: `Tamil Dubbed Web Series · Episode-Wise Direct MP4 (${entry.url})`,
    genres: ['Web Series', 'Tamil Dubbed'],
    catalogSource: 'isaiDub · Tamil Dubbed Web Series',
    audioBadge: 'TAM DUBBED SERIES',
    qualityBadge: 'HD',
    isMultiAudio: false,
    hasTamilAudio: true,
    isSeries: true,
    topicUrl: entry.url,
  };
}

export async function searchIsaiDubTamilSeries(
  query: string,
  year?: string,
  options: {
    skipCache?: boolean;
    fetcher?: HopFetcher;
    dnsChecker?: (url: string) => Promise<boolean>;
  } = {}
): Promise<IsaiDubSeriesEntry[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const catalog = await fetchIsaiDubTamilWebSeriesCatalog({
    ...options,
    maxPages: 3,
  }).catch(() => [] as IsaiDubSeriesEntry[]);

  const scored = catalog
    .map((entry) => ({
      entry,
      score: scoreIsaiDubTitleMatch(cleanQuery, year, entry.title, entry.url, true),
    }))
    .filter((x) => x.score >= 520)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.entry);

  if (scored.length > 0) return scored;

  const fetcher = options.fetcher || getDefaultFetcher();
  const useDefaultFetcher = !options.fetcher;
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (options.dnsChecker) return options.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };
  const sessionProfile = pickBrowserProfile();
  const mirrorOrigin = await discoverIsaiDubMirrorOrigin({
    fetcher,
    dnsChecker: options.dnsChecker,
    timeoutMs: 4000,
    skipCache: options.skipCache,
  });
  const slugUrls = buildIsaiDubSlugCandidates(mirrorOrigin, cleanQuery, year, true).slice(0, 6);
  const probes = await Promise.all(
    slugUrls.map(async (u): Promise<IsaiDubSeriesEntry | null> => {
      const res = await fetchHtmlWithGuards(u, {
        referer: `${mirrorOrigin}/`,
        timeoutMs: 4000,
        fetcher,
        verifySafeUrl,
        sessionProfile,
      });
      if (!res.ok || !res.html) return null;
      if (!/\/movie\/|\/download\/page\//i.test(res.html)) return null;
      let slug = '';
      try {
        slug = new URL(res.finalUrl).pathname.replace(/^\/+|\/+$/g, '').replace(/^movie\//i, '');
      } catch {
        return null;
      }
      if (!slug) return null;
      return {
        id: `idb:${slug}`,
        slug,
        url: res.finalUrl,
        title: cleanQuery,
        year,
      };
    })
  );

  return probes.filter((x): x is IsaiDubSeriesEntry => x !== null);
}

export async function fetchIsaiDubSeriesEpisodes(opts: {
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
  const useDefaultFetcher = !opts.fetcher;
  const cacheKey = `${seriesId.toLowerCase()}::${(opts.title || '').toLowerCase()}::${requestedQuality.toLowerCase()}`;
  if (!skipCache && useDefaultFetcher) {
    const cached = isaiDubSeriesEpisodesCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < SERIES_EPISODES_CACHE_TTL_MS) {
      return cached.response;
    }
  }

  const fetcher = opts.fetcher || getDefaultFetcher();
  const verifySafeUrl = async (candidate: string) => {
    if (!isSafeExternalHttpUrl(candidate)) return false;
    if (opts.dnsChecker) return opts.dnsChecker(candidate);
    if (useDefaultFetcher) return assertSafeExternalUrlWithDns(candidate);
    return true;
  };
  const sessionProfile = pickBrowserProfile();

  const mirrorOrigin = await discoverIsaiDubMirrorOrigin({
    fetcher,
    dnsChecker: opts.dnsChecker,
    timeoutMs: 4000,
    skipCache,
  });

  const collected = new Map<string, IsaiDubDirectLinkCandidate>();

  // Strategy 1: If explicit isaiDub series URL or idb:<slug> provided, crawl that tree directly!
  let directRootUrl = opts.url && isIsaiDubRelatedUrl(opts.url)
    ? (useDefaultFetcher ? rewriteUrlToActiveMirror('isaidub', opts.url) : opts.url)
    : '';
  if (!directRootUrl && seriesId.startsWith('idb:')) {
    const slug = seriesId.slice(4).replace(/^\/+|\/+$/g, '');
    if (slug) directRootUrl = `${mirrorOrigin}/movie/${slug}/`;
  }

  if (directRootUrl) {
    const visited = new Set<string>();
    const queue: Array<{
      url: string;
      depth: number;
      seasonHint?: number;
      episodeHint?: number;
      priority: number;
    }> = [{ url: directRootUrl, depth: 0, priority: 1000 }];
    let budget = 56;
    const deadline = Date.now() + 16_000;

    while (queue.length > 0 && budget > 0 && Date.now() < deadline) {
      queue.sort((a, b) => b.priority - a.priority);
      const batch = queue.splice(0, Math.min(2, queue.length));
      const nodes = batch.filter((n) => !visited.has(n.url) && budget-- > 0);
      if (nodes.length === 0) break;
      for (const n of nodes) visited.add(n.url);

      const pages = await Promise.all(
        nodes.map(async (node) => {
          const res = await fetchHtmlWithGuards(node.url, {
            referer: `${mirrorOrigin}/`,
            timeoutMs: 5000,
            fetcher,
            verifySafeUrl,
            sessionProfile,
          });
          if (!res.ok || !res.html) return null;
          return { node, parsed: parseIsaiDubDetailPageLinks(res.html, res.finalUrl, { isSeries: true }) };
        })
      );

      for (const item of pages) {
        if (!item) continue;
        const { node, parsed } = item;
        for (const dl of parsed.downloadLinks) {
          const season = dl.season ?? node.seasonHint ?? 1;
          const episode = dl.episode ?? node.episodeHint;
          if (!episode) continue;
          const enriched: IsaiDubDirectLinkCandidate = { ...dl, season, episode, isSeries: true };
          const key = `${season}:${episode}`;
          const prev = collected.get(key);
          if (shouldReplaceIsaiDubEpisode(prev, enriched, requestedQuality)) {
            collected.set(key, enriched);
          }
        }
        if (node.depth < 5) {
          for (const child of parsed.childPages.slice(0, 36)) {
            if (!visited.has(child.url)) {
              queue.push({
                url: child.url,
                depth: node.depth + 1,
                seasonHint: child.season ?? node.seasonHint,
                episodeHint: child.episode ?? node.episodeHint,
                priority: child.priorityScore,
              });
            }
          }
        }
      }
    }
  }

  // Strategy 2: Search isaiDub by series title & year across /tamil-dubbed-web-series/ + slugs
  // Also run when Strategy 1 only returned a later season or started past Episode 1 so sibling seasons/1080p packs merge in!
  const currentVals = Array.from(collected.values());
  const currentSeasons = new Set(currentVals.map((c) => c.season ?? 1));
  const minEpFound = currentVals.reduce((m, c) => Math.min(m, c.episode ?? 999), 999);
  const needsSupplementSearch =
    collected.size === 0 ||
    (currentSeasons.size === 1 && !currentSeasons.has(1)) ||
    (collected.size > 0 && minEpFound > 1) ||
    !currentVals.some((c) => c.qualityLabel.toLowerCase() === requestedQuality.toLowerCase());

  if (needsSupplementSearch && opts.title && opts.title.trim().length >= 2) {
    const candidates = await searchIsaiDubDirectLinks({
      title: opts.title,
      year: opts.year,
      isSeries: true,
      maxResults: 120,
      timeoutMs: 13_000,
      fetcher,
      dnsChecker: opts.dnsChecker,
      skipCache,
    }).catch(() => [] as IsaiDubDirectLinkCandidate[]);

    let fallbackEpIdx = 1;
    for (const dl of candidates) {
      if (/sample/i.test(dl.title)) continue;
      const season = dl.season ?? 1;
      const episode = dl.episode ?? (dl.isSeries ? fallbackEpIdx++ : undefined);
      if (!episode) continue;
      const key = `${season}:${episode}`;
      const prev = collected.get(key);
      const enriched: IsaiDubDirectLinkCandidate = { ...dl, season, episode, isSeries: true };
      if (shouldReplaceIsaiDubEpisode(prev, enriched, requestedQuality)) {
        collected.set(key, enriched);
      }
    }
  }

  if (collected.size === 0) return null;

  const sortedRaw = Array.from(collected.values()).sort((a, b) => {
    const sa = a.season ?? 1;
    const sb = b.season ?? 1;
    if (sa !== sb) return sa - sb;
    return (a.episode ?? 1) - (b.episode ?? 1);
  });

  const episodes: SeriesEpisodeOption[] = sortedRaw.map((ep) => {
    const season = ep.season ?? 1;
    const episode = ep.episode ?? 1;
    const qLabel = ep.qualityLabel || '720p';
    const qRank =
      qLabel === '4K' ? 500 : qLabel === '1080p' ? 400 : qLabel === '720p' ? 300 : 200;
    const cleanEpTitle = ep.title || `Episode ${episode}`;

    return {
      id: `idb_${seriesId}_s${season}_e${episode}`,
      season,
      episode,
      label: `Episode ${episode}`,
      episodeTitle: cleanEpTitle,
      sizeLabel: ep.sizeLabel,
      qualityLabel: qLabel,
      audioLabel: 'Tamil Dubbed',
      audioLanguages: ['Tamil'],
      infoHash: '',
      filename: `${cleanEpTitle}.mp4`,
      resolveOnPlay: false,
      stream: {
        id: `idb_stream_s${season}_e${episode}`,
        title: cleanEpTitle,
        displayTitle: `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')} · ${cleanEpTitle}`,
        sourceAddon: 'isaiDub Direct',
        providerName: 'isaiDub · Tamil Dubbed Series',
        qualityLabel: qLabel,
        qualityRank: qRank,
        audioLabel: 'Tamil Dubbed',
        audioLanguages: ['Tamil'],
        isTamilOrDual: true,
        isPureTamil: true,
        isMultiAudio: false,
        sizeLabel: ep.sizeLabel,
        seeders: 96,
        pendingResolveUrl: ep.downloadPageUrl,
        needsResolve: true,
        isGoogleDrive: false,
        isMultiHopAdLink: false,
        fallbackOpenUrl: ep.downloadPageUrl,
        filename: `${cleanEpTitle}.mp4`,
        referer: ep.sourcePageUrl,
        sourcesTrackers: [],
        fastPlayScore: 5400,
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
    if (isaiDubSeriesEpisodesCache.size > 120) isaiDubSeriesEpisodesCache.clear();
    isaiDubSeriesEpisodesCache.set(cacheKey, { response, fetchedAt: Date.now() });
  }
  return response;
}
