import type {
  MovieCatalogItem,
  MovieCategorySection,
  MovieStreamOption,
  MovieTrailerItem,
  MoviesHomeResponse,
  SeriesEpisodesResponse,
} from './moviesTypes';

const STORAGE_MOVIES_CONTINUE_KEY = 'mx_movies_ott_continue_v1';
const STORAGE_MOVIES_HOME_CACHE_KEY = 'mx_movies_home_cache_v2';
const STORAGE_MOVIES_SEARCH_CACHE_KEY = 'mx_movies_search_cache_v1';
const STORAGE_MOVIES_STREAMS_CACHE_KEY = 'mx_movies_streams_cache_v1';
const STORAGE_MOVIES_SERIES_CACHE_KEY = 'mx_movies_series_cache_v1';
const STORAGE_MOVIES_TRAILERS_CACHE_KEY = 'mx_movies_trailers_cache_v1';

const MAX_CONTINUE_ITEMS = 20;
const MAX_SEARCH_CACHE_ENTRIES = 25;
const MAX_STREAMS_CACHE_ENTRIES = 60;
const MAX_SERIES_CACHE_ENTRIES = 25;
const MAX_TRAILERS_CACHE_ENTRIES = 45;

export interface CachedMoviesHomeEntry {
  data: MoviesHomeResponse;
  savedAt: number;
}

export interface CachedMovieSearchEntry {
  query: string;
  metas: MovieCatalogItem[];
  savedAt: number;
}

export interface CachedMovieStreamsEntry {
  streams: MovieStreamOption[];
  totalBeforeTamilFilter: number;
  savedAt: number;
}

export interface CachedSeriesEpisodesEntry {
  data: SeriesEpisodesResponse;
  savedAt: number;
}

export interface CachedTrailersEntry {
  trailers: MovieTrailerItem[];
  savedAt: number;
}

let memoryHomeCache: CachedMoviesHomeEntry | null = null;
const memorySearchCache = new Map<string, CachedMovieSearchEntry>();
const memoryStreamsCache = new Map<string, CachedMovieStreamsEntry>();
const memorySeriesCache = new Map<string, CachedSeriesEpisodesEntry>();
const memoryTrailersCache = new Map<string, CachedTrailersEntry>();

interface StoredContinueMovie {
  id: string;
  name: string;
  posterUrl?: string;
  backgroundUrl?: string;
  releaseYear?: string;
  description?: string;
  positionSec: number;
  durationSec: number;
  progressPercent: number;
  updatedAtMs: number;
}

