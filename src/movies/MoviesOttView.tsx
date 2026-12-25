import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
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
  Sparkles,
  Star,
  X,
  Youtube,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { MovieDetailPage, type DetailStreamFilter } from './MovieDetailPage';
import type {
  DailyUpdatesResponse,
  DatabaseQueryResponse,
  DatabaseStats,
  MovieAudioTrackInfo,
  MovieCatalogItem,
  MovieCategorySection,
  MovieContentCategory,
  MovieStreamOption,
  MovieTorrentPlaybackSession,
  MovieTrailerItem,
  MoviesHomeResponse,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
  TamilMvSlidesResponse,
} from './moviesTypes';
import {
  getContinueWatchingMovies,
  getMovieResumeSec,
  purgeLegacyMovieCaches,
} from './moviesStorage';
import {
  buildOrderedMovieFallbackCandidates,
  is1080pQuality,
  selectSmartDefaultMovieStream,
  selectStrict1080pSeriesPlayTarget,
  type ContentPriorityCategory,
} from './moviePlaybackUtils';
import { resolveMoviesBackStep } from '../utils/appBackNavigation';

interface MoviesOttViewProps {
  globalSearchQuery: string;
  activeMovieId?: string | null;
  nativePlayerReturnCount?: number;
  onPlayMovie: (
    mediaItem: MediaItem,
    movieMeta: MovieCatalogItem,
    torrentSession?: MovieTorrentPlaybackSession
  ) => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

type StreamFilter = DetailStreamFilter;
type HomeCategoryFilter =
  | 'all'
  | 'daily'
  | 'tamil_movies'
  | 'tamil_series'
  | 'dubbed_movies'
  | 'dubbed_series'
  | 'top_imdb'
  | 'decade_2010s'
  | 'decade_2000s'
  | 'decade_1990s'
  | 'decade_1980s'
  | 'marvel_movies'
  | 'marvel_series'
  | 'action'
  | 'thriller'
  | 'drama'
  | 'comedy'
  | 'romance'
  | 'scifi'
  | 'horror'
  | 'family'
  | 'animation'
  | 'series'
  | 'classics';
type SlideTab = 'daily' | 'tamil' | 'series' | 'dubbed';
type ExpandedSort = 'default' | 'az' | 'year' | 'rating';
type DbCategoryFilter = 'all' | 'daily' | MovieContentCategory;
type DbDecadeFilter = 'all' | '2020s' | '2010s' | '2000s' | '1990s' | '1980s';
type DbSortMode = 'latest' | 'rating' | 'year_desc' | 'year_asc' | 'az';


function isWebSeriesItem(movie: MovieCatalogItem): boolean {
  if (movie.isSeries) return true;
  if (movie.id.startsWith('mda:') || movie.id.startsWith('idb:')) return true;
  if (/series/i.test(movie.catalogSource || '')) return true;
  if (/\b(?:s\d{1,2}\s*ep?\s*\(?\d+|season\s*\d+|ep\s*\(\d+\s*[-–]\s*\d+\)|all\s+episodes?|web[\s._-]*series)\b/i.test(`${movie.name} ${movie.description || ''}`)) {
    return true;
  }
  return false;
}

function getMoviePriorityCategory(movie: MovieCatalogItem): ContentPriorityCategory {
  if (!isWebSeriesItem(movie)) return 'movie';
  const idLower = (movie.id || '').toLowerCase();
  const topicLower = (movie.topicUrl || '').toLowerCase();
  if (idLower.startsWith('mda:') || topicLower.includes('moviesda')) return 'tamil_series';
  if (idLower.startsWith('idb:') || topicLower.includes('isaidub')) return 'dubbed_series';
  const hint = `${movie.catalogSource || ''} ${movie.name || ''}`;
  if (
    /\b(hollywood|marvel|english|korean|hindi|telugu|malayalam|japanese|chinese|spanish|dubbed|isaidub)\b/i.test(
      hint
    )
  ) {
    return 'dubbed_series';
  }
  return 'tamil_series';
}

function MoviePosterCard({
  movie,
  isContinueWatching,
  gridMode,
  onClick,
  onOpenTrailer,
}: {
  movie: MovieCatalogItem;
  isContinueWatching?: boolean;
  gridMode?: boolean;
  onClick: (movie: MovieCatalogItem) => void;
  onOpenTrailer?: (movie: MovieCatalogItem, e: React.MouseEvent) => void;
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
    <div
      className={`group flex flex-col text-left transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] ${
        gridMode ? 'w-full' : 'w-[144px] shrink-0 sm:w-[162px]'
      }`}
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#10131C] shadow-lg shadow-black/60 transition-colors group-hover:border-rose-400/50">
        <button
          type="button"
          onClick={() => onClick(movie)}
          aria-label={`Open ${movie.name}`}
          className="block h-full w-full cursor-pointer text-left"
        >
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
          <div
            className={`pointer-events-none absolute top-1/2 left-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-200 group-hover:opacity-100 ${
              onOpenTrailer ? '-translate-x-11' : '-translate-x-1/2'
            }`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-950 shadow-xl transition-transform group-hover:scale-105">
              <Play className="ml-0.5 h-4.5 w-4.5 fill-slate-950" aria-hidden="true" />
            </div>
          </div>

          {/* Single clean corner optical lens stamp */}
          {movie.imdbRating &&
            movie.imdbRating !== '0' &&
            movie.imdbRating !== '0.0' &&
            !isContinueWatching && (
              <span className="absolute left-2 top-2 inline-flex items-center gap-0.5 rounded-md border border-amber-400/35 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-amber-300 backdrop-blur-md">
                ★ {movie.imdbRating}
              </span>
            )}
          {isContinueWatching && (movie.progressPercent ?? 0) > 0 ? (
            <>
              <span className="absolute right-2 top-2 rounded-md border border-cyan-400/35 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300 backdrop-blur-md">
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
            <span className="absolute right-2 top-2 rounded-md border border-white/15 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300 backdrop-blur-md">
              {movie.qualityBadge}
            </span>
          ) : null}

          {/* Subtle bottom inline caption inside gradient scrim */}
          <span className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 truncate font-mono text-[10px] font-medium text-slate-200/90">
            {isWebSeriesItem(movie)
              ? `${movie.isDubbed ? 'DUB SERIES' : 'SERIES'} · ${audioLabel}`
              : `${audioLabel} · ${sourceShort}`}
          </span>
        </button>

        {onOpenTrailer && (
          <button
            type="button"
            title="Watch Trailer"
            aria-label={`Watch trailer for ${movie.name}`}
            onClick={(e) => onOpenTrailer(movie, e)}
            className="absolute top-1/2 left-1/2 z-10 flex h-10 w-10 translate-x-1 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/80 text-rose-400 opacity-0 shadow-xl backdrop-blur-md transition-all duration-200 group-hover:opacity-100 hover:scale-110 hover:border-rose-400 hover:text-white focus:opacity-100 cursor-pointer"
          >
            <Youtube className="h-4.5 w-4.5 fill-rose-500" aria-hidden="true" />
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => onClick(movie)}
        className="mt-2.5 flex w-full flex-col text-left cursor-pointer"
      >
        <h3 className="line-clamp-2 text-[13px] font-bold leading-snug text-slate-100 transition-colors group-hover:text-white">
          {movie.name}
        </h3>
        <p className="mt-0.5 w-full truncate text-[11px] text-slate-400 tabular-nums">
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
    </div>
  );
}

const MOVIES_HOME_INCREMENTAL_SYNC_MS = 90 * 1000;

function restoreWindowScrollY(targetY: number) {
  if (typeof window === 'undefined') return;
  const clamped = Math.max(0, Math.round(targetY));
  const apply = () => window.scrollTo({ top: clamped, behavior: 'auto' });
  apply();
  window.requestAnimationFrame(() => {
    apply();
    window.requestAnimationFrame(apply);
  });
  window.setTimeout(apply, 45);
}

export const MoviesOttView: React.FC<MoviesOttViewProps> = ({
  globalSearchQuery,
  activeMovieId,
  nativePlayerReturnCount = 0,
  onPlayMovie,
  registerBackHandler,
}) => {
  const [sections, setSections] = useState<MovieCategorySection[]>([]);
  const [heroBanners, setHeroBanners] = useState<MovieCatalogItem[]>([]);
  const [databaseStats, setDatabaseStats] = useState<DatabaseStats | null>(null);
  const [tamilMvMirror, setTamilMvMirror] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingDaily, setSyncingDaily] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [continueItems, setContinueItems] = useState<MovieCatalogItem[]>(() =>
    getContinueWatchingMovies()
  );

  const [localSearch, setLocalSearch] = useState('');
  const [searchResults, setSearchResults] = useState<MovieCatalogItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchSavedAt, setSearchSavedAt] = useState<number | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<HomeCategoryFilter>('all');
  const [tamilAudioOnly, setTamilAudioOnly] = useState(true);
  const [viewMode, setViewMode] = useState<'rows' | 'grid'>('rows');

  // Full 1980-2026 Database Explorer state
  const [dbMode, setDbMode] = useState(false);
  const [dbCategory, setDbCategory] = useState<DbCategoryFilter>('all');
  const [dbDecade, setDbDecade] = useState<DbDecadeFilter>('all');
  const [dbYearFrom, setDbYearFrom] = useState<number>(1980);
  const [dbYearTo, setDbYearTo] = useState<number>(2026);
  const [dbGenre, setDbGenre] = useState<string>('all');
  const [dbSort, setDbSort] = useState<DbSortMode>('latest');
  const [dbQuery, setDbQuery] = useState<string>('');
  const [dbPage, setDbPage] = useState<number>(1);
  const [dbData, setDbData] = useState<DatabaseQueryResponse | null>(null);
  const [dbLoading, setDbLoading] = useState(false);

  // Full Category View (opened via ">" arrow mark next to any category title)
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [categoryInternalFilter, setCategoryInternalFilter] = useState('');
  const [expandedSort, setExpandedSort] = useState<ExpandedSort>('default');

  // Hero Banner Carousel state (Daily Releases / Tamil / Series / Tamil Dubbed)
  const [slideTab, setSlideTab] = useState<SlideTab>('daily');
  const [slideIndex, setSlideIndex] = useState(0);
  const [slidePaused, setSlidePaused] = useState(false);
  const [failedSpotlightUrls, setFailedSpotlightUrls] = useState<Record<string, boolean>>({});

  // Live Auto-Update state when daily releases or 1TamilMV updates arrive
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [autoUpdateBanner, setAutoUpdateBanner] = useState<string | null>(null);
  const lastSignatureRef = useRef<string>('');
  const knownTmvIdsRef = useRef<Set<string>>(new Set());
  const lastSyncAttemptRef = useRef<number>(0);

  const [selectedMovie, setSelectedMovie] = useState<MovieCatalogItem | null>(null);
  const [streams, setStreams] = useState<MovieStreamOption[]>([]);
  const [totalStreamsBeforeFilter, setTotalStreamsBeforeFilter] = useState(0);
  const [streamsLoading, setStreamsLoading] = useState(false);
  const [streamsSavedAt, setStreamsSavedAt] = useState<number | null>(null);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all');
  const [showNonTamilStreams, setShowNonTamilStreams] = useState(false);

  // Web Series Episode-Wise Sheet state (1080p fixed default + graceful fallback)
  const [seriesEpisodesData, setSeriesEpisodesData] = useState<SeriesEpisodesResponse | null>(null);
  const [seriesEpisodesLoading, setSeriesEpisodesLoading] = useState(false);
  const [seriesSavedAt, setSeriesSavedAt] = useState<number | null>(null);
  const [seriesEpisodesError, setSeriesEpisodesError] = useState<string | null>(null);
  const [selectedSeriesSeason, setSelectedSeriesSeason] = useState<number>(1);
  const [showRawSourcesForSeries, setShowRawSourcesForSeries] = useState(false);

  const [preparingStreamLabel, setPreparingStreamLabel] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const [downloadingStreamId, setDownloadingStreamId] = useState<string | null>(null);

  // Movie Trailers & Teasers state for Full-Page Movie Detail view
  const [selectedMovieTrailers, setSelectedMovieTrailers] = useState<MovieTrailerItem[]>([]);
  const [selectedMovieTrailersLoading, setSelectedMovieTrailersLoading] = useState(false);
  const [preferredDetailTrailerId, setPreferredDetailTrailerId] = useState<string | undefined>(undefined);

  const selectedDetailMovieIdRef = useRef<string | null>(null);
  const selectedMovieRef = useRef<MovieCatalogItem | null>(selectedMovie);
  selectedMovieRef.current = selectedMovie;
  const savedCatalogScrollYRef = useRef<number>(0);
  const savedSubViewScrollYRef = useRef<number>(0);
  const savedPlayerReturnScrollYRef = useRef<number>(0);
  const prevActiveMovieIdRef = useRef<string | null>(activeMovieId ?? null);
  const prevNativeReturnCountRef = useRef<number>(nativePlayerReturnCount);

  const closeMovieDetails = useCallback(() => {
    selectedDetailMovieIdRef.current = null;
    setSelectedMovie(null);
    setPreferredDetailTrailerId(undefined);
    restoreWindowScrollY(savedCatalogScrollYRef.current);
  }, []);

  const closeDbExplorer = useCallback(() => {
    setDbMode(false);
    restoreWindowScrollY(savedSubViewScrollYRef.current);
  }, []);

  const closeExpandedSection = useCallback(() => {
    setExpandedSectionId(null);
    setCategoryInternalFilter('');
    setExpandedSort('default');
    restoreWindowScrollY(savedSubViewScrollYRef.current);
  }, []);

  const searchTimerRef = useRef<number | null>(null);
  const effectiveSearch = (localSearch || globalSearchQuery).trim();

  const handleBackStep = useCallback(() => {
    if (!selectedMovie && !expandedSectionId && !localSearch.trim() && dbMode) {
      closeDbExplorer();
      return true;
    }
    const action = resolveMoviesBackStep({
      hasSelectedMovie: selectedMovie !== null,
      isSeries: selectedMovie ? isWebSeriesItem(selectedMovie) : false,
      showRawSourcesForSeries,
      localSearch,
      expandedSectionId,
      categoryFilter,
      viewMode,
    });
    switch (action) {
      case 'close_raw_sources':
        setShowRawSourcesForSeries(false);
        return true;
      case 'close_movie_detail':
        closeMovieDetails();
        return true;
      case 'clear_search':
        setLocalSearch('');
        return true;
      case 'close_expanded_section':
        closeExpandedSection();
        return true;
      case 'reset_category_filter':
        setCategoryFilter('all');
        return true;
      case 'reset_view_mode':
        setViewMode('rows');
        return true;
      default:
        return false;
    }
  }, [
    selectedMovie,
    showRawSourcesForSeries,
    localSearch,
    expandedSectionId,
    categoryFilter,
    viewMode,
    dbMode,
    closeDbExplorer,
    closeMovieDetails,
    closeExpandedSection,
  ]);

  const handleBackStepRef = useRef(handleBackStep);
  handleBackStepRef.current = handleBackStep;

  useEffect(() => {
    if (!registerBackHandler) return;
    const dispatcher = () => handleBackStepRef.current();
    registerBackHandler(dispatcher);
    return () => {
      registerBackHandler(null);
    };
  }, [registerBackHandler]);

  useEffect(() => {
    purgeLegacyMovieCaches();
  }, []);

  // Refresh Continue Watching row and restore exact scroll position whenever playback closes
  useEffect(() => {
    const prevId = prevActiveMovieIdRef.current;
    const nextId = activeMovieId ?? null;
    prevActiveMovieIdRef.current = nextId;

    const nativeReturned = prevNativeReturnCountRef.current !== nativePlayerReturnCount;
    prevNativeReturnCountRef.current = nativePlayerReturnCount;

    setContinueItems(getContinueWatchingMovies());
    if ((prevId && !nextId) || nativeReturned) {
      restoreWindowScrollY(savedPlayerReturnScrollYRef.current);
    }
  }, [activeMovieId, nativePlayerReturnCount]);

  const recordKnownTmvIds = useCallback((secList: MovieCategorySection[]) => {
    const ids = new Set<string>();
    for (const sec of secList) {
      if (sec.id === 'db_daily_releases') {
        for (const m of sec.movies) ids.add(m.id);
      }
    }
    knownTmvIdsRef.current = ids;
  }, []);

  const loadingRef = useRef(loading);
  loadingRef.current = loading;

  // Incremental live scraper sync feeding newly discovered releases into our Master DB
  const checkTamilMvIncrementalUpdate = useCallback(
    async (force = false, ignoreLoading = false) => {
      if (loadingRef.current && !ignoreLoading) return;
      const now = Date.now();
      if (!force && now - lastSyncAttemptRef.current < MOVIES_HOME_INCREMENTAL_SYNC_MS) return;
      lastSyncAttemptRef.current = now;

      try {
        const params = new URLSearchParams();
        if (lastSignatureRef.current && !force) {
          params.set('sinceSignature', lastSignatureRef.current);
        }
        if (force) params.set('refresh', '1');
        const qs = params.toString();
        const res = await fetch(`/api/movies/tamilmv-latest${qs ? `?${qs}` : ''}`);
        if (!res.ok) return;
        const data = (await res.json()) as TamilMvSlidesResponse & { unchanged?: boolean };

        setLastSyncedAt(data.syncedAt || Date.now());
        if (data.mirrorUsed) setTamilMvMirror(data.mirrorUsed);

        const isUnchanged =
          Boolean(data.unchanged) ||
          (Boolean(lastSignatureRef.current) &&
            data.signature === lastSignatureRef.current &&
            knownTmvIdsRef.current.size > 0);
        if (isUnchanged) return;
        if (!Array.isArray(data.sections) || data.sections.length === 0) return;

        lastSignatureRef.current = data.signature;
        const freshDaily = data.sections.find((s) => s.id === 'db_daily_releases') || data.sections[0];
        if (!freshDaily || freshDaily.movies.length === 0) return;

        setSections((prev) => {
          const prevKnown = new Set(knownTmvIdsRef.current);
          let newlySynced = 0;
          for (const m of freshDaily.movies) {
            if (!prevKnown.has(m.id)) newlySynced++;
          }
          const withoutDaily = prev.filter((s) => s.id !== 'db_daily_releases');
          const next = [freshDaily, ...withoutDaily];
          recordKnownTmvIds(next);
          if (newlySynced > 0 && prevKnown.size > 0) {
            setAutoUpdateBanner(
              `Synced ${newlySynced} new daily release${newlySynced > 1 ? 's' : ''} into Master Database`
            );
          }
          return next;
        });
      } catch {
        // Silent background incremental check failure
      }
    },
    [recordKnownTmvIds]
  );

  const loadDatabasePage = useCallback(async () => {
    setDbLoading(true);
    try {
      const params = new URLSearchParams({
        category: dbCategory,
        decade: dbDecade,
        yearFrom: String(dbYearFrom),
        yearTo: String(dbYearTo),
        sort: dbSort,
        page: String(dbPage),
        limit: '48',
      });
      if (dbGenre && dbGenre !== 'all') params.set('genre', dbGenre);
      if (dbQuery.trim()) params.set('q', dbQuery.trim());
      const res = await fetch(`/api/movies/database?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as DatabaseQueryResponse;
      setDbData(data);
      if (data.stats) setDatabaseStats(data.stats);
    } catch {
      // Ignore transient database query failure
    } finally {
      setDbLoading(false);
    }
  }, [dbCategory, dbDecade, dbYearFrom, dbYearTo, dbGenre, dbSort, dbQuery, dbPage]);

  useEffect(() => {
    if (!dbMode) return;
    const t = window.setTimeout(() => {
      void loadDatabasePage();
    }, dbQuery.trim() ? 220 : 0);
    return () => window.clearTimeout(t);
  }, [dbMode, dbQuery, loadDatabasePage]);

  const triggerRealtimeDailySync = useCallback(async () => {
    if (syncingDaily) return;
    setSyncingDaily(true);
    try {
      const res = await fetch('/api/movies/sync-daily', { method: 'POST' });
      if (!res.ok) return;
      const data = (await res.json()) as DailyUpdatesResponse & {
        stats?: DatabaseStats;
        sections?: MovieCategorySection[];
      };
      if (data.syncedAt) setLastSyncedAt(data.syncedAt);
      if (data.stats) setDatabaseStats(data.stats);
      if (Array.isArray(data.banners) && data.banners.length > 0) {
        setHeroBanners(data.banners);
      }
      if (Array.isArray(data.sections) && data.sections.length > 0) {
        setSections(data.sections);
        recordKnownTmvIds(data.sections);
      } else if (Array.isArray(data.items) && data.items.length > 0) {
        setSections((prev) => {
          const dailySec: MovieCategorySection = {
            id: 'db_daily_releases',
            title: 'Daily Releases & 2025–2026 New Arrivals',
            subtitle: `${data.totalDailyCount} real-time updated releases with IMDb & Banners`,
            sourceTag: 'Daily Sync',
            movies: data.items,
          };
          const withoutDaily = prev.filter((s) => s.id !== 'db_daily_releases');
          return [dailySec, ...withoutDaily];
        });
      }
      const srcSummary =
        Array.isArray(data.sourcesChecked) && data.sourcesChecked.length > 0
          ? data.sourcesChecked.join(', ')
          : 'All Sources';
      setAutoUpdateBanner(
        data.newlyAddedCount > 0
          ? `Updated library with ${data.newlyAddedCount} new release${data.newlyAddedCount > 1 ? 's' : ''} (${srcSummary})`
          : `Movie library synced (${srcSummary}) · ${data.totalDailyCount} 2025–2026 releases active`
      );
      if (dbMode) void loadDatabasePage();
    } catch {
      // Ignore sync error
    } finally {
      setSyncingDaily(false);
    }
  }, [syncingDaily, dbMode, loadDatabasePage, recordKnownTmvIds]);

  const loadHome = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(forceRefresh ? '/api/movies/home?refresh=1' : '/api/movies/home');
        const data = (await res.json()) as MoviesHomeResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Failed (${res.status})`);
        }
        const loadedSections = Array.isArray(data.sections) ? data.sections : [];
        setSections(loadedSections);
        if (Array.isArray(data.heroBanners) && data.heroBanners.length > 0) {
          setHeroBanners(data.heroBanners);
        }
        if (data.databaseStats) {
          setDatabaseStats(data.databaseStats);
        }
        setTamilMvMirror(data.tamilmvActiveMirror || null);
        if (data.tamilmvSignature) lastSignatureRef.current = data.tamilmvSignature;
        const syncedAt = data.dailySyncedAt || data.tamilmvSyncedAt || 0;
        const isTmvStale = !syncedAt || Date.now() - syncedAt >= MOVIES_HOME_INCREMENTAL_SYNC_MS;
        setLastSyncedAt(syncedAt || Date.now());
        recordKnownTmvIds(loadedSections);
        if (forceRefresh) {
          lastSyncAttemptRef.current = Date.now();
          setAutoUpdateBanner('Master 1980–2026 database & daily releases refreshed');
        } else if (isTmvStale) {
          lastSyncAttemptRef.current = 0;
          void checkTamilMvIncrementalUpdate(true, true);
        } else {
          lastSyncAttemptRef.current = Date.now();
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to load movie catalogs. Check internet.'
        );
      } finally {
        setLoading(false);
      }
    },
    [checkTamilMvIncrementalUpdate, recordKnownTmvIds]
  );

  useEffect(() => {
    void loadHome(false);
  }, [loadHome]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void checkTamilMvIncrementalUpdate(false);
      void (async () => {
        try {
          const r = await fetch('/api/movies/daily-updates');
          if (!r.ok) return;
          const d = (await r.json()) as DailyUpdatesResponse;
          if (d.syncedAt) setLastSyncedAt(d.syncedAt);
          if (Array.isArray(d.banners) && d.banners.length > 0) setHeroBanners(d.banners);
        } catch {
          // Silent background daily check
        }
      })();
    }, MOVIES_HOME_INCREMENTAL_SYNC_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkTamilMvIncrementalUpdate(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkTamilMvIncrementalUpdate]);

