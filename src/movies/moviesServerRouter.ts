import type { Express, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import dns from 'dns';
import { Readable } from 'stream';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import type {
  TorrentStreamEngine,
  TorrentStreamFile,
} from 'torrent-stream';
import type {
  MovieAudioTrackInfo,
  MovieCatalogItem,
  MovieCategorySection,
  MovieStreamOption,
  MoviesHomeResponse,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
} from './moviesTypes.ts';
import * as cheerio from 'cheerio';

import {
  isSafeExternalHttpUrl,
  isSafeExternalTrackerUrl,
  sanitizeHttpRangeHeader,
} from '../utils/videoExtractor.ts';
import { sanitizeErrorMessage, tryAcquireTranscodeSlot } from '../utils/ssrfGuard.ts';
import {
  findFfmpegBin,
  findFfprobeBin,
  inferCanCopyVideoFromCodec,
} from '../utils/ffmpegResolver.ts';
import {
  PUBLIC_FALLBACK_TRACKERS,
  TORRENT_ENGINE_CONFIG,
  injectPublicTrackersIntoMagnet,
} from './torrentTrackersConfig.ts';
import {
  cleanDisplayEpisodeTitle,
  computeSequentialPieceRanges,
  getStreamPriorityTier,
  normalizeAndSortSeriesEpisodes,
  parseStreamSizeGb,
  type ContentPriorityCategory,
} from './moviePlaybackUtils.ts';
import {
  loadScraperConfig,
  resetScraperConfig,
  resolveDirectMediaUrl,
  saveScraperConfig,
  scrapeDetailVariants,
  scrapeListingPage,
} from '../utils/modularScraper.ts';
import {
  assertSafeExternalUrlWithDns,
  extractDirectLinksFromTopicHtml,
  extractDirectUrlExpiryMs,
  getDirectStreamSession,
  isDirectCandidate1080pUnder5Gb,
  matchesRequestedReleaseFilename,
  normalizeMovieTitleForMatch,
  parseGoogleDriveConfirmHtml,
  parseSizeLabelToGb,
  registerDirectStreamSession,
  resolveMultiHopDirectUrl,
  sanitizeMovieDownloadFilename,
  scoreTamilMvTopicMatch,
  type MultiHopResolveResult,
} from './tamilMvDirectResolver.ts';
import {
  fetchIsaiDubSeriesEpisodes,
  fetchIsaiDubTamilWebSeriesCatalog,
  isEligibleForIsaiDub,
  isIsaiDubRelatedUrl,
  isaiDubSeriesEntryToCatalogItem,
  resolveIsaiDubDownloadUrl,
  searchIsaiDubDirectLinks,
  searchIsaiDubTamilSeries,
} from './isaiDubDirectResolver.ts';
import {
  fetchMoviesdaSeriesEpisodes,
  fetchMoviesdaTamilWebSeriesCatalog,
  isMoviesdaRelatedUrl,
  moviesdaEntryToCatalogItem,
  resolveMoviesdaDownloadUrl,
  searchMoviesdaDirectMovies,
  searchMoviesdaTamilSeries,
} from './moviesdaDirectResolver.ts';
import {
  fetchKuttyMoviesCatalog,
  isKuttyMoviesRelatedUrl,
  kuttyMoviesEntryToCatalogItem,
  resolveKuttyMoviesDownloadUrl,
  searchKuttyMoviesDirectMovies,
} from './kuttyMoviesDirectResolver.ts';
import {
  fetchNetMirrorSeriesEpisodes,
  fetchNetMirrorStreamsForTarget,
  fetchNetMirrorTamilCatalog,
  isNetMirrorRelatedUrl,
  resolveNetMirrorDownloadUrl,
  searchNetMirrorTamilCatalog,
} from './netMirrorDirectResolver.ts';
import {
  fetchTamilBlastersCatalogBundle,
  fetchTamilBlastersPageStreams,
  isTamilBlastersRelatedUrl,
  resolveTamilBlastersDownloadUrl,
  sanitizeTrustedTamilBlastersUrl,
  searchTamilBlastersDirectStreams,
} from './tamilBlastersFallback.ts';
import {
  pickBrowserProfile,
  stealthFetchBuffer,
  stealthFetchJson,
  stealthFetchTextWithMeta,
} from '../utils/stealthHttpClient.ts';
import { fetchWithSniBypass } from '../utils/sniBypass.ts';
import {
  clearSingleMirror,
  discoverActiveMirrorOrigin,
  getAllMirrorStatuses,
  getCachedMirrorOrigin,
  getOrderedMirrorCandidates,
  hasPersistedMirrorConfig,
  isAllowedMirrorOrigin,
  isValidMirrorSource,
  recordDiscoveredMirror,
  refreshAllMirrors,
  resetAllMirrors,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';
import {
  classifyStreamSource,
  exportLinkIndexSnapshot,
  getLinkIndexStats,
  isDirectNonTorrentStreamAllowed,
  isDirectTopicUrlAllowed,
  isLocked1080pUnder5GbStream,
  isTamilMvTopicUrl,
  lookupIndexedMovieLink,
  markIndexedMovieLinkExpired,
  matchTopicCandidatesToCatalog,
  pauseBackgroundLinkIndexer,
  sanitizeStreamsForIndex,
  startBackgroundLinkIndexer,
  upsertIndexedMovieLink,
  type CatalogCategoryCode,
  type DirectIndexSourceKey,
  type TopicIndexCandidate,
} from './movieLinkIndexServer.ts';
import {
  handleGetMovieTrailers,
  handleGetMovieTrailerStream,
  resolveTrailersForMovie,
} from './movieTrailersServer.ts';
import {
  readJsonFile,
  readJsonRecordEntry,
  writeJsonFile,
  writeJsonRecordEntry,
  type JsonRecordItem,
} from '../utils/jsonStore.ts';
import {
  ensureDatabaseInitialized,
  enrichRecordWithImdb,
  filterMasterDatabaseRecords,
  getDailyUpdatesSnapshot,
  getDatabaseGenreSections,
  getDatabaseStats,
  getHeroBanners,
  getMasterRecordById,
  getStructuredDatabaseHomeSections,
  ingestLiveCatalogItems,
  mergeDailySourcesChecked,
  persistDynamicDbRecords,
  queryMasterDatabase,
  repairMissingPostersBatch,
  resolveImdbFromSuggestion,
  searchMasterDatabase,
  startRealtimeDailySyncScheduler,
  syncDailyReleasesRealtime,
} from './tamilMovieDatabase.ts';

function isValidTorrentInfoHash(hash: string): boolean {
  return /^[a-f0-9]{32,40}$/i.test(hash);
}

const execFileAsync = promisify(execFile);

const MEDIAFUSION_BASE = 'https://mediafusion.elfhosted.com';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const TORRENTSDB_BASE = 'https://torrentsdb.com';
const TORRENTIO_BASE = 'https://torrentio.strem.fun';
const COMET_BASE = 'https://comet.elfhosted.com';
const getTamilMvMirrors = (): string[] => getOrderedMirrorCandidates('tamilmv');

function sanitizeTrustedTamilMvUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    if (!isAllowedMirrorOrigin('tamilmv', parsed.origin)) return undefined;
    const fullPath = `${parsed.pathname}${parsed.search}`;
    if (!fullPath.includes('/forums/topic/') && !fullPath.includes('attachment.php')) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function sanitizeTrackersList(rawTrackers: string[]): string[] {
  const out: string[] = [];
  for (const t of rawTrackers) {
    const cleaned = t.replace(/^tracker:/i, '').trim();
    if (cleaned && isSafeExternalTrackerUrl(cleaned)) {
      out.push(cleaned);
      if (out.length >= 30) break;
    }
  }
  return out;
}

const getDefaultBrowserUa = () => pickBrowserProfile().userAgent;

const torrentAttachmentUrlMap = new Map<string, { attachmentUrl: string; referer: string }>();

const TAMIL_ONLY_REGEX = /\b(tamil|tam)\b|தமிழ்/i;
const MULTI_AUDIO_REGEX = /\b(multi[\s._-]*audio|dual[\s._-]*audio)\b|\+/i;
const RESOLUTION_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SEEDERS_REGEX = /👤\s*(\d+)/;
const SIZE_REGEX = /💾\s*([\d.]+\s*(?:GB|MB|GiB|MiB))/i;
const ENGINE_REGEX = /⚙️\s*([^\n\r]+)/;
const SERIES_EPISODE_REGEX = /\b(s\d{1,3}\s*ep|ep\s*\(\d+|bigg\s*boss|season\s*\d+)\b/i;
const NON_MOVIE_ENTRY_REGEX =
  /\b(flac|alac|mp3\s*songs?|video\s*song|audio\s*launch|music\s*video\s*album|yt-dl|soundtrack|bgm|teaser|trailer|glimpse|promo)\b/i;
const NON_TAMIL_ONLY_TITLE_REGEX =
  /\b(telugu|malayalam|hindi|kannada|english|bengali|marathi|punjabi|korean)\b/i;

function computeFastPlayScore(
  qualityLabel: string,
  sizeLabel: string | undefined,
  seeders: number,
  isDirect: boolean,
  titleText: string
): number {
  const q = qualityLabel.toUpperCase();
  if (isDirect) return 5000 + (q === '1080P' ? 400 : q === '720P' ? 220 : 120);
  const sizeGb = parseStreamSizeGb(sizeLabel);
  const isRemux = /\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b/i.test(
    titleText
  );
  const isEfficientHevc = /\b(x265|hevc|h\.?265|10[\s-]?bit)\b/i.test(titleText);
  const isStreamRip = /\b(web[\s._-]?dl|webrip|hdrip|dd\+?5\.1|aac|x264|avc)\b/i.test(titleText);

  let score = 0;
  // Default 1080p smart ranking: stream-friendly 1080p (<=3GB / x265 / compressed) > 720p fallback > 8GB+ remux
  if (q === '1080P') {
    score += 520;
    if (sizeGb <= 3.0 && !isRemux) {
      score += 280;
      if (isEfficientHevc) score += 90;
      if (isStreamRip) score += 40;
    } else if (sizeGb <= 5.0 && !isRemux) {
      score += 120;
    } else if (sizeGb >= 8.0 || isRemux) {
      score -= 420;
    }
  } else if (q === '720P') {
    score += 360;
    if (sizeGb <= 2.2 && !isRemux) score += 160;
    else if (sizeGb <= 3.5 && !isRemux) score += 80;
    if (isEfficientHevc) score += 40;
  } else if (q === 'HD' || q === 'WEB-DL') {
    score += 300;
    if (sizeGb <= 3.0 && !isRemux) score += 120;
  } else if (q === '4K' || q === '2160P' || q === '1440P') {
    score += 170;
    if (sizeGb >= 8.0 || isRemux) score -= 320;
  } else {
    score += 190;
  }

  if (isRemux) score -= 260;
  if (sizeGb >= 8.0) score -= Math.min(260, Math.round((sizeGb - 7) * 28));

  score += Math.min(240, Math.max(0, seeders) * 5);
  if (seeders === 0) score -= 180;
  return score;
}

const dohResolver = new dns.Resolver();
try {
  dohResolver.setServers(['1.1.1.1', '1.0.0.1']);
} catch {
  // Ignore if unsupported
}

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 9000,
  referer?: string,
  maxRetries = 1
): Promise<string> {
  const res = await stealthFetchTextWithMeta(url, {
    timeoutMs,
    referer,
    kind: 'html',
    maxRetries,
  });
  if (res.finalUrl && isAllowedMirrorOrigin('tamilmv', res.finalUrl)) {
    try {
      const reqOrigin = new URL(url).origin.toLowerCase();
      const finOrigin = new URL(res.finalUrl).origin.toLowerCase();
      if (finOrigin !== reqOrigin) {
        await recordDiscoveredMirror('tamilmv', finOrigin, 'redirect');
      }
    } catch {
      // Ignore malformed redirect URL
    }
  }
  return res.text;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 11_000,
  referer?: string,
  maxRetries = 1
): Promise<T> {
  return stealthFetchJson<T>(url, {
    timeoutMs,
    referer,
    kind: 'json',
    maxRetries,
  });
}

const STREAMS_MEMORY_CACHE_TTL_MS = 15 * 60 * 1000;
const STREAMS_MEMORY_CACHE_MAX = 200;
const streamsMemoryCache = new Map<
  string,
  { streams: MovieStreamOption[]; totalBeforeTamilFilter: number; fetchedAt: number }
>();

function setStreamsMemoryCache(
  key: string,
  entry: { streams: MovieStreamOption[]; totalBeforeTamilFilter: number; fetchedAt: number }
): void {
  if (streamsMemoryCache.size >= STREAMS_MEMORY_CACHE_MAX) {
    const oldestKey = streamsMemoryCache.keys().next().value;
    if (oldestKey) streamsMemoryCache.delete(oldestKey);
  }
  streamsMemoryCache.set(key, entry);
}

function withSoftTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    promise.then(
      (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      }
    );
  });
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAudioLanguages(text: string): string[] {
  const langs: Array<[RegExp, string]> = [
    [/\b(tamil|tam)\b|தமிழ்/i, 'Tamil'],
    [/\b(telugu|tel)\b/i, 'Telugu'],
    [/\b(hindi|hin)\b/i, 'Hindi'],
    [/\b(malayalam|mal)\b/i, 'Malayalam'],
    [/\b(kannada|kan)\b/i, 'Kannada'],
    [/\b(english|eng)\b/i, 'English'],
    [/\b(korean|kor)\b/i, 'Korean'],
    [/\b(japanese|jap)\b/i, 'Japanese'],
    [/\b(chinese|chi)\b/i, 'Chinese'],
    [/\b(spanish|spa)\b/i, 'Spanish'],
  ];
  const found: string[] = [];
  for (const [rx, label] of langs) {
    if (rx.test(text) && !found.includes(label)) {
      found.push(label);
    }
  }
  return found;
}

function extractQualityBadge(text: string): string | undefined {
  const m = RESOLUTION_REGEX.exec(text)?.[1]?.toUpperCase();
  if (!m) return undefined;
  if (m === '2160P' || m === '4K') return '4K';
  return m.replace('P', 'p');
}

interface RawStremioMeta {
  id?: string;
  imdb_id?: string;
  name?: string;
  poster?: string;
  background?: string;
  releaseInfo?: string;
  year?: string | number;
  description?: string;
  imdbRating?: string | number;
  runtime?: string;
  genre?: string[];
  genres?: string[];
  language?: string;
}

// Persistent JSON files for Cinemeta/IMDb poster & genre enrichment
const POSTER_LOOKUP_JSON_FILE = 'poster-lookup.json';
const IMDB_META_JSON_FILE = 'imdb-meta.json';
const TOPIC_PAGES_JSON_FILE = 'topic-pages.json';
const TAMILMV_HOME_JSON_FILE = 'tamilmv-home.json';
const MEDIAFUSION_JSON_FILE = 'mediafusion-sections.json';
const MARVEL_JSON_FILE = 'marvel-bundle.json';
const MOVIES_HOME_JSON_FILE = 'movies-home.json';
const MOVIES_SEARCH_JSON_FILE = 'movies-search.json';
const MOVIES_STREAMS_JSON_FILE = 'movies-streams.json';
const MOVIES_SERIES_JSON_FILE = 'movies-series.json';

interface PosterLookupEntry {
  posterUrl?: string;
  backgroundUrl?: string;
  imdbId?: string;
  imdbRating?: string;
  description?: string;
  genres?: string[];
}

interface ImdbMetaEntry {
  posterUrl?: string;
  backgroundUrl?: string;
  releaseYear?: string;
  description?: string;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
}

const BROKEN_POSTER_REGEX = /\[redacted\]|placeholder|no[-_]?poster|default[-_]?poster/i;

function sanitizePosterUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('http')) return undefined;
  if (BROKEN_POSTER_REGEX.test(trimmed)) return undefined;
  return trimmed.replace(/^https?:\/\/live\.metahub\.space\//i, 'https://images.metahub.space/');
}

function normalizeTitleKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]/g, '');
}

function extractTitleTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function parseStartYear(raw?: string | number): number | null {
  if (raw === undefined || raw === null) return null;
  const m = /(19\d{2}|20\d{2})/.exec(String(raw));
  return m ? Number(m[1]) : null;
}

function scorePosterCandidate(
  queryTitle: string,
  queryYear: string | undefined,
  candTitle: string,
  candYear: string | number | undefined
): number {
  const qNorm = normalizeTitleKey(queryTitle);
  const cNorm = normalizeTitleKey(candTitle);
  if (qNorm.length < 2 || cNorm.length < 2) return -1000;

  const qYear = parseStartYear(queryYear);
  const cYear = parseStartYear(candYear);
  let yearScore = 0;
  if (qYear !== null && cYear !== null) {
    const diff = Math.abs(qYear - cYear);
    if (diff === 0) yearScore = 320;
    else if (diff === 1) yearScore = 200;
    else if (diff === 2) yearScore = 40;
    else return -1000; // Never match e.g. 2026 release to a 1989 movie with the same name
  } else if (qYear !== null && cYear === null) {
    yearScore = -60;
  }

  if (qNorm === cNorm) {
    return 720 + yearScore;
  }

  const qTokens = extractTitleTokens(queryTitle);
  const cTokens = extractTitleTokens(candTitle);
  if (qTokens.length === 0 || cTokens.length === 0) return -1000;

  // Reject very short single-word substrings unless exact match (already handled above)
  if (qNorm.length <= 3) return -1000;

  const cSet = new Set(cTokens);
  const qSet = new Set(qTokens);
  const matchedQ = qTokens.filter((t) => cSet.has(t)).length;
  const matchedC = cTokens.filter((t) => qSet.has(t)).length;
  const qRecall = matchedQ / qTokens.length;
  const cPrecision = matchedC / cTokens.length;

  if (qRecall === 1 && cPrecision >= 0.65 && (qYear === null || cYear === null || Math.abs(qYear - cYear) <= 1)) {
    return 600 + yearScore;
  }
  if (qRecall >= 0.8 && cPrecision >= 0.75 && qTokens.length >= 2 && (qYear === null || cYear === null || Math.abs(qYear - cYear) <= 1)) {
    return 560 + yearScore;
  }
  return -1000;
}

async function lookupImdbSuggestion(
  cleanTitle: string,
  year?: string,
  mediaType: 'movie' | 'series' = 'movie'
): Promise<{
  posterUrl?: string;
  imdbId?: string;
}> {
  const firstAlpha = cleanTitle.toLowerCase().replace(/[^a-z0-9]/g, '')[0];
  if (!firstAlpha) return {};
  try {
    const slug = cleanTitle
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim()
      .replace(/\s+/g, '_');
    if (slug.length < 2) return {};
    const data = await fetchJsonWithTimeout<{
      d?: Array<{
        id?: string;
        l?: string;
        q?: string;
        y?: number;
        i?: { imageUrl?: string };
      }>;
    }>(`https://v3.sg.media-imdb.com/suggestion/${firstAlpha}/${encodeURIComponent(slug)}.json`, 3600);

    let bestScore = 599;
    let bestItem: { id: string; img?: string } | null = null;
    for (const item of data.d || []) {
      if (!item.id || !/^tt\d+$/.test(item.id) || !item.l) continue;
      const qType = (item.q || '').toLowerCase();
      if (mediaType === 'series' && qType && !qType.includes('series') && !qType.includes('mini') && qType !== 'tv movie') {
        // Still allow if score is exact, slightly lower priority
      }
      let score = scorePosterCandidate(cleanTitle, year, item.l, item.y);
      if (item.i?.imageUrl) score += 20;
      if (mediaType === 'series' && (qType.includes('series') || qType.includes('mini'))) score += 30;
      if (score > bestScore) {
        bestScore = score;
        bestItem = { id: item.id, img: sanitizePosterUrl(item.i?.imageUrl) };
      }
    }
    if (!bestItem) return {};
    return {
      imdbId: bestItem.id,
      posterUrl: bestItem.img,
    };
  } catch {
    return {};
  }
}

async function lookupPosterMetaByTitle(
  cleanTitle: string,
  year?: string,
  mediaType: 'movie' | 'series' = 'movie'
): Promise<{
  posterUrl?: string;
  backgroundUrl?: string;
  imdbId?: string;
  imdbRating?: string;
  description?: string;
  genres?: string[];
}> {
  const key = `${mediaType}|${cleanTitle.toLowerCase()}|${year || ''}`;
  const saved = readJsonRecordEntry<PosterLookupEntry>(POSTER_LOOKUP_JSON_FILE, key);
  if (saved) return saved;

  const tryCatalog = async (type: 'movie' | 'series') => {
    const data = await fetchJsonWithTimeout<{ metas?: RawStremioMeta[] }>(
      `${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(cleanTitle)}.json`,
      4500
    );
    const list = Array.isArray(data.metas) ? data.metas : [];
    let bestMeta: RawStremioMeta | undefined;
    let bestScore = 599; // Strict threshold — never fall back blindly to list[0]!
    for (const m of list) {
      const score = scorePosterCandidate(
        cleanTitle,
        year,
        m.name || '',
        m.releaseInfo || m.year
      );
      if (score > bestScore) {
        bestScore = score;
        bestMeta = m;
      }
    }
    return bestMeta;
  };

  try {
    const [primaryMeta, imdbFallback] = await Promise.all([
      tryCatalog(mediaType).catch(() => undefined),
      lookupImdbSuggestion(cleanTitle, year, mediaType).catch(() => ({} as { imdbId?: string; posterUrl?: string })),
    ]);
    let best = primaryMeta;
    if (!best && mediaType === 'series' && !imdbFallback.posterUrl) {
      best = await tryCatalog('movie').catch(() => undefined);
    }

    let posterUrl = sanitizePosterUrl(best?.poster);
    const backgroundUrl = sanitizePosterUrl(best?.background);
    let imdbId = best && (best.id || best.imdb_id || '').startsWith('tt') ? best.id || best.imdb_id : undefined;
    const rawGenres = best ? (Array.isArray(best.genres) ? best.genres : Array.isArray(best.genre) ? best.genre : undefined) : undefined;
    const genres = rawGenres?.map((g) => String(g).trim()).filter(Boolean);

    if (!imdbId && imdbFallback.imdbId) imdbId = imdbFallback.imdbId;
    if (!posterUrl && imdbFallback.posterUrl) posterUrl = imdbFallback.posterUrl;

    const result =
      best || posterUrl || imdbId
        ? {
            posterUrl,
            backgroundUrl,
            imdbId,
            imdbRating: best?.imdbRating ? String(best.imdbRating) : undefined,
            description: best?.description?.trim() || undefined,
            genres: genres && genres.length > 0 ? genres : undefined,
          }
        : {};
    if (best || posterUrl || imdbId) {
      writeJsonRecordEntry<PosterLookupEntry>(POSTER_LOOKUP_JSON_FILE, key, result, 1500);
    }
    return result;
  } catch {
    return {};
  }
}

