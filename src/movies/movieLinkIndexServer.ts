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

export interface IndexedMovieLinkEntry {
  movieId: string;
  imdbId?: string;
  title: string;
  year?: string;
  isSeries: boolean;
  topicUrl?: string;
  topicId?: string;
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
    source?: string;
    rateLimited?: boolean;
    error?: string;
  }>;
}

export interface LinkIndexerStartOptions {
  mode?: 'forums' | 'search' | 'both';
  maxMovies?: number;
  delayMs?: number;
  yearFrom?: number;
  includeExpired?: boolean;
  moviesOnly?: boolean;
  forumPages?: number;
  persist?: boolean;
}

export interface LinkIndexStats {
  totalCatalog: number;
  indexedTotal: number;
  readyCount: number;
  readyWithStreamsCount: number;
  topicOnlyCount: number;
  tamilMvMatchedCount: number;
  expiredCount: number;
  notFoundCount: number;
  pendingCount: number;
  runner: {
    status: 'idle' | 'running' | 'paused';
    mode: 'forums' | 'search' | 'both' | null;
    processed: number;
    targetTotal: number;
    newlyIndexed: number;
    forumMatchesAdded: number;
    rateLimitPauses: number;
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

const runnerState: LinkIndexStats['runner'] = {
  status: 'idle',
  mode: null,
  processed: 0,
  targetTotal: 0,
  newlyIndexed: 0,
  forumMatchesAdded: 0,
  rateLimitPauses: 0,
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
  if (lower.includes('1tamilblasters.')) return 'tamilblasters';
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

/**
 * Removes short-lived in-memory stream session tokens before persisting to disk
 * while preserving durable magnet hashes, topic URLs, and resolve-on-play page URLs.
 */
export function sanitizeStreamsForIndex(streams: MovieStreamOption[]): MovieStreamOption[] {
  const out: MovieStreamOption[] = [];
  const seen = new Set<string>();
  for (const st of streams) {
    if (!st || typeof st !== 'object') continue;
    const hasDurableRef = Boolean(st.pendingResolveUrl || st.infoHash || st.fallbackOpenUrl);
    if (!hasDurableRef && !st.directUrl) continue;

    const dedupeKey = st.infoHash
      ? `ih:${st.infoHash.toLowerCase()}:${st.fileIdx ?? -1}`
      : st.pendingResolveUrl
      ? `p:${st.pendingResolveUrl}`
      : st.directUrl
      ? `d:${st.directUrl}`
      : `f:${st.fallbackOpenUrl}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const clean: MovieStreamOption = {
      ...st,
      directStreamToken: undefined,
      referer: rewriteUrlToLatestMirror(st.referer),
      pendingResolveUrl: rewriteUrlToLatestMirror(st.pendingResolveUrl),
      fallbackOpenUrl: rewriteUrlToLatestMirror(st.fallbackOpenUrl),
    };
    out.push(clean);
  }
  return out.slice(0, 24);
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

function hydrateIndexFromDisk(): void {
  if (hydrated) return;
  hydrated = true;
  const saved = readJsonFile<PersistedLinkIndexFile>(MOVIE_LINK_INDEX_FILE);
  if (!saved || !Array.isArray(saved.entries)) return;
  lastFileUpdatedAt = Number(saved.updatedAt) || 0;
  for (const raw of saved.entries) {
    if (!raw || typeof raw.movieId !== 'string' || !raw.movieId.trim()) continue;
    const cleanStreams = Array.isArray(raw.streams) ? sanitizeStreamsForIndex(raw.streams) : [];
    const entry: IndexedMovieLinkEntry = {
      movieId: raw.movieId.trim(),
      imdbId: typeof raw.imdbId === 'string' && raw.imdbId.trim() ? raw.imdbId.trim() : undefined,
      title: String(raw.title || '').trim(),
      year: typeof raw.year === 'string' && raw.year.trim() ? raw.year.trim() : undefined,
      isSeries: Boolean(raw.isSeries),
      topicUrl: rewriteUrlToLatestMirror(raw.topicUrl),
      topicId: typeof raw.topicId === 'string' && raw.topicId.trim() ? raw.topicId.trim() : undefined,
      source: String(raw.source || 'Unknown').trim(),
      streams: cleanStreams,
      indexedAt: Number(raw.indexedAt) || Date.now(),
      verifiedAt: Number(raw.verifiedAt) || Number(raw.indexedAt) || Date.now(),
      lastHitAt: Number(raw.lastHitAt) || undefined,
      expiresAt: Number(raw.expiresAt) || Date.now() + DURABLE_LINK_TTL_MS,
      status:
        raw.status === 'expired' || raw.status === 'not_found' || raw.status === 'ready'
          ? raw.status
          : cleanStreams.length > 0 || raw.topicUrl
          ? 'ready'
          : 'not_found',
      matchScore: typeof raw.matchScore === 'number' ? raw.matchScore : undefined,
      failCount: typeof raw.failCount === 'number' ? raw.failCount : 0,
      lastError: typeof raw.lastError === 'string' ? raw.lastError : undefined,
    };
    byMovieId.set(entry.movieId, entry);
    indexEntryRefs(entry);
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

  return {
    found: true,
    isExpired,
    matchedBy,
    entry: {
      ...entry,
      topicUrl: rewriteUrlToLatestMirror(entry.topicUrl),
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
    topicUrl?: string;
    topicId?: string;
    source: string;
    streams: MovieStreamOption[];
    matchScore?: number;
  },
  options: { persist?: boolean } = {}
): IndexedMovieLinkEntry | null {
  hydrateIndexFromDisk();
  const movieId = (input.movieId || '').trim();
  const title = (input.title || '').trim();
  if (!movieId || title.length < 1) return null;

  const prev = byMovieId.get(movieId);
  if (prev) unindexEntry(prev);

  const now = Date.now();
  const cleanStreams = sanitizeStreamsForIndex(input.streams || []);
  const cleanTopicUrl = rewriteUrlToLatestMirror(input.topicUrl || prev?.topicUrl);
  const cleanTopicId =
    input.topicId ||
    prev?.topicId ||
    (cleanTopicUrl ? /\/forums\/topic\/(\d+)-/i.exec(cleanTopicUrl)?.[1] : undefined);
  const hasAnyLink = cleanStreams.length > 0 || Boolean(cleanTopicUrl);
  const status: IndexedLinkStatus = hasAnyLink ? 'ready' : 'not_found';

  // Preserve previously known good streams if a topic-only forum harvest runs for an already-indexed movie
  const mergedStreams =
    cleanStreams.length > 0
      ? cleanStreams
      : prev && prev.status === 'ready' && prev.streams.length > 0
      ? prev.streams
      : [];

  const sourceParts = new Set<string>();
  for (const raw of [prev?.source, input.source]) {
    if (!raw) continue;
    for (const part of raw.split('+')) {
      const trimmed = part.trim();
      if (trimmed && trimmed !== 'Unmatched' && trimmed !== 'Unknown') {
        sourceParts.add(trimmed);
      }
    }
  }
  const mergedSource =
    sourceParts.size > 0
      ? Array.from(sourceParts).join('+')
      : input.source || prev?.source || 'Unknown';

  const entry: IndexedMovieLinkEntry = {
    movieId,
    imdbId: input.imdbId || prev?.imdbId || (/^tt\d{5,12}$/.test(movieId) ? movieId : undefined),
    title,
    year: input.year || prev?.year,
    isSeries: Boolean(input.isSeries),
    topicUrl: cleanTopicUrl,
    topicId: cleanTopicId,
    source: mergedSource,
    streams: mergedStreams,
    indexedAt: prev?.indexedAt || now,
    verifiedAt: now,
    lastHitAt: prev?.lastHitAt || now,
    expiresAt: computeEntryExpiryMs(mergedStreams, cleanTopicUrl, status, now),
    status,
    matchScore: input.matchScore ?? prev?.matchScore,
    failCount: 0,
    lastError: undefined,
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
      const recIsSeries = rec.c === 'ts' || rec.c === 'ds';
      const score = scoreTamilMvTopicMatch(
        rec.n,
        rec.y ? String(rec.y) : undefined,
        cand.rawTitle,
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
    if (
      existing &&
      existing.status === 'ready' &&
      existing.topicUrl === rewriteUrlToLatestMirror(cand.topicUrl) &&
      (existing.matchScore || 0) >= bestScore
    ) {
      continue;
    }

    // Never downgrade a verified entry that already has a higher-scoring match and playable streams
    if (
      existing &&
      existing.status === 'ready' &&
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
        topicUrl: cand.topicUrl,
        topicId: cand.topicId,
        source: cand.source || '1TamilMV',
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
  let topicOnlyCount = 0;
  let tamilMvMatchedCount = 0;
  let expiredCount = 0;
  let notFoundCount = 0;
  const now = Date.now();

  for (const entry of byMovieId.values()) {
    if (entry.status === 'expired' || (entry.status === 'ready' && entry.expiresAt <= now)) {
      expiredCount++;
    } else if (entry.status === 'not_found') {
      notFoundCount++;
    } else if (entry.status === 'ready') {
      readyCount++;
      if (entry.streams.length > 0) {
        readyWithStreamsCount++;
      } else if (entry.topicUrl) {
        topicOnlyCount++;
      }
      if (
        /tamilmv/i.test(entry.source) ||
        Boolean(entry.topicId) ||
        /1tamilmv\./i.test(entry.topicUrl || '')
      ) {
        tamilMvMatchedCount++;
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
    topicOnlyCount,
    tamilMvMatchedCount,
    expiredCount,
    notFoundCount,
    pendingCount: Math.max(0, totalCatalog - indexedReadyOrTried),
    runner: { ...runnerState },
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
  const maxMovies = Math.max(1, Math.min(options.maxMovies ?? 40, 2000));
  const delayMs = Math.max(0, Math.min(options.delayMs ?? 2200, 15_000));
  const yearFrom = options.yearFrom ?? 1980;
  const includeExpired = options.includeExpired ?? true;
  const moviesOnly = Boolean(options.moviesOnly);
  const persist = options.persist !== false;

  activeRunCancel = false;
  runnerState.status = 'running';
  runnerState.mode = mode;
  runnerState.processed = 0;
  runnerState.targetTotal = 0;
  runnerState.newlyIndexed = 0;
  runnerState.forumMatchesAdded = 0;
  runnerState.rateLimitPauses = 0;
  runnerState.lastTitle = '';
  runnerState.lastError = '';
  runnerState.startedAt = Date.now();
  runnerState.finishedAt = 0;

  activeRunPromise = (async () => {
    try {
      // Phase 1: Bulk forum harvest (hundreds of catalog matches in just a few requests!)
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

      // Phase 2: Gentle paced per-movie search (newest releases first!)
      const now = Date.now();
      const queue = getAllMasterCatalogRecords()
        .filter((rec) => rec.y >= yearFrom)
        .filter((rec) => (!moviesOnly ? true : rec.c === 'tm' || rec.c === 'dm'))
        .filter((rec) => {
          const existing = byMovieId.get(rec.i);
          if (!existing) return true;
          if (existing.status === 'ready' && existing.streams.length > 0 && existing.expiresAt > now) {
            return false;
          }
          if (existing.status === 'ready' && existing.topicUrl && existing.streams.length === 0) {
            // Prioritized: we already know the exact topicUrl — scrape its streams fast!
            return true;
          }
          if (existing.status === 'expired') return includeExpired;
          if (existing.status === 'not_found') return existing.expiresAt <= now;
          return false;
        })
        .sort((a, b) => {
          const aHasTopic = byMovieId.get(a.i)?.topicUrl ? 1 : 0;
          const bHasTopic = byMovieId.get(b.i)?.topicUrl ? 1 : 0;
          if (aHasTopic !== bHasTopic) return bHasTopic - aHasTopic;
          const aDaily = a.daily ? 1 : 0;
          const bDaily = b.daily ? 1 : 0;
          if (aDaily !== bDaily) return bDaily - aDaily;
          return b.y - a.y || parseFloat(b.r || '0') - parseFloat(a.r || '0');
        })
        .slice(0, maxMovies);

      runnerState.targetTotal = queue.length;

      for (let i = 0; i < queue.length; i++) {
        if (activeRunCancel) break;
        const rec = queue[i];
        runnerState.lastTitle = `${rec.n} (${rec.y})`;
        try {
          const res = await callbacks.indexSingleMovie(rec);
          runnerState.processed++;
          if (res.rateLimited) {
            runnerState.rateLimitPauses++;
            runnerState.lastError = 'Rate limited — paused to protect IP.';
            activeRunCancel = true;
            break;
          }
          if (res.streams.length > 0 || res.topicUrl) {
            upsertIndexedMovieLink(
              {
                movieId: rec.i,
                imdbId: /^tt\d{5,12}$/.test(rec.i) ? rec.i : undefined,
                title: rec.n,
                year: rec.y ? String(rec.y) : undefined,
                isSeries: rec.c === 'ts' || rec.c === 'ds',
                topicUrl: res.topicUrl,
                topicId: res.topicId,
                source: res.source || '1TamilMV',
                streams: res.streams,
                matchScore: 1000,
              },
              { persist }
            );
            runnerState.newlyIndexed++;
          } else {
            recordNotFoundInIndex(rec, res.error || 'No playable links found', { persist });
          }
        } catch (err) {
          runnerState.processed++;
          runnerState.lastError = err instanceof Error ? err.message.slice(0, 140) : 'Index error';
          if (/429|cooldown/i.test(runnerState.lastError)) {
            runnerState.rateLimitPauses++;
            activeRunCancel = true;
            break;
          }
        }

        if (persist && diskDirty && runnerState.processed % 25 === 0) {
          flushLinkIndexToDiskNow();
        }

        if (i + 1 < queue.length && !activeRunCancel && delayMs > 0) {
          await sleep(delayMs);
        }
      }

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
  runnerState.processed = 0;
  runnerState.targetTotal = 0;
  runnerState.newlyIndexed = 0;
  runnerState.forumMatchesAdded = 0;
  runnerState.rateLimitPauses = 0;
  runnerState.lastTitle = '';
  runnerState.lastError = '';
  runnerState.startedAt = 0;
  runnerState.finishedAt = 0;
  hydrated = true; // Skip reading host data/movie-link-index.json in unit tests
}
