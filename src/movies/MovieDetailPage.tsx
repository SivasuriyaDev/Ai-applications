import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  Youtube,
  Zap,
} from 'lucide-react';
import type {
  MovieCatalogItem,
  MovieStreamOption,
  MovieTrailerItem,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
} from './moviesTypes';
import {
  cleanDisplayEpisodeTitle,
  cleanQualityBadge,
  computeSeasonCoverageSummary,
  getEpisodeSourceShortBadge,
  getStreamPrioritySourceLabel,
  is1TamilMvStream,
  selectStrict1080pSeriesPlayTarget,
  type ContentPriorityCategory,
} from './moviePlaybackUtils';
import { isAndroidWebView, openAndroidTrailerPlayer } from '../utils/androidBridge';

export type DetailStreamFilter =
  | 'all'
  | 'direct'
  | 'fast'
  | 'pure_tamil'
  | 'multi_audio'
  | '1080p'
  | '4k';

const LANG_LABEL_COLORS: Record<string, string> = {
  Tamil: 'text-emerald-300',
  Telugu: 'text-amber-300',
  Hindi: 'text-sky-300',
  Malayalam: 'text-teal-300',
  Kannada: 'text-orange-300',
  English: 'text-indigo-300',
};

interface MovieDetailPageProps {
  movie: MovieCatalogItem;
  isSeries: boolean;
  trailers: MovieTrailerItem[];
  trailersLoading: boolean;
  initialTrailerId?: string;
  autoplayTrailer?: boolean;
  isPlayerOpen?: boolean;
  streams: MovieStreamOption[];
  filteredStreams: MovieStreamOption[];
  totalStreamsBeforeFilter: number;
  streamsLoading: boolean;
  streamsSavedAt?: number | null;
  streamFilter: DetailStreamFilter;
  showNonTamilStreams: boolean;
  smartDefaultStream: MovieStreamOption | null;
  priorityCategory?: ContentPriorityCategory;
  preferTamil?: boolean;
  seriesEpisodesData: SeriesEpisodesResponse | null;
  visibleSeriesEpisodes: SeriesEpisodeOption[];
  seriesEpisodesLoading: boolean;
  seriesSavedAt?: number | null;
  seriesEpisodesError: string | null;
  selectedSeriesSeason: number;
  showRawSourcesForSeries: boolean;
  preparingStreamLabel: string | null;
  prepareError: string | null;
  downloadingStreamId: string | null;
  onBack: () => void;
  onDismissPrepareError: () => void;
  onSelectStreamFilter: (filter: DetailStreamFilter) => void;
  onToggleNonTamilStreams: (includeAll: boolean) => void;
  onRefreshStreams: () => void;
  onPlayStream: (stream: MovieStreamOption, opts?: { lock1080p?: boolean }) => void;
  onDownloadDirectStream: (stream: MovieStreamOption) => void;
  onSelectSeriesSeason: (seasonNum: number) => void;
  onFetchSeriesEpisodes: (quality: string, forceRefresh?: boolean) => void;
  onToggleRawSourcesForSeries: (showRaw: boolean) => void;
  onPlaySeriesEpisode: (ep: SeriesEpisodeOption, opts?: { lock1080p?: boolean }) => void;
  onDownloadSeriesEpisode?: (ep: SeriesEpisodeOption) => void;
  onQuickPlayMovie?: () => void;
}

const EPISODES_PER_RANGE = 24;