function readRawList(): StoredContinueMovie[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_MOVIES_CONTINUE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRawList(items: StoredContinueMovie[]): void {
  try {
    localStorage.setItem(STORAGE_MOVIES_CONTINUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function safeReadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWriteJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function trimRecordByRecency<T extends { savedAt: number }>(
  record: Record<string, T>,
  maxEntries: number
): Record<string, T> {
  const entries = Object.entries(record);
  if (entries.length <= maxEntries) return record;
  entries.sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

// ----------------------------------------------------------------------------
// 1. Continue Watching Storage
// ----------------------------------------------------------------------------
export function saveMoviePlaybackProgress(
  movie: {
    id: string;
    name: string;
    posterUrl?: string;
    backgroundUrl?: string;
    releaseYear?: string;
    description?: string;
  },
  positionSec: number,
  durationSec: number
): void {
  if (!movie.id || !Number.isFinite(positionSec) || positionSec < 3) return;
  const list = readRawList().filter((item) => item.id !== movie.id);
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
  const safePos = Math.max(0, Math.round(positionSec));
  const pct =
    safeDuration > 0 ? Math.min(100, Math.max(1, Math.round((safePos / safeDuration) * 100))) : 5;

  if (safeDuration > 60 && pct >= 97) {
    writeRawList(list);
    return;
  }

  const nextEntry: StoredContinueMovie = {
    id: movie.id,
    name: movie.name,
    posterUrl: movie.posterUrl,
    backgroundUrl: movie.backgroundUrl,
    releaseYear: movie.releaseYear,
    description: movie.description,
    positionSec: safePos,
    durationSec: safeDuration,
    progressPercent: pct,
    updatedAtMs: Date.now(),
  };

  writeRawList([nextEntry, ...list].slice(0, MAX_CONTINUE_ITEMS));
}

export function getMovieResumeSec(movieId: string): number {
  if (!movieId) return 0;
  const hit = readRawList().find((item) => item.id === movieId);
  return hit && Number.isFinite(hit.positionSec) ? Math.max(0, hit.positionSec) : 0;
}

export function getContinueWatchingMovies(): MovieCatalogItem[] {
  return readRawList()
    .filter((entry) => entry.id && entry.name)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      posterUrl: entry.posterUrl,
      backgroundUrl: entry.backgroundUrl,
      releaseYear: entry.releaseYear,
      description: entry.description,
      catalogSource: 'Continue Watching',
      progressPercent: entry.progressPercent,
      resumeSec: entry.positionSec,
      durationSec: entry.durationSec,
    }));
}

export function removeContinueWatchingMovie(movieId: string): void {
  writeRawList(readRawList().filter((item) => item.id !== movieId));
}

// ----------------------------------------------------------------------------
// 2. Persistent Home Catalog Cache + Incremental Merge
// ----------------------------------------------------------------------------
export function readCachedMoviesHome(): CachedMoviesHomeEntry | null {
  if (memoryHomeCache && memoryHomeCache.data.sections.length > 0) {
    return memoryHomeCache;
  }
  const parsed = safeReadJson<CachedMoviesHomeEntry>(STORAGE_MOVIES_HOME_CACHE_KEY);
  if (
    parsed?.data &&
    Array.isArray(parsed.data.sections) &&
    parsed.data.sections.length > 0 &&
    typeof parsed.savedAt === 'number'
  ) {
    memoryHomeCache = parsed;
    return parsed;
  }
  return null;
}

export function writeCachedMoviesHome(data: MoviesHomeResponse): CachedMoviesHomeEntry | null {
  if (!Array.isArray(data.sections) || data.sections.length === 0) return null;
  const entry: CachedMoviesHomeEntry = { data, savedAt: Date.now() };
  memoryHomeCache = entry;
  if (!safeWriteJson(STORAGE_MOVIES_HOME_CACHE_KEY, entry)) {
    // If storage is tight, clear older search/streams caches and retry
    try {
      localStorage.removeItem(STORAGE_MOVIES_SEARCH_CACHE_KEY);
    } catch {
      // Ignore
    }
    safeWriteJson(STORAGE_MOVIES_HOME_CACHE_KEY, entry);
  }
  return entry;
}

export function mergeTamilMvSectionsIncremental(
  existingSections: MovieCategorySection[],
  incomingTmvSections: MovieCategorySection[]
): { sections: MovieCategorySection[]; newMoviesCount: number } {
  if (!Array.isArray(incomingTmvSections) || incomingTmvSections.length === 0) {
    return { sections: existingSections, newMoviesCount: 0 };
  }

  const prevTmvIds = new Set<string>();
  const existingById = new Map<string, MovieCategorySection>();
  for (const sec of existingSections) {
    existingById.set(sec.id, sec);
    if (sec.id.startsWith('tmv_')) {
      for (const m of sec.movies) prevTmvIds.add(m.id);
    }
  }

  let newMoviesCount = 0;
  const countedNewIds = new Set<string>();
  const mergedTmvById = new Map<string, MovieCategorySection>();

  for (const incSec of incomingTmvSections) {
    const prevSec = existingById.get(incSec.id);
    if (!prevSec) {
      for (const m of incSec.movies) {
        if (!prevTmvIds.has(m.id) && !countedNewIds.has(m.id)) {
          countedNewIds.add(m.id);
          newMoviesCount++;
        }
      }
      mergedTmvById.set(incSec.id, incSec);
      continue;
    }

    const seen = new Set<string>();
    const combinedMovies: MovieCatalogItem[] = [];
    for (const m of incSec.movies) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        combinedMovies.push(m);
        if (!prevTmvIds.has(m.id) && !countedNewIds.has(m.id)) {
          countedNewIds.add(m.id);
          newMoviesCount++;
        }
      }
    }
    for (const oldM of prevSec.movies) {
      if (!seen.has(oldM.id)) {
        seen.add(oldM.id);
        combinedMovies.push(oldM);
      }
    }
    mergedTmvById.set(incSec.id, {
      ...incSec,
      movies: combinedMovies.slice(0, 60),
    });
  }

  const nonTmv = existingSections.filter((s) => !s.id.startsWith('tmv_'));
  const tmvTopIds = new Set(['tmv_tamil', 'tmv_hollywood', 'tmv_dubbed']);
  const topTmv: MovieCategorySection[] = [];
  const otherTmv: MovieCategorySection[] = [];
  for (const sec of mergedTmvById.values()) {
    if (tmvTopIds.has(sec.id)) topTmv.push(sec);
    else otherTmv.push(sec);
  }

  // Keep original relative position of genre/marvel sections before trailing tmv sections
  const headNonTmv = nonTmv.filter(
    (s) => s.id.startsWith('marvel_') || s.id.startsWith('genre_')
  );
  const tailNonTmv = nonTmv.filter(
    (s) => !s.id.startsWith('marvel_') && !s.id.startsWith('genre_')
  );

  return {
    sections: [...topTmv, ...headNonTmv, ...otherTmv, ...tailNonTmv],
    newMoviesCount,
  };
}

