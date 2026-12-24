import { readJsonFile, writeJsonFile } from '../utils/jsonStore.ts';
import {
  getAllMasterCatalogRecords,
  normalizeDbTitleKey,
  type CompactMasterRecord,
} from './tamilMovieDatabase.ts';
import {
  normalizeMovieTitleForMatch,
  scoreTamilMvTopicMatch,
} from './tamilMvDirectResolver.ts';
import {
  rewriteUrlToActiveMirror,
  type MovieMirrorSource,
} from './domainMirrorManager.ts';
import type { MovieStreamOption } from './moviesTypes.ts';

export const MOVIE_LINK_INDEX_FILE = 'movie-link-index.json';
const INDEX_SCHEMA_VERSION = 1;
const MIN_STRICT_MATCH_SCORE = 680;
const DURABLE_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for topicUrl / pendingResolveUrl / magnet
const EPHEMERAL_DIRECT_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours if ONLY ephemeral directUrl is stored
const NOT_FOUND_RETRY_TTL_MS = 24 * 60 * 60 * 1000; // Re-try unfound titles after 24h
const MAX_INDEX_ENTRIES = 12_000;
const DISK_FLUSH_DEBOUNCE_MS = 1200;

export type IndexedLinkStatus = 'ready' | 'expired' | 'not_found';
export type DirectIndexSourceKey =
  | 'tamilmv'
  | 'tamilblasters'
  | 'netmirror'
  | 'moviesda'
  | 'isaidub';
export type CatalogCategoryCode = 'tm' | 'dm' | 'ts' | 'ds';

export interface IndexedMovieLinkEntry {
  movieId: string;
  imdbId?: string;
  title: string;
  year?: string;
  isSeries: boolean;
  category?: CatalogCategoryCode;
  topicUrl?: string;
  topicId?: string;
  sourceTopics?: Partial<Record<DirectIndexSourceKey, string>>;
  source: string;
  streams: MovieStreamOption[];
  indexedAt: number;
  verifiedAt: number;
  lastHitAt?: number;
  expiresAt: number;
  status: IndexedLinkStatus;
  matchScore?: number;
  failCount?: number;
  lastError?: string;
}

interface PersistedLinkIndexFile {
  version: number;
  updatedAt: number;
  entries: IndexedMovieLinkEntry[];
}

export interface LinkIndexLookupQuery {
  movieId?: string;
  imdbId?: string;
  title?: string;
  year?: string;
  isSeries?: boolean;
}

export interface LinkIndexLookupResult {
  found: boolean;
  isExpired: boolean;
  matchedBy?: 'movieId' | 'imdbId' | 'titleYear';
  entry: IndexedMovieLinkEntry | null;
}

export interface TopicIndexCandidate {
  source: string;
  topicId?: string;
  topicUrl: string;
  rawTitle: string;
  cleanName: string;
  year?: string;
  isSeries?: boolean;
  audioLanguages?: string[];
  qualityBadge?: string;
}

export interface LinkIndexerCallbacks {
  harvestForums?: () => Promise<TopicIndexCandidate[]>;
  indexSingleMovie?: (
    record: CompactMasterRecord
  ) => Promise<{
    streams: MovieStreamOption[];
    topicUrl?: string;
    topicId?: string;
    sourceTopics?: Partial<Record<DirectIndexSourceKey, string>>;
    source?: string;
    rateLimited?: boolean;
    transientFailure?: boolean;
    error?: string;
  }>;
}

export interface LinkIndexerStartOptions {
  mode?: 'forums' | 'search' | 'both';
  maxMovies?: number;
  delayMs?: number;
  concurrency?: number;
  yearFrom?: number;
  includeExpired?: boolean;
  retryNotFound?: boolean;
  retryNoDirect?: boolean;
  moviesOnly?: boolean;
  categories?: CatalogCategoryCode[];
  enrichExisting?: boolean;
  forumPages?: number;
  persist?: boolean;
}

export interface SourceCountBreakdown {
  tamilmv: number;
  tamilblasters: number;
  netmirror: number;
  moviesda: number;
  isaidub: number;
}

export interface LinkIndexStats {
  totalCatalog: number;
  indexedTotal: number;
  readyCount: number;
  readyWithStreamsCount: number;
  totalStreamsSaved: number;
  topicOnlyCount: number;
  tamilMvMatchedCount: number;
  sourceCounts: SourceCountBreakdown;
  categoryCounts: {
    tamilMovies: number;
    dubbedMovies: number;
    tamilSeries: number;
    dubbedSeries: number;
  };
  expiredCount: number;
  notFoundCount: number;
  pendingCount: number;
  runner: {
    status: 'idle' | 'running' | 'paused';
    mode: 'forums' | 'search' | 'both' | null;
    concurrency: number;
    processed: number;
    targetTotal: number;
    newlyIndexed: number;
    directStreamLinksAdded: number;
    forumMatchesAdded: number;
    rateLimitPauses: number;
    bySource: SourceCountBreakdown;
    lastTitle: string;
    lastError: string;
    startedAt: number;
    finishedAt: number;
  };
  updatedAt: number;
}

const byMovieId = new Map<string, IndexedMovieLinkEntry>();
const byImdbId = new Map<string, string>(); // imdbId -> movieId
const byTitleYearKind = new Map<string, string>(); // normTitle|year|m/s -> movieId
const byTopicId = new Map<string, string>(); // topicId -> movieId

let hydrated = false;
let lastFileUpdatedAt = 0;
let flushTimer: NodeJS.Timeout | null = null;
let diskDirty = false;

let activeRunCancel = false;
let activeRunPromise: Promise<LinkIndexStats> | null = null;

const emptySourceCounts = (): SourceCountBreakdown => ({
  tamilmv: 0,
  tamilblasters: 0,
  netmirror: 0,
  moviesda: 0,
  isaidub: 0,
});

const SOURCE_DISPLAY_LABEL: Record<DirectIndexSourceKey, string> = {
  tamilmv: '1TamilMV',
  tamilblasters: '1TamilBlasters',
  netmirror: 'NetMirror',
  moviesda: 'Moviesda',
  isaidub: 'isaiDub',
};

const SOURCE_PRIORITY_ORDER: DirectIndexSourceKey[] = [
  'tamilmv',
  'netmirror',
  'tamilblasters',
  'moviesda',
  'isaidub',
];

const runnerState: LinkIndexStats['runner'] = {
  status: 'idle',
  mode: null,
  concurrency: 1,
  processed: 0,
  targetTotal: 0,
  newlyIndexed: 0,
  directStreamLinksAdded: 0,
  forumMatchesAdded: 0,
  rateLimitPauses: 0,
  bySource: emptySourceCounts(),
  lastTitle: '',
  lastError: '',
  startedAt: 0,
  finishedAt: 0,
};