  useEffect(() => {
    if (!autoUpdateBanner) return;
    const t = window.setTimeout(() => setAutoUpdateBanner(null), 6500);
    return () => window.clearTimeout(t);
  }, [autoUpdateBanner]);

  const runMovieSearch = useCallback(
    async (queryText: string, forceRefresh = false) => {
      const trimmed = queryText.trim();
      if (!trimmed) {
        setSearchResults(null);
        setSearching(false);
        setSearchSavedAt(null);
        return;
      }

      // Show instant local catalog matches while JSON-backed server search runs
      const qLower = trimmed.toLowerCase();
      const qTokens = qLower.split(/\s+/).filter((t) => t.length >= 2);
      const localSeen = new Map<string, MovieCatalogItem>();
      for (const sec of sections) {
        for (const m of sec.movies) {
          if (localSeen.has(m.id)) continue;
          const hay = `${m.name} ${m.description || ''} ${m.releaseYear || ''}`.toLowerCase();
          if (hay.includes(qLower) || (qTokens.length > 1 && qTokens.every((t) => hay.includes(t)))) {
            localSeen.set(m.id, m);
          }
        }
      }
      if (localSeen.size > 0 && !forceRefresh) {
        const localList = Array.from(localSeen.values());
        setSearchResults(
          tamilAudioOnly ? localList.filter((m) => m.hasTamilAudio !== false) : localList
        );
      }

      setSearching(true);
      try {
        const res = await fetch(
          `/api/movies/search?q=${encodeURIComponent(trimmed)}${forceRefresh ? '&refresh=1' : ''}`
        );
        const data = (await res.json()) as { metas?: MovieCatalogItem[]; fetchedAt?: number };
        const rawList = Array.isArray(data.metas) ? data.metas : [];
        setSearchResults(
          tamilAudioOnly ? rawList.filter((m) => m.hasTamilAudio !== false) : rawList
        );
        setSearchSavedAt(data.fetchedAt || Date.now());
      } catch {
        if (localSeen.size === 0) setSearchResults([]);
      } finally {
        setSearching(false);
      }
    },
    [sections, tamilAudioOnly]
  );