function cleanTamilMvTitle(rawHeading: string): {
  title: string;
  year?: string;
  isSeries: boolean;
} {
  let decoded = decodeHtmlEntities(rawHeading)
    .replace(/^(?:www\.)?1tamilmv\.[a-z]{2,6}\s*[-–:]\s*/i, '')
    .trim();
  const isSeries = SERIES_EPISODE_REGEX.test(decoded);
  const yearMatch = /\((19\d{2}|20\d{2})\)/.exec(decoded);
  const year = yearMatch?.[1];
  let title = decoded;
  if (yearMatch) {
    title = decoded.slice(0, yearMatch.index).trim();
    title = title
      .replace(/\.-+\./g, ' ')
      .replace(/(?<=\w)\.(?=\w)/g, ' ')
      .replace(/\(\s*S\d+\s*\)/gi, '')
      .replace(/\(\s*Season\s*\d+\s*\)/gi, '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[-–:\[\]\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  } else {
    title = title
      .replace(/\.-+\./g, ' ')
      .replace(/(?<=\w)\.(?=\w)/g, ' ')
      .replace(/\(\s*S\d+\s*\)/gi, '')
      .replace(/\(\s*Season\s*\d+\s*\)/gi, '')
      .replace(
        /\b(Tamil|Telugu|Hindi|Malayalam|Kannada|English|Multi[\s._-]*Audio|TRUE|HQ|WEB-DL|HDRip|PreDVD|UHD|HD|ESub|HC-ESub|Complete\s*Season|Season\s*\d+|S\d+|EP.*)\b.*$/i,
        ''
      )
      .replace(/[-–:\[\]\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (!title) {
    title = decoded.split(/\(\d{4}\)/)[0]?.trim() || decoded;
  }
  return { title, year, isSeries };
}

interface TamilMvParsedEntry {
  topicId: string;
  topicUrl: string;
  rawTitle: string;
  specText: string;
  cleanName: string;
  year?: string;
  audioLanguages: string[];
  qualityBadge?: string;
}

function parseTopicsFromHtml(
  html: string,
  options: { allowSeries?: boolean; requireTamil?: boolean } = {}
): TamilMvParsedEntry[] {
  const { allowSeries = false, requireTamil = true } = options;
  const entries: TamilMvParsedEntry[] = [];
  const seenTopicIds = new Set<string>();
  const topicRegex =
    /<a[^>]+href=["'](https?:\/\/[^"']*\/forums\/topic\/(\d+)-([^"'/?#]+)\/?[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;

  let match: RegExpExecArray | null;
  while ((match = topicRegex.exec(html)) !== null) {
    const topicUrl = match[1].split('#')[0];
    const topicId = match[2];
    const slug = match[3];
    if (topicId === '183' || seenTopicIds.has(topicId)) continue;

    const innerText = decodeHtmlEntities(match[4].replace(/<[^>]+>/g, ' '));
    if (innerText.length < 12 || /^(go to|page|last|view|reply|started by)/i.test(innerText)) {
      continue;
    }

    const combinedText = `${innerText} ${slug.replace(/-/g, ' ')}`;
    if (NON_MOVIE_ENTRY_REGEX.test(combinedText)) continue;
    if (requireTamil && !TAMIL_ONLY_REGEX.test(combinedText)) continue;

    const { title: cleanName, year, isSeries } = cleanTamilMvTitle(innerText);
    if (!allowSeries && isSeries) continue;
    if (cleanName.length < 2) continue;

    const audioLanguages = extractAudioLanguages(combinedText);
    if (requireTamil && !audioLanguages.includes('Tamil')) audioLanguages.unshift('Tamil');

    seenTopicIds.add(topicId);
    entries.push({
      topicId,
      topicUrl,
      rawTitle: innerText,
      specText: innerText,
      cleanName,
      year,
      audioLanguages: audioLanguages.length > 0 ? audioLanguages : ['Tamil'],
      qualityBadge: extractQualityBadge(combinedText) || 'HD',
    });
  }
  return entries;
}

async function fetchTamilMvForumEntries(
  forumPath: string,
  pages = 2,
  allowSeries = false,
  preferredMirror?: string | null
): Promise<{ entries: TamilMvParsedEntry[]; mirrorUsed: string | null }> {
  const cleanBasePath = forumPath.endsWith('/') ? forumPath : `${forumPath}/`;
  const pageUrls = Array.from({ length: Math.max(1, pages) }, (_, i) =>
    i === 0 ? cleanBasePath : `${cleanBasePath}page/${i + 1}/`
  );

  await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 3200 });
  const mirrors = getTamilMvMirrors().slice(0, 6);
  const orderedMirrors = preferredMirror
    ? [preferredMirror, ...mirrors.filter((m) => m !== preferredMirror)]
    : mirrors;

  for (const base of orderedMirrors) {
    try {
      const htmls: string[] = [];
      for (let idx = 0; idx < pageUrls.length; idx += 3) {
        const chunk = pageUrls.slice(idx, idx + 3);
        const chunkRes = await Promise.all(
          chunk.map((p) =>
            fetchTextWithTimeout(`${base}${p}`, 5500, `${base}/`).catch(() => '')
          )
        );
        htmls.push(...chunkRes);
      }
      const merged: TamilMvParsedEntry[] = [];
      const seen = new Set<string>();
      let anyValidForumHtml = false;
      for (const html of htmls) {
        if (!html || !html.includes('/forums/topic/')) continue;
        anyValidForumHtml = true;
        for (const item of parseTopicsFromHtml(html, { allowSeries, requireTamil: true })) {
          if (!seen.has(item.topicId)) {
            seen.add(item.topicId);
            merged.push(item);
          }
        }
      }
      if (merged.length > 0 || anyValidForumHtml) {
        void recordDiscoveredMirror('tamilmv', base, 'probe');
        return { entries: merged, mirrorUsed: base };
      }
    } catch {
      // Try next mirror
    }
  }
  return { entries: [], mirrorUsed: null };
}

let tamilMvSearchChain: Promise<unknown> = Promise.resolve();
let lastTamilMvSearchAt = 0;
const TAMILMV_SEARCH_MIN_GAP_MS = 750;

function enqueueTamilMvSearch<T>(fn: () => Promise<T>): Promise<T> {
  const next = tamilMvSearchChain.then(async () => {
    const waitMs = TAMILMV_SEARCH_MIN_GAP_MS - (Date.now() - lastTamilMvSearchAt);
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    lastTamilMvSearchAt = Date.now();
    return fn();
  });
  tamilMvSearchChain = next.catch(() => {});
  return next;
}

async function fetchTamilMvSearchEntries(query: string): Promise<TamilMvParsedEntry[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  return enqueueTamilMvSearch(async () => {
    await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 2800 });
    const allMirrors = getTamilMvMirrors().slice(0, 2);
    for (const base of allMirrors) {
      try {
        const html = await fetchTextWithTimeout(
          `${base}/index.php?/search/&q=${encodeURIComponent(q)}&type=forums_topic&search_and_or=and&search_in=titles`,
          4200,
          `${base}/`,
          0
        );
        if (html.includes('/forums/topic/')) {
          const entries = parseTopicsFromHtml(html, { allowSeries: true, requireTamil: false });
          void recordDiscoveredMirror('tamilmv', base, 'probe');
          return entries;
        }
        if (html.includes('ipsSearch') || html.includes('/index.php?/search/')) {
          // Healthy empty search page — no need to hammer backup mirrors
          return [];
        }
      } catch {
        // Wait briefly and fall back to next mirror only on network error
      }
    }
    return [];
  });
}

async function fetchTamilMvHomeStructuredEntries(): Promise<{
  entries: TamilMvParsedEntry[];
  mirrorUsed: string | null;
}> {
  const cleanInlineText = (raw: string): string =>
    decodeHtmlEntities(raw).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 3200 });
  for (const base of getTamilMvMirrors().slice(0, 6)) {
    try {
      const html = await fetchTextWithTimeout(`${base}/`, 8500);
      if (!html.includes('/forums/topic/')) continue;

      const $ = cheerio.load(html);
      const entries: TamilMvParsedEntry[] = [];
      const seenTopicIds = new Set<string>();

      $('a[href*="/forums/topic/"]').each((_, el) => {
        const $el = $(el);
        const href = ($el.attr('href') || '').trim();
        const topicMatch = /^(https?:\/\/[^"']*\/forums\/topic\/(\d+)-([^"'/?#]+)\/?)/i.exec(href);
        if (!topicMatch) return;

        const topicUrl = topicMatch[1].split('#')[0];
        const topicId = topicMatch[2];
        const slug = topicMatch[3];
        if (topicId === '183' || seenTopicIds.has(topicId)) return;

        const inFeaturedBanner =
          $el.closest('.banger-container, [data-controller="core.front.core.lightboxedImages"], .ipsType_richText')
            .length > 0;
        if (!inFeaturedBanner) return;

        const anchorText = cleanInlineText($el.text());
        if (anchorText.length < 10 || /^(go to|page|last|view|reply|started by)/i.test(anchorText)) {
          return;
        }

        const isSpecOnly = /^\s*[\[(]/.test(anchorText);
        let headingText = anchorText;
        const specText = anchorText;

        if (isSpecOnly) {
          const strong = $el.closest('strong');
          let lead = '';
          if (strong.length > 0) {
            const sc = strong.clone();
            sc.find('a').remove();
            lead = cleanInlineText(sc.text()).replace(/^[\s\-–]+|[\s\-–]+$/g, '').trim();
          }
          const prevLead =
            strong.length > 0 ? cleanInlineText(strong.prev('strong').text()) : '';
          const leadLooksLikeTitle =
            lead.length >= 8 && /\b(19|20)\d{2}\b/.test(lead);
          headingText = leadLooksLikeTitle ? lead : prevLead || lead || anchorText;
        }

        let decodedSlug = slug;
        try {
          decodedSlug = decodeURIComponent(slug);
        } catch {
          // Keep raw slug if malformed percent-encoding
        }

        const combinedText = `${headingText} ${specText} ${decodedSlug.replace(/[-_]+/g, ' ')}`;
        if (NON_MOVIE_ENTRY_REGEX.test(combinedText)) return;
        // Strict Tamil Audio filter
        if (!TAMIL_ONLY_REGEX.test(combinedText)) return;

        const { title: cleanName, year, isSeries } = cleanTamilMvTitle(headingText);
        if (isSeries || cleanName.length < 2) return;

        const audioLanguages = extractAudioLanguages(combinedText);
        if (!audioLanguages.includes('Tamil')) audioLanguages.unshift('Tamil');

        seenTopicIds.add(topicId);
        entries.push({
          topicId,
          topicUrl,
          rawTitle: headingText,
          specText,
          cleanName,
          year,
          audioLanguages,
          qualityBadge: extractQualityBadge(combinedText) || 'HD',
        });
      });

      if (entries.length > 0) {
        return { entries, mirrorUsed: base };
      }
    } catch {
      // Try next mirror
    }
  }
  return { entries: [], mirrorUsed: null };
}

async function enrichTamilMvEntriesToMovies(
  entries: TamilMvParsedEntry[],
  catalogSource: string,
  limit = 50,
  maxPosterLookups = 32,
  mediaType: 'movie' | 'series' = 'movie'
): Promise<MovieCatalogItem[]> {
  const slice = entries.slice(0, limit);
  const out: MovieCatalogItem[] = new Array(slice.length);
  const BATCH_SIZE = 24;

  for (let start = 0; start < slice.length; start += BATCH_SIZE) {
    const batch = slice.slice(start, start + BATCH_SIZE);
    const resolved = await Promise.all(
      batch.map(async (entry, offset): Promise<MovieCatalogItem> => {
        const idx = start + offset;
        const key = `${mediaType}|${entry.cleanName.toLowerCase()}|${entry.year || ''}`;
        const meta =
          readJsonRecordEntry<PosterLookupEntry>(POSTER_LOOKUP_JSON_FILE, key) ??
          (idx < maxPosterLookups
            ? await lookupPosterMetaByTitle(entry.cleanName, entry.year, mediaType)
            : {});

        const isMulti = entry.audioLanguages.length > 1;
        const audioBadge = isMulti ? `TAM+${entry.audioLanguages.length - 1}` : 'TAMIL';
        return {
          id: `tmv:${entry.topicId}`,
          imdbId: meta.imdbId,
          topicUrl: entry.topicUrl,
          name: entry.cleanName,
          posterUrl: meta.posterUrl,
          backgroundUrl: meta.backgroundUrl || meta.posterUrl,
          releaseYear: entry.year,
          description:
            meta.description ||
            `${entry.rawTitle} · Audio: ${entry.audioLanguages.join(' + ')}`,
          imdbRating: meta.imdbRating,
          genres: meta.genres,
          catalogSource,
          qualityBadge: entry.qualityBadge,
          audioBadge,
          isMultiAudio: isMulti,
          hasTamilAudio: entry.audioLanguages.includes('Tamil') || TAMIL_ONLY_REGEX.test(entry.rawTitle),
          isSeries: mediaType === 'series' || SERIES_EPISODE_REGEX.test(entry.rawTitle),
        };
      })
    );
    for (let j = 0; j < resolved.length; j++) {
      out[start + j] = resolved[j];
    }
  }
  return out;
}

async function fetchTamilMvTopicStreamsAndPoster(
  topicId: string,
  preferredTopicUrl?: string,
  forceRefresh = false,
  options?: {
    skipPreResolve?: boolean;
    unwrapSingle1080pUnder5Gb?: boolean;
    unwrapTimeoutMs?: number;
  }
): Promise<{
  streams: MovieStreamOption[];
  posterUrl?: string;
  imdbId?: string;
  transientFailure?: boolean;
}> {
  if (!/^\d{1,12}$/.test(topicId)) {
    return { streams: [] };
  }
  const safePreferredUrl = sanitizeTrustedTamilMvUrl(preferredTopicUrl);

  let html: string | null = null;
  const activeMirror = getCachedMirrorOrigin('tamilmv');
  const rewrittenPreferred = safePreferredUrl
    ? rewriteUrlToActiveMirror('tamilmv', safePreferredUrl)
    : undefined;
  let resolvedTopicUrl =
    rewrittenPreferred ||
    safePreferredUrl ||
    `${activeMirror}/index.php?/forums/topic/${topicId}-release/`;
  if (!forceRefresh) {
    const savedTopic = readJsonRecordEntry<{ html: string; topicUrl: string }>(
      TOPIC_PAGES_JSON_FILE,
      topicId
    );
    if (savedTopic?.html) {
      html = savedTopic.html;
      resolvedTopicUrl = savedTopic.topicUrl;
    }
  }

  if (!html) {
    await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 3200 });
    const liveMirrors = getTamilMvMirrors();
    const candidateUrls = Array.from(
      new Set([
        ...(rewrittenPreferred ? [rewrittenPreferred] : []),
        ...(safePreferredUrl ? [safePreferredUrl] : []),
        ...liveMirrors.slice(0, 4).map((m) => `${m}/index.php?/forums/topic/${topicId}-release/`),
      ])
    );
    const hasPostContent = (resHtml: string) =>
      resHtml.includes('magnet:?xt=') ||
      resHtml.includes('cPost_contentWrap') ||
      resHtml.includes('data-role="commentContent"') ||
      /drive\.google\.com|pixeldrain|gofile|gdflix|gdtot|hubcloud|ouo\.|gplinks|cyberloom|download-button|stackmint|messycloud/i.test(resHtml);

    try {
      const winner = await Promise.any(
        candidateUrls.slice(0, 2).map(async (u) => {
          const originReferer = `${new URL(u).origin}/`;
          const resHtml = await fetchTextWithTimeout(u, 4500, originReferer, 0);
          if (!hasPostContent(resHtml)) throw new Error('No topic content');
          return { html: resHtml, url: u };
        })
      );
      html = winner.html;
      resolvedTopicUrl = winner.url;
      writeJsonRecordEntry(
        TOPIC_PAGES_JSON_FILE,
        topicId,
        { html: winner.html, topicUrl: winner.url },
        120
      );
    } catch {
      for (const u of candidateUrls.slice(2, 4)) {
        try {
          const originReferer = `${new URL(u).origin}/`;
          const resHtml = await fetchTextWithTimeout(u, 2800, originReferer, 0);
          if (hasPostContent(resHtml)) {
            html = resHtml;
            resolvedTopicUrl = u;
            writeJsonRecordEntry(
              TOPIC_PAGES_JSON_FILE,
              topicId,
              { html: resHtml, topicUrl: u },
              120
            );
            break;
          }
        } catch {
          // Try next mirror
        }
      }
    }
  }

  if (!html) return { streams: [], transientFailure: true };

  const imdbId = /imdb\.com\/title\/(tt\d+)/i.exec(html)?.[1];
  const imgMatches = Array.from(
    html.matchAll(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/gi)
  )
    .map((m) => m[1])
    .filter((u) => !/1tamilmv|emoji|reaction|gravatar|smilies|\.svg$/i.test(u));
  const posterUrl = imgMatches[0];

  const streams: MovieStreamOption[] = [];
  const seenHashes = new Set<string>();
  let idx = 0;

  // 1. Primary Direct Download, Google Drive, and Multi-Hop Ad-Wrapped links from 1TamilMV topic post body
  const allDirectCandidates = extractDirectLinksFromTopicHtml(html, resolvedTopicUrl);

  const buildDirectStreamOption = (
    cand: (typeof allDirectCandidates)[number],
    resolved: MultiHopResolveResult | null,
    useActualFinalDirectUrl = false
  ): MovieStreamOption => {
    const isResolvedReady = Boolean(resolved?.ok && (useActualFinalDirectUrl ? resolved.finalUrl : resolved.streamUrl));
    const fileResMatch = resolved?.filename
      ? RESOLUTION_REGEX.exec(resolved.filename)?.[1]?.toUpperCase()
      : null;
    const refinedQualityFromFile =
      fileResMatch === '4K' || fileResMatch === '2160P'
        ? '4K'
        : fileResMatch === '1440P'
        ? '1440p'
        : fileResMatch === '1080P'
        ? '1080p'
        : fileResMatch === '720P'
        ? '720p'
        : fileResMatch === '576P'
        ? '576p'
        : fileResMatch === '480P'
        ? '480p'
        : fileResMatch === '360P'
        ? '360p'
        : null;

    const qualityLabel = refinedQualityFromFile || cand.qualityLabel || 'HD';
    const qualityRank =
      qualityLabel === '4K'
        ? 500
        : qualityLabel === '1440p'
        ? 450
        : qualityLabel === '1080p'
        ? 400
        : qualityLabel === '720p'
        ? 300
        : 220;
    const defaultPreferenceBoost =
      qualityLabel === '1080p'
        ? 340
        : qualityLabel === '720p'
        ? 190
        : qualityLabel === 'HD'
        ? 140
        : qualityLabel === '4K'
        ? 70
        : 40;
    const isMulti = cand.audioLanguages.length > 1;
    const isPureTamil = cand.audioLanguages.length === 1 && cand.audioLanguages[0] === 'Tamil';
    const usedGDrive = resolved?.usedGDrive || cand.isGoogleDrive;
    const sizeLabel = resolved?.sizeLabel || cand.sizeLabel;
    const providerName = isResolvedReady
      ? usedGDrive
        ? '1TamilMV · GDrive Direct'
        : resolved?.hops?.some((h) => h.includes('messycloud'))
        ? '1TamilMV · MessyCloud Direct'
        : '1TamilMV · Direct'
      : usedGDrive
      ? '1TamilMV · Google Drive'
      : cand.isMultiHopAdLink
      ? '1TamilMV · Ad-Cross Direct'
      : '1TamilMV · Direct Link';

    const inferredReleaseName = cand.contextText
      ?.split(' · ')
      .map((s) => s.trim())
      .find((seg) => /\.(?:mkv|mp4|webm|avi|mov)$/i.test(seg) || /www\.1tamilmv/i.test(seg));

    const displayTitle =
      resolved?.filename ||
      inferredReleaseName ||
      (cand.anchorText && cand.anchorText.length > 3 && !/^direct\s*link$/i.test(cand.anchorText)
        ? cand.anchorText
        : `${providerName} (${qualityLabel})`);

    const finalDirectUrl = isResolvedReady
      ? useActualFinalDirectUrl
        ? resolved?.finalUrl
        : resolved?.streamUrl
      : undefined;

    return {
      id: `tmv_direct_${topicId}_${idx++}`,
      title: displayTitle,
      displayTitle,
      sourceAddon: '1TamilMV Direct',
      providerName,
      qualityLabel,
      qualityRank,
      audioLabel: isMulti ? cand.audioLanguages.join(' + ') : 'Tamil',
      audioLanguages: cand.audioLanguages,
      isTamilOrDual: true,
      isPureTamil,
      isMultiAudio: isMulti,
      sizeLabel,
      seeders: isResolvedReady ? 99 : 80,
      directUrl: finalDirectUrl,
      pendingResolveUrl: cand.url,
      needsResolve: !isResolvedReady,
      isGoogleDrive: usedGDrive,
      isMultiHopAdLink: cand.isMultiHopAdLink,
      sourceHops: resolved?.hops && resolved.hops.length > 0 ? resolved.hops : undefined,
      directStreamToken: useActualFinalDirectUrl ? undefined : resolved?.token,
      needsRemux: resolved?.needsRemux,
      blockedByCaptcha: resolved?.blockedByCaptcha,
      fallbackOpenUrl: resolved?.fallbackOpenUrl || cand.url,
      filename: resolved?.filename || inferredReleaseName || undefined,
      referer: resolvedTopicUrl,
      sourcesTrackers: [],
      directResolvedAt: isResolvedReady ? Date.now() : undefined,
      directUrlExpiresAt: isResolvedReady ? extractDirectUrlExpiryMs(resolved?.finalUrl) : undefined,
      fastPlayScore:
        (isResolvedReady ? 6200 : usedGDrive ? 6100 : 6050) + defaultPreferenceBoost,
    };
  };

  // Simplified Stage-1 Direct Flow: pick ONLY 1080p <= 5GB direct buttons, unwrap CyberLoom -> Continue -> MessyCloud -> Direct text, lock 1 link & return!
  if (options?.unwrapSingle1080pUnder5Gb) {
    const qualified1080pUnder5Gb = allDirectCandidates
      .filter((c) => isDirectCandidate1080pUnder5Gb(c, 5.0))
      .sort((a, b) => {
        const scoreCand = (c: (typeof allDirectCandidates)[number]) => {
          let s = c.priorityScore;
          if (c.audioLanguages.includes('Tamil')) s += 400;
          if (/cyberloom|stackmint|inkvoyage|messycloud/i.test(c.url)) s += 180;
          const gb = parseSizeLabelToGb(c.sizeLabel || c.contextText);
          if (gb !== null && gb >= 1.0 && gb <= 4.5) s += 120;
          return s;
        };
        return scoreCand(b) - scoreCand(a);
      })
      .slice(0, 3);

    let sawTransientFailure = false;
    for (const cand of qualified1080pUnder5Gb) {
      if (seenHashes.has(cand.url)) continue;
      seenHashes.add(cand.url);
      const resolved = await resolveMultiHopDirectUrl(cand.url, {
        referer: resolvedTopicUrl,
        maxHops: 10,
        timeoutMs: options.unwrapTimeoutMs ?? 18_000,
      }).catch(() => null);

      if (!resolved) {
        sawTransientFailure = true;
        continue;
      }
      if (!resolved.ok || !resolved.finalUrl) {
        if (resolved.transientFailure) sawTransientFailure = true;
        continue;
      }
      if (resolved.contentLength && resolved.contentLength > 5 * 1024 * 1024 * 1024) {
        continue;
      }
      const lockedStream = buildDirectStreamOption(cand, resolved, true);
      if (isLocked1080pUnder5GbStream(lockedStream)) {
        return { streams: [lockedStream], posterUrl, imdbId };
      }
    }
    // Strict: do NOT fall back to non-1080p, >5GB, or torrents here
    return {
      streams: [],
      posterUrl,
      imdbId,
      transientFailure: sawTransientFailure || undefined,
    };
  }

  // Keep quality-diverse direct candidates (prioritizing 1080p <= 5GB first so large 1080p/REMUX don't crowd them out)
  const pickedUrls = new Set<string>();
  const directCandidates: typeof allDirectCandidates = [];
  for (const c of allDirectCandidates) {
    if (isDirectCandidate1080pUnder5Gb(c, 5.0) && !pickedUrls.has(c.url)) {
      pickedUrls.add(c.url);
      directCandidates.push(c);
      if (directCandidates.length >= 4) break;
    }
  }
  for (const targetQ of ['1080p', '720p', '4K', 'HD']) {
    let addedForQ = 0;
    for (const c of allDirectCandidates) {
      if (c.qualityLabel === targetQ && !pickedUrls.has(c.url)) {
        pickedUrls.add(c.url);
        directCandidates.push(c);
        addedForQ++;
        if (addedForQ >= 3) break;
      }
    }
  }
  for (const c of allDirectCandidates) {
    if (directCandidates.length >= 16) break;
    if (!pickedUrls.has(c.url)) {
      pickedUrls.add(c.url);
      directCandidates.push(c);
    }
  }

  // Never block stream listing on multi-hop ad-link unwrapping;
  // full multi-hop resolution runs on demand via /api/movies/resolve-direct when the user clicks Play.
  const preResolvedPairs: ReadonlyArray<readonly [number, MultiHopResolveResult | null]> = [];
  void options?.skipPreResolve;
  const preResolvedByIndex = new Map(preResolvedPairs);

  for (let i = 0; i < directCandidates.length; i++) {
    const cand = directCandidates[i];
    if (seenHashes.has(cand.url)) continue;
    seenHashes.add(cand.url);

    const resolved = preResolvedByIndex.get(i) ?? null;
    streams.push(buildDirectStreamOption(cand, resolved, false));
  }

  const magnetRegex =
    /href=["'](magnet:\?xt=urn:btih:([a-fA-F0-9]{32,40})[^"']*)["']/gi;

  let m: RegExpExecArray | null;
  while ((m = magnetRegex.exec(html)) !== null) {
    const rawMagnet = decodeHtmlEntities(m[1]);
    const infoHash = m[2].toLowerCase();
    if (seenHashes.has(infoHash)) continue;
    seenHashes.add(infoHash);

    // Cache matching .torrent attachment URL so torrent-prepare skips slow DHT metadata wait!
    const beforeSlice = html.slice(Math.max(0, m.index - 700), m.index);
    const attMatches = Array.from(
      beforeSlice.matchAll(/href=["'](https?:\/\/[^"']*attachment\.php[^"']*)["']/gi)
    );
    if (attMatches.length > 0) {
      const attachmentUrl = sanitizeTrustedTamilMvUrl(
        decodeHtmlEntities(attMatches[attMatches.length - 1][1])
      );
      if (attachmentUrl) {
        if (torrentAttachmentUrlMap.size > 400) torrentAttachmentUrlMap.clear();
        torrentAttachmentUrlMap.set(infoHash, {
          attachmentUrl,
          referer: safePreferredUrl || getCachedMirrorOrigin('tamilmv'),
        });
      }
    }

    const dnMatch = /[?&]dn=([^&]+)/i.exec(rawMagnet);
    let displayTitle = dnMatch ? decodeURIComponent(dnMatch[1].replace(/\+/g, ' ')) : '';
    displayTitle = displayTitle.replace(/^www\.1TamilMV\.[a-z]+\s*-\s*/i, '').trim();
    if (!displayTitle) displayTitle = `1TamilMV Torrent #${idx + 1}`;

    const trackers = Array.from(
      rawMagnet.matchAll(/[?&]tr=([^&]+)/gi),
      (tr) => decodeURIComponent(tr[1])
    );

    const audioLanguages = extractAudioLanguages(displayTitle);
    const hasTamil = audioLanguages.includes('Tamil') || TAMIL_ONLY_REGEX.test(displayTitle);
    if (!hasTamil) audioLanguages.unshift('Tamil');

    const resMatch = RESOLUTION_REGEX.exec(displayTitle)?.[1]?.toUpperCase();
    const qualityLabel =
      resMatch === '4K' || resMatch === '2160P'
        ? '4K'
        : resMatch === '1440P'
        ? '1440p'
        : resMatch === '1080P'
        ? '1080p'
        : resMatch === '720P'
        ? '720p'
        : resMatch === '480P'
        ? '480p'
        : 'HD';

    const qualityLabelWithTorrent = `${qualityLabel} [Torrent Link Fallback]`;
    const qualityRank =
      qualityLabel === '4K'
        ? 500
        : qualityLabel === '1080p'
        ? 400
        : qualityLabel === '720p'
        ? 300
        : 200;

    const sizeMatch = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i.exec(displayTitle);
    const sizeLabel = sizeMatch?.[1]?.toUpperCase();
    const isMulti = audioLanguages.length > 1;
    const isPureTamil = audioLanguages.length === 1 && audioLanguages[0] === 'Tamil';
    const fastPlayScore = computeFastPlayScore(qualityLabel, sizeLabel, 25, false, displayTitle);

    streams.push({
      id: `tmv_${topicId}_${infoHash}_${idx++}`,
      title: displayTitle,
      displayTitle,
      sourceAddon: '1TamilMV',
      providerName: '1TamilMV',
      qualityLabel: qualityLabelWithTorrent,
      qualityRank,
      audioLabel: isMulti ? audioLanguages.join(' + ') : 'Tamil',
      audioLanguages,
      isTamilOrDual: true,
      isPureTamil,
      isMultiAudio: isMulti,
      sizeLabel,
      seeders: 25,
      infoHash,
      filename: displayTitle,
      sourcesTrackers: trackers,
      fastPlayScore,
    });
  }

  // Strictly prioritize Direct Links first, then Pending GDrive/Ad-Cross Direct, then Torrents
  streams.sort((a, b) => {
    const aTier = a.directUrl ? 2 : a.pendingResolveUrl ? 1 : 0;
    const bTier = b.directUrl ? 2 : b.pendingResolveUrl ? 1 : 0;
    if (aTier !== bTier) return bTier - aTier;
    return (b.fastPlayScore ?? 0) - (a.fastPlayScore ?? 0);
  });

  return { streams, posterUrl, imdbId };
}

function parseMetasStrictTamil(
  metas: RawStremioMeta[] | undefined,
  catalogSource: string,
  requireTamilStrict: boolean,
  isSeriesCatalog = false
): MovieCatalogItem[] {
  if (!Array.isArray(metas)) return [];
  const out: MovieCatalogItem[] = [];
  for (const m of metas) {
    const id = (m.id || m.imdb_id || '').trim();
    const name = (m.name || '').trim();
    if (!id || !name) continue;
    if (/rate[\s-]?limit|too many requests|configure\s+mediafusion|elfhosted.*limit/i.test(name)) {
      continue;
    }
    const desc = typeof m.description === 'string' && m.description.trim() ? m.description.trim() : undefined;
    const combinedText = `${name} ${desc || ''} ${m.language || ''}`;

    if (requireTamilStrict && !isSeriesCatalog) {
      const mentionsOtherRegionalWithoutTamil =
        NON_TAMIL_ONLY_TITLE_REGEX.test(combinedText) && !TAMIL_ONLY_REGEX.test(combinedText);
      if (mentionsOtherRegionalWithoutTamil) continue;
    }

    const posterUrl = sanitizePosterUrl(m.poster);
    const backgroundUrl = sanitizePosterUrl(m.background);
    const rawYear = m.releaseInfo || (m.year !== undefined ? String(m.year) : '');
    const releaseYear = rawYear ? String(rawYear).trim() : undefined;
    const imdbRating =
      m.imdbRating !== undefined && String(m.imdbRating).trim() !== ''
        ? String(m.imdbRating).trim()
        : undefined;
    const rawGenres = Array.isArray(m.genres) ? m.genres : Array.isArray(m.genre) ? m.genre : undefined;
    const genres = rawGenres?.map((g) => String(g).trim()).filter(Boolean);

    out.push({
      id,
      imdbId: id.startsWith('tt') ? id : undefined,
      name,
      posterUrl,
      backgroundUrl,
      releaseYear,
      description: desc,
      imdbRating,
      genres: genres && genres.length > 0 ? genres : undefined,
      catalogSource,
      audioBadge: catalogSource.toLowerCase().includes('dubbed')
        ? 'TAM DUB'
        : isSeriesCatalog
        ? 'TAM SERIES'
        : 'TAMIL',
      hasTamilAudio: true,
      isSeries: isSeriesCatalog || undefined,
    });
  }
  return out;
}

interface RawStremioStream {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  infoHash?: string;
  fileIdx?: number;
  sources?: string[];
  behaviorHints?: {
    filename?: string;
    proxyHeaders?: {
      request?: Record<string, string>;
    };
  };
}

function parseStreams(streams: RawStremioStream[] | undefined, addonName: string): MovieStreamOption[] {
  if (!Array.isArray(streams)) return [];
  const out: MovieStreamOption[] = [];

  for (let i = 0; i < streams.length; i++) {
    const s = streams[i];
    const directUrl =
      typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim()) ? s.url.trim() : undefined;
    const infoHash =
      typeof s.infoHash === 'string' && s.infoHash.trim() ? s.infoHash.trim() : undefined;
    if (!directUrl && !infoHash) continue;

    const rawName = (s.name || addonName).trim();
    const rawTitle = (s.title || s.description || '').trim();
    const combined = `${rawName} ${rawTitle}`;

    const filename =
      typeof s.behaviorHints?.filename === 'string' && s.behaviorHints.filename.trim()
        ? s.behaviorHints.filename.trim()
        : undefined;
    const reqHeaders = s.behaviorHints?.proxyHeaders?.request;
    const userAgent = reqHeaders?.['User-Agent'] || reqHeaders?.['user-agent'];
    const referer = reqHeaders?.Referer || reqHeaders?.referer;

    const resMatch = RESOLUTION_REGEX.exec(combined)?.[1]?.toUpperCase();
    const qualityLabel =
      resMatch === '4K' || resMatch === '2160P'
        ? '4K'
        : resMatch === '1440P'
        ? '1440p'
        : resMatch === '1080P'
        ? '1080p'
        : resMatch === '720P'
        ? '720p'
        : resMatch === '576P'
        ? '576p'
        : resMatch === '480P'
        ? '480p'
        : resMatch === '360P'
        ? '360p'
        : directUrl
        ? 'HD'
        : 'WEB-DL';

    const qualityRank =
      qualityLabel === '4K'
        ? 500
        : qualityLabel === '1440p'
        ? 450
        : qualityLabel === '1080p'
        ? 400
        : qualityLabel === '720p'
        ? 300
        : qualityLabel === 'HD'
        ? 280
        : qualityLabel === '576p'
        ? 200
        : qualityLabel === '480p'
        ? 150
        : 100;

    const seeders = Number(SEEDERS_REGEX.exec(rawTitle)?.[1] || 0) || 0;
    const sizeLabel = SIZE_REGEX.exec(rawTitle)?.[1]?.trim();
    const providerName =
      ENGINE_REGEX.exec(rawTitle)?.[1]?.trim() || (directUrl ? 'Direct Stream' : addonName);

    const audioLanguages = extractAudioLanguages(combined);
    const hasTamil = TAMIL_ONLY_REGEX.test(combined) || audioLanguages.includes('Tamil');
    const isMultiAudio =
      audioLanguages.length > 1 || MULTI_AUDIO_REGEX.test(combined);
    const isPureTamil = hasTamil && !isMultiAudio && audioLanguages.length <= 1;

    const audioLabel =
      audioLanguages.length > 0
        ? audioLanguages.join(' + ')
        : isMultiAudio
        ? 'Multi Audio'
        : directUrl
        ? 'Direct'
        : 'Original';

    const firstLine =
      rawTitle.split(/\r?\n/)[0]?.trim() || filename || `${qualityLabel} Stream`;
    const fastPlayScore = computeFastPlayScore(
      qualityLabel,
      sizeLabel,
      seeders,
      Boolean(directUrl),
      `${firstLine} ${filename || ''}`
    );

    out.push({
      id: `${addonName}_${infoHash || i}_${i}`,
      title: rawTitle,
      displayTitle: firstLine,
      sourceAddon: addonName,
      providerName,
      qualityLabel,
      qualityRank,
      audioLabel,
      audioLanguages,
      isTamilOrDual: hasTamil,
      isPureTamil,
      isMultiAudio,
      sizeLabel,
      seeders,
      directUrl,
      infoHash,
      fileIdx: typeof s.fileIdx === 'number' ? s.fileIdx : undefined,
      filename,
      userAgent,
      referer,
      sourcesTrackers: Array.isArray(s.sources) ? s.sources : [],
      fastPlayScore,
    });
  }

  return out;
}

// Cached .torrent buffers downloaded from 1TamilMV attachments for instant zero-DHT playback & episode listing
const cachedTorrentFileBuffers = new Map<string, Buffer>();

function decodeBencode(buf: Buffer): unknown {
  let pos = 0;
  const decode = (): unknown => {
    if (pos >= buf.length) return null;
    const c = buf[pos];
    if (c === 0x69) {
      // integer: i<num>e
      const e = buf.indexOf(0x65, pos + 1);
      if (e < 0) throw new Error('Invalid bencode int');
      const n = Number(buf.subarray(pos + 1, e).toString('ascii'));
      pos = e + 1;
      return n;
    }
    if (c === 0x6c) {
      // list: l...e
      pos++;
      const arr: unknown[] = [];
      while (pos < buf.length && buf[pos] !== 0x65) {
        arr.push(decode());
      }
      pos++;
      return arr;
    }
    if (c === 0x64) {
      // dict: d...e
      pos++;
      const obj: Record<string, unknown> = {};
      while (pos < buf.length && buf[pos] !== 0x65) {
        const keyRaw = decode();
        const key = Buffer.isBuffer(keyRaw) ? keyRaw.toString('utf8') : String(keyRaw ?? '');
        obj[key] = decode();
      }
      pos++;
      return obj;
    }
    // byte string: <len>:<bytes>
    const colon = buf.indexOf(0x3a, pos);
    if (colon < 0) throw new Error('Invalid bencode string');
    const len = Number(buf.subarray(pos, colon).toString('ascii'));
    if (!Number.isFinite(len) || len < 0) throw new Error('Invalid bencode len');
    const start = colon + 1;
    const slice = buf.subarray(start, start + len);
    pos = start + len;
    return slice;
  };
  return decode();
}

interface ParsedTorrentVideoFile {
  fileIdx: number;
  name: string;
  path: string;
  length: number;
}

function extractVideoFilesFromTorrentBuffer(buf: Buffer): ParsedTorrentVideoFile[] {
  try {
    const parsed = decodeBencode(buf) as Record<string, unknown> | null;
    const info = parsed?.info as Record<string, unknown> | undefined;
    if (!info) return [];

    const videoExtRegex = /\.(mkv|mp4|m4v|avi|mov|webm|ts)$/i;
    const out: ParsedTorrentVideoFile[] = [];

    if (Array.isArray(info.files)) {
      for (let i = 0; i < info.files.length; i++) {
        const f = info.files[i] as Record<string, unknown> | undefined;
        if (!f) continue;
        const length = typeof f.length === 'number' ? f.length : 0;
        const pathParts = Array.isArray(f.path)
          ? f.path.map((p) => (Buffer.isBuffer(p) ? p.toString('utf8') : String(p)))
          : [];
        const fullPath = pathParts.join('/');
        if (!fullPath || fullPath.includes('.pad/') || fullPath.startsWith('.pad')) continue;
        const baseName = pathParts[pathParts.length - 1] || fullPath;
        if (!videoExtRegex.test(baseName) || length < 5 * 1024 * 1024) continue;
        out.push({ fileIdx: i, name: baseName, path: fullPath, length });
      }
    } else if (typeof info.length === 'number') {
      const name = Buffer.isBuffer(info.name) ? info.name.toString('utf8') : 'Episode 1.mkv';
      if (videoExtRegex.test(name)) {
        out.push({ fileIdx: 0, name, path: name, length: info.length });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function formatBytesToSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = Math.round(bytes / (1024 * 1024));
  return `${mb} MB`;
}

function parseEpisodeMetaFromFilename(
  filenameOrPath: string,
  fallbackIndex: number,
  packTitleHint?: string,
  seriesTitle?: string
): { season: number; episode: number; episodeTitle?: string } {
  const normalizedPath = filenameOrPath.replace(/\\/g, '/');
  const folderHint = normalizedPath.includes('/')
    ? normalizedPath.slice(0, normalizedPath.lastIndexOf('/'))
    : '';
  const baseName = normalizedPath.includes('/')
    ? normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1)
    : normalizedPath;

  const cleanFile = baseName
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/^www\.1TamilMV\.[a-z]+\s*[-–]\s*/i, '')
    .trim();

  let season = 1;
  let seasonExplicit = false;
  let episode = fallbackIndex + 1;

  const sXeY = /\bS(\d{1,2})\s*[-._ ]?\s*(?:EP?|Episode)\s*(\d{1,3})\b/i.exec(cleanFile) ||
    /\b(\d{1,2})x(\d{1,3})\b/i.exec(cleanFile);
  if (sXeY) {
    season = Number(sXeY[1]) || 1;
    episode = Number(sXeY[2]) || episode;
    seasonExplicit = true;
  } else {
    const sOnly =
      /\b(?:S|Season\s*)[-._ ]?0?(\d{1,2})\b/i.exec(cleanFile) ||
      /\b(?:S|Season\s*)[-._ ]?0?(\d{1,2})\b/i.exec(folderHint);
    if (sOnly) {
      season = Number(sOnly[1]) || 1;
      seasonExplicit = true;
    }
    const epOnly =
      /\b(?:EP|Episode|E)\s*[-._ ]?0?(\d{1,3})\b/i.exec(cleanFile) ||
      /^(?:0?(\d{1,3}))\s*[-._–]/i.exec(cleanFile);
    if (epOnly) {
      episode = Number(epOnly[1]) || episode;
    }
  }

  // If torrent filename only says EP01.mkv without S02, inherit season from torrent pack/folder title (e.g. "S02")
  if (!seasonExplicit && packTitleHint) {
    const packSeason = /\b(?:S|Season\s*)[-._ ]?0?(\d{1,2})\b(?!\s*[-–]\s*S\d)/i.exec(packTitleHint);
    if (packSeason) {
      season = Number(packSeason[1]) || season;
    }
  }

  let epTitle: string | undefined;
  if (sXeY) {
    const after = cleanFile.slice(sXeY.index + sXeY[0].length);
    epTitle = cleanDisplayEpisodeTitle(after, seriesTitle, season, episode);
  } else {
    epTitle = cleanDisplayEpisodeTitle(cleanFile, seriesTitle, season, episode);
  }

  return { season, episode, episodeTitle: epTitle };
}

async function fetchTorrentAttachmentBuffer(
  infoHash: string,
  attachmentUrl?: string,
  referer?: string
): Promise<Buffer | null> {
  const key = infoHash.toLowerCase();
  const cached = cachedTorrentFileBuffers.get(key);
  if (cached) return cached;

  const safeAttachmentUrl = sanitizeTrustedTamilMvUrl(attachmentUrl);
  const safeReferer = sanitizeTrustedTamilMvUrl(referer) || 'https://www.1tamilmv.de/';
  if (safeAttachmentUrl) {
    try {
      const buf = await stealthFetchBuffer(safeAttachmentUrl, {
        timeoutMs: 6500,
        referer: safeReferer,
        kind: 'binary',
      });
      if (buf.length > 100 && buf.length <= 8 * 1024 * 1024 && buf[0] === 0x64) {
        if (cachedTorrentFileBuffers.size > 60) cachedTorrentFileBuffers.clear();
        cachedTorrentFileBuffers.set(key, buf);
        return buf;
      }
    } catch {
      // Fallback to public torrent cache mirrors below
    }
  }

  const fromPublic = await tryFetchCachedTorrentBuffer(key);
  if (fromPublic) {
    cachedTorrentFileBuffers.set(key, fromPublic);
  }
  return fromPublic;
}

interface ActiveTorrentEntry {
  infoHash: string;
  engine: TorrentStreamEngine;
  selectedFile: TorrentStreamFile | null;
  ready: boolean;
  lastTouchedAt: number;
  uploadCapTimer?: ReturnType<typeof setInterval>;
  initPromise: Promise<TorrentStreamFile>;
  tracksCache?: MovieAudioTrackInfo[];
  videoProbeCache?: { canCopyVideo: boolean; codec?: string };
  fileProbeMap: Map<
    number,
    { tracks?: MovieAudioTrackInfo[]; videoProbe?: { canCopyVideo: boolean; codec?: string } }
  >;
}

const activeTorrents = new Map<string, ActiveTorrentEntry>();
const TORRENT_TMP_ROOT = path.join(os.tmpdir(), 'mx_movies_torrents');

function destroyTorrentEntry(entry?: ActiveTorrentEntry): void {
  if (!entry) return;
  if (entry.uploadCapTimer) {
    clearInterval(entry.uploadCapTimer);
    entry.uploadCapTimer = undefined;
  }
  try {
    entry.engine.destroy();
  } catch {
    // Ignore cleanup
  }
}

function selectBestVideoFile(
  files: TorrentStreamFile[],
  requestedFileIdx?: number
): TorrentStreamFile | null {
  if (!files || files.length === 0) return null;
  if (
    typeof requestedFileIdx === 'number' &&
    requestedFileIdx >= 0 &&
    requestedFileIdx < files.length
  ) {
    return files[requestedFileIdx];
  }
  const videoRegex = /\.(mkv|mp4|m4v|avi|mov|webm|ts)$/i;
  const videoFiles = files.filter((f) => videoRegex.test(f.name) && !f.name.includes('.pad'));
  const pool = videoFiles.length > 0 ? videoFiles : files;
  return pool.reduce((best, cur) => (cur.length > best.length ? cur : best), pool[0]);
}

function resolveTorrentFileForEntry(
  entry: ActiveTorrentEntry,
  requestedFileIdx?: number
): TorrentStreamFile | null {
  const files = entry.engine.files || [];
  if (
    typeof requestedFileIdx === 'number' &&
    requestedFileIdx >= 0 &&
    requestedFileIdx < files.length
  ) {
    return files[requestedFileIdx];
  }
  return entry.selectedFile || selectBestVideoFile(files);
}

async function tryFetchCachedTorrentBuffer(infoHash: string): Promise<Buffer | null> {
  const lower = infoHash.toLowerCase();
  const localCached = cachedTorrentFileBuffers.get(lower);
  if (localCached) return localCached;

  // Prefer direct 1TamilMV .torrent attachment when known (instant metadata without DHT!)
  const attInfo = torrentAttachmentUrlMap.get(lower);
  if (attInfo) {
    try {
      const buf = await stealthFetchBuffer(attInfo.attachmentUrl, {
        timeoutMs: 3200,
        referer: attInfo.referer,
        kind: 'binary',
      });
      if (buf.length > 100 && buf[0] === 0x64) {
        cachedTorrentFileBuffers.set(lower, buf);
        return buf;
      }
    } catch {
      // Fall through to public torrent caches
    }
  }

  const upper = infoHash.toUpperCase();
  const candidates = [
    `https://itorrents.org/torrent/${upper}.torrent`,
    `https://torrage.info/torrent.php?h=${upper}`,
    `https://btcache.me/torrent/${upper}`,
  ];
  try {
    const buf = await Promise.any(
      candidates.map(async (url) => {
        const b = await stealthFetchBuffer(url, {
          timeoutMs: 2500,
          kind: 'binary',
          skipPacing: true,
        });
        if (b.length > 100 && b[0] === 0x64) {
          return b;
        }
        throw new Error('invalid');
      })
    );
    if (buf) cachedTorrentFileBuffers.set(lower, buf);
    return buf;
  } catch {
    return null;
  }
}

/**
 * Enables strict sequential piece downloading on the active video file and
 * elevates priority for the first 5% (head) and last 2% (tail — MP4 moov / MKV Cues).
 */
function applySequentialAndMetadataPriorities(
  engine: TorrentStreamEngine,
  file: TorrentStreamFile
): void {
  try {
    // Focus all peer bandwidth strictly on the active video file
    for (const f of engine.files || []) {
      if (f !== file) {
        try {
          f.deselect?.();
        } catch {
          // Ignore deselect failure
        }
      }
    }
    // Sequential piece download across the active video file
    file.select();

    if (file.length <= 0) return;

    const pieceLength = engine.torrent?.pieceLength || 512 * 1024;
    const ranges = computeSequentialPieceRanges(
      file.offset || 0,
      file.length,
      pieceLength,
      TORRENT_ENGINE_CONFIG.headPriorityRatio,
      TORRENT_ENGINE_CONFIG.tailPriorityRatio
    );

    // High-priority piece selection for first 5% and last 2% of the video file
    if (typeof engine.select === 'function') {
      engine.select(ranges.firstPiece, ranges.headEndPiece, true);
      engine.select(ranges.tailStartPiece, ranges.lastPiece, true);
    }

    // Bounded warm-up reads so opening frames & moov/Cues metadata buffer immediately
    const headWarmEnd = Math.min(ranges.headByteEnd, 8 * 1024 * 1024);
    if (headWarmEnd > 0) {
      const warmHead = file.createReadStream({ start: 0, end: headWarmEnd });
      warmHead.on('data', () => {});
      warmHead.on('error', () => {});
    }
    if (file.length > 4 * 1024 * 1024) {
      const maxTailWindow = Math.min(file.length - ranges.tailByteStart, 2 * 1024 * 1024);
      const tailWarmStart = Math.max(0, file.length - maxTailWindow);
      const warmTail = file.createReadStream({ start: tailWarmStart, end: file.length - 1 });
      warmTail.on('data', () => {});
      warmTail.on('error', () => {});
    }
  } catch {
    // Best effort P2P sequential prioritization
  }
}

/**
 * Enforces a balanced upload rate cap (~90 KB/s, never 0) so tit-for-tat peers
 * continue reciprocating fast download speeds without saturating uplink.
 */
function attachBalancedUploadLimiter(entry: ActiveTorrentEntry): void {
  const capBytesPerSec = TORRENT_ENGINE_CONFIG.uploadLimitBytesPerSec;
  if (capBytesPerSec <= 0) return;
  let throttledByCap = false;

  entry.uploadCapTimer = setInterval(() => {
    const wires = entry.engine.swarm?.wires;
    if (!Array.isArray(wires) || wires.length === 0) return;
    const currentUpBps = entry.engine.swarm?.uploadSpeed?.() || 0;

    if (currentUpBps > capBytesPerSec) {
      throttledByCap = true;
      for (const wire of wires) {
        if (!wire.amChoking && (wire.uploadSpeed?.() || 0) > 0) {
          try {
            wire.choke?.();
          } catch {
            // Ignore closed wire
          }
        }
      }
    } else if (throttledByCap && currentUpBps < capBytesPerSec * 0.75) {
      throttledByCap = false;
      let restored = 0;
      for (const wire of wires) {
        if (restored >= TORRENT_ENGINE_CONFIG.uploadSlots) break;
        if (wire.amChoking && wire.peerInterested) {
          try {
            wire.unchoke?.();
            restored++;
          } catch {
            // Ignore closed wire
          }
        }
      }
    }
  }, 1000);
  entry.uploadCapTimer.unref?.();
}

async function getOrStartTorrent(
  rawInfoHash: string,
  opts: { fileIdx?: number; dn?: string; trackers?: string[] }
): Promise<ActiveTorrentEntry> {
  const infoHash = rawInfoHash.trim().toLowerCase();
  const existing = activeTorrents.get(infoHash);
  if (existing) {
    existing.lastTouchedAt = Date.now();
    if (existing.ready && typeof opts.fileIdx === 'number') {
      const target = resolveTorrentFileForEntry(existing, opts.fileIdx);
      if (target && target !== existing.selectedFile) {
        applySequentialAndMetadataPriorities(existing.engine, target);
        existing.selectedFile = target;
      }
    }
    return existing;
  }

  // Bound concurrent active torrent engines to prevent memory/socket exhaustion
  const MAX_ACTIVE_TORRENTS = 6;
  if (activeTorrents.size >= MAX_ACTIVE_TORRENTS) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, v] of activeTorrents.entries()) {
      if (v.lastTouchedAt < oldestTs) {
        oldestTs = v.lastTouchedAt;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      const stale = activeTorrents.get(oldestKey);
      activeTorrents.delete(oldestKey);
      destroyTorrentEntry(stale);
    }
  }

  fs.mkdirSync(TORRENT_TMP_ROOT, { recursive: true });

  // Dynamic public tracker injection (parses & appends UDP/WSS fallback trackers without duplicates)
  const injected = injectPublicTrackersIntoMagnet(
    infoHash,
    sanitizeTrackersList(opts.trackers || []),
    opts.dn || infoHash,
    PUBLIC_FALLBACK_TRACKERS
  );

  const cachedBuf = await tryFetchCachedTorrentBuffer(infoHash);
  const { default: torrentStream } = await import('torrent-stream');

  const engine = torrentStream(cachedBuf || injected.magnetUri, {
    tmp: TORRENT_TMP_ROOT,
    name: 'mx-movies',
    connections: TORRENT_ENGINE_CONFIG.maxConnections,
    uploads: TORRENT_ENGINE_CONFIG.uploadSlots, // Never 0 — balanced reciprocity with ~90 KB/s rate limiter
    dht: TORRENT_ENGINE_CONFIG.enableDht,
    pex: TORRENT_ENGINE_CONFIG.enablePex,
    encryption: TORRENT_ENGINE_CONFIG.enableProtocolEncryption,
    tracker: true,
    verify: false,
    trackers: injected.trackers,
  });

  const entry: ActiveTorrentEntry = {
    infoHash,
    engine,
    selectedFile: null,
    ready: false,
    lastTouchedAt: Date.now(),
    fileProbeMap: new Map(),
    initPromise: new Promise<TorrentStreamFile>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled && !entry.ready) {
          settled = true;
          reject(new Error('Timed out waiting for torrent metadata/peers'));
        }
      }, 18_000);

      engine.on('error', (err: Error) => {
        clearTimeout(timeout);
        if (!settled && !entry.ready) {
          settled = true;
          reject(err instanceof Error ? err : new Error('Torrent stream engine error'));
        } else {
          console.warn(`Torrent engine warning (${infoHash}):`, err instanceof Error ? err.message : err);
        }
      });

      engine.on('ready', () => {
        clearTimeout(timeout);
        if (settled) return;
        const chosen = selectBestVideoFile(engine.files, opts.fileIdx);
        if (!chosen) {
          settled = true;
          reject(new Error('No video files found inside torrent'));
          return;
        }
        applySequentialAndMetadataPriorities(engine, chosen);
        entry.selectedFile = chosen;
        entry.ready = true;
        settled = true;
        resolve(chosen);
      });
    }),
  };

  // Prevent unhandled rejection crashes when engine prewarms asynchronously
  entry.initPromise.catch(() => {});

  attachBalancedUploadLimiter(entry);
  activeTorrents.set(infoHash, entry);
  return entry;
}