function makeTitleYearKey(title: string, year: string | undefined, isSeries: boolean): string {
  const norm = normalizeDbTitleKey(title) || normalizeMovieTitleForMatch(title);
  if (!norm) return '';
  const yr = year?.match(/\b(19\d{2}|20\d{2})\b/)?.[1] || '';
  return `${norm}|${yr}|${isSeries ? 's' : 'm'}`;
}

function mirrorSourceForUrl(rawUrl?: string): MovieMirrorSource | null {
  if (!rawUrl) return null;
  const lower = rawUrl.toLowerCase();
  if (lower.includes('1tamilmv.')) return 'tamilmv';
  if (lower.includes('1tamilblasters.') || lower.includes('tamilblasters.')) return 'tamilblasters';
  if (lower.includes('netmirror.')) return 'netmirror';
  if (lower.includes('moviesda')) return 'moviesda';
  if (lower.includes('isaidub') || lower.includes('isaiidub')) return 'isaidub';
  return null;
}

export function rewriteUrlToLatestMirror(rawUrl?: string): string | undefined {
  if (!rawUrl) return rawUrl;
  const src = mirrorSourceForUrl(rawUrl);
  if (!src) return rawUrl;
  return rewriteUrlToActiveMirror(src, rawUrl);
}

const MAX_STREAMS_PER_ENTRY = 1;
const MAX_INDEX_STREAM_SIZE_GB = 5.0;
const BLOCKED_TORRENT_SOURCE_RX =
  /\b(torrentsdb|torrentio|mediafusion|comet|yts|tpb|piratebay|1337x|eztv|kickass|nyaa|knaben|bitsearch|torrentgalaxy)\b/i;
const OTHER_RESOLUTION_RX = /^(?:4k|2160p|1440p|720p|576p|480p|360p)$/i;
const REMUX_OR_DISC_RX = /\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b/i;
const STREAM_SIZE_RX = /(\d+(?:\.\d+)?)\s*(GB|GIB|MB|MIB)\b/i;

export function extractStreamSizeGbForIndex(
  st: MovieStreamOption | null | undefined
): number | null {
  if (!st || typeof st !== 'object') return null;
  const candidates = [st.sizeLabel, st.displayTitle, st.title, st.filename];
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const match = STREAM_SIZE_RX.exec(raw);
    if (!match) continue;
    const num = Number(match[1]);
    if (!Number.isFinite(num) || num <= 0) continue;
    return /M/i.test(match[2]) ? num / 1024 : num;
  }
  return null;
}

export function isLocked1080pUnder5GbStream(
  st: MovieStreamOption | null | undefined
): boolean {
  if (!st || typeof st !== 'object') return false;
  const text = `${st.displayTitle || ''} ${st.title || ''} ${st.filename || ''}`;
  if (REMUX_OR_DISC_RX.test(text)) return false;

  const q = (st.qualityLabel || '').trim();
  if (OTHER_RESOLUTION_RX.test(q)) return false;
  const has1080p =
    /\b1080p\b/i.test(q) ||
    (/\b1080p\b/i.test(text) && !/\b(?:2160p|4k|1440p|720p|576p|480p|360p)\b/i.test(text));
  if (!has1080p) return false;

  const sizeGb = extractStreamSizeGbForIndex(st);
  if (sizeGb !== null && (sizeGb <= 0 || sizeGb > MAX_INDEX_STREAM_SIZE_GB)) {
    return false;
  }
  return true;
}

function scoreLocked1080pStream(st: MovieStreamOption): number {
  let score = 0;
  if (st.directUrl && st.directUrl.trim().length > 0) score += 2000;
  if (st.isGoogleDrive) score += 450;
  const src = classifyStreamSource(st);
  if (src === 'netmirror') score += 320;
  else if (src === 'tamilmv') score += 280;
  else if (src === 'tamilblasters') score += 240;
  else if (src === 'moviesda' || src === 'isaidub') score += 260;

  if (st.isPureTamil) score += 160;
  else if (st.isTamilOrDual) score += 110;

  const sizeGb = extractStreamSizeGbForIndex(st);
  if (sizeGb !== null) {
    if (sizeGb <= 3.5) score += 220;
    else if (sizeGb <= MAX_INDEX_STREAM_SIZE_GB) score += 110;
  }

  const text = `${st.displayTitle || ''} ${st.title || ''} ${st.filename || ''}`;
  if (/\b(?:x265|hevc|h\.?265|10[\s-]?bit)\b/i.test(text)) score += 70;
  if (/\btrue[\s._-]*web[\s._-]*dl\b/i.test(text)) score += 60;
  return score;
}

export function classifyTopicUrlSource(rawUrl?: string): DirectIndexSourceKey | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  if (lower.includes('1tamilmv.') && /\/forums\/topic\/\d+/i.test(lower)) return 'tamilmv';
  if (lower.includes('1tamilblasters.') || lower.includes('tamilblasters.')) return 'tamilblasters';
  if (lower.includes('netmirror.') || lower.includes('123movienow.')) return 'netmirror';
  if (lower.includes('moviesda')) return 'moviesda';
  if (lower.includes('isaidub') || lower.includes('isaiidub')) return 'isaidub';
  return null;
}

export function isTamilMvTopicUrl(rawUrl?: string): boolean {
  return classifyTopicUrlSource(rawUrl) === 'tamilmv';
}

export function isSourceAllowedForCategory(
  src: DirectIndexSourceKey | null,
  category?: CatalogCategoryCode
): boolean {
  if (!src) return false;
  if (!category) return true;
  if (category === 'ts') return src === 'moviesda';
  if (category === 'ds') return src === 'isaidub';
  return src === 'tamilmv' || src === 'tamilblasters' || src === 'netmirror';
}

export function isDirectTopicUrlAllowed(
  rawUrl?: string,
  category?: CatalogCategoryCode
): boolean {
  return isSourceAllowedForCategory(classifyTopicUrlSource(rawUrl), category);
}

export function classifyStreamSource(
  st: MovieStreamOption | null | undefined
): DirectIndexSourceKey | null {
  if (!st || typeof st !== 'object') return null;
  // Strictly exclude all torrent / magnet streams
  if (st.infoHash && st.infoHash.trim().length > 0) return null;
  const candidateUrls = [st.directUrl, st.pendingResolveUrl, st.fallbackOpenUrl].filter(
    (u): u is string => typeof u === 'string' && u.trim().length > 0
  );
  if (candidateUrls.length === 0) return null;
  if (candidateUrls.some((u) => u.trim().toLowerCase().startsWith('magnet:'))) return null;

  const sourceText = `${st.sourceAddon || ''} ${st.providerName || ''}`.toLowerCase();
  if (BLOCKED_TORRENT_SOURCE_RX.test(sourceText)) return null;

  if (sourceText.includes('tamilblasters') || sourceText.includes('1tamilblasters')) {
    return 'tamilblasters';
  }
  if (sourceText.includes('tamilmv') || sourceText.includes('1tamilmv')) {
    return 'tamilmv';
  }
  if (sourceText.includes('netmirror')) {
    return 'netmirror';
  }
  if (sourceText.includes('moviesda')) {
    return 'moviesda';
  }
  if (sourceText.includes('isaidub') || sourceText.includes('isaiidub')) {
    return 'isaidub';
  }
  return null;
}