// ----------------------------------------------------------------------------
// 3. Persistent Search Results Cache
// ----------------------------------------------------------------------------
function normalizeSearchCacheKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function readCachedMovieSearch(query: string): CachedMovieSearchEntry | null {
  const key = normalizeSearchCacheKey(query);
  if (!key) return null;
  const mem = memorySearchCache.get(key);
  if (mem) return mem;

  const store = safeReadJson<Record<string, CachedMovieSearchEntry>>(STORAGE_MOVIES_SEARCH_CACHE_KEY);
  const hit = store?.[key];
  if (hit && Array.isArray(hit.metas)) {
    memorySearchCache.set(key, hit);
    return hit;
  }
  return null;
}

export function writeCachedMovieSearch(
  query: string,
  metas: MovieCatalogItem[]
): CachedMovieSearchEntry | null {
  const key = normalizeSearchCacheKey(query);
  if (!key) return null;
  const entry: CachedMovieSearchEntry = {
    query: query.trim(),
    metas,
    savedAt: Date.now(),
  };
  memorySearchCache.set(key, entry);

  const existing =
    safeReadJson<Record<string, CachedMovieSearchEntry>>(STORAGE_MOVIES_SEARCH_CACHE_KEY) || {};
  existing[key] = entry;
  const trimmed = trimRecordByRecency(existing, MAX_SEARCH_CACHE_ENTRIES);
  safeWriteJson(STORAGE_MOVIES_SEARCH_CACHE_KEY, trimmed);
  return entry;
}

// ----------------------------------------------------------------------------
// 4. Persistent Movie Stream Links Cache (Reuse until user clicks Refresh)
// ----------------------------------------------------------------------------
function buildStreamsCacheKey(movieId: string, includeAllLanguages: boolean): string {
  return `${movieId}::${includeAllLanguages ? 'all' : 'tamil'}`;
}

export function readCachedMovieStreams(
  movieId: string,
  includeAllLanguages: boolean
): CachedMovieStreamsEntry | null {
  if (!movieId) return null;
  const key = buildStreamsCacheKey(movieId, includeAllLanguages);
  const mem = memoryStreamsCache.get(key);
  if (mem) return mem;

  const store = safeReadJson<Record<string, CachedMovieStreamsEntry>>(
    STORAGE_MOVIES_STREAMS_CACHE_KEY
  );
  const hit = store?.[key];
  if (hit && Array.isArray(hit.streams)) {
    memoryStreamsCache.set(key, hit);
    return hit;
  }
  return null;
}

export function writeCachedMovieStreams(
  movieId: string,
  includeAllLanguages: boolean,
  streams: MovieStreamOption[],
  totalBeforeTamilFilter: number
): CachedMovieStreamsEntry | null {
  if (!movieId || !Array.isArray(streams) || streams.length === 0) return null;
  const key = buildStreamsCacheKey(movieId, includeAllLanguages);
  const entry: CachedMovieStreamsEntry = {
    streams,
    totalBeforeTamilFilter,
    savedAt: Date.now(),
  };
  memoryStreamsCache.set(key, entry);

  const existing =
    safeReadJson<Record<string, CachedMovieStreamsEntry>>(STORAGE_MOVIES_STREAMS_CACHE_KEY) || {};
  existing[key] = entry;
  const trimmed = trimRecordByRecency(existing, MAX_STREAMS_CACHE_ENTRIES);
  if (!safeWriteJson(STORAGE_MOVIES_STREAMS_CACHE_KEY, trimmed)) {
    safeWriteJson(
      STORAGE_MOVIES_STREAMS_CACHE_KEY,
      trimRecordByRecency(trimmed, Math.floor(MAX_STREAMS_CACHE_ENTRIES / 2))
    );
  }
  return entry;
}