setInterval(() => {
  const now = Date.now();
  for (const [hash, entry] of activeTorrents.entries()) {
    if (now - entry.lastTouchedAt > 10 * 60 * 1000) {
      activeTorrents.delete(hash);
      destroyTorrentEntry(entry);
    }
  }
}, 120_000).unref();

function detectVideoMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.ts')) return 'video/mp2t';
  return 'video/x-matroska';
}

function friendlyAudioLangName(rawLang?: string, rawTitle?: string): string {
  const code = (rawLang || '').trim().toLowerCase();
  const title = (rawTitle || '').trim();
  const map: Record<string, string> = {
    ta: 'Tamil',
    tam: 'Tamil',
    te: 'Telugu',
    tel: 'Telugu',
    hi: 'Hindi',
    hin: 'Hindi',
    ml: 'Malayalam',
    mal: 'Malayalam',
    kn: 'Kannada',
    kan: 'Kannada',
    en: 'English',
    eng: 'English',
    ko: 'Korean',
    kor: 'Korean',
    ja: 'Japanese',
    jpn: 'Japanese',
  };
  if (map[code]) return map[code];
  if (title) {
    const inferred = extractAudioLanguages(title)[0];
    if (inferred) return inferred;
    return title;
  }
  return code ? code.toUpperCase() : 'Track';
}

function inferCanCopyVideoFromName(fileName: string): boolean {
  return !/\b(x265|hevc|h\.?265|10[\s-]?bit|av1|vp9|mpeg4|xvid|divx)\b/i.test(fileName);
}

async function probeTorrentMediaInfo(
  localStreamUrl: string,
  fileName: string
): Promise<{
  audioTracks: MovieAudioTrackInfo[];
  videoProbe: { canCopyVideo: boolean; codec?: string };
}> {
  const ffprobeBin = findFfprobeBin();
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v',
        'error',
        '-probesize',
        '1200000',
        '-analyzeduration',
        '1200000',
        '-show_entries',
        'stream=index,codec_type,codec_name,pix_fmt,channels:stream_tags=language,title',
        '-of',
        'json',
        localStreamUrl,
      ],
      { timeout: 4200, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        index?: number;
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        channels?: number;
        tags?: { language?: string; title?: string };
      }>;
    };
    const streams = parsed.streams || [];
    const v = streams.find((s) => s.codec_type === 'video');
    const canCopyVideo = v
      ? inferCanCopyVideoFromCodec(v.codec_name, v.pix_fmt)
      : inferCanCopyVideoFromName(fileName);

    const audioStreams = streams.filter((s) => s.codec_type === 'audio');
    const audioTracks = audioStreams.map((s, order) => {
      const lang = friendlyAudioLangName(s.tags?.language, s.tags?.title);
      const codec = (s.codec_name || 'AAC').toUpperCase();
      const ch = s.channels === 6 ? '5.1' : s.channels === 8 ? '7.1' : `${s.channels || 2}ch`;
      const extraTitle =
        s.tags?.title && !s.tags.title.toLowerCase().includes(lang.toLowerCase())
          ? ` · ${s.tags.title}`
          : '';
      return {
        streamIndex: s.index ?? order,
        audioOrder: order,
        language: lang,
        label: `${lang}${extraTitle} (${codec} ${ch})`,
        codec,
        channels: s.channels || 2,
      };
    });
    return { audioTracks, videoProbe: { canCopyVideo, codec: v?.codec_name } };
  } catch {
    return {
      audioTracks: [],
      videoProbe: { canCopyVideo: inferCanCopyVideoFromName(fileName) },
    };
  }
}

interface TamilMvLiveBundle {
  expiresAt: number;
  syncedAt: number;
  signature: string;
  tamil: MovieCatalogItem[];
  hollywood: MovieCatalogItem[];
  dubbed: MovieCatalogItem[];
  sections: MovieCategorySection[];
  mirrorUsed: string | null;
}

// Stored in data/tamilmv-home.json

const DUBBED_ORIGIN_REGEX =
  /\b(hindi|hin|telugu|tel|malayalam|mal|kannada|kan|korean|kor|spanish|japanese|dubbed|original\s*audios|multi[\s._-]*audios?)\b/i;

function dedupeMoviesByTitle(movies: MovieCatalogItem[]): MovieCatalogItem[] {
  const seen = new Set<string>();
  const out: MovieCatalogItem[] = [];
  for (const m of movies) {
    const cleanTitle = (m.name || '')
      .toLowerCase()
      .replace(/[\s._-]+/g, ' ')
      .replace(/\b(1080p|720p|2160p|4k|bluray|web-hd|predvd|rip|hdr|truehd|dd5\.1|s\d+e\d+|season\s*\d+)\b/gi, '')
      .trim();
    if (!seen.has(cleanTitle)) {
      seen.add(cleanTitle);
      out.push(m);
    }
  }
  return out;
}

function dedupeEntries(lists: TamilMvParsedEntry[][]): TamilMvParsedEntry[] {
  const seen = new Set<string>();
  const out: TamilMvParsedEntry[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!seen.has(item.topicId)) {
        seen.add(item.topicId);
        out.push(item);
      }
    }
  }
  return out;
}

let inFlightTamilMvBundle: Promise<TamilMvLiveBundle> | null = null;