export function isDirectNonTorrentStreamAllowed(
  st: MovieStreamOption | null | undefined,
  category?: CatalogCategoryCode
): boolean {
  return (
    isSourceAllowedForCategory(classifyStreamSource(st), category) &&
    isLocked1080pUnder5GbStream(st)
  );
}

/**
 * Only non-torrent, non-magnet 1TamilMV direct/resolve links pass this helper.
 */
export function isTamilMvOnlyStream(st: MovieStreamOption | null | undefined): boolean {
  return classifyStreamSource(st) === 'tamilmv';
}

function buildSourceLabelFromKeys(keys: Iterable<DirectIndexSourceKey>): string {
  const present = new Set<DirectIndexSourceKey>(keys);
  const ordered = SOURCE_PRIORITY_ORDER.filter((k) => present.has(k)).map(
    (k) => SOURCE_DISPLAY_LABEL[k]
  );
  return ordered.length > 0 ? ordered.join('+') : 'Unmatched';
}

function inferEntryCategory(
  rawCat: unknown,
  isSeries: boolean
): CatalogCategoryCode {
  if (rawCat === 'tm' || rawCat === 'dm' || rawCat === 'ts' || rawCat === 'ds') {
    return rawCat;
  }
  return isSeries ? 'ts' : 'tm';
}

/**
 * Removes short-lived in-memory stream session tokens before persisting to disk,
 * rejects all torrent/magnet and disallowed sources for the item's category,
 * and keeps only durable direct/resolve links from allowed sources:
 * - Movies (tm/dm): 1TamilMV, 1TamilBlasters, NetMirror
 * - Tamil Series (ts): Moviesda
 * - Dubbed Series (ds): isaiDub
 */