export const MovieDetailPage: React.FC<MovieDetailPageProps> = ({
  movie,
  isSeries,
  trailers,
  trailersLoading,
  initialTrailerId,
  autoplayTrailer = true,
  isPlayerOpen = false,
  streams,
  filteredStreams,
  totalStreamsBeforeFilter,
  streamsLoading,
  streamFilter,
  showNonTamilStreams,
  smartDefaultStream,
  priorityCategory = 'movie',
  preferTamil = true,
  seriesEpisodesData,
  visibleSeriesEpisodes,
  seriesEpisodesLoading,
  seriesEpisodesError,
  selectedSeriesSeason,
  showRawSourcesForSeries,
  preparingStreamLabel,
  prepareError,
  downloadingStreamId,
  onBack,
  onDismissPrepareError,
  onSelectStreamFilter,
  onToggleNonTamilStreams,
  onRefreshStreams,
  onPlayStream,
  onDownloadDirectStream,
  onSelectSeriesSeason,
  onFetchSeriesEpisodes,
  onToggleRawSourcesForSeries,
  onPlaySeriesEpisode,
  onDownloadSeriesEpisode,
  onQuickPlayMovie,
}) => {
  const [selectedYtId, setSelectedYtId] = useState<string>(() => {
    if (initialTrailerId && trailers.some((t) => t.ytId === initialTrailerId)) {
      return initialTrailerId;
    }
    return trailers[0]?.ytId || '';
  });
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [useNoCookie, setUseNoCookie] = useState(false);
  const [retriedMirrorForId, setRetriedMirrorForId] = useState<string | null>(null);
  const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);
  const [trailerMuted, setTrailerMuted] = useState<boolean>(Boolean(autoplayTrailer));
  const [directStreamUrl, setDirectStreamUrl] = useState<string | null>(null);
  const [directStreamLoading, setDirectStreamLoading] = useState(false);
  const [directStreamFailed, setDirectStreamFailed] = useState(false);
  const [episodeChunkIdx, setEpisodeChunkIdx] = useState<number>(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const directVideoRef = useRef<HTMLVideoElement | null>(null);
  const lastInitSyncKeyRef = useRef<string>('');
  const lastScrolledMovieIdRef = useRef<string | null>(null);
  const userUnmutedRef = useRef<boolean>(false);
  const pageTopRef = useRef<HTMLDivElement | null>(null);
  const sourcesSectionRef = useRef<HTMLDivElement | null>(null);

  const inAndroidApp = isAndroidWebView();

  // Scroll cleanly to top ONLY when opening a newly selected movie detail page
  useEffect(() => {
    if (lastScrolledMovieIdRef.current === movie.id) return;
    lastScrolledMovieIdRef.current = movie.id;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [movie.id]);

  // Sync selected trailer ONLY when movie / initialTrailerId changes or initial trailers load
  useEffect(() => {
    if (trailers.length === 0) {
      setSelectedYtId('');
      return;
    }
    const syncKey = `${movie.id}::${initialTrailerId || ''}`;
    if (lastInitSyncKeyRef.current !== syncKey) {
      lastInitSyncKeyRef.current = syncKey;
      const nextId =
        initialTrailerId && trailers.some((t) => t.ytId === initialTrailerId)
          ? initialTrailerId
          : trailers[0].ytId;
      setSelectedYtId(nextId);
      setIframeLoaded(false);
      setEmbedErrorCode(null);
      setRetriedMirrorForId(null);
      setDirectStreamUrl(null);
      setDirectStreamFailed(false);
      setTrailerMuted(userUnmutedRef.current ? false : Boolean(autoplayTrailer));
    } else if (!selectedYtId || !trailers.some((t) => t.ytId === selectedYtId)) {
      setSelectedYtId(trailers[0].ytId);
      setIframeLoaded(false);
      setEmbedErrorCode(null);
      setDirectStreamUrl(null);
      setDirectStreamFailed(false);
    }
  }, [movie.id, trailers, initialTrailerId, selectedYtId, autoplayTrailer]);

  const activeIndex = useMemo(() => {
    const idx = trailers.findIndex((t) => t.ytId === selectedYtId);
    return idx >= 0 ? idx : 0;
  }, [trailers, selectedYtId]);

  const activeTrailer = trailers[activeIndex] || trailers[0];

  const fetchDirectTrailerStream = useCallback(async (ytId: string): Promise<string | null> => {
    if (!ytId) return null;
    setDirectStreamLoading(true);
    setDirectStreamFailed(false);
    try {
      const res = await fetch(`/api/movies/trailer-stream?ytId=${encodeURIComponent(ytId)}`);
      if (!res.ok) {
        setDirectStreamFailed(true);
        return null;
      }
      const data = (await res.json()) as { ok?: boolean; streamUrl?: string };
      if (data.ok && data.streamUrl) {
        setDirectStreamUrl(data.streamUrl);
        return data.streamUrl;
      }
      setDirectStreamFailed(true);
      return null;
    } catch {
      setDirectStreamFailed(true);
      return null;
    } finally {
      setDirectStreamLoading(false);
    }
  }, []);

  // In Android WebView, inline cross-origin YouTube iframes on http://127.0.0.1 frequently turn black.
  // Proactively resolve a native direct MP4 stream for inline <video>, or show crisp HD launcher poster.
  useEffect(() => {
    if (!inAndroidApp || !activeTrailer?.ytId) return;
    let cancelled = false;
    setDirectStreamUrl(null);
    setDirectStreamFailed(false);
    setDirectStreamLoading(true);
    fetch(`/api/movies/trailer-stream?ytId=${encodeURIComponent(activeTrailer.ytId)}`)
      .then((r) => (r.ok ? r.json() : { ok: false }))
      .then((data: { ok?: boolean; streamUrl?: string }) => {
        if (cancelled) return;
        if (data.ok && data.streamUrl) {
          setDirectStreamUrl(data.streamUrl);
        } else {
          setDirectStreamFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) setDirectStreamFailed(true);
      })
      .finally(() => {
        if (!cancelled) setDirectStreamLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inAndroidApp, activeTrailer?.ytId]);

  const handleSelectTrailer = useCallback(
    (ytId: string) => {
      if (!ytId || ytId === selectedYtId) return;
      setIframeLoaded(false);
      setEmbedErrorCode(null);
      setRetriedMirrorForId(null);
      setDirectStreamUrl(null);
      setDirectStreamFailed(false);
      setSelectedYtId(ytId);
    },
    [selectedYtId]
  );

  const handleStepTrailer = useCallback(
    (delta: number) => {
      if (trailers.length <= 1) return;
      const nextIdx = (activeIndex + delta + trailers.length) % trailers.length;
      const next = trailers[nextIdx];
      if (next) handleSelectTrailer(next.ytId);
    },
    [trailers, activeIndex, handleSelectTrailer]
  );

  const handleToggleTrailerMute = useCallback(() => {
    setTrailerMuted((prev) => {
      const nextMuted = !prev;
      if (!nextMuted) userUnmutedRef.current = true;
      if (directVideoRef.current) {
        directVideoRef.current.muted = nextMuted;
        if (!nextMuted) {
          directVideoRef.current.volume = 1;
          void directVideoRef.current.play().catch(() => {});
        }
      }
      try {
        const win = iframeRef.current?.contentWindow;
        if (win) {
          win.postMessage(
            JSON.stringify({ event: 'command', func: nextMuted ? 'mute' : 'unMute', args: [] }),
            '*'
          );
          if (!nextMuted) {
            win.postMessage(
              JSON.stringify({ event: 'command', func: 'setVolume', args: [100] }),
              '*'
            );
            win.postMessage(
              JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
              '*'
            );
          }
        }
      } catch {
        // Ignore cross-origin postMessage restrictions
      }
      return nextMuted;
    });
  }, []);

  // Safety timeout so loading overlay never stays stuck over iframe
  useEffect(() => {
    if (!activeTrailer || iframeLoaded || directStreamUrl || inAndroidApp) return;
    const timer = window.setTimeout(() => {
      setIframeLoaded(true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [activeTrailer, iframeLoaded, useNoCookie, directStreamUrl, inAndroidApp]);

  // Listen for YouTube embed errors (101 / 150 / 153) & ready/playing telemetry
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        typeof event.origin !== 'string' ||
        (!event.origin.includes('youtube.com') && !event.origin.includes('youtube-nocookie.com'))
      ) {
        return;
      }
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || typeof data !== 'object') return;
      const payload = data as { event?: string; info?: unknown };
      if (payload.event === 'onReady') {
        setIframeLoaded(true);
        return;
      }
      if (
        payload.event === 'infoDelivery' &&
        payload.info &&
        typeof payload.info === 'object' &&
        typeof (payload.info as { playerState?: unknown }).playerState === 'number'
      ) {
        const st = (payload.info as { playerState: number }).playerState;
        if (st === 1 || st === 2 || st === 3 || st === 5) {
          setIframeLoaded(true);
        }
        return;
      }
      if (payload.event === 'onError' && typeof payload.info === 'number') {
        const errCode = payload.info;
        if (activeTrailer && retriedMirrorForId !== activeTrailer.ytId) {
          setRetriedMirrorForId(activeTrailer.ytId);
          setUseNoCookie((prev) => !prev);
          setIframeLoaded(false);
          return;
        }
        if (activeTrailer && !directStreamUrl && !directStreamFailed) {
          void fetchDirectTrailerStream(activeTrailer.ytId).then((resolved) => {
            if (!resolved) {
              setEmbedErrorCode(errCode);
              setIframeLoaded(true);
            }
          });
          return;
        }
        setEmbedErrorCode(errCode);
        setIframeLoaded(true);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeTrailer, retriedMirrorForId, directStreamUrl, directStreamFailed, fetchDirectTrailerStream]);

  // Escape goes back to catalog ONLY when PlayerModal is NOT open; Left/Right switches trailers
  useEffect(() => {
    if (isPlayerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        onBack();
      } else if (e.key === 'ArrowRight') {
        handleStepTrailer(1);
      } else if (e.key === 'ArrowLeft') {
        handleStepTrailer(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPlayerOpen, onBack, handleStepTrailer]);

  const handleIframeLoad = () => {
    setIframeLoaded(true);
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.postMessage(
          JSON.stringify({ event: 'listening', id: activeTrailer?.ytId || 'trailer', channel: 'widget' }),
          '*'
        );
      }
    } catch {
      // Ignore cross-origin postMessage restrictions
    }
  };

  const poster = movie.posterUrl || movie.backgroundUrl;
  const backdrop = movie.backgroundUrl || movie.posterUrl;
  const embedHost = useNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const hasHttpOrigin = /^https?:\/\//i.test(currentOrigin);
  // Note: mute=1 on autoplay prevents Chrome/WebView/Safari autoplay block black-screens.
  const embedSrc = activeTrailer
    ? `${embedHost}/embed/${activeTrailer.ytId}?autoplay=${autoplayTrailer ? 1 : 0}&mute=${
        autoplayTrailer ? (trailerMuted ? 1 : 0) : trailerMuted ? 1 : 0
      }&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1${
        hasHttpOrigin
          ? `&origin=${encodeURIComponent(currentOrigin)}&widget_referrer=${encodeURIComponent(currentOrigin)}`
          : ''
      }`
    : '';
  const youtubeSearchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(
    `${movie.name} ${movie.releaseYear || ''} official trailer`.trim()
  )}`;

  // Reset episode range tab whenever movie or selected season changes
  useEffect(() => {
    setEpisodeChunkIdx(0);
  }, [movie.id, selectedSeriesSeason]);

  const isSeriesSheet = isSeries && !showRawSourcesForSeries;
  const activeQuality = seriesEpisodesData?.selectedQuality || '1080p';
  const availableQualities = seriesEpisodesData?.availableQualities || [];
  const seasons = useMemo(
    () => [...(seriesEpisodesData?.seasons || [])].sort((a, b) => a - b),
    [seriesEpisodesData?.seasons]
  );
  const seasonEpisodeCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const ep of seriesEpisodesData?.episodes || []) {
      counts.set(ep.season, (counts.get(ep.season) || 0) + 1);
    }
    return counts;
  }, [seriesEpisodesData?.episodes]);

  const firstEpisode = visibleSeriesEpisodes[0] || seriesEpisodesData?.episodes?.[0] || null;

  const episodeChunks = useMemo(() => {
    if (visibleSeriesEpisodes.length <= EPISODES_PER_RANGE) return [];
    const chunks: { index: number; label: string; startEp: number; endEp: number }[] = [];
    for (let i = 0; i < visibleSeriesEpisodes.length; i += EPISODES_PER_RANGE) {
      const slice = visibleSeriesEpisodes.slice(i, i + EPISODES_PER_RANGE);
      const firstNum = slice[0]?.episode ?? i + 1;
      const lastNum = slice[slice.length - 1]?.episode ?? i + slice.length;
      chunks.push({
        index: chunks.length,
        label: firstNum === lastNum ? `Ep ${firstNum}` : `${firstNum}–${lastNum}`,
        startEp: firstNum,
        endEp: lastNum,
      });
    }
    return chunks;
  }, [visibleSeriesEpisodes]);

  const safeChunkIdx =
    episodeChunks.length > 0 ? Math.min(episodeChunkIdx, episodeChunks.length - 1) : 0;
  const displayedSeriesEpisodes = useMemo(() => {
    if (visibleSeriesEpisodes.length <= EPISODES_PER_RANGE) return visibleSeriesEpisodes;
    const start = safeChunkIdx * EPISODES_PER_RANGE;
    return visibleSeriesEpisodes.slice(start, start + EPISODES_PER_RANGE);
  }, [visibleSeriesEpisodes, safeChunkIdx]);

  const smartDefaultSource = smartDefaultStream
    ? getStreamPrioritySourceLabel(smartDefaultStream)
    : '';
  const strictSeriesPlayTarget = useMemo(
    () =>
      isSeriesSheet
        ? selectStrict1080pSeriesPlayTarget(visibleSeriesEpisodes, streams, {
            preferTamil,
            category: priorityCategory,
          })
        : null,
    [isSeriesSheet, visibleSeriesEpisodes, streams, preferTamil, priorityCategory]
  );
  const strictSeriesTargetSource =
    strictSeriesPlayTarget?.kind === 'episode'
      ? getEpisodeSourceShortBadge(strictSeriesPlayTarget.episode)
      : strictSeriesPlayTarget?.kind === 'stream'
      ? getStreamPrioritySourceLabel(strictSeriesPlayTarget.stream)
      : '';
  const isMoviePlayChecking = !isSeriesSheet && streamsLoading && !smartDefaultStream;
  const isMoviePlayLockedEmpty = !isSeriesSheet && !streamsLoading && !smartDefaultStream;
  const isSeriesPlayChecking =
    isSeriesSheet && (seriesEpisodesLoading || streamsLoading) && !strictSeriesPlayTarget;
  const isSeriesPlayLockedEmpty =
    isSeriesSheet && !seriesEpisodesLoading && !streamsLoading && !strictSeriesPlayTarget;

  const tamilMvBelowStreams = useMemo(() => streams.filter(is1TamilMvStream), [streams]);
  const seasonCoverage = useMemo(
    () => computeSeasonCoverageSummary(visibleSeriesEpisodes),
    [visibleSeriesEpisodes]
  );

  return (
    <div ref={pageTopRef} className="space-y-6">
      {/* Top Full-Page Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-4 text-xs font-bold text-white transition-colors hover:border-white/25 hover:bg-white/10 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Movies</span>
          </button>

          <div className="hidden min-w-0 items-center gap-2 sm:flex">
            <span className="truncate text-sm font-bold text-slate-300">{movie.name}</span>
            {movie.releaseYear && (
              <span className="shrink-0 font-mono text-xs text-slate-500">
                ({movie.releaseYear})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Live Playback Preparation Status or Error */}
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
            onClick={onDismissPrepareError}
            className="h-8 shrink-0 rounded-full bg-white/10 px-3 text-[11px] font-semibold text-white hover:bg-white/20 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Cinema Hero Stage: Inline Trailer Player + Full Movie Metadata & Quick Play */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Main Column: Inline 16:9 Trailer Theater + Trailer Switcher */}
        <div className="space-y-3 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-white/[0.1] bg-black shadow-2xl">
            <div className="relative aspect-video w-full bg-black">
              {trailersLoading && !activeTrailer ? (
                <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden text-slate-300">
                  {backdrop && (
                    <img
                      src={backdrop}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full object-cover opacity-25 blur-sm"
                    />
                  )}
                  <div className="relative z-10 flex flex-col items-center gap-2.5 rounded-2xl border border-white/10 bg-black/75 px-6 py-4 backdrop-blur-md">
                    <Loader2 className="h-8 w-8 animate-spin text-rose-500" />
                    <p className="text-xs font-semibold tracking-wide">
                      Loading official trailer &amp; teasers...
                    </p>
                  </div>
                </div>
              ) : activeTrailer && directStreamUrl ? (
                <video
                  ref={directVideoRef}
                  key={`direct_${movie.id}_${activeTrailer.ytId}`}
                  src={directStreamUrl}
                  poster={activeTrailer.thumbnailUrl}
                  controls
                  autoPlay={autoplayTrailer}
                  muted={trailerMuted}
                  playsInline
                  onError={() => {
                    setDirectStreamUrl(null);
                    setDirectStreamFailed(true);
                  }}
                  className="h-full w-full bg-black object-contain"
                />
              ) : activeTrailer && inAndroidApp ? (
                <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden">
                  <img
                    src={activeTrailer.thumbnailUrl}
                    alt={activeTrailer.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover opacity-80"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />
                  <div className="relative z-10 flex flex-col items-center gap-3 px-4 text-center">
                    {directStreamLoading ? (
                      <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/75 px-4 py-2 text-xs font-semibold text-white">
                        <Loader2 className="h-4 w-4 animate-spin text-rose-400" />
                        <span>Preparing HD Trailer...</span>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            openAndroidTrailerPlayer(
                              activeTrailer.ytId,
                              activeTrailer.title || `${movie.name} Trailer`
                            )
                          }
                          className="inline-flex h-14 items-center gap-2.5 rounded-full bg-rose-600 px-6 text-sm font-extrabold text-white shadow-2xl shadow-rose-950/60 transition-transform hover:scale-105 hover:bg-rose-500 cursor-pointer"
                        >
                          <Play className="h-5 w-5 fill-white" />
                          <span>Play Official Trailer HD</span>
                        </button>
                        <p className="max-w-xs truncate text-xs font-semibold text-slate-200 drop-shadow">
                          {activeTrailer.title}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              ) : activeTrailer && embedErrorCode === null ? (
                <>
                  {!iframeLoaded && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/50">
                      <img
                        src={activeTrailer.thumbnailUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-cover opacity-55"
                      />
                      <div className="relative z-10 flex flex-col items-center rounded-2xl border border-white/10 bg-black/75 px-5 py-3">
                        <Loader2 className="h-7 w-7 animate-spin text-rose-500" />
                        <span className="mt-1.5 text-xs font-medium text-slate-200">
                          Loading HD trailer...
                        </span>
                      </div>
                    </div>
                  )}
                  <iframe
                    ref={iframeRef}
                    key={`${movie.id}_${activeTrailer.ytId}_${useNoCookie ? 'nc' : 'yt'}`}
                    src={embedSrc}
                    title={activeTrailer.title || `${movie.name} Trailer`}
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                    allowFullScreen
                    onLoad={handleIframeLoad}
                    className="block h-full w-full border-0 bg-black"
                  />
                  {iframeLoaded && (
                    <button
                      type="button"
                      onClick={handleToggleTrailerMute}
                      title={trailerMuted ? 'Unmute trailer sound' : 'Mute trailer sound'}
                      className={`absolute right-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold shadow-lg transition-colors cursor-pointer ${
                        trailerMuted
                          ? 'border-amber-400/50 bg-black/80 text-amber-200 hover:bg-amber-500 hover:text-slate-950'
                          : 'border-white/15 bg-black/70 text-slate-200 hover:bg-black/90'
                      }`}
                    >
                      {trailerMuted ? (
                        <>
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tap for Sound</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          <span>Sound On</span>
                        </>
                      )}
                    </button>
                  )}
                </>
              ) : activeTrailer && embedErrorCode !== null ? (
                <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden p-5 text-center">
                  <img
                    src={activeTrailer.thumbnailUrl}
                    alt={activeTrailer.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 h-full w-full object-cover opacity-35"
                  />
                  <div className="relative z-10 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-white/10 bg-black/85 p-5">
                    <AlertCircle className="h-8 w-8 text-amber-400" />
                    <div>
                      <p className="text-sm font-bold text-white">
                        Embedded player blocked (Error {embedErrorCode})
                      </p>
                      <p className="mt-1 text-xs text-slate-300">
                        Switch to Direct HD stream, try the next trailer, or open directly on YouTube.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void fetchDirectTrailerStream(activeTrailer.ytId)}
                        disabled={directStreamLoading}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-60 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-white" />
                        <span>{directStreamLoading ? 'Resolving...' : 'Play Direct HD'}</span>
                      </button>
                      {inAndroidApp && (
                        <button
                          type="button"
                          onClick={() =>
                            openAndroidTrailerPlayer(
                              activeTrailer.ytId,
                              activeTrailer.title || `${movie.name} Trailer`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
                        >
                          <Play className="h-3.5 w-3.5 fill-white" />
                          <span>Play Trailer HD</span>
                        </button>
                      )}
                      {trailers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleStepTrailer(1)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-bold text-white hover:bg-white/20 cursor-pointer"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                          <span>Try Next Trailer</span>
                        </button>
                      )}
                      <a
                        href={activeTrailer.watchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-bold text-white hover:bg-white/20"
                      >
                        <Youtube className="h-3.5 w-3.5 fill-rose-500" />
                        <span>Open on YouTube</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden p-6 text-center">
                  {backdrop && (
                    <img
                      src={backdrop}
                      alt={movie.name}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full object-cover opacity-35"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/40" />
                  <div className="relative z-10 flex max-w-md flex-col items-center gap-3">
                    <Film className="h-9 w-9 text-slate-300" />
                    <div>
                      <p className="text-sm font-bold text-white">
                        No official trailer matched automatically
                      </p>
                      <p className="mt-1 text-xs text-slate-300">
                        Search directly on YouTube or pick a stream source below to watch now.
                      </p>
                    </div>
                    <a
                      href={youtubeSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-100 hover:bg-rose-500/35"
                    >
                      <Youtube className="h-3.5 w-3.5 fill-rose-500" />
                      <span>Search Trailer on YouTube</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Trailer Info & Controls Bar */}
            {activeTrailer && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#080B12] px-4 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                    <Youtube className="h-3 w-3 fill-rose-500" />
                    {activeTrailer.type || 'Trailer'}
                  </span>
                  <p className="truncate text-xs font-semibold text-slate-200">
                    {activeTrailer.title}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {inAndroidApp && (
                    <button
                      type="button"
                      onClick={() =>
                        openAndroidTrailerPlayer(
                          activeTrailer.ytId,
                          activeTrailer.title || `${movie.name} Trailer`
                        )
                      }
                      className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500 cursor-pointer"
                    >
                      <Play className="h-3 w-3 fill-white" />
                      <span>Play HD</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleTrailerMute}
                    title={trailerMuted ? 'Unmute trailer sound' : 'Mute trailer sound'}
                    className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      trailerMuted
                        ? 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                        : 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                    }`}
                  >
                    {trailerMuted ? (
                      <>
                        <VolumeX className="h-3 w-3" />
                        <span>Unmute</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3 w-3" />
                        <span>Muted Off</span>
                      </>
                    )}
                  </button>
                  {!inAndroidApp && (
                    <button
                      type="button"
                      onClick={() => {
                        if (directStreamUrl) {
                          setDirectStreamUrl(null);
                          setEmbedErrorCode(null);
                          setIframeLoaded(false);
                        } else {
                          void fetchDirectTrailerStream(activeTrailer.ytId);
                        }
                      }}
                      disabled={directStreamLoading}
                      title="Switch to direct HD stream if YouTube embed is black"
                      className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50 cursor-pointer"
                    >
                      <Zap className="h-3 w-3 text-amber-400" />
                      <span>
                        {directStreamLoading
                          ? 'Loading...'
                          : directStreamUrl
                          ? 'Use Embed'
                          : 'Direct MP4'}
                      </span>
                    </button>
                  )}
                  {!directStreamUrl && !inAndroidApp && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmbedErrorCode(null);
                        setIframeLoaded(false);
                        setUseNoCookie((prev) => !prev);
                      }}
                      title="Switch YouTube embed player host if video shows an error"
                      className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>{useNoCookie ? 'Standard' : 'Mirror'}</span>
                    </button>
                  )}
                  <a
                    href={activeTrailer.watchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white"
                  >
                    <span>YouTube</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Multi-Trailer Switcher Strip */}
          {trailers.length > 1 && (
            <div className="rounded-2xl border border-white/[0.07] bg-[#07090F] p-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    Trailers &amp; Teasers ({activeIndex + 1}/{trailers.length})
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleStepTrailer(-1)}
                    aria-label="Previous trailer"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepTrailer(1)}
                    aria-label="Next trailer"
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
                {trailers.map((t, idx) => {
                  const isSelected = t.ytId === (activeTrailer?.ytId || selectedYtId);
                  return (
                    <button
                      key={t.ytId || idx}
                      type="button"
                      onClick={() => handleSelectTrailer(t.ytId)}
                      className={`group relative flex w-44 shrink-0 flex-col overflow-hidden rounded-xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? 'border-rose-500 bg-rose-500/10 ring-2 ring-rose-500/40'
                          : 'border-white/[0.08] bg-[#0E121A] hover:border-white/20 hover:bg-[#121622]'
                      }`}
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-black/60">
                        <img
                          src={t.thumbnailUrl}
                          alt={t.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                          <div
                            className={`flex h-7 w-7 items-center justify-center rounded-full ${
                              isSelected ? 'bg-rose-600 text-white' : 'bg-black/70 text-white/90'
                            }`}
                          >
                            <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                          </div>
                        </div>
                        <span className="absolute top-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-rose-300">
                          {t.type || 'Trailer'}
                        </span>
                        {t.duration && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-100">
                            {t.duration}
                          </span>
                        )}
                      </div>
                      <div className="p-2">
                        <p className="line-clamp-1 text-[11px] font-semibold text-slate-200 group-hover:text-white">
                          {t.title}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Poster, Movie Metadata, Synopsis & Instant 1-Click Play */}
        <div className="flex flex-col justify-between gap-5 rounded-2xl border border-white/[0.08] bg-[#080B12] p-5 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex gap-4">
              <div className="h-36 w-[98px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#10131C] shadow-lg">
                {poster ? (
                  <img
                    src={poster}
                    alt={movie.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Film className="h-8 w-8 text-slate-500" />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-300">
                    {movie.contentCategory === 'tamil_series'
                      ? 'Tamil Web Series'
                      : movie.contentCategory === 'dubbed_series'
                      ? 'Tamil Dubbed Series'
                      : movie.contentCategory === 'dubbed_movie'
                      ? 'Tamil Dubbed Movie'
                      : isSeries
                      ? `Web Series · ${activeQuality}`
                      : 'Tamil Movie'}
                  </span>
                  {movie.isDailyRelease && (
                    <span className="rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                      Daily Release
                    </span>
                  )}
                  {(movie.imdbId || movie.imdbRating) && (
                    <a
                      href={
                        movie.imdbUrl ||
                        (movie.imdbId
                          ? `https://www.imdb.com/title/${movie.imdbId}/`
                          : `https://www.imdb.com/find/?q=${encodeURIComponent(movie.name)}`)
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-200 hover:bg-amber-400/25"
                    >
                      <span>IMDb</span>
                      {movie.imdbRating && movie.imdbRating !== '0' && movie.imdbRating !== '0.0' && (
                        <span>★ {movie.imdbRating}</span>
                      )}
                      {movie.imdbId && <span className="text-amber-300/80">· {movie.imdbId}</span>}
                      <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
                <h2 className="font-display text-xl font-extrabold leading-tight text-white sm:text-2xl">
                  {movie.name}
                </h2>
                <p className="text-xs leading-relaxed text-slate-300 tabular-nums">
                  {[
                    movie.audioBadge || 'Tamil Audio',
                    isSeriesSheet
                      ? `${seriesEpisodesData?.episodes.length ?? 0} Episodes`
                      : movie.qualityBadge,
                    movie.releaseYear,
                    movie.runtime,
                    movie.imdbRating && movie.imdbRating !== '0' && movie.imdbRating !== '0.0'
                      ? `IMDb ★ ${movie.imdbRating}/10`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || movie.catalogSource}
                </p>
                {movie.genres && movie.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {movie.genres.slice(0, 4).map((g) => (
                      <span
                        key={g}
                        className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-semibold text-slate-300"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-400 sm:text-sm">
              {movie.description ||
                (isSeries
                  ? 'Select an episode below to play instantly in Full HD with Tamil & Multi-Audio track switching.'
                  : 'Click Play Movie for instant smart HD playback, or pick any stream source below.')}
            </p>
          </div>

          {/* Primary Instant Play & Quick Actions (Locked to 1080p Only) */}
          <div className="space-y-3 border-t border-white/[0.08] pt-4">
            {!isSeriesSheet ? (
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    if (smartDefaultStream) onPlayStream(smartDefaultStream, { lock1080p: true });
                    else if (isMoviePlayChecking && onQuickPlayMovie) onQuickPlayMovie();
                  }}
                  disabled={Boolean(preparingStreamLabel) || isMoviePlayLockedEmpty}
                  className={`inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-sm font-extrabold text-white shadow-lg transition-transform ${
                    isMoviePlayLockedEmpty
                      ? 'cursor-not-allowed border border-amber-400/35 bg-slate-800/90 text-amber-200 shadow-black/40'
                      : 'cursor-pointer bg-gradient-to-r from-rose-600 to-rose-500 shadow-rose-950/50 hover:scale-[1.01] hover:from-rose-500 hover:to-rose-400 disabled:opacity-60'
                  }`}
                >
                  {isMoviePlayChecking ? (
                    <Loader2 className="h-4 w-4 animate-spin text-white" aria-hidden="true" />
                  ) : isMoviePlayLockedEmpty ? (
                    <Lock className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 fill-white" aria-hidden="true" />
                  )}
                  <span>
                    {smartDefaultStream
                      ? `Play Video · ${cleanQualityBadge(smartDefaultStream.qualityLabel)}${smartDefaultSource ? ` (${smartDefaultSource})` : ''}`
                      : isMoviePlayLockedEmpty
                      ? '1080p Locked · Unavailable'
                      : 'Play Video · 1080p'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sourcesSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-4 text-xs font-bold text-slate-200 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <span>
                    {streamsLoading
                      ? 'Sources...'
                      : `${filteredStreams.length} Sources`}
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    if (strictSeriesPlayTarget?.kind === 'episode') {
                      onPlaySeriesEpisode(strictSeriesPlayTarget.episode, { lock1080p: true });
                    } else if (strictSeriesPlayTarget?.kind === 'stream') {
                      onPlayStream(strictSeriesPlayTarget.stream, { lock1080p: true });
                    } else if (isSeriesPlayChecking && onQuickPlayMovie) {
                      onQuickPlayMovie();
                    }
                  }}
                  disabled={Boolean(preparingStreamLabel) || isSeriesPlayLockedEmpty}
                  className={`inline-flex h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 text-xs font-extrabold text-white shadow-lg transition-transform sm:text-sm ${
                    isSeriesPlayLockedEmpty
                      ? 'cursor-not-allowed border border-amber-400/35 bg-slate-800/90 text-amber-200 shadow-black/40'
                      : 'cursor-pointer bg-gradient-to-r from-rose-600 to-rose-500 shadow-rose-950/50 hover:scale-[1.01] disabled:opacity-60'
                  }`}
                >
                  {isSeriesPlayChecking ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-white" aria-hidden="true" />
                  ) : isSeriesPlayLockedEmpty ? (
                    <Lock className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 shrink-0 fill-white" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {strictSeriesPlayTarget?.kind === 'episode'
                      ? `Play Video · Ep ${strictSeriesPlayTarget.episode.episode} · 1080p${strictSeriesTargetSource ? ` (${strictSeriesTargetSource})` : ''}`
                      : strictSeriesPlayTarget?.kind === 'stream'
                      ? `Play Video · 1080p${strictSeriesTargetSource ? ` (${strictSeriesTargetSource})` : ''}`
                      : isSeriesPlayLockedEmpty
                      ? '1080p Locked · Unavailable'
                      : 'Play Video · Ep 1 · 1080p'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    sourcesSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-4 text-xs font-bold text-slate-200 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <span>
                    {seriesEpisodesLoading
                      ? 'Episodes...'
                      : `${seriesEpisodesData?.episodes.length ?? 0} Episodes`}
                  </span>
                </button>
              </div>
            )}

            {smartDefaultStream && !isSeriesSheet ? (
              <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                <span className="truncate">
                  1080p Locked: {smartDefaultStream.audioLabel} ·{' '}
                  {smartDefaultStream.sizeLabel || smartDefaultStream.providerName}
                </span>
              </p>
            ) : isMoviePlayLockedEmpty || isSeriesPlayLockedEmpty ? (
              <p className="flex items-center gap-1.5 text-[11px] text-amber-300/90">
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>
                  Play Video is locked to 1080p only (no 1080p source found; pick a stream/episode below if needed).
                </span>
              </p>
            ) : isSeriesSheet && strictSeriesPlayTarget ? (
              <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                <span className="truncate">
                  1080p Locked · Plays only 1080p ({strictSeriesTargetSource || '1080p'})
                </span>
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Full-Width Sources / Web Series Episodes Section */}
      <div
        ref={sourcesSectionRef}
        className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#080B12]"
      >
        {isSeriesSheet ? (
          <>
            <div className="space-y-3 border-b border-white/[0.08] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-bold text-white sm:text-lg">
                  Episodes ({visibleSeriesEpisodes.length})
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 font-mono text-xs font-extrabold text-emerald-300">
                    {activeQuality} {activeQuality === '1080p' ? 'Full HD' : ''}
                  </span>
                  {availableQualities.length > 1 &&
                    availableQualities.map((q) => {
                      const isSelectedQ = q.toLowerCase() === activeQuality.toLowerCase();
                      return (
                        <button
                          key={`sq_${q}`}
                          type="button"
                          onClick={() => onFetchSeriesEpisodes(q)}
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
                    onClick={() => onToggleRawSourcesForSeries(true)}
                    className="h-8 rounded-lg border border-cyan-400/25 bg-cyan-500/10 px-3 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 hover:text-white cursor-pointer"
                  >
                    Direct / Sources
                  </button>
                </div>
              </div>

              {seriesEpisodesData?.usedFallbackQuality && seriesEpisodesData.fallbackMessage && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>{seriesEpisodesData.fallbackMessage}</span>
                </div>
              )}

              {seasons.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {seasons.map((seasonNum) => {
                      const count = seasonEpisodeCounts.get(seasonNum) || 0;
                      return (
                        <button
                          key={`season_${seasonNum}`}
                          type="button"
                          onClick={() => onSelectSeriesSeason(seasonNum)}
                          className={`h-8 rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer tabular-nums ${
                            selectedSeriesSeason === seasonNum
                              ? 'bg-rose-600 text-white'
                              : 'border border-white/12 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          Season {seasonNum}
                          {count > 0 ? ` (${count})` : ''}
                        </button>
                      );
                    })}
                  </div>
                  {episodeChunks.length <= 1 && seasonCoverage && (
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        seasonCoverage.isCompleteFromOne ? 'text-emerald-300/90' : 'text-amber-300'
                      }`}
                    >
                      {seasonCoverage.isCompleteFromOne
                        ? `Ep ${seasonCoverage.minEp}–${seasonCoverage.maxEp}`
                        : `Ep ${seasonCoverage.minEp}–${seasonCoverage.maxEp} · Missing ${seasonCoverage.missingRanges.slice(0, 3).join(', ')}`}
                    </span>
                  )}
                </div>
              )}

              {episodeChunks.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Range:
                    </span>
                    {episodeChunks.map((chunk) => (
                      <button
                        key={`ep_chunk_${chunk.index}`}
                        type="button"
                        onClick={() => setEpisodeChunkIdx(chunk.index)}
                        className={`h-7 rounded-md px-2.5 font-mono text-[11px] font-bold transition-colors cursor-pointer tabular-nums ${
                          safeChunkIdx === chunk.index
                            ? 'bg-white text-slate-950'
                            : 'border border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {chunk.label}
                      </button>
                    ))}
                  </div>
                  {seasonCoverage && (
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        seasonCoverage.isCompleteFromOne ? 'text-emerald-300/90' : 'text-amber-300'
                      }`}
                    >
                      {seasonCoverage.isCompleteFromOne
                        ? `Ep ${seasonCoverage.minEp}–${seasonCoverage.maxEp}`
                        : `Ep ${seasonCoverage.minEp}–${seasonCoverage.maxEp} · Missing ${seasonCoverage.missingRanges.slice(0, 3).join(', ')}`}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="p-5">
              {seriesEpisodesLoading ? (
                <div className="flex items-center gap-3 py-8 text-xs text-slate-300">
                  <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
                  Loading episodes from NetMirror, 1TamilMV, Moviesda &amp; isaiDub...
                </div>
              ) : seriesEpisodesError ? (
                <div className="space-y-3 py-8 text-center">
                  <p className="text-xs text-rose-300">{seriesEpisodesError}</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => onFetchSeriesEpisodes('1080p', true)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry Episodes
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleRawSourcesForSeries(true)}
                      className="inline-flex h-9 items-center rounded-lg border border-white/15 bg-white/5 px-4 text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      View Raw Sources
                    </button>
                  </div>
                </div>
              ) : displayedSeriesEpisodes.length === 0 ? (
                <div className="space-y-3 py-8 text-center">
                  <p className="text-xs text-slate-400">
                    No individual episode files were found for this release.
                  </p>
                  <button
                    type="button"
                    onClick={() => onToggleRawSourcesForSeries(true)}
                    className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-4 text-xs font-bold text-white hover:bg-rose-500 cursor-pointer"
                  >
                    Open All Available Sources
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {displayedSeriesEpisodes.map((ep) => {
                    const epNumPadded = String(ep.episode).padStart(2, '0');
                    const qColor =
                      ep.qualityLabel === '4K' || ep.qualityLabel === '1440p'
                        ? 'text-amber-300'
                        : ep.qualityLabel === '1080p' || ep.qualityLabel === 'HD'
                        ? 'text-emerald-300'
                        : ep.qualityLabel === '720p'
                        ? 'text-cyan-300'
                        : 'text-slate-300';
                    const sourceBadge = getEpisodeSourceShortBadge(ep);
                    const sourceBadgeClass =
                      sourceBadge === 'NetMirror'
                        ? 'text-emerald-300'
                        : sourceBadge === '1TamilMV'
                        ? 'text-rose-300'
                        : sourceBadge === 'Moviesda'
                        ? 'text-amber-300'
                        : sourceBadge === 'isaiDub'
                        ? 'text-sky-300'
                        : 'text-slate-400';
                    const cleanTitle = cleanDisplayEpisodeTitle(
                      ep.episodeTitle,
                      movie.name,
                      ep.season,
                      ep.episode
                    );
                    const isDownloadingThis = downloadingStreamId === ep.id;

                    return (
                      <div
                        key={ep.id}
                        className="group flex w-full items-center gap-2 rounded-xl border border-white/10 bg-[#050608] px-3.5 py-3 transition-colors hover:border-rose-400/55 hover:bg-white/[0.06]"
                      >
                        <button
                          type="button"
                          onClick={() => onPlaySeriesEpisode(ep)}
                          className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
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
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 text-sm font-bold text-white group-hover:text-rose-200">
                                {ep.label}
                              </span>
                              {cleanTitle && (
                                <span className="truncate text-xs font-medium text-slate-300">
                                  · {cleanTitle}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums">
                              <span className={`font-mono font-bold ${qColor}`}>
                                {ep.qualityLabel}
                              </span>
                              {ep.sizeLabel && (
                                <span className="text-slate-400">· {ep.sizeLabel}</span>
                              )}
                              <span className={`font-bold ${sourceBadgeClass}`}>
                                · {sourceBadge}
                              </span>
                              <span
                                className="w-full truncate font-semibold text-slate-200"
                                title={
                                  ep.audioLanguages.length > 0
                                    ? ep.audioLanguages.join(' + ')
                                    : ep.audioLabel
                                }
                              >
                                {ep.audioLanguages.length > 0 ? (
                                  <>
                                    {ep.audioLanguages.slice(0, 3).map((lang, idx) => (
                                      <span key={`${ep.id}_${lang}`}>
                                        {idx > 0 && ' + '}
                                        <span className={LANG_LABEL_COLORS[lang] || 'text-slate-200'}>
                                          {lang}
                                        </span>
                                      </span>
                                    ))}
                                    {ep.audioLanguages.length > 3 && (
                                      <span className="text-slate-400">
                                        {' '}
                                        +{ep.audioLanguages.length - 3} more
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  ep.audioLabel
                                )}
                              </span>
                            </div>
                          </div>

                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-600/20 text-rose-400 transition-colors group-hover:bg-rose-600 group-hover:text-white">
                            <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                          </div>
                        </button>

                        {onDownloadSeriesEpisode && (
                          <button
                            type="button"
                            onClick={() => onDownloadSeriesEpisode(ep)}
                            disabled={Boolean(downloadingStreamId)}
                            aria-label={`Download S${String(ep.season).padStart(2, '0')}E${epNumPadded}`}
                            title="Download episode"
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
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Movie Sources Header + Quality Filters */}
            <div className="space-y-3 border-b border-white/[0.08] px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-white sm:text-lg">
                    Playable Stream Sources{' '}
                    {!streamsLoading && `(${filteredStreams.length})`}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Click any source below for instant playback with Multi-Audio support
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleNonTamilStreams(!showNonTamilStreams)}
                    className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-xs font-semibold cursor-pointer ${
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
                    onClick={onRefreshStreams}
                    aria-label="Refresh streams"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-300 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`h-4 w-4 ${streamsLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isSeries && (
                  <button
                    type="button"
                    onClick={() => onToggleRawSourcesForSeries(false)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/15 px-3 text-xs font-bold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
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
                  ] as { id: DetailStreamFilter; label: string }[]
                ).map((chip) => {
                  const active = streamFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => onSelectStreamFilter(chip.id)}
                      className={`h-8 whitespace-nowrap rounded-full px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-slate-950'
                          : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sources List Grid */}
            <div className="p-5">
              {streamsLoading ? (
                <div className="space-y-3 py-4">
                  <div className="flex items-center gap-3 text-xs text-slate-300">
                    <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
                    Fetching direct links (Moviesda for Tamil Series, isaiDub for Dubbed &amp; Hollywood) and torrents...
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                    {[1, 2, 3, 4].map((k) => (
                      <div
                        key={k}
                        className="h-16 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.03]"
                      />
                    ))}
                  </div>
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
                      onClick={() => onToggleNonTamilStreams(true)}
                      className="rounded-full border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      Show All {totalStreamsBeforeFilter} Available Streams
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                  {filteredStreams.map((stream) => {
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
                        className="flex w-full items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#050608] px-3.5 py-3 transition-colors hover:border-rose-400/50 hover:bg-white/[0.05]"
                      >
                        <button
                          type="button"
                          onClick={() => onPlayStream(stream)}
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
                                  ? stream.sourceAddon.includes('Moviesda')
                                    ? 'Direct MP4 (Moviesda)'
                                    : stream.sourceAddon.includes('isaiDub')
                                    ? 'Direct MP4'
                                    : stream.isGoogleDrive
                                    ? 'GDrive (Auto-Unwrap)'
                                    : stream.isMultiHopAdLink
                                    ? 'Ad-Cross -> Direct'
                                    : 'Direct (Auto-Unwrap)'
                                  : `${stream.seeders} peers`}
                              </span>
                              <span className="text-rose-300">· {stream.providerName}</span>
                            </div>
                          </div>

                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-600/20 text-rose-400">
                            <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                          </div>
                        </button>

                        {isDirectDownloadable && (
                          <button
                            type="button"
                            onClick={() => onDownloadDirectStream(stream)}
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
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 1TamilMV Direct & Torrent Links Below (Always shown below Series episodes too) */}
      {isSeriesSheet && (
        <div
          data-testid="series-tamilmv-links-below"
          className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#080B12]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-3.5">
            <div>
              <h3 className="font-display text-sm font-bold text-white sm:text-base">
                1TamilMV Links{' '}
                {!streamsLoading && `(${tamilMvBelowStreams.length})`}
              </h3>
              <p className="text-[11px] text-slate-400">
                1TamilMV direct &amp; season pack links shown below primary episodes
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshStreams}
              aria-label="Refresh 1TamilMV links"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-[11px] font-semibold text-slate-300 hover:text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${streamsLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="p-5">
            {streamsLoading && tamilMvBelowStreams.length === 0 ? (
              <div className="flex items-center gap-2.5 py-4 text-xs text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-rose-400" />
                <span>Loading 1TamilMV links...</span>
              </div>
            ) : tamilMvBelowStreams.length === 0 ? (
              <p className="py-3 text-xs text-slate-400">
                No 1TamilMV pack links matched this series right now. Tap Direct / Sources above or Refresh.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {tamilMvBelowStreams.map((stream) => {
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
                      key={`tmv_below_${stream.id}`}
                      className="flex w-full items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#050608] px-3.5 py-3 transition-colors hover:border-rose-400/50 hover:bg-white/[0.05]"
                    >
                      <button
                        type="button"
                        onClick={() => onPlayStream(stream)}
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
                            <span className="font-semibold text-emerald-300">
                              {stream.audioLanguages.join(' + ') || stream.audioLabel}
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
                                  : 'Direct (Auto-Unwrap)'
                                : `${stream.seeders} peers`}
                            </span>
                            <span className="text-rose-300">· 1TamilMV</span>
                          </div>
                        </div>

                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-600/20 text-rose-400">
                          <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                        </div>
                      </button>

                      {isDirectDownloadable && (
                        <button
                          type="button"
                          onClick={() => onDownloadDirectStream(stream)}
                          disabled={Boolean(downloadingStreamId)}
                          aria-label={`Download ${stream.displayTitle}`}
                          title="Download 1TamilMV file"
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
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