  useEffect(() => {
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    if (!effectiveSearch) {
      setSearchResults(null);
      setSearching(false);
      setSearchSavedAt(null);
      return;
    }

    setSearching(true);
    searchTimerRef.current = window.setTimeout(() => {
      void runMovieSearch(effectiveSearch, false);
    }, 320);

    return () => {
      if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    };
  }, [effectiveSearch, tamilAudioOnly, runMovieSearch]);

  const buildStreamsApiUrl = useCallback(
    (movie: MovieCatalogItem, includeAllLanguages: boolean, forceRefresh = false) => {
      const params = new URLSearchParams({
        tamilOnly: includeAllLanguages ? '0' : '1',
      });
      if (isWebSeriesItem(movie)) params.set('type', 'series');
      if (movie.topicUrl) params.set('topicUrl', movie.topicUrl);
      if (movie.imdbId) params.set('imdbId', movie.imdbId);
      if (movie.name) params.set('title', movie.name);
      if (movie.releaseYear) params.set('year', movie.releaseYear);
      if (movie.catalogSource) params.set('catalogSource', movie.catalogSource);
      if (forceRefresh) params.set('refresh', '1');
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
    async (movie: MovieCatalogItem, quality = '1080p', forceRefresh = false) => {
      setSeriesEpisodesLoading(true);
      setSeriesEpisodesError(null);
      try {
        const params = new URLSearchParams({ quality });
        if (movie.topicUrl) params.set('topicUrl', movie.topicUrl);
        if (movie.imdbId) params.set('imdbId', movie.imdbId);
        if (movie.name) params.set('title', movie.name);
        if (movie.releaseYear) params.set('year', movie.releaseYear);
        if (movie.catalogSource) params.set('catalogSource', movie.catalogSource);
        if (forceRefresh) params.set('refresh', '1');
        const res = await fetch(
          `/api/movies/series-episodes/${encodeURIComponent(movie.id)}?${params.toString()}`
        );
        const data = (await res.json()) as SeriesEpisodesResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `Failed (${res.status})`);
        }
        setSeriesEpisodesData(data);
        setSeriesSavedAt(Date.now());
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
        setSeriesSavedAt(null);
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
    async (movie: MovieCatalogItem, preferredTrailerId?: string) => {
      if (!selectedMovieRef.current && typeof window !== 'undefined') {
        savedCatalogScrollYRef.current = window.scrollY || window.pageYOffset || 0;
      }
      const seriesMode = isWebSeriesItem(movie);
      setSelectedMovie(movie);
      setPreferredDetailTrailerId(preferredTrailerId);
      setStreams([]);
      setTotalStreamsBeforeFilter(0);
      setStreamsSavedAt(null);
      setStreamFilter('all');
      setShowNonTamilStreams(false);
      setPrepareError(null);
      setSeriesEpisodesData(null);
      setSeriesSavedAt(null);
      setSeriesEpisodesError(null);
      setSelectedSeriesSeason(1);
      setShowRawSourcesForSeries(false);

      selectedDetailMovieIdRef.current = movie.id;
      const embeddedTrailers =
        movie.trailers && movie.trailers.length > 0 ? movie.trailers : [];
      setSelectedMovieTrailers(embeddedTrailers);
      if (embeddedTrailers.length > 0) {
        setSelectedMovieTrailersLoading(false);
      } else {
        setSelectedMovieTrailersLoading(true);
        void (async () => {
          try {
            const tParams = new URLSearchParams();
            if (movie.name) tParams.set('title', movie.name);
            if (movie.releaseYear) tParams.set('year', movie.releaseYear);
            if (movie.imdbId) tParams.set('imdbId', movie.imdbId);
            if (movie.id.startsWith('tt')) tParams.set('imdbId', movie.id);
            if (seriesMode) tParams.set('type', 'series');
            tParams.set(
              'hasTamilAudio',
              movie.hasTamilAudio !== false || tamilAudioOnly ? 'true' : 'false'
            );

            const tRes = await fetch(`/api/movies/trailer?${tParams.toString()}`);
            const tData = (await tRes.json()) as { ok?: boolean; trailers?: MovieTrailerItem[] };
            if (selectedDetailMovieIdRef.current !== movie.id) return;

            if (tData.ok && Array.isArray(tData.trailers) && tData.trailers.length > 0) {
              const firstYtId = tData.trailers[0]?.ytId;
              setSelectedMovieTrailers(tData.trailers);
              setSelectedMovie((prev) =>
                prev && prev.id === movie.id
                  ? {
                      ...prev,
                      trailers: tData.trailers,
                      primaryTrailerYtId: firstYtId,
                    }
                  : prev
              );
            }
          } catch {
            // Non-fatal
          } finally {
            if (selectedDetailMovieIdRef.current === movie.id) {
              setSelectedMovieTrailersLoading(false);
            }
          }
        })();
      }

      if (!movie.imdbId || !movie.imdbRating || !movie.description || !movie.runtime) {
        void (async () => {
          try {
            const metaParams = new URLSearchParams();
            if (movie.imdbId) metaParams.set('imdbId', movie.imdbId);
            if (movie.name) metaParams.set('title', movie.name);
            if (movie.releaseYear) metaParams.set('year', movie.releaseYear);
            if (seriesMode) metaParams.set('type', 'series');
            const metaRes = await fetch(
              `/api/movies/meta/${encodeURIComponent(movie.id)}?${metaParams.toString()}`
            );
            const metaPayload = (await metaRes.json()) as { meta?: Partial<MovieCatalogItem> | null };
            if (selectedDetailMovieIdRef.current !== movie.id) return;
            if (metaPayload.meta) {
              setSelectedMovie((prev) =>
                prev && prev.id === movie.id
                  ? {
                      ...prev,
                      imdbId: prev.imdbId || metaPayload.meta?.imdbId,
                      imdbUrl: prev.imdbUrl || metaPayload.meta?.imdbUrl,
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

      const loadMovieStreamsBackground = async () => {
        setStreamsLoading(true);
        try {
          const sRes = await fetch(buildStreamsApiUrl(movie, false, false));
          const sPayload = (await sRes.json()) as {
            streams?: MovieStreamOption[];
            totalBeforeTamilFilter?: number;
            fetchedAt?: number;
          };
          if (selectedDetailMovieIdRef.current !== movie.id) return;
          const fetchedList = Array.isArray(sPayload.streams) ? sPayload.streams : [];
          const totalBefore = sPayload.totalBeforeTamilFilter ?? 0;
          setStreams(fetchedList);
          setTotalStreamsBeforeFilter(totalBefore);
          setStreamsSavedAt(fetchedList.length > 0 ? sPayload.fetchedAt || Date.now() : null);
          if (!seriesMode) {
            const smartDefault = selectSmartDefaultMovieStream(fetchedList, {
              preferTamil: tamilAudioOnly,
              category: getMoviePriorityCategory(movie),
            });
            const topFastTorrent =
              (smartDefault && !smartDefault.directUrl && smartDefault.infoHash ? smartDefault : null) ??
              fetchedList.find((s) => !s.directUrl && s.infoHash && s.seeders > 0) ??
              fetchedList.find((s) => !s.directUrl && s.infoHash);
            if (topFastTorrent) {
              prewarmTorrentStream(topFastTorrent);
            }
          }
        } catch {
          if (selectedDetailMovieIdRef.current !== movie.id) return;
          setStreams([]);
        } finally {
          if (selectedDetailMovieIdRef.current === movie.id) {
            setStreamsLoading(false);
          }
        }
      };

      if (seriesMode) {
        await Promise.all([
          fetchSeriesEpisodes(movie, '1080p', false),
          loadMovieStreamsBackground(),
        ]);
        return;
      }

      await loadMovieStreamsBackground();
    },
    [buildStreamsApiUrl, fetchSeriesEpisodes, prewarmTorrentStream, tamilAudioOnly]
  );

  const handleOpenMovieTrailer = useCallback(
    (movie: MovieCatalogItem, e?: React.MouseEvent, preferredTrailerId?: string) => {
      if (e) {
        e.stopPropagation();
        e.preventDefault();
      }
      void openMovieDetails(movie, preferredTrailerId);
    },
    [openMovieDetails]
  );

  const fetchStreamsForSelected = useCallback(
    async (includeAllLanguages: boolean, forceRefresh = false) => {
      if (!selectedMovie) return;
      setShowNonTamilStreams(includeAllLanguages);
      setStreamsLoading(true);
      try {
        const sRes = await fetch(buildStreamsApiUrl(selectedMovie, includeAllLanguages, forceRefresh));
        const sPayload = (await sRes.json()) as {
          streams?: MovieStreamOption[];
          totalBeforeTamilFilter?: number;
          fetchedAt?: number;
        };
        const fetchedList = Array.isArray(sPayload.streams) ? sPayload.streams : [];
        const totalBefore = sPayload.totalBeforeTamilFilter ?? 0;
        setStreams(fetchedList);
        setTotalStreamsBeforeFilter(totalBefore);
        setStreamsSavedAt(fetchedList.length > 0 ? sPayload.fetchedAt || Date.now() : null);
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
        lock1080p?: boolean;
      }
    ) => {
      setPrepareError(null);
      if (overrideOpts?.lock1080p && !is1080pQuality(stream.qualityLabel)) {
        setPreparingStreamLabel(null);
        setPrepareError(
          `Play Video is locked to 1080p only — "${stream.qualityLabel}" cannot be auto-played.`
        );
        return;
      }
      const effectivePlaybackId = overrideOpts?.playbackId || movie.id;
      const effectiveDisplayTitle = overrideOpts?.displayTitle || movie.name;
      const resumeSec = getMovieResumeSec(effectivePlaybackId);

      const candidates = buildOrderedMovieFallbackCandidates(
        stream,
        overrideOpts?.fallbackStreams || [],
        10,
        { lock1080p: Boolean(overrideOpts?.lock1080p) }
      );

      let lastErrMsg = overrideOpts?.lock1080p
        ? 'No working 1080p source connected. Play Video is locked to 1080p only.'
        : 'Unable to connect to torrent peers. Try another source.';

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
          savedPlayerReturnScrollYRef.current =
            typeof window !== 'undefined' ? window.scrollY || window.pageYOffset || 0 : 0;
          setPreparingStreamLabel(null);
          onPlayMovie(
            item,
            { ...movie, id: effectivePlaybackId, name: effectiveDisplayTitle },
            {
              infoHash,
              fileIdx: resolvedFileIdx,
              defaultAudioIdx,
              audioTrackOptions: activeStream.audioTrackOptions,
              activeQualityLabel: activeStream.qualityLabel,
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
          const isNetMirror =
            activeStream.sourceAddon.includes('NetMirror') ||
            /netmirror\.(?:movie|film)/i.test(activeStream.pendingResolveUrl);
          const isIsaiDub =
            activeStream.sourceAddon.includes('isaiDub') ||
            /isaiidub|isaidub|dubpage|dubmv|uptodub/i.test(activeStream.pendingResolveUrl);
          const isMoviesda =
            activeStream.sourceAddon.includes('Moviesda') ||
            /moviesda|moviespage|downloadpage|uptomkv|onestream|fastbytes/i.test(activeStream.pendingResolveUrl);
          setPreparingStreamLabel(
            attempt === 0
              ? isNetMirror
                ? `${effectiveDisplayTitle} — Fetching Tamil Direct MP4 stream from NetMirror...`
                : isMoviesda
                ? `${effectiveDisplayTitle} — Fetching direct MP4 link from Moviesda...`
                : isIsaiDub
                ? `${effectiveDisplayTitle} — Fetching direct MP4 link from isaiDub...`
                : `${effectiveDisplayTitle} — Crossing 1TamilMV ad pages & unwrapping ${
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
    async (
      movie: MovieCatalogItem,
      ep: SeriesEpisodeOption,
      opts?: { lock1080p?: boolean }
    ) => {
      const lock1080p = Boolean(opts?.lock1080p);
      if (lock1080p && !is1080pQuality(ep.qualityLabel)) {
        setPreparingStreamLabel(null);
        setPrepareError(
          `1080p is not available for Episode ${ep.episode}. Play Video is locked to 1080p only.`
        );
        return;
      }
      const seasonTag =
        (seriesEpisodesData?.seasons.length ?? 0) > 1 ? `S${String(ep.season).padStart(2, '0')} · ` : '';
      const displayTitle = `${movie.name} · ${seasonTag}${ep.label} (${ep.qualityLabel})`;
      const playbackId = `${movie.id}:s${ep.season}e${ep.episode}`;

      if (ep.resolveOnPlay) {
        setPrepareError(null);
        setPreparingStreamLabel(
          `Finding fastest Tamil ${lock1080p ? '1080p' : ep.qualityLabel} source for ${movie.name} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}...`
        );
        try {
          const buildEpUrl = (tamilOnly: string) => {
            const p = new URLSearchParams({
              type: 'series',
              season: String(ep.season),
              episode: String(ep.episode),
              tamilOnly,
            });
            if (movie.topicUrl) p.set('topicUrl', movie.topicUrl);
            if (movie.imdbId) p.set('imdbId', movie.imdbId);
            if (movie.name) p.set('title', movie.name);
            if (movie.releaseYear) p.set('year', movie.releaseYear);
            if (movie.catalogSource) p.set('catalogSource', movie.catalogSource);
            return `/api/movies/streams/${encodeURIComponent(movie.id)}?${p.toString()}`;
          };

          let res = await fetch(buildEpUrl('1'));
          let payload = (await res.json()) as { streams?: MovieStreamOption[] };
          let list = Array.isArray(payload.streams) ? payload.streams : [];
          if (list.length === 0 || (lock1080p && !list.some((s) => is1080pQuality(s.qualityLabel)))) {
            res = await fetch(buildEpUrl('0'));
            payload = (await res.json()) as { streams?: MovieStreamOption[] };
            const allLangList = Array.isArray(payload.streams) ? payload.streams : [];
            if (allLangList.length > 0) {
              list = lock1080p
                ? [...list, ...allLangList.filter((s) => !list.some((x) => x.id === s.id))]
                : allLangList;
            }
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
            selectSmartDefaultMovieStream(list, {
              preferTamil: tamilAudioOnly,
              category: getMoviePriorityCategory(movie),
              lock1080p,
            }) ||
            (lock1080p
              ? null
              : list.find((s) => s.qualityLabel.toLowerCase() === targetQ) || list[0]);

          if (!preferred) {
            setPreparingStreamLabel(null);
            setPrepareError(
              `No 1080p source found for S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}. Play Video is locked to 1080p only.`
            );
            return;
          }

          const backups = list
            .filter((s) => s.id !== preferred.id && (!lock1080p || is1080pQuality(s.qualityLabel)))
            .slice(0, 5);

          await startPlaybackWithStream(movie, preferred, {
            displayTitle: `${movie.name} · ${seasonTag}${ep.label} (${preferred.qualityLabel})`,
            playbackId,
            fileIdx: preferred.fileIdx,
            fallbackStreams: backups,
            lock1080p,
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
        fallbackStreams: streams,
        lock1080p,
      });
    },
    [seriesEpisodesData, startPlaybackWithStream, streams, tamilAudioOnly]
  );

  const triggerBrowserFileDownload = useCallback(
    async (
      downloadHref: string,
      fallbackFilename: string,
      totalBytesHint: number | null = null,
      skipPreflight = false
    ) => {
      let totalBytes = totalBytesHint;
      let finalFilename = fallbackFilename;

      if (!skipPreflight) {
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

        const preflightRes = await runPreflight(downloadHref);
        const preflightCt = (preflightRes.headers.get('content-type') || '').toLowerCase();
        if (!preflightRes.ok || preflightCt.includes('text/html') || preflightCt.includes('application/json')) {
          let errMsg = 'Host did not return a valid video stream. Try another mirror.';
          if (preflightCt.includes('application/json')) {
            const errJson = (await preflightRes.json().catch(() => null)) as { error?: string } | null;
            if (errJson?.error) errMsg = errJson.error;
          } else {
            await preflightRes.body?.cancel?.().catch(() => {});
          }
          const err = new Error(errMsg) as Error & { status?: number };
          err.status = preflightRes.status;
          throw err;
        }

        const contentRange = preflightRes.headers.get('content-range') || '';
        const rangeTotalMatch = /\/(\d+)$/.exec(contentRange);
        const rawLenHeader = preflightRes.headers.get('content-length');
        totalBytes = rangeTotalMatch
          ? Number(rangeTotalMatch[1])
          : preflightRes.status === 200 && rawLenHeader
          ? Number(rawLenHeader)
          : totalBytesHint;

        const dispHeader = preflightRes.headers.get('content-disposition') || '';
        const dispNameMatch = /filename\*?=(?:UTF-8''|")?([^";\r\n]+)/i.exec(dispHeader);
        const headerFilename = dispNameMatch?.[1]
          ? decodeURIComponent(dispNameMatch[1].replace(/^["']|["']$/g, '').trim())
          : undefined;
        if (headerFilename) finalFilename = headerFilename;

        await preflightRes.body?.cancel?.().catch(() => {});
      }

      const isEmbeddedIframe = typeof window !== 'undefined' && window.self !== window.top;
      const maxIframeBlobBytes = 450 * 1024 * 1024;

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
    },
    []
  );

  const handleDownloadDirectStream = useCallback(
    async (movie: MovieCatalogItem, stream: MovieStreamOption, overrideDownloadId?: string) => {
      if (downloadingStreamId) return;
      setPrepareError(null);
      setDownloadingStreamId(overrideDownloadId || stream.id);
      try {
        // 1. Torrent P2P file download support
        if (stream.infoHash && !stream.directUrl && !stream.pendingResolveUrl) {
          const titleHint = `${movie.name} ${stream.qualityLabel}`.trim();
          setPreparingStreamLabel(
            `${titleHint} — Connecting P2P peers to start file download...`
          );
          const params = new URLSearchParams({
            infoHash: stream.infoHash,
            dn: stream.filename || titleHint,
          });
          if (typeof stream.fileIdx === 'number' && stream.fileIdx >= 0) {
            params.set('fileIdx', String(stream.fileIdx));
          }
          if (stream.sourcesTrackers.length > 0) {
            params.set('trackers', stream.sourcesTrackers.slice(0, 16).join(','));
          }
          const prepRes = await fetch(`/api/movies/torrent-prepare?${params.toString()}`);
          const prepData = (await prepRes.json()) as {
            infoHash?: string;
            fileIdx?: number;
            fileName?: string;
            fileLength?: number;
            downloadUrl?: string;
            directRangeUrl?: string;
            error?: string;
          };
          if (!prepRes.ok || (!prepData.downloadUrl && !prepData.directRangeUrl)) {
            throw new Error(
              prepData.error || 'Unable to connect to torrent peers for download. Try another source.'
            );
          }

          const baseTorrentPath =
            prepData.downloadUrl ||
            `/api/movies/torrent-stream/${prepData.infoHash || stream.infoHash}?download=1${
              typeof prepData.fileIdx === 'number' ? `&fileIdx=${prepData.fileIdx}` : ''
            }`;
          const downloadHref = `${baseTorrentPath}${
            baseTorrentPath.includes('?') ? '&' : '?'
          }title=${encodeURIComponent(titleHint)}`;
          const fallbackName = prepData.fileName || stream.filename || `${titleHint}.mkv`;
          await triggerBrowserFileDownload(
            downloadHref,
            fallbackName,
            typeof prepData.fileLength === 'number' ? prepData.fileLength : null,
            true
          );
          return;
        }

        // 2. Direct / GDrive / Multi-Hop stream download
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

        try {
          await triggerBrowserFileDownload(
            downloadHref,
            resolvedFilename || `${movie.name}.mp4`,
            null,
            false
          );
        } catch (err) {
          const status = (err as { status?: number })?.status;
          const fallbackSource = stream.pendingResolveUrl || stream.fallbackOpenUrl;
          if (status === 404 && fallbackSource && /^https?:\/\//i.test(fallbackSource)) {
            const refreshed = await resolveFreshStreamPath(fallbackSource);
            baseStreamPath = refreshed.baseStreamPath;
            resolvedFilename = refreshed.resolvedFilename;
            downloadHref = `${baseStreamPath}?download=1&title=${encodeURIComponent(titleHint)}`;
            await triggerBrowserFileDownload(
              downloadHref,
              resolvedFilename || `${movie.name}.mp4`,
              null,
              false
            );
          } else {
            throw err;
          }
        }
      } catch (err) {
        setPrepareError(
          err instanceof Error ? err.message : 'Unable to start movie download.'
        );
      } finally {
        setPreparingStreamLabel(null);
        setDownloadingStreamId(null);
      }
    },
    [downloadingStreamId, triggerBrowserFileDownload]
  );

  const handleDownloadSeriesEpisode = useCallback(
    async (movie: MovieCatalogItem, ep: SeriesEpisodeOption) => {
      if (downloadingStreamId) return;
      if (!ep.resolveOnPlay) {
        await handleDownloadDirectStream(
          {
            ...movie,
            name: `${movie.name} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
          },
          ep.stream,
          ep.id
        );
        return;
      }

      setPrepareError(null);
      setDownloadingStreamId(ep.id);
      setPreparingStreamLabel(
        `Finding best source to download ${movie.name} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}...`
      );
      try {
        const buildEpUrl = (tamilOnly: string) => {
          const p = new URLSearchParams({
            type: 'series',
            season: String(ep.season),
            episode: String(ep.episode),
            tamilOnly,
          });
          if (movie.topicUrl) p.set('topicUrl', movie.topicUrl);
          if (movie.imdbId) p.set('imdbId', movie.imdbId);
          if (movie.name) p.set('title', movie.name);
          if (movie.releaseYear) p.set('year', movie.releaseYear);
          if (movie.catalogSource) p.set('catalogSource', movie.catalogSource);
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
          throw new Error(
            `No downloadable sources found for S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}.`
          );
        }
        const targetQ = (seriesEpisodesData?.selectedQuality || ep.qualityLabel).toLowerCase();
        const preferred = list.find((s) => s.qualityLabel.toLowerCase() === targetQ) ?? list[0];
        setDownloadingStreamId(null);
        await handleDownloadDirectStream(
          {
            ...movie,
            name: `${movie.name} S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
          },
          preferred,
          ep.id
        );
      } catch (err) {
        setPreparingStreamLabel(null);
        setDownloadingStreamId(null);
        setPrepareError(
          err instanceof Error ? err.message : 'Unable to download this episode right now.'
        );
      }
    },
    [downloadingStreamId, handleDownloadDirectStream, seriesEpisodesData]
  );

  // Total unique catalog movies count for header summary
  const totalCatalogCount = useMemo(() => {
    if (databaseStats && databaseStats.total > 0) return databaseStats.total;
    const ids = new Set<string>();
    for (const s of sections) {
      for (const m of s.movies) ids.add(m.id);
    }
    return ids.size;
  }, [sections, databaseStats]);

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
          case 'daily':
            return sec.id === 'db_daily_releases';
          case 'tamil_movies':
            return sec.id === 'db_tamil_latest' || sec.id.startsWith('db_decade_');
          case 'tamil_series':
            return sec.id === 'db_tamil_series';
          case 'dubbed_movies':
            return sec.id === 'db_dubbed_movies';
          case 'dubbed_series':
            return sec.id === 'db_dubbed_series';
          case 'top_imdb':
            return sec.id === 'db_top_imdb';
          case 'decade_2010s':
            return sec.id === 'db_decade_2010s';
          case 'decade_2000s':
            return sec.id === 'db_decade_2000s';
          case 'decade_1990s':
            return sec.id === 'db_decade_1990s';
          case 'decade_1980s':
            return sec.id === 'db_decade_1980s';
          case 'marvel_movies':
            return sec.id === 'marvel_movies';
          case 'marvel_series':
            return sec.id === 'marvel_series';
          case 'action':
            return sec.id === 'genre_action';
          case 'thriller':
            return sec.id === 'genre_thriller';
          case 'drama':
            return sec.id === 'genre_drama';
          case 'comedy':
            return sec.id === 'genre_comedy';
          case 'romance':
            return sec.id === 'genre_romance';
          case 'scifi':
            return sec.id === 'genre_scifi';
          case 'horror':
            return sec.id === 'genre_horror';
          case 'family':
            return sec.id === 'genre_family';
          case 'animation':
            return sec.id === 'genre_animation';
          case 'classics':
            return sec.id.startsWith('db_decade_');
          case 'series':
            return (
              sec.id === 'db_tamil_series' ||
              sec.id === 'db_dubbed_series' ||
              sec.id === 'marvel_series'
            );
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

  // Hero Banner Carousel across Daily Releases, Tamil Movies, Tamil Web Series & Tamil Dubbed
  const slidesByCategory = useMemo(() => {
    const findMovies = (ids: string[]) => {
      for (const id of ids) {
        const list = sections.find((s) => s.id === id)?.movies;
        if (list && list.length > 0) return list.slice(0, 12);
      }
      return [];
    };
    const dailyFromBanners =
      heroBanners.length > 0
        ? heroBanners.filter((b) => b.isDailyRelease).slice(0, 12)
        : [];
    const dailyList =
      dailyFromBanners.length > 0
        ? dailyFromBanners
        : findMovies(['db_daily_releases', 'db_tamil_latest']);
    const tamilList = findMovies(['db_tamil_latest', 'db_top_imdb']);
    const seriesList = findMovies(['db_tamil_series', 'db_dubbed_series', 'marvel_series']);
    const dubbedList = findMovies(['db_dubbed_movies', 'db_dubbed_series', 'marvel_movies']);
    return {
      daily: dailyList.length > 0 ? dailyList : heroBanners.slice(0, 12),
      tamil: tamilList,
      series: seriesList,
      dubbed: dubbedList,
    };
  }, [sections, heroBanners]);

  const activeSlideList = useMemo(() => {
    const chosen = slidesByCategory[slideTab];
    if (chosen.length > 0) return chosen;
    return (
      slidesByCategory.daily.length > 0
        ? slidesByCategory.daily
        : slidesByCategory.tamil.length > 0
        ? slidesByCategory.tamil
        : visibleSections.filter((s) => !s.isContinueWatching).flatMap((s) => s.movies).slice(0, 8)
    );
  }, [slidesByCategory, slideTab, visibleSections]);

  useEffect(() => {
    setSlideIndex(0);
  }, [slideTab]);

  useEffect(() => {
    if (activeSlideList.length > 0 && slideIndex >= activeSlideList.length) {
      setSlideIndex(0);
    }
  }, [activeSlideList.length, slideIndex]);

  useEffect(() => {
    if (slidePaused || activeSlideList.length <= 1 || expandedSectionId || dbMode) return;
    const t = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % activeSlideList.length);
    }, 5000);
    return () => window.clearInterval(t);
  }, [slidePaused, activeSlideList.length, expandedSectionId, dbMode]);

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
    } else if (expandedSort === 'rating') {
      filtered = [...filtered].sort(
        (a, b) => parseFloat(b.imdbRating || '0') - parseFloat(a.imdbRating || '0')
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

  // Smart Quick Play: strictly locked to 1080p only for Play Video & Fast Play buttons
  const handleQuickPlayMovie = useCallback(
    async (movie: MovieCatalogItem) => {
      const seriesMode = isWebSeriesItem(movie);
      const category = getMoviePriorityCategory(movie);
      setPrepareError(null);

      if (seriesMode) {
        if (selectedMovie?.id === movie.id) {
          const seasonEps =
            seriesEpisodesData?.episodes?.filter((ep) => ep.season === selectedSeriesSeason) ||
            seriesEpisodesData?.episodes ||
            [];
          const strictTarget = selectStrict1080pSeriesPlayTarget(seasonEps, streams, {
            preferTamil: tamilAudioOnly,
            category,
          });
          if (strictTarget?.kind === 'episode') {
            await handlePlaySeriesEpisode(movie, strictTarget.episode, { lock1080p: true });
            return;
          }
          if (strictTarget?.kind === 'stream') {
            await startPlaybackWithStream(movie, strictTarget.stream, {
              fallbackStreams: streams.filter((s) => is1080pQuality(s.qualityLabel)),
              lock1080p: true,
            });
            return;
          }
          if (!seriesEpisodesLoading && !streamsLoading) {
            setPrepareError(
              `1080p video is not available for "${movie.name}". Play Video is locked to 1080p only.`
            );
            return;
          }
        }

        setPreparingStreamLabel(`Finding 1080p Episode 1 for ${movie.name}...`);
        try {
          const epParams = new URLSearchParams({ quality: '1080p' });
          if (movie.topicUrl) epParams.set('topicUrl', movie.topicUrl);
          if (movie.imdbId) epParams.set('imdbId', movie.imdbId);
          if (movie.name) epParams.set('title', movie.name);
          if (movie.releaseYear) epParams.set('year', movie.releaseYear);
          if (movie.catalogSource) epParams.set('catalogSource', movie.catalogSource);
          const epRes = await fetch(
            `/api/movies/series-episodes/${encodeURIComponent(movie.id)}?${epParams.toString()}`
          );
          const epData = (await epRes.json()) as SeriesEpisodesResponse;
          const firstEp = Array.isArray(epData.episodes) ? epData.episodes[0] : undefined;
          if (firstEp && is1080pQuality(firstEp.qualityLabel)) {
            await handlePlaySeriesEpisode(movie, firstEp, { lock1080p: true });
            return;
          }
        } catch {
          // Fall through to strict 1080p stream lookup
        }
      }

      if (selectedMovie?.id === movie.id && !seriesMode) {
        if (streams.length > 0) {
          const preloadedBest = selectSmartDefaultMovieStream(streams, {
            preferTamil: tamilAudioOnly,
            category,
            lock1080p: true,
          });
          if (preloadedBest) {
            const backups = streams.filter(
              (s) => s.id !== preloadedBest.id && is1080pQuality(s.qualityLabel)
            );
            await startPlaybackWithStream(movie, preloadedBest, {
              fallbackStreams: backups,
              lock1080p: true,
            });
            return;
          }
        }
        if (!streamsLoading) {
          setPrepareError(
            `1080p video is not available for "${movie.name}". Play Video is locked to 1080p only.`
          );
          return;
        }
      }

      setPreparingStreamLabel(`Finding 1080p stream for ${movie.name}...`);
      try {
        const sRes = await fetch(buildStreamsApiUrl(movie, false, false));
        const sPayload = (await sRes.json()) as {
          streams?: MovieStreamOption[];
          totalBeforeTamilFilter?: number;
        };
        const list = Array.isArray(sPayload.streams) ? sPayload.streams : [];
        const best = selectSmartDefaultMovieStream(list, {
          preferTamil: tamilAudioOnly,
          category,
          lock1080p: true,
        });
        if (best) {
          const backups = list.filter((s) => s.id !== best.id && is1080pQuality(s.qualityLabel));
          await startPlaybackWithStream(movie, best, {
            fallbackStreams: backups,
            lock1080p: true,
          });
        } else {
          setPreparingStreamLabel(null);
          setPrepareError(
            `1080p video is not available for "${movie.name}". Play Video is locked to 1080p only.`
          );
          if (!selectedMovie || selectedMovie.id !== movie.id) {
            void openMovieDetails(movie);
          }
        }
      } catch {
        setPreparingStreamLabel(null);
        setPrepareError(`Unable to load 1080p stream for "${movie.name}".`);
        if (!selectedMovie || selectedMovie.id !== movie.id) {
          void openMovieDetails(movie);
        }
      }
    },
    [
      buildStreamsApiUrl,
      handlePlaySeriesEpisode,
      openMovieDetails,
      selectedMovie,
      selectedSeriesSeason,
      seriesEpisodesData,
      seriesEpisodesLoading,
      startPlaybackWithStream,
      streams,
      streamsLoading,
      tamilAudioOnly,
    ]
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

  const smartDefaultStream = useMemo(
    () =>
      selectSmartDefaultMovieStream(streams, {
        preferTamil: tamilAudioOnly,
        category: selectedMovie ? getMoviePriorityCategory(selectedMovie) : 'movie',
        lock1080p: true,
      }),
    [streams, tamilAudioOnly, selectedMovie]
  );

  const openCategoryGrid = useCallback((sectionId: string) => {
    if (typeof window !== 'undefined') {
      savedSubViewScrollYRef.current = window.scrollY || window.pageYOffset || 0;
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    const openFullDbWith = (opts: {
      category?: DbCategoryFilter;
      decade?: DbDecadeFilter;
      yearFrom?: number;
      yearTo?: number;
      genre?: string;
      sort?: DbSortMode;
    }) => {
      setExpandedSectionId(null);
      setDbCategory(opts.category ?? 'all');
      setDbDecade(opts.decade ?? 'all');
      setDbYearFrom(opts.yearFrom ?? 1980);
      setDbYearTo(opts.yearTo ?? 2026);
      setDbGenre(opts.genre ?? 'all');
      setDbSort(opts.sort ?? 'latest');
      setDbQuery('');
      setDbPage(1);
      setDbMode(true);
    };

    switch (sectionId) {
      case 'db_daily_releases':
        openFullDbWith({ category: 'daily', sort: 'latest' });
        return;
      case 'db_tamil_latest':
        openFullDbWith({
          category: 'tamil_movie',
          decade: '2020s',
          yearFrom: 2020,
          yearTo: 2026,
          sort: 'year_desc',
        });
        return;
      case 'db_tamil_series':
        openFullDbWith({ category: 'tamil_series', sort: 'year_desc' });
        return;
      case 'db_dubbed_movies':
        openFullDbWith({ category: 'dubbed_movie', sort: 'year_desc' });
        return;
      case 'db_dubbed_series':
        openFullDbWith({ category: 'dubbed_series', sort: 'year_desc' });
        return;
      case 'db_top_imdb':
        openFullDbWith({ category: 'all', sort: 'rating' });
        return;
      case 'db_decade_2010s':
        openFullDbWith({
          category: 'tamil_movie',
          decade: '2010s',
          yearFrom: 2010,
          yearTo: 2019,
          sort: 'rating',
        });
        return;
      case 'db_decade_2000s':
        openFullDbWith({
          category: 'tamil_movie',
          decade: '2000s',
          yearFrom: 2000,
          yearTo: 2009,
          sort: 'rating',
        });
        return;
      case 'db_decade_1990s':
        openFullDbWith({
          category: 'tamil_movie',
          decade: '1990s',
          yearFrom: 1990,
          yearTo: 1999,
          sort: 'rating',
        });
        return;
      case 'db_decade_1980s':
        openFullDbWith({
          category: 'tamil_movie',
          decade: '1980s',
          yearFrom: 1980,
          yearTo: 1989,
          sort: 'rating',
        });
        return;
      case 'genre_action':
        openFullDbWith({ genre: 'Action', sort: 'rating' });
        return;
      case 'genre_thriller':
        openFullDbWith({ genre: 'Thriller', sort: 'rating' });
        return;
      case 'genre_drama':
        openFullDbWith({ genre: 'Drama', sort: 'rating' });
        return;
      case 'genre_comedy':
        openFullDbWith({ genre: 'Comedy', sort: 'rating' });
        return;
      case 'genre_romance':
        openFullDbWith({ genre: 'Romance', sort: 'rating' });
        return;
      case 'genre_scifi':
        openFullDbWith({ genre: 'Sci-Fi', sort: 'rating' });
        return;
      case 'genre_horror':
        openFullDbWith({ genre: 'Horror', sort: 'rating' });
        return;
      case 'genre_family':
        openFullDbWith({ genre: 'Family', sort: 'rating' });
        return;
      case 'genre_animation':
        openFullDbWith({ genre: 'Animation', sort: 'rating' });
        return;
      default:
        setCategoryInternalFilter('');
        setExpandedSort('default');
        setExpandedSectionId(sectionId);
    }
  }, []);

  if (selectedMovie) {
    return (
      <section
        aria-label="Tamil Cinema OTT"
        className="space-y-6 rounded-3xl border border-white/[0.07] bg-[#0B0D13] p-4 text-white shadow-2xl sm:p-7"
      >
        <MovieDetailPage
          movie={selectedMovie}
          isSeries={isWebSeriesItem(selectedMovie)}
          isPlayerOpen={Boolean(activeMovieId)}
          trailers={selectedMovieTrailers}
          trailersLoading={selectedMovieTrailersLoading}
          initialTrailerId={preferredDetailTrailerId}
          autoplayTrailer
          streams={streams}
          filteredStreams={filteredStreams}
          totalStreamsBeforeFilter={totalStreamsBeforeFilter}
          streamsLoading={streamsLoading}
          streamsSavedAt={streamsSavedAt}
          streamFilter={streamFilter}
          showNonTamilStreams={showNonTamilStreams}
          smartDefaultStream={smartDefaultStream}
          priorityCategory={getMoviePriorityCategory(selectedMovie)}
          preferTamil={tamilAudioOnly}
          seriesEpisodesData={seriesEpisodesData}
          visibleSeriesEpisodes={visibleSeriesEpisodes}
          seriesEpisodesLoading={seriesEpisodesLoading}
          seriesSavedAt={seriesSavedAt}
          seriesEpisodesError={seriesEpisodesError}
          selectedSeriesSeason={selectedSeriesSeason}
          showRawSourcesForSeries={showRawSourcesForSeries}
          preparingStreamLabel={preparingStreamLabel}
          prepareError={prepareError}
          downloadingStreamId={downloadingStreamId}
          onBack={closeMovieDetails}
          onDismissPrepareError={() => setPrepareError(null)}
          onSelectStreamFilter={setStreamFilter}
          onToggleNonTamilStreams={(includeAll) => void fetchStreamsForSelected(includeAll, false)}
          onRefreshStreams={() => void fetchStreamsForSelected(showNonTamilStreams, true)}
          onPlayStream={(stream, opts) =>
            void startPlaybackWithStream(selectedMovie, stream, {
              fallbackStreams: opts?.lock1080p
                ? streams.filter((s) => is1080pQuality(s.qualityLabel))
                : streams,
              lock1080p: opts?.lock1080p,
            })
          }
          onDownloadDirectStream={(stream) => void handleDownloadDirectStream(selectedMovie, stream)}
          onSelectSeriesSeason={setSelectedSeriesSeason}
          onFetchSeriesEpisodes={(q, forceRefresh) =>
            void fetchSeriesEpisodes(selectedMovie, q, Boolean(forceRefresh))
          }
          onToggleRawSourcesForSeries={(showRaw) => {
            setShowRawSourcesForSeries(showRaw);
            if (showRaw) void fetchStreamsForSelected(false, false);
          }}
          onPlaySeriesEpisode={(ep, opts) => void handlePlaySeriesEpisode(selectedMovie, ep, opts)}
          onDownloadSeriesEpisode={(ep) => void handleDownloadSeriesEpisode(selectedMovie, ep)}
          onQuickPlayMovie={() => void handleQuickPlayMovie(selectedMovie)}
        />
      </section>
    );
  }

  return (
    <section
      aria-label="Tamil Cinema OTT"
      className="space-y-6 rounded-3xl border border-white/[0.07] bg-[#0B0D13] p-4 text-white shadow-2xl sm:p-7 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
    >
      {/* Clean Editorial Header + Search + Controls */}
      <div className="flex flex-col gap-4 border-b border-white/[0.07] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:hidden">
            Movies
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 tabular-nums">
            <span>
              {totalCatalogCount > 0
                ? `${totalCatalogCount.toLocaleString()} Titles (1980–2026)`
                : 'Tamil & Dubbed Cinema (1980–2026)'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-amber-300 font-semibold">IMDb Verified</span>
            <span aria-hidden="true">·</span>
            <span>{tamilMvMirror ? 'All Scrapers Connected · Daily Sync' : 'All Scrapers Connected · Real-Time Updates'}</span>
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

        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <div className="relative min-w-[170px] flex-1 lg:w-56 lg:flex-none xl:w-64">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search 1980–2026 movies, series & IMDb..."
              className="h-11 w-full rounded-xl border border-white/[0.09] bg-[#07090E] pl-10 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                aria-label="Clear movie search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (dbMode) {
                closeDbExplorer();
              } else {
                if (typeof window !== 'undefined') {
                  savedSubViewScrollYRef.current = window.scrollY || window.pageYOffset || 0;
                  window.scrollTo({ top: 0, behavior: 'auto' });
                }
                setExpandedSectionId(null);
                setDbMode(true);
              }
            }}
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              dbMode
                ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                : 'border-white/[0.09] bg-[#07090E] text-slate-200 hover:bg-white/[0.08]'
            }`}
          >
            <Database className="h-4 w-4" aria-hidden="true" />
            <span>
              Full DB <span className="hidden 2xl:inline">(1980–2026)</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setTamilAudioOnly((v) => !v)}
            title="Filter strictly to movies with Tamil audio"
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              tamilAudioOnly
                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                : 'border-white/[0.09] bg-[#07090E] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Languages className="h-4 w-4" aria-hidden="true" />
            <span>Tamil Only</span>
            {tamilAudioOnly && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>

          {!expandedSectionId && !dbMode && (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'rows' ? 'grid' : 'rows'))}
              aria-label={viewMode === 'rows' ? 'Switch to grid view' : 'Switch to row view'}
              title={viewMode === 'rows' ? 'Grid view' : 'Carousel rows view'}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.09] bg-[#07090E] text-slate-300 hover:text-white cursor-pointer"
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
            onClick={() => void triggerRealtimeDailySync()}
            disabled={syncingDaily}
            aria-label="Sync daily releases"
            title="Sync real-time daily releases (IMDb + MediaFusion + Wikidata)"
            className="inline-flex h-11 items-center gap-1.5 shrink-0 whitespace-nowrap rounded-xl border border-white/[0.09] bg-[#07090E] px-3.5 text-xs font-bold text-slate-200 hover:border-emerald-400/40 hover:text-emerald-200 disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${syncingDaily || loading ? 'animate-spin text-emerald-400' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">Daily Sync</span>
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
      {!expandedSectionId && !dbMode && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible">
          {(
            [
              { id: 'all', label: 'All Categories' },
              { id: 'daily', label: 'Daily 2025–2026' },
              { id: 'tamil_movies', label: 'Tamil Movies' },
              { id: 'tamil_series', label: 'Tamil Web Series' },
              { id: 'dubbed_movies', label: 'Tamil Dubbed Movies' },
              { id: 'dubbed_series', label: 'Tamil Dubbed Series' },
              { id: 'top_imdb', label: 'IMDb ★ Top' },
              { id: 'decade_2010s', label: '2010s' },
              { id: 'decade_2000s', label: '2000s' },
              { id: 'decade_1990s', label: '1990s' },
              { id: 'decade_1980s', label: '1980s' },
              { id: 'marvel_movies', label: 'Marvel Movies' },
              { id: 'marvel_series', label: 'Marvel Series' },
              { id: 'action', label: 'Action' },
              { id: 'thriller', label: 'Thriller' },
              { id: 'drama', label: 'Drama' },
              { id: 'comedy', label: 'Comedy' },
              { id: 'romance', label: 'Romance' },
              { id: 'scifi', label: 'Sci-Fi' },
              { id: 'horror', label: 'Horror' },
              { id: 'family', label: 'Family' },
              { id: 'animation', label: 'Animation' },
            ] as { id: HomeCategoryFilter; label: string }[]
          ).map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setCategoryFilter(tab.id);
                  if (tab.id === 'daily') setSlideTab('daily');
                  else if (tab.id === 'dubbed_movies') setSlideTab('dubbed');
                  else if (tab.id === 'tamil_series' || tab.id === 'dubbed_series' || tab.id === 'series' || tab.id === 'marvel_series') setSlideTab('series');
                  else if (tab.id === 'tamil_movies' || tab.id === 'top_imdb') setSlideTab('tamil');
                }}
                className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'border border-white/[0.08] bg-[#07090E] text-slate-300 hover:bg-white/[0.08] hover:text-white'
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
            className="h-8 shrink-0 rounded-lg bg-white/10 px-3 text-[11px] font-semibold text-white hover:bg-white/20 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search Results Grid */}
      {effectiveSearch && (
        <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-white sm:text-lg">
                {searching
                  ? `Searching "${effectiveSearch}" across ${totalCatalogCount > 0 ? totalCatalogCount.toLocaleString() : '5,000+'} Tamil & Dubbed DB...`
                  : `Results for "${effectiveSearch}" (${searchResults?.length ?? 0})`}
              </h3>
              {!searching && (
                <p className="mt-0.5 text-xs text-slate-400">
                  {searchSavedAt
                    ? `Master DB (${new Date(searchSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}) · Click any title to fetch live stream & download links`
                    : 'Matches across 1980–2026 Tamil & Tamil-Dubbed Master Database · All scrapers connected on click'}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              {searching && <Loader2 className="h-5 w-5 animate-spin text-rose-400" />}
              <button
                type="button"
                onClick={() => void runMovieSearch(effectiveSearch, true)}
                disabled={searching}
                title="Refresh search from source websites"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-200 hover:border-white/25 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${searching ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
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
                  onOpenTrailer={handleOpenMovieTrailer}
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

      {/* Full 1980-2026 Tamil & Tamil-Dubbed Database Explorer */}
      {!loading && !expandedSection && !effectiveSearch && dbMode && (
        <div className="space-y-5">
          <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={closeDbExplorer}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Home</span>
                </button>
                <div>
                  <h3 className="font-display text-lg font-extrabold text-white sm:text-xl">
                    Master Cinema Database (1980–2026)
                  </h3>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {dbData
                      ? `${dbData.total.toLocaleString()} matching titles · Tamil Movies (${dbData.stats.tamilMovies.toLocaleString()}), Web Series (${dbData.stats.tamilSeries}), Dubbed Movies (${dbData.stats.dubbedMovies}), Dubbed Series (${dbData.stats.dubbedSeries})`
                      : 'Loading 1980–2026 Tamil & Tamil-Dubbed database...'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void triggerRealtimeDailySync()}
                disabled={syncingDaily}
                className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 px-4 text-xs font-bold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingDaily ? 'animate-spin' : ''}`} />
                <span>{syncingDaily ? 'Syncing Daily...' : 'Sync Daily Releases'}</span>
              </button>
            </div>

            {/* 4 Content Categories + Daily Releases */}
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  { id: 'all', label: 'All (1980–2026)' },
                  { id: 'daily', label: 'Daily Releases (2025–2026)' },
                  { id: 'tamil_movie', label: 'Tamil Movies' },
                  { id: 'tamil_series', label: 'Tamil Web Series' },
                  { id: 'dubbed_movie', label: 'Tamil Dubbed Movies' },
                  { id: 'dubbed_series', label: 'Tamil Dubbed Series' },
                ] as { id: DbCategoryFilter; label: string }[]
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setDbCategory(c.id);
                    setDbPage(1);
                  }}
                  className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                    dbCategory === c.id
                      ? 'bg-white text-slate-950'
                      : 'border border-white/[0.08] bg-[#0B0D13] text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Decade Selector + Exact Year Range (1980-2026) + Genre + Sort + Filter Search */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#0B0D13] p-1">
                {(
                  [
                    { id: 'all', label: 'All Years', from: 1980, to: 2026 },
                    { id: '2020s', label: '2020–26', from: 2020, to: 2026 },
                    { id: '2010s', label: '2010s', from: 2010, to: 2019 },
                    { id: '2000s', label: '2000s', from: 2000, to: 2009 },
                    { id: '1990s', label: '1990s', from: 1990, to: 1999 },
                    { id: '1980s', label: '1980s', from: 1980, to: 1989 },
                  ] as { id: DbDecadeFilter; label: string; from: number; to: number }[]
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setDbDecade(d.id);
                      setDbYearFrom(d.from);
                      setDbYearTo(d.to);
                      setDbPage(1);
                    }}
                    className={`h-8 rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                      dbDecade === d.id
                        ? 'bg-rose-500 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0D13] px-3 h-10 text-xs text-slate-300">
                <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <select
                  aria-label="Year from"
                  value={dbYearFrom}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    setDbDecade('all');
                    setDbYearFrom(y);
                    if (y > dbYearTo) setDbYearTo(y);
                    setDbPage(1);
                  }}
                  className="bg-transparent font-mono text-xs font-bold text-white focus:outline-none cursor-pointer"
                >
                  {Array.from({ length: 47 }, (_, idx) => 1980 + idx).map((y) => (
                    <option key={y} value={y} className="bg-[#0B0D13] text-white">
                      {y}
                    </option>
                  ))}
                </select>
                <span className="text-slate-500">–</span>
                <select
                  aria-label="Year to"
                  value={dbYearTo}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    setDbDecade('all');
                    setDbYearTo(y);
                    if (y < dbYearFrom) setDbYearFrom(y);
                    setDbPage(1);
                  }}
                  className="bg-transparent font-mono text-xs font-bold text-white focus:outline-none cursor-pointer"
                >
                  {Array.from({ length: 47 }, (_, idx) => 2026 - idx).map((y) => (
                    <option key={y} value={y} className="bg-[#0B0D13] text-white">
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Filter by genre"
                value={dbGenre}
                onChange={(e) => {
                  setDbGenre(e.target.value);
                  setDbPage(1);
                }}
                className="h-10 rounded-xl border border-white/[0.08] bg-[#0B0D13] px-3.5 text-xs font-bold text-white focus:outline-none cursor-pointer"
              >
                {['all', 'Action', 'Thriller', 'Crime', 'Drama', 'Comedy', 'Romance', 'Horror', 'Sci-Fi', 'Fantasy', 'Adventure', 'Mystery', 'Family', 'Animation'].map(
                  (g) => (
                    <option key={g} value={g} className="bg-[#0B0D13] text-white">
                      {g === 'all' ? 'All Genres' : g}
                    </option>
                  )
                )}
              </select>

              <select
                aria-label="Sort database"
                value={dbSort}
                onChange={(e) => {
                  setDbSort(e.target.value as DbSortMode);
                  setDbPage(1);
                }}
                className="h-10 rounded-xl border border-white/[0.08] bg-[#0B0D13] px-3.5 text-xs font-bold text-white focus:outline-none cursor-pointer"
              >
                <option value="latest" className="bg-[#0B0D13] text-white">Sort: Latest Releases</option>
                <option value="rating" className="bg-[#0B0D13] text-white">Sort: IMDb Rating ★</option>
                <option value="year_desc" className="bg-[#0B0D13] text-white">Sort: Year (2026 → 1980)</option>
                <option value="year_asc" className="bg-[#0B0D13] text-white">Sort: Year (1980 → 2026)</option>
                <option value="az" className="bg-[#0B0D13] text-white">Sort: A–Z</option>
              </select>

              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={dbQuery}
                  onChange={(e) => {
                    setDbQuery(e.target.value);
                    setDbPage(1);
                  }}
                  placeholder="Filter title, year or IMDb ID (tt...)"
                  className="h-10 w-full rounded-xl border border-white/[0.09] bg-[#0B0D13] pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {dbLoading && !dbData ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="h-7 w-7 animate-spin text-rose-400" />
            </div>
          ) : !dbData || dbData.items.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#050608] py-14 text-center text-xs text-slate-400">
              No titles found for this 1980–2026 filter combination.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                {dbData.items.map((movie) => (
                  <MoviePosterCard
                    key={`db_${movie.id}`}
                    movie={movie}
                    gridMode
                    onClick={(m) => void openMovieDetails(m)}
                    onOpenTrailer={handleOpenMovieTrailer}
                  />
                ))}
              </div>

              {dbData.totalPages > 1 && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#050608] px-4 py-3">
                  <button
                    type="button"
                    disabled={dbPage <= 1 || dbLoading}
                    onClick={() => setDbPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/12 bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Previous</span>
                  </button>
                  <span className="font-mono text-xs text-slate-300 tabular-nums">
                    Page {dbData.page} of {dbData.totalPages} · {dbData.total.toLocaleString()} titles
                  </span>
                  <button
                    type="button"
                    disabled={!dbData.hasMore || dbLoading}
                    onClick={() => setDbPage((p) => p + 1)}
                    className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/12 bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 disabled:opacity-40 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Full Expanded Category Grid View (opened when clicking ">" arrow) */}
      {!loading && !errorMsg && expandedSection && (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={closeExpandedSection}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </button>
              <div className="min-w-0">
                <h3 className="truncate font-display text-lg font-extrabold text-white sm:text-xl">
                  {expandedSection.title}
                </h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  Showing {expandedSection.movies.length} of {expandedSection.totalMovies} titles
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-xl border border-white/[0.08] bg-[#0B0D13] p-1">
                {(
                  [
                    { id: 'default', label: 'Latest' },
                    { id: 'rating', label: 'IMDb ★' },
                    { id: 'year', label: 'Year' },
                    { id: 'az', label: 'A–Z' },
                  ] as { id: ExpandedSort; label: string }[]
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setExpandedSort(s.id)}
                    className={`h-8 rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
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
                  className="h-10 w-full rounded-xl border border-white/[0.09] bg-[#0B0D13] pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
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
                  onOpenTrailer={handleOpenMovieTrailer}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Home: Cinematic Daily & 1980-2026 Banner Spotlight + Category Carousels */}
      {!loading && !errorMsg && !expandedSection && !dbMode && (
        <div className="space-y-8">
          {currentSlideMovie && (
            <div
              onMouseEnter={() => setSlidePaused(true)}
              onMouseLeave={() => setSlidePaused(false)}
              className="relative overflow-hidden rounded-3xl border border-white/[0.09] bg-[#050608] shadow-2xl"
            >
              {/* 4-Category Banner Switcher Toolbar */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#050608]/85 px-4 py-2.5 backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-2 inline-flex items-center gap-1 text-[11px] font-bold tracking-wide text-rose-400">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Daily &amp; IMDb Spotlight
                  </span>
                  {(
                    [
                      { id: 'daily', label: 'Daily Releases', count: slidesByCategory.daily.length },
                      { id: 'tamil', label: 'Tamil Movies', count: slidesByCategory.tamil.length },
                      { id: 'series', label: 'Web Series', count: slidesByCategory.series.length },
                      { id: 'dubbed', label: 'Tamil Dubbed', count: slidesByCategory.dubbed.length },
                    ] as { id: SlideTab; label: string; count: number }[]
                  ).map((st) => {
                    const active = slideTab === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setSlideTab(st.id)}
                        className={`h-8 whitespace-nowrap rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-950 shadow-sm'
                            : 'bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white'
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

              {/* Balanced 2-Column Hero Banner Stage */}
              <div className="relative min-h-[290px] sm:min-h-[340px]">
                {(() => {
                  const bgSrc = currentSlideMovie.backgroundUrl || currentSlideMovie.posterUrl;
                  if (!bgSrc || failedSpotlightUrls[bgSrc]) return null;
                  return (
                    <img
                      key={bgSrc}
                      src={bgSrc}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedSpotlightUrls((prev) => ({ ...prev, [bgSrc]: true }))}
                      className="absolute inset-0 h-full w-full object-cover opacity-50 transition-opacity duration-500"
                    />
                  );
                })()}
                <div className="absolute inset-0 bg-gradient-to-t from-[#050608] via-[#050608]/80 to-[#050608]/30" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#050608] via-[#050608]/80 to-transparent" />

                <div className="relative flex min-h-[290px] items-end justify-between gap-8 p-5 sm:min-h-[340px] sm:p-8">
                  <div className="max-w-2xl flex-1">
                    {/* Clean metadata line with IMDb badge */}
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
                      <span className="text-emerald-300">
                        {[
                          currentSlideMovie.catalogSource,
                          currentSlideMovie.audioBadge || 'Tamil Audio',
                          currentSlideMovie.qualityBadge,
                          currentSlideMovie.releaseYear,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {(currentSlideMovie.imdbRating || currentSlideMovie.imdbId) && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[11px] font-extrabold text-amber-200">
                          <Star className="h-3 w-3 fill-amber-300 text-amber-300" aria-hidden="true" />
                          <span>
                            {currentSlideMovie.imdbRating &&
                            currentSlideMovie.imdbRating !== '0' &&
                            currentSlideMovie.imdbRating !== '0.0'
                              ? `IMDb ${currentSlideMovie.imdbRating}`
                              : 'IMDb'}
                            {currentSlideMovie.imdbId ? ` · ${currentSlideMovie.imdbId}` : ''}
                          </span>
                        </span>
                      )}
                    </div>

                    <h3
                      className="mt-2 font-display text-2xl font-black tracking-tight text-white sm:text-4xl"
                      style={{ textWrap: 'balance' }}
                    >
                      {currentSlideMovie.name}
                    </h3>

                    <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                      {currentSlideMovie.description ||
                        'Indexed with verified IMDb metadata & fast multi-audio HD streaming inside the player.'}
                    </p>

                    <div className="mt-5 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => void handleQuickPlayMovie(currentSlideMovie)}
                        className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-slate-950 shadow-lg transition-all hover:bg-slate-100 hover:scale-[1.02] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-slate-950" aria-hidden="true" />
                        Fast Play 1080p
                      </button>
                      <button
                        type="button"
                        onClick={(e) => void handleOpenMovieTrailer(currentSlideMovie, e)}
                        className="inline-flex h-11 items-center gap-2 rounded-xl border border-rose-500/45 bg-rose-500/15 px-4 text-xs font-bold text-rose-200 backdrop-blur-md transition-all hover:bg-rose-500/30 hover:text-white cursor-pointer"
                      >
                        <Youtube className="h-4 w-4 fill-rose-500" aria-hidden="true" />
                        Watch Trailer
                      </button>
                      <button
                        type="button"
                        onClick={() => void openMovieDetails(currentSlideMovie)}
                        className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/20 cursor-pointer"
                      >
                        <Info className="h-4 w-4" aria-hidden="true" />
                        IMDb &amp; Sources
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

                  {/* Crisp Desktop Poster Anchor with Zero-Broken-Image Fallback */}
                  {(() => {
                    const posterSrc = currentSlideMovie.posterUrl || currentSlideMovie.backgroundUrl;
                    const posterOk = Boolean(posterSrc && !failedSpotlightUrls[posterSrc]);
                    return (
                      <button
                        type="button"
                        onClick={() => void openMovieDetails(currentSlideMovie)}
                        aria-label={`Open details for ${currentSlideMovie.name}`}
                        className="hidden h-56 w-40 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-br from-[#141825] via-[#0B0D13] to-[#1A1018] shadow-2xl transition-transform hover:scale-[1.03] md:block cursor-pointer"
                      >
                        {posterOk && posterSrc ? (
                          <img
                            key={posterSrc}
                            src={posterSrc}
                            alt={currentSlideMovie.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedSpotlightUrls((prev) => ({ ...prev, [posterSrc]: true }))
                            }
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 p-3 text-center">
                            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05]">
                              <Film className="h-5 w-5 text-rose-400" aria-hidden="true" />
                            </div>
                            <span className="line-clamp-3 font-display text-xs font-bold leading-snug text-slate-100">
                              {currentSlideMovie.name}
                            </span>
                            {currentSlideMovie.releaseYear && (
                              <span className="font-mono text-[10px] tabular-nums text-slate-400">
                                {currentSlideMovie.releaseYear}
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}

          {viewMode === 'grid' ? (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between">
                <h3 className="font-display text-base font-bold text-white sm:text-lg">
                  Tamil &amp; Dubbed Cinema Grid ({gridMovies.length})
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
                    onOpenTrailer={handleOpenMovieTrailer}
                  />
                ))}
              </div>
            </div>
          ) : visibleSections.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#050608] px-6 py-14 text-center">
              <AlertTriangle className="h-9 w-9 text-amber-400" aria-hidden="true" />
              <h3 className="mt-3 font-display text-base font-bold text-white">
                No Movies Match Current Filter
              </h3>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Try opening Full DB (1980–2026) or switching back to All Categories.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('all');
                    setDbMode(true);
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-5 text-xs font-bold text-slate-950 shadow-lg hover:bg-slate-100 cursor-pointer"
                >
                  <Database className="h-4 w-4" aria-hidden="true" />
                  Browse Full 1980–2026 DB
                </button>
                {categoryFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('all')}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
                  >
                    All Categories
                  </button>
                )}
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
                      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-semibold text-slate-300 hover:border-white/25 hover:text-white cursor-pointer tabular-nums"
                    >
                      <span>
                        {section.id.startsWith('db_') || section.id.startsWith('genre_')
                          ? 'Browse All'
                          : `See All (${section.movies.length})`}
                      </span>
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
                        onOpenTrailer={handleOpenMovieTrailer}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

    </section>
  );
};