export function sanitizeStreamsForIndex(
  streams: MovieStreamOption[],
  category?: CatalogCategoryCode
): MovieStreamOption[] {
  const out: MovieStreamOption[] = [];
  const seen = new Set<string>();
  for (const st of streams) {
    if (!isDirectNonTorrentStreamAllowed(st, category)) continue;

    const dedupeKey = st.pendingResolveUrl
      ? `p:${st.pendingResolveUrl}`
      : st.directUrl
      ? `d:${st.directUrl}`
      : `f:${st.fallbackOpenUrl}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const rawDirectUrl = typeof st.directUrl === 'string' ? st.directUrl.trim() : '';
    const persistedDirectUrl = /^https?:\/\//i.test(rawDirectUrl) ? rawDirectUrl : undefined;
    const clean: MovieStreamOption = {
      ...st,
      directUrl: persistedDirectUrl,
      directStreamToken: undefined,
      infoHash: undefined,
      fileIdx: undefined,
      referer: rewriteUrlToLatestMirror(st.referer),
      pendingResolveUrl: rewriteUrlToLatestMirror(st.pendingResolveUrl),
      fallbackOpenUrl: rewriteUrlToLatestMirror(st.fallbackOpenUrl),
    };
    out.push(clean);
  }
  out.sort((a, b) => scoreLocked1080pStream(b) - scoreLocked1080pStream(a));
  return out.slice(0, MAX_STREAMS_PER_ENTRY);
}

export function rewriteIndexedStreamsToActiveMirrors(
  streams: MovieStreamOption[]
): MovieStreamOption[] {
  return streams.map((st) => ({
    ...st,
    directStreamToken: undefined,
    referer: rewriteUrlToLatestMirror(st.referer),
    pendingResolveUrl: rewriteUrlToLatestMirror(st.pendingResolveUrl),
    fallbackOpenUrl: rewriteUrlToLatestMirror(st.fallbackOpenUrl),
  }));
}

export function computeEntryExpiryMs(
  streams: MovieStreamOption[],
  topicUrl: string | undefined,
  status: IndexedLinkStatus,
  now = Date.now()
): number {
  if (status === 'not_found') return now + NOT_FOUND_RETRY_TTL_MS;
  if (status === 'expired') return now - 1;

  const hasDurable =
    Boolean(topicUrl) ||
    streams.some((s) => Boolean(s.pendingResolveUrl || s.infoHash || s.fallbackOpenUrl));
  if (hasDurable) return now + DURABLE_LINK_TTL_MS;
  return now + EPHEMERAL_DIRECT_TTL_MS;
}

function unindexEntry(entry: IndexedMovieLinkEntry): void {
  if (entry.imdbId && byImdbId.get(entry.imdbId) === entry.movieId) {
    byImdbId.delete(entry.imdbId);
  }
  const tyKey = makeTitleYearKey(entry.title, entry.year, entry.isSeries);
  if (tyKey && byTitleYearKind.get(tyKey) === entry.movieId) {
    byTitleYearKind.delete(tyKey);
  }
  if (entry.topicId && byTopicId.get(entry.topicId) === entry.movieId) {
    byTopicId.delete(entry.topicId);
  }
}

function indexEntryRefs(entry: IndexedMovieLinkEntry): void {
  if (entry.imdbId && /^tt\d{5,12}$/.test(entry.imdbId)) {
    byImdbId.set(entry.imdbId, entry.movieId);
  }
  const tyKey = makeTitleYearKey(entry.title, entry.year, entry.isSeries);
  if (tyKey) {
    byTitleYearKind.set(tyKey, entry.movieId);
  }
  if (entry.topicId && /^\d{1,12}$/.test(entry.topicId)) {
    byTopicId.set(entry.topicId, entry.movieId);
  }
}

function collectEntrySourceKeys(
  streams: MovieStreamOption[],
  sourceTopics?: Partial<Record<DirectIndexSourceKey, string>>,
  topicUrl?: string
): Set<DirectIndexSourceKey> {
  const keys = new Set<DirectIndexSourceKey>();
  for (const st of streams) {
    const s = classifyStreamSource(st);
    if (s) keys.add(s);
  }
  if (sourceTopics) {
    for (const [k, v] of Object.entries(sourceTopics)) {
      if (v && classifyTopicUrlSource(v) === k) {
        keys.add(k as DirectIndexSourceKey);
      }
    }
  }
  const tSrc = classifyTopicUrlSource(topicUrl);
  if (tSrc) keys.add(tSrc);
  return keys;
}

function hydrateIndexFromDisk(): void {
  if (hydrated) return;
  hydrated = true;
  const saved = readJsonFile<PersistedLinkIndexFile>(MOVIE_LINK_INDEX_FILE);
  if (!saved || !Array.isArray(saved.entries)) return;
  lastFileUpdatedAt = Number(saved.updatedAt) || 0;
  let prunedOnHydrate = false;
  for (const raw of saved.entries) {
    if (!raw || typeof raw.movieId !== 'string' || !raw.movieId.trim()) continue;
    const isSeries = Boolean(raw.isSeries);
    const category = inferEntryCategory(raw.category, isSeries);
    const rawTopic = rewriteUrlToLatestMirror(raw.topicUrl);
    const validTopic = isDirectTopicUrlAllowed(rawTopic, category) ? rawTopic : undefined;

    const cleanSourceTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
    if (raw.sourceTopics && typeof raw.sourceTopics === 'object') {
      for (const [k, val] of Object.entries(raw.sourceTopics)) {
        if (typeof val !== 'string' || !val.trim()) continue;
        const rewritten = rewriteUrlToLatestMirror(val);
        const src = classifyTopicUrlSource(rewritten);
        if (src && src === k && isSourceAllowedForCategory(src, category) && rewritten) {
          cleanSourceTopics[src] = rewritten;
        }
      }
    }
    if (validTopic) {
      const tSrc = classifyTopicUrlSource(validTopic);
      if (tSrc && !cleanSourceTopics[tSrc]) {
        cleanSourceTopics[tSrc] = validTopic;
      }
    }

    const cleanStreams = Array.isArray(raw.streams)
      ? sanitizeStreamsForIndex(raw.streams, category)
      : [];
    const primaryTopic =
      validTopic ||
      SOURCE_PRIORITY_ORDER.map((k) => cleanSourceTopics[k]).find((u): u is string => Boolean(u));

    const hadInvalid =
      (Array.isArray(raw.streams) && cleanStreams.length !== raw.streams.length) ||
      Boolean(raw.topicUrl && !validTopic) ||
      (raw.status === 'ready' && cleanStreams.length === 0 && !primaryTopic);
    if (hadInvalid) prunedOnHydrate = true;

    // Drop previously saved invalid ready entries (keep not_found records so indexer won't spam them)
    if (raw.status === 'ready' && cleanStreams.length === 0 && !primaryTopic) {
      continue;
    }

    const sourceKeys = collectEntrySourceKeys(cleanStreams, cleanSourceTopics, primaryTopic);
    const entry: IndexedMovieLinkEntry = {
      movieId: raw.movieId.trim(),
      imdbId: typeof raw.imdbId === 'string' && raw.imdbId.trim() ? raw.imdbId.trim() : undefined,
      title: String(raw.title || '').trim(),
      year: typeof raw.year === 'string' && raw.year.trim() ? raw.year.trim() : undefined,
      isSeries,
      category,
      topicUrl: primaryTopic,
      topicId:
        cleanSourceTopics.tamilmv
          ? typeof raw.topicId === 'string' && raw.topicId.trim()
            ? raw.topicId.trim()
            : /\/forums\/topic\/(\d+)-/i.exec(cleanSourceTopics.tamilmv)?.[1]
          : undefined,
      sourceTopics: Object.keys(cleanSourceTopics).length > 0 ? cleanSourceTopics : undefined,
      source: buildSourceLabelFromKeys(sourceKeys),
      streams: cleanStreams,
      indexedAt: Number(raw.indexedAt) || Date.now(),
      verifiedAt: Number(raw.verifiedAt) || Number(raw.indexedAt) || Date.now(),
      lastHitAt: Number(raw.lastHitAt) || undefined,
      expiresAt: Number(raw.expiresAt) || Date.now() + DURABLE_LINK_TTL_MS,
      status:
        raw.status === 'expired' || raw.status === 'not_found' || raw.status === 'ready'
          ? raw.status
          : cleanStreams.length > 0 || primaryTopic
          ? 'ready'
          : 'not_found',
      matchScore: typeof raw.matchScore === 'number' ? raw.matchScore : undefined,
      failCount: typeof raw.failCount === 'number' ? raw.failCount : 0,
      lastError: typeof raw.lastError === 'string' ? raw.lastError : undefined,
    };
    byMovieId.set(entry.movieId, entry);
    indexEntryRefs(entry);
  }
  if (prunedOnHydrate) {
    scheduleDiskFlush();
  }
}

export function flushLinkIndexToDiskNow(): boolean {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!hydrated) return true;
  if (byMovieId.size > MAX_INDEX_ENTRIES) {
    const sorted = Array.from(byMovieId.values()).sort(
      (a, b) => (b.lastHitAt || b.verifiedAt) - (a.lastHitAt || a.verifiedAt)
    );
    const keep = sorted.slice(0, MAX_INDEX_ENTRIES);
    byMovieId.clear();
    byImdbId.clear();
    byTitleYearKind.clear();
    byTopicId.clear();
    for (const item of keep) {
      byMovieId.set(item.movieId, item);
      indexEntryRefs(item);
    }
  }
  lastFileUpdatedAt = Date.now();
  const payload: PersistedLinkIndexFile = {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: lastFileUpdatedAt,
    entries: Array.from(byMovieId.values()),
  };
  const ok = writeJsonFile(MOVIE_LINK_INDEX_FILE, payload);
  if (ok) diskDirty = false;
  return ok;
}

function scheduleDiskFlush(): void {
  diskDirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (diskDirty) flushLinkIndexToDiskNow();
  }, DISK_FLUSH_DEBOUNCE_MS);
  flushTimer.unref?.();
}

export function lookupIndexedMovieLink(query: LinkIndexLookupQuery): LinkIndexLookupResult {
  hydrateIndexFromDisk();
  const now = Date.now();
  const movieId = (query.movieId || '').trim();
  const imdbId = (query.imdbId || '').trim();
  let matchedBy: LinkIndexLookupResult['matchedBy'];
  let entry: IndexedMovieLinkEntry | undefined;

  if (movieId && byMovieId.has(movieId)) {
    entry = byMovieId.get(movieId);
    matchedBy = 'movieId';
  } else if (imdbId && byImdbId.has(imdbId)) {
    const id = byImdbId.get(imdbId)!;
    entry = byMovieId.get(id);
    matchedBy = 'imdbId';
  } else if (query.title && query.title.trim().length >= 2) {
    const tyKey = makeTitleYearKey(query.title, query.year, Boolean(query.isSeries));
    if (tyKey && byTitleYearKind.has(tyKey)) {
      entry = byMovieId.get(byTitleYearKind.get(tyKey)!);
      matchedBy = 'titleYear';
    }
  }

  if (!entry) {
    return { found: false, isExpired: false, entry: null };
  }

  const isExpired =
    entry.status === 'expired' ||
    entry.status === 'not_found' ||
    entry.expiresAt <= now;

  if (!isExpired) {
    entry.lastHitAt = now;
  }

  const rewrittenTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
  if (entry.sourceTopics) {
    for (const [k, v] of Object.entries(entry.sourceTopics)) {
      const rw = rewriteUrlToLatestMirror(v);
      if (rw) rewrittenTopics[k as DirectIndexSourceKey] = rw;
    }
  }

  return {
    found: true,
    isExpired,
    matchedBy,
    entry: {
      ...entry,
      topicUrl: rewriteUrlToLatestMirror(entry.topicUrl),
      sourceTopics: Object.keys(rewrittenTopics).length > 0 ? rewrittenTopics : undefined,
      streams: rewriteIndexedStreamsToActiveMirrors(entry.streams),
    },
  };
}

export function upsertIndexedMovieLink(
  input: {
    movieId: string;
    imdbId?: string;
    title: string;
    year?: string;
    isSeries: boolean;
    category?: CatalogCategoryCode;
    topicUrl?: string;
    topicId?: string;
    sourceTopics?: Partial<Record<DirectIndexSourceKey, string>>;
    source: string;
    streams: MovieStreamOption[];
    matchScore?: number;
    lastError?: string;
  },
  options: { persist?: boolean } = {}
): IndexedMovieLinkEntry | null {
  hydrateIndexFromDisk();
  const movieId = (input.movieId || '').trim();
  const title = (input.title || '').trim();
  if (!movieId || title.length < 1) return null;

  const prev = byMovieId.get(movieId);
  const now = Date.now();
  const category = inferEntryCategory(input.category || prev?.category, Boolean(input.isSeries));

  const mergedSourceTopics: Partial<Record<DirectIndexSourceKey, string>> = {};
  const addTopicIfValid = (raw?: string, expectedKey?: DirectIndexSourceKey) => {
    if (!raw || typeof raw !== 'string') return;
    const rewritten = rewriteUrlToLatestMirror(raw);
    const src = classifyTopicUrlSource(rewritten);
    if (!src || !rewritten) return;
    if (expectedKey && src !== expectedKey) return;
    if (!isSourceAllowedForCategory(src, category)) return;
    mergedSourceTopics[src] = rewritten;
  };

  if (prev?.sourceTopics) {
    for (const [k, v] of Object.entries(prev.sourceTopics)) {
      addTopicIfValid(v, k as DirectIndexSourceKey);
    }
  }
  addTopicIfValid(prev?.topicUrl);
  if (input.sourceTopics) {
    for (const [k, v] of Object.entries(input.sourceTopics)) {
      addTopicIfValid(v, k as DirectIndexSourceKey);
    }
  }
  addTopicIfValid(input.topicUrl);

  const incomingCleanStreams = sanitizeStreamsForIndex(input.streams || [], category);
  const prevCleanStreams =
    prev && prev.status === 'ready' && prev.expiresAt > now && prev.streams.length > 0
      ? sanitizeStreamsForIndex(prev.streams, category)
      : [];

  // Lock 1 valid 1080p <= 5GB stream per title: once locked, keep it without accumulating extra links
  const mergedStreams =
    prevCleanStreams.length > 0
      ? prevCleanStreams.slice(0, MAX_STREAMS_PER_ENTRY)
      : incomingCleanStreams.slice(0, MAX_STREAMS_PER_ENTRY);

  const cleanTopicUrl =
    (isDirectTopicUrlAllowed(rewriteUrlToLatestMirror(input.topicUrl), category)
      ? rewriteUrlToLatestMirror(input.topicUrl)
      : undefined) ||
    SOURCE_PRIORITY_ORDER.map((k) => mergedSourceTopics[k]).find((u): u is string => Boolean(u));

  const cleanTopicId = mergedSourceTopics.tamilmv
    ? (isTamilMvTopicUrl(input.topicUrl) ? input.topicId : undefined) ||
      prev?.topicId ||
      /\/forums\/topic\/(\d+)-/i.exec(mergedSourceTopics.tamilmv)?.[1]
    : undefined;

  // Strictly refuse to save torrent-only, non-1080p, >5GB, or disallowed-source results without a valid topic
  if (mergedStreams.length === 0 && !cleanTopicUrl) {
    return null;
  }

  if (prev) unindexEntry(prev);

  const sourceKeys = collectEntrySourceKeys(mergedStreams, mergedSourceTopics, cleanTopicUrl);
  const status: IndexedLinkStatus = 'ready';

  const entry: IndexedMovieLinkEntry = {
    movieId,
    imdbId: input.imdbId || prev?.imdbId || (/^tt\d{5,12}$/.test(movieId) ? movieId : undefined),
    title,
    year: input.year || prev?.year,
    isSeries: Boolean(input.isSeries),
    category,
    topicUrl: cleanTopicUrl,
    topicId: cleanTopicId,
    sourceTopics: Object.keys(mergedSourceTopics).length > 0 ? mergedSourceTopics : undefined,
    source: buildSourceLabelFromKeys(sourceKeys),
    streams: mergedStreams,
    indexedAt: prev?.indexedAt || now,
    verifiedAt: now,
    lastHitAt: prev?.lastHitAt || now,
    expiresAt: computeEntryExpiryMs(mergedStreams, cleanTopicUrl, status, now),
    status,
    matchScore: input.matchScore ?? prev?.matchScore,
    failCount: 0,
    lastError: mergedStreams.length > 0 ? undefined : input.lastError,
  };

  byMovieId.set(movieId, entry);
  indexEntryRefs(entry);

  if (options.persist !== false) {
    scheduleDiskFlush();
  }
  return entry;
}

export function markIndexedMovieLinkExpired(
  queryOrMovieId: string | LinkIndexLookupQuery,
  reason = 'Link expired or unreachable',
  options: { persist?: boolean } = {}
): IndexedMovieLinkEntry | null {
  hydrateIndexFromDisk();
  const lookup =
    typeof queryOrMovieId === 'string'
      ? lookupIndexedMovieLink({ movieId: queryOrMovieId })
      : lookupIndexedMovieLink(queryOrMovieId);
  if (!lookup.found || !lookup.entry) return null;

  const stored = byMovieId.get(lookup.entry.movieId);
  if (!stored) return null;

  stored.status = 'expired';
  stored.expiresAt = Date.now() - 1;
  stored.failCount = (stored.failCount || 0) + 1;
  stored.lastError = reason.slice(0, 180);

  if (options.persist !== false) {
    scheduleDiskFlush();
  }
  return { ...stored };
}

export function recordNotFoundInIndex(
  record: CompactMasterRecord,
  reason?: string,
  options: { persist?: boolean } = {}
): void {
  hydrateIndexFromDisk();
  const existing = byMovieId.get(record.i);
  if (existing && existing.status === 'ready' && (existing.streams.length > 0 || existing.topicUrl)) {
    return;
  }
  const now = Date.now();
  const entry: IndexedMovieLinkEntry = {
    movieId: record.i,
    imdbId: /^tt\d{5,12}$/.test(record.i) ? record.i : undefined,
    title: record.n,
    year: record.y ? String(record.y) : undefined,
    isSeries: record.c === 'ts' || record.c === 'ds',
    source: existing?.source || 'Unmatched',
    streams: [],
    indexedAt: existing?.indexedAt || now,
    verifiedAt: now,
    expiresAt: now + NOT_FOUND_RETRY_TTL_MS,
    status: 'not_found',
    failCount: (existing?.failCount || 0) + 1,
    lastError: reason ? reason.slice(0, 160) : undefined,
  };
  byMovieId.set(entry.movieId, entry);
  indexEntryRefs(entry);
  if (options.persist !== false) {
    scheduleDiskFlush();
  }
}

/**
 * Matches bulk-scraped forum/catalog topics (1TamilMV, 1TamilBlasters, Moviesda, etc.)
 * against the 5,043+ catalog records using strict title + sequel + year + movie/series scoring.
 * Never attaches a mismatched movie topic to a catalog record.
 */
export function matchTopicCandidatesToCatalog(
  candidates: TopicIndexCandidate[],
  catalogRecords: CompactMasterRecord[] = getAllMasterCatalogRecords(),
  options: { persist?: boolean } = {}
): { matchedCount: number; updatedMovieIds: string[] } {
  hydrateIndexFromDisk();
  if (!Array.isArray(candidates) || candidates.length === 0 || catalogRecords.length === 0) {
    return { matchedCount: 0, updatedMovieIds: [] };
  }

  // Bucket catalog records by normalized title so matching 1,000 topics against 5,043 movies is instant
  const exactBuckets = new Map<string, CompactMasterRecord[]>();
  const firstTokenBuckets = new Map<string, CompactMasterRecord[]>();
  for (const rec of catalogRecords) {
    const norm = normalizeMovieTitleForMatch(rec.n);
    if (!norm) continue;
    const list = exactBuckets.get(norm) || [];
    list.push(rec);
    exactBuckets.set(norm, list);

    const firstTok = norm.split(' ')[0];
    if (firstTok && firstTok.length >= 2) {
      const fList = firstTokenBuckets.get(firstTok) || [];
      fList.push(rec);
      firstTokenBuckets.set(firstTok, fList);
    }
  }

  let matchedCount = 0;
  const updatedIds = new Set<string>();

  for (const cand of candidates) {
    if (!cand.topicUrl || (!cand.cleanName && !cand.rawTitle)) continue;
    const candSource = classifyTopicUrlSource(cand.topicUrl);
    if (!candSource) continue;
    const candNorm = normalizeMovieTitleForMatch(cand.cleanName || cand.rawTitle);
    if (!candNorm) continue;

    const firstTok = candNorm.split(' ')[0];
    const poolMap = new Map<string, CompactMasterRecord>();
    for (const r of exactBuckets.get(candNorm) || []) poolMap.set(r.i, r);
    for (const r of firstTokenBuckets.get(firstTok) || []) poolMap.set(r.i, r);
    if (poolMap.size === 0) continue;

    let bestRec: CompactMasterRecord | null = null;
    let bestScore = 0;

    for (const rec of poolMap.values()) {
      // Strictly route: Movies -> 1TamilMV/1TamilBlasters/NetMirror, Tamil Series -> Moviesda, Dubbed Series -> isaiDub
      if (!isSourceAllowedForCategory(candSource, rec.c)) continue;
      const recIsSeries = rec.c === 'ts' || rec.c === 'ds';
      const scoreRawTitle =
        cand.isSeries === true && !/\b(series|season|s\d{1,2})\b/i.test(cand.rawTitle)
          ? `${cand.rawTitle} Web Series`
          : cand.rawTitle;
      const score = scoreTamilMvTopicMatch(
        rec.n,
        rec.y ? String(rec.y) : undefined,
        scoreRawTitle,
        cand.cleanName,
        cand.year,
        recIsSeries
      );
      if (score >= MIN_STRICT_MATCH_SCORE && score > bestScore) {
        bestScore = score;
        bestRec = rec;
      }
    }

    if (!bestRec) continue;

    const existing = byMovieId.get(bestRec.i);
    const rewrittenCandUrl = rewriteUrlToLatestMirror(cand.topicUrl);
    if (
      existing &&
      existing.status === 'ready' &&
      existing.sourceTopics?.[candSource] === rewrittenCandUrl &&
      (existing.matchScore || 0) >= bestScore
    ) {
      continue;
    }

    // Never downgrade a verified entry that already has playable streams from this same source with higher score
    if (
      existing &&
      existing.status === 'ready' &&
      existing.sourceTopics?.[candSource] &&
      existing.streams.length > 0 &&
      (existing.matchScore || 0) > bestScore
    ) {
      continue;
    }

    const recIsSeries = bestRec.c === 'ts' || bestRec.c === 'ds';
    const upserted = upsertIndexedMovieLink(
      {
        movieId: bestRec.i,
        imdbId: /^tt\d{5,12}$/.test(bestRec.i) ? bestRec.i : undefined,
        title: bestRec.n,
        year: bestRec.y ? String(bestRec.y) : undefined,
        isSeries: recIsSeries,
        category: bestRec.c,
        topicUrl: cand.topicUrl,
        topicId: candSource === 'tamilmv' ? cand.topicId : undefined,
        sourceTopics: { [candSource]: cand.topicUrl },
        source: SOURCE_DISPLAY_LABEL[candSource],
        streams: existing?.streams || [],
        matchScore: bestScore,
      },
      { persist: false }
    );
    if (upserted) {
      matchedCount++;
      updatedIds.add(upserted.movieId);
    }
  }

  if (matchedCount > 0 && options.persist !== false) {
    scheduleDiskFlush();
  }

  return { matchedCount, updatedMovieIds: Array.from(updatedIds) };
}

export function getLinkIndexStats(): LinkIndexStats {
  hydrateIndexFromDisk();
  const catalog = getAllMasterCatalogRecords();
  let readyCount = 0;
  let readyWithStreamsCount = 0;
  let totalStreamsSaved = 0;
  let topicOnlyCount = 0;
  let expiredCount = 0;
  let notFoundCount = 0;
  const sourceCounts = emptySourceCounts();
  const categoryCounts = {
    tamilMovies: 0,
    dubbedMovies: 0,
    tamilSeries: 0,
    dubbedSeries: 0,
  };
  const now = Date.now();

  for (const entry of byMovieId.values()) {
    if (entry.status === 'expired' || (entry.status === 'ready' && entry.expiresAt <= now)) {
      expiredCount++;
    } else if (entry.status === 'not_found') {
      notFoundCount++;
    } else if (entry.status === 'ready') {
      readyCount++;
      totalStreamsSaved += entry.streams.length;
      if (entry.streams.length > 0) {
        readyWithStreamsCount++;
      } else if (entry.topicUrl) {
        topicOnlyCount++;
      }
      const cat = inferEntryCategory(entry.category, entry.isSeries);
      if (cat === 'tm') categoryCounts.tamilMovies++;
      else if (cat === 'dm') categoryCounts.dubbedMovies++;
      else if (cat === 'ts') categoryCounts.tamilSeries++;
      else if (cat === 'ds') categoryCounts.dubbedSeries++;

      const keys = collectEntrySourceKeys(entry.streams, entry.sourceTopics, entry.topicUrl);
      for (const k of keys) {
        sourceCounts[k]++;
      }
    }
  }

  const totalCatalog = catalog.length;
  const indexedReadyOrTried = Math.min(totalCatalog, readyCount + expiredCount + notFoundCount);

  return {
    totalCatalog,
    indexedTotal: byMovieId.size,
    readyCount,
    readyWithStreamsCount,
    totalStreamsSaved,
    topicOnlyCount,
    tamilMvMatchedCount: sourceCounts.tamilmv,
    sourceCounts,
    categoryCounts,
    expiredCount,
    notFoundCount,
    pendingCount: Math.max(0, totalCatalog - indexedReadyOrTried),
    runner: {
      ...runnerState,
      bySource: { ...runnerState.bySource },
    },
    updatedAt: lastFileUpdatedAt,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function pauseBackgroundLinkIndexer(): LinkIndexStats {
  activeRunCancel = true;
  if (runnerState.status === 'running') {
    runnerState.status = 'paused';
  }
  if (diskDirty) {
    flushLinkIndexToDiskNow();
  }
  return getLinkIndexStats();
}

export async function startBackgroundLinkIndexer(
  options: LinkIndexerStartOptions,
  callbacks: LinkIndexerCallbacks
): Promise<LinkIndexStats> {
  hydrateIndexFromDisk();
  if (activeRunPromise) {
    return getLinkIndexStats();
  }

  const mode = options.mode || 'both';
  const maxMovies = Math.max(1, Math.min(options.maxMovies ?? 40, 2500));
  const delayMs = Math.max(0, Math.min(options.delayMs ?? 150, 15_000));
  const concurrency = Math.max(1, Math.min(Math.floor(options.concurrency ?? 6), 12));
  const yearFrom = options.yearFrom ?? 1980;
  const includeExpired = options.includeExpired ?? true;
  const retryNotFound = Boolean(options.retryNotFound);
  const retryNoDirect = Boolean(options.retryNoDirect);
  const moviesOnly = Boolean(options.moviesOnly);
  const enrichExisting = Boolean(options.enrichExisting);
  const allowedCategories =
    Array.isArray(options.categories) && options.categories.length > 0
      ? new Set<CatalogCategoryCode>(options.categories)
      : moviesOnly
      ? new Set<CatalogCategoryCode>(['tm', 'dm'])
      : null;
  const persist = options.persist !== false;

  activeRunCancel = false;
  runnerState.status = 'running';
  runnerState.mode = mode;
  runnerState.concurrency = concurrency;
  runnerState.processed = 0;
  runnerState.targetTotal = 0;
  runnerState.newlyIndexed = 0;
  runnerState.directStreamLinksAdded = 0;
  runnerState.forumMatchesAdded = 0;
  runnerState.rateLimitPauses = 0;
  runnerState.bySource = emptySourceCounts();
  runnerState.lastTitle = '';
  runnerState.lastError = '';
  runnerState.startedAt = Date.now();
  runnerState.finishedAt = 0;

  activeRunPromise = (async () => {
    try {
      // Phase 1: Parallel bulk catalog harvest across 1TamilMV, 1TamilBlasters, Moviesda (ts), and isaiDub (ds)
      if ((mode === 'forums' || mode === 'both') && callbacks.harvestForums) {
        try {
          const candidates = await callbacks.harvestForums();
          if (candidates.length > 0) {
            const matched = matchTopicCandidatesToCatalog(candidates, getAllMasterCatalogRecords(), {
              persist,
            });
            runnerState.forumMatchesAdded = matched.matchedCount;
            runnerState.newlyIndexed += matched.matchedCount;
            if (persist && diskDirty) {
              flushLinkIndexToDiskNow();
            }
          }
        } catch (err) {
          runnerState.lastError = err instanceof Error ? err.message.slice(0, 140) : 'Forum harvest failed';
        }
      }

      if (activeRunCancel || mode === 'forums' || !callbacks.indexSingleMovie) {
        runnerState.status = activeRunCancel ? 'paused' : 'idle';
        runnerState.finishedAt = Date.now();
        return getLinkIndexStats();
      }

      // Phase 2: Bounded parallel worker pool across movies (1TamilMV+NetMirror+1TamilBlasters), Tamil series (Moviesda), dubbed series (isaiDub)
      const now = Date.now();
      const queue = getAllMasterCatalogRecords()
        .filter((rec) => rec.y >= yearFrom)
        .filter((rec) => (!allowedCategories ? true : allowedCategories.has(rec.c)))
        .filter((rec) => {
          const existing = byMovieId.get(rec.i);
          if (!existing) return true;
          // Once 1 locked 1080p <= 5GB link is saved for this title, skip it immediately and move to the next title
          if (existing.status === 'ready' && existing.streams.length > 0 && existing.expiresAt > now) {
            return false;
          }
          if (existing.status === 'ready' && existing.topicUrl && existing.streams.length === 0) {
            // Avoid re-scraping a topic that already returned 0 qualifying 1080p <= 5GB links within 24h
            if (
              !retryNoDirect &&
              existing.lastError === 'no_1080p_direct' &&
              now - existing.verifiedAt < NOT_FOUND_RETRY_TTL_MS
            ) {
              return false;
            }
            return true;
          }
          if (existing.status === 'expired') return includeExpired;
          if (existing.status === 'not_found') return retryNotFound || existing.expiresAt <= now;
          return false;
        })
        .sort((a, b) => {
          const aEntry = byMovieId.get(a.i);
          const bEntry = byMovieId.get(b.i);
          const aNeedsStreams = aEntry?.topicUrl && (aEntry?.streams.length || 0) === 0 ? 1 : 0;
          const bNeedsStreams = bEntry?.topicUrl && (bEntry?.streams.length || 0) === 0 ? 1 : 0;
          if (aNeedsStreams !== bNeedsStreams) return bNeedsStreams - aNeedsStreams;
          const aSeries = a.c === 'ts' || a.c === 'ds' ? 1 : 0;
          const bSeries = b.c === 'ts' || b.c === 'ds' ? 1 : 0;
          const aDaily = a.daily ? 1 : 0;
          const bDaily = b.daily ? 1 : 0;
          if (aDaily !== bDaily) return bDaily - aDaily;
          if (aSeries !== bSeries && !allowedCategories) {
            return b.y - a.y || parseFloat(b.r || '0') - parseFloat(a.r || '0');
          }
          return b.y - a.y || parseFloat(b.r || '0') - parseFloat(a.r || '0');
        })
        .slice(0, maxMovies);

      void enrichExisting;
      runnerState.targetTotal = queue.length;

      let nextIndex = 0;
      const runWorker = async () => {
        while (!activeRunCancel) {
          const idx = nextIndex++;
          if (idx >= queue.length) break;
          const rec = queue[idx];
          runnerState.lastTitle = `${rec.n} (${rec.y})`;
          try {
            const res = await callbacks.indexSingleMovie!(rec);
            runnerState.processed++;
            if (res.rateLimited) {
              runnerState.rateLimitPauses++;
              runnerState.lastError = 'All sources rate limited — paused briefly to protect IP.';
              activeRunCancel = true;
              break;
            }
            const prevEntry = byMovieId.get(rec.i);
            const prevStreamCount = prevEntry?.streams.length || 0;
            const lockedStreams = sanitizeStreamsForIndex(res.streams || [], rec.c);
            if (lockedStreams.length > 0) {
              const saved = upsertIndexedMovieLink(
                {
                  movieId: rec.i,
                  imdbId: /^tt\d{5,12}$/.test(rec.i) ? rec.i : undefined,
                  title: rec.n,
                  year: rec.y ? String(rec.y) : undefined,
                  isSeries: rec.c === 'ts' || rec.c === 'ds',
                  category: rec.c,
                  topicUrl: res.topicUrl,
                  topicId: res.topicId,
                  sourceTopics: res.sourceTopics,
                  source: res.source || '1TamilMV',
                  streams: lockedStreams,
                  matchScore: 1000,
                },
                { persist }
              );
              if (saved) {
                runnerState.newlyIndexed++;
                const addedStreams = Math.max(0, saved.streams.length - prevStreamCount);
                runnerState.directStreamLinksAdded += addedStreams;
                const sKeys = collectEntrySourceKeys(saved.streams, res.sourceTopics, res.topicUrl);
                for (const k of sKeys) {
                  runnerState.bySource[k]++;
                }
              }
            } else if (res.topicUrl || (res.sourceTopics && Object.keys(res.sourceTopics).length > 0)) {
              // Do not lock out topics for 24h if a wrapper hit a transient network/DB/cooldown error
              upsertIndexedMovieLink(
                {
                  movieId: rec.i,
                  imdbId: /^tt\d{5,12}$/.test(rec.i) ? rec.i : undefined,
                  title: rec.n,
                  year: rec.y ? String(rec.y) : undefined,
                  isSeries: rec.c === 'ts' || rec.c === 'ds',
                  category: rec.c,
                  topicUrl: res.topicUrl,
                  topicId: res.topicId,
                  sourceTopics: res.sourceTopics,
                  source: res.source || '1TamilMV',
                  streams: [],
                  matchScore: 1000,
                  lastError: res.transientFailure ? 'transient_retry' : 'no_1080p_direct',
                },
                { persist }
              );
            } else if (!res.transientFailure) {
              recordNotFoundInIndex(rec, res.error || 'No 1080p <= 5GB direct link found', { persist });
            }
          } catch (err) {
            runnerState.processed++;
            runnerState.lastError = err instanceof Error ? err.message.slice(0, 140) : 'Index error';
            if (/429|cooldown/i.test(runnerState.lastError)) {
              runnerState.rateLimitPauses++;
            }
          }

          if (persist && diskDirty && runnerState.processed % 20 === 0) {
            flushLinkIndexToDiskNow();
          }

          if (nextIndex < queue.length && !activeRunCancel && delayMs > 0) {
            await sleep(delayMs);
          }
        }
      };

      const workerCount = Math.min(concurrency, Math.max(1, queue.length));
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      if (persist && diskDirty) {
        flushLinkIndexToDiskNow();
      }
      runnerState.status = activeRunCancel ? 'paused' : 'idle';
      runnerState.finishedAt = Date.now();
      return getLinkIndexStats();
    } finally {
      if (runnerState.status === 'running') {
        runnerState.status = activeRunCancel ? 'paused' : 'idle';
      }
      if (!runnerState.finishedAt) {
        runnerState.finishedAt = Date.now();
      }
      activeRunPromise = null;
    }
  })();

  // Return immediately for long search runs so HTTP POST doesn't block; wait only for quick forum harvest
  if (mode === 'forums') {
    return activeRunPromise;
  }
  return getLinkIndexStats();
}

export function exportLinkIndexSnapshot(limit = 500): {
  version: number;
  updatedAt: number;
  totalEntries: number;
  entries: Array<{
    movieId: string;
    imdbId?: string;
    title: string;
    year?: string;
    isSeries: boolean;
    source: string;
    topicUrl?: string;
    topicId?: string;
    streamCount: number;
    hasDirect: boolean;
    hasMagnet: boolean;
    status: IndexedLinkStatus;
    verifiedAt: number;
    expiresAt: number;
  }>;
} {
  hydrateIndexFromDisk();
  const safeLimit = Math.max(1, Math.min(limit, 5000));
  const list = Array.from(byMovieId.values())
    .sort((a, b) => b.verifiedAt - a.verifiedAt)
    .slice(0, safeLimit)
    .map((e) => ({
      movieId: e.movieId,
      imdbId: e.imdbId,
      title: e.title,
      year: e.year,
      isSeries: e.isSeries,
      source: e.source,
      topicUrl: rewriteUrlToLatestMirror(e.topicUrl),
      topicId: e.topicId,
      streamCount: e.streams.length,
      hasDirect: e.streams.some((s) => Boolean(s.directUrl || s.pendingResolveUrl)),
      hasMagnet: e.streams.some((s) => Boolean(s.infoHash)),
      status: e.status,
      verifiedAt: e.verifiedAt,
      expiresAt: e.expiresAt,
    }));

  return {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: lastFileUpdatedAt,
    totalEntries: byMovieId.size,
    entries: list,
  };
}

export function resetLinkIndexForTests(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  activeRunCancel = true;
  activeRunPromise = null;
  byMovieId.clear();
  byImdbId.clear();
  byTitleYearKind.clear();
  byTopicId.clear();
  diskDirty = false;
  lastFileUpdatedAt = 0;
  runnerState.status = 'idle';
  runnerState.mode = null;
  runnerState.concurrency = 1;
  runnerState.processed = 0;
  runnerState.targetTotal = 0;
  runnerState.newlyIndexed = 0;
  runnerState.directStreamLinksAdded = 0;
  runnerState.forumMatchesAdded = 0;
  runnerState.rateLimitPauses = 0;
  runnerState.bySource = emptySourceCounts();
  runnerState.lastTitle = '';
  runnerState.lastError = '';
  runnerState.startedAt = 0;
  runnerState.finishedAt = 0;
  hydrated = true; // Skip reading host data/movie-link-index.json in unit tests
}