async function fetchLiveTamilMvBundle(forceRefresh = false): Promise<TamilMvLiveBundle> {
  const saved = readJsonFile<TamilMvLiveBundle>(TAMILMV_HOME_JSON_FILE);
  const hasSavedSections = Boolean(saved && Array.isArray(saved.sections) && saved.sections.length > 0);
  if (
    !forceRefresh &&
    hasSavedSections &&
    saved &&
    Number.isFinite(saved.expiresAt) &&
    Date.now() < saved.expiresAt
  ) {
    return saved;
  }
  if (!forceRefresh && inFlightTamilMvBundle) {
    return inFlightTamilMvBundle;
  }

  const run: Promise<TamilMvLiveBundle> = (async (): Promise<TamilMvLiveBundle> => {
    // Warm session cookies & pick active mirror first before paced forum fetches
    const homeRes = await fetchTamilMvHomeStructuredEntries();
    const activeMirror = homeRes.mirrorUsed;
    const [
      webHdRes,
      hollywoodRes,
      hdRipsRes,
      preDvdRes,
      hdtvRes,
      dvd9Res,
      seriesRes,
      engSeriesRes,
      hinSeriesRes,
      telSeriesRes,
      malSeriesRes,
    ] = await Promise.all([
      fetchTamilMvForumEntries('/index.php?/forums/forum/11-web-hd-itunes-hd-bluray/', 2, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/17-hollywood-movies-in-multi-audios/', 2, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/12-hd-rips-dvd-rips-br-rips/', 2, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/10-predvd-dvdscr-cam-tc/', 2, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/14-hdtv-sdtv-hdtv-rips/', 1, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/13-dvd9-dvd5/', 1, false, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/19-web-series-tv-shows/', 2, true, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/55-web-series-tv-shows/', 2, true, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/66-web-series-tv-shows/', 1, true, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/33-web-series-tv-shows/', 1, true, activeMirror),
      fetchTamilMvForumEntries('/index.php?/forums/forum/44-web-series-tv-shows/', 1, true, activeMirror),
    ]);

  const hollywoodIds = new Set(hollywoodRes.entries.map((e) => e.topicId));

  const rawTamilEntries = dedupeEntries([
    homeRes.entries,
    webHdRes.entries,
    preDvdRes.entries,
    hdRipsRes.entries,
  ]).filter((e) => !hollywoodIds.has(e.topicId) && !/\benglish\b/i.test(e.rawTitle));

  const rawHollywoodEntries = dedupeEntries([hollywoodRes.entries]);

  const rawDubbedEntries = dedupeEntries([
    hdRipsRes.entries.filter(
      (e) =>
        !hollywoodIds.has(e.topicId) &&
        (e.audioLanguages.length > 1 || DUBBED_ORIGIN_REGEX.test(`${e.rawTitle} ${e.specText}`))
    ),
    dedupeEntries([webHdRes.entries, preDvdRes.entries, homeRes.entries]).filter(
      (e) =>
        !hollywoodIds.has(e.topicId) &&
        (e.audioLanguages.length > 1 || /\bdubbed\b/i.test(`${e.rawTitle} ${e.specText}`))
    ),
  ]);

  const rawClassicsEntries = dedupeEntries([hdtvRes.entries, dvd9Res.entries]).filter(
    (e) => !hollywoodIds.has(e.topicId)
  );

  const dubbedSeriesRegex =
    /\b(eng|english|kor|korean|jap|japanese|chi|chinese|spanish|hindi|hin|telugu|tel|malayalam|mal|kannada|kan|dubbed|multi[\s._-]*audio)\b/i;
  const rawDubbedSeriesEntries = dedupeEntries([
    seriesRes.entries.filter(
      (e) =>
        e.audioLanguages.length > 1 || dubbedSeriesRegex.test(`${e.rawTitle} ${e.specText}`)
    ),
    engSeriesRes.entries,
    hinSeriesRes.entries,
    telSeriesRes.entries,
    malSeriesRes.entries,
  ]);

  const [
    rawTamil,
    rawHollywood,
    rawDubbed,
    rawWebHd,
    rawPreDvd,
    rawClassics,
    rawDubbedSeries,
    rawSeries,
  ] = await Promise.all([
    enrichTamilMvEntriesToMovies(rawTamilEntries, '1TamilMV · Tamil', 110, 24, 'movie'),
    enrichTamilMvEntriesToMovies(rawHollywoodEntries, '1TamilMV · Hollywood', 80, 20, 'movie'),
    enrichTamilMvEntriesToMovies(rawDubbedEntries, '1TamilMV · Dubbed', 80, 18, 'movie'),
    enrichTamilMvEntriesToMovies(webHdRes.entries, '1TamilMV · WEB-HD', 80, 16, 'movie'),
    enrichTamilMvEntriesToMovies(preDvdRes.entries, '1TamilMV · PreDVD', 60, 14, 'movie'),
    enrichTamilMvEntriesToMovies(rawClassicsEntries, '1TamilMV · HDTV & DVD', 60, 12, 'movie'),
    enrichTamilMvEntriesToMovies(rawDubbedSeriesEntries, '1TamilMV · Dubbed Series', 90, 22, 'series'),
    enrichTamilMvEntriesToMovies(seriesRes.entries, '1TamilMV · Series', 70, 18, 'series'),
  ]);

  const tamilMovies = dedupeMoviesByTitle(rawTamil);
  const hollywoodMovies = dedupeMoviesByTitle(rawHollywood);
  const dubbedMovies = dedupeMoviesByTitle(rawDubbed);
  const webHdMovies = dedupeMoviesByTitle(rawWebHd);
  const preDvdMovies = dedupeMoviesByTitle(rawPreDvd);
  const classicsMovies = dedupeMoviesByTitle(rawClassics);
  const dubbedSeriesItems = dedupeMoviesByTitle(rawDubbedSeries);
  const seriesItems = dedupeMoviesByTitle(rawSeries);

  const built: MovieCategorySection[] = [];
  if (tamilMovies.length > 0) {
    built.push({
      id: 'tmv_tamil',
      title: '1TamilMV · Latest Tamil Movies',
      subtitle: `${tamilMovies.length} Tamil Audio`,
      sourceTag: '1TamilMV',
      movies: tamilMovies,
    });
  }
  if (hollywoodMovies.length > 0) {
    built.push({
      id: 'tmv_hollywood',
      title: '1TamilMV · Hollywood Tamil',
      subtitle: `${hollywoodMovies.length} Multi-Audio`,
      sourceTag: '1TamilMV',
      movies: hollywoodMovies,
    });
  }
  if (dubbedMovies.length > 0) {
    built.push({
      id: 'tmv_dubbed',
      title: '1TamilMV · Tamil Dubbed',
      subtitle: `${dubbedMovies.length} Dubbed HD`,
      sourceTag: '1TamilMV',
      movies: dubbedMovies,
    });
  }
  if (dubbedSeriesItems.length > 0) {
    built.push({
      id: 'tmv_dubbed_series',
      title: '1TamilMV · Tamil Dubbed Web Series',
      subtitle: `${dubbedSeriesItems.length} Dubbed & Multi-Audio Shows`,
      sourceTag: '1TamilMV',
      movies: dubbedSeriesItems,
    });
  }
  if (webHdMovies.length > 0) {
    built.push({
      id: 'tmv_webhd',
      title: '1TamilMV · 4K UHD & WEB-HD Tamil',
      subtitle: `${webHdMovies.length} HD releases`,
      sourceTag: '1TamilMV',
      movies: webHdMovies,
    });
  }
  if (preDvdMovies.length > 0) {
    built.push({
      id: 'tmv_predvd',
      title: '1TamilMV · Theater / PreDVD',
      subtitle: `${preDvdMovies.length} releases`,
      sourceTag: '1TamilMV',
      movies: preDvdMovies,
    });
  }
  if (classicsMovies.length > 0) {
    built.push({
      id: 'tmv_classics',
      title: '1TamilMV · HDTV & DVD Classics',
      subtitle: `${classicsMovies.length} hits`,
      sourceTag: '1TamilMV',
      movies: classicsMovies,
    });
  }
  if (seriesItems.length > 0) {
    built.push({
      id: 'tmv_series',
      title: '1TamilMV · Tamil Web Series',
      subtitle: `${seriesItems.length} shows`,
      sourceTag: '1TamilMV',
      movies: seriesItems,
    });
  }

  const mirrorUsed =
    homeRes.mirrorUsed ||
    hollywoodRes.mirrorUsed ||
    hdRipsRes.mirrorUsed ||
    webHdRes.mirrorUsed ||
    preDvdRes.mirrorUsed ||
    hdtvRes.mirrorUsed ||
    seriesRes.mirrorUsed;
  const syncedAt = Date.now();
  const signature = [
    ...tamilMovies.slice(0, 10),
    ...hollywoodMovies.slice(0, 8),
    ...dubbedMovies.slice(0, 8),
    ...preDvdMovies.slice(0, 6),
    ...dubbedSeriesItems.slice(0, 4),
    ...seriesItems.slice(0, 4),
  ]
    .map((m) => m.id)
    .join(',');

  const bundle = {
    expiresAt: syncedAt + 90 * 1000,
    syncedAt,
    signature,
    tamil: tamilMovies,
    hollywood: hollywoodMovies,
    dubbed: dubbedMovies,
    sections: built,
    mirrorUsed,
  };
    if (built.length > 0) {
      writeJsonFile(TAMILMV_HOME_JSON_FILE, bundle);
      // Automatically match newly discovered 1TamilMV forum topics into the 5,043-movie persistent link index
      try {
        const forumCandidates: TopicIndexCandidate[] = [];
        for (const sec of built) {
          for (const m of sec.movies) {
            if (!m.topicUrl) continue;
            forumCandidates.push({
              source: '1TamilMV',
              topicId: m.id.startsWith('tmv:') ? m.id.slice(4) : undefined,
              topicUrl: m.topicUrl,
              rawTitle: m.description || m.name,
              cleanName: m.name,
              year: m.releaseYear,
              isSeries: Boolean(m.isSeries),
              qualityBadge: m.qualityBadge,
            });
          }
        }
        if (forumCandidates.length > 0) {
          matchTopicCandidatesToCatalog(forumCandidates);
        }
      } catch {
        // Non-fatal index enrichment error
      }
      return bundle;
    }

    // Automatic fallback to https://www.1tamilblasters.shop/ when all 1TamilMV mirrors fail or return empty
    const tbFallback = await fetchTamilBlastersCatalogBundle(3).catch(() => null);
    if (tbFallback && tbFallback.sections.length > 0) {
      writeJsonFile(TAMILMV_HOME_JSON_FILE, tbFallback);
      try {
        const tbCandidates: TopicIndexCandidate[] = [];
        for (const sec of tbFallback.sections) {
          for (const m of sec.movies) {
            if (!m.topicUrl) continue;
            tbCandidates.push({
              source: '1TamilBlasters',
              topicUrl: m.topicUrl,
              rawTitle: m.description || m.name,
              cleanName: m.name,
              year: m.releaseYear,
              isSeries: Boolean(m.isSeries),
              qualityBadge: m.qualityBadge,
            });
          }
        }
        if (tbCandidates.length > 0) {
          matchTopicCandidatesToCatalog(tbCandidates);
        }
      } catch {
        // Non-fatal index enrichment error
      }
      return tbFallback;
    }

    if (hasSavedSections && saved) {
      return saved;
    }
    return bundle;
  })();

  inFlightTamilMvBundle = run.finally(() => {
    inFlightTamilMvBundle = null;
  });
  return inFlightTamilMvBundle;
}

async function fetchMediaFusionPagedCatalog(
  mediaType: 'movie' | 'series',
  catalogId: string,
  skips: number[],
  sourceLabel: string,
  isSeriesCatalog: boolean
): Promise<MovieCatalogItem[]> {
  const pages = await Promise.all(
    skips.map(async (skip) => {
      try {
        const url =
          skip > 0
            ? `${MEDIAFUSION_BASE}/catalog/${mediaType}/${catalogId}/skip=${skip}.json`
            : `${MEDIAFUSION_BASE}/catalog/${mediaType}/${catalogId}.json`;
        const payload = await fetchJsonWithTimeout<{ metas?: RawStremioMeta[] }>(url, 10_500);
        return parseMetasStrictTamil(payload.metas, sourceLabel, true, isSeriesCatalog);
      } catch {
        return [] as MovieCatalogItem[];
      }
    })
  );
  const seen = new Set<string>();
  const merged: MovieCatalogItem[] = [];
  for (const list of pages) {
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

async function fetchMediaFusionDeepSections(forceRefresh = false): Promise<MovieCategorySection[]> {
  if (!forceRefresh) {
    const saved = readJsonFile<{ sections: MovieCategorySection[]; fetchedAt: number }>(
      MEDIAFUSION_JSON_FILE
    );
    if (saved && Array.isArray(saved.sections) && saved.sections.length > 0) {
      return saved.sections;
    }
  }

  const [
    hdripMovies,
    tcripMovies,
    dubbedMovies,
    oldMovies,
    tamilSeries,
    dubbedSeriesRaw,
    hdSeriesRaw,
  ] = await Promise.all([
    fetchMediaFusionPagedCatalog('movie', 'tamil_hdrip', [0, 100, 200], 'MediaFusion · Latest Tamil HD', false),
    fetchMediaFusionPagedCatalog('movie', 'tamil_tcrip', [0, 100], 'MediaFusion · Tamil New Releases', false),
    fetchMediaFusionPagedCatalog('movie', 'tamil_dubbed', [0, 100, 200], 'MediaFusion · Tamil Dubbed', false),
    fetchMediaFusionPagedCatalog('movie', 'tamil_old', [0, 100], 'MediaFusion · Classic Tamil Hits', false),
    fetchMediaFusionPagedCatalog('series', 'tamil_series', [0, 100], 'MediaFusion · Tamil Web Series', true),
    fetchMediaFusionPagedCatalog('series', 'tamil_dubbed', [0], 'MediaFusion · Tamil Dubbed Series', true),
    fetchMediaFusionPagedCatalog('series', 'tamil_hdrip', [0], 'MediaFusion · Tamil HD Series', true),
  ]);

  const dubbedSeriesSeen = new Set<string>();
  const dubbedAndHdSeries: MovieCatalogItem[] = [];
  for (const item of [...dubbedSeriesRaw, ...hdSeriesRaw]) {
    if (dubbedSeriesSeen.has(item.id)) continue;
    dubbedSeriesSeen.add(item.id);
    dubbedAndHdSeries.push(item);
  }

  const sections: MovieCategorySection[] = [];
  if (tamilSeries.length > 0) {
    sections.push({
      id: 'mf_tamil_series',
      title: 'MediaFusion · Tamil Web Series',
      subtitle: `${tamilSeries.length} web series · Episode-wise streaming`,
      sourceTag: 'MediaFusion',
      movies: tamilSeries,
    });
  }
  if (dubbedAndHdSeries.length > 0) {
    sections.push({
      id: 'mf_dubbed_series',
      title: 'MediaFusion · Tamil Dubbed & HD Series',
      subtitle: `${dubbedAndHdSeries.length} series · Multi-Audio Tamil`,
      sourceTag: 'MediaFusion',
      movies: dubbedAndHdSeries,
    });
  }
  if (hdripMovies.length > 0) {
    sections.push({
      id: 'tamil_hdrip',
      title: 'MediaFusion · Latest Tamil HD',
      subtitle: `${hdripMovies.length} movies · MediaFusion Deep Library`,
      sourceTag: 'MediaFusion',
      movies: hdripMovies,
    });
  }
  if (tcripMovies.length > 0) {
    sections.push({
      id: 'tamil_tcrip',
      title: 'MediaFusion · Tamil New Releases',
      subtitle: `${tcripMovies.length} movies · MediaFusion`,
      sourceTag: 'MediaFusion',
      movies: tcripMovies,
    });
  }
  if (dubbedMovies.length > 0) {
    sections.push({
      id: 'tamil_dubbed',
      title: 'MediaFusion · Tamil Dubbed',
      subtitle: `${dubbedMovies.length} movies · MediaFusion Deep Library`,
      sourceTag: 'MediaFusion',
      movies: dubbedMovies,
    });
  }
  if (oldMovies.length > 0) {
    sections.push({
      id: 'tamil_old',
      title: 'MediaFusion · Classic Tamil Hits',
      subtitle: `${oldMovies.length} movies · MediaFusion`,
      sourceTag: 'MediaFusion',
      movies: oldMovies,
    });
  }

  if (sections.length > 0) {
    writeJsonFile(MEDIAFUSION_JSON_FILE, { sections, fetchedAt: Date.now() });
  }
  return sections;
}

interface CuratedMarvelSeed {
  imdbId: string;
  fallbackName: string;
  fallbackYear: string;
  isSeries: boolean;
}

const CURATED_MARVEL_MOVIES: CuratedMarvelSeed[] = [
  { imdbId: 'tt6263850', fallbackName: 'Deadpool & Wolverine', fallbackYear: '2024', isSeries: false },
  { imdbId: 'tt14513804', fallbackName: 'Captain America: Brave New World', fallbackYear: '2025', isSeries: false },
  { imdbId: 'tt20969586', fallbackName: 'Thunderbolts*', fallbackYear: '2025', isSeries: false },
  { imdbId: 'tt10676052', fallbackName: 'The Fantastic Four: First Steps', fallbackYear: '2025', isSeries: false },
  { imdbId: 'tt10872600', fallbackName: 'Spider-Man: No Way Home', fallbackYear: '2021', isSeries: false },
  { imdbId: 'tt4154796', fallbackName: 'Avengers: Endgame', fallbackYear: '2019', isSeries: false },
  { imdbId: 'tt4154756', fallbackName: 'Avengers: Infinity War', fallbackYear: '2018', isSeries: false },
  { imdbId: 'tt0848228', fallbackName: 'The Avengers', fallbackYear: '2012', isSeries: false },
  { imdbId: 'tt2395427', fallbackName: 'Avengers: Age of Ultron', fallbackYear: '2015', isSeries: false },
  { imdbId: 'tt3498820', fallbackName: 'Captain America: Civil War', fallbackYear: '2016', isSeries: false },
  { imdbId: 'tt1843866', fallbackName: 'Captain America: The Winter Soldier', fallbackYear: '2014', isSeries: false },
  { imdbId: 'tt0371746', fallbackName: 'Iron Man', fallbackYear: '2008', isSeries: false },
  { imdbId: 'tt1228705', fallbackName: 'Iron Man 2', fallbackYear: '2010', isSeries: false },
  { imdbId: 'tt1300854', fallbackName: 'Iron Man 3', fallbackYear: '2013', isSeries: false },
  { imdbId: 'tt3501632', fallbackName: 'Thor: Ragnarok', fallbackYear: '2017', isSeries: false },
  { imdbId: 'tt10648342', fallbackName: 'Thor: Love and Thunder', fallbackYear: '2022', isSeries: false },
  { imdbId: 'tt1211837', fallbackName: 'Doctor Strange', fallbackYear: '2016', isSeries: false },
  { imdbId: 'tt9419884', fallbackName: 'Doctor Strange in the Multiverse of Madness', fallbackYear: '2022', isSeries: false },
  { imdbId: 'tt2015381', fallbackName: 'Guardians of the Galaxy', fallbackYear: '2014', isSeries: false },
  { imdbId: 'tt6791350', fallbackName: 'Guardians of the Galaxy Vol. 3', fallbackYear: '2023', isSeries: false },
  { imdbId: 'tt1825683', fallbackName: 'Black Panther', fallbackYear: '2018', isSeries: false },
  { imdbId: 'tt9114286', fallbackName: 'Black Panther: Wakanda Forever', fallbackYear: '2022', isSeries: false },
  { imdbId: 'tt2250912', fallbackName: 'Spider-Man: Homecoming', fallbackYear: '2017', isSeries: false },
  { imdbId: 'tt6320628', fallbackName: 'Spider-Man: Far From Home', fallbackYear: '2019', isSeries: false },
  { imdbId: 'tt9362722', fallbackName: 'Spider-Man: Across the Spider-Verse', fallbackYear: '2023', isSeries: false },
  { imdbId: 'tt0478970', fallbackName: 'Ant-Man', fallbackYear: '2015', isSeries: false },
  { imdbId: 'tt9376612', fallbackName: 'Shang-Chi and the Legend of the Ten Rings', fallbackYear: '2021', isSeries: false },
  { imdbId: 'tt10676048', fallbackName: 'The Marvels', fallbackYear: '2023', isSeries: false },
  { imdbId: 'tt16366836', fallbackName: 'Venom: The Last Dance', fallbackYear: '2024', isSeries: false },
  { imdbId: 'tt3315342', fallbackName: 'Logan', fallbackYear: '2017', isSeries: false },
];

const CURATED_MARVEL_SERIES: CuratedMarvelSeed[] = [
  { imdbId: 'tt18923754', fallbackName: 'Daredevil: Born Again', fallbackYear: '2025', isSeries: true },
  { imdbId: 'tt9140554', fallbackName: 'Loki', fallbackYear: '2021', isSeries: true },
  { imdbId: 'tt9140560', fallbackName: 'WandaVision', fallbackYear: '2021', isSeries: true },
  { imdbId: 'tt10234724', fallbackName: 'Moon Knight', fallbackYear: '2022', isSeries: true },
  { imdbId: 'tt15571732', fallbackName: 'Agatha All Along', fallbackYear: '2024', isSeries: true },
  { imdbId: 'tt10160804', fallbackName: 'Hawkeye', fallbackYear: '2021', isSeries: true },
  { imdbId: 'tt10857164', fallbackName: 'Ms. Marvel', fallbackYear: '2022', isSeries: true },
  { imdbId: 'tt9208876', fallbackName: 'The Falcon and the Winter Soldier', fallbackYear: '2021', isSeries: true },
  { imdbId: 'tt10168312', fallbackName: 'What If...?', fallbackYear: '2021', isSeries: true },
  { imdbId: 'tt10857160', fallbackName: 'She-Hulk: Attorney at Law', fallbackYear: '2022', isSeries: true },
  { imdbId: 'tt13157618', fallbackName: 'Secret Invasion', fallbackYear: '2023', isSeries: true },
  { imdbId: 'tt13966962', fallbackName: 'Echo', fallbackYear: '2024', isSeries: true },
  { imdbId: 'tt16027074', fallbackName: 'Your Friendly Neighborhood Spider-Man', fallbackYear: '2025', isSeries: true },
  { imdbId: 'tt16026746', fallbackName: "X-Men '97", fallbackYear: '2024', isSeries: true },
  { imdbId: 'tt3322312', fallbackName: 'Marvel\'s Daredevil', fallbackYear: '2015', isSeries: true },
  { imdbId: 'tt5675620', fallbackName: 'The Punisher', fallbackYear: '2017', isSeries: true },
  { imdbId: 'tt16027014', fallbackName: 'Marvel Zombies', fallbackYear: '2025', isSeries: true },
];

const MARVEL_MATCH_REGEX =
  /\b(marvel|avengers|iron man|captain america|thor|spider[-\s]?man|deadpool|wolverine|doctor strange|black panther|guardians of the galaxy|ant[-\s]?man|shang[-\s]?chi|eternals|thunderbolts|fantastic four|venom|x[-\s]?men|loki|wandavision|moon knight|daredevil|hawkeye|ms\.?\s*marvel|she[-\s]?hulk|agatha all along|secret invasion|what if|punisher|falcon and the winter soldier|ironheart|logan)\b/i;
const MARVEL_EXCLUDE_REGEX = /\b(marvelous\s+mrs\.?\s*maisel|marvellous|marvelous\s+mornings|giannis)\b/i;

async function fetchCinemetaImdbMeta(
  imdbId: string,
  isSeries: boolean
): Promise<{
  posterUrl?: string;
  backgroundUrl?: string;
  releaseYear?: string;
  description?: string;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
  name?: string;
} | null> {
  if (!/^tt\d{5,12}$/.test(imdbId)) return null;
  const recordKey = `${isSeries ? 'series' : 'movie'}:${imdbId}`;
  const saved = readJsonRecordEntry<ImdbMetaEntry>(IMDB_META_JSON_FILE, recordKey);
  if (saved) return saved;

  const typesToTry: Array<'movie' | 'series'> = isSeries ? ['series', 'movie'] : ['movie', 'series'];
  for (const t of typesToTry) {
    try {
      const payload = await fetchJsonWithTimeout<{ meta?: RawStremioMeta }>(
        `${CINEMETA_BASE}/meta/${t}/${encodeURIComponent(imdbId)}.json`,
        5500
      );
      const m = payload.meta;
      if (!m) continue;
      const rawGenres = Array.isArray(m.genres) ? m.genres : Array.isArray(m.genre) ? m.genre : undefined;
      const genres = rawGenres?.map((g) => String(g).trim()).filter(Boolean);
      const parsed: ImdbMetaEntry = {
        posterUrl: sanitizePosterUrl(m.poster),
        backgroundUrl: sanitizePosterUrl(m.background),
        releaseYear: m.releaseInfo ? String(m.releaseInfo).trim() : m.year ? String(m.year) : undefined,
        description: m.description?.trim() || undefined,
        imdbRating: m.imdbRating !== undefined ? String(m.imdbRating).trim() : undefined,
        runtime: m.runtime?.trim() || undefined,
        genres: genres && genres.length > 0 ? genres : undefined,
      };
      writeJsonRecordEntry<ImdbMetaEntry>(IMDB_META_JSON_FILE, recordKey, parsed, 2500);
      return { ...parsed, name: m.name };
    } catch {
      // Try next type
    }
  }
  return null;
}

async function batchEnrichSectionsMetadata(sections: MovieCategorySection[]): Promise<MovieCategorySection[]> {
  const toEnrich = new Map<string, boolean>();
  for (const sec of sections) {
    for (const m of sec.movies) {
      const imdbId = m.imdbId || (m.id.startsWith('tt') ? m.id : undefined);
      if (!imdbId || !/^tt\d{5,12}$/.test(imdbId)) continue;
      if (!m.posterUrl || !m.genres || m.genres.length === 0) {
        if (!toEnrich.has(imdbId)) {
          toEnrich.set(imdbId, Boolean(m.isSeries));
        }
      }
    }
  }

  const allIds = Array.from(toEnrich.entries());
  const immediateIds = allIds.slice(0, 75);
  const deferredIds = allIds.slice(75, 180);

  await Promise.all(
    immediateIds.map(([imdbId, isSeries]) => fetchCinemetaImdbMeta(imdbId, isSeries).catch(() => null))
  );

  if (deferredIds.length > 0) {
    setTimeout(() => {
      void Promise.all(
        deferredIds.map(([imdbId, isSeries]) =>
          fetchCinemetaImdbMeta(imdbId, isSeries).catch(() => null)
        )
      );
    }, 50);
  }

  const allMetaRecords =
    readJsonFile<Record<string, JsonRecordItem<ImdbMetaEntry>>>(IMDB_META_JSON_FILE) || {};

  return sections.map((sec) => ({
    ...sec,
    movies: sec.movies.map((m) => {
      const imdbId = m.imdbId || (m.id.startsWith('tt') ? m.id : undefined);
      if (!imdbId) return m;
      const saved =
        allMetaRecords[`${m.isSeries ? 'series' : 'movie'}:${imdbId}`]?.value ||
        allMetaRecords[`movie:${imdbId}`]?.value ||
        allMetaRecords[`series:${imdbId}`]?.value;
      if (!saved) return m;
      return {
        ...m,
        posterUrl: m.posterUrl || saved.posterUrl,
        backgroundUrl: m.backgroundUrl || saved.backgroundUrl || m.posterUrl || saved.posterUrl,
        releaseYear: m.releaseYear || saved.releaseYear,
        description: m.description || saved.description,
        imdbRating: m.imdbRating || saved.imdbRating,
        runtime: m.runtime || saved.runtime,
        genres: m.genres && m.genres.length > 0 ? m.genres : saved.genres,
      };
    }),
  }));
}

async function buildMarvelSections(
  baseSections: MovieCategorySection[]
): Promise<{ marvelMovies: MovieCategorySection | null; marvelSeries: MovieCategorySection | null }> {
  const buildFromSeed = async (seeds: CuratedMarvelSeed[], isSeries: boolean): Promise<MovieCatalogItem[]> => {
    const items = await Promise.all(
      seeds.map(async (seed): Promise<MovieCatalogItem> => {
        const meta = await fetchCinemetaImdbMeta(seed.imdbId, isSeries).catch(() => null);
        return {
          id: seed.imdbId,
          imdbId: seed.imdbId,
          name: meta?.name || seed.fallbackName,
          posterUrl: meta?.posterUrl || `https://images.metahub.space/poster/small/${seed.imdbId}/img`,
          backgroundUrl: meta?.backgroundUrl || meta?.posterUrl || `https://images.metahub.space/poster/small/${seed.imdbId}/img`,
          releaseYear: meta?.releaseYear || seed.fallbackYear,
          description: meta?.description,
          imdbRating: meta?.imdbRating,
          runtime: meta?.runtime,
          genres: meta?.genres && meta.genres.length > 0 ? meta.genres : ['Action', 'Adventure', 'Sci-Fi'],
          catalogSource: isSeries ? 'Marvel Series · Tamil / Multi' : 'Marvel · Tamil / Multi',
          audioBadge: isSeries ? 'TAM SERIES' : 'TAM / MULTI',
          isMultiAudio: true,
          hasTamilAudio: true,
          isSeries,
        };
      })
    );
    return items;
  };

  let curatedMovies: MovieCatalogItem[];
  let curatedSeries: MovieCatalogItem[];

  const savedMarvel = readJsonFile<{
    movies: MovieCatalogItem[];
    series: MovieCatalogItem[];
    savedAt: number;
  }>(MARVEL_JSON_FILE);

  if (savedMarvel && Array.isArray(savedMarvel.movies) && savedMarvel.movies.length > 0) {
    curatedMovies = savedMarvel.movies;
    curatedSeries = savedMarvel.series || [];
  } else {
    [curatedMovies, curatedSeries] = await Promise.all([
      buildFromSeed(CURATED_MARVEL_MOVIES, false),
      buildFromSeed(CURATED_MARVEL_SERIES, true),
    ]);
    writeJsonFile(MARVEL_JSON_FILE, {
      savedAt: Date.now(),
      movies: curatedMovies,
      series: curatedSeries,
    });
  }

  // Merge Marvel titles directly from our 5,000+ Master Database + curated MCU seeds
  const dbMarvelItems = filterMasterDatabaseRecords(
    (rec) => MARVEL_MATCH_REGEX.test(rec.n) && !MARVEL_EXCLUDE_REGEX.test(rec.n),
    100
  );
  const liveMarvelMovies: MovieCatalogItem[] = [];
  const liveMarvelSeries: MovieCatalogItem[] = [];
  for (const m of [...dbMarvelItems, ...baseSections.flatMap((sec) => sec.movies)]) {
    if (!MARVEL_MATCH_REGEX.test(m.name) || MARVEL_EXCLUDE_REGEX.test(m.name)) continue;
    if (m.isSeries) {
      liveMarvelSeries.push(m);
    } else {
      liveMarvelMovies.push(m);
    }
  }

  const mergeUnique = (live: MovieCatalogItem[], curated: MovieCatalogItem[], forceSeries: boolean) => {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const out: MovieCatalogItem[] = [];
    for (const item of [...live, ...curated]) {
      const idKey = item.imdbId || item.id;
      const nameKey = normalizeTitleKey(item.name);
      if (seenIds.has(idKey) || seenNames.has(nameKey)) continue;
      seenIds.add(idKey);
      seenNames.add(nameKey);
      out.push(forceSeries ? { ...item, isSeries: true } : item);
    }
    return out;
  };

  const mergedMovies = mergeUnique(liveMarvelMovies, curatedMovies, false);
  const mergedSeries = mergeUnique(liveMarvelSeries, curatedSeries, true);

  return {
    marvelMovies:
      mergedMovies.length > 0
        ? {
            id: 'marvel_movies',
            title: 'Marvel Movies',
            subtitle: `${mergedMovies.length} MCU & Marvel Films · Tamil / Multi-Audio`,
            sourceTag: 'Marvel DB',
            movies: mergedMovies,
          }
        : null,
    marvelSeries:
      mergedSeries.length > 0
        ? {
            id: 'marvel_series',
            title: 'Marvel Series',
            subtitle: `${mergedSeries.length} Marvel Web Series · Episode-Wise`,
            sourceTag: 'Marvel DB',
            movies: mergedSeries,
          }
        : null,
  };
}

function buildGenreCategorySections(_baseSections: MovieCategorySection[]): MovieCategorySection[] {
  return getDatabaseGenreSections();
}

function deduplicateSharedPosters(sections: MovieCategorySection[]): MovieCategorySection[] {
  // Track which movie identity owns each poster URL so DIFFERENT movies never share the same poster
  const posterOwner = new Map<string, string>();
  const getIdentity = (m: MovieCatalogItem) => m.imdbId || normalizeTitleKey(m.name);

  return sections.map((sec) => ({
    ...sec,
    movies: sec.movies.map((m) => {
      const poster = sanitizePosterUrl(m.posterUrl);
      if (!poster) {
        return m.posterUrl ? { ...m, posterUrl: undefined, backgroundUrl: sanitizePosterUrl(m.backgroundUrl) } : m;
      }
      const identity = getIdentity(m);
      const existingOwner = posterOwner.get(poster);
      if (!existingOwner) {
        posterOwner.set(poster, identity);
        return { ...m, posterUrl: poster };
      }
      if (existingOwner === identity) {
        return { ...m, posterUrl: poster };
      }
      // Different movie collided on the exact same poster URL!
      if (m.imdbId && /^tt\d{5,12}$/.test(m.imdbId)) {
        const fallbackUrl = `https://images.metahub.space/poster/small/${m.imdbId}/img`;
        if (fallbackUrl !== poster && !posterOwner.has(fallbackUrl)) {
          posterOwner.set(fallbackUrl, identity);
          return { ...m, posterUrl: fallbackUrl, backgroundUrl: sanitizePosterUrl(m.backgroundUrl) };
        }
      }
      return { ...m, posterUrl: undefined, backgroundUrl: undefined };
    }),
  }));
}

let inFlightHomeBuild: Promise<MoviesHomeResponse> | null = null;
let lastBackgroundScraperIngestAt = 0;

function hasLegacyExternalSections(sections: MovieCategorySection[]): boolean {
  return sections.some(
    (s) =>
      s.id.startsWith('tmv_') ||
      s.id.startsWith('mf_') ||
      s.id === 'netmirror_tamil' ||
      s.id === 'moviesda_tamil_series' ||
      s.id === 'isaidub_dubbed_series' ||
      s.id === 'tamil_hdrip' ||
      s.id === 'tamil_tcrip' ||
      s.id === 'tamil_dubbed' ||
      s.id === 'tamil_old' ||
      s.id === 'cinemeta_top'
  );
}

/**
 * Feeds live releases from all connected scrapers silently INTO our Master 1980-2026 Database
 * without adding third-party database catalog rows to the UI.
 */
async function syncLiveScrapersIntoMasterDb(forceRefresh = false): Promise<number> {
  const now = Date.now();
  if (!forceRefresh && now - lastBackgroundScraperIngestAt < 12 * 60 * 1000) {
    return 0;
  }
  lastBackgroundScraperIngestAt = now;

  const emptyTmv = {
    tamil: [] as MovieCatalogItem[],
    hollywood: [] as MovieCatalogItem[],
    dubbed: [] as MovieCatalogItem[],
    sections: [] as MovieCategorySection[],
    signature: '',
    syncedAt: Date.now(),
    mirrorUsed: null as string | null,
  };

  const [
    tmvResult,
    tbResult,
    netMirrorItems,
    mfSections,
    moviesdaEntries,
    isaiDubSeriesEntries,
    kuttyMoviesEntries,
  ] = await Promise.all([
    withSoftTimeout(fetchLiveTamilMvBundle(forceRefresh).catch(() => emptyTmv), 9000, emptyTmv),
    withSoftTimeout(fetchTamilBlastersCatalogBundle(3).catch(() => emptyTmv), 8000, emptyTmv),
    withSoftTimeout(fetchNetMirrorTamilCatalog({ maxPages: 2, skipCache: forceRefresh }).catch(() => []), 7500, []),
    withSoftTimeout(fetchMediaFusionDeepSections(forceRefresh).catch(() => []), 8500, []),
    withSoftTimeout(fetchMoviesdaTamilWebSeriesCatalog({ maxPages: 3, skipCache: forceRefresh }).catch(() => []), 7500, []),
    withSoftTimeout(fetchIsaiDubTamilWebSeriesCatalog({ maxPages: 2, skipCache: forceRefresh }).catch(() => []), 7500, []),
    withSoftTimeout(fetchKuttyMoviesCatalog({ maxPages: 3, skipCache: forceRefresh }).catch(() => []), 7500, []),
  ]);

  let totalAdded = 0;
  const liveSources: string[] = [];

  if (netMirrorItems.length > 0) {
    totalAdded += ingestLiveCatalogItems(netMirrorItems);
    liveSources.push('NetMirror');
  }
  if (kuttyMoviesEntries.length > 0) {
    totalAdded += ingestLiveCatalogItems(kuttyMoviesEntries.map((e) => kuttyMoviesEntryToCatalogItem(e)));
    liveSources.push('KuttyMovies');
  }
  if (moviesdaEntries.length > 0) {
    totalAdded += ingestLiveCatalogItems(moviesdaEntries.map((e) => moviesdaEntryToCatalogItem(e)), 'ts');
    liveSources.push('Moviesda');
  }
  if (isaiDubSeriesEntries.length > 0) {
    totalAdded += ingestLiveCatalogItems(isaiDubSeriesEntries.map((e) => isaiDubSeriesEntryToCatalogItem(e)), 'ds');
    liveSources.push('isaiDub');
  }
  if (tmvResult.sections.length > 0) {
    liveSources.push('1TamilMV');
    for (const sec of tmvResult.sections) {
      const fallbackCat = sec.id === 'tmv_dubbed' || sec.id === 'tmv_hollywood' ? 'dm' : sec.id.includes('series') ? (sec.id.includes('dubbed') ? 'ds' : 'ts') : 'tm';
      totalAdded += ingestLiveCatalogItems(sec.movies, fallbackCat);
    }
  }
  if (tbResult && tbResult.sections.length > 0) {
    liveSources.push('1TamilBlasters');
    for (const sec of tbResult.sections) {
      const fallbackCat =
        sec.id === 'tmv_dubbed_series'
          ? 'ds'
          : sec.id === 'tmv_series'
          ? 'ts'
          : sec.id === 'tmv_dubbed' || sec.id === 'tmv_hollywood'
          ? 'dm'
          : 'tm';
      totalAdded += ingestLiveCatalogItems(sec.movies, fallbackCat);
    }
    try {
      const tbCandidates: TopicIndexCandidate[] = [];
      for (const sec of tbResult.sections) {
        for (const m of sec.movies) {
          if (!m.topicUrl) continue;
          tbCandidates.push({
            source: '1TamilBlasters',
            topicUrl: m.topicUrl,
            rawTitle: m.description || m.name,
            cleanName: m.name,
            year: m.releaseYear,
            isSeries: Boolean(m.isSeries),
            qualityBadge: m.qualityBadge,
          });
        }
      }
      if (tbCandidates.length > 0) matchTopicCandidatesToCatalog(tbCandidates);
    } catch {
      // Non-fatal index matching error
    }
  }
  if (mfSections.length > 0) {
    liveSources.push('MediaFusion');
    for (const sec of mfSections) {
      const fallbackCat = sec.id.includes('dubbed')
        ? sec.movies[0]?.isSeries
          ? 'ds'
          : 'dm'
        : sec.movies[0]?.isSeries
        ? 'ts'
        : 'tm';
      totalAdded += ingestLiveCatalogItems(sec.movies, fallbackCat);
    }
  }
  if (liveSources.length > 0) {
    mergeDailySourcesChecked(liveSources);
  }
  if (totalAdded > 0 || liveSources.length > 0) {
    persistDynamicDbRecords();
  }
  return totalAdded;
}

async function buildMoviesHomePayload(
  forceRefresh = false,
  skipNestedSync = false
): Promise<MoviesHomeResponse> {
  ensureDatabaseInitialized();

  // Trigger silent background scraper ingestion into our Master DB without blocking catalog response
  if (!skipNestedSync) {
    if (forceRefresh) {
      await Promise.all([
        withSoftTimeout(syncDailyReleasesRealtime(true).catch(() => null), 5500, null),
        withSoftTimeout(syncLiveScrapersIntoMasterDb(true).catch(() => 0), 7500, 0),
      ]);
    } else {
      void syncLiveScrapersIntoMasterDb(false).catch(() => 0);
    }
  }

  const dbSections = getStructuredDatabaseHomeSections();
  const [{ marvelMovies, marvelSeries }, genreSections] = await Promise.all([
    buildMarvelSections(dbSections),
    Promise.resolve(buildGenreCategorySections(dbSections)),
  ]);

  const orderedSections: MovieCategorySection[] = [...dbSections];
  if (marvelMovies) orderedSections.push(marvelMovies);
  if (marvelSeries) orderedSections.push(marvelSeries);
  orderedSections.push(...genreSections);

  const finalSections = deduplicateSharedPosters(orderedSections);
  const dbStats = getDatabaseStats();
  const heroBanners = getHeroBanners(16);
  const dailySnapshot = getDailyUpdatesSnapshot();

  const summaryParts = [
    `Master DB (${dbStats.total.toLocaleString()} titles · 1980–2026)`,
    'IMDb Verified',
    'All Scrapers Connected',
  ];

  const payload: MoviesHomeResponse = {
    sections: finalSections,
    activeSourceSummary: summaryParts.join(' · '),
    usedFallbackOnly: false,
    tamilmvSyncedAt: dailySnapshot.syncedAt,
    heroBanners,
    databaseStats: dbStats,
    dailySyncedAt: dailySnapshot.syncedAt,
  };
  writeJsonFile(MOVIES_HOME_JSON_FILE, payload);
  return payload;
}

const MOVIES_HOME_CACHE_MAX_AGE_MS = 20 * 60 * 1000;

async function getMoviesHomePayload(forceRefresh = false): Promise<MoviesHomeResponse> {
  if (!forceRefresh) {
    const saved = readJsonFile<MoviesHomeResponse>(MOVIES_HOME_JSON_FILE);
    const savedAge = saved?.dailySyncedAt ? Date.now() - saved.dailySyncedAt : Infinity;
    const hasRedacted =
      saved?.sections?.slice(0, 3).some((s) =>
        s.movies.some((m) => /\[redacted\]/i.test(m.posterUrl || '') || /\[redacted\]/i.test(m.backgroundUrl || ''))
      ) || false;
    if (
      saved &&
      savedAge < MOVIES_HOME_CACHE_MAX_AGE_MS &&
      !hasRedacted &&
      Array.isArray(saved.sections) &&
      saved.sections.length > 0 &&
      (saved.databaseStats?.total || 0) >= 5000 &&
      !hasLegacyExternalSections(saved.sections) &&
      saved.sections.some((s) => s.id === 'db_daily_releases') &&
      saved.sections.some((s) => s.id === 'genre_action')
    ) {
      return saved;
    }
  }
  if (!forceRefresh && inFlightHomeBuild) {
    return inFlightHomeBuild;
  }
  const job = buildMoviesHomePayload(forceRefresh).finally(() => {
    if (inFlightHomeBuild === job) inFlightHomeBuild = null;
  });
  inFlightHomeBuild = job;
  return job;
}

export function registerMoviesRoutes(app: Express) {
  // Initialize 1980-2026 Master Database + Start Real-Time Daily Sync Scheduler
  ensureDatabaseInitialized();
  startRealtimeDailySyncScheduler();

  const clearRuntimeScraperCaches = () => {
    streamsMemoryCache.clear();
    writeJsonFile(TAMILMV_HOME_JSON_FILE, {});
    writeJsonFile(TOPIC_PAGES_JSON_FILE, {});
    writeJsonFile('movies-netmirror-cache.json', {});
    writeJsonFile(MOVIES_STREAMS_JSON_FILE, {});
    writeJsonFile(MOVIES_SERIES_JSON_FILE, {});
    writeJsonFile(MOVIES_SEARCH_JSON_FILE, {});
  };

  // Background warm-up after server boot settles so readiness probes stay fast.
  // Skip auto-probing mirrors if all mirror configurations have been intentionally reset.
  const bootWarmupTimer = setTimeout(() => {
    if (hasPersistedMirrorConfig()) {
      void refreshAllMirrors(false).catch(() => {});
    }
    void getMoviesHomePayload(false).catch(() => {});
  }, 10_000);
  bootWarmupTimer.unref?.();

  // Re-verify already-configured website domains periodically
  setInterval(() => {
    if (hasPersistedMirrorConfig()) {
      void refreshAllMirrors(false).catch(() => {});
    }
  }, 45 * 60 * 1000).unref();

  // 0. Active Domain / Mirror Auto-Discovery Status & On-Demand Refresh
  app.get('/api/movies/mirrors', async (req: Request, res: Response) => {
    const force = String(req.query.refresh || '') === '1';
    try {
      const mirrors = force ? await refreshAllMirrors(true) : getAllMirrorStatuses();
      res.json({ ok: true, mirrors });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to inspect movie source domains.'),
      });
    }
  });

  app.post('/api/movies/mirrors/refresh', async (req: Request, res: Response) => {
    try {
      const rawSource = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
      const targetSource = rawSource && isValidMirrorSource(rawSource) ? rawSource : undefined;
      if (rawSource && !targetSource) {
        res.status(400).json({ ok: false, error: 'Unknown movie scraper source.' });
        return;
      }
      const mirrors = await refreshAllMirrors(true, targetSource);
      res.json({ ok: true, mirrors });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to refresh movie source domains.'),
      });
    }
  });

  app.post('/api/movies/mirrors/configure', async (req: Request, res: Response) => {
    try {
      const rawSource = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
      if (!rawSource || !isValidMirrorSource(rawSource)) {
        res.status(400).json({ ok: false, error: 'Invalid scraper source name.' });
        return;
      }
      const shouldClear = req.body?.clear === true;
      const rawOrigin = typeof req.body?.origin === 'string' ? req.body.origin.trim() : '';
      if (shouldClear || !rawOrigin) {
        const mirrors = clearSingleMirror(rawSource, { persist: true });
        res.json({ ok: true, mirrors });
        return;
      }
      if (!isAllowedMirrorOrigin(rawSource, rawOrigin)) {
        res.status(400).json({
          ok: false,
          error: `Origin does not match valid HTTPS domain pattern for ${rawSource}.`,
        });
        return;
      }
      const saved = await recordDiscoveredMirror(rawSource, rawOrigin, 'manual', { persist: true });
      if (!saved) {
        res.status(400).json({
          ok: false,
          error: 'Could not verify domain DNS or external HTTPS origin.',
        });
        return;
      }
      res.json({ ok: true, savedOrigin: saved, mirrors: getAllMirrorStatuses() });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to update scraper mirror configuration.'),
      });
    }
  });

  app.post('/api/movies/mirrors/reset', (_req: Request, res: Response) => {
    try {
      const mirrors = resetAllMirrors({ persist: true });
      clearRuntimeScraperCaches();
      res.json({ ok: true, mirrors });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to reset mirror configuration.'),
      });
    }
  });

  // Per-source cooldown tracker so a 429 from one site never stalls the other parallel harvesters
  const indexerSourceCooldownUntil = new Map<DirectIndexSourceKey, number>();
  const isSourceCoolingDown = (src: DirectIndexSourceKey): boolean =>
    (indexerSourceCooldownUntil.get(src) || 0) > Date.now();
  const markSourceCooldown = (src: DirectIndexSourceKey, ms = 60_000): void => {
    indexerSourceCooldownUntil.set(src, Date.now() + ms);
  };

  const seriesEpisodesToIndexStreams = (
    epRes: SeriesEpisodesResponse | null,
    expectedSource: 'moviesda' | 'isaidub',
    fallbackSeriesUrl?: string
  ): MovieStreamOption[] => {
    if (!epRes || !Array.isArray(epRes.episodes) || epRes.episodes.length === 0) return [];
    const out: MovieStreamOption[] = [];
    const seen = new Set<string>();
    const defaultAddon = expectedSource === 'moviesda' ? 'Moviesda Direct' : 'isaiDub Direct';
    const defaultProvider =
      expectedSource === 'moviesda' ? 'Moviesda · Direct' : 'isaiDub · Tamil Dubbed Series';

    for (const ep of epRes.episodes) {
      const st = ep.stream;
      if (!st) continue;
      // Never persist torrent/magnet episode links
      if (st.infoHash && st.infoHash.trim().length > 0) continue;
      const directUrl = st.directUrl?.trim() || undefined;
      const pendingResolveUrl = st.pendingResolveUrl?.trim() || undefined;
      const fallbackOpenUrl = st.fallbackOpenUrl?.trim() || fallbackSeriesUrl || undefined;
      const primaryUrl = pendingResolveUrl || directUrl || fallbackOpenUrl;
      if (!primaryUrl || primaryUrl.toLowerCase().startsWith('magnet:')) continue;
      if (seen.has(primaryUrl)) continue;
      seen.add(primaryUrl);

      const cleanStream: MovieStreamOption = {
        ...st,
        sourceAddon: st.sourceAddon?.trim() || defaultAddon,
        providerName: st.providerName?.trim() || defaultProvider,
        directUrl,
        pendingResolveUrl,
        fallbackOpenUrl,
        infoHash: undefined,
        fileIdx: undefined,
        directStreamToken: undefined,
      };
      const cat: CatalogCategoryCode = expectedSource === 'moviesda' ? 'ts' : 'ds';
      if (isDirectNonTorrentStreamAllowed(cleanStream, cat)) {
        out.push(cleanStream);
      }
    }
    return sanitizeStreamsForIndex(out, expectedSource === 'moviesda' ? 'ts' : 'ds');
  };

  // 0b. Persistent 5,043+ Movie Link Index Server (parallel multi-source direct harvesting, instant lookup, expiry refresh)
  const buildLinkIndexerCallbacks = (forumPages = 3) => ({
    harvestForums: async (): Promise<TopicIndexCandidate[]> => {
      const candidates: TopicIndexCandidate[] = [];
      const seenUrls = new Set<string>();
      const pushCand = (c: TopicIndexCandidate) => {
        if (!c.topicUrl || seenUrls.has(c.topicUrl)) return;
        seenUrls.add(c.topicUrl);
        candidates.push(c);
      };

      const safePages = Math.max(1, Math.min(Math.floor(forumPages), 20));

      const harvestTamilMv = async () => {
        if (isSourceCoolingDown('tamilmv')) return;
        const activeMirror = await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 3200 }).catch(() => null);
        const forumSpecs: Array<{ path: string; pages: number; allowSeries: boolean }> = [
          { path: '/index.php?/forums/forum/11-web-hd-itunes-hd-bluray/', pages: safePages, allowSeries: false },
          { path: '/index.php?/forums/forum/17-hollywood-movies-in-multi-audios/', pages: Math.min(safePages, 12), allowSeries: false },
          { path: '/index.php?/forums/forum/12-hd-rips-dvd-rips-br-rips/', pages: Math.min(safePages, 10), allowSeries: false },
          { path: '/index.php?/forums/forum/10-predvd-dvdscr-cam-tc/', pages: Math.min(safePages, 4), allowSeries: false },
        ];
        for (let i = 0; i < forumSpecs.length; i += 2) {
          const batch = forumSpecs.slice(i, i + 2);
          const batchResults = await Promise.allSettled(
            batch.map((spec) =>
              fetchTamilMvForumEntries(spec.path, spec.pages, spec.allowSeries, activeMirror)
            )
          );
          for (const r of batchResults) {
            if (r.status !== 'fulfilled') continue;
            for (const e of r.value.entries) {
              if (!isTamilMvTopicUrl(e.topicUrl)) continue;
              pushCand({
                source: '1TamilMV',
                topicId: e.topicId,
                topicUrl: e.topicUrl,
                rawTitle: e.rawTitle,
                cleanName: e.cleanName,
                year: e.year,
                isSeries: false,
                audioLanguages: e.audioLanguages,
                qualityBadge: e.qualityBadge,
              });
            }
          }
        }
        // Absorb cached 1TamilMV home bundle entries without hitting the network again
        const savedTmv = readJsonFile<TamilMvLiveBundle>(TAMILMV_HOME_JSON_FILE);
        for (const sec of savedTmv?.sections || []) {
          for (const m of sec.movies) {
            if (m.isSeries || !m.topicUrl || !isTamilMvTopicUrl(m.topicUrl)) continue;
            pushCand({
              source: '1TamilMV',
              topicId: m.id.startsWith('tmv:') ? m.id.slice(4) : undefined,
              topicUrl: m.topicUrl,
              rawTitle: m.description || m.name,
              cleanName: m.name,
              year: m.releaseYear,
              isSeries: false,
              qualityBadge: m.qualityBadge,
            });
          }
        }
      };

      const harvestTamilBlasters = async () => {
        if (isSourceCoolingDown('tamilblasters')) return;
        const bundle = await fetchTamilBlastersCatalogBundle(4).catch(() => null);
        for (const sec of bundle?.sections || []) {
          for (const m of sec.movies) {
            if (m.isSeries || !m.topicUrl || !isTamilBlastersRelatedUrl(m.topicUrl)) continue;
            pushCand({
              source: '1TamilBlasters',
              topicUrl: m.topicUrl,
              rawTitle: m.description || m.name,
              cleanName: m.name,
              year: m.releaseYear,
              isSeries: false,
              qualityBadge: m.qualityBadge,
            });
          }
        }
      };

      const harvestMoviesdaSeries = async () => {
        if (isSourceCoolingDown('moviesda')) return;
        const items = await fetchMoviesdaTamilWebSeriesCatalog({ maxPages: 6 }).catch(() => []);
        for (const item of items) {
          if (!item.url || !isMoviesdaRelatedUrl(item.url)) continue;
          pushCand({
            source: 'Moviesda',
            topicUrl: item.url,
            rawTitle: item.title,
            cleanName: item.title,
            year: item.year,
            isSeries: true,
          });
        }
      };

      const harvestIsaiDubSeries = async () => {
        if (isSourceCoolingDown('isaidub')) return;
        const items = await fetchIsaiDubTamilWebSeriesCatalog({ maxPages: 5 }).catch(() => []);
        for (const item of items) {
          if (!item.url || !isIsaiDubRelatedUrl(item.url)) continue;
          pushCand({
            source: 'isaiDub',
            topicUrl: item.url,
            rawTitle: item.title,
            cleanName: item.title,
            year: item.year,
            isSeries: true,
          });
        }
      };

      // Run all 4 bulk catalog harvesters IN PARALLEL across separate domains!
      await Promise.allSettled([
        harvestTamilMv(),
        harvestTamilBlasters(),
        harvestMoviesdaSeries(),
        harvestIsaiDubSeries(),
      ]);

      return candidates;
    },
    indexSingleMovie: async (rec: {
      i: string;
      n: string;
      y: number;
      c: CatalogCategoryCode;
      topicUrl?: string;
    }) => {
      const isSeries = rec.c === 'ts' || rec.c === 'ds';
      const yearStr = rec.y ? String(rec.y) : undefined;
      const existing = lookupIndexedMovieLink({ movieId: rec.i, title: rec.n, year: yearStr, isSeries });

      // If this title already has a locked 1080p <= 5GB stream and is not expired, skip immediately to next title
      if (
        existing.found &&
        !existing.isExpired &&
        existing.entry &&
        existing.entry.status === 'ready'
      ) {
        const lockedExisting = sanitizeStreamsForIndex(existing.entry.streams || [], rec.c);
        if (lockedExisting.length > 0) {
          return {
            streams: lockedExisting.slice(0, 1),
            topicUrl: existing.entry.topicUrl,
            topicId: existing.entry.topicId,
            sourceTopics: existing.entry.sourceTopics,
            source: existing.entry.source,
          };
        }
      }

      // ─── Route 1: Tamil Series -> Moviesda Direct Episodes (1080p <= 5GB only) ───
      if (rec.c === 'ts') {
        if (isSourceCoolingDown('moviesda')) {
          return { streams: [], rateLimited: true, error: 'Moviesda cooling down' };
        }
        try {
          const existingMdaUrl =
            existing.entry?.sourceTopics?.moviesda ||
            (rec.topicUrl && isMoviesdaRelatedUrl(rec.topicUrl) ? rec.topicUrl : undefined);
          let targetUrl = existingMdaUrl || '';
          let seriesId = rec.i.startsWith('mda:') ? rec.i : '';
          if (!targetUrl && !seriesId) {
            const matches = await searchMoviesdaTamilSeries(rec.n, yearStr).catch(() => []);
            if (matches.length > 0) {
              targetUrl = matches[0].url;
              seriesId = matches[0].id;
            }
          }
          if (!targetUrl && !seriesId) {
            return { streams: [], source: 'Moviesda', error: 'No Moviesda Tamil series match' };
          }
          const epRes = await fetchMoviesdaSeriesEpisodes({
            seriesId: seriesId || `mda:${normalizeMovieTitleForMatch(rec.n).replace(/\s+/g, '-')}`,
            url: targetUrl || undefined,
            title: rec.n,
            year: yearStr,
          }).catch(() => null);
          const streams = seriesEpisodesToIndexStreams(epRes, 'moviesda', targetUrl || undefined);
          return {
            streams,
            topicUrl: targetUrl || undefined,
            sourceTopics: targetUrl ? { moviesda: targetUrl } : undefined,
            source: 'Moviesda',
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/429|cooldown/i.test(msg)) {
            markSourceCooldown('moviesda');
            return { streams: [], rateLimited: true, error: 'Moviesda rate limited' };
          }
          return { streams: [], source: 'Moviesda', error: msg.slice(0, 120) };
        }
      }

      // ─── Route 2: Dubbed Series -> isaiDub Direct Episodes (1080p <= 5GB only) ───
      if (rec.c === 'ds') {
        if (isSourceCoolingDown('isaidub')) {
          return { streams: [], rateLimited: true, error: 'isaiDub cooling down' };
        }
        try {
          const existingIdbUrl =
            existing.entry?.sourceTopics?.isaidub ||
            (rec.topicUrl && isIsaiDubRelatedUrl(rec.topicUrl) ? rec.topicUrl : undefined);
          let targetUrl = existingIdbUrl || '';
          let seriesId = rec.i.startsWith('idb:') ? rec.i : '';
          if (!targetUrl && !seriesId) {
            const matches = await searchIsaiDubTamilSeries(rec.n, yearStr).catch(() => []);
            if (matches.length > 0) {
              targetUrl = matches[0].url;
              seriesId = matches[0].id;
            }
          }
          if (!targetUrl && !seriesId) {
            return { streams: [], source: 'isaiDub', error: 'No isaiDub dubbed series match' };
          }
          const epRes = await fetchIsaiDubSeriesEpisodes({
            seriesId: seriesId || `idb:${normalizeMovieTitleForMatch(rec.n).replace(/\s+/g, '-')}`,
            url: targetUrl || undefined,
            title: rec.n,
            year: yearStr,
          }).catch(() => null);
          const streams = seriesEpisodesToIndexStreams(epRes, 'isaidub', targetUrl || undefined);
          return {
            streams,
            topicUrl: targetUrl || undefined,
            sourceTopics: targetUrl ? { isaidub: targetUrl } : undefined,
            source: 'isaiDub',
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/429|cooldown/i.test(msg)) {
            markSourceCooldown('isaidub');
            return { streams: [], rateLimited: true, error: 'isaiDub rate limited' };
          }
          return { streams: [], source: 'isaiDub', error: msg.slice(0, 120) };
        }
      }

      // ─── Route 3: Movies (tm / dm) -> TWO-STAGE SIMPLIFIED FLOW ───
      // Stage 1 (First Try): 1TamilMV list/topic -> 1080p <= 5GB Direct button -> CyberLoom -> Continue -> MessyCloud -> Direct link (save 1 link & move next)
      // Stage 2 (Fallback): Only if Stage 1 yields 0 qualifying 1080p <= 5GB direct links -> Full search across 1TamilMV Search + 1TamilBlasters + NetMirror
      type MovieSourceTaskResult = {
        key: DirectIndexSourceKey;
        label: string;
        streams: MovieStreamOption[];
        topicUrl?: string;
        topicId?: string;
        rateLimited?: boolean;
        transientFailure?: boolean;
      };

      const rawKnownTmvTopic = sanitizeTrustedTamilMvUrl(
        existing.entry?.sourceTopics?.tamilmv || existing.entry?.topicUrl || rec.topicUrl || ''
      );
      let stage1TopicUrl = isTamilMvTopicUrl(rawKnownTmvTopic) ? rawKnownTmvTopic : '';
      let stage1TopicId = stage1TopicUrl
        ? existing.entry?.topicId || /\/forums\/topic\/(\d+)-/i.exec(stage1TopicUrl)?.[1]
        : undefined;
      let stage1TransientFailure = false;

      // Stage 1: If we already have a matched 1TamilMV topic from forum list harvest, unwrap its 1080p <= 5GB CyberLoom -> MessyCloud direct link FIRST
      if (stage1TopicId && isSourceCoolingDown('tamilmv')) {
        stage1TransientFailure = true;
      } else if (stage1TopicId) {
        const scrapedStage1 = await fetchTamilMvTopicStreamsAndPoster(stage1TopicId, stage1TopicUrl, false, {
          unwrapSingle1080pUnder5Gb: true,
          unwrapTimeoutMs: 18_000,
        }).catch(() => ({ streams: [] as MovieStreamOption[], transientFailure: true }));
        stage1TransientFailure = Boolean(scrapedStage1.transientFailure);

        const stage1Locked = sanitizeStreamsForIndex(
          scrapedStage1.streams.filter((st) => classifyStreamSource(st) === 'tamilmv'),
          rec.c
        );
        if (stage1Locked.length > 0) {
          return {
            streams: stage1Locked.slice(0, 1),
            topicUrl: stage1TopicUrl || undefined,
            topicId: stage1TopicId,
            sourceTopics: stage1TopicUrl ? { tamilmv: stage1TopicUrl } : undefined,
            source: '1TamilMV',
            rateLimited: false,
          };
        }
      }

      // Stage 2 (Fallback): Full search only when Stage 1 topic pattern had no 1080p <= 5GB MessyCloud direct link
      const runTamilMvSearchFallbackTask = async (): Promise<MovieSourceTaskResult> => {
        if (stage1TopicId) {
          // Already scraped known 1TamilMV topic in Stage 1 and found 0 direct 1080p <= 5GB links
          return {
            key: 'tamilmv',
            label: '1TamilMV',
            streams: [],
            topicUrl: stage1TopicUrl || undefined,
            topicId: stage1TopicId,
            transientFailure: stage1TransientFailure,
          };
        }
        if (isSourceCoolingDown('tamilmv')) {
          return { key: 'tamilmv', label: '1TamilMV', streams: [], rateLimited: true };
        }
        try {
          const normalizedQuery = normalizeMovieTitleForMatch(rec.n) || rec.n;
          const entries = await fetchTamilMvSearchEntries(normalizedQuery);
          let best: TamilMvParsedEntry | null = null;
          let bestScore = 0;
          for (const e of entries) {
            if (!isTamilMvTopicUrl(e.topicUrl)) continue;
            const score = scoreTamilMvTopicMatch(rec.n, yearStr, e.rawTitle, e.cleanName, e.year, false);
            if (score >= 680 && score > bestScore) {
              bestScore = score;
              best = e;
            }
          }
          if (!best) {
            return { key: 'tamilmv', label: '1TamilMV', streams: [] };
          }
          stage1TopicId = best.topicId;
          stage1TopicUrl = best.topicUrl;
          const scraped = await fetchTamilMvTopicStreamsAndPoster(best.topicId, best.topicUrl, false, {
            unwrapSingle1080pUnder5Gb: true,
            unwrapTimeoutMs: 18_000,
          }).catch(() => ({ streams: [] as MovieStreamOption[], transientFailure: true }));
          const lockedStreams = sanitizeStreamsForIndex(
            scraped.streams.filter((st) => classifyStreamSource(st) === 'tamilmv'),
            rec.c
          );
          return {
            key: 'tamilmv',
            label: '1TamilMV',
            streams: lockedStreams,
            topicUrl: best.topicUrl || undefined,
            topicId: best.topicId,
            transientFailure: Boolean(scraped.transientFailure),
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/429|cooldown/i.test(msg)) {
            markSourceCooldown('tamilmv');
            return { key: 'tamilmv', label: '1TamilMV', streams: [], rateLimited: true };
          }
          return { key: 'tamilmv', label: '1TamilMV', streams: [], transientFailure: true };
        }
      };

      const runTamilBlastersTask = async (): Promise<MovieSourceTaskResult> => {
        if (isSourceCoolingDown('tamilblasters')) {
          return { key: 'tamilblasters', label: '1TamilBlasters', streams: [], rateLimited: true };
        }
        try {
          const knownTbUrl =
            existing.entry?.sourceTopics?.tamilblasters ||
            (rec.topicUrl && isTamilBlastersRelatedUrl(rec.topicUrl) ? rec.topicUrl : '');
          const rawStreams = knownTbUrl
            ? await fetchTamilBlastersPageStreams(knownTbUrl).catch(() => [] as MovieStreamOption[])
            : await searchTamilBlastersDirectStreams(rec.n, yearStr, 1).catch(() => [] as MovieStreamOption[]);
          const lockedStreams = sanitizeStreamsForIndex(
            rawStreams.filter((st) => classifyStreamSource(st) === 'tamilblasters'),
            rec.c
          );
          const inferredTopic =
            knownTbUrl ||
            lockedStreams.find((s) => s.fallbackOpenUrl && isTamilBlastersRelatedUrl(s.fallbackOpenUrl))
              ?.fallbackOpenUrl ||
            undefined;
          return {
            key: 'tamilblasters',
            label: '1TamilBlasters',
            streams: lockedStreams,
            topicUrl: inferredTopic,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/429|cooldown/i.test(msg)) {
            markSourceCooldown('tamilblasters');
            return { key: 'tamilblasters', label: '1TamilBlasters', streams: [], rateLimited: true };
          }
          return { key: 'tamilblasters', label: '1TamilBlasters', streams: [] };
        }
      };

      const runNetMirrorTask = async (): Promise<MovieSourceTaskResult> => {
        if (isSourceCoolingDown('netmirror')) {
          return { key: 'netmirror', label: 'NetMirror', streams: [], rateLimited: true };
        }
        try {
          const rawStreams = await fetchNetMirrorStreamsForTarget({
            title: rec.n,
            year: yearStr,
            mediaType: 'movie',
          }).catch((err) => {
            const msg = err instanceof Error ? err.message : '';
            if (/403|429|cooldown/i.test(msg)) {
              markSourceCooldown('netmirror', 180_000);
            }
            return [] as MovieStreamOption[];
          });
          const lockedStreams = sanitizeStreamsForIndex(
            rawStreams.filter((st) => classifyStreamSource(st) === 'netmirror'),
            rec.c
          );
          const inferredTopic =
            lockedStreams.find((s) => s.fallbackOpenUrl && isNetMirrorRelatedUrl(s.fallbackOpenUrl))
              ?.fallbackOpenUrl || undefined;
          return {
            key: 'netmirror',
            label: 'NetMirror',
            streams: lockedStreams,
            topicUrl: inferredTopic,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          if (/403|429|cooldown/i.test(msg)) {
            markSourceCooldown('netmirror', 180_000);
            return { key: 'netmirror', label: 'NetMirror', streams: [], rateLimited: true };
          }
          return { key: 'netmirror', label: 'NetMirror', streams: [] };
        }
      };

      // Stage 2 Race: stop immediately as soon as ANY fallback search returns 1 valid 1080p <= 5GB link
      const winner = await new Promise<{
        winner: MovieSourceTaskResult | null;
        results: MovieSourceTaskResult[];
      }>((resolve) => {
        const tasks = [runTamilMvSearchFallbackTask(), runTamilBlastersTask(), runNetMirrorTask()];
        const results: MovieSourceTaskResult[] = [];
        let settledCount = 0;
        let resolvedWinner = false;

        for (const p of tasks) {
          p.then(
            (res) => {
              results.push(res);
              settledCount++;
              if (!resolvedWinner && res.streams.length > 0) {
                resolvedWinner = true;
                resolve({ winner: res, results });
                return;
              }
              if (!resolvedWinner && settledCount >= tasks.length) {
                resolve({ winner: null, results });
              }
            },
            () => {
              settledCount++;
              if (!resolvedWinner && settledCount >= tasks.length) {
                resolve({ winner: null, results });
              }
            }
          );
        }
      });

      if (winner.winner) {
        const w = winner.winner;
        const sourceTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
        if (w.topicUrl) sourceTopics[w.key] = w.topicUrl;
        return {
          streams: w.streams.slice(0, 1),
          topicUrl: w.topicUrl,
          topicId: w.topicId,
          sourceTopics: Object.keys(sourceTopics).length > 0 ? sourceTopics : undefined,
          source: w.label,
          rateLimited: false,
        };
      }

      const tmv = winner.results.find((r) => r.key === 'tamilmv');
      const tb = winner.results.find((r) => r.key === 'tamilblasters');
      const nm = winner.results.find((r) => r.key === 'netmirror');
      const allRateLimited = Boolean(tmv?.rateLimited) && Boolean(tb?.rateLimited);

      const sourceTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
      if (tmv?.topicUrl) sourceTopics.tamilmv = tmv.topicUrl;
      if (tb?.topicUrl) sourceTopics.tamilblasters = tb.topicUrl;
      if (nm?.topicUrl) sourceTopics.netmirror = nm.topicUrl;

      const primaryTopic = tmv?.topicUrl || nm?.topicUrl || tb?.topicUrl || undefined;
      return {
        streams: [],
        topicUrl: primaryTopic,
        topicId: tmv?.topicId,
        sourceTopics: Object.keys(sourceTopics).length > 0 ? sourceTopics : undefined,
        source: tmv?.topicUrl ? '1TamilMV' : tb?.topicUrl ? '1TamilBlasters' : '1TamilMV',
        rateLimited: allRateLimited,
        transientFailure: Boolean(tmv?.transientFailure) || stage1TransientFailure || undefined,
        error: 'No 1080p <= 5GB direct link found',
      };
    },
  });

  app.get('/api/movies/link-index/stats', (_req: Request, res: Response) => {
    res.json({ ok: true, stats: getLinkIndexStats() });
  });

  app.get('/api/movies/link-index/lookup', (req: Request, res: Response) => {
    const movieId = String(req.query.id || req.query.movieId || '').trim();
    const imdbId = String(req.query.imdbId || '').trim();
    const title = String(req.query.title || '').trim();
    const year = String(req.query.year || '').trim() || undefined;
    const isSeries = String(req.query.type || '').trim().toLowerCase() === 'series';

    const hit = lookupIndexedMovieLink({ movieId, imdbId, title, year, isSeries });
    res.json({ ok: true, ...hit });
  });

  app.post('/api/movies/link-index/start', async (req: Request, res: Response) => {
    try {
      const rawMode = String(req.body?.mode || 'both').trim();
      const mode = (['forums', 'search', 'both'].includes(rawMode) ? rawMode : 'both') as
        | 'forums'
        | 'search'
        | 'both';
      const maxMovies = Number.isFinite(Number(req.body?.maxMovies))
        ? Number(req.body.maxMovies)
        : 40;
      const delayMs = Number.isFinite(Number(req.body?.delayMs))
        ? Number(req.body.delayMs)
        : 400;
      const concurrency = Number.isFinite(Number(req.body?.concurrency))
        ? Number(req.body.concurrency)
        : 4;
      const yearFrom = Number.isFinite(Number(req.body?.yearFrom))
        ? Number(req.body.yearFrom)
        : 1980;
      const forumPages = Number.isFinite(Number(req.body?.forumPages))
        ? Number(req.body.forumPages)
        : 3;
      const moviesOnly = Boolean(req.body?.moviesOnly);
      const enrichExisting = Boolean(req.body?.enrichExisting);
      const rawCats = Array.isArray(req.body?.categories) ? req.body.categories : [];
      const categories = rawCats.filter((c: unknown): c is CatalogCategoryCode =>
        c === 'tm' || c === 'dm' || c === 'ts' || c === 'ds'
      );
      const includeExpired = req.body?.includeExpired !== false;
      const retryNotFound = Boolean(req.body?.retryNotFound);
      const retryNoDirect = Boolean(req.body?.retryNoDirect);

      const stats = await startBackgroundLinkIndexer(
        {
          mode,
          maxMovies,
          delayMs,
          concurrency,
          yearFrom,
          includeExpired,
          retryNotFound,
          retryNoDirect,
          moviesOnly,
          categories: categories.length > 0 ? categories : undefined,
          enrichExisting,
          forumPages,
        },
        buildLinkIndexerCallbacks(forumPages)
      );
      res.json({ ok: true, stats });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to start link indexer.'),
      });
    }
  });

  app.post('/api/movies/link-index/pause', (_req: Request, res: Response) => {
    res.json({ ok: true, stats: pauseBackgroundLinkIndexer() });
  });

  app.post('/api/movies/link-index/expire', (req: Request, res: Response) => {
    const movieId = String(req.body?.movieId || req.body?.id || '').trim();
    const title = String(req.body?.title || '').trim();
    const year = String(req.body?.year || '').trim() || undefined;
    const reason = String(req.body?.reason || 'Marked expired by client').trim();
    if (!movieId && !title) {
      res.status(400).json({ ok: false, error: 'movieId or title is required.' });
      return;
    }
    const updated = markIndexedMovieLinkExpired({ movieId, title, year }, reason);
    res.json({ ok: true, updated: Boolean(updated), entry: updated });
  });

  const refreshMovieById = async (movieId: string) => {
    const dbRec = getMasterRecordById(movieId);
    if (!dbRec) return null;
    markIndexedMovieLinkExpired(movieId, 'Single-movie refresh');
    const category: CatalogCategoryCode = dbRec.isSeries
      ? dbRec.isDubbed
        ? 'ds'
        : 'ts'
      : dbRec.isDubbed
      ? 'dm'
      : 'tm';
    const result = await buildLinkIndexerCallbacks().indexSingleMovie({
      i: dbRec.id,
      n: dbRec.name,
      y: Number(dbRec.releaseYear) || 0,
      c: category,
      topicUrl: dbRec.topicUrl,
    });
    if (result.streams.length > 0 || result.topicUrl || result.sourceTopics) {
      return upsertIndexedMovieLink({
        movieId: dbRec.id,
        imdbId: dbRec.imdbId,
        title: dbRec.name,
        year: dbRec.releaseYear,
        isSeries: Boolean(dbRec.isSeries),
        category,
        topicUrl: result.topicUrl,
        topicId: result.topicId,
        sourceTopics: result.sourceTopics,
        source: result.source || '1TamilMV',
        streams: result.streams,
        matchScore: 1000,
      });
    }
    return null;
  };

  app.post('/api/movies/link-index/refresh-one', async (req: Request, res: Response) => {
    const movieId = String(req.body?.movieId || req.body?.id || '').trim();
    if (!movieId) {
      res.status(400).json({ ok: false, error: 'movieId is required.' });
      return;
    }
    const dbRec = getMasterRecordById(movieId);
    if (!dbRec) {
      res.status(404).json({ ok: false, error: 'Movie not found in catalog.' });
      return;
    }
    try {
      const entry = await refreshMovieById(movieId);
      if (entry) {
        res.json({ ok: true, entry });
        return;
      }
      res.json({ ok: false, error: 'No fresh links found for this movie.', entry: null });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to refresh movie link.'),
      });
    }
  });

  app.get('/api/movies/link-index/export', (req: Request, res: Response) => {
    const limit = Number.isFinite(Number(req.query.limit)) ? Number(req.query.limit) : 500;
    res.json({ ok: true, ...exportLinkIndexSnapshot(limit) });
  });

  // 0a. Full 1980-2026 Master Database Query Endpoint (Tamil Movies, Web Series, Dubbed Movies, Dubbed Series)
  app.get('/api/movies/database', (req: Request, res: Response) => {
    const rawCat = String(req.query.category || 'all').trim();
    const category = (
      ['all', 'tamil_movie', 'tamil_series', 'dubbed_movie', 'dubbed_series', 'daily'].includes(
        rawCat
      )
        ? rawCat
        : 'all'
    ) as 'all' | 'tamil_movie' | 'tamil_series' | 'dubbed_movie' | 'dubbed_series' | 'daily';

    const rawDecade = String(req.query.decade || 'all').trim();
    const decade = (
      ['all', '2020s', '2010s', '2000s', '1990s', '1980s'].includes(rawDecade) ? rawDecade : 'all'
    ) as 'all' | '2020s' | '2010s' | '2000s' | '1990s' | '1980s';

    const rawSort = String(req.query.sort || 'latest').trim();
    const sort = (
      ['latest', 'year_desc', 'year_asc', 'rating', 'az'].includes(rawSort) ? rawSort : 'latest'
    ) as 'latest' | 'year_desc' | 'year_asc' | 'rating' | 'az';

    const yearFromNum = req.query.yearFrom ? Number(req.query.yearFrom) : undefined;
    const yearToNum = req.query.yearTo ? Number(req.query.yearTo) : undefined;
    const minRatingNum = req.query.minRating ? Number(req.query.minRating) : undefined;
    const pageNum = req.query.page ? Number(req.query.page) : 1;
    const limitNum = req.query.limit ? Number(req.query.limit) : 48;

    const result = queryMasterDatabase({
      category,
      decade,
      yearFrom: Number.isFinite(yearFromNum) ? yearFromNum : undefined,
      yearTo: Number.isFinite(yearToNum) ? yearToNum : undefined,
      genre: req.query.genre ? String(req.query.genre) : undefined,
      minRating: Number.isFinite(minRatingNum) ? minRatingNum : undefined,
      sort,
      q: req.query.q ? String(req.query.q) : undefined,
      page: Number.isFinite(pageNum) ? pageNum : 1,
      limit: Number.isFinite(limitNum) ? limitNum : 48,
    });
    res.json(result);
  });

  const runFullLibrarySyncPass = async () => {
    await withSoftTimeout(refreshAllMirrors(false).catch(() => []), 4000, []);
    const [dailyPayload, scraperAdded] = await Promise.all([
      syncDailyReleasesRealtime(true),
      withSoftTimeout(syncLiveScrapersIntoMasterDb(true).catch(() => 0), 9000, 0),
    ]);
    await withSoftTimeout(repairMissingPostersBatch(20).catch(() => 0), 4000, 0);
    persistDynamicDbRecords();
    const homePayload = await buildMoviesHomePayload(false, true);
    const refreshedDaily = getDailyUpdatesSnapshot((dailyPayload.newlyAddedCount || 0) + scraperAdded);
    return {
      ...refreshedDaily,
      stats: homePayload.databaseStats || getDatabaseStats(),
      sections: homePayload.sections,
      heroBanners: homePayload.heroBanners,
    };
  };

  // 0b. Real-Time Daily Releases Feed & Banners Endpoint
  app.get('/api/movies/daily-updates', async (req: Request, res: Response) => {
    const force = String(req.query.refresh || '') === '1';
    try {
      const payload = force
        ? await runFullLibrarySyncPass()
        : getDailyUpdatesSnapshot(0);
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Unable to fetch daily updates.'),
      });
    }
  });

  app.post('/api/movies/sync-daily', async (_req: Request, res: Response) => {
    try {
      const payload = await runFullLibrarySyncPass();
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Unable to sync daily releases.'),
      });
    }
  });

  // 0. Live Scraper Ingestion Sync into our Master 1980-2026 Database (never exposes third-party rows)
  app.get('/api/movies/tamilmv-latest', async (req: Request, res: Response) => {
    const forceRefresh = String(req.query.refresh || '') === '1';
    const sinceSignature = String(req.query.sinceSignature || '').trim();
    try {
      const bundle = await fetchLiveTamilMvBundle(forceRefresh || Boolean(sinceSignature));
      if (sinceSignature && bundle.signature === sinceSignature && !forceRefresh) {
        res.json({
          unchanged: true,
          signature: bundle.signature,
          syncedAt: bundle.syncedAt,
          mirrorUsed: bundle.mirrorUsed || undefined,
          tamil: [],
          hollywood: [],
          dubbed: [],
          sections: [],
        });
        return;
      }
      for (const sec of bundle.sections) {
        const fallbackCat = sec.id === 'tmv_dubbed' || sec.id === 'tmv_hollywood' ? 'dm' : 'tm';
        ingestLiveCatalogItems(sec.movies, fallbackCat);
      }
      persistDynamicDbRecords();
      const dbSections = getStructuredDatabaseHomeSections();
      const dailySec = dbSections.find((s) => s.id === 'db_daily_releases');
      const savedHome = readJsonFile<MoviesHomeResponse>(MOVIES_HOME_JSON_FILE);
      if (savedHome && Array.isArray(savedHome.sections) && dailySec) {
        const cleaned = savedHome.sections.filter(
          (s) => s.id !== 'db_daily_releases' && !hasLegacyExternalSections([s])
        );
        writeJsonFile(MOVIES_HOME_JSON_FILE, {
          ...savedHome,
          sections: [dailySec, ...cleaned],
          databaseStats: getDatabaseStats(),
          tamilmvSignature: bundle.signature,
          tamilmvSyncedAt: bundle.syncedAt,
        });
      }
      res.json({
        tamil: [],
        hollywood: [],
        dubbed: [],
        sections: dailySec ? [dailySec] : [],
        signature: bundle.signature,
        syncedAt: bundle.syncedAt,
        mirrorUsed: bundle.mirrorUsed || undefined,
      });
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Unable to sync daily scraper updates into database.'),
      });
    }
  });

  // 1. Home Catalogs: 100% Unified 5,000+ Master Database (1980–2026) with Categories, Genres & IMDb
  app.get('/api/movies/home', async (req: Request, res: Response) => {
    const forceRefresh = String(req.query.refresh || '') === '1';
    try {
      const payload = await getMoviesHomePayload(forceRefresh);
      res.json(payload);
    } catch (err) {
      const statusCode =
        err instanceof Error && err.message.includes('right now') ? 503 : 500;
      res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Failed to load movies catalog.',
      });
    }
  });

  // 2. Unified Master Database Search across all 5,000+ movies & web series (1980–2026)
  app.get('/api/movies/search', async (req: Request, res: Response) => {
    const query = String(req.query.q || '').trim();
    const forceRefresh = String(req.query.refresh || '') === '1';
    if (!query) {
      res.json({ metas: [] });
      return;
    }
    const qLower = query.toLowerCase();
    const searchKey = `${qLower.replace(/\s+/g, ' ')}::master_db_v2`;
    if (!forceRefresh) {
      const savedSearch = readJsonRecordEntry<{ metas: MovieCatalogItem[]; fetchedAt: number }>(
        MOVIES_SEARCH_JSON_FILE,
        searchKey
      );
      if (savedSearch && Array.isArray(savedSearch.metas)) {
        res.json({ metas: savedSearch.metas, fetchedAt: savedSearch.fetchedAt });
        return;
      }
    }

    const dbMatches = searchMasterDatabase(query, 150);
    const seen = new Map<string, MovieCatalogItem>();
    for (const item of dbMatches) {
      const key = item.imdbId || item.id;
      if (!seen.has(key)) seen.set(key, item);
    }

    const ranked = Array.from(seen.values());
    const fetchedAt = Date.now();
    if (ranked.length > 0) {
      writeJsonRecordEntry(
        MOVIES_SEARCH_JSON_FILE,
        searchKey,
        { metas: ranked, fetchedAt },
        50
      );
    }
    res.json({ metas: ranked, fetchedAt });
  });

  // 3. Movie Trailers & Teasers Integration (YouTube InnerTube + Cinemeta)
  app.get('/api/movies/trailer', handleGetMovieTrailers);
  app.get('/api/movies/trailer-stream', handleGetMovieTrailerStream);

  // 4. Movie & Series Meta Enrichment (supports tt... IMDb IDs, Master DB records & title+year IMDb resolution)
  app.get('/api/movies/meta/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const imdbParam = String(req.query.imdbId || '').trim();
    const titleParam = String(req.query.title || '').trim();
    const yearParam = String(req.query.year || '').trim();
    const isSeriesReq = String(req.query.type || '').trim().toLowerCase() === 'series';

    let targetImdb = id.startsWith('tt') ? id : imdbParam.startsWith('tt') ? imdbParam : '';
    const dbRecord = getMasterRecordById(id) || (targetImdb ? getMasterRecordById(targetImdb) : null);

    if (!targetImdb && titleParam.length >= 2) {
      const sug = await resolveImdbFromSuggestion(titleParam, yearParam, isSeriesReq).catch(() => null);
      if (sug?.imdbId) targetImdb = sug.imdbId;
    }

    if (!targetImdb && !dbRecord) {
      res.json({ meta: null });
      return;
    }
    try {
      const enriched = targetImdb
        ? await enrichRecordWithImdb(targetImdb, isSeriesReq).catch(() => null)
        : null;

      const resolvedName = enriched?.n || dbRecord?.name || titleParam;
      const resolvedYear = dbRecord?.releaseYear || yearParam;

      const trailers = resolvedName
        ? await resolveTrailersForMovie({
            rawTitle: resolvedName,
            year: resolvedYear,
            imdbId: targetImdb || undefined,
            isSeries: isSeriesReq,
          }).catch(() => [])
        : [];

      res.json({
        meta: {
          id,
          imdbId: targetImdb || dbRecord?.imdbId,
          imdbUrl: targetImdb ? `https://www.imdb.com/title/${targetImdb}/` : dbRecord?.imdbUrl,
          name: resolvedName,
          posterUrl: enriched?.p || dbRecord?.posterUrl,
          backgroundUrl: enriched?.b || enriched?.p || dbRecord?.backgroundUrl || dbRecord?.posterUrl,
          releaseYear: resolvedYear,
          description: enriched?.d || dbRecord?.description,
          imdbRating: enriched?.r || dbRecord?.imdbRating,
          runtime: enriched?.rt || dbRecord?.runtime,
          genres:
            enriched?.g && enriched.g.length > 0
              ? enriched.g
              : dbRecord?.genres || [],
          trailers,
          primaryTrailerYtId: trailers[0]?.ytId || null,
        },
      });
    } catch {
      res.json({ meta: dbRecord || null });
    }
  });

  // 4. Multi-Source Streams: Connected directly to our 5,000+ Master Database!
  //    Auto-hydrates title/year/category from Master DB & invokes 1TamilMV, 1TamilBlasters,
  //    NetMirror, Moviesda, isaiDub, TorrentsDB, Torrentio, MediaFusion & Comet simultaneously.
  app.get('/api/movies/streams/:id', async (req: Request, res: Response) => {
    const rawId = String(req.params.id || '').trim();
    const rawImdbHint = String(req.query.imdbId || '').trim();
    const imdbHint = /^tt\d{5,12}$/.test(rawImdbHint) ? rawImdbHint : undefined;
    const dbRecord =
      getMasterRecordById(rawId) || (imdbHint ? getMasterRecordById(imdbHint) : null);

    const rawTopicUrl = String(req.query.topicUrl || dbRecord?.topicUrl || '').trim();
    const topicUrl = sanitizeTrustedTamilMvUrl(rawTopicUrl);
    const tamilBlastersUrl = sanitizeTrustedTamilBlastersUrl(rawTopicUrl);
    const netMirrorUrl = isNetMirrorRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const moviesdaUrl = isMoviesdaRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const isaiDubUrl = isIsaiDubRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const kuttyMoviesUrl = isKuttyMoviesRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    if (
      rawTopicUrl &&
      !topicUrl &&
      !tamilBlastersUrl &&
      !netMirrorUrl &&
      !moviesdaUrl &&
      !isaiDubUrl &&
      !kuttyMoviesUrl
    ) {
      res.status(400).json({ error: 'Invalid topicUrl parameter' });
      return;
    }
    let titleHint = String(req.query.title || dbRecord?.name || '').trim();
    let yearHint = String(req.query.year || dbRecord?.releaseYear || '').trim() || undefined;
    const catalogSourceHint = String(
      req.query.catalogSource || dbRecord?.catalogSource || ''
    ).trim();
    const tamilOnly = String(req.query.tamilOnly ?? '1') !== '0';
    const mediaType =
      String(req.query.type || '').trim().toLowerCase() === 'series' || dbRecord?.isSeries
        ? 'series'
        : 'movie';
    const seasonNum = Number(req.query.season);
    const episodeNum = Number(req.query.episode);
    const hasEpisodeSpec =
      mediaType === 'series' &&
      Number.isInteger(seasonNum) &&
      seasonNum > 0 &&
      Number.isInteger(episodeNum) &&
      episodeNum > 0;

    const forceRefresh = String(req.query.refresh || '') === '1';
    const streamsRecordKey = `${rawId}::${tamilOnly ? 'ta' : 'all'}::${
      hasEpisodeSpec ? `s${seasonNum}e${episodeNum}` : mediaType
    }::hybrid_v13`;

    // Check the persistent 5,043+ Movie Link Index Server first (survives restarts & avoids redundant searches!)
    const indexLookup =
      !hasEpisodeSpec
        ? lookupIndexedMovieLink({
            movieId: rawId,
            imdbId: imdbHint || dbRecord?.imdbId,
            title: titleHint,
            year: yearHint,
            isSeries: mediaType === 'series',
          })
        : { found: false, isExpired: false, entry: null };

    if (!forceRefresh) {
      if (
        !hasEpisodeSpec &&
        indexLookup.found &&
        !indexLookup.isExpired &&
        indexLookup.entry &&
        indexLookup.entry.status === 'ready' &&
        indexLookup.entry.streams.length > 0
      ) {
        const filteredIndexed = tamilOnly
          ? indexLookup.entry.streams.filter((s) => s.isTamilOrDual)
          : indexLookup.entry.streams;
        const rawServed = filteredIndexed.length > 0 ? filteredIndexed : indexLookup.entry.streams;
        const nowServeMs = Date.now();
        const served = rawServed.map((s) => {
          const rawDirect = typeof s.directUrl === 'string' ? s.directUrl.trim() : '';
          if (!/^https?:\/\//i.test(rawDirect)) {
            return s;
          }
          const expMs = s.directUrlExpiresAt ?? extractDirectUrlExpiryMs(rawDirect);
          if (expMs !== undefined && expMs <= nowServeMs + 60_000 && s.pendingResolveUrl) {
            return {
              ...s,
              directUrl: undefined,
              needsResolve: true,
            };
          }
          const session = registerDirectStreamSession({
            finalUrl: rawDirect,
            referer: s.sourceHops?.some((h) => h.includes('messycloud'))
              ? 'https://www.messycloud.ink/'
              : s.referer,
            userAgent: pickBrowserProfile().userAgent,
            filename: s.filename,
            needsRemux: Boolean(s.needsRemux),
          });
          return {
            ...s,
            directUrl: `/api/movies/direct-stream/${session.token}`,
            directStreamToken: session.token,
            needsResolve: false,
          };
        });
        setStreamsMemoryCache(streamsRecordKey, {
          streams: served,
          totalBeforeTamilFilter: indexLookup.entry.streams.length,
          fetchedAt: indexLookup.entry.verifiedAt,
        });
        res.json({
          streams: served,
          totalBeforeTamilFilter: indexLookup.entry.streams.length,
          fetchedAt: indexLookup.entry.verifiedAt,
          fromLinkIndex: true,
          indexSource: indexLookup.entry.source,
          topicUrl: indexLookup.entry.topicUrl,
        });
        return;
      }

      const memStreams = streamsMemoryCache.get(streamsRecordKey);
      if (memStreams && Date.now() - memStreams.fetchedAt < STREAMS_MEMORY_CACHE_TTL_MS && memStreams.streams.length > 0) {
        res.json({
          streams: memStreams.streams,
          totalBeforeTamilFilter: memStreams.totalBeforeTamilFilter,
          fetchedAt: memStreams.fetchedAt,
        });
        return;
      }
      const savedStreams = readJsonRecordEntry<{
        streams: MovieStreamOption[];
        totalBeforeTamilFilter: number;
        fetchedAt: number;
      }>(MOVIES_STREAMS_JSON_FILE, streamsRecordKey);
      if (savedStreams && Array.isArray(savedStreams.streams) && savedStreams.streams.length > 0) {
        setStreamsMemoryCache(streamsRecordKey, savedStreams);
        res.json({
          streams: savedStreams.streams,
          totalBeforeTamilFilter: savedStreams.totalBeforeTamilFilter,
          fetchedAt: savedStreams.fetchedAt,
        });
        return;
      }
    }

    const initialImdbId = /^tt\d{5,12}$/.test(rawId)
      ? rawId
      : imdbHint || (dbRecord?.imdbId && /^tt\d{5,12}$/.test(dbRecord.imdbId) ? dbRecord.imdbId : undefined);
    let resolvedImdbId = initialImdbId;
    const isSeriesRequest =
      mediaType === 'series' ||
      hasEpisodeSpec ||
      Boolean(dbRecord?.isSeries) ||
      rawId.startsWith('idb:') ||
      rawId.startsWith('mda:');
    const indexedTopicUrl =
      indexLookup.found && indexLookup.entry?.topicUrl
        ? sanitizeTrustedTamilMvUrl(indexLookup.entry.topicUrl)
        : undefined;
    const effectiveTopicUrl = topicUrl || indexedTopicUrl;
    const dbTopicIdMatch = effectiveTopicUrl
      ? /\/forums\/topic\/(\d+)-/i.exec(effectiveTopicUrl)?.[1]
      : undefined;
    const primaryTopicId =
      rawId.startsWith('tmv:') && /^\d{1,12}$/.test(rawId.slice(4))
        ? rawId.slice(4)
        : dbTopicIdMatch || (indexLookup.found && !indexLookup.isExpired ? indexLookup.entry?.topicId : undefined);

    const queryStremioByImdb = (imdbId: string): Promise<MovieStreamOption[]> => {
      const stremioTarget = hasEpisodeSpec
        ? `${imdbId}:${seasonNum}:${episodeNum}`
        : imdbId;
      const encodedId = encodeURIComponent(stremioTarget);
      const streamPath = hasEpisodeSpec ? 'series' : 'movie';
      const endpoints = [
        { addon: 'TorrentsDB', url: `${TORRENTSDB_BASE}/stream/${streamPath}/${encodedId}.json` },
        { addon: 'Torrentio', url: `${TORRENTIO_BASE}/stream/${streamPath}/${encodedId}.json` },
        { addon: 'MediaFusion', url: `${MEDIAFUSION_BASE}/stream/${streamPath}/${encodedId}.json` },
        { addon: 'Comet', url: `${COMET_BASE}/stream/${streamPath}/${encodedId}.json` },
      ];
      return Promise.all(
        endpoints.map((ep) =>
          withSoftTimeout(
            fetchJsonWithTimeout<{ streams?: RawStremioStream[] }>(ep.url, 3200, undefined, 0)
              .then((data) => parseStreams(data.streams, ep.addon))
              .catch(() => [] as MovieStreamOption[]),
            3400,
            [] as MovieStreamOption[]
          )
        )
      ).then((chunks) => chunks.flat());
    };

    const runTmvCrossSourceSearch = async (): Promise<{
      streams: MovieStreamOption[];
      imdbId?: string;
    }> => {
      if (titleHint.length < 2) return { streams: [] };
      try {
        const normalizedQuery = normalizeMovieTitleForMatch(titleHint) || titleHint;
        const savedTmvBundle = readJsonFile<TamilMvLiveBundle>(TAMILMV_HOME_JSON_FILE);
        const savedTmvCandidates: Array<{
          topicId: string;
          topicUrl?: string;
          rawTitle: string;
          cleanName: string;
          year?: string;
        }> = [];
        for (const sec of savedTmvBundle?.sections || []) {
          for (const m of sec.movies) {
            if (!m.id.startsWith('tmv:')) continue;
            const tid = m.id.slice(4);
            if (!/^\d{1,12}$/.test(tid) || tid === primaryTopicId) continue;
            savedTmvCandidates.push({
              topicId: tid,
              topicUrl: m.topicUrl,
              rawTitle: m.description || m.name,
              cleanName: m.name,
              year: m.releaseYear,
            });
          }
        }

        const liveEntries = await withSoftTimeout(
          fetchTamilMvSearchEntries(normalizedQuery).catch(() => []),
          3000,
          []
        );
        const combinedTmvCandidates = [
          ...liveEntries.map((e) => ({
            topicId: e.topicId,
            topicUrl: e.topicUrl,
            rawTitle: e.rawTitle,
            cleanName: e.cleanName,
            year: e.year,
          })),
          ...savedTmvCandidates,
        ];

        const scoredMap = new Map<
          string,
          { topicId: string; topicUrl?: string; score: number }
        >();
        for (const cand of combinedTmvCandidates) {
          if (cand.topicId === primaryTopicId) continue;
          let score = scoreTamilMvTopicMatch(
            titleHint,
            yearHint,
            cand.rawTitle,
            cand.cleanName,
            cand.year,
            isSeriesRequest
          );
          if (score >= 680) {
            if (/\b(1080p|web[\s._-]*dl|hdrip)\b/i.test(cand.rawTitle)) {
              score += 120;
            }
            const prev = scoredMap.get(cand.topicId);
            if (!prev || score > prev.score) {
              scoredMap.set(cand.topicId, {
                topicId: cand.topicId,
                topicUrl: cand.topicUrl,
                score,
              });
            }
          }
        }

        const topMatches = Array.from(scoredMap.values())
          .sort((a, b) => b.score - a.score)
          .slice(0, 2);

        if (topMatches.length === 0) return { streams: [] };
        const extraScraped = await Promise.all(
          topMatches.map((m) =>
            withSoftTimeout(
              fetchTamilMvTopicStreamsAndPoster(m.topicId, m.topicUrl, false, {
                skipPreResolve: true,
              }).catch(() => ({
                streams: [] as MovieStreamOption[],
                imdbId: undefined,
              })),
              3600,
              { streams: [] as MovieStreamOption[], imdbId: undefined }
            )
          )
        );
        const outStreams: MovieStreamOption[] = [];
        let foundImdb: string | undefined;
        for (const resItem of extraScraped) {
          if (resItem.streams.length > 0) outStreams.push(...resItem.streams);
          if (!foundImdb && resItem.imdbId) foundImdb = resItem.imdbId;
        }
        return { streams: outStreams, imdbId: foundImdb };
      } catch {
        return { streams: [] };
      }
    };

    const netMirrorDetailPathHint =
      rawId.startsWith('nm:')
        ? rawId.slice(3).trim()
        : netMirrorUrl
        ? (() => {
            try {
              return new URL(netMirrorUrl).searchParams.get('dp') || undefined;
            } catch {
              return undefined;
            }
          })()
        : undefined;

    const earlyIsaiDubEligible =
      (titleHint.length >= 2 || rawId.startsWith('idb:') || Boolean(isaiDubUrl)) &&
      isEligibleForIsaiDub({
        isSeries: isSeriesRequest,
        movieId: rawId,
        catalogSource: catalogSourceHint,
        title: titleHint,
      });

    const runIsaiDubSearch = (effectiveTitle: string, effectiveYear?: string): Promise<MovieStreamOption[]> =>
      withSoftTimeout(
        searchIsaiDubDirectLinks({
          title: effectiveTitle,
          year: effectiveYear,
          isSeries: isSeriesRequest,
          season: hasEpisodeSpec ? seasonNum : undefined,
          episode: hasEpisodeSpec ? episodeNum : undefined,
          maxResults: 12,
          timeoutMs: 4200,
          skipCache: forceRefresh,
        })
          .then((items) =>
            items
              .filter((cand) => (isSeriesRequest ? true : !cand.isSeries))
              .map((cand, idx): MovieStreamOption => {
                const qualityLabel = cand.qualityLabel || 'HD';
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
                const defaultBoost =
                  qualityLabel === '1080p'
                    ? 180
                    : qualityLabel === '720p'
                    ? 120
                    : qualityLabel === 'HD'
                    ? 80
                    : 40;
                const dlIdMatch = /\/download\/page\/(\d+)/i.exec(cand.downloadPageUrl)?.[1] || String(idx);
                return {
                  id: `isaidub_direct_${dlIdMatch}`,
                  title: cand.title,
                  displayTitle: cand.title,
                  sourceAddon: 'isaiDub Direct',
                  providerName: isSeriesRequest
                    ? 'isaiDub · Tamil Dubbed Fallback'
                    : 'isaiDub · Dubbed Fallback',
                  qualityLabel,
                  qualityRank,
                  audioLabel: isSeriesRequest ? 'Tamil Dubbed' : 'Tamil',
                  audioLanguages: ['Tamil'],
                  isTamilOrDual: true,
                  isPureTamil: true,
                  isMultiAudio: false,
                  sizeLabel: cand.sizeLabel,
                  seeders: 95,
                  pendingResolveUrl: cand.downloadPageUrl,
                  needsResolve: true,
                  isGoogleDrive: false,
                  isMultiHopAdLink: false,
                  fallbackOpenUrl: cand.downloadPageUrl,
                  filename: `${cand.title}.mp4`,
                  referer: cand.sourcePageUrl,
                  sourcesTrackers: [],
                  fastPlayScore: 5400 + defaultBoost,
                };
              })
          )
          .catch(() => [] as MovieStreamOption[]),
        4500,
        [] as MovieStreamOption[]
      );

    // Launch ALL independent sources concurrently at t = 0 instead of serializing them!
    const tmvPrimaryPromise = primaryTopicId
      ? withSoftTimeout(
          fetchTamilMvTopicStreamsAndPoster(primaryTopicId, effectiveTopicUrl, forceRefresh).catch(() => ({
            streams: [] as MovieStreamOption[],
            imdbId: undefined,
          })),
          5000,
          { streams: [] as MovieStreamOption[], imdbId: undefined }
        )
      : Promise.resolve({ streams: [] as MovieStreamOption[], imdbId: undefined });

    const tmvCrossEarlyPromise =
      titleHint.length >= 2
        ? withSoftTimeout(runTmvCrossSourceSearch(), 4500, { streams: [] as MovieStreamOption[], imdbId: undefined })
        : Promise.resolve(null);

    const netMirrorPromise: Promise<MovieStreamOption[]> =
      titleHint.length >= 2 || Boolean(netMirrorDetailPathHint)
        ? withSoftTimeout(
            fetchNetMirrorStreamsForTarget({
              title: titleHint,
              year: yearHint,
              mediaType: isSeriesRequest ? 'series' : 'movie',
              season: hasEpisodeSpec ? seasonNum : 1,
              episode: hasEpisodeSpec ? episodeNum : 1,
              detailPathHint: netMirrorDetailPathHint,
              skipCache: forceRefresh,
            }).catch(() => [] as MovieStreamOption[]),
            6200,
            [] as MovieStreamOption[]
          )
        : Promise.resolve([]);

    const stremioEarlyPromise: Promise<MovieStreamOption[]> =
      initialImdbId ? queryStremioByImdb(initialImdbId) : Promise.resolve([]);

    const cinemetaEarlyPromise =
      initialImdbId
        ? withSoftTimeout(
            fetchJsonWithTimeout<{
              meta?: {
                name?: string;
                releaseInfo?: string;
                year?: string | number;
                language?: string;
                country?: string;
              };
            }>(
              `${CINEMETA_BASE}/meta/${isSeriesRequest ? 'series' : 'movie'}/${encodeURIComponent(initialImdbId)}.json`,
              2200,
              undefined,
              0
            ).catch(() => null),
            2400,
            null
          )
        : Promise.resolve(null);

    const lookupImdbEarlyPromise =
      !initialImdbId && titleHint.length >= 2
        ? withSoftTimeout(
            lookupPosterMetaByTitle(titleHint, yearHint, mediaType).catch(() => null),
            2400,
            null
          )
        : Promise.resolve(null);

    const mdaMovieEarlyPromise: Promise<MovieStreamOption[]> =
      !isSeriesRequest &&
      !rawId.startsWith('idb:') &&
      !isaiDubUrl &&
      titleHint.length >= 2 &&
      !dbRecord?.isDubbed &&
      !/\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|dubbed|isaidub)\b/i.test(
        catalogSourceHint
      )
        ? withSoftTimeout(
            searchMoviesdaDirectMovies({
              title: titleHint,
              year: yearHint,
              maxResults: 6,
              timeoutMs: 6000,
              skipCache: forceRefresh,
            })
              .then((cands) =>
                cands.map((cand, idx): MovieStreamOption => {
                  const q = cand.qualityLabel || '720p';
                  const qRank = q === '4K' ? 500 : q === '1080p' ? 400 : q === '720p' ? 300 : 200;
                  const boost = q === '1080p' ? 180 : q === '720p' ? 120 : 60;
                  return {
                    id: `moviesda_movie_${idx}_${q.toLowerCase()}`,
                    title: cand.label,
                    displayTitle: cand.label,
                    sourceAddon: 'Moviesda Direct',
                    providerName: 'Moviesda · Direct MP4',
                    qualityLabel: q,
                    qualityRank: qRank,
                    audioLabel: 'Tamil',
                    audioLanguages: ['Tamil'],
                    isTamilOrDual: true,
                    isPureTamil: true,
                    isMultiAudio: false,
                    sizeLabel: cand.sizeLabel,
                    seeders: 96,
                    pendingResolveUrl: cand.downloadPageUrl,
                    needsResolve: true,
                    isGoogleDrive: false,
                    isMultiHopAdLink: false,
                    fallbackOpenUrl: cand.downloadPageUrl,
                    filename: cand.filename,
                    referer: cand.sourcePageUrl,
                    sourcesTrackers: [],
                    fastPlayScore: 5380 + boost,
                  };
                })
              )
              .catch(() => [] as MovieStreamOption[]),
            6400,
            [] as MovieStreamOption[]
          )
        : Promise.resolve([]);

    const mdaEpEarlyPromise: Promise<MovieStreamOption[]> =
      isSeriesRequest &&
      !rawId.startsWith('idb:') &&
      !isaiDubUrl &&
      !dbRecord?.isDubbed &&
      (rawId.startsWith('mda:') ||
        Boolean(moviesdaUrl) ||
        !/\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|dubbed|isaidub)\b/i.test(catalogSourceHint))
        ? withSoftTimeout(
            fetchMoviesdaSeriesEpisodes({
              seriesId: rawId,
              url: moviesdaUrl,
              title: titleHint,
              year: yearHint,
              skipCache: forceRefresh,
            })
              .then((resEp) => {
                if (!resEp?.episodes?.length) return [];
                if (hasEpisodeSpec) {
                  const match = resEp.episodes.find((e) => e.season === seasonNum && e.episode === episodeNum);
                  return match?.stream ? [match.stream] : [];
                }
                return resEp.episodes
                  .filter((e) => e.season === (resEp.seasons?.[0] ?? 1))
                  .slice(0, 3)
                  .map((e) => e.stream)
                  .filter(Boolean);
              })
              .catch(() => [] as MovieStreamOption[]),
            4500,
            [] as MovieStreamOption[]
          )
        : Promise.resolve([]);

    const isaiDubEarlyPromise: Promise<MovieStreamOption[]> = earlyIsaiDubEligible
      ? runIsaiDubSearch(titleHint, yearHint)
      : Promise.resolve([]);

    const kuttyMoviesEarlyPromise: Promise<MovieStreamOption[]> =
      !isSeriesRequest && (titleHint.length >= 2 || Boolean(kuttyMoviesUrl))
        ? withSoftTimeout(
            searchKuttyMoviesDirectMovies({
              title: titleHint,
              year: yearHint,
              moviePageUrl: kuttyMoviesUrl,
              maxResults: 6,
              timeoutMs: 6000,
              skipCache: forceRefresh,
            })
              .then((cands) =>
                cands.map((cand, idx): MovieStreamOption => {
                  const q = cand.qualityLabel || '720p';
                  const qRank = q === '4K' ? 500 : q === '1080p' ? 400 : q === '720p' ? 300 : 200;
                  const boost = q === '1080p' ? 180 : q === '720p' ? 120 : 60;
                  return {
                    id: `kuttymovies_direct_${idx}_${q.toLowerCase()}`,
                    title: cand.title,
                    displayTitle: cand.title,
                    sourceAddon: 'KuttyMovies Direct',
                    providerName: 'KuttyMovies · Direct MP4',
                    qualityLabel: q,
                    qualityRank: qRank,
                    audioLabel: dbRecord?.isDubbed ? 'Tamil Dubbed' : 'Tamil',
                    audioLanguages: ['Tamil'],
                    isTamilOrDual: true,
                    isPureTamil: true,
                    isMultiAudio: false,
                    sizeLabel: cand.sizeLabel,
                    seeders: 96,
                    pendingResolveUrl: cand.downloadPageUrl,
                    needsResolve: true,
                    isGoogleDrive: false,
                    isMultiHopAdLink: false,
                    fallbackOpenUrl: cand.downloadPageUrl,
                    filename: cand.filename,
                    referer: cand.sourcePageUrl,
                    sourcesTrackers: [],
                    fastPlayScore: 5390 + boost,
                  };
                })
              )
              .catch(() => [] as MovieStreamOption[]),
            6400,
            [] as MovieStreamOption[]
          )
        : Promise.resolve([]);

    const tamilBlastersPromise: Promise<MovieStreamOption[]> = tamilBlastersUrl
      ? withSoftTimeout(
          fetchTamilBlastersPageStreams(tamilBlastersUrl).catch(() => [] as MovieStreamOption[]),
          4500,
          [] as MovieStreamOption[]
        )
      : titleHint.length >= 2
      ? withSoftTimeout(
          searchTamilBlastersDirectStreams(titleHint, yearHint, 2).catch(() => [] as MovieStreamOption[]),
          4500,
          [] as MovieStreamOption[]
        )
      : Promise.resolve([]);

    const [
      tmvPrimaryRes,
      tmvCrossEarlyRes,
      tamilBlastersStreams,
      netMirrorStreams,
      stremioEarlyStreams,
      cinemetaEarlyRes,
      lookupImdbEarlyRes,
      mdaMovieStreams,
      mdaEpStreams,
      isaiDubEarlyStreams,
      kuttyMoviesStreams,
    ] = await Promise.all([
      tmvPrimaryPromise,
      tmvCrossEarlyPromise,
      tamilBlastersPromise,
      netMirrorPromise,
      stremioEarlyPromise,
      cinemetaEarlyPromise,
      lookupImdbEarlyPromise,
      mdaMovieEarlyPromise,
      mdaEpEarlyPromise,
      isaiDubEarlyPromise,
      kuttyMoviesEarlyPromise,
    ]);

    const tmvStreams: MovieStreamOption[] = [
      ...mdaMovieStreams,
      ...kuttyMoviesStreams,
      ...mdaEpStreams,
      ...tmvPrimaryRes.streams,
      ...tamilBlastersStreams,
    ];
    if (!resolvedImdbId && tmvPrimaryRes.imdbId) resolvedImdbId = tmvPrimaryRes.imdbId;
    if (tmvCrossEarlyRes) {
      if (tmvCrossEarlyRes.streams.length > 0) tmvStreams.push(...tmvCrossEarlyRes.streams);
      if (!resolvedImdbId && tmvCrossEarlyRes.imdbId) resolvedImdbId = tmvCrossEarlyRes.imdbId;
    }
    if (!resolvedImdbId && lookupImdbEarlyRes?.imdbId && /^tt\d{5,12}$/.test(lookupImdbEarlyRes.imdbId)) {
      resolvedImdbId = lookupImdbEarlyRes.imdbId;
    }

    let cinemetaLanguage = '';
    let cinemetaCountry = '';
    if (cinemetaEarlyRes?.meta) {
      const derivedName = (cinemetaEarlyRes.meta.name || '').trim();
      if (titleHint.length < 2 && derivedName.length >= 2) titleHint = derivedName;
      if (!yearHint) {
        const yrSource = String(cinemetaEarlyRes.meta.releaseInfo || cinemetaEarlyRes.meta.year || '');
        yearHint = yrSource.match(/\b(19\d{2}|20\d{2})\b/)?.[1];
      }
      cinemetaLanguage = String(cinemetaEarlyRes.meta.language || '').trim();
      cinemetaCountry = String(cinemetaEarlyRes.meta.country || '').trim();
    }

    // Secondary fast round ONLY for missing discoveries (e.g., tmv: without 1080p direct, or newly discovered IMDb/foreign language)
    const hasTmv1080pDirect = tmvStreams.some(
      (s) => Boolean(s.directUrl || s.pendingResolveUrl) && s.qualityLabel.toUpperCase() === '1080P'
    );
    const hasAnyDirect =
      tmvStreams.some((s) => Boolean(s.directUrl || s.pendingResolveUrl)) ||
      netMirrorStreams.some((s) => Boolean(s.directUrl || s.pendingResolveUrl));

    const needLateTmvCross = Boolean(primaryTopicId && !tmvCrossEarlyRes && !hasTmv1080pDirect && !hasAnyDirect && titleHint.length >= 2);
    const needLateStremio = Boolean(!initialImdbId && resolvedImdbId && /^tt\d{5,12}$/.test(resolvedImdbId));
    const needLateIsaiDub =
      !earlyIsaiDubEligible &&
      (isSeriesRequest || !hasAnyDirect) &&
      titleHint.length >= 2 &&
      isEligibleForIsaiDub({
        isSeries: isSeriesRequest,
        movieId: rawId,
        catalogSource: catalogSourceHint,
        title: titleHint,
        language: cinemetaLanguage,
        country: cinemetaCountry,
      });

    let lateTmvStreams: MovieStreamOption[] = [];
    let lateStremioStreams: MovieStreamOption[] = [];
    let lateIsaiDubStreams: MovieStreamOption[] = [];
    if (needLateTmvCross || needLateStremio || needLateIsaiDub) {
      const [lt, ls, li] = await Promise.all([
        needLateTmvCross
          ? withSoftTimeout(runTmvCrossSourceSearch(), 3800, { streams: [] as MovieStreamOption[], imdbId: undefined })
          : Promise.resolve({ streams: [] as MovieStreamOption[], imdbId: undefined }),
        needLateStremio ? queryStremioByImdb(resolvedImdbId!) : Promise.resolve([]),
        needLateIsaiDub ? runIsaiDubSearch(titleHint, yearHint) : Promise.resolve([]),
      ]);
      lateTmvStreams = lt.streams;
      lateStremioStreams = ls;
      lateIsaiDubStreams = li;
    }

    const combined = [
      ...tmvStreams,
      ...lateTmvStreams,
      ...netMirrorStreams,
      ...isaiDubEarlyStreams,
      ...lateIsaiDubStreams,
      ...stremioEarlyStreams,
      ...lateStremioStreams,
    ];

    const deduplicate = (list: MovieStreamOption[], enforceTamil: boolean): MovieStreamOption[] => {
      const deduped = new Map<string, MovieStreamOption>();
      for (const st of list) {
        if (enforceTamil && !st.isTamilOrDual) continue;

        const key = st.infoHash
          ? `ih:${st.infoHash.toLowerCase()}:${st.fileIdx ?? -1}`
          : st.directUrl
          ? `url:${st.directUrl}`
          : st.pendingResolveUrl
          ? `pending:${st.pendingResolveUrl}`
          : `id:${st.id}`;
        const prev = deduped.get(key);
        if (!prev) {
          deduped.set(key, st);
        } else {
          deduped.set(key, {
            ...prev,
            sourceAddon: prev.sourceAddon.includes(st.sourceAddon)
              ? prev.sourceAddon
              : `${prev.sourceAddon}+${st.sourceAddon}`,
            seeders: Math.max(prev.seeders, st.seeders),
            audioLanguages: Array.from(new Set([...prev.audioLanguages, ...st.audioLanguages])),
            audioTrackOptions: prev.audioTrackOptions || st.audioTrackOptions,
            isTamilOrDual: prev.isTamilOrDual || st.isTamilOrDual,
            isPureTamil: prev.isPureTamil || st.isPureTamil,
            isMultiAudio: prev.isMultiAudio || st.isMultiAudio,
            fileIdx: prev.fileIdx ?? st.fileIdx,
            filename: prev.filename ?? st.filename,
            sourcesTrackers: Array.from(new Set([...prev.sourcesTrackers, ...st.sourcesTrackers])),
          });
        }
      }
      return Array.from(deduped.values());
    };

    const verifiedCombined = titleHint.length >= 2
      ? combined.filter((s) =>
          matchesRequestedReleaseFilename(s.filename || s.displayTitle, titleHint, yearHint, isSeriesRequest)
        )
      : combined;

    let dedupedList = deduplicate(verifiedCombined, tamilOnly);
    // Automatic fallback: if Tamil filter left 0 streams while streams exist, surface all playable sources
    if (dedupedList.length === 0 && tamilOnly && verifiedCombined.length > 0) {
      dedupedList = deduplicate(verifiedCombined, false);
    }

    const healthyOnly = dedupedList.filter(
      (s) => Boolean(s.directUrl || s.pendingResolveUrl) || s.seeders > 0
    );
    const activePool = healthyOnly.length >= 2 ? healthyOnly : dedupedList;

    const streamPriorityCategory: ContentPriorityCategory = !isSeriesRequest
      ? 'movie'
      : !rawId.startsWith('mda:') &&
        !moviesdaUrl &&
        (rawId.startsWith('idb:') ||
          Boolean(isaiDubUrl) ||
          earlyIsaiDubEligible ||
          needLateIsaiDub ||
          /\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|chinese|spanish|dubbed|isaidub)\b/i.test(
            `${catalogSourceHint} ${titleHint}`
          ) ||
          (Boolean(cinemetaLanguage) && !/\btamil\b/i.test(cinemetaLanguage)))
      ? 'dubbed_series'
      : 'tamil_series';

    const sorted = activePool.sort((a, b) => {
      const aPriority = getStreamPriorityTier(a, streamPriorityCategory);
      const bPriority = getStreamPriorityTier(b, streamPriorityCategory);
      if (aPriority !== bPriority) return bPriority - aPriority;
      const aHasDirect = Boolean(a.directUrl || a.pendingResolveUrl);
      const bHasDirect = Boolean(b.directUrl || b.pendingResolveUrl);
      if (aHasDirect !== bHasDirect) return aHasDirect ? -1 : 1;
      const aTier = a.directUrl ? 2 : a.pendingResolveUrl ? 1 : 0;
      const bTier = b.directUrl ? 2 : b.pendingResolveUrl ? 1 : 0;
      if (aTier !== bTier) return bTier - aTier;
      if (a.isTamilOrDual !== b.isTamilOrDual) return a.isTamilOrDual ? -1 : 1;
      const aScore =
        a.fastPlayScore ??
        computeFastPlayScore(a.qualityLabel, a.sizeLabel, a.seeders, Boolean(a.directUrl), a.displayTitle);
      const bScore =
        b.fastPlayScore ??
        computeFastPlayScore(b.qualityLabel, b.sizeLabel, b.seeders, Boolean(b.directUrl), b.displayTitle);
      if (bScore !== aScore) return bScore - aScore;
      return b.qualityRank - a.qualityRank;
    });

    const marked = sorted.map((st, idx) => ({
      ...st,
      isFastRecommended:
        idx < 3 &&
        (Boolean(st.directUrl || st.pendingResolveUrl) ||
          (parseStreamSizeGb(st.sizeLabel) <= 4.5 && st.seeders > 0)),
    }));

    const fetchedAt = Date.now();
    if (marked.length > 0) {
      const payload = {
        streams: marked,
        totalBeforeTamilFilter: combined.length,
        fetchedAt,
      };
      setStreamsMemoryCache(streamsRecordKey, payload);
      writeJsonRecordEntry(MOVIES_STREAMS_JSON_FILE, streamsRecordKey, payload, 80);

      // Permanently persist verified non-torrent direct streams into our 5,043+ Movie Link Index Server
      // (Movies: 1TamilMV + 1TamilBlasters + NetMirror | Tamil Series: Moviesda | Dubbed Series: isaiDub)
      if (!hasEpisodeSpec && (titleHint || dbRecord?.name)) {
        const liveCategory: CatalogCategoryCode =
          streamPriorityCategory === 'dubbed_series'
            ? 'ds'
            : streamPriorityCategory === 'tamil_series'
            ? 'ts'
            : dbRecord?.isDubbed
            ? 'dm'
            : 'tm';
        const allowedDirectOnly = marked.filter((s) => isDirectNonTorrentStreamAllowed(s, liveCategory));
        const liveSourceTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
        const tmvTopicCandidate = effectiveTopicUrl || indexLookup.entry?.sourceTopics?.tamilmv || indexLookup.entry?.topicUrl;
        if (tmvTopicCandidate && isDirectTopicUrlAllowed(tmvTopicCandidate, liveCategory) && isTamilMvTopicUrl(tmvTopicCandidate)) {
          liveSourceTopics.tamilmv = tmvTopicCandidate;
        }
        if (liveCategory === 'ts' && moviesdaUrl && isDirectTopicUrlAllowed(moviesdaUrl, liveCategory)) {
          liveSourceTopics.moviesda = moviesdaUrl;
        }
        if (liveCategory === 'ds' && isaiDubUrl && isDirectTopicUrlAllowed(isaiDubUrl, liveCategory)) {
          liveSourceTopics.isaidub = isaiDubUrl;
        }
        const primaryTopic =
          liveSourceTopics.tamilmv ||
          liveSourceTopics.moviesda ||
          liveSourceTopics.isaidub ||
          undefined;
        if (allowedDirectOnly.length > 0 || primaryTopic) {
          upsertIndexedMovieLink({
            movieId: rawId,
            imdbId: resolvedImdbId,
            title: titleHint || dbRecord?.name || rawId,
            year: yearHint || dbRecord?.releaseYear,
            isSeries: isSeriesRequest,
            category: liveCategory,
            topicUrl: primaryTopic,
            topicId: liveSourceTopics.tamilmv ? primaryTopicId || indexLookup.entry?.topicId : undefined,
            sourceTopics: Object.keys(liveSourceTopics).length > 0 ? liveSourceTopics : undefined,
            source: 'auto',
            streams: allowedDirectOnly,
            matchScore: 1000,
          });
        }
      }
    }

    res.json({
      streams: marked,
      totalBeforeTamilFilter: combined.length,
      fetchedAt,
      fromLinkIndex: false,
      refreshedExpiredIndex: Boolean(indexLookup.found && indexLookup.isExpired),
    });
  });

  // 4b. Series Episodes Endpoint:
  //   - Discovers & merges episodes across NetMirror (1080p default direct MP4 + Multi-Audio),
  //     1TamilMV packs, Moviesda, and isaiDub cleanly per (season, episode) key.
  //   - Never injects broken unlinked Cinemeta placeholders when real sources have episodes.
  app.get('/api/movies/series-episodes/:id', async (req: Request, res: Response) => {
    const rawId = String(req.params.id || '').trim();
    const rawImdbHint = String(req.query.imdbId || '').trim();
    const dbSeriesRecord =
      getMasterRecordById(rawId) ||
      (/^tt\d{5,12}$/.test(rawImdbHint) ? getMasterRecordById(rawImdbHint) : null);

    const rawTopicUrl = String(req.query.topicUrl || dbSeriesRecord?.topicUrl || '').trim();
    const topicUrl = sanitizeTrustedTamilMvUrl(rawTopicUrl);
    const tamilBlastersUrl = sanitizeTrustedTamilBlastersUrl(rawTopicUrl);
    const netMirrorUrl = isNetMirrorRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const moviesdaUrl = isMoviesdaRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const isaiDubUrl = isIsaiDubRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    const kuttyMoviesUrl = isKuttyMoviesRelatedUrl(rawTopicUrl) ? rawTopicUrl : undefined;
    if (
      rawTopicUrl &&
      !topicUrl &&
      !tamilBlastersUrl &&
      !netMirrorUrl &&
      !moviesdaUrl &&
      !isaiDubUrl &&
      !kuttyMoviesUrl
    ) {
      res.status(400).json({ error: 'Invalid topicUrl parameter' });
      return;
    }
    const imdbIdForMeta = /^tt\d{5,12}$/.test(rawId)
      ? rawId
      : /^tt\d{5,12}$/.test(rawImdbHint)
      ? rawImdbHint
      : dbSeriesRecord?.imdbId && /^tt\d{5,12}$/.test(dbSeriesRecord.imdbId)
      ? dbSeriesRecord.imdbId
      : undefined;
    const requestedQuality = String(req.query.quality || '1080p').trim();
    const titleHintParam = String(req.query.title || dbSeriesRecord?.name || '').trim();
    const yearHintParam =
      String(req.query.year || dbSeriesRecord?.releaseYear || '').trim() || undefined;
    const catalogSourceHint = String(
      req.query.catalogSource || dbSeriesRecord?.catalogSource || ''
    ).trim();
    const forceRefresh = String(req.query.refresh || '') === '1';
    const preferredQuality = '1080p';
    const seriesRecordKey = `${rawId}::${requestedQuality.toLowerCase()}::nm_ep_v7`;

    if (!forceRefresh) {
      const savedSeries = readJsonRecordEntry<SeriesEpisodesResponse>(
        MOVIES_SERIES_JSON_FILE,
        seriesRecordKey
      );
      if (savedSeries && Array.isArray(savedSeries.episodes) && savedSeries.episodes.length > 0) {
        res.json(savedSeries);
        return;
      }
    }

    try {
      let cinemetaMetaPayload:
        | {
            meta?: {
              name?: string;
              language?: string;
              country?: string;
              releaseInfo?: string;
              year?: string | number;
              videos?: Array<{
                id?: string;
                season?: number;
                episode?: number;
                number?: number;
                title?: string;
                name?: string;
                thumbnail?: string;
              }>;
            };
          }
        | null = null;

      if (imdbIdForMeta) {
        cinemetaMetaPayload = await fetchJsonWithTimeout<{
          meta?: {
            name?: string;
            language?: string;
            country?: string;
            releaseInfo?: string;
            year?: string | number;
            videos?: Array<{
              id?: string;
              season?: number;
              episode?: number;
              number?: number;
              title?: string;
              name?: string;
              thumbnail?: string;
            }>;
          };
        }>(
          `${CINEMETA_BASE}/meta/series/${encodeURIComponent(imdbIdForMeta)}.json`,
          9000
        ).catch(() => null);
      }

      const deriveFallbackTitleFromId = (id: string): string => {
        if (!id.startsWith('idb:') && !id.startsWith('mda:') && !id.startsWith('nm:')) return '';
        return id
          .slice(id.indexOf(':') + 1)
          .replace(/-(?:[a-zA-Z0-9]{10,12})$/, '')
          .replace(/-tamil-dubbed-(?:web-series|movie)$/i, '')
          .replace(/-tamil-(?:web-series|movie)$/i, '')
          .replace(/-(?:19|20)\d{2}$/, '')
          .replace(/[-_]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      };
      const resolvedSeriesTitle =
        titleHintParam ||
        (cinemetaMetaPayload?.meta?.name || '').trim() ||
        deriveFallbackTitleFromId(rawId);
      const resolvedSeriesYear =
        yearHintParam ||
        String(cinemetaMetaPayload?.meta?.releaseInfo || cinemetaMetaPayload?.meta?.year || '').match(
          /\b(19\d{2}|20\d{2})\b/
        )?.[1];
      const metaLang = String(cinemetaMetaPayload?.meta?.language || '').trim();
      const metaCountry = String(cinemetaMetaPayload?.meta?.country || '').trim();

      let tmvCatalogDescHint = '';
      if (rawId.startsWith('tmv:')) {
        const savedTmvBundle = readJsonFile<TamilMvLiveBundle>(TAMILMV_HOME_JSON_FILE);
        for (const sec of savedTmvBundle?.sections || []) {
          const hit = sec.movies.find((m) => m.id === rawId);
          if (hit) {
            tmvCatalogDescHint = `${hit.catalogSource} ${hit.description || ''}`;
            break;
          }
        }
      }

      const isExplicitDubbedSeries =
        !rawId.startsWith('mda:') &&
        !moviesdaUrl &&
        (rawId.startsWith('idb:') ||
          Boolean(isaiDubUrl) ||
          /\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|chinese|spanish|dubbed|isaidub)\b/i.test(
            `${catalogSourceHint} ${resolvedSeriesTitle}`
          ) ||
          /\b(dubbed|isaidub|hollywood|marvel)\b/i.test(tmvCatalogDescHint) ||
          (Boolean(metaLang) && !/\btamil\b/i.test(metaLang)));

      // Build Cinemeta episode guide lookup for clean Episode Titles & Thumbnails only
      const cinemetaEpisodes: SeriesEpisodeOption[] = [];
      if (imdbIdForMeta && cinemetaMetaPayload?.meta) {
        const metaPayload = cinemetaMetaPayload;
        const rawVideos = Array.isArray(metaPayload.meta?.videos) ? metaPayload.meta.videos : [];
        const selectedQuality = requestedQuality || preferredQuality;
        const seenEp = new Set<string>();

        for (const v of rawVideos) {
          const season = Number(v.season ?? 0);
          const episode = Number(v.episode ?? v.number ?? 0);
          if (!Number.isInteger(season) || season <= 0 || !Number.isInteger(episode) || episode <= 0) {
            continue;
          }
          const key = `${season}:${episode}`;
          if (seenEp.has(key)) continue;
          seenEp.add(key);

          const epTitle = cleanDisplayEpisodeTitle(
            (v.title || v.name || '').trim(),
            resolvedSeriesTitle,
            season,
            episode
          );
          cinemetaEpisodes.push({
            id: `${imdbIdForMeta}_s${season}_e${episode}`,
            season,
            episode,
            label: `Episode ${episode}`,
            episodeTitle: epTitle,
            thumbnailUrl: v.thumbnail || undefined,
            qualityLabel: selectedQuality,
            audioLabel: 'Tamil · Multi',
            audioLanguages: ['Tamil'],
            infoHash: '',
            filename: `${metaPayload.meta?.name || resolvedSeriesTitle || imdbIdForMeta} S${String(
              season
            ).padStart(2, '0')}E${String(episode).padStart(2, '0')}`,
            resolveOnPlay: true,
            stream: {
              id: `ep_${imdbIdForMeta}_s${season}_e${episode}`,
              title: `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`,
              displayTitle: `Episode ${episode}${epTitle ? ` · ${epTitle}` : ''}`,
              sourceAddon: '1TamilMV · NetMirror',
              providerName: 'MediaFusion',
              qualityLabel: selectedQuality,
              qualityRank: selectedQuality === '4K' ? 500 : selectedQuality === '1080p' ? 400 : 300,
              audioLabel: 'Tamil · Multi',
              audioLanguages: ['Tamil'],
              isTamilOrDual: true,
              isPureTamil: !isExplicitDubbedSeries,
              isMultiAudio: isExplicitDubbedSeries,
              seeders: 20,
              sourcesTrackers: [],
              fastPlayScore: 85,
              isFastRecommended: true,
            },
          });
        }
      }

      const enrichWithCinemetaMetadata = (
        episodes: SeriesEpisodeOption[]
      ): SeriesEpisodeOption[] => {
        if (cinemetaEpisodes.length === 0) return episodes;
        const metaByKey = new Map<string, SeriesEpisodeOption>();
        for (const cm of cinemetaEpisodes) {
          metaByKey.set(`${cm.season}:${cm.episode}`, cm);
        }
        return episodes.map((ep) => {
          const cm = metaByKey.get(`${ep.season}:${ep.episode}`);
          if (!cm) return ep;
          return {
            ...ep,
            episodeTitle: ep.episodeTitle || cm.episodeTitle,
            thumbnailUrl: ep.thumbnailUrl || cm.thumbnailUrl,
          };
        });
      };

      const netMirrorSeriesDpHint =
        rawId.startsWith('nm:')
          ? rawId.slice(3).trim()
          : netMirrorUrl
          ? (() => {
              try {
                return new URL(netMirrorUrl).searchParams.get('dp') || undefined;
              } catch {
                return undefined;
              }
            })()
          : undefined;

      const tryNetMirrorSeries = async (): Promise<SeriesEpisodesResponse | null> => {
        if (!rawId.startsWith('nm:') && !netMirrorSeriesDpHint && resolvedSeriesTitle.length < 2) {
          return null;
        }
        return fetchNetMirrorSeriesEpisodes({
          seriesId: rawId,
          title: resolvedSeriesTitle,
          year: resolvedSeriesYear,
          detailPathHint: netMirrorSeriesDpHint,
          requestedQuality: requestedQuality || preferredQuality,
          skipCache: forceRefresh,
        }).catch(() => null);
      };

      const tryMoviesdaSeries = async (): Promise<SeriesEpisodesResponse | null> => {
        if (isExplicitDubbedSeries && !rawId.startsWith('mda:') && !moviesdaUrl) return null;
        return fetchMoviesdaSeriesEpisodes({
          seriesId: rawId,
          url: moviesdaUrl,
          title: resolvedSeriesTitle,
          year: resolvedSeriesYear,
          requestedQuality: requestedQuality || preferredQuality,
          skipCache: forceRefresh,
        }).catch(() => null);
      };

      const tryIsaiDubSeries = async (): Promise<SeriesEpisodesResponse | null> => {
        const isEligible =
          rawId.startsWith('idb:') ||
          Boolean(isaiDubUrl) ||
          isEligibleForIsaiDub({
            isSeries: true,
            movieId: rawId,
            catalogSource: catalogSourceHint,
            title: resolvedSeriesTitle,
            language: metaLang,
            country: metaCountry,
          });
        if (!isEligible) return null;
        return fetchIsaiDubSeriesEpisodes({
          seriesId: rawId,
          url: isaiDubUrl,
          title: resolvedSeriesTitle,
          year: resolvedSeriesYear,
          requestedQuality: requestedQuality || preferredQuality,
          skipCache: forceRefresh,
        }).catch(() => null);
      };

      const try1TamilMvSeries = async (): Promise<SeriesEpisodesResponse | null> => {
        const candidateTopics: Array<{ topicId: string; topicUrl?: string }> = [];
        const seenTopicIds = new Set<string>();
        const initialTmvTopicId = rawId.startsWith('tmv:') ? rawId.slice(4) : '';
        if (initialTmvTopicId && /^\d{1,12}$/.test(initialTmvTopicId)) {
          seenTopicIds.add(initialTmvTopicId);
          candidateTopics.push({ topicId: initialTmvTopicId, topicUrl });
        }

        if (resolvedSeriesTitle.length >= 2) {
          const normalizedQuery = normalizeMovieTitleForMatch(resolvedSeriesTitle) || resolvedSeriesTitle;
          const savedTmvBundle = readJsonFile<TamilMvLiveBundle>(TAMILMV_HOME_JSON_FILE);
          const savedCandidates: Array<{
            topicId: string;
            topicUrl?: string;
            rawTitle: string;
            cleanName: string;
            year?: string;
            catalogSource?: string;
          }> = [];
          for (const sec of savedTmvBundle?.sections || []) {
            for (const m of sec.movies) {
              if (!m.id.startsWith('tmv:')) continue;
              const tid = m.id.slice(4);
              if (!/^\d{1,12}$/.test(tid) || seenTopicIds.has(tid)) continue;
              savedCandidates.push({
                topicId: tid,
                topicUrl: m.topicUrl,
                rawTitle: m.description || m.name,
                cleanName: m.name,
                year: m.releaseYear,
                catalogSource: m.catalogSource,
              });
            }
          }

          const liveEntries = await fetchTamilMvSearchEntries(normalizedQuery).catch(() => []);
          let extraEntries: typeof liveEntries = [];
          if (liveEntries.length < 3 && normalizedQuery.split(/\s+/).length >= 1) {
            const [sSeason, s1080] = await Promise.all([
              fetchTamilMvSearchEntries(`${normalizedQuery} season`).catch(() => []),
              fetchTamilMvSearchEntries(`${normalizedQuery} 1080p`).catch(() => []),
            ]);
            extraEntries = [...sSeason, ...s1080];
          }
          const allCandidates = [
            ...liveEntries.map((e) => ({
              topicId: e.topicId,
              topicUrl: e.topicUrl,
              rawTitle: e.rawTitle,
              cleanName: e.cleanName,
              year: e.year,
              catalogSource: '',
            })),
            ...extraEntries.map((e) => ({
              topicId: e.topicId,
              topicUrl: e.topicUrl,
              rawTitle: e.rawTitle,
              cleanName: e.cleanName,
              year: e.year,
              catalogSource: '',
            })),
            ...savedCandidates,
          ];

          const scoredTopics = new Map<string, { topicId: string; topicUrl?: string; score: number }>();
          for (const cand of allCandidates) {
            if (seenTopicIds.has(cand.topicId)) continue;
            let score = scoreTamilMvTopicMatch(
              resolvedSeriesTitle,
              resolvedSeriesYear,
              cand.rawTitle,
              cand.cleanName,
              cand.year,
              true
            );
            if (score < 650) continue;
            if (
              SERIES_EPISODE_REGEX.test(cand.rawTitle) ||
              /\b(series|season|ep(?:isode)?)\b/i.test(cand.rawTitle)
            ) {
              score += 180;
            }
            if (/\b1080p\b/i.test(cand.rawTitle)) score += 60;
            const candIsDubbed = /\b(dubbed|multi[\s._-]*audio|english|hindi|telugu|malayalam|korean)\b/i.test(
              `${cand.rawTitle} ${cand.catalogSource || ''}`
            );
            if (isExplicitDubbedSeries && candIsDubbed) score += 90;
            if (!isExplicitDubbedSeries && !candIsDubbed) score += 90;

            const prev = scoredTopics.get(cand.topicId);
            if (!prev || score > prev.score) {
              scoredTopics.set(cand.topicId, {
                topicId: cand.topicId,
                topicUrl: cand.topicUrl,
                score,
              });
            }
          }

          for (const matched of Array.from(scoredTopics.values())
            .sort((a, b) => b.score - a.score)
            .slice(0, 8)) {
            if (!seenTopicIds.has(matched.topicId)) {
              seenTopicIds.add(matched.topicId);
              candidateTopics.push({ topicId: matched.topicId, topicUrl: matched.topicUrl });
            }
          }
        }

        if (candidateTopics.length === 0) return null;

        const fetchTopicHtmlForSeries = async (
          tId: string,
          preferredUrl?: string
        ): Promise<{ html: string; resolvedUrl?: string } | null> => {
          if (!forceRefresh) {
            const savedTopic = readJsonRecordEntry<{ html: string; topicUrl: string }>(
              TOPIC_PAGES_JSON_FILE,
              tId
            );
            if (savedTopic?.html) {
              return { html: savedTopic.html, resolvedUrl: savedTopic.topicUrl };
            }
          }
          const safePref = sanitizeTrustedTamilMvUrl(preferredUrl);
          const rewrittenPref = safePref ? rewriteUrlToActiveMirror('tamilmv', safePref) : undefined;
          const candidateUrls = Array.from(
            new Set([
              ...(rewrittenPref ? [rewrittenPref] : []),
              ...(safePref ? [safePref] : []),
              ...getTamilMvMirrors().slice(0, 4).map((m) => `${m}/index.php?/forums/topic/${tId}-release/`),
            ])
          );
          for (const u of candidateUrls) {
            try {
              const originReferer = `${new URL(u).origin}/`;
              const fetched = await fetchTextWithTimeout(u, 9000, originReferer);
              if (fetched.includes('magnet:?xt=')) {
                writeJsonRecordEntry(
                  TOPIC_PAGES_JSON_FILE,
                  tId,
                  { html: fetched, topicUrl: u },
                  120
                );
                return { html: fetched, resolvedUrl: u };
              }
            } catch {
              // Try next mirror
            }
          }
          return null;
        };

        interface TopicPackCandidate {
          infoHash: string;
          displayTitle: string;
          qualityLabel: string;
          sizeLabel?: string;
          audioLanguages: string[];
          trackers: string[];
          attachmentUrl?: string;
          topicUrl?: string;
          isAvc: boolean;
        }

        const packs: TopicPackCandidate[] = [];
        const seenHashes = new Set<string>();
        const topicHtmlResults = await Promise.all(
          candidateTopics.slice(0, 8).map((t) => fetchTopicHtmlForSeries(t.topicId, t.topicUrl))
        );

        for (const topicPage of topicHtmlResults) {
          if (!topicPage?.html) continue;
          const html = topicPage.html;
          const resolvedTopicRef = topicPage.resolvedUrl || topicUrl;
          const magnetRegex = /href=["'](magnet:\?xt=urn:btih:([a-fA-F0-9]{32,40})[^"']*)["']/gi;
          let match: RegExpExecArray | null;
          let mIdx = 0;

          while ((match = magnetRegex.exec(html)) !== null) {
            const rawMagnet = decodeHtmlEntities(match[1]);
            const infoHash = match[2].toLowerCase();
            if (seenHashes.has(infoHash)) continue;
            seenHashes.add(infoHash);

            const beforeSlice = html.slice(Math.max(0, match.index - 700), match.index);
            const attMatches = Array.from(
              beforeSlice.matchAll(
                /href=["'](https?:\/\/[^"']*attachment\.php[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi
              )
            );
            const nearestAtt = attMatches.length > 0 ? attMatches[attMatches.length - 1] : null;
            const attachmentUrl = nearestAtt ? decodeHtmlEntities(nearestAtt[1]) : undefined;
            const attText = nearestAtt
              ? decodeHtmlEntities(nearestAtt[2].replace(/<[^>]+>/g, ' '))
              : '';

            const dnMatch = /[?&]dn=([^&]+)/i.exec(rawMagnet);
            let displayTitle = dnMatch
              ? decodeURIComponent(dnMatch[1].replace(/\+/g, ' '))
              : attText;
            displayTitle = displayTitle
              .replace(/^www\.1TamilMV\.[a-z]+\s*-\s*/i, '')
              .replace(/\.torrent$/i, '')
              .trim();
            if (!displayTitle) displayTitle = `Series Pack #${mIdx + 1}`;

            const trackers = Array.from(
              rawMagnet.matchAll(/[?&]tr=([^&]+)/gi),
              (tr) => decodeURIComponent(tr[1])
            );

            const combinedLabel = `${displayTitle} ${attText}`;
            const resMatch = RESOLUTION_REGEX.exec(combinedLabel)?.[1]?.toUpperCase();
            const qualityLabel =
              resMatch === '4K' || resMatch === '2160P'
                ? '4K'
                : resMatch === '1440P'
                ? '1440p'
                : resMatch === '1080P'
                ? '1080p'
                : resMatch === '720P'
                ? '720p'
                : resMatch === '576P'
                ? '576p'
                : resMatch === '480P'
                ? '480p'
                : 'HD';

            const audioLanguages = extractAudioLanguages(combinedLabel);
            if (!audioLanguages.includes('Tamil')) audioLanguages.unshift('Tamil');
            const sizeMatch = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i.exec(combinedLabel);
            const isAvc = /\b(avc|x264|h\.?264)\b/i.test(combinedLabel);

            if (attachmentUrl) {
              torrentAttachmentUrlMap.set(infoHash, {
                attachmentUrl,
                referer: resolvedTopicRef || getCachedMirrorOrigin('tamilmv'),
              });
            }

            packs.push({
              infoHash,
              displayTitle,
              qualityLabel,
              sizeLabel: sizeMatch?.[1]?.toUpperCase(),
              audioLanguages,
              trackers,
              attachmentUrl,
              topicUrl: resolvedTopicRef,
              isAvc,
            });
            mIdx++;
          }
        }

        if (packs.length === 0) return null;

        const qualityPriority = ['1080p', '720p', '4K', '1440p', 'HD', '576p', '480p', '360p'];
        const getPackQRank = (q: string): number => {
          if (q.toLowerCase() === requestedQuality.toLowerCase()) return 100;
          const idx = qualityPriority.findIndex((p) => p.toLowerCase() === q.toLowerCase());
          return idx === -1 ? 0 : qualityPriority.length - idx;
        };
        const availableSet = new Set(packs.map((p) => p.qualityLabel));
        const availableQualities = qualityPriority.filter((q) => availableSet.has(q));
        for (const q of availableSet) {
          if (!availableQualities.includes(q)) availableQualities.push(q);
        }

        let selectedQuality = availableQualities.find(
          (q) => q.toLowerCase() === requestedQuality.toLowerCase()
        );
        let usedFallbackQuality = false;
        if (!selectedQuality) {
          selectedQuality = availableQualities[0];
          usedFallbackQuality =
            requestedQuality.toLowerCase() === '1080p' && selectedQuality !== '1080p';
        }

        // Detect multi-episode / range / full-season packs vs unambiguous single-episode releases.
        // Single-episode releases register immediately with zero .torrent HTTP fetch (fixes 12-pack truncation!).
        const isMultiEpPackTitle = (title: string): boolean => {
          const clean = title.replace(/\s+/g, ' ');
          if (
            /\b(?:ep|episode|e)[\s._(-]*\d{1,3}\s*[-–to]+\s*(?:ep|episode|e)?\s*\d{1,3}\b/i.test(clean) ||
            /\b(?:complete|all[\s._-]*episodes|full[\s._-]*season|batch|pack)\b/i.test(clean)
          ) {
            return true;
          }
          // If no explicit episode number is present in title, inspect torrent contents!
          const hasSingleEp =
            /\bs0*\d{1,2}\s*[-._ ]?\s*(?:ep?|episode)\s*0*\d{1,3}\b/i.test(clean) ||
            /\b(?:ep|episode)\s*0*\d{1,3}\b/i.test(clean) ||
            /\b\d{1,2}x0*\d{1,3}\b/i.test(clean);
          return !hasSingleEp;
        };

        const sortedAllPacks = [...packs].sort((a, b) => {
          const qDiff = getPackQRank(b.qualityLabel) - getPackQRank(a.qualityLabel);
          if (qDiff !== 0) return qDiff;
          const aMulti = isMultiEpPackTitle(a.displayTitle);
          const bMulti = isMultiEpPackTitle(b.displayTitle);
          if (aMulti !== bMulti) return aMulti ? -1 : 1;
          if (a.isAvc !== b.isAvc) return a.isAvc ? -1 : 1;
          return parseStreamSizeGb(b.sizeLabel) - parseStreamSizeGb(a.sizeLabel);
        });

        // Separate into multi-episode packs (need .torrent fetch) and single-episode releases (instant!)
        const multiPacksToInspect = sortedAllPacks
          .filter((p) => isMultiEpPackTitle(p.displayTitle))
          .slice(0, 14);
        const singleEpPacks = sortedAllPacks
          .filter((p) => !isMultiEpPackTitle(p.displayTitle))
          .slice(0, 180);

        const episodesByKey = new Map<string, { ep: SeriesEpisodeOption; qRank: number }>();
        const upsertEpisode = (ep: SeriesEpisodeOption, pkQuality: string) => {
          const key = `${ep.season}:${ep.episode}`;
          const nextRank = getPackQRank(pkQuality);
          const prev = episodesByKey.get(key);
          if (!prev || nextRank > prev.qRank) {
            episodesByKey.set(key, { ep, qRank: nextRank });
          }
        };

        const multiBufResults = await Promise.all(
          multiPacksToInspect.map(async (pk) => {
            const buf = await fetchTorrentAttachmentBuffer(
              pk.infoHash,
              pk.attachmentUrl,
              pk.topicUrl || topicUrl
            ).catch(() => null);
            return { pk, files: buf ? extractVideoFilesFromTorrentBuffer(buf) : [] };
          })
        );

        const makeQualityRank = (q: string) =>
          q === '4K' ? 500 : q === '1080p' ? 400 : q === '720p' ? 300 : 200;

        for (const { pk, files } of multiBufResults) {
          const isMulti = pk.audioLanguages.length > 1;
          const audioLabel = isMulti ? pk.audioLanguages.join(' + ') : 'Tamil';
          const qualityRank = makeQualityRank(pk.qualityLabel);

          if (files.length > 1) {
            files.forEach((f, idx) => {
              const meta = parseEpisodeMetaFromFilename(
                f.path || f.name,
                idx,
                pk.displayTitle,
                resolvedSeriesTitle
              );
              const sizeLabel = formatBytesToSizeLabel(f.length);
              upsertEpisode(
                {
                  id: `${rawId}_s${meta.season}_e${meta.episode}_${pk.infoHash.slice(0, 6)}_${f.fileIdx}`,
                  season: meta.season,
                  episode: meta.episode,
                  label: `Episode ${meta.episode}`,
                  episodeTitle: meta.episodeTitle,
                  sizeLabel,
                  qualityLabel: pk.qualityLabel,
                  audioLabel,
                  audioLanguages: pk.audioLanguages,
                  infoHash: pk.infoHash,
                  fileIdx: f.fileIdx,
                  filename: f.name,
                  stream: {
                    id: `ep_${pk.infoHash}_${f.fileIdx}`,
                    title: f.name,
                    displayTitle: `Episode ${meta.episode}${meta.episodeTitle ? ` · ${meta.episodeTitle}` : ''}`,
                    sourceAddon: '1TamilMV Series',
                    providerName: '1TamilMV',
                    qualityLabel: pk.qualityLabel,
                    qualityRank,
                    audioLabel,
                    audioLanguages: pk.audioLanguages,
                    isTamilOrDual: true,
                    isPureTamil: !isMulti,
                    isMultiAudio: isMulti,
                    sizeLabel,
                    seeders: 25,
                    infoHash: pk.infoHash,
                    fileIdx: f.fileIdx,
                    filename: f.name,
                    sourcesTrackers: pk.trackers,
                    fastPlayScore: computeFastPlayScore(pk.qualityLabel, sizeLabel, 25, false, f.name),
                    isFastRecommended: true,
                  },
                },
                pk.qualityLabel
              );
            });
          } else if (files.length === 1) {
            const singleFile = files[0];
            const fname = singleFile.name || pk.displayTitle;
            const meta = parseEpisodeMetaFromFilename(
              singleFile.path || fname,
              episodesByKey.size,
              pk.displayTitle,
              resolvedSeriesTitle
            );
            const sizeLabel = formatBytesToSizeLabel(singleFile.length) || pk.sizeLabel;
            upsertEpisode(
              {
                id: `${rawId}_s${meta.season}_e${meta.episode}_${pk.infoHash.slice(0, 6)}`,
                season: meta.season,
                episode: meta.episode,
                label: `Episode ${meta.episode}`,
                episodeTitle: meta.episodeTitle,
                sizeLabel,
                qualityLabel: pk.qualityLabel,
                audioLabel,
                audioLanguages: pk.audioLanguages,
                infoHash: pk.infoHash,
                fileIdx: singleFile.fileIdx,
                filename: fname,
                stream: {
                  id: `ep_${pk.infoHash}_${singleFile.fileIdx}`,
                  title: fname,
                  displayTitle: `Episode ${meta.episode}${meta.episodeTitle ? ` · ${meta.episodeTitle}` : ''}`,
                  sourceAddon: '1TamilMV Series',
                  providerName: '1TamilMV',
                  qualityLabel: pk.qualityLabel,
                  qualityRank,
                  audioLabel,
                  audioLanguages: pk.audioLanguages,
                  isTamilOrDual: true,
                  isPureTamil: !isMulti,
                  isMultiAudio: isMulti,
                  sizeLabel,
                  seeders: 25,
                  infoHash: pk.infoHash,
                  fileIdx: singleFile.fileIdx,
                  filename: fname,
                  sourcesTrackers: pk.trackers,
                  fastPlayScore: computeFastPlayScore(pk.qualityLabel, sizeLabel, 25, false, fname),
                  isFastRecommended: true,
                },
              },
              pk.qualityLabel
            );
          }
        }

        // Register ALL single-episode packs instantly (no HTTP bottleneck, zero EP01..EP08 cutoff!)
        for (let i = 0; i < singleEpPacks.length; i++) {
          const pk = singleEpPacks[i];
          const meta = parseEpisodeMetaFromFilename(
            pk.displayTitle,
            i,
            pk.displayTitle,
            resolvedSeriesTitle
          );
          const isMulti = pk.audioLanguages.length > 1;
          const audioLabel = isMulti ? pk.audioLanguages.join(' + ') : 'Tamil';
          const qualityRank = makeQualityRank(pk.qualityLabel);
          const sizeLabel = pk.sizeLabel;
          upsertEpisode(
            {
              id: `${rawId}_s${meta.season}_e${meta.episode}_${pk.infoHash.slice(0, 6)}`,
              season: meta.season,
              episode: meta.episode,
              label: `Episode ${meta.episode}`,
              episodeTitle: meta.episodeTitle,
              sizeLabel,
              qualityLabel: pk.qualityLabel,
              audioLabel,
              audioLanguages: pk.audioLanguages,
              infoHash: pk.infoHash,
              fileIdx: 0,
              filename: pk.displayTitle,
              stream: {
                id: `ep_${pk.infoHash}_0`,
                title: pk.displayTitle,
                displayTitle: `Episode ${meta.episode}${meta.episodeTitle ? ` · ${meta.episodeTitle}` : ''}`,
                sourceAddon: '1TamilMV Series',
                providerName: '1TamilMV',
                qualityLabel: pk.qualityLabel,
                qualityRank,
                audioLabel,
                audioLanguages: pk.audioLanguages,
                isTamilOrDual: true,
                isPureTamil: !isMulti,
                isMultiAudio: isMulti,
                sizeLabel,
                seeders: 25,
                infoHash: pk.infoHash,
                fileIdx: 0,
                filename: pk.displayTitle,
                sourcesTrackers: pk.trackers,
                fastPlayScore: computeFastPlayScore(
                  pk.qualityLabel,
                  sizeLabel,
                  25,
                  false,
                  pk.displayTitle
                ),
                isFastRecommended: true,
              },
            },
            pk.qualityLabel
          );
        }

        const episodes = Array.from(episodesByKey.values())
          .map((x) => x.ep)
          .sort((a, b) => (a.season !== b.season ? a.season - b.season : a.episode - b.episode));

        if (episodes.length === 0) return null;
        return {
          seriesId: rawId,
          selectedQuality: selectedQuality!,
          preferredQuality,
          usedFallbackQuality,
          fallbackMessage: usedFallbackQuality
            ? `1080p not available — showing ${selectedQuality} episodes (1TamilMV)`
            : undefined,
          availableQualities,
          seasons: Array.from(new Set(episodes.map((e) => e.season))).sort((a, b) => a - b),
          episodes,
        };
      };

      // Fetch all relevant sources in parallel so NetMirror 1080p, 1TamilMV packs, and isaiDub/Moviesda
      // merge seamlessly — eliminating missing seasons, missing Episode 1..N, and missing 1080p upgrades!
      const isExplicitMda = rawId.startsWith('mda:') || Boolean(moviesdaUrl);
      const isExplicitIdb = rawId.startsWith('idb:') || Boolean(isaiDubUrl);
      const runIdbPrimary = isExplicitIdb || isExplicitDubbedSeries;
      const runMdaPrimary = isExplicitMda || !isExplicitDubbedSeries;

      const [nmRes, tmvRes, mdaRes, idbRes] = await Promise.all([
        tryNetMirrorSeries(),
        try1TamilMvSeries(),
        runMdaPrimary ? tryMoviesdaSeries() : Promise.resolve(null),
        runIdbPrimary ? tryIsaiDubSeries() : Promise.resolve(null),
      ]);

      const sourcePayloads: SeriesEpisodesResponse[] = [nmRes, tmvRes, mdaRes, idbRes].filter(
        (x): x is SeriesEpisodesResponse => Boolean(x && x.episodes.length > 0)
      );

      // If no primary source found episodes (or none provided 1080p / Episode 1), check remaining fallbacks
      const allFoundEps = sourcePayloads.flatMap((p) => p.episodes);
      const hasAny1080p = allFoundEps.some((e) => e.qualityLabel.toLowerCase() === '1080p');
      const needsSecondaryFallback =
        sourcePayloads.length === 0 ||
        (!hasAny1080p && preferredQuality === '1080p') ||
        allFoundEps.every((e) => e.episode > 1);

      if (needsSecondaryFallback) {
        const [fbMda, fbIdb] = await Promise.all([
          !runMdaPrimary && !isExplicitDubbedSeries ? tryMoviesdaSeries() : Promise.resolve(null),
          !runIdbPrimary ? tryIsaiDubSeries() : Promise.resolve(null),
        ]);
        for (const extra of [fbMda, fbIdb]) {
          if (extra && extra.episodes.length > 0) sourcePayloads.push(extra);
        }
      }

      if (sourcePayloads.length > 0) {
        const combinedRawEpisodes = enrichWithCinemetaMetadata(
          sourcePayloads.flatMap((p) => p.episodes)
        );
        const targetQ = requestedQuality || preferredQuality;
        const normalized = normalizeAndSortSeriesEpisodes(combinedRawEpisodes, {
          seriesTitle: resolvedSeriesTitle,
          requestedQuality: targetQ,
          seriesCategory: isExplicitDubbedSeries ? 'dubbed' : 'tamil',
        });

        const qualityOrder = ['1080p', '720p', '4K', '1440p', 'HD', '576p', '480p'];
        const qSet = new Set<string>();
        for (const p of sourcePayloads) {
          for (const q of p.availableQualities) qSet.add(q);
        }
        const availableQualities = qualityOrder
          .filter((q) => Array.from(qSet).some((x) => x.toLowerCase() === q.toLowerCase()))
          .map((q) => Array.from(qSet).find((x) => x.toLowerCase() === q.toLowerCase()) || q);
        for (const q of qSet) {
          if (!availableQualities.some((x) => x.toLowerCase() === q.toLowerCase())) {
            availableQualities.push(q);
          }
        }

        const primaryPayload = nmRes || sourcePayloads[0];
        const finalSelectedQuality =
          availableQualities.find((q) => q.toLowerCase() === targetQ.toLowerCase()) ||
          primaryPayload.selectedQuality ||
          '1080p';
        const usedFallbackQuality =
          finalSelectedQuality.toLowerCase() !== preferredQuality.toLowerCase() &&
          requestedQuality.toLowerCase() === preferredQuality.toLowerCase();

        const finalPayload: SeriesEpisodesResponse = {
          seriesId: rawId,
          selectedQuality: finalSelectedQuality,
          preferredQuality,
          usedFallbackQuality,
          fallbackMessage: usedFallbackQuality
            ? `1080p not available — showing ${finalSelectedQuality} episodes`
            : undefined,
          availableQualities:
            availableQualities.length > 0 ? availableQualities : [finalSelectedQuality],
          seasons: normalized.seasons,
          episodes: normalized.episodes,
        };

        if (resolvedSeriesTitle.length >= 2) {
          writeJsonRecordEntry(MOVIES_SERIES_JSON_FILE, seriesRecordKey, finalPayload, 40);
        }
        res.json(finalPayload);
        return;
      }

      if (cinemetaEpisodes.length > 0) {
        const normalized = normalizeAndSortSeriesEpisodes(cinemetaEpisodes, {
          seriesTitle: resolvedSeriesTitle,
          requestedQuality: requestedQuality || preferredQuality,
        });
        const payload: SeriesEpisodesResponse = {
          seriesId: rawId,
          selectedQuality: requestedQuality || preferredQuality,
          preferredQuality,
          usedFallbackQuality: false,
          availableQualities: ['1080p', '720p', '480p'],
          seasons: normalized.seasons,
          episodes: normalized.episodes,
        };
        writeJsonRecordEntry(MOVIES_SERIES_JSON_FILE, seriesRecordKey, payload, 40);
        res.json(payload);
        return;
      }

      res.json({
        seriesId: rawId,
        selectedQuality: requestedQuality,
        preferredQuality,
        usedFallbackQuality: false,
        availableQualities: [],
        seasons: [1],
        episodes: [],
      } satisfies SeriesEpisodesResponse);
    } catch (err) {
      res.status(500).json({
        error: sanitizeErrorMessage(err, 'Unable to load series episodes.'),
      });
    }
  });

  // 4c. Speculative Background Pre-Warm: Starts swarm + buffers head 3MB & tail 512KB + background ffprobe
  app.get('/api/movies/torrent-prewarm', async (req: Request, res: Response) => {
    const infoHash = String(req.query.infoHash || '').trim().toLowerCase();
    if (!/^[a-fA-F0-9]{32,40}$/.test(infoHash)) {
      res.json({ warming: false });
      return;
    }
    const fileIdxRaw = Number(req.query.fileIdx);
    const fileIdx = Number.isInteger(fileIdxRaw) && fileIdxRaw >= 0 ? fileIdxRaw : undefined;
    const dn = String(req.query.dn || '').trim() || undefined;
    const trackers = String(req.query.trackers || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const localPort = req.socket.localPort || 3000;

    void (async () => {
      try {
        const entry = await getOrStartTorrent(infoHash, { fileIdx, dn, trackers });
        await entry.initPromise;
        const file = resolveTorrentFileForEntry(entry, fileIdx);
        if (!file) return;
        applySequentialAndMetadataPriorities(entry.engine, file);
        const resolvedFileIdx = Math.max(0, (entry.engine.files || []).indexOf(file));
        if (!entry.fileProbeMap.has(resolvedFileIdx)) {
          const fileIdxQuery = fileIdx !== undefined ? `?fileIdx=${fileIdx}` : '';
          const localStreamUrl = `http://127.0.0.1:${localPort}/api/movies/torrent-stream/${entry.infoHash}${fileIdxQuery}`;
          const probed = await probeTorrentMediaInfo(localStreamUrl, file.name);
          entry.fileProbeMap.set(resolvedFileIdx, {
            tracks: probed.audioTracks,
            videoProbe: probed.videoProbe,
          });
          entry.tracksCache = probed.audioTracks;
          entry.videoProbeCache = probed.videoProbe;
        }
      } catch {
        // Silent speculative warmup failure
      }
    })();

    res.json({ warming: true, infoHash });
  });

  // 5. Instant Non-Blocking Prepare P2P torrent (no blocking ffprobe stall; probes in background!)
  app.get('/api/movies/torrent-prepare', async (req: Request, res: Response) => {
    const infoHash = String(req.query.infoHash || '').trim();
    if (!/^[a-fA-F0-9]{32,40}$/.test(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent infoHash' });
      return;
    }
    const fileIdxRaw = Number(req.query.fileIdx);
    const fileIdx = Number.isInteger(fileIdxRaw) && fileIdxRaw >= 0 ? fileIdxRaw : undefined;
    const dn = String(req.query.dn || '').trim() || undefined;
    const trackers = String(req.query.trackers || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const entry = await getOrStartTorrent(infoHash, { fileIdx, dn, trackers });
      await entry.initPromise;
      const file = resolveTorrentFileForEntry(entry, fileIdx) || (await entry.initPromise);
      applySequentialAndMetadataPriorities(entry.engine, file);
      const resolvedFileIdx = Math.max(0, (entry.engine.files || []).indexOf(file));
      const fileIdxQuery = fileIdx !== undefined ? `?fileIdx=${fileIdx}` : '';
      const fileIdxAmp = fileIdx !== undefined ? `&fileIdx=${fileIdx}` : '';

      const localPort = req.socket.localPort || 3000;
      const localStreamUrl = `http://127.0.0.1:${localPort}/api/movies/torrent-stream/${entry.infoHash}${fileIdxQuery}`;

      // Use cached probe immediately if prewarm already finished; otherwise probe asynchronously!
      const probeEntry = entry.fileProbeMap.get(resolvedFileIdx);
      if (!probeEntry || !probeEntry.tracks || !probeEntry.videoProbe) {
        void probeTorrentMediaInfo(localStreamUrl, file.name)
          .then((probed) => {
            entry.fileProbeMap.set(resolvedFileIdx, {
              tracks: probed.audioTracks,
              videoProbe: probed.videoProbe,
            });
            entry.tracksCache = probed.audioTracks;
            entry.videoProbeCache = probed.videoProbe;
          })
          .catch(() => {
            // Silent background probe failure
          });
      }

      const tracks = probeEntry?.tracks || [];
      const tamilTrack =
        tracks.find((t) => t.language.toLowerCase().includes('tamil')) ?? tracks[0];
      const defaultAudioIdx = tamilTrack ? tamilTrack.audioOrder : 0;

      const ext = path.extname(file.name).toLowerCase();
      const canCopyFast =
        probeEntry?.videoProbe?.canCopyVideo ?? inferCanCopyVideoFromName(file.name);
      const looksSingleAudio =
        tracks.length > 0
          ? tracks.length <= 1
          : !/\b(multi|dual|tam\s*\+\s*tel|tam\s*\+\s*hin|tam\s*\+\s*eng)\b/i.test(file.name);
      const browserDirectSafe =
        (ext === '.mp4' || ext === '.m4v' || ext === '.webm') &&
        canCopyFast &&
        looksSingleAudio;

      const streamUrl = `/api/movies/torrent-stream/${entry.infoHash}${fileIdxQuery}`;
      const remuxUrl = `/api/movies/torrent-remux/${entry.infoHash}?audioIdx=${defaultAudioIdx}${fileIdxAmp}`;

      res.json({
        ready: true,
        infoHash: entry.infoHash,
        fileIdx: fileIdx !== undefined ? fileIdx : resolvedFileIdx,
        fileName: file.name,
        fileLength: file.length,
        peers: entry.engine.swarm?.wires?.length || 0,
        downloadSpeedBytesPerSec: Math.round(entry.engine.swarm?.downloadSpeed?.() || 0),
        downloadSpeedKb: Math.round((entry.engine.swarm?.downloadSpeed?.() || 0) / 1024),
        playUrl: browserDirectSafe ? streamUrl : remuxUrl,
        directRangeUrl: streamUrl,
        remuxUrl,
        audioTracks: tracks,
        defaultAudioIdx,
      });
    } catch (err) {
      res.status(504).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to find torrent peers in time. Try another stream.',
      });
    }
  });

  // 5b. Live Torrent Peer & Speed Telemetry for Player Pre-Buffering Overlay
  app.get('/api/movies/torrent-status/:infoHash', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash || '').trim().toLowerCase();
    if (!/^[a-fA-F0-9]{32,40}$/.test(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent infoHash' });
      return;
    }
    const entry = activeTorrents.get(infoHash);
    if (!entry) {
      res.json({
        active: false,
        ready: false,
        infoHash,
        peers: 0,
        downloadSpeedBytesPerSec: 0,
        uploadSpeedBytesPerSec: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        progressPercent: 0,
      });
      return;
    }
    entry.lastTouchedAt = Date.now();
    const downloadSpeedBytesPerSec = Math.max(0, Math.round(entry.engine.swarm?.downloadSpeed?.() || 0));
    const uploadSpeedBytesPerSec = Math.max(0, Math.round(entry.engine.swarm?.uploadSpeed?.() || 0));
    const peers = Array.isArray(entry.engine.swarm?.wires) ? entry.engine.swarm.wires.length : 0;
    const downloadedBytes = Math.max(0, Math.round(entry.engine.swarm?.downloaded || 0));
    const totalBytes = Math.max(0, entry.selectedFile?.length || 0);
    const progressPercent =
      totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

    res.json({
      active: true,
      ready: entry.ready,
      infoHash,
      peers,
      downloadSpeedBytesPerSec,
      uploadSpeedBytesPerSec,
      downloadedBytes,
      totalBytes,
      progressPercent,
    });
  });

  // 6. Query embedded audio tracks for active torrent
  app.get('/api/movies/torrent-tracks/:infoHash', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash || '').trim().toLowerCase();
    if (!isValidTorrentInfoHash(infoHash)) {
      res.status(400).json({ tracks: [] });
      return;
    }
    const fileIdxRaw = Number(req.query.fileIdx);
    const fileIdx = Number.isInteger(fileIdxRaw) && fileIdxRaw >= 0 && fileIdxRaw <= 1024 ? fileIdxRaw : undefined;
    const entry = activeTorrents.get(infoHash);
    if (!entry) {
      res.status(404).json({ tracks: [] });
      return;
    }
    const file = resolveTorrentFileForEntry(entry, fileIdx);
    const resolvedIdx = file ? Math.max(0, (entry.engine.files || []).indexOf(file)) : 0;
    const cachedProbe = entry.fileProbeMap.get(resolvedIdx);
    if (cachedProbe?.tracks && cachedProbe.tracks.length > 0) {
      res.json({ tracks: cachedProbe.tracks });
      return;
    }
    const localPort = req.socket.localPort || 3000;
    const probed = await probeTorrentMediaInfo(
      `http://127.0.0.1:${localPort}/api/movies/torrent-stream/${infoHash}${
        fileIdx !== undefined ? `?fileIdx=${fileIdx}` : ''
      }`,
      file?.name || ''
    );
    entry.fileProbeMap.set(resolvedIdx, {
      tracks: probed.audioTracks,
      videoProbe: probed.videoProbe,
    });
    res.json({ tracks: probed.audioTracks || [] });
  });

  // 7. Sequential HTTP Range endpoint for torrent video file (supports per-episode fileIdx)
  app.get('/api/movies/torrent-stream/:infoHash', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash || '').trim().toLowerCase();
    if (!isValidTorrentInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent hash.' });
      return;
    }
    const fileIdxRaw = Number(req.query.fileIdx);
    const fileIdx = Number.isInteger(fileIdxRaw) && fileIdxRaw >= 0 && fileIdxRaw <= 1024 ? fileIdxRaw : undefined;
    const entry = activeTorrents.get(infoHash);
    if (!entry) {
      res.status(404).json({ error: 'Torrent session not initialized.' });
      return;
    }
    entry.lastTouchedAt = Date.now();

    let file: TorrentStreamFile;
    try {
      await entry.initPromise;
      const target = resolveTorrentFileForEntry(entry, fileIdx);
      if (!target) {
        res.status(404).json({ error: 'Episode file not found in torrent.' });
        return;
      }
      file = target;
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'Torrent unavailable' });
      return;
    }

    const total = file.length;
    const rangeHeader = req.headers.range;
    let start = 0;
    let end = Math.max(0, total - 1);
    let isPartial = false;

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const [sStr, eStr] = rangeHeader.replace('bytes=', '').split(',')[0].split('-');
      if (sStr !== '') {
        start = Number(sStr) || 0;
        end = eStr ? Math.min(total - 1, Number(eStr) || total - 1) : total - 1;
        isPartial = true;
      } else if (eStr) {
        const suffix = Number(eStr) || 0;
        start = Math.max(0, total - suffix);
        end = total - 1;
        isPartial = true;
      }
    }

    if (total <= 0 || start >= total || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }

    const contentLength = end - start + 1;
    const stream = file.createReadStream({ start, end });
    let headersCommitted = false;
    let settled = false;

    const destroyReadStream = () => {
      try {
        (stream as { destroy?: () => void }).destroy?.();
      } catch {
        // Ignore
      }
    };

    const firstByteTimer = setTimeout(() => {
      if (settled || headersCommitted) return;
      settled = true;
      destroyReadStream();
      if (!res.writableEnded) {
        res.status(504).json({
          error: 'No active P2P peers delivered video data in time. Try another source.',
        });
      }
    }, 12_000);

    const cleanup = () => {
      settled = true;
      clearTimeout(firstByteTimer);
      destroyReadStream();
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    stream.on('data', (chunk: Buffer) => {
      if (settled) return;
      entry.lastTouchedAt = Date.now();
      if (!headersCommitted) {
        headersCommitted = true;
        clearTimeout(firstByteTimer);
        res.status(isPartial ? 206 : 200);
        if (isPartial) {
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        }
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(contentLength));
        res.setHeader('Content-Type', detectVideoMime(file.name));
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      }
      if (!res.writableEnded) {
        const ok = res.write(chunk);
        if (!ok && !(stream as { destroyed?: boolean }).destroyed) {
          (stream as { pause?: () => void }).pause?.();
          res.once('drain', () => {
            if (!settled && !res.writableEnded) {
              (stream as { resume?: () => void }).resume?.();
            }
          });
        }
      }
    });

    stream.on('end', () => {
      clearTimeout(firstByteTimer);
      if (!res.writableEnded) res.end();
    });

    stream.on('error', () => {
      clearTimeout(firstByteTimer);
      if (!res.writableEnded) {
        if (!headersCommitted) {
          res.status(502).json({ error: 'Torrent read stream interrupted.' });
        } else {
          res.end();
        }
      }
    });
  });

  // 8. Zero-Delay Low-Latency Fragmented MP4 Remux/Transcode (supports per-episode fileIdx!)
  app.get('/api/movies/torrent-remux/:infoHash', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash || '').trim().toLowerCase();
    if (!isValidTorrentInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent hash.' });
      return;
    }
    const fileIdxRaw = Number(req.query.fileIdx);
    const fileIdx = Number.isInteger(fileIdxRaw) && fileIdxRaw >= 0 && fileIdxRaw <= 1024 ? fileIdxRaw : undefined;
    const entry = activeTorrents.get(infoHash);
    if (!entry) {
      res.status(404).json({ error: 'Torrent session not initialized.' });
      return;
    }
    entry.lastTouchedAt = Date.now();

    let file: TorrentStreamFile;
    try {
      await entry.initPromise;
      const target = resolveTorrentFileForEntry(entry, fileIdx);
      if (!target) {
        res.status(404).json({ error: 'Episode file not found in torrent.' });
        return;
      }
      file = target;
    } catch {
      res.status(503).json({ error: 'Torrent unavailable.' });
      return;
    }

    const releaseTranscodeSlot = tryAcquireTranscodeSlot();
    if (!releaseTranscodeSlot) {
      res.status(503).json({ error: 'Transcoder busy. Please retry in a few seconds.' });
      return;
    }

    const resolvedIdx = Math.max(0, (entry.engine.files || []).indexOf(file));
    const audioIdxRaw = Number(req.query.audioIdx);
    const audioIdx = Number.isInteger(audioIdxRaw) && audioIdxRaw >= 0 && audioIdxRaw <= 32 ? audioIdxRaw : 0;
    const startSecRaw = Number(req.query.startSec);
    const startSec = Number.isFinite(startSecRaw) && startSecRaw > 0 ? Math.min(86_400, Math.floor(startSecRaw)) : 0;

    const forceTranscode = req.query.forceTranscode === '1' || req.query.sw === '1';
    const ffmpegBin = findFfmpegBin();
    const localInputUrl = `http://127.0.0.1:${req.socket.localPort || process.env.PORT || 3000}/api/movies/torrent-stream/${infoHash}${
      fileIdx !== undefined ? `?fileIdx=${fileIdx}` : ''
    }`;

    const cachedProbe = entry.fileProbeMap.get(resolvedIdx);
    const probeCodec = cachedProbe?.videoProbe?.codec?.toLowerCase();
    const isKnownIncompatibleCodec =
      probeCodec &&
      (probeCodec.includes('hevc') ||
        probeCodec.includes('h265') ||
        probeCodec.includes('vp9') ||
        probeCodec.includes('av1') ||
        probeCodec.includes('mpeg'));
    const canCopyVideo =
      !forceTranscode &&
      !isKnownIncompatibleCodec &&
      (cachedProbe?.videoProbe?.canCopyVideo ??
        entry.videoProbeCache?.canCopyVideo ??
        inferCanCopyVideoFromName(file.name));

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'http,tcp',
      '-fflags',
      '+nobuffer+genpts+discardcorrupt',
      '-flags',
      'low_delay',
      '-probesize',
      '500000',
      '-analyzeduration',
      '500000',
      '-flush_packets',
      '1',
    ];
    if (startSec > 0) {
      args.push('-ss', String(startSec));
    }
    args.push('-i', localInputUrl, '-map', '0:v:0?', '-map', `0:a:${audioIdx}?`);
    if (canCopyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-vf',
        "scale='min(1280,iw)':-2",
        '-threads',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '24',
        '-g',
        '48'
      );
    }
    args.push(
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-ar',
      '44100',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1'
    );

    const ff = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let headersSent = false;
    ff.stderr.resume();
    ff.stderr.on('error', () => {});

    const cleanup = () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!ff.killed) {
        try {
          ff.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    };
    const startupTimer = setTimeout(() => {
      if (headersSent) return;
      cleanup();
      if (!res.headersSent && !res.writableEnded) {
        res.status(504).json({
          error: 'Movie stream timed out waiting for P2P peers. Switching to another source.',
        });
      }
    }, 14_000);

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
    ff.stdout.on('error', cleanup);
    ff.on('error', () => {
      cleanup();
      if (!res.writableEnded && !headersSent && !res.headersSent) {
        res.status(500).json({ error: 'Transcoder unavailable.' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    ff.stdout.on('data', (chunk: Buffer) => {
      entry.lastTouchedAt = Date.now();
      if (!headersSent && !res.headersSent) {
        headersSent = true;
        clearTimeout(startupTimer);
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Cache-Control', 'no-store');
      }
      if (!res.writableEnded) {
        const ok = res.write(chunk);
        if (!ok && !ff.stdout.destroyed) {
          ff.stdout.pause();
          res.once('drain', () => {
            if (!ff.killed && !ff.stdout.destroyed && !res.writableEnded) {
              ff.stdout.resume();
            }
          });
        }
      }
    });

    ff.on('close', () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!res.writableEnded) {
        if (!headersSent && !res.headersSent) res.status(502);
        res.end();
      }
    });
  });

  // Modular Multi-Step Web Scraper & Direct Media Resolver API
  app.get('/api/scraper/config', (_req, res) => {
    try {
      res.json(loadScraperConfig());
    } catch {
      res.status(500).json({ error: 'Unable to load scraper configuration.' });
    }
  });

  app.post('/api/scraper/config', async (req: Request, res: Response) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (typeof body.defaultReferer === 'string' && body.defaultReferer.trim()) {
        if (!(await assertSafeExternalUrlWithDns(body.defaultReferer.trim()))) {
          res.status(400).json({ ok: false, error: 'Invalid or unsafe defaultReferer URL.' });
          return;
        }
      }
      if (Array.isArray(body.sources)) {
        for (const src of body.sources) {
          if (src && typeof src.url === 'string' && src.url.trim()) {
            if (!(await assertSafeExternalUrlWithDns(src.url.trim()))) {
              res.status(400).json({ ok: false, error: 'Invalid or unsafe scraper source URL.' });
              return;
            }
          }
        }
      }
      const config = saveScraperConfig(body);
      res.json({ ok: true, config });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Unable to save scraper configuration.'),
      });
    }
  });

  app.post('/api/scraper/config/reset', (_req: Request, res: Response) => {
    try {
      const config = resetScraperConfig();
      res.json({ ok: true, config });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Unable to reset scraper configuration.'),
      });
    }
  });

  app.post('/api/scraper/reset-all', (_req: Request, res: Response) => {
    try {
      const config = resetScraperConfig();
      const mirrors = resetAllMirrors({ persist: true });
      clearRuntimeScraperCaches();
      res.json({ ok: true, config, mirrors });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Unable to reset all scraper configurations.'),
      });
    }
  });

  app.get('/api/scraper/list', async (req, res) => {
    try {
      const url = typeof req.query.url === 'string' ? req.query.url.trim() : undefined;
      if (url && !(await assertSafeExternalUrlWithDns(url))) {
        res.status(400).json({ error: 'Invalid or restricted listing URL.' });
        return;
      }
      const items = await scrapeListingPage(url);
      res.json({ items });
    } catch {
      res.status(502).json({ error: 'Unable to fetch scraper listing.' });
    }
  });

  app.get('/api/scraper/detail', async (req, res) => {
    try {
      const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!url || !(await assertSafeExternalUrlWithDns(url))) {
        res.status(400).json({ error: 'Invalid or restricted detail URL.' });
        return;
      }
      const variants = await scrapeDetailVariants(url);
      res.json({ variants });
    } catch {
      res.status(502).json({ error: 'Unable to fetch detail variants.' });
    }
  });

  app.get('/api/scraper/resolve', async (req, res) => {
    try {
      const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      const rawReferer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
      const isMagnet = /^magnet:\?xt=urn:btih:[a-fA-F0-9]{32,40}(?:&[^\r\n\0\s]*)?$/i.test(url);
      if (!url || (!isMagnet && !(await assertSafeExternalUrlWithDns(url)))) {
        res.status(400).json({ error: 'Invalid or restricted media variant URL.' });
        return;
      }
      const safeReferer =
        rawReferer && isSafeExternalHttpUrl(rawReferer) && !/[\r\n]/.test(rawReferer)
          ? rawReferer
          : undefined;
      const result = await resolveDirectMediaUrl(url, safeReferer);
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Unable to resolve media URL.' });
    }
  });

  // 9. Multi-Hop Ad-Crossing & Google Drive Direct Link Resolver
  const handleResolveDirect = async (req: Request, res: Response) => {
    const rawUrl =
      typeof req.body?.url === 'string'
        ? req.body.url.trim()
        : typeof req.query.url === 'string'
        ? req.query.url.trim()
        : '';
    const rawReferer =
      typeof req.body?.referer === 'string'
        ? req.body.referer.trim()
        : typeof req.query.referer === 'string'
        ? req.query.referer.trim()
        : '';

    if (!rawUrl || !(await assertSafeExternalUrlWithDns(rawUrl))) {
      res.status(400).json({ ok: false, error: 'Invalid or unsafe external URL.' });
      return;
    }
    const safeReferer =
      rawReferer && isSafeExternalHttpUrl(rawReferer) && !/[\r\n]/.test(rawReferer)
        ? rawReferer
        : undefined;

    const rawQuality =
      typeof req.body?.quality === 'string'
        ? req.body.quality.trim()
        : typeof req.query.quality === 'string'
        ? req.query.quality.trim()
        : '';

    try {
      const result = isNetMirrorRelatedUrl(rawUrl)
        ? await resolveNetMirrorDownloadUrl(rawUrl, {
            preferredQuality: rawQuality || undefined,
            referer: safeReferer,
            timeoutMs: 12_000,
          })
        : isTamilBlastersRelatedUrl(rawUrl)
        ? await resolveTamilBlastersDownloadUrl(rawUrl, {
            referer: safeReferer,
            timeoutMs: 12_000,
          })
        : isIsaiDubRelatedUrl(rawUrl)
        ? await resolveIsaiDubDownloadUrl(rawUrl, {
            referer: safeReferer,
            maxHops: 8,
            timeoutMs: 12_000,
          })
        : isMoviesdaRelatedUrl(rawUrl)
        ? await resolveMoviesdaDownloadUrl(rawUrl, {
            referer: safeReferer,
            maxHops: 8,
            timeoutMs: 12_000,
          })
        : isKuttyMoviesRelatedUrl(rawUrl)
        ? await resolveKuttyMoviesDownloadUrl(rawUrl, {
            referer: safeReferer,
            maxHops: 8,
            timeoutMs: 12_000,
          })
        : await resolveMultiHopDirectUrl(rawUrl, {
            referer: safeReferer,
            maxHops: 10,
            timeoutMs: 12_000,
          });
      if (!result.ok) {
        const errMsg = String(result.error || '');
        const movieIdForExpiry =
          typeof req.body?.movieId === 'string'
            ? req.body.movieId.trim()
            : typeof req.query.movieId === 'string'
            ? req.query.movieId.trim()
            : '';
        if (movieIdForExpiry && /(404|410|403|expired|not found|dead|deleted)/i.test(errMsg)) {
          markIndexedMovieLinkExpired(movieIdForExpiry, errMsg || 'Direct link expired');
        }
      }
      res.status(result.ok ? 200 : 422).json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops: [],
        error: sanitizeErrorMessage(err, 'Failed to unwrap direct link.'),
      });
    }
  };

  app.post('/api/movies/resolve-direct', handleResolveDirect);
  app.get('/api/movies/resolve-direct', handleResolveDirect);

  // 10. Server-Side Cookie/Referer Token Proxy for Direct & Google Drive Movie Streams (Range + optional ?remux=1)
  app.get('/api/movies/direct-stream/:token', async (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim().toLowerCase();
    if (!/^[a-f0-9]{16,64}$/.test(token)) {
      res.status(400).json({ error: 'Invalid direct stream token.' });
      return;
    }

    const session = getDirectStreamSession(token);
    if (!session || !(await assertSafeExternalUrlWithDns(session.finalUrl))) {
      res.status(404).json({ error: 'Direct stream session expired or unavailable.' });
      return;
    }

    const wantsDownload = String(req.query.download || '') === '1';
    const wantsRemux =
      !wantsDownload &&
      String(req.query.remux || '') === '1' &&
      String(req.query.raw || '') !== '1';
    if (wantsRemux) {
      const releaseTranscodeSlot = tryAcquireTranscodeSlot();
      if (!releaseTranscodeSlot) {
        res.status(503).json({ error: 'Transcoder busy. Please retry in a few seconds.' });
        return;
      }
      const startSecRaw = Number(req.query.startSec);
      const startSec = Number.isFinite(startSecRaw) && startSecRaw > 0 ? Math.min(86_400, Math.floor(startSecRaw)) : 0;
      const audioIdxRaw = Number(req.query.audioIdx);
      const audioIdx = Number.isInteger(audioIdxRaw) && audioIdxRaw >= 0 && audioIdxRaw <= 32 ? audioIdxRaw : 0;
      const forceTranscode = req.query.forceTranscode === '1' || req.query.sw === '1';
      const ffmpegBin = findFfmpegBin();
      const localInputUrl = `http://127.0.0.1:${req.socket.localPort || process.env.PORT || 3000}/api/movies/direct-stream/${token}?raw=1`;

      const canCopyVideo = !forceTranscode && inferCanCopyVideoFromName(session.filename || session.finalUrl);
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'http,tcp',
        '-fflags',
        '+nobuffer+genpts+discardcorrupt',
        '-probesize',
        '1000000',
        '-analyzeduration',
        '1000000',
        '-flush_packets',
        '1',
      ];
      if (startSec > 0) args.push('-ss', String(startSec));
      args.push('-i', localInputUrl, '-map', '0:v:0?', '-map', `0:a:${audioIdx}?`);
      if (canCopyVideo) {
        args.push('-c:v', 'copy');
      } else {
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-vf',
          "scale='min(1280,iw)':-2",
          '-threads',
          '0',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '23',
          '-g',
          '48'
        );
      }
      args.push(
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-f',
        'mp4',
        'pipe:1'
      );

      const ff = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let headersSent = false;
      ff.stderr.resume();
      ff.stderr.on('error', () => {});

      const cleanup = () => {
        clearTimeout(startupTimer);
        releaseTranscodeSlot();
        if (!ff.killed) {
          try {
            ff.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }
      };
      const startupTimer = setTimeout(() => {
        if (headersSent) return;
        cleanup();
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({ error: 'Direct stream remux timed out.' });
        }
      }, 14_000);

      req.on('close', cleanup);
      res.on('close', cleanup);
      res.on('error', cleanup);
      ff.stdout.on('error', cleanup);
      ff.on('error', () => {
        cleanup();
        if (!res.writableEnded && !headersSent && !res.headersSent) {
          res.status(500).json({ error: 'Transcoder unavailable.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });

      ff.stdout.on('data', (chunk: Buffer) => {
        if (!headersSent && !res.headersSent) {
          headersSent = true;
          clearTimeout(startupTimer);
          res.status(200);
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Content-Security-Policy', "default-src 'none'");
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.setHeader('Cache-Control', 'no-store');
        }
        if (!res.writableEnded) {
          const ok = res.write(chunk);
          if (!ok && !ff.stdout.destroyed) {
            ff.stdout.pause();
            res.once('drain', () => {
              if (!ff.killed && !ff.stdout.destroyed && !res.writableEnded) {
                ff.stdout.resume();
              }
            });
          }
        }
      });

      ff.on('close', () => {
        clearTimeout(startupTimer);
        releaseTranscodeSlot();
        if (!res.writableEnded) {
          if (!headersSent && !res.headersSent) res.status(502);
          res.end();
        }
      });
      return;
    }

    const ac = new AbortController();
    const connectTimeout = setTimeout(() => ac.abort(), 16_000);
    let nodeStream: Readable | null = null;
    let upstreamReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    const cleanup = () => {
      clearTimeout(connectTimeout);
      ac.abort();
      if (upstreamReader) {
        upstreamReader.cancel().catch(() => {});
        upstreamReader = null;
      }
      if (nodeStream && !nodeStream.destroyed) {
        nodeStream.destroy();
      }
    };
    req.on('close', cleanup);
    res.on('close', cleanup);

    try {
      let currentUrl = session.finalUrl;
      const cookiesByHost = new Map<string, Map<string, string>>();
      if (session.cookieHeader) {
        try {
          const initialHost = new URL(session.finalUrl).hostname.toLowerCase().replace(/\.+$/, '');
          const map = new Map<string, string>();
          for (const part of session.cookieHeader.split(';')) {
            const p = part.trim();
            const eq = p.indexOf('=');
            if (eq > 0) map.set(p.slice(0, eq).trim(), p.slice(eq + 1).trim());
          }
          if (initialHost && map.size > 0) cookiesByHost.set(initialHost, map);
        } catch {
          // Ignore malformed initial URL
        }
      }

      const getScopedCookieHeader = (targetUrl: string): string | undefined => {
        try {
          const host = new URL(targetUrl).hostname.toLowerCase().replace(/\.+$/, '');
          const matched = new Map<string, string>();
          for (const [domain, map] of cookiesByHost.entries()) {
            if (host === domain || host.endsWith(`.${domain}`)) {
              for (const [k, v] of map.entries()) matched.set(k, v);
            }
          }
          if (matched.size === 0) return undefined;
          return Array.from(matched.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        } catch {
          return undefined;
        }
      };

      const ingestScopedCookies = (respHeaders: Headers, reqUrl: string) => {
        let reqHost = '';
        try {
          reqHost = new URL(reqUrl).hostname.toLowerCase().replace(/\.+$/, '');
        } catch {
          return;
        }
        if (!reqHost) return;
        const hdrs = respHeaders as Headers & { getSetCookie?: () => string[] };
        const setCookies =
          typeof hdrs.getSetCookie === 'function'
            ? hdrs.getSetCookie()
            : respHeaders.get('set-cookie')
            ? [respHeaders.get('set-cookie') as string]
            : [];
        for (const sc of setCookies) {
          const parts = sc.split(';').map((x) => x.trim()).filter(Boolean);
          const first = parts[0] || '';
          const eq = first.indexOf('=');
          if (eq <= 0) continue;
          const name = first.slice(0, eq).trim();
          const val = first.slice(eq + 1).trim();
          if (!name) continue;
          let domainKey = reqHost;
          for (const attr of parts.slice(1)) {
            if (attr.toLowerCase().startsWith('domain=')) {
              const cand = attr.slice(7).trim().toLowerCase().replace(/^\.+|\.+$/g, '');
              if (cand && cand.includes('.') && (reqHost === cand || reqHost.endsWith(`.${cand}`))) {
                domainKey = cand;
              }
            }
          }
          let map = cookiesByHost.get(domainKey);
          if (!map) {
            map = new Map<string, string>();
            cookiesByHost.set(domainKey, map);
          }
          map.set(name, val);
        }
      };

      let upstream: globalThis.Response | null = null;

      for (let hop = 0; hop < 6; hop++) {
        if (!(await assertSafeExternalUrlWithDns(currentUrl))) {
          clearTimeout(connectTimeout);
          res.status(403).json({ error: 'Blocked unsafe upstream redirect.' });
          return;
        }
        const headers: Record<string, string> = {
          'User-Agent': session.userAgent || getDefaultBrowserUa(),
          Accept: '*/*',
        };
        const sanitizedRange = sanitizeHttpRangeHeader(req.headers.range);
        if (sanitizedRange) headers.Range = sanitizedRange;
        const scopedCookie = getScopedCookieHeader(currentUrl);
        if (scopedCookie) headers.Cookie = scopedCookie;
        if (session.referer && isSafeExternalHttpUrl(session.referer) && !/[\r\n]/.test(session.referer)) {
          headers.Referer = session.referer;
          if (isNetMirrorRelatedUrl(currentUrl) || /123movienow\.cc/i.test(session.referer)) {
            try {
              headers.Origin = new URL(session.referer).origin;
            } catch {
              // ignore malformed origin
            }
          }
        }

        const r = await fetchWithSniBypass(currentUrl, {
          headers,
          redirect: 'manual',
          signal: ac.signal,
        });

        ingestScopedCookies(r.headers, currentUrl);

        if (r.status >= 300 && r.status < 400) {
          const loc = r.headers.get('location');
          await r.body?.cancel?.().catch(() => {});
          if (!loc) {
            upstream = r;
            break;
          }
          const nextUrl = new URL(loc, currentUrl).toString();
          if (!(await assertSafeExternalUrlWithDns(nextUrl))) {
            clearTimeout(connectTimeout);
            res.status(403).json({ error: 'Blocked unsafe upstream redirect destination.' });
            return;
          }
          currentUrl = nextUrl;
          continue;
        }

        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (
          r.ok &&
          ct.includes('text/html') &&
          (currentUrl.includes('drive.google.com') || currentUrl.includes('drive.usercontent.google.com'))
        ) {
          const htmlBody = (await r.text()).slice(0, 400_000);
          const parsedConfirm = parseGoogleDriveConfirmHtml(htmlBody, currentUrl);
          if (
            parsedConfirm.downloadUrl &&
            parsedConfirm.downloadUrl !== currentUrl &&
            (await assertSafeExternalUrlWithDns(parsedConfirm.downloadUrl))
          ) {
            currentUrl = parsedConfirm.downloadUrl;
            continue;
          }
          clearTimeout(connectTimeout);
          res.status(502).json({ error: 'Google Drive returned an HTML confirmation wall.' });
          return;
        }

        upstream = r;
        break;
      }

      clearTimeout(connectTimeout);
      if (!upstream) {
        res.status(502).json({ error: 'Too many redirects from direct media host.' });
        return;
      }

      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel?.().catch(() => {});
        res.status(502).json({
          error: `Direct media host returned HTTP ${upstream.status}. Try another source.`,
        });
        return;
      }

      const upstreamType = upstream.headers.get('content-type') || '';
      const mimeOnly = upstreamType.split(';')[0].trim().toLowerCase();
      const blockedMimes = new Set([
        'text/html',
        'application/xhtml+xml',
        'image/svg+xml',
        'text/javascript',
        'application/javascript',
        'application/ecmascript',
        'text/xml',
        'application/xml',
      ]);
      if (blockedMimes.has(mimeOnly) || mimeOnly.startsWith('text/html')) {
        await upstream.body?.cancel?.().catch(() => {});
        res.status(502).json({ error: 'Direct link returned non-media content instead of a video stream.' });
        return;
      }

      if (!upstream.body) {
        res.status(upstream.status).end();
        return;
      }

      // Sniff initial bytes so HTML/JSON error pages served with generic binary MIME types are rejected
      upstreamReader = upstream.body.getReader();
      const firstRead = await upstreamReader.read();
      if (firstRead.done || !firstRead.value || firstRead.value.byteLength === 0) {
        await upstreamReader.cancel().catch(() => {});
        upstreamReader = null;
        res.status(502).json({ error: 'Direct link returned an empty response.' });
        return;
      }
      const firstChunk = firstRead.value;
      const headSample = Buffer.from(firstChunk.subarray(0, 512))
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .trimStart();
      if (
        /^<!doctype\s+html\b|^<html\b|^<head\b|^<body\b|^<script\b|^<svg\b|^<\?xml\b|^\{\s*"(?:error|message|status)"\s*:/i.test(
          headSample
        )
      ) {
        await upstreamReader.cancel().catch(() => {});
        upstreamReader = null;
        res.status(502).json({
          error: 'Direct link returned an HTML/error page instead of video bytes. Try another mirror.',
        });
        return;
      }

      res.status(upstream.status);
      const allowedExplicitMedia =
        mimeOnly.startsWith('video/') ||
        mimeOnly.startsWith('audio/') ||
        mimeOnly === 'application/x-matroska' ||
        mimeOnly === 'application/vnd.apple.mpegurl' ||
        mimeOnly === 'application/x-mpegurl' ||
        mimeOnly === 'application/dash+xml' ||
        mimeOnly === 'application/mp4';

      const effectiveType = allowedExplicitMedia
        ? mimeOnly
        : (session.filename || currentUrl).toLowerCase().includes('.mkv')
        ? 'video/x-matroska'
        : (session.filename || currentUrl).toLowerCase().includes('.webm')
        ? 'video/webm'
        : 'video/mp4';
      res.setHeader('Content-Type', effectiveType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (wantsDownload) {
        const titleHint = typeof req.query.title === 'string' ? req.query.title : undefined;
        const safeFilename = sanitizeMovieDownloadFilename(
          session.filename,
          `${effectiveType} ${currentUrl}`,
          titleHint
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
        );
        res.setHeader('Cache-Control', 'no-store');
      }
      for (const h of ['content-length', 'content-range', 'accept-ranges']) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      const activeReader = upstreamReader;
      nodeStream = Readable.from(
        (async function* () {
          yield Buffer.from(firstChunk);
          while (true) {
            const next = await activeReader.read();
            if (next.done) break;
            yield Buffer.from(next.value);
          }
        })()
      );
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(connectTimeout);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Failed to stream direct movie link.' });
      }
    }
  });

  return { refreshMovieById };
}