export function updateCachedMovieStreamItem(
  movieId: string,
  updatedStream: MovieStreamOption
): void {
  if (!movieId || !updatedStream?.id) return;
  for (const includeAll of [false, true]) {
    const existing = readCachedMovieStreams(movieId, includeAll);
    if (!existing) continue;
    const idx = existing.streams.findIndex((s) => s.id === updatedStream.id);
    if (idx < 0) continue;
    const nextStreams = existing.streams.map((s) =>
      s.id === updatedStream.id ? { ...s, ...updatedStream } : s
    );
    writeCachedMovieStreams(movieId, includeAll, nextStreams, existing.totalBeforeTamilFilter);
  }
}

// ----------------------------------------------------------------------------
// 5. Persistent Series Episodes & Trailers Cache
// ----------------------------------------------------------------------------
export function readCachedSeriesEpisodes(
  seriesId: string,
  quality: string
): CachedSeriesEpisodesEntry | null {
  if (!seriesId) return null;
  const key = `${seriesId}::${quality.toLowerCase()}`;
  const mem = memorySeriesCache.get(key);
  if (mem) return mem;

  const store = safeReadJson<Record<string, CachedSeriesEpisodesEntry>>(
    STORAGE_MOVIES_SERIES_CACHE_KEY
  );
  const hit = store?.[key];
  if (hit?.data && Array.isArray(hit.data.episodes)) {
    memorySeriesCache.set(key, hit);
    return hit;
  }
  return null;
}

export function writeCachedSeriesEpisodes(
  seriesId: string,
  quality: string,
  data: SeriesEpisodesResponse
): CachedSeriesEpisodesEntry | null {
  if (!seriesId || !Array.isArray(data.episodes) || data.episodes.length === 0) return null;
  const key = `${seriesId}::${quality.toLowerCase()}`;
  const entry: CachedSeriesEpisodesEntry = { data, savedAt: Date.now() };
  memorySeriesCache.set(key, entry);

  const existing =
    safeReadJson<Record<string, CachedSeriesEpisodesEntry>>(STORAGE_MOVIES_SERIES_CACHE_KEY) || {};
  existing[key] = entry;
  safeWriteJson(STORAGE_MOVIES_SERIES_CACHE_KEY, trimRecordByRecency(existing, MAX_SERIES_CACHE_ENTRIES));
  return entry;
}

export function readCachedMovieTrailers(movieId: string): MovieTrailerItem[] | null {
  if (!movieId) return null;
  const mem = memoryTrailersCache.get(movieId);
  if (mem && mem.trailers.length > 0) return mem.trailers;

  const store = safeReadJson<Record<string, CachedTrailersEntry>>(
    STORAGE_MOVIES_TRAILERS_CACHE_KEY
  );
  const hit = store?.[movieId];
  if (hit && Array.isArray(hit.trailers) && hit.trailers.length > 0) {
    memoryTrailersCache.set(movieId, hit);
    return hit.trailers;
  }
  return null;
}

export function writeCachedMovieTrailers(movieId: string, trailers: MovieTrailerItem[]): void {
  if (!movieId || !Array.isArray(trailers) || trailers.length === 0) return;
  const entry: CachedTrailersEntry = { trailers, savedAt: Date.now() };
  memoryTrailersCache.set(movieId, entry);

  const existing =
    safeReadJson<Record<string, CachedTrailersEntry>>(STORAGE_MOVIES_TRAILERS_CACHE_KEY) || {};
  existing[movieId] = entry;
  safeWriteJson(
    STORAGE_MOVIES_TRAILERS_CACHE_KEY,
    trimRecordByRecency(existing, MAX_TRAILERS_CACHE_ENTRIES)
  );
}
