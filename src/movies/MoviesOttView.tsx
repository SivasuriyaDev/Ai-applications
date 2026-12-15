import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  Grid,
  Info,
  Languages,
  LayoutList,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  X,
  Zap,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import type {
  MovieAudioTrackInfo,
  MovieCatalogItem,
  MovieCategorySection,
  MovieStreamOption,
  MovieTorrentPlaybackSession,
  MoviesHomeResponse,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
  TamilMvSlidesResponse,
} from './moviesTypes';
import {
  getContinueWatchingMovies,
  getMovieResumeSec,
} from './moviesStorage';
import {
  buildOrderedMovieFallbackCandidates,
  selectSmartDefaultMovieStream,
} from './moviePlaybackUtils';

interface MoviesOttViewProps {
  globalSearchQuery: string;
  activeMovieId?: string | null;
  onPlayMovie: (
    mediaItem: MediaItem,
    movieMeta: MovieCatalogItem,
    torrentSession?: MovieTorrentPlaybackSession
  ) => void;
}

type StreamFilter = 'all' | 'direct' | 'fast' | 'pure_tamil' | 'multi_audio' | '1080p' | '4k';
type HomeCategoryFilter =
  | 'all'
  | 'marvel_movies'
  | 'marvel_series'
  | 'action'
  | 'drama'
  | 'comedy'
  | 'thriller'
  | 'scifi'
  | 'horror'
  | 'romance'
  | '1tamilmv'
  | 'tmv_hollywood'
  | 'tmv_dubbed'
  | 'dubbed_series'
  | 'webhd'
  | 'predvd'
  | 'classics'
  | 'series'
  | 'mediafusion';
type SlideTab = 'tamil' | 'hollywood' | 'dubbed';
type ExpandedSort = 'default' | 'az' | 'year';

const LANG_LABEL_COLORS: Record<string, string> = {
  Tamil: 'text-emerald-300',
  Telugu: 'text-amber-300',
  Hindi: 'text-sky-300',
  Malayalam: 'text-teal-300',
  Kannada: 'text-orange-300',
  English: 'text-indigo-300',
};

