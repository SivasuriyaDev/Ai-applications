import type { MovieCatalogItem } from './moviesTypes';

const STORAGE_MOVIES_CONTINUE_KEY = 'mx_movies_ott_continue_v1';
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
