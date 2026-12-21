import type { MovieCatalogItem, MovieCategorySection } from './moviesTypes';

const STORAGE_MOVIES_CONTINUE_KEY = 'mx_movies_ott_continue_v1';
const LEGACY_MOVIE_CACHE_KEYS = [
  'mx_movies_home_cache_v2',
  'mx_movies_search_cache_v1',
  'mx_movies_streams_cache_v1',
  'mx_movies_series_cache_v1',
  'mx_movies_trailers_cache_v1',
];

const MAX_CONTINUE_ITEMS = 20;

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

export function purgeLegacyMovieCaches(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const key of LEGACY_MOVIE_CACHE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

purgeLegacyMovieCaches();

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
// 2. Incremental 1TamilMV Section Merge Helper
// ----------------------------------------------------------------------------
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

  // Keep original relative position of NetMirror/fallback/marvel/genre sections before trailing tmv sections
  const headNonTmv = nonTmv.filter(
    (s) =>
      s.id === 'netmirror_tamil' ||
      s.id === 'moviesda_tamil_series' ||
      s.id === 'isaidub_dubbed_series' ||
      s.id.startsWith('marvel_') ||
      s.id.startsWith('genre_')
  );
  const tailNonTmv = nonTmv.filter(
    (s) =>
      s.id !== 'netmirror_tamil' &&
      s.id !== 'moviesda_tamil_series' &&
      s.id !== 'isaidub_dubbed_series' &&
      !s.id.startsWith('marvel_') &&
      !s.id.startsWith('genre_')
  );

  return {
    sections: [...topTmv, ...headNonTmv, ...otherTmv, ...tailNonTmv],
    newMoviesCount,
  };
}