function isWebSeriesItem(movie: MovieCatalogItem): boolean {
  if (movie.isSeries) return true;
  if (/series/i.test(movie.catalogSource || '')) return true;
  if (/\b(?:s\d{1,2}\s*ep?\s*\(?\d+|season\s*\d+|ep\s*\(\d+\s*[-–]\s*\d+\)|all\s+episodes?)\b/i.test(movie.description || '')) {
    return true;
  }
  return false;
}

function MoviePosterCard({
  movie,
  isContinueWatching,
  gridMode,
  onClick,
}: {
  movie: MovieCatalogItem;
  isContinueWatching?: boolean;
  gridMode?: boolean;
  onClick: (movie: MovieCatalogItem) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const poster = movie.posterUrl || movie.backgroundUrl;
  useEffect(() => {
    setImgFailed(false);
  }, [poster, movie.id]);
  const audioLabel =
    movie.audioBadge || (movie.isMultiAudio ? 'Tamil Multi' : 'Tamil');
  const sourceShort = movie.catalogSource
    .replace('1TamilMV · ', '1TMV ')
    .replace('MediaFusion · ', '')
    .replace(' · Tamil / Multi', '');

  return (
    <button
      type="button"
      onClick={() => onClick(movie)}
      className={`group flex flex-col text-left transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] cursor-pointer ${
        gridMode ? 'w-full' : 'w-[144px] shrink-0 sm:w-[162px]'
      }`}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#10131C] shadow-lg shadow-black/60 transition-colors group-hover:border-rose-400/50">
        {!poster || imgFailed ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#161B28] via-[#0B0D13] to-[#050608] p-3 text-center">
            <Film className="h-7 w-7 text-rose-400/75" aria-hidden="true" />
            <span className="line-clamp-3 text-xs font-bold leading-snug text-slate-100">
              {movie.name}
            </span>
            {movie.releaseYear && (
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {movie.releaseYear}
              </span>
            )}
          </div>
        ) : (
          <img
            key={poster}
            src={poster}
            alt={movie.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}

        {/* Scrim & center hover play trigger */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-85 transition-opacity group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-950 shadow-xl">
            <Play className="ml-0.5 h-5 w-5 fill-slate-950" aria-hidden="true" />
          </div>
        </div>

        {/* Single clean corner indicator (no double-pill clutter) */}
        {isContinueWatching && (movie.progressPercent ?? 0) > 0 ? (
          <>
            <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-300 backdrop-blur-md">
              RESUME
            </span>
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/75">
              <div
                className="h-full bg-rose-500"
                style={{ width: `${Math.min(100, Math.max(4, movie.progressPercent ?? 0))}%` }}
              />
            </div>
          </>
        ) : movie.qualityBadge ? (
          <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300 backdrop-blur-md">
            {movie.qualityBadge}
          </span>
        ) : null}

        {/* Subtle bottom inline caption inside gradient scrim */}
        <span className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 truncate font-mono text-[10px] font-medium text-slate-200/90">
          {isWebSeriesItem(movie) ? `SERIES · ${audioLabel}` : `${audioLabel} · ${sourceShort}`}
        </span>
      </div>

      <h3 className="mt-2.5 line-clamp-2 text-[13px] font-bold leading-snug text-slate-100 transition-colors group-hover:text-white">
        {movie.name}
      </h3>
      <p className="mt-0.5 truncate text-[11px] text-slate-400 tabular-nums">
        {isContinueWatching && (movie.progressPercent ?? 0) > 0
          ? `${movie.releaseYear ? `${movie.releaseYear} · ` : ''}${movie.progressPercent}% watched`
          : [
              movie.releaseYear,
              movie.imdbRating && movie.imdbRating !== '0' && movie.imdbRating !== '0.0'
                ? `IMDb ${movie.imdbRating}`
                : null,
              isWebSeriesItem(movie) ? 'Episodes' : movie.isMultiAudio ? 'Multi-Audio' : 'Tamil',
            ]
              .filter(Boolean)
              .join(' · ')}
      </p>
    </button>
  );
}

const MOVIES_HOME_CACHE_KEY = 'mx_movies_home_cache_v1';
const MOVIES_HOME_FRESH_MS = 2 * 60 * 1000;
const MOVIES_HOME_STALE_MS = 12 * 60 * 1000;
let memoryMoviesHomeCache: { data: MoviesHomeResponse; savedAt: number } | null = null;

function readMoviesHomeCache(): { data: MoviesHomeResponse; savedAt: number } | null {
  if (
    memoryMoviesHomeCache &&
    Date.now() - memoryMoviesHomeCache.savedAt < MOVIES_HOME_STALE_MS &&
    memoryMoviesHomeCache.data.sections.length > 0
  ) {
    return memoryMoviesHomeCache;
  }
  try {
    const raw = sessionStorage.getItem(MOVIES_HOME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: MoviesHomeResponse; savedAt?: number };
    if (
      parsed?.data &&
      Array.isArray(parsed.data.sections) &&
      parsed.data.sections.length > 0 &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < MOVIES_HOME_STALE_MS
    ) {
      memoryMoviesHomeCache = { data: parsed.data, savedAt: parsed.savedAt };
      return memoryMoviesHomeCache;
    }
  } catch {
    // Ignore storage read failure
  }
  return null;
}

function writeMoviesHomeCache(data: MoviesHomeResponse): void {
  if (!Array.isArray(data.sections) || data.sections.length === 0) return;
  const entry = { data, savedAt: Date.now() };
  memoryMoviesHomeCache = entry;
  try {
    sessionStorage.setItem(MOVIES_HOME_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors
  }
}

export const MoviesOttView: React.FC<MoviesOttViewProps> = ({
  globalSearchQuery,
  activeMovieId,
  onPlayMovie,
}) => {
  const initialCachedHome = useRef(readMoviesHomeCache());
  const [sections, setSections] = useState<MovieCategorySection[]>(
    () => initialCachedHome.current?.data.sections || []
  );
  const [tamilMvMirror, setTamilMvMirror] = useState<string | null>(
    () => initialCachedHome.current?.data.tamilmvActiveMirror || null
  );
  const [loading, setLoading] = useState(() => !initialCachedHome.current);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [continueItems, setContinueItems] = useState<MovieCatalogItem[]>(() =>
    getContinueWatchingMovies()
  );

  const [localSearch, setLocalSearch] = useState('');
  const [searchResults, setSearchResults] = useState<MovieCatalogItem[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<HomeCategoryFilter>('all');
  const [tamilAudioOnly, setTamilAudioOnly] = useState(true);
  const [viewMode, setViewMode] = useState<'rows' | 'grid'>('rows');

  // Full Category View (opened via ">" arrow mark next to any category title)
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [categoryInternalFilter, setCategoryInternalFilter] = useState('');
  const [expandedSort, setExpandedSort] = useState<ExpandedSort>('default');

  // 1TamilMV 3-Category Latest Slide View state
  const [slideTab, setSlideTab] = useState<SlideTab>('tamil');
  const [slideIndex, setSlideIndex] = useState(0);
  const [slidePaused, setSlidePaused] = useState(false);

  // Live Auto-Update state when 1TamilMV posts new movies
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [autoUpdateBanner, setAutoUpdateBanner] = useState<string | null>(null);
  const lastSignatureRef = useRef<string>('');
  const knownTmvIdsRef = useRef<Set<string>>(new Set());
  const lastSyncAttemptRef = useRef<number>(0);

  const [selectedMovie, setSelectedMovie] = useState<MovieCatalogItem | null>(null);
  const [streams, setStreams] = useState<MovieStreamOption[]>([]);
  const [totalStreamsBeforeFilter, setTotalStreamsBeforeFilter] = useState(0);
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all');
  const [showNonTamilStreams, setShowNonTamilStreams] = useState(false);

  // Web Series Episode-Wise Sheet state (1080p fixed default + graceful fallback)
  const [seriesEpisodesData, setSeriesEpisodesData] = useState<SeriesEpisodesResponse | null>(null);
  const [seriesEpisodesLoading, setSeriesEpisodesLoading] = useState(false);
  const [seriesEpisodesError, setSeriesEpisodesError] = useState<string | null>(null);
  const [selectedSeriesSeason, setSelectedSeriesSeason] = useState<number>(1);
  const [showRawSourcesForSeries, setShowRawSourcesForSeries] = useState(false);

  const [preparingStreamLabel, setPreparingStreamLabel] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [downloadingStreamId, setDownloadingStreamId] = useState<string | null>(null);

  const searchTimerRef = useRef<number | null>(null);
  const effectiveSearch = (localSearch || globalSearchQuery).trim();

  // Refresh Continue Watching row whenever player closes / activeMovieId updates
  useEffect(() => {
    setContinueItems(getContinueWatchingMovies());
  }, [activeMovieId]);

  const recordKnownTmvIds = useCallback((secList: MovieCategorySection[]) => {
    const ids = new Set<string>();
    for (const sec of secList) {
      if (sec.id.startsWith('tmv_')) {
        for (const m of sec.movies) ids.add(m.id);
      }
    }
    knownTmvIdsRef.current = ids;
  }, []);

  const loadHome = useCallback(
    async (forceRefresh = false) => {
      const cached = !forceRefresh ? readMoviesHomeCache() : null;
      const hasCachedSections = Boolean(cached && cached.data.sections.length > 0);
      if (cached && hasCachedSections) {
        setSections(cached.data.sections);
        setTamilMvMirror(cached.data.tamilmvActiveMirror || null);
        if (cached.data.tamilmvSignature) lastSignatureRef.current = cached.data.tamilmvSignature;
        if (cached.data.tamilmvSyncedAt) setLastSyncedAt(cached.data.tamilmvSyncedAt);
        recordKnownTmvIds(cached.data.sections);
        setLoading(false);
        if (Date.now() - cached.savedAt < MOVIES_HOME_FRESH_MS) {
          return;
        }
      } else {
        setLoading(true);
      }

      setErrorMsg(null);
      try {
        const res = await fetch(forceRefresh ? '/api/movies/home?refresh=1' : '/api/movies/home');
        const data = (await res.json()) as MoviesHomeResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Failed (${res.status})`);
        }
        const loadedSections = Array.isArray(data.sections) ? data.sections : [];
        setSections(loadedSections);
        setTamilMvMirror(data.tamilmvActiveMirror || null);
        if (data.tamilmvSignature) lastSignatureRef.current = data.tamilmvSignature;
        if (data.tamilmvSyncedAt) setLastSyncedAt(data.tamilmvSyncedAt);
        lastSyncAttemptRef.current = Date.now();
        recordKnownTmvIds(loadedSections);
        writeMoviesHomeCache(data);
      } catch (err) {
        if (!hasCachedSections) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to load movie catalogs. Check internet.'
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [recordKnownTmvIds]
  );

  useEffect(() => {
    void loadHome(false);
  }, [loadHome]);

  // Auto-sync 1TamilMV new posts silently every 90s and when tab regains focus
  const checkTamilMvAutoUpdate = useCallback(
    async (force = false) => {
      if (loading) return;
      const now = Date.now();
      if (!force && now - lastSyncAttemptRef.current < 55_000) return;
      lastSyncAttemptRef.current = now;

      try {
        const res = await fetch('/api/movies/tamilmv-latest');
        if (!res.ok) return;
        const data = (await res.json()) as TamilMvSlidesResponse;
        if (!Array.isArray(data.sections) || data.sections.length === 0) return;

        setLastSyncedAt(data.syncedAt || Date.now());
        if (data.mirrorUsed) setTamilMvMirror(data.mirrorUsed);

        if (lastSignatureRef.current && data.signature === lastSignatureRef.current) {
          return;
        }

        const prevIds = knownTmvIdsRef.current;
        const freshIds = new Set<string>();
        let newCount = 0;
        for (const sec of data.sections) {
          for (const m of sec.movies) {
            if (!freshIds.has(m.id)) {
              freshIds.add(m.id);
              if (prevIds.size > 0 && !prevIds.has(m.id)) {
                newCount++;
              }
            }
          }
        }

        lastSignatureRef.current = data.signature;
        knownTmvIdsRef.current = freshIds;

        setSections((prev) => {
          const nonTmv = prev.filter((s) => !s.id.startsWith('tmv_'));
          return [...data.sections, ...nonTmv];
        });

        if (newCount > 0) {
          setAutoUpdateBanner(
            `1TamilMV Updated · ${newCount} new movie${newCount > 1 ? 's' : ''} added`
          );
        }
      } catch {
        // Silent background poll failure
      }
    },
    [loading]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      void checkTamilMvAutoUpdate(false);
    }, 90_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkTamilMvAutoUpdate(false);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [checkTamilMvAutoUpdate]);

  useEffect(() => {
    if (!autoUpdateBanner) return;
    const t = window.setTimeout(() => setAutoUpdateBanner(null), 6500);
    return () => window.clearTimeout(t);
  }, [autoUpdateBanner]);

  useEffect(() => {
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    if (!effectiveSearch) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/movies/search?q=${encodeURIComponent(effectiveSearch)}`
        );
        const data = (await res.json()) as { metas?: MovieCatalogItem[] };
        const rawList = Array.isArray(data.metas) ? data.metas : [];
        setSearchResults(
          tamilAudioOnly ? rawList.filter((m) => m.hasTamilAudio !== false) : rawList
        );
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 380);

    return () => {
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    };
  }, [effectiveSearch, tamilAudioOnly]);

  const buildStreamsApiUrl = useCallback(
    (movie: MovieCatalogItem, includeAllLanguages: boolean) => {
      const params = new URLSearchParams({
        tamilOnly: includeAllLanguages ? '0' : '1',
      });
      if (movie.topicUrl) params.set('topicUrl', movie.topicUrl);
      if (movie.imdbId) params.set('imdbId', movie.imdbId);
      if (movie.name) params.set('title', movie.name);
      if (movie.releaseYear) params.set('year', movie.releaseYear);
      return `/api/movies/streams/${encodeURIComponent(movie.id)}?${params.toString()}`;
    },
    []
  );

  const prewarmTorrentStream = useCallback((stream: MovieStreamOption, fileIdx?: number) => {
    if (!stream || stream.directUrl || !stream.infoHash) return;
    const params = new URLSearchParams({
      infoHash: stream.infoHash,
      dn: stream.filename || stream.displayTitle,
    });
    const idx = typeof fileIdx === 'number' ? fileIdx : stream.fileIdx;
    if (typeof idx === 'number' && idx >= 0) {
      params.set('fileIdx', String(idx));
    }
    if (stream.sourcesTrackers.length > 0) {
      params.set('trackers', stream.sourcesTrackers.slice(0, 12).join(','));
    }
    void fetch(`/api/movies/torrent-prewarm?${params.toString()}`).catch(() => {});
  }, []);

  const fetchSeriesEpisodes = useCallback(
    async (movie: MovieCatalogItem, quality = '1080p') => {
      setSeriesEpisodesLoading(true);
      setSeriesEpisodesError(null);
      try {
        const params = new URLSearchParams({ quality });
        if (movie.topicUrl) params.set('topicUrl', movie.topicUrl);
        if (movie.imdbId) params.set('imdbId', movie.imdbId);
        const res = await fetch(
          `/api/movies/series-episodes/${encodeURIComponent(movie.id)}?${params.toString()}`
        );
        const data = (await res.json()) as SeriesEpisodesResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Failed (${res.status})`);
        }
        setSeriesEpisodesData(data);
        if (Array.isArray(data.seasons) && data.seasons.length > 0) {
          setSelectedSeriesSeason((prev) =>
            data.seasons.includes(prev) ? prev : data.seasons[0]
          );
        } else {
          setSelectedSeriesSeason(1);
        }
        // Speculatively pre-warm Episode 1 in background for instant playback!
        const firstEp = data.episodes?.[0];
        if (firstEp && !firstEp.resolveOnPlay && firstEp.infoHash) {
          prewarmTorrentStream(firstEp.stream, firstEp.fileIdx);
        }
      } catch (err) {
        setSeriesEpisodesData(null);
        setSeriesEpisodesError(
          err instanceof Error ? err.message : 'Unable to load episodes right now.'
        );
      } finally {
        setSeriesEpisodesLoading(false);
      }
    },
    [prewarmTorrentStream]
  );

  const openMovieDetails = useCallback(
    async (movie: MovieCatalogItem) => {
      const seriesMode = isWebSeriesItem(movie);
      setSelectedMovie(movie);
      setStreams([]);
      setTotalStreamsBeforeFilter(0);
      setStreamFilter('all');
      setShowNonTamilStreams(false);
      setPrepareError(null);
      setSeriesEpisodesData(null);
      setSeriesEpisodesError(null);
      setSelectedSeriesSeason(1);
      setShowRawSourcesForSeries(false);

      if (movie.id.startsWith('tt') || movie.imdbId) {
        void (async () => {
          try {
            const metaParams = new URLSearchParams();
            if (movie.imdbId) metaParams.set('imdbId', movie.imdbId);
            if (seriesMode) metaParams.set('type', 'series');
            const metaRes = await fetch(
              `/api/movies/meta/${encodeURIComponent(movie.id)}?${metaParams.toString()}`
            );
            const metaPayload = (await metaRes.json()) as { meta?: Partial<MovieCatalogItem> | null };
            if (metaPayload.meta) {
              setSelectedMovie((prev) =>
                prev && prev.id === movie.id
                  ? {
                      ...prev,
                      posterUrl: prev.posterUrl || metaPayload.meta?.posterUrl,
                      backgroundUrl:
                        metaPayload.meta?.backgroundUrl || prev.backgroundUrl || prev.posterUrl,
                      releaseYear: prev.releaseYear || metaPayload.meta?.releaseYear,
                      description: metaPayload.meta?.description || prev.description,
                      imdbRating: metaPayload.meta?.imdbRating || prev.imdbRating,
                      runtime: metaPayload.meta?.runtime || prev.runtime,
                      genres:
                        metaPayload.meta?.genres && metaPayload.meta.genres.length > 0
                          ? metaPayload.meta.genres
                          : prev.genres,
                    }
                  : prev
              );
            }
          } catch {
            // Non-fatal metadata enrichment error
          }
        })();
      }

      if (seriesMode) {
        setStreamsLoading(false);
        await fetchSeriesEpisodes(movie, '1080p');
        return;
      }

      setStreamsLoading(true);
      try {
        const sRes = await fetch(buildStreamsApiUrl(movie, false));
        const sPayload = (await sRes.json()) as {
          streams?: MovieStreamOption[];
          totalBeforeTamilFilter?: number;
        };
        const fetchedList = Array.isArray(sPayload.streams) ? sPayload.streams : [];
        setStreams(fetchedList);
        setTotalStreamsBeforeFilter(sPayload.totalBeforeTamilFilter ?? 0);
        // Speculatively pre-warm the smart default stream (1080p <=3GB / x265, fallback 720p)
        const smartDefault = selectSmartDefaultMovieStream(fetchedList, {
          preferTamil: tamilAudioOnly,
        });
        const topFastTorrent =
          (smartDefault && !smartDefault.directUrl && smartDefault.infoHash ? smartDefault : null) ??
          fetchedList.find((s) => !s.directUrl && s.infoHash && s.seeders > 0) ??
          fetchedList.find((s) => !s.directUrl && s.infoHash);
        if (topFastTorrent) {
          prewarmTorrentStream(topFastTorrent);
        }
      } catch {
        setStreams([]);
      } finally {
        setStreamsLoading(false);
      }
    },
    [buildStreamsApiUrl, fetchSeriesEpisodes, prewarmTorrentStream]
  );

  const fetchStreamsForSelected = useCallback(
    async (includeAllLanguages: boolean) => {
      if (!selectedMovie) return;
      setStreamsLoading(true);
      setShowNonTamilStreams(includeAllLanguages);
      try {
        const sRes = await fetch(buildStreamsApiUrl(selectedMovie, includeAllLanguages));
        const sPayload = (await sRes.json()) as {
          streams?: MovieStreamOption[];
          totalBeforeTamilFilter?: number;
        };
        setStreams(Array.isArray(sPayload.streams) ? sPayload.streams : []);
        setTotalStreamsBeforeFilter(sPayload.totalBeforeTamilFilter ?? 0);
      } catch {
        setStreams([]);
      } finally {
        setStreamsLoading(false);
      }
    },
    [selectedMovie, buildStreamsApiUrl]
  );

  const startPlaybackWithStream = useCallback(
    async (
      movie: MovieCatalogItem,
      stream: MovieStreamOption,
      overrideOpts?: {
        displayTitle?: string;
        playbackId?: string;
        fileIdx?: number;
        fallbackStreams?: MovieStreamOption[];
      }
    ) => {
      setPrepareError(null);
      const effectivePlaybackId = overrideOpts?.playbackId || movie.id;
      const effectiveDisplayTitle = overrideOpts?.displayTitle || movie.name;
      const resumeSec = getMovieResumeSec(effectivePlaybackId);

      const candidates = buildOrderedMovieFallbackCandidates(
        stream,
        overrideOpts?.fallbackStreams || [],
        6
      );

      let lastErrMsg = 'Unable to connect to torrent peers. Try another source.';

      for (let attempt = 0; attempt < candidates.length; attempt++) {
        const activeStream = candidates[attempt];
        const effectiveFileIdx =
          attempt === 0 && typeof overrideOpts?.fileIdx === 'number'
            ? overrideOpts.fileIdx
            : activeStream.fileIdx;

        const fallbackAudioTracks =
          activeStream.audioLanguages.length > 0
            ? activeStream.audioLanguages
            : [activeStream.audioLabel || 'Tamil'];

        const launchPlayer = (
          playUrl: string,
          codecLabel: string,
          probedTracks?: MovieAudioTrackInfo[],
          defaultAudioIdx = 0,
          infoHash?: string,
          resolvedFileIdx?: number
        ) => {
          const audioTrackLabels =
            probedTracks && probedTracks.length > 0
              ? probedTracks.map((t) => t.label)
              : fallbackAudioTracks;

          const item: MediaItem = {
            id: `movie:${effectivePlaybackId}`,
            title: effectiveDisplayTitle,
            filename: activeStream.filename || `${effectiveDisplayTitle}.mp4`,
            folder: 'Movies OTT',
            kind: 'video',
            durationSec: movie.durationSec || 0,
            resumeSec,
            lastPlayedAt: Date.now(),
            sizeBytes: 0,
            resolution: activeStream.qualityLabel,
            codec: codecLabel,
            dateAdded: new Date().toISOString().slice(0, 10),
            thumbnailUrl: movie.backgroundUrl || movie.posterUrl,
            sourceUrl: playUrl,
            isPrivate: false,
            isLiveStream: false,
            streamReferer: activeStream.referer,
            streamUserAgent: activeStream.userAgent,
            audioTracks: audioTrackLabels,
            defaultSubtitles: [],
          };
          setSelectedMovie(null);
          setPreparingStreamLabel(null);
          onPlayMovie(
            item,
            { ...movie, id: effectivePlaybackId, name: effectiveDisplayTitle },
            {
              infoHash,
              fileIdx: resolvedFileIdx,
              defaultAudioIdx,
              candidateStreams: candidates,
              activeCandidateIndex: attempt,
            }
          );
        };

        const formatDirectPlaybackUrl = (rawUrl: string, needsRemux?: boolean): string => {
          if (rawUrl.startsWith('/api/')) {
            if (needsRemux && !rawUrl.includes('remux=1')) {
              return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}remux=1`;
            }
            return rawUrl;
          }
          return activeStream.referer || activeStream.userAgent
            ? `/api/proxy-stream?url=${encodeURIComponent(rawUrl)}${
                activeStream.referer ? `&referer=${encodeURIComponent(activeStream.referer)}` : ''
              }${activeStream.userAgent ? `&ua=${encodeURIComponent(activeStream.userAgent)}` : ''}`
            : rawUrl;
        };

        if (activeStream.directUrl) {
          const finalDirectUrl = formatDirectPlaybackUrl(
            activeStream.directUrl,
            activeStream.needsRemux
          );
          launchPlayer(
            finalDirectUrl,
            `${activeStream.qualityLabel}${activeStream.isGoogleDrive ? ' GDrive' : ' Direct'} · ${activeStream.audioLabel}`
          );
          return;
        }

        if (activeStream.pendingResolveUrl) {
          setPreparingStreamLabel(
            attempt === 0
              ? `${effectiveDisplayTitle} — Crossing 1TamilMV ad pages & unwrapping ${
                  activeStream.isGoogleDrive ? 'Google Drive' : 'direct'
                } link...`
              : `${effectiveDisplayTitle} — Trying backup direct/GDrive mirror (${activeStream.qualityLabel})...`
          );
          try {
            const resolveRes = await fetch('/api/movies/resolve-direct', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url: activeStream.pendingResolveUrl,
                referer: activeStream.referer,
              }),
            });
            const resolveData = (await resolveRes.json()) as {
              ok?: boolean;
              streamUrl?: string;
              token?: string;
              filename?: string;
              sizeLabel?: string;
              usedGDrive?: boolean;
              needsRemux?: boolean;
              hops?: string[];
              blockedByCaptcha?: boolean;
              fallbackOpenUrl?: string;
              error?: string;
            };
            if (!resolveRes.ok || !resolveData.ok || !resolveData.streamUrl) {
              throw new Error(
                resolveData.error || 'Could not unwrap direct video stream from this link.'
              );
            }

            const resolvedUrl = formatDirectPlaybackUrl(
              resolveData.streamUrl,
              resolveData.needsRemux
            );
            activeStream.directUrl = resolvedUrl;
            activeStream.needsResolve = false;
            activeStream.needsRemux = resolveData.needsRemux;
            activeStream.isGoogleDrive = Boolean(
              resolveData.usedGDrive || activeStream.isGoogleDrive
            );
            if (resolveData.hops?.length) activeStream.sourceHops = resolveData.hops;
            if (resolveData.filename) activeStream.filename = resolveData.filename;

            setStreams((prev) =>
              prev.map((s) =>
                s.id === activeStream.id
                  ? {
                      ...s,
                      directUrl: resolvedUrl,
                      needsResolve: false,
                      isGoogleDrive: activeStream.isGoogleDrive,
                      sourceHops: activeStream.sourceHops,
                      filename: activeStream.filename,
                    }
                  : s
              )
            );

            launchPlayer(
              resolvedUrl,
              `${activeStream.qualityLabel}${activeStream.isGoogleDrive ? ' GDrive' : ' Direct'} · ${activeStream.audioLabel}`
            );
            return;
          } catch (err) {
            lastErrMsg =
              err instanceof Error ? err.message : 'Failed to unwrap direct link.';
            continue;
          }
        }

        if (!activeStream.infoHash) {
          lastErrMsg = 'Stream has neither direct URL nor torrent infoHash.';
          continue;
        }

        setPreparingStreamLabel(
          attempt === 0
            ? `${effectiveDisplayTitle} (${activeStream.qualityLabel} · ${activeStream.audioLabel}) — Connecting fastest source...`
            : `${effectiveDisplayTitle} — Switching to backup fast source (${activeStream.qualityLabel})...`
        );
        try {
          const params = new URLSearchParams({
            infoHash: activeStream.infoHash,
            dn: activeStream.filename || effectiveDisplayTitle,
          });
          if (typeof effectiveFileIdx === 'number' && effectiveFileIdx >= 0) {
            params.set('fileIdx', String(effectiveFileIdx));
          }
          if (activeStream.sourcesTrackers.length > 0) {
            params.set('trackers', activeStream.sourcesTrackers.slice(0, 16).join(','));
          }
          const prepRes = await fetch(`/api/movies/torrent-prepare?${params.toString()}`);
          const prepData = (await prepRes.json()) as {
            ready?: boolean;
            infoHash?: string;
            fileIdx?: number;
            playUrl?: string;
            audioTracks?: MovieAudioTrackInfo[];
            defaultAudioIdx?: number;
            error?: string;
          };
          if (!prepRes.ok || !prepData.playUrl) {
            throw new Error(
              prepData.error || 'Unable to connect to torrent peers. Try another source.'
            );
          }
          launchPlayer(
            prepData.playUrl,
            `${activeStream.qualityLabel} P2P · ${activeStream.audioLabel}`,
            prepData.audioTracks,
            prepData.defaultAudioIdx ?? 0,
            prepData.infoHash || activeStream.infoHash,
            typeof prepData.fileIdx === 'number' ? prepData.fileIdx : effectiveFileIdx
          );
          return;
        } catch (err) {
          lastErrMsg =
            err instanceof Error ? err.message : 'Torrent stream preparation failed.';
        }
      }

      setPreparingStreamLabel(null);
      setPrepareError(lastErrMsg);
    },
    [onPlayMovie]
  );

  const handlePlaySeriesEpisode = useCallback(
    async (movie: MovieCatalogItem, ep: SeriesEpisodeOption) => {
      const seasonTag =
        (seriesEpisodesData?.seasons.length ?? 0) > 1 ? `S${String(ep.season).padStart(2, '0')} · ` : '';
      const displayTitle = `${movie.name} · ${seasonTag}${ep.label} (${ep.qualityLabel})`;
      const playbackId = `${movie.id}:s${ep.season}e${ep.episode}`;

      if (ep.resolveOnPlay) {
        setPrepareError(null);
        setPreparingStreamLabel(
          `Finding fastest Tamil ${ep.qualityLabel} source for ${movie.name} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}...`
        );
        try {
          const buildEpUrl = (tamilOnly: string) => {
            const p = new URLSearchParams({
              type: 'series',
              season: String(ep.season),
              episode: String(ep.episode),
              tamilOnly,
            });
            if (movie.imdbId) p.set('imdbId', movie.imdbId);
            return `/api/movies/streams/${encodeURIComponent(movie.id)}?${p.toString()}`;
          };

          let res = await fetch(buildEpUrl('1'));
          let payload = (await res.json()) as { streams?: MovieStreamOption[] };
          let list = Array.isArray(payload.streams) ? payload.streams : [];
          if (list.length === 0) {
            res = await fetch(buildEpUrl('0'));
            payload = (await res.json()) as { streams?: MovieStreamOption[] };
            list = Array.isArray(payload.streams) ? payload.streams : [];
          }

          if (list.length === 0) {
            setPreparingStreamLabel(null);
            setPrepareError(
              `No playable sources found for S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')} yet. Try another episode.`
            );
            return;
          }

          const targetQ = (seriesEpisodesData?.selectedQuality || ep.qualityLabel).toLowerCase();
          const preferred =
            list.find((s) => s.qualityLabel.toLowerCase() === targetQ) ?? list[0];
          const backups = list.filter((s) => s.id !== preferred.id).slice(0, 5);

          await startPlaybackWithStream(movie, preferred, {
            displayTitle: `${movie.name} · ${seasonTag}${ep.label} (${preferred.qualityLabel})`,
            playbackId,
            fileIdx: preferred.fileIdx,
            fallbackStreams: backups,
          });
        } catch (err) {
          setPreparingStreamLabel(null);
          setPrepareError(
            err instanceof Error ? err.message : 'Unable to resolve episode streams.'
          );
        }
        return;
      }

      await startPlaybackWithStream(movie, ep.stream, {
        displayTitle,
        playbackId,
        fileIdx: ep.fileIdx,
      });
    },
    [seriesEpisodesData, startPlaybackWithStream]
  );

  const handleDownloadDirectStream = useCallback(
    async (movie: MovieCatalogItem, stream: MovieStreamOption) => {
      if (downloadingStreamId) return;
      setPrepareError(null);
      setDownloadingStreamId(stream.id);
      try {
        const resolveFreshStreamPath = async (sourceUrl: string) => {
          const resolveRes = await fetch('/api/movies/resolve-direct', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: sourceUrl,
              referer: stream.referer,
            }),
          });
          const resolveData = (await resolveRes.json()) as {
            ok?: boolean;
            streamUrl?: string;
            filename?: string;
            usedGDrive?: boolean;
            needsRemux?: boolean;
            hops?: string[];
            error?: string;
          };
          if (!resolveRes.ok || !resolveData.ok || !resolveData.streamUrl) {
            throw new Error(
              resolveData.error || 'Could not unwrap direct download link. Try another direct source.'
            );
          }
          const resolvedPath = resolveData.streamUrl.split('?')[0];
          const updatedName = resolveData.filename || stream.filename;
          setStreams((prev) =>
            prev.map((s) =>
              s.id === stream.id
                ? {
                    ...s,
                    directUrl: resolveData.streamUrl,
                    needsResolve: false,
                    needsRemux: resolveData.needsRemux,
                    isGoogleDrive: Boolean(resolveData.usedGDrive || s.isGoogleDrive),
                    sourceHops: resolveData.hops?.length ? resolveData.hops : s.sourceHops,
                    filename: updatedName,
                  }
                : s
            )
          );
          return { baseStreamPath: resolvedPath, resolvedFilename: updatedName };
        };

        let baseStreamPath: string | null = null;
        let resolvedFilename = stream.filename;

        if (stream.directUrl && stream.directUrl.startsWith('/api/movies/direct-stream/')) {
          baseStreamPath = stream.directUrl.split('?')[0];
        } else {
          const sourceUrl = stream.pendingResolveUrl || stream.fallbackOpenUrl || stream.directUrl;
          if (!sourceUrl) {
            throw new Error('No direct download link found for this source.');
          }
          const resolved = await resolveFreshStreamPath(sourceUrl);
          baseStreamPath = resolved.baseStreamPath;
          resolvedFilename = resolved.resolvedFilename;
        }

        if (!baseStreamPath || !baseStreamPath.startsWith('/api/movies/direct-stream/')) {
          throw new Error('Invalid direct download stream path.');
        }

        const titleHint = `${movie.name} ${stream.qualityLabel}`.trim();
        let downloadHref = `${baseStreamPath}?download=1&title=${encodeURIComponent(titleHint)}`;

        // Preflight 1-byte Range check so expired tokens auto-refresh and HTML/JSON errors never download as movie files
        const runPreflight = async (href: string) => {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), 14_000);
          try {
            return await fetch(href, {
              headers: { Range: 'bytes=0-0' },
              credentials: 'same-origin',
              signal: ctrl.signal,
            });
          } finally {
            window.clearTimeout(timer);
          }
        };

        let preflightRes = await runPreflight(downloadHref);
        if (preflightRes.status === 404) {
          await preflightRes.body?.cancel?.().catch(() => {});
          const fallbackSource = stream.pendingResolveUrl || stream.fallbackOpenUrl;
          if (fallbackSource && /^https?:\/\//i.test(fallbackSource)) {
            const refreshed = await resolveFreshStreamPath(fallbackSource);
            baseStreamPath = refreshed.baseStreamPath;
            resolvedFilename = refreshed.resolvedFilename;
            downloadHref = `${baseStreamPath}?download=1&title=${encodeURIComponent(titleHint)}`;
            preflightRes = await runPreflight(downloadHref);
          }
        }

        const preflightCt = (preflightRes.headers.get('content-type') || '').toLowerCase();
        if (!preflightRes.ok || preflightCt.includes('text/html') || preflightCt.includes('application/json')) {
          let errMsg = 'Direct host did not return a valid video stream. Try another mirror.';
          if (preflightCt.includes('application/json')) {
            const errJson = (await preflightRes.json().catch(() => null)) as { error?: string } | null;
            if (errJson?.error) errMsg = errJson.error;
          } else {
            await preflightRes.body?.cancel?.().catch(() => {});
          }
          throw new Error(errMsg);
        }

        const contentRange = preflightRes.headers.get('content-range') || '';
        const rangeTotalMatch = /\/(\d+)$/.exec(contentRange);
        const rawLenHeader = preflightRes.headers.get('content-length');
        const totalBytes = rangeTotalMatch
          ? Number(rangeTotalMatch[1])
          : preflightRes.status === 200 && rawLenHeader
          ? Number(rawLenHeader)
          : null;

        const dispHeader = preflightRes.headers.get('content-disposition') || '';
        const dispNameMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(dispHeader);
        const headerFilename = dispNameMatch?.[1]
          ? decodeURIComponent(dispNameMatch[1].replace(/^["']|["']$/g, '').trim())
          : undefined;
        const finalFilename = headerFilename || resolvedFilename || `${movie.name}.mp4`;

        await preflightRes.body?.cancel?.().catch(() => {});

        const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
        const maxIframeBlobBytes = 450 * 1024 * 1024;

        // Inside AI Studio Preview's cross-origin iframe, native <a download> hits the auth gateway HTML page.
        // For files <= 450 MB, fetch() inside the iframe preserves session auth and saves the true video Blob!
        if (isEmbeddedIframe && totalBytes !== null && totalBytes > 0 && totalBytes <= maxIframeBlobBytes) {
          const fullRes = await fetch(downloadHref, { credentials: 'same-origin' });
          const fullCt = (fullRes.headers.get('content-type') || '').toLowerCase();
          if (!fullRes.ok || fullCt.includes('text/html') || fullCt.includes('application/json')) {
            throw new Error('Download returned non-video response inside preview. Open in new tab to download.');
          }
          const blob = await fullRes.blob();
          const blobUrl = URL.createObjectURL(blob);
          const linkEl = document.createElement('a');
          linkEl.href = blobUrl;
          linkEl.download = finalFilename;
          document.body.appendChild(linkEl);
          linkEl.click();
          linkEl.remove();
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
          return;
        }

        const linkEl = document.createElement('a');
        linkEl.href = downloadHref;
        linkEl.download = finalFilename;
        document.body.appendChild(linkEl);
        linkEl.click();
        linkEl.remove();

        if (isEmbeddedIframe && /run\.app$/i.test(window.location.hostname)) {
          setPrepareError(
            'Preview iframe sandbox-la Chrome native download Google auth `.html` page-aa save panna chance iruku. Full `.mp4`/`.mkv` download-ku top-right "Open in new tab" icon click panni download pannunga, illana Android APK use pannunga.'
          );
        }
      } catch (err) {
        setPrepareError(
          err instanceof Error ? err.message : 'Unable to start direct movie download.'
        );
      } finally {
        setDownloadingStreamId(null);
      }
    },
    [downloadingStreamId]
  );

  // Total unique catalog movies count for header summary
  const totalCatalogCount = useMemo(() => {
    const ids = new Set<string>();
    for (const s of sections) {
      for (const m of s.movies) ids.add(m.id);
    }
    return ids.size;
  }, [sections]);

  // Filter sections cleanly by category tab & strict Tamil-audio setting
  const visibleSections = useMemo(() => {
    const baseSections: MovieCategorySection[] =
      continueItems.length > 0
        ? [
            {
              id: 'continue_watching',
              title: 'Continue Watching',
              subtitle: `${continueItems.length} saved`,
              movies: continueItems,
              isContinueWatching: true,
            },
            ...sections,
          ]
        : sections;

    return baseSections
      .filter((sec) => {
        if (sec.isContinueWatching) return categoryFilter === 'all';
        switch (categoryFilter) {
          case 'marvel_movies':
            return sec.id === 'marvel_movies';
          case 'marvel_series':
            return sec.id === 'marvel_series';
          case 'action':
            return sec.id === 'genre_action';
          case 'drama':
            return sec.id === 'genre_drama';
          case 'comedy':
            return sec.id === 'genre_comedy';
          case 'thriller':
            return sec.id === 'genre_thriller';
          case 'scifi':
            return sec.id === 'genre_scifi';
          case 'horror':
            return sec.id === 'genre_horror';
          case 'romance':
            return sec.id === 'genre_romance';
          case '1tamilmv':
            return sec.id.startsWith('tmv_');
          case 'tmv_hollywood':
            return sec.id === 'tmv_hollywood';
          case 'tmv_dubbed':
            return sec.id === 'tmv_dubbed' || sec.id === 'tamil_dubbed';
          case 'dubbed_series':
            return sec.id === 'tmv_dubbed_series' || sec.id === 'mf_dubbed_series';
          case 'webhd':
            return sec.id === 'tmv_webhd' || sec.id === 'tamil_hdrip';
          case 'predvd':
            return sec.id === 'tmv_predvd' || sec.id === 'tamil_tcrip';
          case 'classics':
            return sec.id === 'tmv_classics' || sec.id === 'tamil_old';
          case 'series':
            return (
              sec.id === 'tmv_series' ||
              sec.id === 'tmv_dubbed_series' ||
              sec.id === 'mf_tamil_series' ||
              sec.id === 'mf_dubbed_series' ||
              sec.id === 'marvel_series'
            );
          case 'mediafusion':
            return sec.sourceTag === 'MediaFusion';
          default:
            return true;
        }
      })
      .map((sec) => ({
        ...sec,
        movies: tamilAudioOnly
          ? sec.movies.filter((m) => m.hasTamilAudio !== false)
          : sec.movies,
      }))
      .filter((sec) => sec.movies.length > 0);
  }, [sections, continueItems, categoryFilter, tamilAudioOnly]);

  // 1TamilMV 3-category slide datasets (Tamil, Hollywood, Tamil Dubbed)
  const tmvSlidesByCategory = useMemo(() => {
    const findMovies = (id: string) =>
      sections.find((s) => s.id === id)?.movies.slice(0, 12) ?? [];
    return {
      tamil: findMovies('tmv_tamil'),
      hollywood: findMovies('tmv_hollywood'),
      dubbed: findMovies('tmv_dubbed'),
    };
  }, [sections]);

  const activeSlideList = useMemo(() => {
    const chosen = tmvSlidesByCategory[slideTab];
    if (chosen.length > 0) return chosen;
    return (
      tmvSlidesByCategory.tamil.length > 0
        ? tmvSlidesByCategory.tamil
        : visibleSections.filter((s) => !s.isContinueWatching).flatMap((s) => s.movies).slice(0, 8)
    );
  }, [tmvSlidesByCategory, slideTab, visibleSections]);

  useEffect(() => {
    setSlideIndex(0);
  }, [slideTab]);

  useEffect(() => {
    if (activeSlideList.length > 0 && slideIndex >= activeSlideList.length) {
      setSlideIndex(0);
    }
  }, [activeSlideList.length, slideIndex]);

  useEffect(() => {
    if (slidePaused || activeSlideList.length <= 1 || expandedSectionId) return;
    const t = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % activeSlideList.length);
    }, 5000);
    return () => window.clearInterval(t);
  }, [slidePaused, activeSlideList.length, expandedSectionId]);

  const currentSlideMovie = activeSlideList[slideIndex] ?? null;

  const expandedSection = useMemo(() => {
    if (!expandedSectionId) return null;
    const found =
      sections.find((s) => s.id === expandedSectionId) ??
      (expandedSectionId === 'continue_watching' && continueItems.length > 0
        ? {
            id: 'continue_watching',
            title: 'Continue Watching',
            subtitle: `${continueItems.length} saved`,
            movies: continueItems,
            isContinueWatching: true,
          }
        : null);
    if (!found) return null;
    const baseList = tamilAudioOnly
      ? found.movies.filter((m) => m.hasTamilAudio !== false)
      : found.movies;
    const q = categoryInternalFilter.trim().toLowerCase();
    let filtered = q
      ? baseList.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.description || '').toLowerCase().includes(q) ||
            (m.releaseYear || '').includes(q)
        )
      : [...baseList];

    if (expandedSort === 'az') {
      filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    } else if (expandedSort === 'year') {
      filtered = [...filtered].sort((a, b) =>
        (b.releaseYear || '0').localeCompare(a.releaseYear || '0')
      );
    }
    return { ...found, movies: filtered, totalMovies: baseList.length };
  }, [expandedSectionId, sections, continueItems, tamilAudioOnly, categoryInternalFilter, expandedSort]);

  const gridMovies = useMemo(() => {
    const seen = new Map<string, MovieCatalogItem>();
    for (const sec of visibleSections) {
      if (sec.isContinueWatching) continue;
      for (const m of sec.movies) {
        if (!seen.has(m.id)) seen.set(m.id, m);
      }
    }
    return Array.from(seen.values());
  }, [visibleSections]);

  // Smart Quick Play: for web series open Episode List; for movies launch fastest smooth HD stream
  const handleQuickPlayMovie = useCallback(
    async (movie: MovieCatalogItem) => {
      if (isWebSeriesItem(movie)) {
        void openMovieDetails(movie);
        return;
      }
      setPreparingStreamLabel(`Selecting best 1080p stream for ${movie.name}...`);
      setPrepareError(null);
      try {
        const sRes = await fetch(buildStreamsApiUrl(movie, false));
        const sPayload = (await sRes.json()) as { streams?: MovieStreamOption[] };
        const list = Array.isArray(sPayload.streams) ? sPayload.streams : [];
        const best = selectSmartDefaultMovieStream(list, { preferTamil: tamilAudioOnly });
        if (best) {
          const backups = list.filter((s) => s.id !== best.id);
          await startPlaybackWithStream(movie, best, { fallbackStreams: backups });
        } else {
          setPreparingStreamLabel(null);
          void openMovieDetails(movie);
        }
      } catch {
        setPreparingStreamLabel(null);
        void openMovieDetails(movie);
      }
    },
    [buildStreamsApiUrl, openMovieDetails, startPlaybackWithStream, tamilAudioOnly]
  );

  const visibleSeriesEpisodes = useMemo(() => {
    if (!seriesEpisodesData) return [];
    const list = seriesEpisodesData.episodes || [];
    if ((seriesEpisodesData.seasons?.length ?? 0) <= 1) return list;
    return list.filter((ep) => ep.season === selectedSeriesSeason);
  }, [seriesEpisodesData, selectedSeriesSeason]);

  const filteredStreams = useMemo(() => {
    switch (streamFilter) {
      case 'direct':
        return streams.filter((s) =>
          Boolean(s.directUrl || s.pendingResolveUrl || s.isGoogleDrive)
        );
      case 'fast':
        return streams.filter(
          (s) =>
            s.isFastRecommended ||
            Boolean(s.directUrl || s.pendingResolveUrl) ||
            s.seeders >= 10
        );
      case 'pure_tamil':
        return streams.filter((s) => s.isPureTamil);
      case 'multi_audio':
        return streams.filter((s) => s.isMultiAudio);
      case '1080p':
        return streams.filter((s) => s.qualityLabel.toLowerCase() === '1080p');
      case '4k':
        return streams.filter(
          (s) =>
            s.qualityLabel.toLowerCase() === '4k' ||
            s.qualityLabel.toLowerCase() === '1440p'
        );
      default:
        return streams;
    }
  }, [streams, streamFilter]);

  const openCategoryGrid = useCallback((sectionId: string) => {
    setCategoryInternalFilter('');
    setExpandedSort('default');
    setExpandedSectionId(sectionId);
  }, []);

  return (
    <section
      aria-label="Tamil Cinema OTT"
      className="space-y-6 rounded-3xl border border-white/[0.07] bg-[#0B0D13] p-4 text-white shadow-2xl sm:p-7"
    >
      {/* Clean Editorial Header + Search + Controls */}
      <div className="flex flex-col gap-4 border-b border-white/[0.07] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            Movies
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 tabular-nums">
            <span>{totalCatalogCount > 0 ? `${totalCatalogCount} Tamil titles synced` : 'Tamil OTT Cinema'}</span>
            <span aria-hidden="true">·</span>
            <span>{tamilMvMirror ? '1TamilMV Live + MediaFusion + TorrentsDB' : 'Multi-Source DoH'}</span>
            {lastSyncedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1 sm:w-80">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search movies across 1TamilMV & catalogs..."
              className="h-11 w-full rounded-full border border-white/[0.09] bg-[#050608] pl-10 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                aria-label="Clear movie search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTamilAudioOnly((v) => !v)}
            title="Filter strictly to movies with Tamil audio"
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-xs font-bold transition-colors cursor-pointer ${
              tamilAudioOnly
                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                : 'border-white/[0.09] bg-[#050608] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Languages className="h-4 w-4" aria-hidden="true" />
            <span>Tamil Only</span>
            {tamilAudioOnly && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>

          {!expandedSectionId && (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'rows' ? 'grid' : 'rows'))}
              aria-label={viewMode === 'rows' ? 'Switch to grid view' : 'Switch to row view'}
              title={viewMode === 'rows' ? 'Grid view' : 'Carousel rows view'}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.09] bg-[#050608] text-slate-300 hover:text-white cursor-pointer"
            >
              {viewMode === 'rows' ? (
                <Grid className="h-4 w-4" aria-hidden="true" />
              ) : (
                <LayoutList className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadHome(true)}
            aria-label="Refresh movies catalog"
            title="Sync latest 1TamilMV releases"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.09] bg-[#050608] text-slate-300 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Live Auto-Update Notification */}
      {autoUpdateBanner && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-400/35 bg-emerald-950/45 px-4 py-2.5 text-xs font-semibold text-emerald-200">
          <span>{autoUpdateBanner}</span>
          <button
            type="button"
            onClick={() => setAutoUpdateBanner(null)}
            aria-label="Dismiss update notification"
            className="flex h-8 w-8 items-center justify-center text-emerald-300 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Segmented Category Filter Bar */}
      {!expandedSectionId && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
          {(
            [
              { id: 'all', label: 'All Categories' },
              { id: 'marvel_movies', label: 'Marvel Movies' },
              { id: 'marvel_series', label: 'Marvel Series' },
              { id: 'action', label: 'Action' },
              { id: 'drama', label: 'Drama' },
              { id: 'comedy', label: 'Comedy' },
              { id: 'thriller', label: 'Thriller' },
              { id: 'scifi', label: 'Sci-Fi' },
              { id: 'horror', label: 'Horror' },
              { id: 'romance', label: 'Romance' },
              { id: '1tamilmv', label: '1TamilMV Latest' },
              { id: 'tmv_hollywood', label: 'Hollywood' },
              { id: 'tmv_dubbed', label: 'Tamil Dubbed' },
              { id: 'dubbed_series', label: 'Tamil Dubbed Series' },
              { id: 'webhd', label: '4K / WEB-HD' },
              { id: 'predvd', label: 'Theater / PreDVD' },
              { id: 'classics', label: 'HDTV & DVD' },
              { id: 'series', label: 'Web Series' },
              { id: 'mediafusion', label: 'MediaFusion' },
            ] as { id: HomeCategoryFilter; label: string }[]
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCategoryFilter(tab.id);
                  if (tab.id === 'tmv_hollywood') setSlideTab('hollywood');
                  else if (tab.id === 'tmv_dubbed') setSlideTab('dubbed');
                  else if (tab.id === '1tamilmv' || tab.id === 'all') setSlideTab('tamil');
                }}
                className={`h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'border border-white/[0.08] bg-[#050608] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* P2P Fast Stream Connection Banner */}
      {preparingStreamLabel && (
        <div className="flex items-center gap-3 rounded-2xl border border-rose-500/40 bg-[#10131C] px-4 py-3.5 shadow-lg">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-rose-400" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-white">Starting Fast Multi-Audio Stream...</p>
            <p className="truncate text-[11px] text-slate-300">{preparingStreamLabel}</p>
          </div>
        </div>
      )}

      {prepareError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          <span>{prepareError}</span>
          <button
            type="button"
            onClick={() => setPrepareError(null)}
            className="h-8 shrink-0 rounded-full bg-white/10 px-3 text-[11px] font-semibold text-white hover:bg-white/20 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search Results Grid */}
      {effectiveSearch && (
        <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-base font-bold text-white sm:text-lg">
                {searching
                  ? `Searching "${effectiveSearch}" across 1TamilMV & Tamil catalogs...`
                  : `Results for "${effectiveSearch}" (${searchResults?.length ?? 0})`}
              </h3>
              {!searching && (
                <p className="mt-0.5 text-xs text-slate-400">
                  Matches from live 1TamilMV search, MediaFusion Tamil & global metadata
                </p>
              )}
            </div>
            {searching && <Loader2 className="h-5 w-5 animate-spin text-rose-400" />}
          </div>
          {!searching && searchResults && searchResults.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">
              No Tamil-audio movies found for "{effectiveSearch}". Try another spelling or toggle Tamil Only off.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {(searchResults || []).map((movie) => (
                <MoviePosterCard
                  key={`search_${movie.id}`}
                  movie={movie}
                  gridMode
                  onClick={(m) => void openMovieDetails(m)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="space-y-6 animate-pulse">
          <div className="h-80 w-full rounded-3xl bg-[#10131C]" />
          {[0, 1].map((row) => (
            <div key={row} className="space-y-3">
              <div className="h-5 w-56 rounded-lg bg-[#10131C]" />
              <div className="flex gap-4 overflow-hidden">
                {[0, 1, 2, 3, 4, 5].map((col) => (
                  <div key={col} className="w-[144px] shrink-0 space-y-2 sm:w-[162px]">
                    <div className="aspect-[2/3] w-full rounded-2xl bg-[#10131C]" />
                    <div className="h-3.5 w-28 rounded bg-[#10131C]" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Offline / Error Retry */}
      {!loading && errorMsg && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#050608] px-6 py-16 text-center">
          <AlertTriangle className="h-10 w-10 text-rose-400" aria-hidden="true" />
          <h3 className="mt-3 font-display text-lg font-bold text-white">
            Catalog Temporarily Unavailable
          </h3>
          <p className="mt-1 max-w-md text-xs text-slate-400">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadHome(true)}
            className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-slate-950 shadow-lg hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Full Expanded Category Grid View (opened when clicking ">" arrow) */}
      {!loading && !errorMsg && expandedSection && (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setExpandedSectionId(null)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </button>
              <div className="min-w-0">
                <h3 className="truncate font-display text-lg font-extrabold text-white sm:text-xl">
                  {expandedSection.title}
                </h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  Showing {expandedSection.movies.length} of {expandedSection.totalMovies} movies
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-full border border-white/[0.08] bg-[#0B0D13] p-1">
                {(
                  [
                    { id: 'default', label: 'Latest' },
                    { id: 'year', label: 'Year' },
                    { id: 'az', label: 'A–Z' },
                  ] as { id: ExpandedSort; label: string }[]
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setExpandedSort(s.id)}
                    className={`h-8 rounded-full px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                      expandedSort === s.id
                        ? 'bg-white text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={categoryInternalFilter}
                  onChange={(e) => setCategoryInternalFilter(e.target.value)}
                  placeholder="Filter inside category..."
                  className="h-10 w-full rounded-full border border-white/[0.09] bg-[#0B0D13] pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {expandedSection.movies.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#050608] py-14 text-center text-xs text-slate-400">
              No movies match "{categoryInternalFilter}" in this category.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {expandedSection.movies.map((movie) => (
                <MoviePosterCard
                  key={`exp_${expandedSection.id}_${movie.id}`}
                  movie={movie}
                  isContinueWatching={expandedSection.isContinueWatching}
                  gridMode
                  onClick={(m) => void openMovieDetails(m)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Home: Cinematic 1TamilMV 3-Category Slide View + Category Carousels */}
      {!loading && !errorMsg && !expandedSection && (
        <div className="space-y-8">
          {currentSlideMovie && (
            <div
              onMouseEnter={() => setSlidePaused(true)}
              onMouseLeave={() => setSlidePaused(false)}
              className="relative overflow-hidden rounded-3xl border border-white/[0.09] bg-[#050608] shadow-2xl"
            >
              {/* 3-Category Switcher Toolbar */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#050608]/85 px-4 py-2.5 backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-2 text-[11px] font-bold tracking-wide text-rose-400">
                    1TamilMV Spotlight
                  </span>
                  {(
                    [
                      { id: 'tamil', label: 'Tamil', count: tmvSlidesByCategory.tamil.length },
                      { id: 'hollywood', label: 'Hollywood', count: tmvSlidesByCategory.hollywood.length },
                      { id: 'dubbed', label: 'Tamil Dubbed', count: tmvSlidesByCategory.dubbed.length },
                    ] as { id: SlideTab; label: string; count: number }[]
                  ).map((st) => {
                    const active = slideTab === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setSlideTab(st.id)}
                        className={`h-8 whitespace-nowrap rounded-full px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-950'
                            : 'bg-white/[0.06] text-slate-300 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        {st.label}
                        {st.count > 0 ? ` (${st.count})` : ''}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIndex((prev) =>
                        activeSlideList.length > 0
                          ? (prev - 1 + activeSlideList.length) % activeSlideList.length
                          : 0
                      )
                    }
                    aria-label="Previous slide"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/5 text-white hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-[40px] text-center font-mono text-[11px] text-slate-300 tabular-nums">
                    {slideIndex + 1}/{activeSlideList.length}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIndex((prev) =>
                        activeSlideList.length > 0 ? (prev + 1) % activeSlideList.length : 0
                      )
                    }
                    aria-label="Next slide"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/5 text-white hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Balanced 2-Column Hero Stage */}
              <div className="relative min-h-[290px] sm:min-h-[340px]">
                {(currentSlideMovie.backgroundUrl || currentSlideMovie.posterUrl) && (
                  <img
                    key={currentSlideMovie.id}
                    src={currentSlideMovie.backgroundUrl || currentSlideMovie.posterUrl}
                    alt={currentSlideMovie.name}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover opacity-50 transition-opacity duration-500"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#050608] via-[#050608]/80 to-[#050608]/30" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#050608] via-[#050608]/80 to-transparent" />

                <div className="relative flex min-h-[290px] items-end justify-between gap-8 p-5 sm:min-h-[340px] sm:p-8">
                  <div className="max-w-2xl flex-1">
                    {/* Unboxed clean metadata line */}
                    <p className="text-xs font-semibold text-emerald-300 tabular-nums">
                      {[
                        currentSlideMovie.catalogSource,
                        currentSlideMovie.audioBadge || 'Tamil Audio',
                        currentSlideMovie.qualityBadge,
                        currentSlideMovie.releaseYear,
                        currentSlideMovie.imdbRating ? `IMDb ★ ${currentSlideMovie.imdbRating}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>

                    <h3
                      className="mt-2 font-display text-2xl font-black tracking-tight text-white sm:text-4xl"
                      style={{ textWrap: 'balance' }}
                    >
                      {currentSlideMovie.name}
                    </h3>

                    <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                      {currentSlideMovie.description ||
                        'Synced live from 1TamilMV with fast HD P2P streaming & multi-audio switching inside the player.'}
                    </p>

                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleQuickPlayMovie(currentSlideMovie)}
                        className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-slate-950 shadow-lg transition-colors hover:bg-slate-100 cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-slate-950" aria-hidden="true" />
                        Fast Play HD
                      </button>
                      <button
                        type="button"
                        onClick={() => void openMovieDetails(currentSlideMovie)}
                        className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/10 px-5 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/20 cursor-pointer"
                      >
                        <Info className="h-4 w-4" aria-hidden="true" />
                        Sources &amp; Audio Tracks
                      </button>
                    </div>

                    {/* Slide Dots */}
                    {activeSlideList.length > 1 && (
                      <div className="mt-5 flex items-center gap-1.5">
                        {activeSlideList.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setSlideIndex(idx)}
                            aria-label={`Show slide ${idx + 1}: ${item.name}`}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === slideIndex
                                ? 'w-7 bg-white'
                                : 'w-2 bg-white/30 hover:bg-white/60'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Crisp Desktop Poster Anchor */}
                  {(currentSlideMovie.posterUrl || currentSlideMovie.backgroundUrl) && (
                    <button
                      type="button"
                      onClick={() => void openMovieDetails(currentSlideMovie)}
                      className="hidden h-56 w-40 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-[#0B0D13] shadow-2xl transition-transform hover:scale-[1.03] md:block cursor-pointer"
                    >
                      <img
                        src={currentSlideMovie.posterUrl || currentSlideMovie.backgroundUrl}
                        alt={currentSlideMovie.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {viewMode === 'grid' ? (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between">
                <h3 className="font-display text-base font-bold text-white sm:text-lg">
                  Tamil Movies Grid ({gridMovies.length})
                </h3>
                <span className="text-xs text-emerald-300">
                  {tamilAudioOnly ? 'Strictly Tamil Audio' : 'All Languages'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                {gridMovies.map((movie) => (
                  <MoviePosterCard
                    key={`grid_${movie.id}`}
                    movie={movie}
                    gridMode
                    onClick={(m) => void openMovieDetails(m)}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-8">
              {visibleSections.map((section) => (
                <div key={section.id} className="space-y-3">
                  {/* Clean Category Header + Clickable Arrow to Show ALL Movies */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openCategoryGrid(section.id)}
                      className="group flex min-w-0 items-center gap-2 text-left cursor-pointer"
                    >
                      <h3 className="truncate font-display text-base font-bold text-white group-hover:text-rose-300 sm:text-lg">
                        {section.title}
                      </h3>
                      <ChevronRight
                        className="h-5 w-5 shrink-0 text-rose-400 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => openCategoryGrid(section.id)}
                      className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-300 hover:border-white/25 hover:text-white cursor-pointer tabular-nums"
                    >
                      <span>See All ({section.movies.length})</span>
                      <ChevronRight className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="no-scrollbar flex gap-4 overflow-x-auto pb-2">
                    {section.movies.map((movie) => (
                      <MoviePosterCard
                        key={`${section.id}_${movie.id}`}
                        movie={movie}
                        isContinueWatching={section.isContinueWatching}
                        onClick={(m) => void openMovieDetails(m)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Movie Details OR Web Series Episode-Wise Sheet */}
      {selectedMovie && (() => {
        const isSeriesSheet = isWebSeriesItem(selectedMovie) && !showRawSourcesForSeries;
        const activeQuality = seriesEpisodesData?.selectedQuality || '1080p';
        const availableQualities = seriesEpisodesData?.availableQualities || [];
        const seasons = seriesEpisodesData?.seasons || [];

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedMovie.name}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-0 backdrop-blur-md sm:items-center sm:p-4"
            onClick={() => setSelectedMovie(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="mx-sheet-enter flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/[0.1] bg-[#0B0D13] text-white shadow-2xl sm:rounded-3xl"
            >
              {/* Sheet Header */}
              <div className="flex gap-4 border-b border-white/[0.07] p-5">
                <div className="h-32 w-[88px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#10131C]">
                  {selectedMovie.posterUrl || selectedMovie.backgroundUrl ? (
                    <img
                      src={selectedMovie.posterUrl || selectedMovie.backgroundUrl}
                      alt={selectedMovie.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Film className="h-7 w-7 text-slate-500" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {isWebSeriesItem(selectedMovie) && (
                        <p className="text-[11px] font-bold uppercase tracking-wider text-rose-400">
                          Web Series · {activeQuality}
                        </p>
                      )}
                      <h3 className="font-display text-lg font-bold leading-snug text-white sm:text-xl">
                        {selectedMovie.name}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedMovie(null)}
                      aria-label="Close details"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Clean unboxed typographic metadata */}
                  <p className="mt-1 text-xs text-slate-300 tabular-nums">
                    {[
                      selectedMovie.audioBadge || 'Tamil Audio',
                      isSeriesSheet
                        ? `${seriesEpisodesData?.episodes.length ?? 0} Episodes`
                        : selectedMovie.qualityBadge,
                      selectedMovie.releaseYear,
                      selectedMovie.runtime,
                      selectedMovie.imdbRating ? `IMDb ★ ${selectedMovie.imdbRating}` : null,
                      selectedMovie.genres?.slice(0, 3).join(', '),
                    ]
                      .filter(Boolean)
                      .join(' · ') || selectedMovie.catalogSource}
                  </p>

                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-400">
                    {selectedMovie.description ||
                      (isWebSeriesItem(selectedMovie)
                        ? 'Select an episode below to play instantly in 1080p Full HD with Tamil & Multi-Audio track switching.'
                        : 'Choose a Fast Stream below for smooth instant playback, or select Multi-Audio tracks inside the player.')}
                  </p>
                </div>
              </div>

              {isSeriesSheet ? (
                <>
                  {/* Series Quality Status + Optional Quality Switcher + Season Tabs */}
                  <div className="space-y-2.5 border-b border-white/10 px-5 py-3">
                    {seriesEpisodesData?.usedFallbackQuality && seriesEpisodesData.fallbackMessage && (
                      <div className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-200">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                        <span>{seriesEpisodesData.fallbackMessage}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-extrabold text-emerald-300">
                          {activeQuality} {activeQuality === '1080p' ? 'Full HD (Default)' : 'Active'}
                        </span>
                        {seasons.length > 1 && (
                          <div className="flex items-center gap-1 pl-1">
                            {seasons.map((seasonNum) => (
                              <button
                                key={`season_${seasonNum}`}
                                type="button"
                                onClick={() => setSelectedSeriesSeason(seasonNum)}
                                className={`h-8 rounded-lg px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                                  selectedSeriesSeason === seasonNum
                                    ? 'bg-rose-600 text-white'
                                    : 'border border-white/12 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                                }`}
                              >
                                Season {seasonNum}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {availableQualities.length > 1 &&
                          availableQualities.map((q) => {
                            const isSelectedQ = q.toLowerCase() === activeQuality.toLowerCase();
                            return (
                              <button
                                key={`sq_${q}`}
                                type="button"
                                onClick={() => void fetchSeriesEpisodes(selectedMovie, q)}
                                className={`h-8 rounded-lg px-2.5 font-mono text-xs font-bold transition-colors cursor-pointer ${
                                  isSelectedQ
                                    ? 'bg-rose-600 text-white'
                                    : 'border border-white/12 bg-white/[0.04] text-slate-300 hover:bg-white/10 hover:text-white'
                                }`}
                              >
                                {q}
                              </button>
                            );
                          })}

                        <button
                          type="button"
                          onClick={() => {
                            setShowRawSourcesForSeries(true);
                            void fetchStreamsForSelected(false);
                          }}
                          className="h-8 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                        >
                          All Sources
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Episode List (Episode 1, Episode 2, ...) */}
                  <div className="flex-1 space-y-2 overflow-y-auto p-5">
                    {seriesEpisodesLoading ? (
                      <div className="flex items-center gap-3 py-8 text-xs text-slate-300">
                        <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
                        Loading 1080p episodes from 1TamilMV...
                      </div>
                    ) : seriesEpisodesError ? (
                      <div className="space-y-3 py-8 text-center">
                        <p className="text-xs text-rose-300">{seriesEpisodesError}</p>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => void fetchSeriesEpisodes(selectedMovie, '1080p')}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry Episodes
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowRawSourcesForSeries(true);
                              void fetchStreamsForSelected(false);
                            }}
                            className="inline-flex h-9 items-center rounded-lg border border-white/15 bg-white/5 px-4 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
                          >
                            View Raw Sources
                          </button>
                        </div>
                      </div>
                    ) : visibleSeriesEpisodes.length === 0 ? (
                      <div className="space-y-3 py-8 text-center">
                        <p className="text-xs text-slate-400">
                          No individual episode files were found for this release.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRawSourcesForSeries(true);
                            void fetchStreamsForSelected(false);
                          }}
                          className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
                        >
                          Open All Available Sources
                        </button>
                      </div>
                    ) : (
                      visibleSeriesEpisodes.map((ep) => {
                        const epNumPadded = String(ep.episode).padStart(2, '0');
                        const qColor =
                          ep.qualityLabel === '4K' || ep.qualityLabel === '1440p'
                            ? 'text-amber-300'
                            : ep.qualityLabel === '1080p' || ep.qualityLabel === 'HD'
                            ? 'text-emerald-300'
                            : ep.qualityLabel === '720p'
                            ? 'text-cyan-300'
                            : 'text-slate-300';

                        return (
                          <button
                            key={ep.id}
                            type="button"
                            onClick={() => void handlePlaySeriesEpisode(selectedMovie, ep)}
                            className="group flex w-full items-center gap-3.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-left transition-colors hover:border-rose-400/55 hover:bg-white/[0.09] cursor-pointer"
                          >
                            <div className="flex h-11 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-[#161D2F] font-mono">
                              <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
                                EP
                              </span>
                              <span className="text-sm font-black leading-none text-white tabular-nums">
                                {epNumPadded}
                              </span>
                            </div>

                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-white group-hover:text-rose-200">
                                  {ep.label}
                                </span>
                                {ep.episodeTitle && (
                                  <span className="truncate text-xs font-medium text-slate-300">
                                    · {ep.episodeTitle}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                                <span className={`font-mono font-bold ${qColor}`}>
                                  {ep.qualityLabel}
                                </span>
                                {ep.sizeLabel && (
                                  <span className="text-slate-400">· {ep.sizeLabel}</span>
                                )}
                                <span className="font-semibold text-slate-200">
                                  ·{' '}
                                  {ep.audioLanguages.length > 0
                                    ? ep.audioLanguages.map((lang, idx) => (
                                        <span key={`${ep.id}_${lang}`}>
                                          {idx > 0 && ' + '}
                                          <span className={LANG_LABEL_COLORS[lang] || 'text-slate-200'}>
                                            {lang}
                                          </span>
                                        </span>
                                      ))
                                    : ep.audioLabel}
                                </span>
                              </div>
                            </div>

                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-600/20 text-rose-400 transition-colors group-hover:bg-rose-600 group-hover:text-white">
                              <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Quality & Speed Filter Bar (Movies or Raw Series Sources) */}
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-5 py-3">
                    {isWebSeriesItem(selectedMovie) && (
                      <button
                        type="button"
                        onClick={() => setShowRawSourcesForSeries(false)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Episodes
                      </button>
                    )}

                    {(
                      [
                        { id: 'all', label: 'All Tamil' },
                        { id: 'direct', label: 'Direct / GDrive' },
                        { id: 'fast', label: 'Fast Play' },
                        { id: 'pure_tamil', label: 'Pure Tamil' },
                        { id: 'multi_audio', label: 'Multi-Audio' },
                        { id: '1080p', label: '1080p' },
                        { id: '4k', label: '4K' },
                      ] as { id: StreamFilter; label: string }[]
                    ).map((chip) => {
                      const active = streamFilter === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setStreamFilter(chip.id)}
                          className={`h-8 whitespace-nowrap rounded-full px-3 text-xs font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-white text-slate-950'
                              : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => void fetchStreamsForSelected(!showNonTamilStreams)}
                      className={`ml-auto inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold cursor-pointer ${
                        showNonTamilStreams
                          ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                          : 'border-white/10 bg-white/[0.04] text-slate-300 hover:text-white'
                      }`}
                    >
                      <AudioLines className="h-3.5 w-3.5" />
                      {showNonTamilStreams ? 'All Audio' : 'Other Audio'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void fetchStreamsForSelected(showNonTamilStreams)}
                      aria-label="Refresh streams"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-300 hover:text-white cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${streamsLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {/* Streams List */}
                  <div className="flex-1 space-y-2 overflow-y-auto p-5">
                    {streamsLoading ? (
                      <div className="flex items-center gap-3 py-8 text-xs text-slate-300">
                        <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
                        Fetching fast Tamil &amp; Multi-Audio streams from 1TamilMV, TorrentsDB, Torrentio &amp; MediaFusion...
                      </div>
                    ) : filteredStreams.length === 0 ? (
                      <div className="space-y-3 py-8 text-center">
                        <p className="text-xs text-slate-400">
                          {streams.length === 0
                            ? totalStreamsBeforeFilter > 0
                              ? `${totalStreamsBeforeFilter} non-Tamil streams were filtered out.`
                              : 'No streams returned for this movie.'
                            : `No streams match "${streamFilter.replace('_', ' ')}".`}
                        </p>
                        {streams.length === 0 && totalStreamsBeforeFilter > 0 && !showNonTamilStreams && (
                          <button
                            type="button"
                            onClick={() => void fetchStreamsForSelected(true)}
                            className="rounded-full border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                          >
                            Show All {totalStreamsBeforeFilter} Available Streams
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredStreams.map((stream) => {
                        const qColor =
                          stream.qualityLabel === '4K' || stream.qualityLabel === '1440p'
                            ? 'text-amber-300'
                            : stream.qualityLabel === '1080p' || stream.qualityLabel === 'HD'
                            ? 'text-emerald-300'
                            : stream.qualityLabel === '720p'
                            ? 'text-cyan-300'
                            : 'text-slate-300';

                        const isDirectDownloadable =
                          !stream.infoHash &&
                          (Boolean(stream.directUrl) || Boolean(stream.pendingResolveUrl));
                        const isDownloadingThis = downloadingStreamId === stream.id;

                        return (
                          <div
                            key={stream.id}
                            className="flex w-full items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#050608] px-3.5 py-3 transition-colors hover:border-rose-400/45 hover:bg-white/[0.05]"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                void startPlaybackWithStream(selectedMovie, stream, {
                                  fallbackStreams: streams,
                                })
                              }
                              className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                            >
                              <div
                                className={`flex h-11 w-14 shrink-0 items-center justify-center rounded-xl bg-[#10131C] font-mono text-xs font-extrabold ${qColor}`}
                              >
                                {stream.qualityLabel}
                              </div>

                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="line-clamp-1 text-xs font-bold text-white">
                                  {stream.displayTitle}
                                </p>

                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
                                  {stream.isFastRecommended && (
                                    <span className="inline-flex items-center gap-0.5 font-bold text-emerald-300">
                                      <Zap className="h-3 w-3" aria-hidden="true" />
                                      Fast Smooth
                                    </span>
                                  )}
                                  <span className="font-semibold text-slate-200">
                                    {stream.audioLanguages.map((lang, idx) => (
                                      <span key={`${stream.id}_${lang}`}>
                                        {idx > 0 && ' + '}
                                        <span className={LANG_LABEL_COLORS[lang] || 'text-slate-200'}>
                                          {lang}
                                        </span>
                                      </span>
                                    ))}
                                  </span>
                                  {stream.sizeLabel && (
                                    <span className="text-slate-400">· {stream.sizeLabel}</span>
                                  )}
                                  <span
                                    className={
                                      stream.directUrl
                                        ? 'font-semibold text-emerald-300'
                                        : stream.pendingResolveUrl
                                        ? 'font-semibold text-cyan-300'
                                        : 'text-slate-400'
                                    }
                                  >
                                    ·{' '}
                                    {stream.directUrl
                                      ? stream.isGoogleDrive
                                        ? 'GDrive Direct'
                                        : 'Direct Ready'
                                      : stream.pendingResolveUrl
                                      ? stream.isGoogleDrive
                                        ? 'GDrive (Auto-Unwrap)'
                                        : stream.isMultiHopAdLink
                                        ? 'Ad-Cross -> Direct'
                                        : 'Direct (Auto-Unwrap)'
                                      : `${stream.seeders} peers`}
                                  </span>
                                  <span className="text-rose-300">· {stream.providerName}</span>
                                  {stream.sourceHops && stream.sourceHops.length > 0 && (
                                    <span className="truncate text-slate-400">
                                      · {stream.sourceHops.join(' → ')}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <Play className="h-4 w-4 shrink-0 fill-rose-500 text-rose-500" />
                            </button>

                            {isDirectDownloadable && (
                              <button
                                type="button"
                                onClick={() => void handleDownloadDirectStream(selectedMovie, stream)}
                                disabled={Boolean(downloadingStreamId)}
                                aria-label={`Download ${stream.displayTitle}`}
                                title="Download movie file"
                                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-300 transition-colors hover:bg-emerald-500/30 hover:text-white disabled:opacity-50 cursor-pointer"
                              >
                                {isDownloadingThis ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Download className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}
    </section>
  );
};
