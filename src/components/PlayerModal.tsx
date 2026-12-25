import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioLines,
  Baby,
  Bookmark,
  Camera,
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Disc3,
  FastForward,
  FlipHorizontal2,
  Headphones,
  Heart,
  Languages,
  ListMusic,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Ratio,
  RefreshCw,
  Repeat,
  Repeat1,
  Rewind,
  RotateCcw,
  RotateCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sun,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import Hls from 'hls.js';
import * as dashjs from 'dashjs';
import { MusicNowPlayingStage } from './MusicNowPlayingStage';
import { UpNextQueuePanel } from './UpNextQueuePanel';
import { buildGeneratedTrackArtworkDataUrl } from '../utils/audioMetadata';
import { hexToBase64Url } from '../utils/liveTv';
import {
  captureAndroidEmbeddedVideoFrame,
  clearAndroidMediaPlayback,
  controlAndroidEmbeddedVideo,
  isEmbeddedAndroidVideoAvailable,
  isNativeAndroidAudioAvailable,
  isAndroidWebView,
  openInNativeAndroidPlayer,
  sendAndroidNativeAudioControl,
  setAndroidFullscreenUi,
  setAndroidScreenOrientation,
  startAndroidEmbeddedVideo,
  startAndroidNativeAudio,
  stopAndroidEmbeddedVideo,
  syncAndroidMediaPlayback,
  updateAndroidNativeAudioQueue,
  type AndroidEmbeddedVideoAudioTrack,
  type AndroidEmbeddedVideoStateSnapshot,
  type AndroidNativeAudioQueueItem,
} from '../utils/androidBridge';
import { resolveMusicTrackDisplay } from '../utils/musicStage';
import type { TranslationStrings } from '../i18n/translations';
import type {
  AspectMode,
  AtmosMode,
  AtmosOutputTarget,
  DecoderMode,
  ExternalAudioTrack,
  LockMode,
  MediaItem,
  PlayerSettings,
  RepeatMode,
  SoundAliveProfile,
  SubtitleCue,
} from '../types/media';
import {
  ATMOS_MODE_PRESETS,
  DEFAULT_SOUND_ALIVE_PROFILE,
  EQ_BANDS,
  EQ_BAND_FREQUENCIES,
  EQ_PRESETS,
  SPEED_STEPS,
  applyAtmosModePreset,
  applySoundAlivePreset,
  buildMediaSessionArtwork,
  canAttachWebAudioElementSource,
  clampResumePosition,
  clampVideoZoom,
  computeAtmosDspParameters,
  computeBrightnessBarPercent,
  computeBrightnessFromDrag,
  computeBufferedAheadPercent,
  computeEffectiveEqGains,
  computeHeadphoneDeepBassCurve,
  computePerceptualGain,
  computePerceptualMediaVolume,
  computeSeekFromDrag,
  computeVolumeBarPercent,
  computeVolumeFromDrag,
  createConcertHallImpulseData,
  createSilentWavDataUrl,
  createSpeakerVirtualBassCurve,
  createTubeWarmthCurve,
  cycleAspectMode,
  cycleDecoderMode,
  cycleVideoZoomPreset,
  diagnoseVideoPlaybackError,
  evaluateAbRepeat,
  resolveInitialResumeSec,
  resolveInitialVideoLoadStage,
  resolveNextLiveTvFallbackStage,
  resolveNextVideoFallbackStage,
  resolveTrackDisplayMeta,
  shouldKeepPlayingInBackground,
  shouldMinimizeOnBackExit,
  type VideoLoadStage,
  type VideoPlaybackDiagnostic,
} from '../utils/playerState';
import {
  findActiveCue,
  formatDuration,
  formatTimeDelta,
  parseSubtitles,
} from '../utils/subtitles';
import {
  analyzeByteFftToFourBands,
  computeAdaptiveSpectralAdjustments,
  createReverbImpulseResponse,
  createTubeModeCurve,
  dspStateFromSoundAlive,
  syncSoundAliveFromDspState,
  type DspEngineState,
} from '../utils/dspEngine';
import {
  DEFAULT_VIDEO_PICTURE_SETTINGS,
  VIDEO_COLOR_PRESETS,
  applyColorProfilePreset,
  buildVideoFilterCss,
  buildVideoTransformCss,
  computeTimelineMarkers,
  filterSubtitleTranscript,
  type VideoPictureSettings,
} from '../utils/cinemaStudio';
import {
  formatTransferSpeed,
  hasMetPrebufferTarget,
} from '../movies/moviePlaybackUtils';
import { TORRENT_ENGINE_CONFIG } from '../movies/torrentTrackersConfig';

const STORAGE_SOUND_ALIVE_KEY = 'mx_studio_soundalive_v1';

interface PlayerModalProps {
  item: MediaItem;
  settings: PlayerSettings;
  strings: TranslationStrings;
  minimized?: boolean;
  allMediaItems?: MediaItem[];
  queueIds?: string[];
  shuffleEnabled?: boolean;
  repeatMode?: RepeatMode;
  videoBgPlay?: boolean;
  onMinimizeChange?: (minimized: boolean) => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onToggleVideoBgPlay?: () => void;
  onPrevTrack?: (currentSec: number) => void;
  onNextTrack?: (currentSec: number, isAutoAdvance: boolean) => void;
  onPlayItemFromQueue?: (item: MediaItem) => void;
  onMoveQueueItem?: (fromIndex: number, toIndex: number) => void;
  onRemoveFromQueue?: (itemId: string) => void;
  onClearQueue?: () => void;
  onAddBookmark?: (itemId: string, timeSec: number, label: string) => void;
  onRemoveBookmark?: (itemId: string, bookmarkId: string) => void;
  onToggleFavorite?: (itemId: string) => void;
  onProgressUpdate?: (itemId: string, currentSec: number, durationSec?: number) => void;
  dspState?: DspEngineState;
  onDspStateChange?: (updater: (prev: DspEngineState) => DspEngineState) => void;
  onOpenAudioStudio?: () => void;
  onAnalyserReady?: (analyser: AnalyserNode | null) => void;
  activeAudioTrackIndex?: number;
  onSwitchBuiltInAudioTrack?: (trackIndex: number, label: string, currentSec: number) => void;
  movieSourceLabel?: string;
  movieSourceCount?: number;
  isSwitchingMovieSource?: boolean;
  activeTorrentInfoHash?: string;
  onSwitchMovieSource?: (autoFailover?: boolean) => Promise<boolean>;
  onSyncNativeTrack?: (
    trackId: string,
    positionSec: number,
    durationSec: number,
    isPlaying: boolean
  ) => void;
  registerExitHandler?: (handler: (() => void) | null) => void;
  onClose: (resumeSec: number, durationSec?: number) => void;
}

interface RippleSpark {
  id: number;
  x: number;
  y: number;
  color: string;
}

type DrawerTab = 'none' | 'subtitles' | 'audio' | 'languages' | 'bookmarks' | 'queue' | 'picture';
type EqTenBand = [number, number, number, number, number, number, number, number, number, number];
type SubtitleColor = 'white' | 'yellow' | 'cyan';

export function PlayerModal({
  item,
  settings,
  strings,
  minimized = false,
  allMediaItems = [],
  queueIds = [],
  shuffleEnabled = false,
  repeatMode = 'off',
  videoBgPlay = false,
  onMinimizeChange,
  onToggleShuffle,
  onCycleRepeat,
  onToggleVideoBgPlay,
  onPrevTrack,
  onNextTrack,
  onPlayItemFromQueue,
  onMoveQueueItem,
  onRemoveFromQueue,
  onClearQueue,
  onAddBookmark,
  onRemoveBookmark,
  onToggleFavorite,
  onProgressUpdate,
  dspState,
  onDspStateChange,
  onOpenAudioStudio,
  onAnalyserReady,
  activeAudioTrackIndex,
  onSwitchBuiltInAudioTrack,
  movieSourceLabel,
  movieSourceCount,
  isSwitchingMovieSource = false,
  activeTorrentInfoHash,
  onSwitchMovieSource,
  onSyncNativeTrack,
  registerExitHandler,
  onClose,
}: PlayerModalProps) {
  const modalContainerRef = useRef<HTMLDivElement | null>(null);
  const manualOrientationRef = useRef<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const externalAudioRef = useRef<HTMLAudioElement | null>(null);
  const keepAliveAudioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const audioTrackInputRef = useRef<HTMLInputElement | null>(null);

  // Web Audio API refs for Dolby Atmos + Samsung Music SoundAlive Mastering Chain + Analyser
  const audioCtxRef = useRef<AudioContext | null>(null);
  const preMixBusRef = useRef<GainNode | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const inputAnalyserBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const adaptiveBassRef = useRef<BiquadFilterNode | null>(null);
  const adaptiveMudRef = useRef<BiquadFilterNode | null>(null);
  const adaptiveVocalRef = useRef<BiquadFilterNode | null>(null);
  const adaptiveAirRef = useRef<BiquadFilterNode | null>(null);
  const subRumbleFilterRef = useRef<BiquadFilterNode | null>(null);
  const subShelfFilterRef = useRef<BiquadFilterNode | null>(null);
  const subBodyFilterRef = useRef<BiquadFilterNode | null>(null);
  const mudTrimFilterRef = useRef<BiquadFilterNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const tubeShaperRef = useRef<WaveShaperNode | null>(null);
  // Dolby Atmos Spatial Matrix (LR4 100Hz Theater Sub + Mid/Side Instrument Clarity + HRTF Crossfeed + Dipole)
  const lfeSubShelfRef = useRef<BiquadFilterNode | null>(null);
  const sepPocketFilterRef = useRef<BiquadFilterNode | null>(null);
  const atmosMidGainRef = useRef<GainNode | null>(null);
  const atmosSideGainRef = useRef<GainNode | null>(null);
  const sideClarityShelfRef = useRef<BiquadFilterNode | null>(null);
  const atmosHrtfShadowLRef = useRef<BiquadFilterNode | null>(null);
  const atmosHrtfShadowRRef = useRef<BiquadFilterNode | null>(null);
  const atmosHrtfGainLRef = useRef<GainNode | null>(null);
  const atmosHrtfGainRRef = useRef<GainNode | null>(null);
  const atmosXtalkGainLRef = useRef<GainNode | null>(null);
  const atmosXtalkGainRRef = useRef<GainNode | null>(null);
  const atmosHeightShelfRef = useRef<BiquadFilterNode | null>(null);
  const atmosAirShelfRef = useRef<BiquadFilterNode | null>(null);
  const atmosDialogPeakRef = useRef<BiquadFilterNode | null>(null);
  // Dolby Atmos Speaker Psychoacoustic Missing-Fundamental Virtual Bass
  const atmosVbShaperRef = useRef<WaveShaperNode | null>(null);
  const atmosVbGainRef = useRef<GainNode | null>(null);
  // Dolby Atmos Intelligent Volume Leveler + SoundAlive Reverb/Stereo + Smart Limiter
  const atmosLevelerRef = useRef<DynamicsCompressorNode | null>(null);
  const atmosLevelerMakeupRef = useRef<GainNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const hallConvolverRef = useRef<ConvolverNode | null>(null);
  const hallWetGainRef = useRef<GainNode | null>(null);
  const wideDelayRef = useRef<DelayNode | null>(null);
  const wideWetGainRef = useRef<GainNode | null>(null);
  const lpfFilterRef = useRef<BiquadFilterNode | null>(null);
  const hearingLeftFiltersRef = useRef<BiquadFilterNode[]>([]);
  const hearingRightFiltersRef = useRef<BiquadFilterNode[]>([]);
  const reverbSigRef = useRef<string>('');
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const mediaSourceConnectedRef = useRef(false);
  const extAudioSourceConnectedRef = useRef(false);

  const isRealMediaElement = Boolean(item.sourceUrl);
  const useNativeAndroidAudio = useMemo(
    () =>
      isNativeAndroidAudioAvailable() &&
      item.kind === 'audio' &&
      Boolean(item.sourceUrl) &&
      !item.sourceUrl!.startsWith('blob:') &&
      !item.sourceUrl!.startsWith('data:'),
    [item.kind, item.sourceUrl]
  );
  const useNativeAndroidVideo = useMemo(
    () =>
      isEmbeddedAndroidVideoAvailable() &&
      settings.movieNativePlayerDefault !== true &&
      item.kind === 'video' &&
      Boolean(item.sourceUrl) &&
      !item.sourceUrl!.startsWith('blob:') &&
      !item.sourceUrl!.startsWith('data:'),
    [item.kind, item.sourceUrl, settings.movieNativePlayerDefault]
  );
  const resolvePreferredInitialStage = (targetItem: MediaItem): VideoLoadStage => {
    const baseStage = resolveInitialVideoLoadStage(targetItem.sourceUrl);
    if (
      targetItem.isLiveStream &&
      targetItem.sourceUrl &&
      /^https?:\/\//i.test(targetItem.sourceUrl.trim()) &&
      (targetItem.streamReferer ||
        targetItem.streamUserAgent ||
        targetItem.streamCookie ||
        targetItem.streamOrigin ||
        targetItem.streamClearKey ||
        targetItem.sourceUrl.trim().toLowerCase().startsWith('http://'))
    ) {
      return 'proxy';
    }
    return baseStage;
  };
  const [probedLiveFormat, setProbedLiveFormat] = useState<'hls' | 'dash' | 'native' | 'remux' | null>(null);
  const [liveProbeHttpStatus, setLiveProbeHttpStatus] = useState<number | null>(null);

  const hasExplicitLiveManifestExt = useMemo(() => {
    const raw = (item.sourceUrl || '').toLowerCase();
    return (
      item.codec === 'HLS LIVE' ||
      item.codec === 'DASH LIVE' ||
      raw.includes('.m3u8') ||
      raw.includes('.m3u') ||
      raw.includes('.mpd') ||
      /format=(?:m3u8|mpd)/i.test(raw)
    );
  }, [item.sourceUrl, item.codec]);

  const needsLiveFormatProbe = Boolean(
    !useNativeAndroidVideo &&
      item.isLiveStream &&
      item.sourceUrl &&
      /^https?:\/\//i.test(item.sourceUrl) &&
      !hasExplicitLiveManifestExt &&
      probedLiveFormat === null &&
      liveProbeHttpStatus === null
  );

  const silentWavUrl = useMemo(() => createSilentWavDataUrl(0.5), []);
  const [decoderMode, setDecoderMode] = useState<DecoderMode>(settings.defaultDecoder);
  const [videoLoadStage, setVideoLoadStage] = useState<VideoLoadStage>(() =>
    resolvePreferredInitialStage(item)
  );
  const [videoRetryNonce, setVideoRetryNonce] = useState(0);
  const [videoPlaybackError, setVideoPlaybackError] = useState<VideoPlaybackDiagnostic | null>(null);
  const [isMovieBuffering, setIsMovieBuffering] = useState(false);
  const [prebufferAheadSec, setPrebufferAheadSec] = useState(0);
  const [torrentTelemetry, setTorrentTelemetry] = useState<{
    peers: number;
    downloadSpeedBytesPerSec: number;
  } | null>(null);

  const midPlaybackRecoveryRef = useRef<{ key: string; count: number }>({ key: '', count: 0 });
  const handledRetryNonceRef = useRef<number>(0);

  useEffect(() => {
    setProbedLiveFormat(null);
    setLiveProbeHttpStatus(null);
    setVideoLoadStage(resolvePreferredInitialStage(item));
    setVideoPlaybackError(null);
    midPlaybackRecoveryRef.current = { key: `${item.id}|${item.sourceUrl || ''}`, count: 0 };
    pendingResumeSeekRef.current =
      typeof item.forceResumeSec === 'number' && item.forceResumeSec > 0
        ? item.forceResumeSec
        : item.resumeSec > 0
          ? resolveInitialResumeSec(item.resumeSec, item.durationSec, settings.resumePlayback)
          : null;
    // Reset per-song adaptive spectral gains cleanly on every track change
    try {
      const ctx = audioCtxRef.current;
      const now = ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      adaptiveBassRef.current?.gain.setTargetAtTime(0, now, 0.08);
      adaptiveMudRef.current?.gain.setTargetAtTime(0, now, 0.08);
      adaptiveVocalRef.current?.gain.setTargetAtTime(0, now, 0.08);
      adaptiveAirRef.current?.gain.setTargetAtTime(0, now, 0.08);
    } catch {
      // Ignore closed AudioContext state
    }
  }, [item.id, item.sourceUrl, item.isLiveStream, item.streamReferer, item.streamUserAgent, item.streamCookie, item.streamOrigin]);

  const nativeOffloadedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isAndroidWebView()) return;
    if (settings.movieNativePlayerDefault !== true) return;
    if (item.kind !== 'video' || !item.sourceUrl || item.sourceUrl.startsWith('blob:')) return;
    const key = `${item.id}|${item.sourceUrl || ''}`;
    if (nativeOffloadedIdRef.current === key) return;
    nativeOffloadedIdRef.current = key;
    if (
      openInNativeAndroidPlayer(item, {
        audioTrackIndex: activeAudioTrackIndex,
        backgroundPlay: videoBgPlay,
      })
    ) {
      onCloseRef.current(item.resumeSec, item.durationSec);
    }
  }, [item, activeAudioTrackIndex, settings.movieNativePlayerDefault, videoBgPlay]);

  // Probe extensionless / unknown-container Live TV URLs so HLS/DASH/TS streams route to the right engine immediately
  useEffect(() => {
    if (!needsLiveFormatProbe || !item.sourceUrl) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const params = new URLSearchParams({ url: item.sourceUrl });
    if (item.streamReferer) params.set('referer', item.streamReferer);
    if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
    if (item.streamCookie) params.set('cookie', item.streamCookie);
    if (item.streamOrigin) params.set('origin', item.streamOrigin);

    fetch(`/api/live-tv/probe?${params.toString()}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((data: { ok?: boolean; format?: 'hls' | 'dash' | 'native' | 'remux'; status?: number }) => {
        if (cancelled) return;
        if (data.ok && data.format) {
          setProbedLiveFormat(data.format);
          if (data.format === 'remux') {
            setVideoLoadStage('remux');
          }
        } else {
          const status = typeof data.status === 'number' ? data.status : undefined;
          if (status) setLiveProbeHttpStatus(status);
          setProbedLiveFormat('remux');
          if (
            status === 401 ||
            status === 403 ||
            status === 404 ||
            status === 410 ||
            status === 415 ||
            status === 429 ||
            status === 451 ||
            (typeof status === 'number' && status >= 500)
          ) {
            setVideoPlaybackError(
              diagnoseVideoPlaybackError({
                mediaErrorCode: 2,
                filename: item.filename || item.title,
                sourceUrl: item.sourceUrl,
                isLiveStream: true,
                httpStatus: status,
                isAndroid: isAndroidWebView(),
              })
            );
          } else {
            setVideoLoadStage('remux');
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProbedLiveFormat('remux');
          setVideoLoadStage('remux');
        }
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [needsLiveFormatProbe, item.sourceUrl, item.streamReferer, item.streamUserAgent, item.streamCookie, item.streamOrigin, item.filename, item.title]);

  const effectiveVideoSrc = useMemo(() => {
    if ((!item.sourceUrl && !item.filePath) || needsLiveFormatProbe) return undefined;
    const runningOnAndroid = isAndroidWebView();
    if (!runningOnAndroid && videoLoadStage === 'remux' && item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)) {
      const params = new URLSearchParams({ url: item.sourceUrl });
      if (item.streamReferer) params.set('referer', item.streamReferer);
      if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
      if (item.streamCookie) params.set('cookie', item.streamCookie);
      if (item.streamOrigin) params.set('origin', item.streamOrigin);
      return `/api/live-remux?${params.toString()}`;
    }
    if (!runningOnAndroid && (videoLoadStage === 'sw-remux' || decoderMode === 'SW')) {
      // 1. Movie Torrent Stream
      if (item.sourceUrl && item.sourceUrl.includes('/api/movies/torrent-stream/')) {
        const hashMatch = item.sourceUrl.match(/\/api\/movies\/torrent-stream\/([a-f0-9]+)/i);
        if (hashMatch) {
          const infoHash = hashMatch[1];
          const queryParams = item.sourceUrl.includes('?') ? item.sourceUrl.split('?')[1] : '';
          const sp = new URLSearchParams(queryParams);
          const fileIdxParam = sp.get('fileIdx') ? `&fileIdx=${sp.get('fileIdx')}` : '';
          return `/api/movies/torrent-remux/${infoHash}?forceTranscode=1${fileIdxParam}`;
        }
      }
      // 2. Movie Direct Stream
      if (item.sourceUrl && item.sourceUrl.includes('/api/movies/direct-stream/')) {
        const base = item.sourceUrl.split('?')[0];
        return `${base}?remux=1&forceTranscode=1`;
      }
      // 3. Desktop local file with host filesystem path
      if (item.filePath) {
        return `/api/video-remux?path=${encodeURIComponent(item.filePath)}&forceTranscode=1`;
      }
      // 4. External HTTP/HTTPS video URL
      if (item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)) {
        const params = new URLSearchParams({ url: item.sourceUrl, forceTranscode: '1' });
        if (item.streamReferer) params.set('referer', item.streamReferer);
        if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
        return `/api/video-remux?${params.toString()}`;
      }
    }
    if (videoLoadStage === 'proxy' && item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)) {
      const params = new URLSearchParams({ url: item.sourceUrl });
      if (item.streamReferer) params.set('referer', item.streamReferer);
      if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
      if (item.streamCookie) params.set('cookie', item.streamCookie);
      if (item.streamOrigin) params.set('origin', item.streamOrigin);
      if (item.streamClearKey) params.set('clearkey', '1');
      return `/api/proxy-stream?${params.toString()}`;
    }
    return item.sourceUrl;
  }, [
    item.sourceUrl,
    item.filePath,
    item.streamReferer,
    item.streamUserAgent,
    item.streamCookie,
    item.streamOrigin,
    videoLoadStage,
    decoderMode,
    needsLiveFormatProbe,
  ]);

  const isDashSource = useMemo(() => {
    if (!effectiveVideoSrc || videoLoadStage === 'remux' || videoLoadStage === 'sw-remux' || decoderMode === 'SW') {
      return false;
    }
    if (probedLiveFormat === 'dash') return true;
    const rawLower = (item.sourceUrl || '').toLowerCase();
    return (
      item.codec === 'DASH LIVE' ||
      rawLower.includes('.mpd') ||
      /format=mpd/i.test(rawLower) ||
      effectiveVideoSrc.toLowerCase().includes('.mpd')
    );
  }, [effectiveVideoSrc, item.sourceUrl, item.codec, videoLoadStage, decoderMode, probedLiveFormat]);

  const isHlsSource = useMemo(() => {
    if (
      !effectiveVideoSrc ||
      videoLoadStage === 'remux' ||
      videoLoadStage === 'sw-remux' ||
      decoderMode === 'SW' ||
      isDashSource
    ) {
      return false;
    }
    if (probedLiveFormat === 'hls') return true;
    const rawLower = (item.sourceUrl || '').toLowerCase();
    return (
      item.codec === 'HLS LIVE' ||
      rawLower.includes('.m3u8') ||
      rawLower.includes('.m3u') ||
      /format=m3u8/i.test(rawLower) ||
      effectiveVideoSrc.toLowerCase().includes('.m3u8')
    );
  }, [effectiveVideoSrc, item.sourceUrl, item.codec, videoLoadStage, decoderMode, isDashSource, probedLiveFormat]);

  const useHlsJs = Boolean(!useNativeAndroidVideo && isRealMediaElement && isHlsSource && Hls.isSupported());
  const useDashJs = Boolean(
    !useNativeAndroidVideo &&
      isRealMediaElement &&
      isDashSource &&
      typeof window !== 'undefined' &&
      'MediaSource' in window
  );

  const effectiveCrossOrigin: 'anonymous' | undefined =
    videoLoadStage === 'direct-cors' ||
    videoLoadStage === 'proxy' ||
    videoLoadStage === 'remux' ||
    videoLoadStage === 'sw-remux'
      ? 'anonymous'
      : undefined;

  const initialResume = resolveInitialResumeSec(
    item.resumeSec,
    item.durationSec,
    settings.resumePlayback
  );

  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTimeSec, setCurrentTimeSec] = useState(initialResume);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [videoScrubSec, setVideoScrubSec] = useState<number | null>(null);
  const demoTimeRef = useRef<number>(initialResume);
  const currentTimeRef = useRef<number>(initialResume);
  const pendingResumeSeekRef = useRef<number | null>(initialResume > 0 ? initialResume : null);
  const lastUiSyncRef = useRef<number>(0);
  const lastSyncedVideoSecRef = useRef<number>(-1);
  const lastSavedProgressAtRef = useRef<number>(0);
  const [durationSec, setDurationSec] = useState(Math.max(1, item.durationSec));
  const durationRef = useRef<number>(Math.max(1, item.durationSec));
  const isPlayingRef = useRef<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [videoZoom, setVideoZoom] = useState<number>(1.0);
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const [androidOrientationMode, setAndroidOrientationMode] = useState<'sensor' | 'landscape' | 'portrait'>('sensor');
  const [brightness, setBrightness] = useState(1.0);
  const [pictureSettings, setPictureSettings] = useState<VideoPictureSettings>(
    DEFAULT_VIDEO_PICTURE_SETTINGS
  );
  const [subtitleTranscriptQuery, setSubtitleTranscriptQuery] = useState('');
  const [liveAnalyserNode, setLiveAnalyserNode] = useState<AnalyserNode | null>(null);
  const [volumePercent, setVolumePercent] = useState(100);
  const [isMuted, setIsMuted] = useState(false);

  const [lockMode, setLockMode] = useState<LockMode>('none');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [moreControlsOpen, setMoreControlsOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>('none');

  const trackMeta = useMemo(() => resolveTrackDisplayMeta(item), [item]);
  const musicDisplay = useMemo(
    () => (item.kind === 'audio' ? resolveMusicTrackDisplay(item) : null),
    [item]
  );
  const effectiveAudioArtwork = useMemo(() => {
    if (item.thumbnailUrl) return item.thumbnailUrl;
    if (item.kind !== 'audio') return undefined;
    return buildGeneratedTrackArtworkDataUrl(
      musicDisplay?.title || trackMeta.primaryTitle,
      musicDisplay?.artist || musicDisplay?.subtitle,
      item.id || item.title
    );
  }, [item.thumbnailUrl, item.kind, item.id, item.title, musicDisplay, trackMeta.primaryTitle]);
  const backgroundPlayAllowed = shouldKeepPlayingInBackground(item.kind, videoBgPlay);
  const isFloatingPipVideo = minimized && item.kind === 'video' && !videoBgPlay;
  const minimizeOnBackExit = shouldMinimizeOnBackExit(item.kind, videoBgPlay, isPlaying);

  // Multi-Language & External Dubbed Audio Tracks state
  const [nativeAudioTracks, setNativeAudioTracks] = useState<AndroidEmbeddedVideoAudioTrack[]>([]);
  const [nativeSubtitleCueText, setNativeSubtitleCueText] = useState<string>('');
  const builtInTracks: ExternalAudioTrack[] = useMemo(() => {
    if (useNativeAndroidVideo && nativeAudioTracks.length > 0) {
      return nativeAudioTracks.map((t) => ({
        id: `builtin-${t.index}`,
        label: t.label,
        language: t.language || 'Default',
        codec: t.codec || item.codec,
        url: '',
        isExternalFile: false,
      }));
    }
    return item.audioTracks.map((label, idx) => ({
      id: `builtin-${idx}`,
      label,
      language: label.split(' ')[0] || 'Default',
      codec: item.codec,
      url: '',
      isExternalFile: false,
    }));
  }, [useNativeAndroidVideo, nativeAudioTracks, item.audioTracks, item.codec]);

  const [customAudioTracks, setCustomAudioTracks] = useState<ExternalAudioTrack[]>([]);
  const allAudioTracks = useMemo(
    () => [...builtInTracks, ...customAudioTracks],
    [builtInTracks, customAudioTracks]
  );

  const preferredTrackId = useMemo(() => {
    if (typeof activeAudioTrackIndex === 'number' && activeAudioTrackIndex >= 0) {
      return `builtin-${activeAudioTrackIndex}`;
    }
    const match = builtInTracks.find((t) =>
      t.label.toLowerCase().includes(settings.preferredAudioLanguage.toLowerCase())
    );
    return match?.id ?? builtInTracks[0]?.id ?? 'builtin-0';
  }, [builtInTracks, settings.preferredAudioLanguage, activeAudioTrackIndex]);

  const [activeAudioTrackId, setActiveAudioTrackId] = useState<string>(preferredTrackId);
  const [audioSyncOffsetMs, setAudioSyncOffsetMs] = useState(0);

  useEffect(() => {
    if (typeof activeAudioTrackIndex === 'number' && activeAudioTrackIndex >= 0) {
      setActiveAudioTrackId(`builtin-${activeAudioTrackIndex}`);
    } else {
      setActiveAudioTrackId(preferredTrackId);
    }
  }, [activeAudioTrackIndex, preferredTrackId, item.id]);

  const selectedAudioTrack = useMemo(
    () => allAudioTracks.find((t) => t.id === activeAudioTrackId) ?? allAudioTracks[0],
    [allAudioTracks, activeAudioTrackId]
  );
  const usingExternalAudioFile = Boolean(selectedAudioTrack?.isExternalFile && selectedAudioTrack.url);

  // Subtitles state (supports embedded video.textTracks + bundled sidecar .srt/.vtt + manual upload)
  const availableSubtitleTracks = item.subtitleTracks ?? [];
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(item.defaultSubtitles.length > 0);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>(item.defaultSubtitles);
  const [subtitleLabel, setSubtitleLabel] = useState(
    availableSubtitleTracks[0]?.label ??
      (item.defaultSubtitles.length > 0 ? 'English' : 'None loaded')
  );
  const [embeddedSubtitleTracks, setEmbeddedSubtitleTracks] = useState<
    { index: number; label: string; lang: string }[]
  >([]);
  const [activeEmbeddedSubIdx, setActiveEmbeddedSubIdx] = useState<number | null>(null);
  const [subtitleOffsetMs, setSubtitleOffsetMs] = useState(0);
  const [subtitleSize, setSubtitleSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [subtitleColor, setSubtitleColor] = useState<SubtitleColor>('white');

  // Reset subtitle & native audio tracks when media item changes
  useEffect(() => {
    const nextTracks = item.subtitleTracks ?? [];
    setNativeAudioTracks([]);
    setNativeSubtitleCueText('');
    setSubtitleCues(item.defaultSubtitles);
    setSubtitleLabel(
      nextTracks[0]?.label ?? (item.defaultSubtitles.length > 0 ? 'English' : 'None loaded')
    );
    setSubtitlesEnabled(item.defaultSubtitles.length > 0);
    setActiveEmbeddedSubIdx(null);
    setEmbeddedSubtitleTracks([]);
  }, [item.id, item.defaultSubtitles, item.subtitleTracks]);

  // Discover built-in / embedded subtitle tracks that come inside the video file (<video>.textTracks)
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || item.kind !== 'video') return;

    const refreshEmbeddedTracks = () => {
      const list: { index: number; label: string; lang: string }[] = [];
      const tracks = videoEl.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        if (t.kind === 'subtitles' || t.kind === 'captions' || !t.kind) {
          const langCode = t.language ? t.language.toUpperCase() : `TRK ${i + 1}`;
          list.push({
            index: i,
            label: t.label || `Embedded (${langCode})`,
            lang: t.language || `track-${i}`,
          });
        }
      }
      setEmbeddedSubtitleTracks(list);
      if (list.length > 0 && item.defaultSubtitles.length === 0) {
        setActiveEmbeddedSubIdx((prev) => (prev === null ? list[0].index : prev));
        setSubtitleLabel((prev) => (prev === 'None loaded' ? list[0].label : prev));
        setSubtitlesEnabled(true);
      }
    };

    refreshEmbeddedTracks();
    videoEl.addEventListener('loadedmetadata', refreshEmbeddedTracks);
    videoEl.textTracks.addEventListener?.('addtrack', refreshEmbeddedTracks);
    videoEl.textTracks.addEventListener?.('removetrack', refreshEmbeddedTracks);
    return () => {
      videoEl.removeEventListener('loadedmetadata', refreshEmbeddedTracks);
      videoEl.textTracks.removeEventListener?.('addtrack', refreshEmbeddedTracks);
      videoEl.textTracks.removeEventListener?.('removetrack', refreshEmbeddedTracks);
    };
  }, [item.id, item.kind, item.defaultSubtitles.length]);

  // Sync subtitlesEnabled ON/OFF cleanly to native embedded <video>.textTracks or native Android ExoPlayer
  useEffect(() => {
    if (useNativeAndroidVideo) {
      const targetIdx =
        subtitlesEnabled && activeEmbeddedSubIdx !== null && subtitleCues.length === 0
          ? activeEmbeddedSubIdx
          : -1;
      controlAndroidEmbeddedVideo('subtitleTrack', { index: targetIdx });
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl || item.kind !== 'video') return;
    const tracks = videoEl.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const shouldShow =
        subtitlesEnabled && activeEmbeddedSubIdx !== null && i === activeEmbeddedSubIdx;
      tracks[i].mode = shouldShow ? 'showing' : 'disabled';
    }
  }, [useNativeAndroidVideo, subtitlesEnabled, activeEmbeddedSubIdx, embeddedSubtitleTracks, subtitleCues.length, item.kind]);

  // Samsung Music SoundAlive DSP Profile, 10-Band EQ, A-B Repeat, Sleep Timer
  const [soundAlive, setSoundAlive] = useState<SoundAliveProfile>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_SOUND_ALIVE_KEY) || 'null');
      if (raw && Array.isArray(raw.eqGains) && raw.eqGains.length === 10) {
        return { ...DEFAULT_SOUND_ALIVE_PROFILE, ...raw };
      }
    } catch {
      // Ignore invalid persisted SoundAlive config
    }
    return DEFAULT_SOUND_ALIVE_PROFILE;
  });
  const [detectedAtmosOutput, setDetectedAtmosOutput] = useState<'headphones' | 'speakers'>('headphones');
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    const inspectDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outputs = devices.filter((d) => d.kind === 'audiooutput');
        if (!active || outputs.length === 0) return;
        const labels = outputs.map((d) => d.label.toLowerCase()).join(' ');
        if (/headphone|earphone|airpod|buds|headset|bluetooth|usb audio/.test(labels)) {
          setDetectedAtmosOutput('headphones');
        } else if (/speaker|built-in|internal|hdmi/.test(labels)) {
          setDetectedAtmosOutput('speakers');
        }
      } catch {
        // Permission-gated labels stay on safe default
      }
    };
    void inspectDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', inspectDevices);
    return () => {
      active = false;
      navigator.mediaDevices.removeEventListener?.('devicechange', inspectDevices);
    };
  }, []);

  const atmosDsp = useMemo(
    () => computeAtmosDspParameters(soundAlive, detectedAtmosOutput),
    [soundAlive, detectedAtmosOutput]
  );

  const selectedPresetId = soundAlive.presetId;
  const eqGains = soundAlive.eqGains;
  const effectiveEqGains = useMemo(
    () =>
      computeEffectiveEqGains(
        soundAlive.eqGains,
        soundAlive.bassBoost,
        soundAlive.clarity,
        soundAlive.deepBass
      ),
    [soundAlive.eqGains, soundAlive.bassBoost, soundAlive.clarity, soundAlive.deepBass]
  );

  const lastSyncedSoundAliveSigRef = useRef<string>(JSON.stringify(soundAlive));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SOUND_ALIVE_KEY, JSON.stringify(soundAlive));
    } catch {
      // Ignore storage quota errors
    }
    if (onDspStateChange) {
      const sig = JSON.stringify(soundAlive);
      if (sig !== lastSyncedSoundAliveSigRef.current) {
        lastSyncedSoundAliveSigRef.current = sig;
        onDspStateChange((prev) => dspStateFromSoundAlive(soundAlive, prev));
      }
    }
  }, [soundAlive, onDspStateChange]);

  useEffect(() => {
    if (!dspState) return;
    setSoundAlive((prev) => {
      const mapped = syncSoundAliveFromDspState(dspState, prev);
      const nextSig = JSON.stringify(mapped);
      if (nextSig === lastSyncedSoundAliveSigRef.current) {
        return prev;
      }
      lastSyncedSoundAliveSigRef.current = nextSig;
      return mapped;
    });
  }, [dspState]);

  const [pointASec, setPointASec] = useState<number | null>(null);
  const [pointBSec, setPointBSec] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [bookmarkLabelInput, setBookmarkLabelInput] = useState('');

  const itemBookmarks = useMemo(
    () => [...(item.bookmarks ?? [])].sort((a, b) => a.timeSec - b.timeSec),
    [item.bookmarks]
  );

  const queueItems = useMemo(() => {
    const byId = new Map(allMediaItems.map((m) => [m.id, m]));
    return queueIds
      .map((id) => byId.get(id))
      .filter((entry): entry is MediaItem => Boolean(entry));
  }, [allMediaItems, queueIds]);

  // Gesture HUD & Kids Lock ripples
  const [gestureHud, setGestureHud] = useState<{
    label: string;
    value: string;
    side?: 'left' | 'right' | 'center';
    percent?: number;
  } | null>(null);
  const [kidsRipples, setKidsRipples] = useState<RippleSpark[]>([]);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  // Drag & Pinch-to-Zoom tracking
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    mode: 'undecided' | 'brightness' | 'volume' | 'seek';
    startBrightness: number;
    startVolume: number;
    startTimeSec: number;
    moved: boolean;
  } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchSessionRef = useRef<{ startDist: number; startZoom: number } | null>(null);
  const hudTimeoutRef = useRef<number | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  const trackEndedRef = useRef<() => void>(() => {});
  const pointARef = useRef<number | null>(pointASec);
  const pointBRef = useRef<number | null>(pointBSec);
  const onProgressUpdateRef = useRef(onProgressUpdate);
  const onPrevTrackRef = useRef(onPrevTrack);
  const onNextTrackRef = useRef(onNextTrack);
  const onCloseRef = useRef(onClose);
  const onAnalyserReadyRef = useRef(onAnalyserReady);
  const customAudioTracksRef = useRef(customAudioTracks);
  const usingExternalAudioFileRef = useRef(usingExternalAudioFile);
  const audioSyncOffsetMsRef = useRef(audioSyncOffsetMs);
  const activeDrawerRef = useRef(activeDrawer);
  const onSwitchMovieSourceRef = useRef(onSwitchMovieSource);
  const onSyncNativeTrackRef = useRef(onSyncNativeTrack);
  const endedFiredForTrackIdRef = useRef<string | null>(null);

  pointARef.current = pointASec;
  pointBRef.current = pointBSec;
  onProgressUpdateRef.current = onProgressUpdate;
  onPrevTrackRef.current = onPrevTrack;
  onNextTrackRef.current = onNextTrack;
  onCloseRef.current = onClose;
  onAnalyserReadyRef.current = onAnalyserReady;
  customAudioTracksRef.current = customAudioTracks;
  usingExternalAudioFileRef.current = usingExternalAudioFile;
  audioSyncOffsetMsRef.current = audioSyncOffsetMs;
  activeDrawerRef.current = activeDrawer;
  onSwitchMovieSourceRef.current = onSwitchMovieSource;
  onSyncNativeTrackRef.current = onSyncNativeTrack;
  isPlayingRef.current = isPlaying;
  currentTimeRef.current = currentTimeSec;
  durationRef.current = durationSec;

  const showTempHud = (
    label: string,
    value: string,
    side: 'left' | 'right' | 'center' = 'center',
    percent?: number
  ) => {
    setGestureHud({ label, value, side, percent });
    if (hudTimeoutRef.current) {
      window.clearTimeout(hudTimeoutRef.current);
    }
    hudTimeoutRef.current = window.setTimeout(() => {
      setGestureHud(null);
    }, 950);
  };

  const showNotice = (msg: string) => {
    setNoticeBanner(msg);
    if (noticeTimeoutRef.current) {
      window.clearTimeout(noticeTimeoutRef.current);
    }
    noticeTimeoutRef.current = window.setTimeout(() => {
      setNoticeBanner(null);
      noticeTimeoutRef.current = null;
    }, 2800);
  };

  // Initialize Dolby Atmos + Samsung Music SoundAlive Web Audio Mastering Pipeline
  const ensureAudioGraph = () => {
    if (useNativeAndroidAudio || useNativeAndroidVideo) return;
    const videoEl = videoRef.current;
    const extEl = externalAudioRef.current;
    if (!videoEl && !extEl) return;

    try {
      let ctx = audioCtxRef.current;
      if (!ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
        audioCtxRef.current = ctx;

        const preMix = ctx.createGain();
        preMix.gain.value = 1;
        preMixBusRef.current = preMix;

        // 1. Sub-rumble / Speaker excursion protection high-pass filter (18Hz Headphones / 38Hz Speakers)
        const subFilter = ctx.createBiquadFilter();
        subFilter.type = 'highpass';
        subFilter.frequency.value = atmosDsp.highPassHz;
        subFilter.Q.value = 0.707;
        subRumbleFilterRef.current = subFilter;
        preMix.connect(subFilter);

        // 1a. Real-Time Per-Song Adaptive Spectral Analyzer + 4-Band Dynamic Contour (Pre-EQ)
        const inputAnalyser = ctx.createAnalyser();
        inputAnalyser.fftSize = 1024;
        inputAnalyser.smoothingTimeConstant = 0.86;
        inputAnalyserRef.current = inputAnalyser;
        inputAnalyserBinsRef.current = new Uint8Array(inputAnalyser.frequencyBinCount);
        subFilter.connect(inputAnalyser);

        const adaptiveBass = ctx.createBiquadFilter();
        adaptiveBass.type = 'lowshelf';
        adaptiveBass.frequency.value = 68;
        adaptiveBass.Q.value = 0.62;
        adaptiveBass.gain.value = 0;
        adaptiveBassRef.current = adaptiveBass;

        const adaptiveMud = ctx.createBiquadFilter();
        adaptiveMud.type = 'peaking';
        adaptiveMud.frequency.value = 250;
        adaptiveMud.Q.value = 1.15;
        adaptiveMud.gain.value = 0;
        adaptiveMudRef.current = adaptiveMud;

        const adaptiveVocal = ctx.createBiquadFilter();
        adaptiveVocal.type = 'peaking';
        adaptiveVocal.frequency.value = 2500;
        adaptiveVocal.Q.value = 1.1;
        adaptiveVocal.gain.value = 0;
        adaptiveVocalRef.current = adaptiveVocal;

        const adaptiveAir = ctx.createBiquadFilter();
        adaptiveAir.type = 'highshelf';
        adaptiveAir.frequency.value = 9200;
        adaptiveAir.Q.value = 0.72;
        adaptiveAir.gain.value = 0;
        adaptiveAirRef.current = adaptiveAir;

        inputAnalyser.connect(adaptiveBass);
        adaptiveBass.connect(adaptiveMud);
        adaptiveMud.connect(adaptiveVocal);
        adaptiveVocal.connect(adaptiveAir);

        // 1b. Open, Rich Deep Bass / Atmos Sub Warmth contour (low-Q sub bloom + proactive 240Hz mud cut)
        const deepCurve = computeHeadphoneDeepBassCurve(soundAlive.deepBass);
        const subShelf = ctx.createBiquadFilter();
        subShelf.type = 'lowshelf';
        subShelf.frequency.value = 56;
        subShelf.Q.value = 0.60;
        subShelf.gain.value =
          deepCurve.subShelfDb + (atmosDsp.resolvedTarget === 'headphones' ? atmosDsp.subWarmthDb : 0);
        subShelfFilterRef.current = subShelf;

        const subBody = ctx.createBiquadFilter();
        subBody.type = 'peaking';
        subBody.frequency.value = atmosDsp.resolvedTarget === 'speakers' ? 82 : 46;
        subBody.Q.value = 0.90;
        subBody.gain.value =
          deepCurve.subBodyDb + (atmosDsp.resolvedTarget === 'speakers' ? atmosDsp.subWarmthDb : 0);
        subBodyFilterRef.current = subBody;

        const mudTrim = ctx.createBiquadFilter();
        mudTrim.type = 'peaking';
        mudTrim.frequency.value = 240;
        mudTrim.Q.value = 1.15;
        mudTrim.gain.value = deepCurve.mudCutDb;
        mudTrimFilterRef.current = mudTrim;

        adaptiveAir.connect(subShelf);
        subShelf.connect(subBody);
        subBody.connect(mudTrim);

        // 2. 10-band SoundAlive EQ
        const filters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
          const filter = ctx!.createBiquadFilter();
          filter.type =
            idx === 0
              ? 'lowshelf'
              : idx === EQ_BAND_FREQUENCIES.length - 1
              ? 'highshelf'
              : 'peaking';
          filter.frequency.value = freq;
          filter.Q.value = 1.15;
          filter.gain.value = effectiveEqGains[idx] ?? 0;
          return filter;
        });

        let chainNode: AudioNode = mudTrim;
        for (const f of filters) {
          chainNode.connect(f);
          chainNode = f;
        }
        filtersRef.current = filters;

        // 2b. Optional ultrasonic LPF protection filter
        const lpfFilter = ctx.createBiquadFilter();
        lpfFilter.type = 'lowpass';
        lpfFilter.frequency.value = dspState?.eqLpfEnabled ? dspState.eqLpfHz : 20000;
        lpfFilter.Q.value = 0.707;
        chainNode.connect(lpfFilter);
        lpfFilterRef.current = lpfFilter;

        // 3. Tube Amp Pro warm harmonic saturation with 105Hz Sub-Bypass (zero IMD fog on upper instruments)
        const tubeSubLp = ctx.createBiquadFilter();
        tubeSubLp.type = 'lowpass';
        tubeSubLp.frequency.value = 105;
        tubeSubLp.Q.value = 0.7071;
        const tubeHighHp = ctx.createBiquadFilter();
        tubeHighHp.type = 'highpass';
        tubeHighHp.frequency.value = 105;
        tubeHighHp.Q.value = 0.7071;

        const shaper = ctx.createWaveShaper();
        shaper.oversample = '2x';
        shaper.curve = (dspState
          ? createTubeModeCurve(
              dspState.tubeMode,
              dspState.tubeEnabled && !dspState.masterBypass ? dspState.tubeDrive : 0,
              dspState.tubeBias,
              dspState.tubeOddEvenMix
            )
          : createTubeWarmthCurve(soundAlive.tubeWarmth)) as Float32Array<ArrayBuffer>;
        tubeShaperRef.current = shaper;

        const tubeOutBus = ctx.createGain();
        tubeOutBus.gain.value = 1.0;
        lpfFilter.connect(tubeSubLp);
        lpfFilter.connect(tubeHighHp);
        tubeSubLp.connect(tubeOutBus);
        tubeHighHp.connect(shaper);
        shaper.connect(tubeOutBus);

        // 3b. True 4th-Order Linkwitz-Riley (LR4) 100Hz Theater Sub-LFE Crossover + Mid/Side Instrument Clarity
        const initSubSep = (dspState?.theaterSubSeparation ?? 72) / 100;
        const initInstClarity = (dspState?.instrumentClarity ?? 62) / 100;

        // Dedicated <100Hz Theater Subwoofer LFE Bus (2x cascaded 100Hz LP -> 100% mono -> 78Hz LFE depth shelf)
        const spatialLowLp1 = ctx.createBiquadFilter();
        spatialLowLp1.type = 'lowpass';
        spatialLowLp1.frequency.value = 100;
        spatialLowLp1.Q.value = 0.7071;
        const spatialLowLp2 = ctx.createBiquadFilter();
        spatialLowLp2.type = 'lowpass';
        spatialLowLp2.frequency.value = 100;
        spatialLowLp2.Q.value = 0.7071;
        const spatialLowMono = ctx.createGain();
        spatialLowMono.gain.value = 1.0;
        spatialLowMono.channelCount = 1;
        spatialLowMono.channelCountMode = 'explicit';
        const lfeSubShelf = ctx.createBiquadFilter();
        lfeSubShelf.type = 'lowshelf';
        lfeSubShelf.frequency.value = 78;
        lfeSubShelf.Q.value = 0.65;
        lfeSubShelf.gain.value = initSubSep * 2.65;
        lfeSubShelfRef.current = lfeSubShelf;

        tubeOutBus.connect(spatialLowLp1);
        spatialLowLp1.connect(spatialLowLp2);
        spatialLowLp2.connect(spatialLowMono);
        spatialLowMono.connect(lfeSubShelf);

        // Upper Instrument Stage (>100Hz LR4 HP + surgical 205Hz boxiness trim for effortless free clarity)
        const spatialHighHp1 = ctx.createBiquadFilter();
        spatialHighHp1.type = 'highpass';
        spatialHighHp1.frequency.value = 100;
        spatialHighHp1.Q.value = 0.7071;
        const spatialHighHp2 = ctx.createBiquadFilter();
        spatialHighHp2.type = 'highpass';
        spatialHighHp2.frequency.value = 100;
        spatialHighHp2.Q.value = 0.7071;
        const sepPocket = ctx.createBiquadFilter();
        sepPocket.type = 'peaking';
        sepPocket.frequency.value = 205;
        sepPocket.Q.value = 1.45;
        sepPocket.gain.value = -initSubSep * 1.75;
        sepPocketFilterRef.current = sepPocket;

        tubeOutBus.connect(spatialHighHp1);
        spatialHighHp1.connect(spatialHighHp2);
        spatialHighHp2.connect(sepPocket);

        // Effortless Mid/Side Matrix: Mid stays honest at unity (1.0); Side gets silky 3.2kHz clarity
        const splitter = ctx.createChannelSplitter(2);
        const merger = ctx.createChannelMerger(2);
        sepPocket.connect(splitter);

        const effSideWidth = atmosDsp.sideWidth * (1 + initInstClarity * 0.16);
        const sideNorm = 1 / Math.max(1, 1 + Math.max(0, effSideWidth - 1.25) * 0.25);

        const midLIn = ctx.createGain();
        midLIn.gain.value = 0.5;
        const midRIn = ctx.createGain();
        midRIn.gain.value = 0.5;
        const midGain = ctx.createGain();
        midGain.gain.value = 1.0;
        atmosMidGainRef.current = midGain;

        splitter.connect(midLIn, 0);
        splitter.connect(midRIn, 1);
        midLIn.connect(midGain);
        midRIn.connect(midGain);
        midGain.connect(merger, 0, 0);
        midGain.connect(merger, 0, 1);

        const sideLIn = ctx.createGain();
        sideLIn.gain.value = 0.5;
        const sideRIn = ctx.createGain();
        sideRIn.gain.value = -0.5;
        const sideHpf = ctx.createBiquadFilter();
        sideHpf.type = 'highpass';
        sideHpf.frequency.value = 145;
        sideHpf.Q.value = 0.7071;
        const sideClarityShelf = ctx.createBiquadFilter();
        sideClarityShelf.type = 'highshelf';
        sideClarityShelf.frequency.value = 3000;
        sideClarityShelf.Q.value = 0.68;
        sideClarityShelf.gain.value = initInstClarity * 2.8;
        sideClarityShelfRef.current = sideClarityShelf;
        const sideGain = ctx.createGain();
        sideGain.gain.value = effSideWidth * sideNorm;
        atmosSideGainRef.current = sideGain;
        const sideInvertR = ctx.createGain();
        sideInvertR.gain.value = -1.0;

        splitter.connect(sideLIn, 0);
        splitter.connect(sideRIn, 1);
        sideLIn.connect(sideHpf);
        sideRIn.connect(sideHpf);
        sideHpf.connect(sideClarityShelf);
        sideClarityShelf.connect(sideGain);
        sideGain.connect(merger, 0, 0);
        sideGain.connect(sideInvertR);
        sideInvertR.connect(merger, 0, 1);

        // Binaural HRTF ITD Crossfeed (Headphones — realistic 1850Hz head-shadow relieves ear fatigue!)
        const hrtfDelayL = ctx.createDelay(0.01);
        hrtfDelayL.delayTime.value = atmosDsp.crossfeedDelaySec;
        const hrtfShadowL = ctx.createBiquadFilter();
        hrtfShadowL.type = 'lowpass';
        hrtfShadowL.frequency.value = atmosDsp.headShadowCutoffHz;
        const hrtfGainL = ctx.createGain();
        hrtfGainL.gain.value = atmosDsp.crossfeedGain;

        const hrtfDelayR = ctx.createDelay(0.01);
        hrtfDelayR.delayTime.value = atmosDsp.crossfeedDelaySec;
        const hrtfShadowR = ctx.createBiquadFilter();
        hrtfShadowR.type = 'lowpass';
        hrtfShadowR.frequency.value = atmosDsp.headShadowCutoffHz;
        const hrtfGainR = ctx.createGain();
        hrtfGainR.gain.value = atmosDsp.crossfeedGain;

        splitter.connect(hrtfDelayL, 0);
        hrtfDelayL.connect(hrtfShadowL);
        hrtfShadowL.connect(hrtfGainL);
        hrtfGainL.connect(merger, 0, 1);

        splitter.connect(hrtfDelayR, 1);
        hrtfDelayR.connect(hrtfShadowR);
        hrtfShadowR.connect(hrtfGainR);
        hrtfGainR.connect(merger, 0, 0);

        atmosHrtfShadowLRef.current = hrtfShadowL;
        atmosHrtfShadowRRef.current = hrtfShadowR;
        atmosHrtfGainLRef.current = hrtfGainL;
        atmosHrtfGainRRef.current = hrtfGainR;

        // Mid-Preserving Side-Only Speaker Spatial Expansion (0 dB vocal comb-filtering!)
        const xtalkDelaySide = ctx.createDelay(0.01);
        xtalkDelaySide.delayTime.value = atmosDsp.crosstalkDelaySec;
        const xtalkGainL = ctx.createGain();
        xtalkGainL.gain.value = atmosDsp.crosstalkCancelGain * 0.72;
        const xtalkGainR = ctx.createGain();
        xtalkGainR.gain.value = -atmosDsp.crosstalkCancelGain * 0.72;

        sideHpf.connect(xtalkDelaySide);
        xtalkDelaySide.connect(xtalkGainL);
        xtalkGainL.connect(merger, 0, 0);
        xtalkDelaySide.connect(xtalkGainR);
        xtalkGainR.connect(merger, 0, 1);

        atmosXtalkGainLRef.current = xtalkGainL;
        atmosXtalkGainRRef.current = xtalkGainR;

        // Silky 10.5kHz Audiophile Air (above sibilance) & Relaxed Wide Vocal Presence (zero fatigue!)
        const heightShelf = ctx.createBiquadFilter();
        heightShelf.type = 'highshelf';
        heightShelf.frequency.value = 9800;
        heightShelf.gain.value = atmosDsp.heightAirDb;
        atmosHeightShelfRef.current = heightShelf;

        const airShelf = ctx.createBiquadFilter();
        airShelf.type = 'highshelf';
        airShelf.frequency.value = 13500;
        airShelf.gain.value = atmosDsp.heightUpperAirDb;
        atmosAirShelfRef.current = airShelf;

        const dialogPeak = ctx.createBiquadFilter();
        dialogPeak.type = 'peaking';
        dialogPeak.frequency.value = 2200;
        dialogPeak.Q.value = 0.80;
        dialogPeak.gain.value = atmosDsp.dialogBoostDb;
        atmosDialogPeakRef.current = dialogPeak;

        const atmosStageOut = ctx.createGain();
        atmosStageOut.gain.value = 1.0;

        lfeSubShelf.connect(atmosStageOut);
        merger.connect(heightShelf);
        heightShelf.connect(airShelf);
        airShelf.connect(dialogPeak);
        dialogPeak.connect(atmosStageOut);

        // Parallel Missing-Fundamental Virtual Bass branch (critical for small speakers)
        const vbLowpass = ctx.createBiquadFilter();
        vbLowpass.type = 'lowpass';
        vbLowpass.frequency.value = 110;
        vbLowpass.Q.value = 0.8;
        const vbShaper = ctx.createWaveShaper();
        vbShaper.oversample = '2x';
        vbShaper.curve = createSpeakerVirtualBassCurve(
          atmosDsp.virtualBassDrive
        ) as Float32Array<ArrayBuffer>;
        atmosVbShaperRef.current = vbShaper;
        const vbBandpass = ctx.createBiquadFilter();
        vbBandpass.type = 'bandpass';
        vbBandpass.frequency.value = 155;
        vbBandpass.Q.value = 0.9;
        const vbGain = ctx.createGain();
        vbGain.gain.value = atmosDsp.virtualBassMix;
        atmosVbGainRef.current = vbGain;

        subFilter.connect(vbLowpass);
        vbLowpass.connect(vbShaper);
        vbShaper.connect(vbBandpass);
        vbBandpass.connect(vbGain);
        vbGain.connect(atmosStageOut);

        // 4. Parallel Dry + Concert Hall Convolver + Haas Stereo Widener
        const dryGain = ctx.createGain();
        dryGain.gain.value = 1.0;
        atmosStageOut.connect(dryGain);
        dryGainRef.current = dryGain;

        const convolver = ctx.createConvolver();
        const impulseData = dspState
          ? createReverbImpulseResponse(
              ctx.sampleRate,
              dspState.reverbPreset,
              dspState.reverbRoomSize,
              dspState.reverbDecaySec,
              dspState.reverbDamping,
              dspState.reverbPreDelayMs,
              dspState.reverbDiffusion
            )
          : createConcertHallImpulseData(ctx.sampleRate, soundAlive.concertHall);
        const impulseBuf = ctx.createBuffer(2, impulseData.left.length, ctx.sampleRate);
        impulseBuf.getChannelData(0).set(impulseData.left);
        impulseBuf.getChannelData(1).set(impulseData.right);
        convolver.buffer = impulseBuf;
        hallConvolverRef.current = convolver;

        // 185Hz High-Pass on Reverb & Haas sends so Theater Sub-LFE (<100Hz) stays bone-dry and detached!
        const reverbSendHp = ctx.createBiquadFilter();
        reverbSendHp.type = 'highpass';
        reverbSendHp.frequency.value = 185;
        reverbSendHp.Q.value = 0.7071;

        const hallWet = ctx.createGain();
        hallWet.gain.value = (soundAlive.concertHall / 100) * 0.28;
        atmosStageOut.connect(reverbSendHp);
        reverbSendHp.connect(convolver);
        convolver.connect(hallWet);
        hallWetGainRef.current = hallWet;

        const wideDelay = ctx.createDelay(0.05);
        wideDelay.delayTime.value = 0.011;
        const wideWet = ctx.createGain();
        wideWet.gain.value = (soundAlive.stereoWidth / 100) * 0.14;
        reverbSendHp.connect(wideDelay);
        wideDelay.connect(wideWet);
        wideDelayRef.current = wideDelay;
        wideWetGainRef.current = wideWet;

        // 4a. Independent Left/Right Adaptive Hearing Filter Bank
        const hearingBus = ctx.createGain();
        hearingBus.gain.value = 1.0;
        dryGain.connect(hearingBus);
        hallWet.connect(hearingBus);
        wideWet.connect(hearingBus);

        const hearingSplitter = ctx.createChannelSplitter(2);
        const hearingMerger = ctx.createChannelMerger(2);
        hearingBus.connect(hearingSplitter);

        const leftHearingFilters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
          const f = ctx!.createBiquadFilter();
          f.type = 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.25;
          f.gain.value = dspState?.hearingEnabled && !dspState?.masterBypass ? (dspState.hearingLeftDb[idx] ?? 0) : 0;
          return f;
        });
        const rightHearingFilters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
          const f = ctx!.createBiquadFilter();
          f.type = 'peaking';
          f.frequency.value = freq;
          f.Q.value = 1.25;
          f.gain.value = dspState?.hearingEnabled && !dspState?.masterBypass ? (dspState.hearingRightDb[idx] ?? 0) : 0;
          return f;
        });
        hearingLeftFiltersRef.current = leftHearingFilters;
        hearingRightFiltersRef.current = rightHearingFilters;

        let lNode: AudioNode = hearingSplitter;
        leftHearingFilters.forEach((f, idx) => {
          if (idx === 0) hearingSplitter.connect(f, 0);
          else lNode.connect(f);
          lNode = f;
        });
        lNode.connect(hearingMerger, 0, 0);

        let rNode: AudioNode = hearingSplitter;
        rightHearingFilters.forEach((f, idx) => {
          if (idx === 0) hearingSplitter.connect(f, 1);
          else rNode.connect(f);
          rNode = f;
        });
        rNode.connect(hearingMerger, 0, 1);

        // 4b. Dolby Atmos Intelligent Volume Leveler (relaxed attack so kick & sub-bass hit free and open)
        const leveler = ctx.createDynamicsCompressor();
        leveler.threshold.value = atmosDsp.levelerThresholdDb;
        leveler.knee.value = 10;
        leveler.ratio.value = atmosDsp.levelerRatio;
        leveler.attack.value = 0.026;
        leveler.release.value = 0.24;
        atmosLevelerRef.current = leveler;

        const levelerMakeup = ctx.createGain();
        levelerMakeup.gain.value = atmosDsp.levelerMakeupGain;
        atmosLevelerMakeupRef.current = levelerMakeup;

        // 5. Master Perceptual Gain (0-100% perceptual dB taper, 101-200% +12dB boost)
        const gain = ctx.createGain();
        const targetGain = computePerceptualGain(volumePercent, isMuted);
        if (soundAlive.crossfadeSec > 0 && targetGain > 0) {
          gain.gain.setValueAtTime(Math.min(0.015, targetGain * 0.1), ctx.currentTime);
          gain.gain.linearRampToValueAtTime(targetGain, ctx.currentTime + soundAlive.crossfadeSec);
        } else {
          gain.gain.value = targetGain;
        }
        gainNodeRef.current = gain;

        hearingMerger.connect(leveler);
        leveler.connect(levelerMakeup);
        levelerMakeup.connect(gain);

        // 6. Protective Anti-Clipping Ceiling Limiter (tight 3dB knee so bass headroom stays wide open)
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = soundAlive.smartLimiter ? -1.0 : 0;
        compressor.knee.value = soundAlive.smartLimiter ? 3 : 0;
        compressor.ratio.value = soundAlive.smartLimiter ? 10 : 1;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.14;
        compressorRef.current = compressor;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.78;
        analyserRef.current = analyser;
        analyserBinsRef.current = new Uint8Array(analyser.frequencyBinCount);
        setLiveAnalyserNode(analyser);
        onAnalyserReady?.(analyser);

        gain.connect(compressor);
        compressor.connect(analyser);
        analyser.connect(ctx.destination);
      }

      const pageOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
      if (
        videoEl &&
        !mediaSourceConnectedRef.current &&
        preMixBusRef.current &&
        canAttachWebAudioElementSource(
          videoEl.currentSrc || effectiveVideoSrc,
          videoEl.crossOrigin || effectiveCrossOrigin,
          pageOrigin
        )
      ) {
        const videoSource = ctx.createMediaElementSource(videoEl);
        videoSource.connect(preMixBusRef.current);
        mediaSourceConnectedRef.current = true;
      }
      if (
        extEl &&
        !extAudioSourceConnectedRef.current &&
        preMixBusRef.current &&
        canAttachWebAudioElementSource(
          extEl.currentSrc || extEl.src,
          extEl.crossOrigin,
          pageOrigin
        )
      ) {
        const extSource = ctx.createMediaElementSource(extEl);
        extSource.connect(preMixBusRef.current);
        extAudioSourceConnectedRef.current = true;
      }
    } catch {
      // Cross-origin streams without CORS headers fall back to native element volume
    }
  };

  // Sync perceptual volume & mute to both Web Audio gain and native Android engines
  useEffect(() => {
    const mediaVol = computePerceptualMediaVolume(volumePercent, isMuted);
    if (useNativeAndroidAudio) {
      const nativeGain = isMuted ? 0 : Math.max(0, Math.min(2, volumePercent / 100));
      sendAndroidNativeAudioControl('volume', nativeGain);
      return;
    }
    if (useNativeAndroidVideo) {
      controlAndroidEmbeddedVideo('volume', {
        volumePercent: isMuted || usingExternalAudioFile ? 0 : volumePercent,
      });
    }
    const gain = gainNodeRef.current;
    const ctx = audioCtxRef.current;
    if (gain && ctx) {
      const target = computePerceptualGain(volumePercent, isMuted);
      // Cancel any active startup fade-in ramp so volume % changes respond immediately
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setTargetAtTime(target, ctx.currentTime, 0.025);
    }
    if (videoRef.current) {
      videoRef.current.muted = isMuted || usingExternalAudioFile;
      if (!mediaSourceConnectedRef.current) {
        videoRef.current.volume = mediaVol;
      } else {
        videoRef.current.volume = 1;
      }
    }
    if (externalAudioRef.current) {
      externalAudioRef.current.muted = isMuted;
      if (!extAudioSourceConnectedRef.current) {
        externalAudioRef.current.volume = mediaVol;
      } else {
        externalAudioRef.current.volume = 1;
      }
    }
  }, [volumePercent, isMuted, usingExternalAudioFile, useNativeAndroidAudio, useNativeAndroidVideo]);

  // Sync Dolby Atmos + Samsung Music SoundAlive + Unified DspEngineState parameters live
  useEffect(() => {
    try {
      const finiteNum = (v: unknown, fallback: number, min: number, max: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
      const ctx = audioCtxRef.current;
      const now = ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      const bypassed = Boolean(dspState?.masterBypass);
      const deepCurve = computeHeadphoneDeepBassCurve(bypassed ? 0 : soundAlive.deepBass);
      if (subRumbleFilterRef.current) {
        subRumbleFilterRef.current.frequency.value = bypassed
          ? 18
          : dspState?.eqHpfEnabled
          ? finiteNum(dspState.eqHpfHz, 20, 10, 2000)
          : finiteNum(atmosDsp.highPassHz, 18, 10, 2000);
      }
      if (lpfFilterRef.current) {
        lpfFilterRef.current.frequency.value =
          !bypassed && dspState?.eqLpfEnabled ? finiteNum(dspState.eqLpfHz, 18500, 1000, 22000) : 20000;
      }
      if (subShelfFilterRef.current) {
        subShelfFilterRef.current.gain.value = bypassed
          ? 0
          : finiteNum(
              deepCurve.subShelfDb + (atmosDsp.resolvedTarget === 'headphones' ? atmosDsp.subWarmthDb : 0),
              0,
              -24,
              24
            );
      }
      if (subBodyFilterRef.current) {
        subBodyFilterRef.current.frequency.value = atmosDsp.resolvedTarget === 'speakers' ? 82 : 46;
        subBodyFilterRef.current.gain.value = bypassed
          ? 0
          : finiteNum(
              deepCurve.subBodyDb + (atmosDsp.resolvedTarget === 'speakers' ? atmosDsp.subWarmthDb : 0),
              0,
              -24,
              24
            );
      }
      if (mudTrimFilterRef.current) {
        mudTrimFilterRef.current.gain.value = bypassed ? 0 : finiteNum(deepCurve.mudCutDb, 0, -24, 24);
      }
      filtersRef.current.forEach((filter, idx) => {
        if (dspState && (bypassed || !dspState.eqEnabled)) {
          filter.gain.value = 0;
        } else {
          if (dspState) {
            filter.Q.value = finiteNum(dspState.eqQ?.[idx], 1.15, 0.25, 12);
            const nextShape = dspState.eqShapes?.[idx];
            if (nextShape === 'peaking' || nextShape === 'lowshelf' || nextShape === 'highshelf') {
              filter.type = nextShape;
            }
          }
          filter.gain.value = finiteNum(effectiveEqGains[idx], 0, -24, 24);
        }
      });
      hearingLeftFiltersRef.current.forEach((filter, idx) => {
        filter.gain.value =
          !bypassed && dspState?.hearingEnabled ? finiteNum(dspState.hearingLeftDb?.[idx], 0, -24, 24) : 0;
      });
      hearingRightFiltersRef.current.forEach((filter, idx) => {
        filter.gain.value =
          !bypassed && dspState?.hearingEnabled ? finiteNum(dspState.hearingRightDb?.[idx], 0, -24, 24) : 0;
      });
      if (tubeShaperRef.current) {
        tubeShaperRef.current.curve = (dspState
          ? createTubeModeCurve(
              dspState.tubeMode || 'clean',
              !bypassed && dspState.tubeEnabled ? finiteNum(dspState.tubeDrive, 0, 0, 100) : 0,
              finiteNum(dspState.tubeBias, 0.08, -0.5, 0.5),
              finiteNum(dspState.tubeOddEvenMix, 20, 0, 100)
            )
          : createTubeWarmthCurve(bypassed ? 0 : soundAlive.tubeWarmth)) as Float32Array<ArrayBuffer>;
      }
      if (ctx && hallConvolverRef.current && dspState) {
        const roomSize = finiteNum(dspState.reverbRoomSize, 32, 0, 100);
        const decaySec = finiteNum(dspState.reverbDecaySec, 0.65, 0.2, 8);
        const damping = finiteNum(dspState.reverbDamping, 48, 0, 100);
        const preDelayMs = finiteNum(dspState.reverbPreDelayMs, 8, 0, 120);
        const diffusion = finiteNum(dspState.reverbDiffusion, 68, 0, 100);
        const nextRevSig = `${dspState.reverbPreset}|${roomSize}|${decaySec}|${damping}|${preDelayMs}|${diffusion}`;
        if (nextRevSig !== reverbSigRef.current) {
          reverbSigRef.current = nextRevSig;
          const ir = createReverbImpulseResponse(
            ctx.sampleRate,
            dspState.reverbPreset || 'room',
            roomSize,
            decaySec,
            damping,
            preDelayMs,
            diffusion
          );
          if (ir.left.length > 0 && ir.right.length === ir.left.length) {
            const buf = ctx.createBuffer(2, ir.left.length, ctx.sampleRate);
            buf.getChannelData(0).set(ir.left);
            buf.getChannelData(1).set(ir.right);
            hallConvolverRef.current.buffer = buf;
          }
        }
      }
      // Effortless Theater Sub Isolation + Unity Center Vocals + Fatigue-Free Air sync
      const subSepNorm = bypassed ? 0 : finiteNum(dspState?.theaterSubSeparation, 72, 0, 100) / 100;
      const instClarityNorm = bypassed ? 0 : finiteNum(dspState?.instrumentClarity, 62, 0, 100) / 100;
      const sideWidth = bypassed ? 1 : finiteNum(atmosDsp.sideWidth, 1, 0, 4) * (1 + instClarityNorm * 0.16);
      const sideNorm = 1 / Math.max(1, 1 + Math.max(0, sideWidth - 1.25) * 0.25);
      if (ctx) {
        lfeSubShelfRef.current?.gain.setTargetAtTime(subSepNorm * 2.65, now, 0.03);
        sepPocketFilterRef.current?.gain.setTargetAtTime(-subSepNorm * 1.75, now, 0.03);
        sideClarityShelfRef.current?.gain.setTargetAtTime(instClarityNorm * 2.8, now, 0.03);
        atmosMidGainRef.current?.gain.setTargetAtTime(1.0, now, 0.03);
        atmosSideGainRef.current?.gain.setTargetAtTime(sideWidth * sideNorm, now, 0.03);
        atmosHrtfGainLRef.current?.gain.setTargetAtTime(
          bypassed ? 0 : finiteNum(atmosDsp.crossfeedGain, 0, 0, 2),
          now,
          0.03
        );
        atmosHrtfGainRRef.current?.gain.setTargetAtTime(
          bypassed ? 0 : finiteNum(atmosDsp.crossfeedGain, 0, 0, 2),
          now,
          0.03
        );
        atmosXtalkGainLRef.current?.gain.setTargetAtTime(
          bypassed ? 0 : finiteNum(atmosDsp.crosstalkCancelGain, 0, 0, 2) * 0.72,
          now,
          0.03
        );
        atmosXtalkGainRRef.current?.gain.setTargetAtTime(
          bypassed ? 0 : -finiteNum(atmosDsp.crosstalkCancelGain, 0, 0, 2) * 0.72,
          now,
          0.03
        );
        atmosVbGainRef.current?.gain.setTargetAtTime(
          bypassed ? 0 : finiteNum(atmosDsp.virtualBassMix, 0, 0, 2),
          now,
          0.03
        );
        atmosLevelerMakeupRef.current?.gain.setTargetAtTime(
          bypassed ? 1 : finiteNum(atmosDsp.levelerMakeupGain, 1, 0.1, 4),
          now,
          0.04
        );
      }
      if (atmosHrtfShadowLRef.current) {
        atmosHrtfShadowLRef.current.frequency.value = finiteNum(atmosDsp.headShadowCutoffHz, 4000, 300, 18000);
      }
      if (atmosHrtfShadowRRef.current) {
        atmosHrtfShadowRRef.current.frequency.value = finiteNum(atmosDsp.headShadowCutoffHz, 4000, 300, 18000);
      }
      if (atmosHeightShelfRef.current) {
        atmosHeightShelfRef.current.gain.value = bypassed ? 0 : finiteNum(atmosDsp.heightAirDb, 0, -18, 18);
      }
      if (atmosAirShelfRef.current) {
        atmosAirShelfRef.current.gain.value = bypassed ? 0 : finiteNum(atmosDsp.heightUpperAirDb, 0, -18, 18);
      }
      if (atmosDialogPeakRef.current) {
        atmosDialogPeakRef.current.gain.value = bypassed ? 0 : finiteNum(atmosDsp.dialogBoostDb, 0, -18, 18);
      }
      if (atmosVbShaperRef.current) {
        atmosVbShaperRef.current.curve = createSpeakerVirtualBassCurve(
          bypassed ? 0 : finiteNum(atmosDsp.virtualBassDrive, 0, 0, 100)
        ) as Float32Array<ArrayBuffer>;
      }
      if (atmosLevelerRef.current) {
        atmosLevelerRef.current.threshold.value =
          dspState && !bypassed && dspState.compressorEnabled
            ? finiteNum(dspState.compThresholdDb, -8, -40, 0)
            : finiteNum(atmosDsp.levelerThresholdDb, -14, -40, 0);
        atmosLevelerRef.current.ratio.value =
          bypassed
            ? 1
            : dspState?.compressorEnabled
            ? finiteNum(dspState.compRatio, 1.4, 1, 20)
            : finiteNum(atmosDsp.levelerRatio, 1.4, 1, 20);
      }
      if (hallWetGainRef.current && ctx) {
        hallWetGainRef.current.gain.setTargetAtTime(
          bypassed ? 0 : (finiteNum(soundAlive.concertHall, 0, 0, 100) / 100) * 0.28,
          now,
          0.04
        );
      }
      if (wideWetGainRef.current && ctx) {
        wideWetGainRef.current.gain.setTargetAtTime(
          bypassed ? 0 : (finiteNum(soundAlive.stereoWidth, 0, 0, 100) / 100) * 0.14,
          now,
          0.04
        );
      }
      if (compressorRef.current) {
        const limOn = !bypassed && soundAlive.smartLimiter;
        compressorRef.current.threshold.value = limOn
          ? finiteNum(dspState?.limiterCeilingDb, -1.0, -12, 0)
          : 0;
        compressorRef.current.knee.value = limOn ? 3 : 0;
        compressorRef.current.ratio.value = limOn ? 10 : 1;
      }
    } catch (err) {
      console.warn('Audio DSP sync skipped invalid parameter:', err);
    }
  }, [
    atmosDsp,
    effectiveEqGains,
    soundAlive.deepBass,
    soundAlive.tubeWarmth,
    soundAlive.concertHall,
    soundAlive.stereoWidth,
    soundAlive.smartLimiter,
    dspState,
  ]);

  // Forward EQ gains to Android AudioFX Equalizer when ExoPlayer embedded video is playing
  useEffect(() => {
    if (!useNativeAndroidVideo) return;
    const disabled = Boolean(dspState?.masterBypass || (dspState && !dspState.eqEnabled));
    controlAndroidEmbeddedVideo('dsp', {
      eqDb: disabled ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : effectiveEqGains,
    });
  }, [useNativeAndroidVideo, effectiveEqGains, dspState?.masterBypass, dspState?.eqEnabled]);

  // Real-time per-song adaptive frequency contour loop (smooth musical 450ms glide, zero pumping)
  useEffect(() => {
    const adaptiveActive =
      Boolean(dspState?.adaptiveSoundEnabled ?? true) &&
      !dspState?.masterBypass &&
      (dspState?.adaptiveSoundStrength ?? 72) > 0;
    const strength = dspState?.adaptiveSoundStrength ?? 72;

    if (!adaptiveActive) {
      try {
        const ctx = audioCtxRef.current;
        const now = ctx && Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
        adaptiveBassRef.current?.gain.setTargetAtTime(0, now, 0.15);
        adaptiveMudRef.current?.gain.setTargetAtTime(0, now, 0.15);
        adaptiveVocalRef.current?.gain.setTargetAtTime(0, now, 0.15);
        adaptiveAirRef.current?.gain.setTargetAtTime(0, now, 0.15);
      } catch {
        // Ignore
      }
      return;
    }

    const timer = window.setInterval(() => {
      try {
        const ctx = audioCtxRef.current;
        const analyser = inputAnalyserRef.current;
        const bins = inputAnalyserBinsRef.current;
        if (!ctx || !analyser || !bins || !isPlayingRef.current || ctx.state !== 'running') return;
        analyser.getByteFrequencyData(bins);
        const bands = analyzeByteFftToFourBands(
          bins,
          ctx.sampleRate,
          analyser.minDecibels,
          analyser.maxDecibels
        );
        if (!Number.isFinite(bands.totalDb) || bands.totalDb < -54) return;
        const adj = computeAdaptiveSpectralAdjustments(bands, strength);
        const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
        if (Number.isFinite(adj.bassDb)) adaptiveBassRef.current?.gain.setTargetAtTime(adj.bassDb, now, 0.45);
        if (Number.isFinite(adj.mudDb)) adaptiveMudRef.current?.gain.setTargetAtTime(adj.mudDb, now, 0.45);
        if (Number.isFinite(adj.vocalDb)) adaptiveVocalRef.current?.gain.setTargetAtTime(adj.vocalDb, now, 0.45);
        if (Number.isFinite(adj.airDb)) adaptiveAirRef.current?.gain.setTargetAtTime(adj.airDb, now, 0.45);
      } catch {
        // Ignore transient WebAudio timing errors
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [dspState?.adaptiveSoundEnabled, dspState?.adaptiveSoundStrength, dspState?.masterBypass]);

  // Sync playback rate
  useEffect(() => {
    if (useNativeAndroidAudio) {
      sendAndroidNativeAudioControl('speed', playbackSpeed);
      return;
    }
    if (useNativeAndroidVideo) {
      controlAndroidEmbeddedVideo('speed', { speed: playbackSpeed });
    }
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
    if (externalAudioRef.current) {
      externalAudioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, useNativeAndroidAudio, useNativeAndroidVideo]);

  // Keep external dubbed <audio> file synchronized with main video/demo timeline
  useEffect(() => {
    const extEl = externalAudioRef.current;
    if (!extEl || !usingExternalAudioFile || !selectedAudioTrack) return;

    if (extEl.src !== selectedAudioTrack.url) {
      extEl.src = selectedAudioTrack.url;
    }
    const targetSec = Math.max(0, currentTimeRef.current + audioSyncOffsetMs / 1000);
    if (Math.abs(extEl.currentTime - targetSec) > 0.35) {
      extEl.currentTime = targetSec;
    }
    extEl.playbackRate = playbackSpeed;
    if (isPlaying && extEl.paused) {
      extEl.play().catch(() => {});
    } else if (!isPlaying && !extEl.paused) {
      extEl.pause();
    }
  }, [
    usingExternalAudioFile,
    selectedAudioTrack,
    isPlaying,
    playbackSpeed,
    audioSyncOffsetMs,
  ]);

  // Sleep Timer countdown
  useEffect(() => {
    if (sleepRemainingSec === null) return;
    if (sleepRemainingSec <= 0) {
      setIsPlaying(false);
      if (useNativeAndroidAudio) {
        sendAndroidNativeAudioControl('pause');
      }
      if (useNativeAndroidVideo) {
        controlAndroidEmbeddedVideo('pause');
      }
      videoRef.current?.pause();
      externalAudioRef.current?.pause();
      setSleepRemainingSec(null);
      showNotice('Sleep timer triggered — playback paused.');
      return;
    }
    const timer = window.setTimeout(() => {
      setSleepRemainingSec((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [sleepRemainingSec, useNativeAndroidAudio, useNativeAndroidVideo]);

  // Build serializable playback queue in exact UI order (shuffle deck is already reflected in queueItems).
  const nativeQueuePayload = useMemo<AndroidNativeAudioQueueItem[]>(() => {
    if (!useNativeAndroidAudio) return [];
    const seen = new Set<string>();
    const out: AndroidNativeAudioQueueItem[] = [];
    for (const qItem of queueItems) {
      if (qItem.kind !== 'audio' || !qItem.sourceUrl || seen.has(qItem.id)) continue;
      seen.add(qItem.id);
      const qDisplay = resolveMusicTrackDisplay(qItem);
      out.push({
        id: qItem.id,
        url: qItem.sourceUrl,
        title: qDisplay.title || qItem.title,
        artist: qDisplay.artist || qDisplay.subtitle || qItem.folder || 'MX Studio',
        album: qItem.album || qItem.folder || 'MX Studio Music',
        artworkUrl: qItem.id === item.id ? (effectiveAudioArtwork || qItem.thumbnailUrl || '') : (qItem.thumbnailUrl || ''),
        durationSec: qItem.durationSec || 0,
      });
    }
    if (!seen.has(item.id) && item.sourceUrl) {
      const display = resolveMusicTrackDisplay(item);
      out.unshift({
        id: item.id,
        url: item.sourceUrl,
        title: display.title || item.title,
        artist: display.artist || display.subtitle || item.folder || 'MX Studio',
        album: item.album || item.folder || 'MX Studio Music',
        artworkUrl: effectiveAudioArtwork || item.thumbnailUrl || '',
        durationSec: item.durationSec || 0,
      });
    }
    return out;
  }, [useNativeAndroidAudio, queueItems, item, effectiveAudioArtwork]);

  // Native Android ExoPlayer background audio engine (zero WebView throttling, native queue & lock screen)
  useEffect(() => {
    endedFiredForTrackIdRef.current = null;
    if (!useNativeAndroidAudio || !item.sourceUrl) return;
    const resolvedTitle = musicDisplay?.title || trackMeta.primaryTitle;
    const resolvedArtist = musicDisplay?.artist || musicDisplay?.subtitle || item.folder || 'MX Studio';
    const resolvedAlbum = item.album || item.folder || 'MX Studio Music';
    const resumeStart =
      typeof item.forceResumeSec === 'number' && Number.isFinite(item.forceResumeSec)
        ? Math.max(0, item.forceResumeSec)
        : Math.max(0, item.resumeSec || 0);
    const nativeGain = isMuted ? 0 : Math.max(0, Math.min(2, volumePercent / 100));

    let lastSavedAt = 0;
    let lastNoticeError = '';
    window.__mxOnNativeAudioState = (rawJson: string) => {
      try {
        const st = JSON.parse(rawJson) as {
          trackId?: string;
          isPlaying?: boolean;
          positionSec?: number;
          durationSec?: number;
          ended?: boolean;
          trackChanged?: boolean;
          error?: string;
        };
        if (st.error && st.error !== lastNoticeError) {
          lastNoticeError = st.error;
          showNotice(st.error);
        }
        if (st.trackId && st.trackId !== item.id) {
          onSyncNativeTrackRef.current?.(
            st.trackId,
            typeof st.positionSec === 'number' && Number.isFinite(st.positionSec) ? st.positionSec : 0,
            typeof st.durationSec === 'number' && Number.isFinite(st.durationSec) ? st.durationSec : 0,
            st.isPlaying !== false
          );
          return;
        }
        if (typeof st.durationSec === 'number' && Number.isFinite(st.durationSec) && st.durationSec > 0) {
          durationRef.current = st.durationSec;
          setDurationSec(st.durationSec);
        }
        if (typeof st.positionSec === 'number' && Number.isFinite(st.positionSec)) {
          currentTimeRef.current = st.positionSec;
          setCurrentTimeSec(st.positionSec);
          const now = Date.now();
          if (now - lastSavedAt >= 2000) {
            lastSavedAt = now;
            onProgressUpdateRef.current?.(item.id, st.positionSec, durationRef.current);
          }
        }
        if (typeof st.isPlaying === 'boolean') {
          isPlayingRef.current = st.isPlaying;
          setIsPlaying(st.isPlaying);
        }
        if (st.ended) {
          trackEndedRef.current();
        }
      } catch {
        // Ignore malformed native bridge state payloads
      }
    };

    const started = startAndroidNativeAudio({
      id: item.id,
      url: item.sourceUrl,
      title: resolvedTitle,
      artist: resolvedArtist,
      album: resolvedAlbum,
      artworkUrl: effectiveAudioArtwork || item.thumbnailUrl || '',
      isPlaying: true,
      positionSec: resumeStart,
      durationSec: item.durationSec || 0,
      playbackSpeed: playbackSpeed || 1,
      volume: nativeGain,
      canPrev: Boolean(onPrevTrackRef.current),
      canNext: Boolean(onNextTrackRef.current),
      repeatMode,
      queue: nativeQueuePayload,
    });
    if (started) {
      isPlayingRef.current = true;
      setIsPlaying(true);
    }

    return () => {
      delete window.__mxOnNativeAudioState;
    };
  }, [useNativeAndroidAudio, item.id, item.sourceUrl]);

  // Keep native Android queue & repeat mode in sync without interrupting active playback
  useEffect(() => {
    if (!useNativeAndroidAudio || nativeQueuePayload.length === 0) return;
    updateAndroidNativeAudioQueue({
      queue: nativeQueuePayload,
      repeatMode,
    });
  }, [useNativeAndroidAudio, nativeQueuePayload, repeatMode]);

  // Embedded Native Android ExoPlayer + NextRenderersFactory (FFmpeg All-Codec Engine inside PlayerModal!)
  useEffect(() => {
    endedFiredForTrackIdRef.current = null;
    if (!useNativeAndroidVideo || !item.sourceUrl) return;

    let disposed = false;
    let lastSavedAt = 0;
    let lastNoticeShown = '';
    let lastErrorShown = '';
    let lastAudioSig = '';
    let lastSubSig = '';
    let lastOrientationApplied = '';

    const resumeStart =
      pendingResumeSeekRef.current !== null && pendingResumeSeekRef.current > 0
        ? pendingResumeSeekRef.current
        : typeof item.forceResumeSec === 'number' && Number.isFinite(item.forceResumeSec)
          ? Math.max(0, item.forceResumeSec)
          : resolveInitialResumeSec(item.resumeSec, item.durationSec, settings.resumePlayback);

    window.__mxOnNativeVideoState = (rawJson: string) => {
      if (disposed) return;
      try {
        const st = JSON.parse(rawJson) as AndroidEmbeddedVideoStateSnapshot;
        if (st.mediaId && st.mediaId !== item.id) return;

        if (st.notice && st.notice !== lastNoticeShown) {
          lastNoticeShown = st.notice;
          showNotice(st.notice);
        }

        if (st.decoderMode === 'SW' || st.decoderMode === 'HW+') {
          setDecoderMode((prev) => (prev === 'HW' && st.decoderMode === 'HW+' ? prev : st.decoderMode!));
        }

        if (typeof st.durationSec === 'number' && Number.isFinite(st.durationSec) && st.durationSec > 0) {
          durationRef.current = st.durationSec;
          setDurationSec(st.durationSec);
        }

        if (typeof st.positionSec === 'number' && Number.isFinite(st.positionSec)) {
          const jumpTo = !item.isLiveStream
            ? evaluateAbRepeat(st.positionSec, pointARef.current, pointBRef.current)
            : null;
          if (jumpTo !== null) {
            seekToRef.current(jumpTo);
            return;
          }
          demoTimeRef.current = st.positionSec;
          currentTimeRef.current = st.positionSec;
          setCurrentTimeSec(st.positionSec);
          if (externalAudioRef.current && usingExternalAudioFileRef.current) {
            const targetExt = Math.max(
              0,
              st.positionSec + (Number.isFinite(audioSyncOffsetMsRef.current) ? audioSyncOffsetMsRef.current : 0) / 1000
            );
            if (Number.isFinite(targetExt) && Math.abs(externalAudioRef.current.currentTime - targetExt) > 0.45) {
              externalAudioRef.current.currentTime = targetExt;
            }
          }
          const now = Date.now();
          if (!item.isLiveStream && now - lastSavedAt >= 2000) {
            lastSavedAt = now;
            onProgressUpdateRef.current?.(item.id, st.positionSec, durationRef.current);
          }
        }

        if (typeof st.bufferedPct === 'number' && Number.isFinite(st.bufferedPct)) {
          setBufferedPct(Math.max(0, Math.min(100, st.bufferedPct)));
        }

        if (typeof st.isPlaying === 'boolean') {
          isPlayingRef.current = st.isPlaying;
          setIsPlaying(st.isPlaying);
        }

        const isMovieStream = item.id.startsWith('movie:') && !item.isLiveStream;
        setIsMovieBuffering(Boolean(isMovieStream && st.isBuffering && !st.error && !st.isPlaying));

        if (
          typeof st.videoWidth === 'number' &&
          typeof st.videoHeight === 'number' &&
          st.videoWidth > 0 &&
          st.videoHeight > 0 &&
          !manualOrientationRef.current
        ) {
          const pref: 'landscape' | 'portrait' =
            st.videoHeight > st.videoWidth ? 'portrait' : 'landscape';
          if (pref !== lastOrientationApplied) {
            lastOrientationApplied = pref;
            setAndroidOrientationMode(pref);
            setAndroidScreenOrientation(pref);
          }
        }

        if (Array.isArray(st.audioTracks)) {
          const audioSig = JSON.stringify(st.audioTracks);
          if (audioSig !== lastAudioSig) {
            lastAudioSig = audioSig;
            setNativeAudioTracks(st.audioTracks);
            const selected = st.audioTracks.find((t) => t.selected);
            if (selected && typeof activeAudioTrackIndex !== 'number') {
              setActiveAudioTrackId(`builtin-${selected.index}`);
            }
          }
        }

        if (Array.isArray(st.subtitleTracks)) {
          const subSig = JSON.stringify(st.subtitleTracks);
          if (subSig !== lastSubSig) {
            lastSubSig = subSig;
            setEmbeddedSubtitleTracks(
              st.subtitleTracks.map((t) => ({ index: t.index, label: t.label, lang: t.lang }))
            );
          }
        }

        if (typeof st.activeCueText === 'string') {
          setNativeSubtitleCueText(st.activeCueText);
        }

        if (st.error && st.error !== lastErrorShown) {
          lastErrorShown = st.error;
          setIsMovieBuffering(false);
          if (!item.isLiveStream && onSwitchMovieSourceRef.current) {
            showNotice('Source stalled — switching to next fast movie source...');
            void onSwitchMovieSourceRef.current(true).then((switched) => {
              if (disposed || switched) return;
              setVideoPlaybackError(
                diagnoseVideoPlaybackError({
                  mediaErrorCode: st.httpStatus ? 2 : 3,
                  filename: item.filename || item.title,
                  sourceUrl: item.sourceUrl,
                  videoWidth: st.videoWidth,
                  hasLoadedData: Boolean(st.videoWidth && st.videoWidth > 0),
                  isLiveStream: Boolean(item.isLiveStream),
                  httpStatus: st.httpStatus,
                  isAndroid: true,
                })
              );
            });
          } else {
            setVideoPlaybackError(
              diagnoseVideoPlaybackError({
                mediaErrorCode: st.httpStatus ? 2 : 4,
                filename: item.filename || item.title,
                sourceUrl: item.sourceUrl,
                videoWidth: st.videoWidth,
                hasLoadedData: Boolean(st.videoWidth && st.videoWidth > 0),
                isLiveStream: Boolean(item.isLiveStream),
                httpStatus: st.httpStatus,
                isAndroid: true,
              })
            );
          }
        } else if (!st.error && st.isPlaying) {
          setVideoPlaybackError(null);
        }

        if (st.ended) {
          trackEndedRef.current();
        }
      } catch {
        // Ignore malformed native video state snapshots
      }
    };

    const targetUrl =
      videoLoadStage === 'proxy' && effectiveVideoSrc ? effectiveVideoSrc : item.sourceUrl;
    const started = startAndroidEmbeddedVideo(item, {
      overrideUrl: targetUrl,
      preferSwDecoder: decoderMode === 'SW',
      audioTrackIndex: typeof activeAudioTrackIndex === 'number' ? activeAudioTrackIndex : -1,
      subtitleTrackIndex: -1,
      backgroundPlay: backgroundPlayAllowed,
      resumeSec: resumeStart,
      playbackSpeed,
      volumePercent: isMuted || usingExternalAudioFile ? 0 : volumePercent,
      aspectMode,
    });
    if (started) {
      pendingResumeSeekRef.current = null;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setVideoPlaybackError(null);
    }

    return () => {
      disposed = true;
      delete window.__mxOnNativeVideoState;
      stopAndroidEmbeddedVideo();
    };
  }, [useNativeAndroidVideo, item.id, item.sourceUrl, videoRetryNonce, videoLoadStage]);

  // Sync transparent WebView stage & floating PiP mini-box bounds to native Android ExoPlayer underlay
  useEffect(() => {
    if (!useNativeAndroidVideo) return;
    const showVideoLayer = !minimized || isFloatingPipVideo;
    const isFullscreenLayer = showVideoLayer && !isFloatingPipVideo;
    document.documentElement.classList.toggle('mx-native-video-active', showVideoLayer);
    document.documentElement.classList.toggle('mx-native-video-fullscreen', isFullscreenLayer);

    if (!showVideoLayer) {
      controlAndroidEmbeddedVideo('visibility', {
        visible: false,
        backgroundPlay: backgroundPlayAllowed,
      });
      return () => {
        document.documentElement.classList.remove('mx-native-video-active', 'mx-native-video-fullscreen');
      };
    }

    if (!isFloatingPipVideo) {
      controlAndroidEmbeddedVideo('pipBounds', { fullscreen: true, visible: true });
      return () => {
        document.documentElement.classList.remove('mx-native-video-active', 'mx-native-video-fullscreen');
      };
    }

    const syncPipRect = () => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
      controlAndroidEmbeddedVideo('pipBounds', {
        fullscreen: false,
        visible: true,
        x: Math.round(rect.left * dpr),
        y: Math.round(rect.top * dpr),
        w: Math.round(rect.width * dpr),
        h: Math.round(rect.height * dpr),
      });
    };
    const raf = requestAnimationFrame(syncPipRect);
    const timer = window.setTimeout(syncPipRect, 120);
    const observer =
      typeof ResizeObserver !== 'undefined' && stageRef.current
        ? new ResizeObserver(() => syncPipRect())
        : null;
    if (observer && stageRef.current) {
      observer.observe(stageRef.current);
    }
    window.addEventListener('resize', syncPipRect);
    window.addEventListener('scroll', syncPipRect, true);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('resize', syncPipRect);
      window.removeEventListener('scroll', syncPipRect, true);
      document.documentElement.classList.remove('mx-native-video-active', 'mx-native-video-fullscreen');
    };
  }, [useNativeAndroidVideo, minimized, isFloatingPipVideo, backgroundPlayAllowed]);

  useEffect(() => {
    if (!useNativeAndroidVideo) return;
    controlAndroidEmbeddedVideo('aspect', { mode: aspectMode });
  }, [useNativeAndroidVideo, aspectMode]);

  useEffect(() => {
    if (!useNativeAndroidVideo) return;
    controlAndroidEmbeddedVideo('transform', {
      zoom: videoZoom,
      rotationDeg,
      mirrored: pictureSettings.mirrored,
    });
  }, [useNativeAndroidVideo, videoZoom, rotationDeg, pictureSettings.mirrored]);

  useEffect(() => {
    if (!useNativeAndroidVideo) return;
    controlAndroidEmbeddedVideo('backgroundPlay', { enabled: backgroundPlayAllowed });
  }, [useNativeAndroidVideo, backgroundPlayAllowed]);

  // Real <video> (plus hls.js / dash.js / FFmpeg live-remux for Live TV) initial resume seek, autoplay & continuous progress persistence
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!isRealMediaElement || useNativeAndroidAudio || useNativeAndroidVideo || !videoEl || !effectiveVideoSrc) return;

    let hls: Hls | null = null;
    let dashPlayer: dashjs.MediaPlayerClass | null = null;
    let lastHlsMediaRecoveryAt = 0;
    let stallWatchTimer: number | null = null;
    let recentStallTimestamps: number[] = [];
    let disposed = false;

    const reportLiveFailure = (mediaErrorCode: number, httpStatusOverride?: number) => {
      const resolvedHttpStatus = httpStatusOverride ?? liveProbeHttpStatus ?? undefined;
      const runningOnAndroid = isAndroidWebView();
      const baseDiag = diagnoseVideoPlaybackError({
        mediaErrorCode,
        filename: item.filename || item.title,
        sourceUrl: item.sourceUrl,
        videoWidth: videoEl.videoWidth,
        hasLoadedData: videoEl.readyState >= 2,
        isLiveStream: Boolean(item.isLiveStream),
        httpStatus: resolvedHttpStatus,
        failedStage: videoLoadStage,
        isAndroid: runningOnAndroid,
      });
      setVideoPlaybackError(baseDiag);

      if (
        item.isLiveStream &&
        item.sourceUrl &&
        /^https?:\/\//i.test(item.sourceUrl) &&
        resolvedHttpStatus === undefined
      ) {
        const params = new URLSearchParams({ url: item.sourceUrl });
        if (item.streamReferer) params.set('referer', item.streamReferer);
        if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
        if (item.streamCookie) params.set('cookie', item.streamCookie);
        if (item.streamOrigin) params.set('origin', item.streamOrigin);
        fetch(`/api/live-tv/probe?${params.toString()}`)
          .then((r) => r.json())
          .then((probe: { ok?: boolean; status?: number }) => {
            if (disposed) return;
            if (!probe.ok && typeof probe.status === 'number') {
              setLiveProbeHttpStatus(probe.status);
              setVideoPlaybackError(
                diagnoseVideoPlaybackError({
                  mediaErrorCode,
                  filename: item.filename || item.title,
                  sourceUrl: item.sourceUrl,
                  videoWidth: videoEl.videoWidth,
                  hasLoadedData: videoEl.readyState >= 2,
                  isLiveStream: true,
                  httpStatus: probe.status,
                  failedStage: videoLoadStage,
                  isAndroid: runningOnAndroid,
                })
              );
            }
          })
          .catch(() => {});
      }
    };

    const applyPendingResumeSeek = (): boolean => {
      if (item.isLiveStream) {
        pendingResumeSeekRef.current = null;
        return false;
      }
      const realDur =
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration
          : durationRef.current;
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        durationRef.current = videoEl.duration;
        setDurationSec(videoEl.duration);
      }

      const target = pendingResumeSeekRef.current;
      if (target !== null && target > 0) {
        const safeTarget = clampResumePosition(target, realDur);
        if (safeTarget <= 0) {
          pendingResumeSeekRef.current = null;
          return false;
        }
        try {
          if (videoEl.readyState >= 1 || videoEl.seekable.length > 0) {
            videoEl.currentTime = safeTarget;
            demoTimeRef.current = safeTarget;
            currentTimeRef.current = safeTarget;
            setCurrentTimeSec(safeTarget);
            if (videoEl.readyState >= 2 || Math.abs(videoEl.currentTime - safeTarget) < 1.5) {
              pendingResumeSeekRef.current = null;
            }
            return true;
          }
        } catch {
          // Retry on loadeddata / canplay
        }
      }
      return false;
    };

    const isMovieStream = item.id.startsWith('movie:') && !item.isLiveStream && item.kind === 'video';
    const prebufferTargetSec = TORRENT_ENGINE_CONFIG.prebufferTargetSec;
    let initialPrebufferComplete = !isMovieStream;
    let prebufferReleaseTimer: number | null = null;

    const computeBufferedAhead = (): number => {
      const t = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
      const buf = videoEl.buffered;
      for (let i = 0; i < buf.length; i++) {
        const start = buf.start(i);
        const end = buf.end(i);
        if (t >= start - 0.5 && t <= end + 0.5) {
          return Math.max(0, end - t);
        }
      }
      if (buf.length > 0 && t < 1) {
        return Math.max(0, buf.end(0) - t);
      }
      return 0;
    };

    const clearPrebufferTimer = () => {
      if (prebufferReleaseTimer !== null) {
        window.clearTimeout(prebufferReleaseTimer);
        prebufferReleaseTimer = null;
      }
    };

    if (isMovieStream) {
      setIsMovieBuffering(true);
      setPrebufferAheadSec(0);
      // Failsafe ceiling (15s) so linear remux streams without range-buffered reporting still begin cleanly
      prebufferReleaseTimer = window.setTimeout(() => {
        if (disposed || initialPrebufferComplete) return;
        initialPrebufferComplete = true;
        if (isPlayingRef.current && videoEl.readyState >= 2) {
          setIsMovieBuffering(false);
          ensureAudioGraph();
          audioCtxRef.current?.resume().catch(() => {});
          if (videoEl.paused) {
            videoEl.play().catch(() => {});
          }
        }
      }, 15_000);
    } else {
      setIsMovieBuffering(false);
      setPrebufferAheadSec(0);
    }

    const startPlayback = () => {
      if (!isPlayingRef.current) return;
      if (isMovieStream && !initialPrebufferComplete) {
        const ahead = computeBufferedAhead();
        setPrebufferAheadSec(ahead);
        const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : durationRef.current;
        if (!hasMetPrebufferTarget(ahead, prebufferTargetSec, dur, videoEl.currentTime)) {
          setIsMovieBuffering(true);
          return;
        }
        initialPrebufferComplete = true;
        clearPrebufferTimer();
      }
      setIsMovieBuffering(false);
      ensureAudioGraph();
      audioCtxRef.current?.resume().catch(() => {});
      if (videoEl.paused) {
        videoEl.play().catch(() => {
          isPlayingRef.current = false;
          setIsPlaying(false);
        });
      }
    };

    const readBufferedRanges = () => {
      const ranges: Array<{ start: number; end: number }> = [];
      for (let i = 0; i < videoEl.buffered.length; i++) {
        ranges.push({ start: videoEl.buffered.start(i), end: videoEl.buffered.end(i) });
      }
      return ranges;
    };

    const handleBufferProgress = () => {
      if (!item.isLiveStream) {
        const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : durationRef.current;
        setBufferedPct(computeBufferedAheadPercent(readBufferedRanges(), videoEl.currentTime, dur));
      }
      if (!isMovieStream) return;
      const ahead = computeBufferedAhead();
      setPrebufferAheadSec(ahead);
      if (!initialPrebufferComplete) {
        const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : durationRef.current;
        if (hasMetPrebufferTarget(ahead, prebufferTargetSec, dur, videoEl.currentTime)) {
          initialPrebufferComplete = true;
          clearPrebufferTimer();
          startPlayback();
        }
      }
    };

    const handleCanPlayThrough = () => {
      if (isMovieStream && !initialPrebufferComplete) {
        initialPrebufferComplete = true;
        clearPrebufferTimer();
      }
      clearStallWatch();
      applyPendingResumeSeek();
      startPlayback();
    };

    const clearStallWatch = () => {
      if (stallWatchTimer !== null) {
        window.clearTimeout(stallWatchTimer);
        stallWatchTimer = null;
      }
    };

    const handleLiveWaiting = () => {
      if (isMovieStream) {
        setIsMovieBuffering(true);
        setPrebufferAheadSec(computeBufferedAhead());
      }
      const isNetworkMedia =
        item.isLiveStream ||
        Boolean(item.sourceUrl && /^(\/|https?:\/\/)/i.test(item.sourceUrl));
      if (!isNetworkMedia || !isPlayingRef.current) return;
      clearStallWatch();
      stallWatchTimer = window.setTimeout(() => {
        if (disposed || !isPlayingRef.current) return;
        const now = Date.now();
        recentStallTimestamps = recentStallTimestamps.filter((ts) => now - ts < 16_000);
        recentStallTimestamps.push(now);

        // Nudge across minor timestamp/mux holes inside buffered ranges (avoid skipping seconds of music audio)
        const maxJumpSec = item.kind === 'audio' ? 0.5 : 6.0;
        const t = videoEl.currentTime;
        const buf = videoEl.buffered;
        for (let i = 0; i < buf.length; i++) {
          const start = buf.start(i);
          const end = buf.end(i);
          if (start > t && start - t < maxJumpSec && end - start > 0.35) {
            try {
              videoEl.currentTime = start + 0.08;
            } catch {
              // Ignore seek errors
            }
            break;
          }
        }

        if (hls) {
          if (recentStallTimestamps.length >= 2 && hls.levels.length > 1 && hls.currentLevel > 0) {
            hls.nextLevel = hls.currentLevel - 1;
          }
          hls.startLoad();
        }
        if (videoEl.paused && initialPrebufferComplete) {
          videoEl.play().catch(() => {});
        }
      }, item.isLiveStream ? 4200 : 3200);
    };

    const handleLivePlaying = () => {
      clearStallWatch();
      clearPrebufferTimer();
      initialPrebufferComplete = true;
      setIsMovieBuffering(false);
    };

    const handleLoadedMetadata = () => {
      setVideoPlaybackError(null);
      if (
        isAndroidWebView() &&
        item.kind === 'video' &&
        !manualOrientationRef.current &&
        videoEl.videoWidth > 0 &&
        videoEl.videoHeight > 0
      ) {
        const preferredMode: 'landscape' | 'portrait' =
          videoEl.videoHeight > videoEl.videoWidth ? 'portrait' : 'landscape';
        setAndroidOrientationMode(preferredMode);
        setAndroidScreenOrientation(preferredMode);
      }
      applyPendingResumeSeek();
      startPlayback();
    };

    let zeroWidthVerifyTimer: number | null = null;
    const clearZeroWidthTimer = () => {
      if (zeroWidthVerifyTimer !== null) {
        window.clearTimeout(zeroWidthVerifyTimer);
        zeroWidthVerifyTimer = null;
      }
    };

    const handleLoadedData = () => {
      clearZeroWidthTimer();
      if (item.kind === 'video' && !item.isLiveStream && videoEl.videoWidth === 0 && videoEl.readyState >= 2) {
        zeroWidthVerifyTimer = window.setTimeout(() => {
          if (disposed || videoEl.videoWidth > 0 || videoEl.readyState < 2) return;
          // If audio played but video is black screen due to unsupported video codec (e.g. HEVC 10-bit), auto-fallback to SW on desktop!
          const canUseSw =
            !isAndroidWebView() &&
            Boolean(
              item.filePath ||
                (item.sourceUrl &&
                  (item.sourceUrl.startsWith('http://') ||
                    item.sourceUrl.startsWith('https://') ||
                    item.sourceUrl.startsWith('/api/')))
            );
          if (canUseSw && videoLoadStage !== 'sw-remux' && decoderMode !== 'SW') {
            showNotice('Video track incompatible with HW — activating SW (FFmpeg) decoder...');
            setDecoderMode('SW');
            setVideoLoadStage('sw-remux');
            return;
          }
          setVideoPlaybackError(
            diagnoseVideoPlaybackError({
              filename: item.filename || item.title,
              sourceUrl: item.sourceUrl,
              videoWidth: videoEl.videoWidth,
              hasLoadedData: true,
              isAndroid: isAndroidWebView(),
            })
          );
        }, 350);
      } else {
        setVideoPlaybackError(null);
      }
      applyPendingResumeSeek();
      startPlayback();
    };

    const handleCanPlay = () => {
      clearStallWatch();
      applyPendingResumeSeek();
      startPlayback();
    };

    const handleVideoError = () => {
      clearStallWatch();
      clearZeroWidthTimer();
      const runningOnAndroid = isAndroidWebView();
      if (item.isLiveStream) {
        const errCode = videoEl.error?.code;
        const preferRemux = !runningOnAndroid && (errCode === 4 || errCode === 3);
        const nextLiveStage = resolveNextLiveTvFallbackStage(
          videoLoadStage,
          item.sourceUrl,
          preferRemux
        );
        if (nextLiveStage && (!runningOnAndroid || nextLiveStage !== 'remux')) {
          setVideoLoadStage(nextLiveStage);
          return;
        }
        reportLiveFailure(errCode ?? 4);
        return;
      }

      const errCode = videoEl.error?.code;
      const isAudioOnlyNoVideo =
        item.kind === 'video' && videoEl.readyState >= 2 && videoEl.videoWidth === 0;
      const isCodecOrDecodeError = errCode === 3 || isAudioOnlyNoVideo;
      const isFormatOrCodecError = errCode === 4 || isCodecOrDecodeError;

      // For external URLs failing at direct-cors or proxy (often due to CORS missing on errCode 4),
      // ALWAYS cascade through proxy -> direct-nocors before treating as a hard codec error.
      const shouldCascadeDirectFirst =
        (videoLoadStage === 'direct-cors' || videoLoadStage === 'proxy') &&
        Boolean(item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl.trim()));

      // Auto-fallback to SW (FFmpeg Compatibility Engine) on desktop only when codec failed after direct stages
      if (
        !runningOnAndroid &&
        !shouldCascadeDirectFirst &&
        isFormatOrCodecError &&
        videoLoadStage !== 'sw-remux' &&
        decoderMode !== 'SW'
      ) {
        const canUseSw = Boolean(
          item.filePath ||
            (item.sourceUrl &&
              (item.sourceUrl.startsWith('http://') ||
                item.sourceUrl.startsWith('https://') ||
                item.sourceUrl.startsWith('/api/')))
        );
        if (canUseSw) {
          showNotice('Incompatible codec detected — switching to SW (FFmpeg) Decoder...');
          setDecoderMode('SW');
          setVideoLoadStage('sw-remux');
          setVideoPlaybackError(null);
          return;
        }
      }

      // Auto-recover mid-playback decode/network glitches in-place inside PlayerModal before showing error UI
      const currentPos = Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 1
        ? videoEl.currentTime
        : currentTimeRef.current;
      if (
        (errCode === 3 || errCode === 2) &&
        currentPos > 1 &&
        (videoEl.videoWidth > 0 || videoEl.readyState >= 2)
      ) {
        const recoveryKey = `${item.id}|${item.sourceUrl || ''}`;
        if (midPlaybackRecoveryRef.current.key !== recoveryKey) {
          midPlaybackRecoveryRef.current = { key: recoveryKey, count: 0 };
        }
        if (midPlaybackRecoveryRef.current.count < 2) {
          midPlaybackRecoveryRef.current.count += 1;
          const jumpOffsetSec =
            errCode === 3 ? (midPlaybackRecoveryRef.current.count === 1 ? 0.5 : 1.5) : 0;
          pendingResumeSeekRef.current = Math.max(0, currentPos + jumpOffsetSec);
          setVideoPlaybackError(null);
          showNotice(
            errCode === 3
              ? 'Resuming past corrupt video frame...'
              : 'Reconnecting video stream...'
          );
          setVideoRetryNonce((n) => n + 1);
          return;
        }
      }

      const nextStage = resolveNextVideoFallbackStage(
        videoLoadStage,
        item.sourceUrl,
        !shouldCascadeDirectFirst && !runningOnAndroid && isFormatOrCodecError
      );
      if (nextStage && (!runningOnAndroid || nextStage !== 'sw-remux')) {
        setVideoLoadStage(nextStage);
        return;
      }
      const errWidth = videoEl.videoWidth;
      const errLoaded = videoEl.readyState >= 2;
      if (onSwitchMovieSourceRef.current) {
        showNotice('Source stalled — switching to next fast movie source...');
        void onSwitchMovieSourceRef.current(true).then((switched) => {
          if (disposed || switched) return;
          setVideoPlaybackError(
            diagnoseVideoPlaybackError({
              mediaErrorCode: errCode,
              filename: item.filename || item.title,
              sourceUrl: item.sourceUrl,
              videoWidth: errWidth,
              hasLoadedData: errLoaded,
              isLiveStream: false,
              isAndroid: runningOnAndroid,
            })
          );
        });
        return;
      }
      setVideoPlaybackError(
        diagnoseVideoPlaybackError({
          mediaErrorCode: errCode,
          filename: item.filename || item.title,
          sourceUrl: item.sourceUrl,
          videoWidth: errWidth,
          hasLoadedData: errLoaded,
          isLiveStream: false,
          isAndroid: runningOnAndroid,
        })
      );
    };

    const handleTimeUpdate = () => {
      clearStallWatch();
      if (pendingResumeSeekRef.current !== null && videoEl.currentTime < 1) {
        if (applyPendingResumeSeek()) return;
      }
      const t = videoEl.currentTime;
      demoTimeRef.current = t;
      currentTimeRef.current = t;

      const jumpTo = !item.isLiveStream ? evaluateAbRepeat(t, pointARef.current, pointBRef.current) : null;
      if (jumpTo !== null) {
        videoEl.currentTime = jumpTo;
        lastSyncedVideoSecRef.current = jumpTo;
        setCurrentTimeSec(jumpTo);
        return;
      }

      const now = performance.now();
      const crossedSecond = Math.floor(t) !== Math.floor(lastSyncedVideoSecRef.current);
      const needsSubtitleTick = now - lastUiSyncRef.current >= 220;
      if (crossedSecond || needsSubtitleTick) {
        lastSyncedVideoSecRef.current = t;
        lastUiSyncRef.current = now;
        setCurrentTimeSec(t);
        if (!item.isLiveStream) {
          const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : durationRef.current;
          setBufferedPct(computeBufferedAheadPercent(readBufferedRanges(), t, dur));
        }
      }

      if (externalAudioRef.current && usingExternalAudioFileRef.current) {
        const targetExt = Math.max(0, t + (Number.isFinite(audioSyncOffsetMsRef.current) ? audioSyncOffsetMsRef.current : 0) / 1000);
        if (Number.isFinite(targetExt) && Math.abs(externalAudioRef.current.currentTime - targetExt) > 0.45) {
          externalAudioRef.current.currentTime = targetExt;
        }
      }

      if (!item.isLiveStream && now - lastSavedProgressAtRef.current >= 2000) {
        lastSavedProgressAtRef.current = now;
        onProgressUpdateRef.current?.(item.id, t, durationRef.current);
      }
    };

    const handlePlay = () => {
      isPlayingRef.current = true;
      setIsPlaying(true);
      setVideoPlaybackError(null);
      ensureAudioGraph();
      audioCtxRef.current?.resume().catch(() => {});
    };

    const handlePause = () => {
      clearStallWatch();
      isPlayingRef.current = false;
      setIsPlaying(false);
      if (externalAudioRef.current && usingExternalAudioFileRef.current && !externalAudioRef.current.paused) {
        externalAudioRef.current.pause();
      }
      if (!item.isLiveStream) {
        onProgressUpdateRef.current?.(item.id, videoEl.currentTime, durationRef.current);
      }
    };

    const handleEnded = () => {
      clearStallWatch();
      if (item.isLiveStream) return;
      isPlayingRef.current = false;
      setIsPlaying(false);
      onProgressUpdateRef.current?.(item.id, durationRef.current, durationRef.current);
      trackEndedRef.current();
    };

    videoEl.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl.addEventListener('durationchange', handleLoadedMetadata);
    videoEl.addEventListener('loadeddata', handleLoadedData);
    videoEl.addEventListener('canplay', handleCanPlay);
    videoEl.addEventListener('canplaythrough', handleCanPlayThrough);
    videoEl.addEventListener('progress', handleBufferProgress);
    videoEl.addEventListener('waiting', handleLiveWaiting);
    videoEl.addEventListener('stalled', handleLiveWaiting);
    videoEl.addEventListener('playing', handleLivePlaying);
    videoEl.addEventListener('error', handleVideoError);
    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('play', handlePlay);
    videoEl.addEventListener('pause', handlePause);
    videoEl.addEventListener('ended', handleEnded);

    if (useHlsJs && effectiveVideoSrc) {
      try {
        hls = new Hls({
          enableWorker: true,
          // Disable LL-HLS aggressive edge chasing so standard 1080p IPTV segments buffer smoothly without stuttering
          lowLatencyMode: false,
          backBufferLength: item.isLiveStream ? 20 : 90,
          maxBufferLength: item.isLiveStream ? 24 : 30,
          maxMaxBufferLength: item.isLiveStream ? 48 : 60,
          maxBufferSize: 80 * 1000 * 1000,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          maxBufferHole: 0.6,
          nudgeOffset: 0.2,
          nudgeMaxRetry: 8,
          startFragPrefetch: true,
          abrEwmaDefaultEstimate:
            item.isLiveStream && /1080|2160|4k|fhd/i.test(item.resolution) ? 5_000_000 : 2_500_000,
          abrBandWidthFactor: 0.85,
          abrBandWidthUpFactor: 0.65,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 500,
          fragLoadingMaxRetryTimeout: 12000,
          manifestLoadingMaxRetry: 4,
          levelLoadingMaxRetry: 4,
        });
        hls.loadSource(effectiveVideoSrc);
        hls.attachMedia(videoEl);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          setVideoPlaybackError(null);
          startPlayback();
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;

          const isHardCodecError =
            data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR ||
            data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR;

          const now = Date.now();
          if (
            data.type === Hls.ErrorTypes.MEDIA_ERROR &&
            !isHardCodecError &&
            now - lastHlsMediaRecoveryAt > 15_000
          ) {
            lastHlsMediaRecoveryAt = now;
            hls?.recoverMediaError();
            return;
          }

          const hlsHttpStatus =
            typeof data.response?.code === 'number' && data.response.code >= 400
              ? data.response.code
              : undefined;
          const isTerminalHttpStatus =
            typeof hlsHttpStatus === 'number' &&
            (hlsHttpStatus === 401 ||
              hlsHttpStatus === 403 ||
              hlsHttpStatus === 404 ||
              hlsHttpStatus === 410 ||
              hlsHttpStatus === 415 ||
              hlsHttpStatus === 429 ||
              hlsHttpStatus === 451 ||
              hlsHttpStatus >= 500);

          if (item.isLiveStream && videoLoadStage === 'proxy' && isTerminalHttpStatus && hlsHttpStatus) {
            setLiveProbeHttpStatus(hlsHttpStatus);
            reportLiveFailure(2, hlsHttpStatus);
            return;
          }

          const isCodecOrManifestIssue =
            isHardCodecError ||
            data.details === Hls.ErrorDetails.BUFFER_APPEND_ERROR ||
            data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
            data.details === Hls.ErrorDetails.LEVEL_PARSING_ERROR;

          const runningOnAndroid = isAndroidWebView();
          const nextStage = item.isLiveStream
            ? resolveNextLiveTvFallbackStage(
                videoLoadStage,
                item.sourceUrl,
                !runningOnAndroid && isCodecOrManifestIssue
              )
            : resolveNextVideoFallbackStage(videoLoadStage, item.sourceUrl);
          if (nextStage && (!runningOnAndroid || (nextStage !== 'remux' && nextStage !== 'sw-remux'))) {
            setVideoLoadStage(nextStage);
            return;
          }
          const errCode =
            data.type === Hls.ErrorTypes.NETWORK_ERROR && !isCodecOrManifestIssue ? 2 : 4;
          if (item.isLiveStream) {
            reportLiveFailure(errCode, hlsHttpStatus);
          } else {
            setVideoPlaybackError(
              diagnoseVideoPlaybackError({
                mediaErrorCode: errCode,
                filename: item.filename || item.title,
                sourceUrl: item.sourceUrl,
                videoWidth: videoEl.videoWidth,
                hasLoadedData: videoEl.readyState >= 2,
                isLiveStream: false,
                isAndroid: runningOnAndroid,
              })
            );
          }
        });
      } catch {
        const runningOnAndroid = isAndroidWebView();
        const nextStage = item.isLiveStream
          ? resolveNextLiveTvFallbackStage(videoLoadStage, item.sourceUrl, !runningOnAndroid)
          : resolveNextVideoFallbackStage(videoLoadStage, item.sourceUrl, !runningOnAndroid);
        if (nextStage && (!runningOnAndroid || (nextStage !== 'remux' && nextStage !== 'sw-remux'))) {
          setVideoLoadStage(nextStage);
        } else {
          setVideoPlaybackError(
            diagnoseVideoPlaybackError({
              mediaErrorCode: 4,
              filename: item.filename || item.title,
              sourceUrl: item.sourceUrl,
              videoWidth: videoEl.videoWidth,
              hasLoadedData: videoEl.readyState >= 2,
              isLiveStream: Boolean(item.isLiveStream),
              isAndroid: runningOnAndroid,
            })
          );
        }
      }
    } else if (useDashJs && effectiveVideoSrc) {
      try {
        dashPlayer = dashjs.MediaPlayer().create();
        dashPlayer.updateSettings({
          debug: { logLevel: dashjs.Debug.LOG_LEVEL_NONE },
          streaming: {
            buffer: {
              fastSwitchEnabled: true,
              bufferTimeAtTopQuality: 20,
              bufferTimeAtTopQualityLongForm: 20,
              bufferTimeDefault: 16,
            },
            delay: { liveDelay: 12 },
            retryAttempts: { MPD: 2, MediaSegment: 3 },
          },
        });
        dashPlayer.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          setVideoPlaybackError(null);
          startPlayback();
        });
        dashPlayer.on(dashjs.MediaPlayer.events.ERROR, (ev) => {
          const dashErr = (
            ev as {
              error?: {
                code?: number;
                message?: string;
                data?: { response?: { status?: number } };
              };
            }
          )?.error;
          const errCode = dashErr?.code;
          const rawMsg = typeof dashErr?.message === 'string' ? dashErr.message : '';
          const msgStatusMatch = rawMsg.match(/(?:status(?:\s+code)?|http)\s*[:=]?\s*(\d{3})\b/i);
          const dashHttpStatus =
            (typeof dashErr?.data?.response?.status === 'number' && dashErr.data.response.status >= 400
              ? dashErr.data.response.status
              : undefined) ??
            (msgStatusMatch ? Number(msgStatusMatch[1]) : undefined);
          const isTerminalHttpStatus =
            typeof dashHttpStatus === 'number' &&
            (dashHttpStatus === 401 ||
              dashHttpStatus === 403 ||
              dashHttpStatus === 404 ||
              dashHttpStatus === 410 ||
              dashHttpStatus === 415 ||
              dashHttpStatus === 429 ||
              dashHttpStatus === 451 ||
              dashHttpStatus >= 500);

          if (item.isLiveStream && videoLoadStage === 'proxy') {
            if (isTerminalHttpStatus && dashHttpStatus) {
              setLiveProbeHttpStatus(dashHttpStatus);
              reportLiveFailure(2, dashHttpStatus);
              return;
            }
            // Probe upstream before attempting FFmpeg remux so 451/403/5xx streams never masquerade as Codec Issues
            if (item.sourceUrl && /^https?:\/\//i.test(item.sourceUrl)) {
              const params = new URLSearchParams({ url: item.sourceUrl });
              if (item.streamReferer) params.set('referer', item.streamReferer);
              if (item.streamUserAgent) params.set('ua', item.streamUserAgent);
              if (item.streamCookie) params.set('cookie', item.streamCookie);
              if (item.streamOrigin) params.set('origin', item.streamOrigin);
              fetch(`/api/live-tv/probe?${params.toString()}`)
                .then((r) => r.json())
                .then((probe: { ok?: boolean; status?: number }) => {
                  if (disposed) return;
                  if (!probe.ok && typeof probe.status === 'number') {
                    setLiveProbeHttpStatus(probe.status);
                    reportLiveFailure(2, probe.status);
                  } else if (item.streamClearKey) {
                    // Unkeyed FFmpeg cannot decrypt ClearKey CENC segments; report accurate playback issue
                    reportLiveFailure(4, dashHttpStatus);
                  } else {
                    setVideoLoadStage('remux');
                  }
                })
                .catch(() => {
                  if (!disposed) reportLiveFailure(2, dashHttpStatus);
                });
              return;
            }
          }

          const runningOnAndroid = isAndroidWebView();
          const isMediaOrCodecErr = errCode === 20 || errCode === 22 || errCode === 10;
          const nextStage = item.isLiveStream
            ? resolveNextLiveTvFallbackStage(
                videoLoadStage,
                item.sourceUrl,
                !runningOnAndroid && isMediaOrCodecErr
              )
            : resolveNextVideoFallbackStage(videoLoadStage, item.sourceUrl);
          if (nextStage && (!runningOnAndroid || (nextStage !== 'remux' && nextStage !== 'sw-remux'))) {
            setVideoLoadStage(nextStage);
            return;
          }
          if (item.isLiveStream) {
            reportLiveFailure(isMediaOrCodecErr ? 4 : 2, dashHttpStatus);
          } else {
            setVideoPlaybackError(
              diagnoseVideoPlaybackError({
                mediaErrorCode: isMediaOrCodecErr ? 4 : 2,
                filename: item.filename || item.title,
                sourceUrl: item.sourceUrl,
                videoWidth: videoEl.videoWidth,
                hasLoadedData: videoEl.readyState >= 2,
                isLiveStream: false,
                isAndroid: runningOnAndroid,
              })
            );
          }
        });
        if (item.streamClearKey?.kid && item.streamClearKey?.key) {
          const kidB64 = hexToBase64Url(item.streamClearKey.kid);
          const keyB64 = hexToBase64Url(item.streamClearKey.key);
          dashPlayer.setProtectionData({
            'org.w3.clearkey': {
              clearkeys: {
                [kidB64]: keyB64,
              },
            },
          });
        }
        dashPlayer.initialize(videoEl, effectiveVideoSrc, isPlayingRef.current);
      } catch {
        const runningOnAndroid = isAndroidWebView();
        const nextStage = item.isLiveStream
          ? resolveNextLiveTvFallbackStage(videoLoadStage, item.sourceUrl, !runningOnAndroid)
          : resolveNextVideoFallbackStage(videoLoadStage, item.sourceUrl, !runningOnAndroid);
        if (nextStage && (!runningOnAndroid || (nextStage !== 'remux' && nextStage !== 'sw-remux'))) {
          setVideoLoadStage(nextStage);
        } else {
          setVideoPlaybackError(
            diagnoseVideoPlaybackError({
              mediaErrorCode: 4,
              filename: item.filename || item.title,
              sourceUrl: item.sourceUrl,
              videoWidth: videoEl.videoWidth,
              hasLoadedData: videoEl.readyState >= 2,
              isLiveStream: Boolean(item.isLiveStream),
              isAndroid: runningOnAndroid,
            })
          );
        }
      }
    } else if (videoRetryNonce !== handledRetryNonceRef.current) {
      handledRetryNonceRef.current = videoRetryNonce;
      try {
        videoEl.load();
      } catch {
        // Ignore reload errors
      }
    } else if (videoEl.readyState >= 1) {
      // Handle already-ready media element (e.g. cached blob URL)
      applyPendingResumeSeek();
      startPlayback();
    }

    return () => {
      disposed = true;
      clearZeroWidthTimer();
      clearStallWatch();
      clearPrebufferTimer();
      setIsMovieBuffering(false);
      if (!item.isLiveStream) {
        onProgressUpdateRef.current?.(item.id, videoEl.currentTime || currentTimeRef.current, durationRef.current);
      }
      videoEl.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl.removeEventListener('durationchange', handleLoadedMetadata);
      videoEl.removeEventListener('loadeddata', handleLoadedData);
      videoEl.removeEventListener('canplay', handleCanPlay);
      videoEl.removeEventListener('canplaythrough', handleCanPlayThrough);
      videoEl.removeEventListener('progress', handleBufferProgress);
      videoEl.removeEventListener('waiting', handleLiveWaiting);
      videoEl.removeEventListener('stalled', handleLiveWaiting);
      videoEl.removeEventListener('playing', handleLivePlaying);
      videoEl.removeEventListener('error', handleVideoError);
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('play', handlePlay);
      videoEl.removeEventListener('pause', handlePause);
      videoEl.removeEventListener('ended', handleEnded);
      if (hls) {
        hls.destroy();
        hls = null;
      }
      if (dashPlayer) {
        dashPlayer.destroy();
        dashPlayer = null;
      }
    };
  }, [isRealMediaElement, useHlsJs, useDashJs, effectiveVideoSrc, item.id, item.kind, item.filename, item.title, item.sourceUrl, item.isLiveStream, item.streamReferer, item.streamUserAgent, item.streamCookie, item.streamOrigin, item.streamClearKey, item.resolution, liveProbeHttpStatus, videoLoadStage, videoRetryNonce]);

  // Poll live peer count & download speed only while buffering a movie torrent stream
  useEffect(() => {
    if (!isMovieBuffering || !activeTorrentInfoHash || minimized || videoPlaybackError) {
      return;
    }
    let cancelled = false;
    const pollStatus = async () => {
      try {
        const res = await fetch(
          `/api/movies/torrent-status/${encodeURIComponent(activeTorrentInfoHash)}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          peers?: number;
          downloadSpeedBytesPerSec?: number;
        };
        if (!cancelled) {
          setTorrentTelemetry({
            peers: Math.max(0, Number(data.peers) || 0),
            downloadSpeedBytesPerSec: Math.max(0, Number(data.downloadSpeedBytesPerSec) || 0),
          });
        }
      } catch {
        // Non-fatal telemetry poll failure
      }
    };
    void pollStatus();
    const timer = window.setInterval(() => {
      void pollStatus();
    }, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isMovieBuffering, activeTorrentInfoHash, minimized, videoPlaybackError]);

  // Flush progress on browser pagehide / unload so abrupt refreshes never lose resume timestamps
  useEffect(() => {
    const flushProgress = () => {
      onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
    };
    window.addEventListener('pagehide', flushProgress);
    window.addEventListener('beforeunload', flushProgress);
    return () => {
      flushProgress();
      window.removeEventListener('pagehide', flushProgress);
      window.removeEventListener('beforeunload', flushProgress);
    };
  }, [item.id]);

  // Keep-alive silent <audio> for demo audio / BG play so OS notification & lock screen controls activate
  useEffect(() => {
    const kaEl = keepAliveAudioRef.current;
    if (!kaEl) return;
    if (!isRealMediaElement && backgroundPlayAllowed && isPlaying) {
      kaEl.volume = 1;
      kaEl.muted = false;
      kaEl.play().catch(() => {});
    } else if (!kaEl.paused) {
      kaEl.pause();
    }
  }, [isRealMediaElement, backgroundPlayAllowed, isPlaying, item.id]);

  // Track-ended handler kept fresh via ref without scheduling passive effects per frame
  trackEndedRef.current = () => {
    if (repeatMode === 'one') {
      endedFiredForTrackIdRef.current = null;
      demoTimeRef.current = 0;
      currentTimeRef.current = 0;
      setCurrentTimeSec(0);
      if (useNativeAndroidAudio) {
        sendAndroidNativeAudioControl('seek', 0);
        sendAndroidNativeAudioControl('play');
      } else if (useNativeAndroidVideo) {
        controlAndroidEmbeddedVideo('seek', { sec: 0 });
        controlAndroidEmbeddedVideo('play');
      } else {
        if (videoRef.current) {
          videoRef.current.currentTime = 0;
          videoRef.current.play().catch(() => {});
        }
        if (externalAudioRef.current && usingExternalAudioFile) {
          externalAudioRef.current.currentTime = 0;
          externalAudioRef.current.play().catch(() => {});
        }
      }
      setIsPlaying(true);
      return;
    }

    if (endedFiredForTrackIdRef.current === item.id) return;
    endedFiredForTrackIdRef.current = item.id;

    const hasMoreToPlay =
      queueItems.length > 1 || (queueItems.length === 1 && repeatMode === 'all');
    if (onNextTrack && hasMoreToPlay) {
      onNextTrack(durationSec, true);
    } else {
      setIsPlaying(false);
      demoTimeRef.current = durationSec;
      currentTimeRef.current = durationSec;
      setCurrentTimeSec(durationSec);
      onProgressUpdateRef.current?.(item.id, durationSec, durationSec);
    }
  };

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && !backgroundPlayAllowed && !document.pictureInPictureElement) {
        videoRef.current?.pause();
        externalAudioRef.current?.pause();
        keepAliveAudioRef.current?.pause();
        setIsPlaying(false);
        onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
      } else if (!document.hidden && isPlayingRef.current) {
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [backgroundPlayAllowed, item.id]);

  // Register MediaSession & Android native lock-screen/notification controls cleanly without re-creating every frame
  useEffect(() => {
    const handleMediaPlay = () => {
      if (useNativeAndroidAudio) {
        sendAndroidNativeAudioControl('play');
        isPlayingRef.current = true;
        setIsPlaying(true);
        return;
      }
      if (useNativeAndroidVideo) {
        controlAndroidEmbeddedVideo('play');
        isPlayingRef.current = true;
        setIsPlaying(true);
        return;
      }
      ensureAudioGraph();
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      if (videoRef.current && isRealMediaElement) {
        videoRef.current.play().catch(() => {
          isPlayingRef.current = false;
          setIsPlaying(false);
        });
      }
      if (!isRealMediaElement && backgroundPlayAllowed) {
        keepAliveAudioRef.current?.play().catch(() => {});
      }
    };
    const handleMediaPause = () => {
      if (useNativeAndroidAudio) {
        sendAndroidNativeAudioControl('pause');
      }
      if (useNativeAndroidVideo) {
        controlAndroidEmbeddedVideo('pause');
      }
      videoRef.current?.pause();
      externalAudioRef.current?.pause();
      keepAliveAudioRef.current?.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
      onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
    };
    const handleMediaStop = () => {
      if (useNativeAndroidAudio) {
        sendAndroidNativeAudioControl('stop');
      }
      if (useNativeAndroidVideo) {
        stopAndroidEmbeddedVideo();
      }
      videoRef.current?.pause();
      externalAudioRef.current?.pause();
      keepAliveAudioRef.current?.pause();
      setIsPlaying(false);
      clearAndroidMediaPlayback();
      onCloseRef.current(currentTimeRef.current, durationRef.current);
    };

    if (typeof window !== 'undefined') {
      window.__mxOnMediaControlAction = (action: string, seekSec?: number) => {
        switch (action) {
          case 'play':
            handleMediaPlay();
            break;
          case 'pause':
            handleMediaPause();
            break;
          case 'prev':
            onPrevTrackRef.current?.(currentTimeRef.current);
            break;
          case 'next':
            onNextTrackRef.current?.(currentTimeRef.current, false);
            break;
          case 'seekto':
            if (typeof seekSec === 'number' && Number.isFinite(seekSec)) {
              seekToRef.current(seekSec);
            }
            break;
          case 'stop':
            handleMediaStop();
            break;
          default:
            break;
        }
      };
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        const ms = navigator.mediaSession;
        if (typeof MediaMetadata !== 'undefined') {
          const resolvedTitle = musicDisplay?.title || trackMeta.primaryTitle;
          const resolvedArtist =
            item.kind === 'audio'
              ? musicDisplay?.artist || musicDisplay?.subtitle || item.folder
              : item.folder;
          const resolvedAlbum =
            item.album || (item.kind === 'audio' ? item.folder || 'MX Studio Music' : 'MX Studio Video');
          const artwork = buildMediaSessionArtwork(
            effectiveAudioArtwork || item.thumbnailUrl,
            typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
          );
          ms.metadata = new MediaMetadata({
            title: resolvedTitle,
            artist: resolvedArtist,
            album: resolvedAlbum,
            artwork,
          });
        }
        ms.setActionHandler('play', handleMediaPlay);
        ms.setActionHandler('pause', handleMediaPause);
        ms.setActionHandler('stop', handleMediaStop);
        ms.setActionHandler(
          'previoustrack',
          onPrevTrackRef.current ? () => onPrevTrackRef.current?.(currentTimeRef.current) : null
        );
        ms.setActionHandler(
          'nexttrack',
          onNextTrackRef.current ? () => onNextTrackRef.current?.(currentTimeRef.current, false) : null
        );
        ms.setActionHandler('seekbackward', (details) => {
          const step = details?.seekOffset ?? settings.seekStepSec;
          seekToRef.current(currentTimeRef.current - step);
        });
        ms.setActionHandler('seekforward', (details) => {
          const step = details?.seekOffset ?? settings.seekStepSec;
          seekToRef.current(currentTimeRef.current + step);
        });
        ms.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            seekToRef.current(details.seekTime);
          }
        });
      } catch {
        // Ignore browsers with partial MediaSession support
      }
    }

    return () => {
      if (typeof window !== 'undefined') {
        delete window.__mxOnMediaControlAction;
      }
    };
  }, [
    item.id,
    item.title,
    item.artist,
    item.album,
    item.folder,
    item.kind,
    item.thumbnailUrl,
    effectiveAudioArtwork,
    musicDisplay,
    trackMeta.primaryTitle,
    isRealMediaElement,
    backgroundPlayAllowed,
    settings.seekStepSec,
  ]);

  // Sync Web MediaSession + Android native Foreground Notification & Lock Screen state (and tick gently while playing)
  useEffect(() => {
    const resolvedTitle = musicDisplay?.title || trackMeta.primaryTitle;
    const resolvedArtist =
      item.kind === 'audio'
        ? musicDisplay?.artist || musicDisplay?.subtitle || item.folder
        : item.folder;
    const resolvedAlbum =
      item.album || (item.kind === 'audio' ? item.folder || 'MX Studio Music' : 'MX Studio Video');
    const resolvedArtwork = effectiveAudioArtwork || item.thumbnailUrl || '';

    const pushPositionAndState = () => {
      const safeDur = Number.isFinite(durationRef.current) && durationRef.current > 0 ? durationRef.current : 0;
      const safePos = safeDur > 0 ? Math.max(0, Math.min(safeDur, currentTimeRef.current)) : Math.max(0, currentTimeRef.current);

      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try {
          const ms = navigator.mediaSession;
          ms.playbackState = isPlaying ? 'playing' : 'paused';
          if (
            !item.isLiveStream &&
            typeof ms.setPositionState === 'function' &&
            safeDur > 0
          ) {
            ms.setPositionState({
              duration: safeDur,
              playbackRate: playbackSpeed || 1,
              position: safePos,
            });
          }
        } catch {
          // Ignore partial MediaSession implementations
        }
      }

      if (backgroundPlayAllowed && !useNativeAndroidAudio && !useNativeAndroidVideo) {
        syncAndroidMediaPlayback({
          title: resolvedTitle,
          artist: resolvedArtist,
          album: resolvedAlbum,
          artworkUrl: resolvedArtwork,
          isPlaying,
          positionSec: safePos,
          durationSec: item.isLiveStream ? 0 : safeDur,
          playbackSpeed: playbackSpeed || 1,
          canPrev: Boolean(onPrevTrackRef.current),
          canNext: Boolean(onNextTrackRef.current),
        });
      }
    };

    pushPositionAndState();

    if (!isPlaying) return;
    const interval = window.setInterval(pushPositionAndState, 2000);
    return () => window.clearInterval(interval);
  }, [
    isPlaying,
    durationSec,
    playbackSpeed,
    item.id,
    item.isLiveStream,
    item.kind,
    item.album,
    item.folder,
    item.thumbnailUrl,
    effectiveAudioArtwork,
    musicDisplay,
    trackMeta.primaryTitle,
    backgroundPlayAllowed,
    useNativeAndroidAudio,
    useNativeAndroidVideo,
  ]);

  // Demo Canvas Motion Cinema Engine & Timeline Ticker (skipped completely for real HTMLMediaElement playback)
  useEffect(() => {
    if (isRealMediaElement) return;
    let rafId = 0;
    let lastTs = performance.now();

    const img = new Image();
    let disposed = false;

    const renderFrame = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (isPlaying) {
        let next = demoTimeRef.current + dt * playbackSpeed;
        const loopTarget = evaluateAbRepeat(next, pointASec, pointBSec);
        if (loopTarget !== null) {
          next = loopTarget;
          demoTimeRef.current = next;
          currentTimeRef.current = next;
          setCurrentTimeSec(next);
          lastUiSyncRef.current = now;
        } else {
          if (next >= durationSec) {
            trackEndedRef.current();
          } else {
            demoTimeRef.current = next;
            currentTimeRef.current = next;
            if (externalAudioRef.current && usingExternalAudioFileRef.current) {
              const targetExt = Math.max(0, next + audioSyncOffsetMsRef.current / 1000);
              if (Math.abs(externalAudioRef.current.currentTime - targetExt) > 0.45) {
                externalAudioRef.current.currentTime = targetExt;
              }
            }
            if (now - lastUiSyncRef.current >= 250) {
              lastUiSyncRef.current = now;
              setCurrentTimeSec(next);
            }
            if (now - lastSavedProgressAtRef.current >= 2000) {
              lastSavedProgressAtRef.current = now;
              onProgressUpdateRef.current?.(item.id, next, durationSec);
            }
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas && !minimized && !document.hidden && item.kind !== 'audio') {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          const isAudioCanvas = item.sceneTheme === 'audio';

          ctx.fillStyle = '#050608';
          ctx.fillRect(0, 0, w, h);

          if (img.complete && img.naturalWidth > 0) {
            const t = isPlaying ? now * 0.00035 : 0;
            const scale = aspectMode === 'crop' ? 1.18 : 1.06 + Math.sin(t) * 0.03;
            const drawW = w * scale;
            const drawH = h * scale;
            const offsetX = (w - drawW) / 2 + Math.sin(t * 0.8) * 14;
            const offsetY = (h - drawH) / 2 + Math.cos(t * 0.6) * 8;
            ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
          }

          if (isAudioCanvas) {
            ctx.fillStyle = 'rgba(5, 6, 8, 0.72)';
            ctx.fillRect(0, 0, w, h);

            const analyser = analyserRef.current;
            const bins = analyserBinsRef.current;
            let hasLiveSpectrum = false;
            if (analyser && bins && isPlaying) {
              analyser.getByteFrequencyData(bins);
              for (let k = 0; k < Math.min(24, bins.length); k++) {
                if (bins[k] > 2) {
                  hasLiveSpectrum = true;
                  break;
                }
              }
            }

            const barCount = 44;
            const barWidth = (w * 0.72) / barCount;
            const startX = w * 0.14;
            const barGrad = ctx.createLinearGradient(0, h * 0.24, 0, h * 0.78);
            barGrad.addColorStop(0, 'rgba(245, 158, 11, 0.92)');
            barGrad.addColorStop(0.52, 'rgba(16, 185, 129, 0.90)');
            barGrad.addColorStop(1, 'rgba(34, 211, 238, 0.85)');

            for (let i = 0; i < barCount; i++) {
              const eqIdx = Math.min(9, Math.floor((i / barCount) * 10));
              const eqBoost = 1 + (effectiveEqGains[eqIdx] ?? 0) * 0.045;
              let amp: number;
              if (hasLiveSpectrum && bins) {
                const binIdx = Math.min(bins.length - 1, Math.floor((i / barCount) * bins.length * 0.72));
                amp = Math.max(0.12, (bins[binIdx] / 255) * 1.15) * eqBoost;
              } else {
                const phase = (isPlaying ? now * 0.004 * playbackSpeed : 0.8) + i * 0.42;
                amp =
                  (0.18 + 0.54 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.5))) * eqBoost;
              }
              const barH = Math.min(h * 0.46, h * 0.36 * amp);
              const bx = startX + i * barWidth + 2;
              const bw = Math.max(3, barWidth - 5);
              const by = h * 0.52 - barH / 2;
              ctx.fillStyle = barGrad;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(bx, by, bw, barH, bw / 2);
                ctx.fill();
              } else {
                ctx.fillRect(bx, by, bw, barH);
              }
            }
          } else {
            const grad = ctx.createLinearGradient(0, h * 0.6, 0, h);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(1, 'rgba(0,0,0,0.45)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, h * 0.6, w, h * 0.4);
          }
        }
      }

      if (isPlaying && !document.hidden && (!minimized || !isRealMediaElement)) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    // Fallback timer keeps demo song progress & track-end advancing smoothly while screen is locked / app backgrounded
    let bgTickId = 0;
    let lastBgTs = Date.now();
    const syncTimerMode = () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      if (bgTickId) {
        window.clearInterval(bgTickId);
        bgTickId = 0;
      }
      if (document.hidden && isPlaying && backgroundPlayAllowed) {
        lastBgTs = Date.now();
        bgTickId = window.setInterval(() => {
          if (disposed || !isPlaying) return;
          const nowWall = Date.now();
          const dtSec = Math.min(1.5, (nowWall - lastBgTs) / 1000);
          lastBgTs = nowWall;
          let next = demoTimeRef.current + dtSec * playbackSpeed;
          const loopTarget = evaluateAbRepeat(next, pointASec, pointBSec);
          if (loopTarget !== null) {
            next = loopTarget;
            demoTimeRef.current = next;
            currentTimeRef.current = next;
          } else if (next >= durationSec) {
            trackEndedRef.current();
          } else {
            demoTimeRef.current = next;
            currentTimeRef.current = next;
            const pNow = performance.now();
            if (pNow - lastSavedProgressAtRef.current >= 2000) {
              lastSavedProgressAtRef.current = pNow;
              onProgressUpdateRef.current?.(item.id, next, durationSec);
            }
          }
        }, 250);
      } else if (!document.hidden && isPlaying && (!minimized || !isRealMediaElement)) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(renderFrame);
      } else if (!document.hidden) {
        renderFrame(performance.now());
      }
    };

    if (item.thumbnailUrl && item.kind !== 'audio') {
      img.onload = () => {
        if (!disposed && !document.hidden && (!isPlaying || minimized)) {
          renderFrame(performance.now());
        }
      };
      img.src = item.thumbnailUrl;
    }

    syncTimerMode();
    document.addEventListener('visibilitychange', syncTimerMode);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', syncTimerMode);
      cancelAnimationFrame(rafId);
      if (bgTickId) window.clearInterval(bgTickId);
    };
  }, [
    isRealMediaElement,
    isPlaying,
    playbackSpeed,
    durationSec,
    pointASec,
    pointBSec,
    item.id,
    item.thumbnailUrl,
    item.kind,
    item.sceneTheme,
    aspectMode,
    effectiveEqGains,
    minimized,
    backgroundPlayAllowed,
  ]);

  // Cleanup URLs, timers, and AudioContext strictly on unmount.
  // Do NOT clear Android MediaPlaybackService here: track switches remount PlayerModal by key,
  // and stopping the service during transition killed background playback between songs.
  useEffect(() => {
    return () => {
      setLiveAnalyserNode(null);
      onAnalyserReadyRef.current?.(null);
      if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
      if (noticeTimeoutRef.current) window.clearTimeout(noticeTimeoutRef.current);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
      customAudioTracksRef.current.forEach((t) => {
        if (t.url.startsWith('blob:')) URL.revokeObjectURL(t.url);
      });
    };
  }, []);

  const handleExitPlayer = () => {
    onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
    if (shouldMinimizeOnBackExit(item.kind, videoBgPlay, isPlayingRef.current) && onMinimizeChange) {
      onMinimizeChange(true);
      return;
    }
    onClose(currentTimeRef.current, durationRef.current);
  };

  const seekTo = (targetSec: number) => {
    if (item.isLiveStream) return;
    const clamped = Math.max(0, Math.min(durationRef.current, targetSec));
    demoTimeRef.current = clamped;
    currentTimeRef.current = clamped;
    setCurrentTimeSec(clamped);
    pendingResumeSeekRef.current = null;
    if (useNativeAndroidAudio) {
      sendAndroidNativeAudioControl('seek', clamped);
      onProgressUpdateRef.current?.(item.id, clamped, durationRef.current);
      return;
    }
    if (useNativeAndroidVideo) {
      controlAndroidEmbeddedVideo('seek', { sec: clamped });
      if (externalAudioRef.current && usingExternalAudioFile) {
        externalAudioRef.current.currentTime = Math.max(0, clamped + audioSyncOffsetMs / 1000);
      }
      onProgressUpdateRef.current?.(item.id, clamped, durationRef.current);
      return;
    }
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    if (externalAudioRef.current && usingExternalAudioFile) {
      externalAudioRef.current.currentTime = Math.max(0, clamped + audioSyncOffsetMs / 1000);
    }
    if (
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator &&
      typeof navigator.mediaSession.setPositionState === 'function' &&
      Number.isFinite(durationRef.current) &&
      durationRef.current > 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: durationRef.current,
          playbackRate: playbackSpeed || 1,
          position: clamped,
        });
      } catch {
        // Ignore partial MediaSession support
      }
    }
    onProgressUpdateRef.current?.(item.id, clamped, durationRef.current);
  };

  const togglePlayRef = useRef<() => void>(() => {});
  const seekToRef = useRef<(sec: number) => void>(seekTo);
  const handleFullscreenRef = useRef<() => void>(() => {});
  const handleExitPlayerRef = useRef<() => void>(handleExitPlayer);
  seekToRef.current = seekTo;
  handleExitPlayerRef.current = handleExitPlayer;

  // Keyboard shortcuts (bound once per minimized/seekStep change; reads latest handlers/time via refs)
  useEffect(() => {
    if (minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === ' ') {
        e.preventDefault();
        togglePlayRef.current();
      } else if (e.key === 'ArrowLeft') {
        seekToRef.current(currentTimeRef.current - settings.seekStepSec);
        showTempHud('Rewind', `-${settings.seekStepSec}s`);
      } else if (e.key === 'ArrowRight') {
        seekToRef.current(currentTimeRef.current + settings.seekStepSec);
        showTempHud('Forward', `+${settings.seekStepSec}s`);
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((prev) => !prev);
      } else if (e.key.toLowerCase() === 'f') {
        handleFullscreenRef.current();
      } else if (e.key.toLowerCase() === 'l') {
        setLockMode((prev) => (prev === 'none' ? 'standard' : 'none'));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (activeDrawerRef.current !== 'none') {
          setActiveDrawer('none');
        } else {
          handleExitPlayerRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [minimized, settings.seekStepSec]);

  useEffect(() => {
    if (!registerExitHandler) return;
    if (minimized) {
      registerExitHandler(null);
      return;
    }
    registerExitHandler(() => handleExitPlayerRef.current());
    return () => registerExitHandler(null);
  }, [minimized, registerExitHandler]);

  useEffect(() => {
    manualOrientationRef.current = false;
    setAndroidOrientationMode(item.kind === 'video' ? 'landscape' : 'sensor');
    setRotationDeg(0);
  }, [item.id, item.kind]);

  useEffect(() => {
    if (!isAndroidWebView()) return;
    if (minimized || item.kind !== 'video') {
      setAndroidScreenOrientation('unspecified');
      setAndroidFullscreenUi(false);
      return;
    }
    setAndroidFullscreenUi(true);
    setAndroidScreenOrientation(androidOrientationMode);
    const onFullscreenChange = () => {
      setAndroidFullscreenUi(true);
      if (!document.fullscreenElement) {
        setAndroidScreenOrientation(androidOrientationMode);
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden) {
        setAndroidFullscreenUi(true);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      setAndroidScreenOrientation('unspecified');
      setAndroidFullscreenUi(false);
    };
  }, [minimized, item.kind, androidOrientationMode]);

  const togglePlay = () => {
    if (useNativeAndroidAudio) {
      const next = !isPlayingRef.current;
      isPlayingRef.current = next;
      setIsPlaying(next);
      sendAndroidNativeAudioControl(next ? 'play' : 'pause');
      if (!next) {
        onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
      }
      return;
    }
    if (useNativeAndroidVideo) {
      const next = !isPlayingRef.current;
      isPlayingRef.current = next;
      setIsPlaying(next);
      controlAndroidEmbeddedVideo(next ? 'play' : 'pause');
      if (!next) {
        onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
      }
      return;
    }
    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    if (videoRef.current && isRealMediaElement) {
      if (videoRef.current.paused) {
        isPlayingRef.current = true;
        setIsPlaying(true);
        videoRef.current.play().catch(() => {
          isPlayingRef.current = false;
          setIsPlaying(false);
        });
      } else {
        videoRef.current.pause();
        isPlayingRef.current = false;
        setIsPlaying(false);
        onProgressUpdateRef.current?.(item.id, videoRef.current.currentTime, durationRef.current);
      }
    } else {
      const next = !isPlayingRef.current;
      isPlayingRef.current = next;
      setIsPlaying(next);
      if (!next) {
        onProgressUpdateRef.current?.(item.id, currentTimeRef.current, durationRef.current);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (lockMode === 'kids') {
      const rect = e.currentTarget.getBoundingClientRect();
      const colors = ['#3B82F6', '#F59E0B', '#10B981', '#EC4899'];
      const id = Date.now() + Math.random();
      setKidsRipples((prev) => [
        ...prev.slice(-6),
        {
          id,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          color: colors[Math.floor(Math.random() * colors.length)],
        },
      ]);
      window.setTimeout(() => {
        setKidsRipples((prev) => prev.filter((r) => r.id !== id));
      }, 750);
      return;
    }

    if (lockMode === 'standard') return;

    const stageRect = e.currentTarget.getBoundingClientRect();
    const relY = e.clientY - stageRect.top;
    // Ignore edge system-navigation zones on touch devices
    if (relY < 14 || relY > stageRect.height - 14) return;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchSessionRef.current = { startDist: Math.max(20, dist), startZoom: videoZoom };
      dragStateRef.current = null;
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without active pointerId
    }

    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      mode: 'undecided',
      startBrightness: brightness,
      startVolume: volumePercent,
      startTimeSec: currentTimeSec,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size >= 2 && lockMode === 'none') {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (!pinchSessionRef.current) {
        pinchSessionRef.current = { startDist: Math.max(20, dist), startZoom: videoZoom };
      } else {
        const nextZoom = clampVideoZoom(
          pinchSessionRef.current.startZoom * (dist / pinchSessionRef.current.startDist)
        );
        setVideoZoom(nextZoom);
        showTempHud('Zoom', `${Math.round(nextZoom * 100)}%`);
      }
      return;
    }

    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !drag.active || !stage || lockMode !== 'none') return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) < 7 && Math.abs(dy) < 7) return;

    drag.moved = true;
    const rect = stage.getBoundingClientRect();

    if (drag.mode === 'undecided') {
      if (Math.abs(dx) > Math.abs(dy) * 1.35) {
        drag.mode = 'seek';
      } else {
        const relX = (drag.startX - rect.left) / Math.max(1, rect.width);
        drag.mode = relX < 0.5 ? 'brightness' : 'volume';
      }
    }

    if (drag.mode === 'brightness') {
      const nextB = computeBrightnessFromDrag(drag.startBrightness, dy, rect.height);
      setBrightness(nextB);
      const barPct = computeBrightnessBarPercent(nextB);
      showTempHud('Brightness', `${Math.round(nextB * 100)}%`, 'left', barPct);
    } else if (drag.mode === 'volume') {
      if (isRealMediaElement) {
        ensureAudioGraph();
        audioCtxRef.current?.resume().catch(() => {});
      }
      const nextVol = computeVolumeFromDrag(drag.startVolume, dy, rect.height, decoderMode);
      setVolumePercent(nextVol);
      if (nextVol > 0 && isMuted) setIsMuted(false);
      const barPct = computeVolumeBarPercent(nextVol, decoderMode);
      showTempHud(
        nextVol > 100 ? 'Volume Boost' : 'Volume',
        `${nextVol}%`,
        'right',
        barPct
      );
    } else if (drag.mode === 'seek') {
      const target = computeSeekFromDrag(drag.startTimeSec, dx, rect.width, durationSec);
      seekTo(target);
      showTempHud(formatDuration(target), formatTimeDelta(target - drag.startTimeSec), 'center');
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchSessionRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (drag && !drag.moved && lockMode === 'none') {
      if (activeDrawer !== 'none') {
        setActiveDrawer('none');
      } else {
        setControlsVisible((prev) => !prev);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (lockMode !== 'none' || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.35) {
      seekTo(currentTimeSec - settings.seekStepSec);
      showTempHud('Rewind', `-${settings.seekStepSec}s`);
    } else if (relX > 0.65) {
      seekTo(currentTimeSec + settings.seekStepSec);
      showTempHud('Forward', `+${settings.seekStepSec}s`);
    } else {
      togglePlay();
    }
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseSubtitles(text);
    setActiveEmbeddedSubIdx(null);
    setSubtitleCues(parsed);
    setSubtitleLabel(file.name);
    setSubtitlesEnabled(parsed.length > 0);
    showTempHud('Subtitles', `${parsed.length} cues loaded`);
  };

  const hasAnySubtitles =
    subtitleCues.length > 0 ||
    availableSubtitleTracks.length > 0 ||
    embeddedSubtitleTracks.length > 0;

  const handleQuickSubtitleToggle = () => {
    if (!hasAnySubtitles) {
      setActiveDrawer('subtitles');
      return;
    }
    setSubtitlesEnabled((prev) => {
      const next = !prev;
      if (next && subtitleCues.length === 0 && embeddedSubtitleTracks.length > 0 && activeEmbeddedSubIdx === null) {
        setActiveEmbeddedSubIdx(embeddedSubtitleTracks[0].index);
        setSubtitleLabel(embeddedSubtitleTracks[0].label);
      }
      showTempHud('Subtitles', next ? `ON (${subtitleLabel})` : 'OFF');
      return next;
    });
  };

  const handleExternalAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toUpperCase() || 'AUDIO';
    const url = URL.createObjectURL(file);
    const id = `ext-audio-${Date.now()}`;
    const newTrack: ExternalAudioTrack = {
      id,
      label: file.name.replace(/\.[^/.]+$/, ''),
      language: 'Dubbed',
      codec: ext,
      url,
      isExternalFile: true,
    };
    setCustomAudioTracks((prev) => [...prev, newTrack]);
    setActiveAudioTrackId(id);
    showNotice(`Loaded external audio "${newTrack.label}" (${ext})`);
    showTempHud('Audio Track', ext);
  };

  const handleFrameScreenshot = () => {
    try {
      let dataUrl = '';
      if (useNativeAndroidVideo) {
        dataUrl = captureAndroidEmbeddedVideoFrame();
      }
      if (!dataUrl) {
        const offscreen = document.createElement('canvas');
        if (isRealMediaElement && videoRef.current && videoRef.current.videoWidth > 0) {
          offscreen.width = videoRef.current.videoWidth;
          offscreen.height = videoRef.current.videoHeight;
          const ctx = offscreen.getContext('2d');
          ctx?.drawImage(videoRef.current, 0, 0, offscreen.width, offscreen.height);
          dataUrl = offscreen.toDataURL('image/png');
        } else if (canvasRef.current) {
          offscreen.width = canvasRef.current.width;
          offscreen.height = canvasRef.current.height;
          const ctx = offscreen.getContext('2d');
          ctx?.drawImage(canvasRef.current, 0, 0);
          dataUrl = offscreen.toDataURL('image/png');
        } else {
          showNotice('Screenshot capture unavailable on this frame.');
          return;
        }
      }
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `MXStudio-${item.title.replace(/[^a-z0-9]+/gi, '_')}-${Math.round(currentTimeSec)}s.png`;
      link.click();
      showTempHud('Screenshot', 'Saved PNG');
    } catch {
      showNotice('Frame capture blocked by stream CORS policy.');
    }
  };

  const handlePipToggle = async () => {
    if (useNativeAndroidVideo && onMinimizeChange) {
      if (videoBgPlay && onToggleVideoBgPlay) {
        onToggleVideoBgPlay();
      }
      onMinimizeChange(true);
      return;
    }
    const videoEl = videoRef.current;
    if (videoEl && document.pictureInPictureEnabled && isRealMediaElement) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await videoEl.requestPictureInPicture();
        }
        return;
      } catch {
        // Fallback notice below
      }
    }
    showNotice('Picture-in-Picture requires a loaded video stream in a supported browser.');
  };

  const handleFullscreen = () => {
    const targetEl = modalContainerRef.current || stageRef.current;
    if (!targetEl) return;
    if (isAndroidWebView()) {
      manualOrientationRef.current = true;
      const currentlyLandscape = window.innerWidth > window.innerHeight;
      const nextMode: 'landscape' | 'portrait' = currentlyLandscape ? 'portrait' : 'landscape';
      setAndroidFullscreenUi(true);
      setAndroidOrientationMode(nextMode);
      setAndroidScreenOrientation(nextMode);
      showTempHud('Fullscreen', nextMode === 'landscape' ? 'Landscape' : 'Portrait');
      return;
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      try {
        (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
      } catch {
        // Ignore orientation unlock errors
      }
    } else {
      const req = targetEl.requestFullscreen?.();
      if (req && typeof req.then === 'function') {
        req
          .then(() => {
            if (window.innerWidth < 1024) {
              try {
                (
                  screen.orientation as ScreenOrientation & {
                    lock?: (o: string) => Promise<void>;
                  }
                )
                  ?.lock?.('landscape')
                  ?.catch(() => {});
              } catch {
                // Ignore orientation lock errors
              }
            }
          })
          .catch(() => {});
      }
    }
  };

  togglePlayRef.current = togglePlay;
  handleFullscreenRef.current = handleFullscreen;

  const activeCue = useMemo(() => {
    if (!subtitlesEnabled) return null;
    if (useNativeAndroidVideo && activeEmbeddedSubIdx !== null && subtitleCues.length === 0) {
      if (!nativeSubtitleCueText) return null;
      return {
        id: 'native-embedded-cue',
        startMs: 0,
        endMs: 0,
        text: nativeSubtitleCueText,
      };
    }
    if (activeEmbeddedSubIdx !== null) return null;
    return findActiveCue(subtitleCues, currentTimeSec * 1000, subtitleOffsetMs);
  }, [subtitlesEnabled, useNativeAndroidVideo, activeEmbeddedSubIdx, subtitleCues, nativeSubtitleCueText, currentTimeSec, subtitleOffsetMs]);

  const videoObjectClass =
    aspectMode === 'fill'
      ? 'object-fill'
      : aspectMode === 'crop'
      ? 'object-cover scale-110'
      : aspectMode === '100%'
      ? 'object-none'
      : aspectMode === '16:9'
      ? 'aspect-video object-cover mx-auto my-auto max-h-full'
      : aspectMode === '4:3'
      ? 'aspect-[4/3] object-cover mx-auto my-auto max-h-full'
      : 'object-contain';

  const subtitleTextSizeClass =
    subtitleSize === 'sm'
      ? 'text-sm sm:text-base'
      : subtitleSize === 'lg'
      ? 'text-lg sm:text-2xl'
      : 'text-base sm:text-lg';

  const subtitleColorClass =
    subtitleColor === 'yellow'
      ? 'text-amber-300'
      : subtitleColor === 'cyan'
      ? 'text-cyan-300'
      : 'text-white';

  const hiddenAudioElement = <audio ref={externalAudioRef} className="hidden" />;
  const keepAliveAudioElement =
    !isRealMediaElement && backgroundPlayAllowed ? (
      <audio
        ref={keepAliveAudioRef}
        src={silentWavUrl}
        loop
        playsInline
        preload="auto"
        className="hidden"
      />
    ) : null;

  const progressPct =
    durationSec > 0 ? Math.max(0, Math.min(100, (currentTimeSec / durationSec) * 100)) : 0;

  // Persistent single-tree layout so <video>/<canvas> NEVER unmounts across Fullscreen / PiP / BG Audio Minimize
  return (
    <>
      {hiddenAudioElement}
      {keepAliveAudioElement}

      {/* Hidden inputs for Subtitles & External Audio Track */}
      <input
        ref={subtitleInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        onChange={handleSubtitleUpload}
        className="hidden"
      />
      <input
        ref={audioTrackInputRef}
        type="file"
        accept="audio/*,.mp3,.aac,.m4a,.flac,.opus,.ogg,.oga,.wav,.ac3,.eac3,.dts,.dtshd,.truehd,.wma,.amr,.aiff,.ape,.wv,.mka"
        onChange={handleExternalAudioUpload}
        className="hidden"
      />

      <div
        ref={modalContainerRef}
        role={minimized ? undefined : 'dialog'}
        aria-modal={minimized ? undefined : true}
        aria-label={
          !minimized
            ? `Playing ${item.title}`
            : isFloatingPipVideo
            ? 'Picture-in-Picture Mini Video Player'
            : undefined
        }
        data-testid={isFloatingPipVideo ? 'pip-mini-player' : 'media-player-modal'}
        data-theme="dark"
        className={
          !minimized
            ? `${
                useNativeAndroidVideo
                  ? 'bg-transparent'
                  : item.kind === 'video'
                  ? 'bg-black'
                  : 'bg-[#050608]'
              } text-white fixed inset-0 z-50 flex h-full w-full flex-col overflow-hidden select-none transition-colors duration-200`
            : isFloatingPipVideo
            ? `${
                useNativeAndroidVideo ? 'bg-transparent' : 'bg-[#0B0D13]/96 backdrop-blur-2xl'
              } border-white/[0.12] text-white shadow-2xl fixed bottom-24 right-3 z-50 w-72 overflow-hidden rounded-3xl border sm:bottom-24 sm:right-6 sm:w-80 lg:bottom-5 lg:right-6 lg:w-96`
            : 'pointer-events-none fixed -left-[9999px] top-0 h-px w-px overflow-hidden opacity-0'
        }
      >
        {isFloatingPipVideo && useNativeAndroidVideo && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between border-b border-white/[0.08] bg-[#0B0D13]/96 px-2.5 py-1.5"
          >
            <span className="rounded-md bg-amber-500/90 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-950">
              PiP{videoZoom > 1.01 ? ` · ${Math.round(videoZoom * 100)}%` : ''}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onMinimizeChange?.(false)}
                aria-label="Expand Picture-in-Picture player"
                title="Expand to full screen"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-white hover:bg-white/20 cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onClose(currentTimeRef.current, durationRef.current)}
                aria-label="Close Picture-in-Picture player"
                title="Close"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.08] text-slate-200 hover:bg-rose-500 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {/* Persistent Video / Gesture Stage */}
        <div
          ref={stageRef}
          data-testid={!minimized ? 'player-stage' : undefined}
          onPointerDown={!minimized && item.kind === 'video' ? handlePointerDown : undefined}
          onPointerMove={!minimized && item.kind === 'video' ? handlePointerMove : undefined}
          onPointerUp={!minimized && item.kind === 'video' ? handlePointerUp : undefined}
          onPointerCancel={!minimized && item.kind === 'video' ? handlePointerUp : undefined}
          onDoubleClick={!minimized && item.kind === 'video' ? handleDoubleClick : undefined}
          onClick={isFloatingPipVideo ? () => togglePlay() : undefined}
          className={
            !minimized
              ? `relative flex-1 overflow-hidden ${
                  useNativeAndroidVideo
                    ? 'touch-none bg-transparent'
                    : item.kind === 'video'
                    ? 'touch-none bg-black'
                    : 'bg-[#050608]'
                }`
              : isFloatingPipVideo
              ? `relative aspect-video w-full overflow-hidden cursor-pointer ${
                  useNativeAndroidVideo ? 'bg-transparent' : 'bg-black'
                }`
              : 'h-px w-px overflow-hidden'
          }
        >
          <div
            data-testid={!minimized ? 'player-media-transform' : undefined}
            className={`relative flex h-full w-full transform-gpu items-center justify-center ${
              videoZoom !== 1 || rotationDeg !== 0 || pictureSettings.mirrored
                ? 'transition-transform duration-150'
                : ''
            }`}
            style={{
              filter:
                useNativeAndroidVideo
                  ? undefined
                  : item.kind === 'video'
                  ? buildVideoFilterCss(brightness, pictureSettings)
                  : brightness !== 1
                  ? `brightness(${brightness})`
                  : undefined,
              transform: useNativeAndroidVideo
                ? undefined
                : buildVideoTransformCss(
                    videoZoom,
                    rotationDeg,
                    item.kind === 'video' && pictureSettings.mirrored
                  ),
            }}
          >
            {item.kind === 'audio' ? (
              <>
                <canvas
                  ref={canvasRef}
                  width={1280}
                  height={720}
                  className="h-full w-full transform-gpu object-cover will-change-transform"
                />
                {isRealMediaElement && !useNativeAndroidAudio && (
                  <video
                    ref={videoRef}
                    src={useHlsJs || useDashJs ? undefined : effectiveVideoSrc}
                    playsInline
                    preload="auto"
                    crossOrigin={effectiveCrossOrigin}
                    className="pointer-events-none absolute h-1 w-1 opacity-0"
                  />
                )}
              </>
            ) : useNativeAndroidVideo ? (
              <div className="pointer-events-none relative h-full w-full bg-transparent">
                {brightness < 0.99 && (
                  <div
                    className="absolute inset-0 bg-black"
                    style={{ opacity: Math.min(0.85, Math.max(0, 1 - brightness)) }}
                  />
                )}
                {pictureSettings.warmth > 0 && (
                  <div
                    className="absolute inset-0 bg-amber-500"
                    style={{ opacity: Math.min(0.24, pictureSettings.warmth / 260) }}
                  />
                )}
              </div>
            ) : isRealMediaElement && !useNativeAndroidAudio ? (
              <video
                ref={videoRef}
                src={useHlsJs || useDashJs ? undefined : effectiveVideoSrc}
                playsInline
                preload="auto"
                crossOrigin={effectiveCrossOrigin}
                className={`h-full w-full transform-gpu will-change-transform ${videoObjectClass}`}
              />
            ) : (
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                className={`h-full w-full transform-gpu will-change-transform ${videoObjectClass}`}
              />
            )}
          </div>

          {/* Clean Movie Pre-Buffering Overlay with Connected Peers & Download Speed */}
          {!minimized && item.kind === 'video' && isMovieBuffering && !videoPlaybackError && (
            <div
              role="status"
              aria-live="polite"
              data-testid="player-torrent-buffer-overlay"
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute inset-x-4 top-1/2 z-20 mx-auto w-full max-w-sm -translate-y-1/2 rounded-2xl border border-white/15 bg-[#0D111A]/90 p-4 text-center shadow-2xl backdrop-blur-xl"
            >
              <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-rose-400/35 bg-rose-500/15 text-rose-300">
                <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
              </div>
              <p className="font-display text-sm font-bold text-white">
                Pre-buffering {item.resolution || '1080p'} stream...
              </p>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-300">
                {Math.min(
                  TORRENT_ENGINE_CONFIG.prebufferTargetSec,
                  Math.floor(prebufferAheadSec)
                )}
                s / {TORRENT_ENGINE_CONFIG.prebufferTargetSec}s buffered
                {torrentTelemetry ? (
                  <>
                    {' · '}
                    <span className="text-emerald-300">{torrentTelemetry.peers} peers</span>
                    {' · '}
                    <span className="text-cyan-300">
                      {formatTransferSpeed(torrentTelemetry.downloadSpeedBytesPerSec)}
                    </span>
                  </>
                ) : null}
              </p>
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        8,
                        Math.round(
                          (prebufferAheadSec / TORRENT_ENGINE_CONFIG.prebufferTargetSec) * 100
                        )
                      )
                    )}%`,
                  }}
                />
              </div>
              {onSwitchMovieSource && (movieSourceCount ?? 0) > 1 && (
                <button
                  type="button"
                  disabled={isSwitchingMovieSource}
                  onClick={() => {
                    showNotice('Switching to faster movie source...');
                    void onSwitchMovieSource(false);
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-white/20 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isSwitchingMovieSource ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isSwitchingMovieSource ? 'Switching...' : 'Switch Source'}
                </button>
              )}
            </div>
          )}

          {/* Actionable Video Codec / Stream Recovery Card */}
          {!minimized && videoPlaybackError && (
            <div
              role="alert"
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-4 top-20 z-30 mx-auto max-w-md rounded-2xl border border-amber-400/35 bg-[#0D111A]/95 p-4 text-left shadow-2xl backdrop-blur-xl"
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="font-display text-sm font-bold text-white">
                    {videoPlaybackError.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-300">
                    {videoPlaybackError.reason}
                  </p>
                  <p className="text-[11px] leading-relaxed text-amber-200/90">
                    {videoPlaybackError.suggestion}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setVideoPlaybackError(null);
                        if (!item.isLiveStream && currentTimeRef.current > 1) {
                          pendingResumeSeekRef.current = currentTimeRef.current;
                        }
                        isPlayingRef.current = true;
                        setIsPlaying(true);
                        setVideoRetryNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300 cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </button>
                    {!isAndroidWebView() && videoPlaybackError.canRetryRemux && videoLoadStage !== 'remux' && (
                      <button
                        type="button"
                        onClick={() => {
                          setVideoPlaybackError(null);
                          setVideoLoadStage('remux');
                        }}
                        className="rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        Compatibility Mode
                      </button>
                    )}
                    {item.isLiveStream && onNextTrack && (
                      <button
                        type="button"
                        onClick={() => {
                          setVideoPlaybackError(null);
                          onNextTrack(currentTimeRef.current, false);
                        }}
                        className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
                      >
                        Next Channel
                      </button>
                    )}
                    {!item.isLiveStream && videoPlaybackError.canRetryDirect && videoLoadStage !== 'direct-nocors' && (
                      <button
                        type="button"
                        onClick={() => {
                          setVideoPlaybackError(null);
                          setVideoLoadStage('direct-nocors');
                        }}
                        className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        Direct Mode
                      </button>
                    )}
                    {!isAndroidWebView() && videoPlaybackError.canRetrySw && (
                      <button
                        type="button"
                        onClick={() => {
                          setVideoPlaybackError(null);
                          setDecoderMode('SW');
                          setVideoLoadStage('sw-remux');
                          showNotice('Switched to SW (FFmpeg) Software Decoder');
                          setVideoRetryNonce((n) => n + 1);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/25 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/35 cursor-pointer shadow-sm"
                      >
                        <Play className="h-3.5 w-3.5 fill-current text-amber-300" aria-hidden="true" />
                        Play with SW (FFmpeg) Decoder
                      </button>
                    )}
                    {!item.isLiveStream && onSwitchMovieSource && (
                      <button
                        type="button"
                        disabled={isSwitchingMovieSource}
                        onClick={() => {
                          setVideoPlaybackError(null);
                          showNotice('Switching to next movie source...');
                          void onSwitchMovieSource(false).then((switched) => {
                            if (!switched) {
                              showNotice('No other reachable movie sources left.');
                            }
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/30 disabled:opacity-60 cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isSwitchingMovieSource ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {isSwitchingMovieSource ? 'Switching...' : 'Switch Source'}
                      </button>
                    )}
                    {isAndroidWebView() && item.kind === 'video' && (
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            openInNativeAndroidPlayer(item, {
                              preferSwDecoder: true,
                              audioTrackIndex: activeAudioTrackIndex,
                              resumeSec: currentTimeRef.current,
                            })
                          ) {
                            onCloseRef.current(currentTimeRef.current, durationRef.current);
                          }
                        }}
                        className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        Open in ExoPlayer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setVideoPlaybackError(null)}
                      className="rounded-lg px-2.5 py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Full-bleed OLED Carbon Now Playing Stage */}
          {!minimized && item.kind === 'audio' && (
            <MusicNowPlayingStage
              item={item}
              isPlaying={isPlaying}
              currentTimeSec={currentTimeSec}
              durationSec={durationSec}
              volumePercent={volumePercent}
              maxVolumePercent={decoderMode === 'HW' ? 100 : 200}
              playbackSpeed={playbackSpeed}
              shuffleEnabled={shuffleEnabled}
              repeatMode={repeatMode}
              isFavorite={Boolean(item.isFavorite)}
              activeDrawer={activeDrawer}
              sleepRemainingSec={sleepRemainingSec}
              pointASec={pointASec}
              pointBSec={pointBSec}
              atmosActive={atmosDsp.active}
              analyserNode={liveAnalyserNode}
              queueCount={queueItems.length}
              bookmarksCount={itemBookmarks.length}
              onExit={handleExitPlayer}
              onTogglePlay={togglePlay}
              onSeek={seekTo}
              onPrevTrack={
                onPrevTrack
                  ? () => onPrevTrack(currentTimeSec)
                  : () => seekTo(0)
              }
              onNextTrack={
                onNextTrack
                  ? () => onNextTrack(currentTimeSec, false)
                  : undefined
              }
              onToggleShuffle={
                onToggleShuffle
                  ? () => {
                      onToggleShuffle();
                      showTempHud('Shuffle', !shuffleEnabled ? 'ON' : 'OFF');
                    }
                  : undefined
              }
              onCycleRepeat={
                onCycleRepeat
                  ? () => {
                      onCycleRepeat();
                    }
                  : undefined
              }
              onToggleFavorite={
                onToggleFavorite
                  ? () => {
                      onToggleFavorite(item.id);
                      showTempHud(
                        'Favorite',
                        item.isFavorite ? 'Removed' : 'Saved',
                      );
                    }
                  : undefined
              }
              onVolumeChange={(nextVol) => {
                setVolumePercent(nextVol);
              }}
              onSpeedChange={(nextSpd) => {
                setPlaybackSpeed(nextSpd);
                showTempHud('Speed', `${nextSpd}x`);
              }}
              onToggleEqualizerDrawer={() =>
                setActiveDrawer((prev) => (prev === 'audio' ? 'none' : 'audio'))
              }
              onToggleQueueDrawer={() =>
                setActiveDrawer((prev) => (prev === 'queue' ? 'none' : 'queue'))
              }
              onToggleBookmarksDrawer={() =>
                setActiveDrawer((prev) => (prev === 'bookmarks' ? 'none' : 'bookmarks'))
              }
              onCycleSleepTimer={() => {
                const steps = [null, 15 * 60, 30 * 60, 45 * 60, 60 * 60];
                const currentIdx = steps.findIndex(
                  (s) => (s === null && sleepRemainingSec === null) || (s !== null && sleepRemainingSec !== null && Math.abs(sleepRemainingSec - s) <= 60),
                );
                const next = steps[(currentIdx + 1) % steps.length];
                setSleepRemainingSec(next);
                showTempHud('Sleep Timer', next ? `${Math.round(next / 60)}m` : 'Off');
              }}
              onCycleABLoop={() => {
                if (pointASec === null) {
                  setPointASec(currentTimeSec);
                  setPointBSec(null);
                  showTempHud('A-B Loop', `A set (${formatDuration(currentTimeSec)})`);
                } else if (pointBSec === null) {
                  if (currentTimeSec > pointASec + 0.5) {
                    setPointBSec(currentTimeSec);
                    showTempHud('A-B Loop', 'Active');
                  } else {
                    setPointASec(null);
                    setPointBSec(null);
                    showTempHud('A-B Loop', 'Cleared');
                  }
                } else {
                  setPointASec(null);
                  setPointBSec(null);
                  showTempHud('A-B Loop', 'Off');
                }
              }}
            />
          )}

          {/* Floating PiP Header Overlay */}
          {isFloatingPipVideo && !useNativeAndroidVideo && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/80 to-transparent px-2.5 py-2"
            >
              <span className="rounded-md bg-amber-500/90 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-950">
                PiP{videoZoom > 1.01 ? ` · ${Math.round(videoZoom * 100)}%` : ''}
              </span>
              <div className="pointer-events-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onMinimizeChange?.(false)}
                  aria-label="Expand Picture-in-Picture player"
                  title="Expand to full screen"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-white hover:bg-white/20 cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onClose(currentTimeRef.current, durationRef.current)}
                  aria-label="Close Picture-in-Picture player"
                  title="Close"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-slate-200 hover:bg-rose-500 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {!minimized && (
            <>

        {/* Floating Zoom Reset Pill when zoomed in */}
        {lockMode === 'none' && videoZoom > 1.01 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setVideoZoom(1.0);
              showTempHud('Zoom', '100%');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label="Reset video zoom"
            className={`absolute right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-black/80 px-3 py-1.5 font-mono text-xs font-semibold text-amber-300 shadow-lg hover:bg-amber-500 hover:text-slate-950 cursor-pointer ${
              controlsVisible
                ? moreControlsOpen
                  ? 'bottom-[425px] sm:bottom-[268px]'
                  : 'bottom-44 sm:bottom-44'
                : 'bottom-6'
            }`}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            {Math.round(videoZoom * 100)}% · Reset
          </button>
        )}

        {/* Subtitle Overlay (High-contrast scrim in both Light & Dark themes) */}
        {activeCue && (
          <div
            data-testid="active-subtitle"
            className={`mx-keep-dark pointer-events-none absolute inset-x-3 z-20 flex justify-center sm:inset-x-6 ${
              controlsVisible
                ? moreControlsOpen
                  ? 'bottom-[430px] sm:bottom-[284px]'
                  : 'bottom-48 sm:bottom-48'
                : 'bottom-8'
            }`}
          >
            <p
              className={`max-w-3xl whitespace-pre-line rounded-xl bg-black/82 px-4 py-1.5 text-center font-medium leading-snug shadow-lg backdrop-blur-sm ${subtitleTextSizeClass} ${subtitleColorClass}`}
            >
              {activeCue.text}
            </p>
          </div>
        )}

        {/* Gesture Vertical Progress Indicator + Center HUD */}
        {gestureHud && (
          <>
            {gestureHud.side === 'left' && typeof gestureHud.percent === 'number' && (
              <div
                className="pointer-events-none absolute left-4 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#0B0D13]/90 px-2.5 py-3 text-white shadow-xl backdrop-blur-xl"
              >
                <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <div className="relative h-28 w-1.5 overflow-hidden rounded-full bg-white/15">
                  <div
                    className="absolute inset-x-0 bottom-0 rounded-full bg-amber-500"
                    style={{
                      height: `${Math.max(4, Math.min(100, gestureHud.percent))}%`,
                    }}
                  />
                </div>
                <span className="font-mono text-[10px] font-semibold tabular-nums text-amber-300">
                  {gestureHud.value}
                </span>
              </div>
            )}

            {gestureHud.side === 'right' && typeof gestureHud.percent === 'number' && (
              <div
                className="pointer-events-none absolute right-4 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#0B0D13]/90 px-2.5 py-3 text-white shadow-xl backdrop-blur-xl"
              >
                <Volume2 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <div className="relative h-28 w-1.5 overflow-hidden rounded-full bg-white/15">
                  <div
                    className={`absolute inset-x-0 bottom-0 rounded-full ${
                      volumePercent > 100 ? 'bg-amber-500' : 'bg-cyan-500'
                    }`}
                    style={{
                      height: `${Math.max(4, Math.min(100, gestureHud.percent))}%`,
                    }}
                  />
                </div>
                <span
                  className={`font-mono text-[10px] font-semibold tabular-nums ${
                    volumePercent > 100 ? 'text-amber-300' : 'text-cyan-300'
                  }`}
                >
                  {gestureHud.value}
                </span>
              </div>
            )}

            <div
              data-testid="gesture-hud"
              className="pointer-events-none absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-white/[0.12] bg-[#0B0D13]/92 px-5 py-3 text-center text-white shadow-xl backdrop-blur-xl"
            >
              <div className="text-[11px] font-medium text-slate-400">
                {gestureHud.label}
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-white">
                {gestureHud.value}
              </div>
            </div>
          </>
        )}

        {/* Kids Lock Tap Ripples */}
        {kidsRipples.map((spark) => (
          <span
            key={spark.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-16 w-16 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-2"
            style={{ left: spark.x, top: spark.y, borderColor: spark.color }}
          />
        ))}

        {/* Transient Notice */}
        {noticeBanner && (
          <div
            className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/[0.12] bg-[#0B0D13]/95 px-4 py-2 text-xs font-medium text-slate-200 shadow-lg backdrop-blur-xl"
          >
            {noticeBanner}
          </div>
        )}

        {/* Locked State Unlock Button */}
        {lockMode !== 'none' && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute left-[max(1rem,env(safe-area-inset-left))] top-[max(1rem,env(safe-area-inset-top))] z-30 flex items-center gap-3"
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLockMode('none');
                setControlsVisible(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/[0.15] bg-[#0B0D13]/92 px-4 text-xs font-semibold text-white shadow-lg backdrop-blur-xl hover:bg-white/15 cursor-pointer"
            >
              <LockOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
              {lockMode === 'kids' ? 'Unlock Kids Lock' : 'Unlock Screen'}
            </button>
          </div>
        )}

        {/* Top Bar Overlay (Floating Capsule Glass for Video; Music uses MusicNowPlayingStage top bar) */}
        {item.kind === 'video' && lockMode === 'none' && controlsVisible && (
          <div
            data-testid="player-top-controls"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute inset-x-3 top-[max(0.65rem,env(safe-area-inset-top))] z-20 mx-auto flex max-w-5xl items-center justify-between gap-2 rounded-2xl border border-white/[0.12] bg-[#0B0D13]/75 px-3 py-2 text-white shadow-[0_12px_36px_rgba(0,0,0,0.45)] backdrop-blur-xl sm:inset-x-5 sm:px-4 sm:py-2.5 lg:inset-x-0 lg:top-0 lg:max-w-none lg:rounded-none lg:border-0 lg:border-b lg:border-white/[0.08] lg:bg-[#050608]/88 lg:px-6 lg:py-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
              <button
                type="button"
                onClick={handleExitPlayer}
                aria-label={
                  minimizeOnBackExit
                    ? 'Minimize audio player and return to library'
                    : 'Close player'
                }
                title={minimizeOnBackExit ? 'Minimize to Background Audio' : 'Close player'}
                className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.08] text-white transition-colors hover:bg-white/20 cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-sm font-bold truncate text-white sm:text-base">
                  {musicDisplay?.title || trackMeta.primaryTitle}
                </h1>
                <p className="truncate font-mono text-[10px] tabular-nums text-slate-200/85 sm:text-[11px]">
                  {musicDisplay?.artist ? (
                    <span className="text-emerald-300">
                      {musicDisplay.artist} ·{' '}
                    </span>
                  ) : trackMeta.hasDistinctFileName ? (
                    <span className="text-amber-300">
                      {trackMeta.fileNameLabel} ·{' '}
                    </span>
                  ) : null}
                  {decoderMode} · {playbackSpeed}x · {selectedAudioTrack?.label ?? item.codec}
                  {pictureSettings.profile !== 'standard'
                    ? ` · ${
                        VIDEO_COLOR_PRESETS.find((p) => p.id === pictureSettings.profile)?.label ??
                        pictureSettings.profile
                      }`
                    : ''}
                  {pictureSettings.mirrored ? ' · Mirror' : ''}
                  {sleepRemainingSec !== null
                    ? ` · Sleep ${formatDuration(sleepRemainingSec)}`
                    : ''}
                  {pointASec !== null && pointBSec !== null ? ' · A-B' : ''}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {item.kind === 'video' &&
                !item.isLiveStream &&
                onSwitchMovieSource &&
                (movieSourceCount ?? 0) > 1 && (
                  <button
                    type="button"
                    data-testid="player-movie-switch-source"
                    disabled={isSwitchingMovieSource}
                    onClick={() => {
                      setVideoPlaybackError(null);
                      showNotice('Switching movie source...');
                      void onSwitchMovieSource(false).then((switched) => {
                        if (!switched) {
                          showNotice('No other fast sources available.');
                        }
                      });
                    }}
                    title={movieSourceLabel ? `Current: ${movieSourceLabel} — Click to switch source` : 'Switch Movie Source'}
                    className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/20 px-3 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 shrink-0 ${isSwitchingMovieSource ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span className="hidden md:inline max-w-[140px] truncate">
                      {isSwitchingMovieSource ? 'Switching...' : movieSourceLabel || 'Switch Source'}
                    </span>
                    <span className="md:hidden">Source</span>
                  </button>
                )}

              {item.kind === 'video' && (
                <button
                  type="button"
                  data-testid="player-top-language-btn"
                  onClick={() => setActiveDrawer((prev) => (prev === 'languages' ? 'none' : 'languages'))}
                  aria-label="Audio language tracks"
                  aria-pressed={activeDrawer === 'languages'}
                  title={selectedAudioTrack?.label ?? 'Audio Language'}
                  className={`inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    activeDrawer === 'languages'
                      ? 'border-cyan-400 bg-cyan-400 text-slate-950 shadow-sm'
                      : 'border-white/[0.12] bg-white/[0.08] text-white hover:bg-white/20'
                  }`}
                >
                  <Languages className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {builtInTracks.length > 1 && selectedAudioTrack?.language
                      ? selectedAudioTrack.language
                      : 'Language'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveDrawer((prev) => (prev === 'audio' ? 'none' : 'audio'))}
                aria-label="Audio DSP and SoundAlive Equalizer"
                aria-pressed={activeDrawer === 'audio'}
                className={`inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  activeDrawer === 'audio'
                    ? 'border-emerald-500 bg-emerald-500 text-slate-950 shadow-sm'
                    : 'border-white/[0.12] bg-white/[0.08] text-white hover:bg-white/20'
                }`}
              >
                <Sliders className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">DSP &amp; EQ</span>
              </button>

              {onMinimizeChange && (
                <button
                  type="button"
                  onClick={() => onMinimizeChange(true)}
                  aria-label={
                    backgroundPlayAllowed
                      ? 'Minimize to background audio play'
                      : 'Minimize to Picture-in-Picture mini player'
                  }
                  title={
                    backgroundPlayAllowed
                      ? 'Minimize to Background Play'
                      : 'Picture-in-Picture Mini Player'
                  }
                  className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-xl border border-white/[0.12] bg-white/[0.08] text-white transition-colors hover:bg-white/20 cursor-pointer"
                >
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Dedicated Bottom-Up Up Next Queue Sheet for Music Mode */}
        {lockMode === 'none' && item.kind === 'audio' && activeDrawer === 'queue' && (
          <div
            onClick={() => setActiveDrawer('none')}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Playing Queue"
              onClick={(e) => e.stopPropagation()}
              className="mx-drawer-surface mx-sheet-enter flex max-h-[80dvh] w-full max-w-[540px] flex-col rounded-t-3xl border border-white/[0.1] bg-[#0B0D13]/97 px-4 pb-5 pt-3 text-white shadow-2xl backdrop-blur-2xl sm:rounded-3xl sm:p-5"
            >
              <div
                aria-hidden="true"
                className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-white/20 sm:hidden"
              />
              <UpNextQueuePanel
                currentItem={item}
                queueItems={queueItems}
                isPlaying={isPlaying}
                shuffleEnabled={shuffleEnabled}
                repeatMode={repeatMode}
                onPlayItem={(queued) => onPlayItemFromQueue?.(queued)}
                onTogglePlay={togglePlay}
                onToggleShuffle={onToggleShuffle}
                onCycleRepeat={onCycleRepeat}
                onMoveItem={onMoveQueueItem}
                onRemoveItem={onRemoveFromQueue}
                onClearQueue={onClearQueue}
                onClose={() => setActiveDrawer('none')}
              />
            </div>
          </div>
        )}

        {/* Compact Floating Audio Language Popover */}
        {lockMode === 'none' && activeDrawer === 'languages' && (
          <div
            data-testid="player-language-popover"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="mx-drawer-surface mx-sheet-enter absolute right-3 top-[4.75rem] z-30 max-h-[60vh] w-60 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#0B0D13]/92 p-2.5 text-white shadow-2xl backdrop-blur-xl sm:right-4 sm:top-16 sm:w-64"
          >
            <div className="mb-1.5 flex items-center justify-between px-1.5">
              <span className="font-display text-xs font-semibold text-white">Language</span>
              <button
                type="button"
                onClick={() => setActiveDrawer('none')}
                aria-label="Close audio language panel"
                className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-0.5">
              {allAudioTracks.map((track) => {
                const isActive = activeAudioTrackId === track.id;
                return (
                  <button
                    key={track.id}
                    type="button"
                    onClick={() => {
                      setActiveAudioTrackId(track.id);
                      showTempHud('Audio Track', track.label);
                      if (!track.isExternalFile && track.id.startsWith('builtin-')) {
                        const idx = Number(track.id.slice('builtin-'.length));
                        if (Number.isInteger(idx) && idx >= 0) {
                          if (useNativeAndroidVideo && nativeAudioTracks.length > 1) {
                            controlAndroidEmbeddedVideo('audioTrack', { index: idx });
                          } else if (onSwitchBuiltInAudioTrack) {
                            setIsPlaying(true);
                            isPlayingRef.current = true;
                            onSwitchBuiltInAudioTrack(
                              idx,
                              track.label,
                              videoRef.current?.currentTime ?? currentTimeRef.current
                            );
                          }
                        }
                      }
                      if (!track.isExternalFile) {
                        setActiveDrawer('none');
                      }
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/20 font-semibold text-emerald-300'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <span className="truncate">
                      {track.label}
                      {track.isExternalFile ? ` (${track.codec})` : ''}
                    </span>
                    {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>

            <div className="mt-2 border-t border-white/[0.08] pt-2">
              <button
                type="button"
                onClick={() => audioTrackInputRef.current?.click()}
                title={strings.loadAudioFileBtn}
                aria-label={strings.loadAudioFileBtn}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-amber-200/90 transition-colors hover:bg-white/10 hover:text-amber-200 cursor-pointer"
              >
                <Upload className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Add audio file</span>
              </button>

              {usingExternalAudioFile && (
                <div className="mt-2 px-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-300">
                    <span>Audio Sync</span>
                    <span className="font-mono tabular-nums">
                      {audioSyncOffsetMs >= 0 ? `+${audioSyncOffsetMs}` : audioSyncOffsetMs} ms
                    </span>
                  </div>
                  <div className="mt-1 grid grid-cols-5 gap-1">
                    {([-500, -100, 0, 100, 500] as const).map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() =>
                          setAudioSyncOffsetMs((ms) => (delta === 0 ? 0 : ms + delta))
                        }
                        className="h-6 rounded bg-white/10 font-mono text-[9px] text-slate-200 hover:bg-white/20 cursor-pointer"
                      >
                        {delta === 0 ? '0' : delta > 0 ? `+${delta}` : delta}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Responsive Subtitle or Audio DSP & 10-Band EQ Drawer */}
        {lockMode === 'none' &&
          activeDrawer !== 'none' &&
          activeDrawer !== 'languages' &&
          !(item.kind === 'audio' && activeDrawer === 'queue') && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="mx-drawer-surface mx-sheet-enter absolute inset-x-2 bottom-2 top-16 z-30 overflow-y-auto rounded-3xl border border-white/[0.1] bg-[#0B0D13]/96 p-4 text-white shadow-2xl backdrop-blur-2xl sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-16 sm:max-h-[calc(100%-15.5rem)] sm:w-96 lg:right-4 lg:top-20 lg:bottom-28 lg:max-h-none lg:w-[400px]"
          >
            {activeDrawer === 'subtitles' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">Subtitles</h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSubtitlesEnabled((prev) => !prev)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                        subtitlesEnabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {subtitlesEnabled ? 'On' : 'Off'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('none')}
                      aria-label="Close subtitle panel"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="text-xs text-slate-400">
                  Track:{' '}
                  <span className="text-slate-200">
                    {subtitlesEnabled ? subtitleLabel : 'Off (Disabled)'}
                  </span>
                  {activeEmbeddedSubIdx !== null
                    ? ' · Embedded in Video'
                    : subtitleCues.length > 0
                    ? ` (${subtitleCues.length} cues)`
                    : ''}
                </div>

                {(availableSubtitleTracks.length > 0 || embeddedSubtitleTracks.length > 0) && (
                  <div>
                    <span className="block text-xs text-slate-300">
                      Video &amp; Bundled Subtitle Tracks
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        data-testid="subtitle-track-off"
                        onClick={() => {
                          setSubtitlesEnabled(false);
                          showTempHud('Subtitles', 'OFF');
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          !subtitlesEnabled
                            ? 'bg-rose-500/85 text-white font-semibold'
                            : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        Off
                      </button>

                      {embeddedSubtitleTracks.map((track) => (
                        <button
                          key={`embedded-${track.index}`}
                          type="button"
                          onClick={() => {
                            setActiveEmbeddedSubIdx(track.index);
                            setSubtitleLabel(track.label);
                            setSubtitlesEnabled(true);
                            showTempHud('Subtitles', track.label);
                          }}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                            subtitlesEnabled && activeEmbeddedSubIdx === track.index
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {track.label}
                        </button>
                      ))}

                      {availableSubtitleTracks.map((track) => (
                        <button
                          key={track.lang}
                          type="button"
                          onClick={() => {
                            setActiveEmbeddedSubIdx(null);
                            setSubtitleCues(track.cues);
                            setSubtitleLabel(track.label);
                            setSubtitlesEnabled(true);
                            showTempHud('Subtitles', track.label);
                          }}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                            subtitlesEnabled &&
                            activeEmbeddedSubIdx === null &&
                            subtitleLabel === track.label
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {track.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => subtitleInputRef.current?.click()}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0D0F14] text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Load .SRT / .VTT / .ASS File
                </button>

                <div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>Sync Offset</span>
                    <span className="font-mono tabular-nums">
                      {subtitleOffsetMs >= 0 ? `+${subtitleOffsetMs}` : subtitleOffsetMs} ms
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((ms) => ms - 500)}
                      className="h-9 rounded-lg bg-[#0D0F14] font-mono text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      -500ms
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs(0)}
                      className="h-9 rounded-lg bg-[#0D0F14] text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((ms) => ms + 500)}
                      className="h-9 rounded-lg bg-[#0D0F14] font-mono text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      +500ms
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="block text-xs text-slate-300">Size</span>
                    <div className="mt-2 grid grid-cols-3 gap-1">
                      {(['sm', 'md', 'lg'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setSubtitleSize(sz)}
                          className={`h-9 rounded-lg text-xs font-medium uppercase cursor-pointer ${
                            subtitleSize === sz
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="block text-xs text-slate-300">Color</span>
                    <div className="mt-2 grid grid-cols-3 gap-1">
                      {(['white', 'yellow', 'cyan'] as const).map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setSubtitleColor(col)}
                          className={`h-9 rounded-lg text-[11px] font-medium capitalize cursor-pointer ${
                            subtitleColor === col
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {col}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Interactive Searchable Subtitle Transcript */}
                {subtitleCues.length > 0 && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        Interactive Transcript
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        Tap cue to jump
                      </span>
                    </div>
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        data-testid="subtitle-transcript-search"
                        value={subtitleTranscriptQuery}
                        onChange={(e) => setSubtitleTranscriptQuery(e.target.value)}
                        placeholder="Search dialogue in subtitles..."
                        aria-label="Search subtitle transcript"
                        className="h-9 w-full rounded-lg border border-slate-700 bg-[#0D0F14] pl-8 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                    <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                      {(() => {
                        const matched = filterSubtitleTranscript(
                          subtitleCues,
                          subtitleTranscriptQuery
                        );
                        if (matched.length === 0) {
                          return (
                            <p className="py-3 text-center text-[11px] text-slate-400">
                              No subtitle cues match &ldquo;{subtitleTranscriptQuery}&rdquo;.
                            </p>
                          );
                        }
                        return matched.map((cue) => {
                          const isCurrentCue = activeCue?.id === cue.id;
                          return (
                            <button
                              key={cue.id}
                              type="button"
                              onClick={() => {
                                seekTo(cue.startMs / 1000);
                                showTempHud('Jump', formatDuration(cue.startMs / 1000));
                              }}
                              className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                isCurrentCue
                                  ? 'border-amber-400/55 bg-amber-500/15 text-white'
                                  : 'border-white/5 bg-[#0D0F14] text-slate-300 hover:border-white/15 hover:text-white'
                              }`}
                            >
                              <span className="mt-0.5 shrink-0 font-mono text-[10px] font-semibold text-amber-300 tabular-nums">
                                {formatDuration(cue.startMs / 1000)}
                              </span>
                              <span className="leading-snug">{cue.text}</span>
                            </button>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeDrawer === 'audio' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-white">
                      Audio DSP &amp; EQ
                    </h2>
                    <p className="font-mono text-[10px] text-emerald-300/90">
                      SoundAlive Mastering DSP · {soundAlive.smartLimiter ? 'Smart Limiter ON' : 'Limiter Off'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-amber-300 tabular-nums">
                      {volumePercent}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('none')}
                      aria-label="Close DSP panel"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {onOpenAudioStudio && (
                  <button
                    type="button"
                    onClick={onOpenAudioStudio}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950 shadow-sm transition-colors hover:bg-amber-300 cursor-pointer"
                  >
                    <Sliders className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Open Full Audio DSP Studio (14 Profiles · FFT · Hearing L/R · A/B)
                  </button>
                )}

                {/* Volume & 200% Boost Slider + Smart Limiter */}
                <div className="rounded-xl border border-slate-800 bg-[#0D0F14] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <label htmlFor="volume-boost-range" className="font-medium text-slate-200">
                      Volume ({volumePercent}% · {decoderMode === 'HW' ? '100% Max' : '200% Boost'})
                    </label>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={soundAlive.smartLimiter}
                      onClick={() =>
                        setSoundAlive((prev) => ({ ...prev, smartLimiter: !prev.smartLimiter }))
                      }
                      className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold cursor-pointer ${
                        soundAlive.smartLimiter
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-slate-800 text-slate-400 border border-white/10'
                      }`}
                    >
                      Smart Limiter {soundAlive.smartLimiter ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <input
                    id="volume-boost-range"
                    type="range"
                    min={0}
                    max={decoderMode === 'HW' ? 100 : 200}
                    value={volumePercent}
                    onChange={(e) => {
                      if (isRealMediaElement) {
                        ensureAudioGraph();
                        audioCtxRef.current?.resume().catch(() => {});
                      }
                      const val = Number(e.target.value);
                      setVolumePercent(val);
                      if (val > 0 && isMuted) setIsMuted(false);
                    }}
                    className="w-full accent-amber-400"
                  />
                </div>

                {/* Dolby Atmos Spatial Audio Engine (Headphones + Speakers) */}
                <div className="rounded-xl border border-cyan-400/30 bg-gradient-to-br from-[#0F1624] to-[#0D0F14] p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
                          <path d="M2 5h4.2c3.9 0 6.5 2.7 6.5 7s-2.6 7-6.5 7H2V5zm3.1 2.8v8.4h1.1c2.1 0 3.3-1.6 3.3-4.2s-1.2-4.2-3.3-4.2H5.1zM22 5h-4.2c-3.9 0-6.5 2.7-6.5 7s2.6 7 6.5 7H22V5zm-3.1 11.2h-1.1c-2.1 0-3.3-1.6-3.3-4.2s1.2-4.2 3.3-4.2h1.1v8.4z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <div className="font-display text-xs font-bold uppercase tracking-wider text-cyan-200 truncate">
                          Dolby Atmos Engine
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 truncate">
                          {atmosDsp.active
                            ? atmosDsp.resolvedTarget === 'speakers'
                              ? 'Speakers: Crosstalk + Virtual Bass'
                              : 'Headphones: HRTF + Height Stage'
                            : 'Bypassed'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Toggle Dolby Atmos"
                      aria-checked={atmosDsp.active}
                      onClick={() =>
                        setSoundAlive((prev) =>
                          prev.atmosEnabled && prev.atmosMode !== 'off'
                            ? { ...prev, atmosEnabled: false }
                            : {
                                ...prev,
                                atmosEnabled: true,
                                atmosMode: prev.atmosMode === 'off' ? 'movie' : prev.atmosMode,
                              }
                        )
                      }
                      className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[10px] font-bold cursor-pointer transition-colors ${
                        atmosDsp.active
                          ? 'bg-cyan-400 text-slate-950'
                          : 'bg-slate-800 text-slate-400 border border-white/10'
                      }`}
                    >
                      {atmosDsp.active ? 'ATMOS ON' : 'ATMOS OFF'}
                    </button>
                  </div>

                  {/* Output Acoustic Target: Auto / Headphones / Speakers */}
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Dolby Atmos output target">
                    {([
                      { id: 'auto', label: 'Auto' },
                      { id: 'headphones', label: 'Headphones' },
                      { id: 'speakers', label: 'Speakers' },
                    ] as const).map((targetOpt) => {
                      const isSelected = soundAlive.atmosOutput === targetOpt.id;
                      const activeStyle =
                        targetOpt.id === 'headphones'
                          ? 'bg-cyan-400 text-slate-950 font-semibold'
                          : targetOpt.id === 'speakers'
                          ? 'bg-amber-400 text-slate-950 font-semibold'
                          : 'bg-emerald-400 text-slate-950 font-semibold';
                      return (
                        <button
                          key={targetOpt.id}
                          type="button"
                          onClick={() => {
                            if (isRealMediaElement) {
                              ensureAudioGraph();
                              audioCtxRef.current?.resume().catch(() => {});
                            }
                            setSoundAlive((prev) => ({
                              ...prev,
                              atmosOutput: targetOpt.id as AtmosOutputTarget,
                            }));
                            showTempHud('Atmos Output', targetOpt.label);
                          }}
                          className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg px-2 text-[11px] cursor-pointer transition-colors ${
                            isSelected
                              ? activeStyle
                              : 'border border-white/10 bg-[#141923] text-slate-300 hover:text-white'
                          }`}
                        >
                          {targetOpt.id === 'headphones' && (
                            <Headphones className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                          {targetOpt.id === 'speakers' && (
                            <Volume2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>{targetOpt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Atmos Object Modes */}
                  <div className="grid grid-cols-5 gap-1">
                    {ATMOS_MODE_PRESETS.map((modePreset) => {
                      const activeMode =
                        !soundAlive.atmosEnabled && modePreset.id === 'off'
                          ? true
                          : soundAlive.atmosEnabled && soundAlive.atmosMode === modePreset.id;
                      return (
                        <button
                          key={modePreset.id}
                          type="button"
                          onClick={() => {
                            if (isRealMediaElement) {
                              ensureAudioGraph();
                              audioCtxRef.current?.resume().catch(() => {});
                            }
                            setSoundAlive((prev) => applyAtmosModePreset(prev, modePreset.id));
                            showTempHud('Dolby Atmos', modePreset.name);
                          }}
                          className={`h-7 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                            activeMode
                              ? 'bg-cyan-500 text-slate-950'
                              : 'border border-white/10 bg-[#141923] text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {modePreset.name}
                        </button>
                      );
                    })}
                  </div>

                  {/* Spatial Tuning Dials */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Surround Stage</span>
                        <span className="font-mono text-cyan-300 tabular-nums">
                          {soundAlive.atmosSurround}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Atmos Surround Virtualizer"
                        min={0}
                        max={100}
                        value={soundAlive.atmosSurround}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            atmosEnabled: true,
                            atmosMode: 'custom' as AtmosMode,
                            atmosSurround: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-cyan-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Height / Air</span>
                        <span className="font-mono text-cyan-300 tabular-nums">
                          {soundAlive.atmosHeight}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Atmos Height Elevation"
                        min={0}
                        max={100}
                        value={soundAlive.atmosHeight}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            atmosEnabled: true,
                            atmosMode: 'custom' as AtmosMode,
                            atmosHeight: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-cyan-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Dialogue Clarity</span>
                        <span className="font-mono text-emerald-300 tabular-nums">
                          {soundAlive.atmosDialog}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Atmos Dialogue Enhancer"
                        min={0}
                        max={100}
                        value={soundAlive.atmosDialog}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            atmosEnabled: true,
                            atmosMode: 'custom' as AtmosMode,
                            atmosDialog: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-emerald-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Virtual Bass</span>
                        <span className="font-mono text-amber-300 tabular-nums">
                          {soundAlive.atmosVirtualBass}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Atmos Virtual Bass"
                        min={0}
                        max={100}
                        value={soundAlive.atmosVirtualBass}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            atmosEnabled: true,
                            atmosMode: 'custom' as AtmosMode,
                            atmosVirtualBass: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-amber-400"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-white/10 pt-2">
                    <span className="text-[11px] text-slate-300">Intelligent Volume Leveler</span>
                    <button
                      type="button"
                      role="switch"
                      aria-label="Toggle Atmos Volume Leveler"
                      aria-checked={soundAlive.atmosLeveler}
                      onClick={() =>
                        setSoundAlive((prev) => ({
                          ...prev,
                          atmosLeveler: !prev.atmosLeveler,
                        }))
                      }
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold cursor-pointer ${
                        soundAlive.atmosLeveler
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-slate-800 text-slate-400 border border-white/10'
                      }`}
                    >
                      {soundAlive.atmosLeveler ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>

                {/* Samsung Music SoundAlive Acoustic Engine */}
                <div className="rounded-xl border border-emerald-400/25 bg-[#0D0F14] p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-bold uppercase tracking-wider text-emerald-300">
                      Samsung SoundAlive Studio
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSoundAlive((prev) => applySoundAlivePreset(prev, 'flat'))
                      }
                      className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:text-white cursor-pointer"
                    >
                      Reset 0dB
                    </button>
                  </div>

                  {/* Live Frequency Response Curve */}
                  <div className="overflow-hidden rounded-lg border border-white/10 bg-[#07090E] px-2 py-1.5">
                    <svg
                      viewBox="0 0 220 46"
                      className="h-11 w-full"
                      aria-label="SoundAlive frequency response curve"
                    >
                      <line x1="0" y1="23" x2="220" y2="23" stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
                      <polyline
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="2.2"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={effectiveEqGains
                          .map((g, idx) => {
                            const x = 10 + (idx / 9) * 200;
                            const y = 23 - (g / 12) * 18;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ')}
                      />
                      {effectiveEqGains.map((g, idx) => {
                        const x = 10 + (idx / 9) * 200;
                        const y = 23 - (g / 12) * 18;
                        return (
                          <circle
                            key={EQ_BANDS[idx]}
                            cx={x}
                            cy={y}
                            r="2.4"
                            fill="#F59E0B"
                          />
                        );
                      })}
                    </svg>
                  </div>

                  {/* Dedicated Headphone Light Deep Sub-Bass Control */}
                  <div className="rounded-lg border border-cyan-400/20 bg-white/[0.03] px-2.5 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-cyan-200">
                        <Headphones className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                        Headphone Deep Bass
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-cyan-300 tabular-nums">
                          {soundAlive.deepBass}%
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-label="Toggle Headphone Deep Bass"
                          aria-checked={soundAlive.deepBass > 0}
                          onClick={() =>
                            setSoundAlive((prev) => ({
                              ...prev,
                              deepBass: prev.deepBass > 0 ? 0 : 32,
                            }))
                          }
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold cursor-pointer ${
                            soundAlive.deepBass > 0
                              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
                              : 'bg-slate-800 text-slate-400 border border-white/10'
                          }`}
                        >
                          {soundAlive.deepBass > 0 ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      aria-label="Headphone Deep Bass level"
                      min={0}
                      max={100}
                      value={soundAlive.deepBass}
                      onChange={(e) =>
                        setSoundAlive((prev) => ({
                          ...prev,
                          deepBass: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-cyan-400"
                    />
                  </div>

                  {/* SoundAlive Acoustic Dials */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Bass Boost</span>
                        <span className="font-mono text-amber-300 tabular-nums">{soundAlive.bassBoost}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="SoundAlive Bass Boost"
                        min={0}
                        max={100}
                        value={soundAlive.bassBoost}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            presetId: 'custom',
                            bassBoost: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-amber-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Vocal Clarity</span>
                        <span className="font-mono text-cyan-300 tabular-nums">{soundAlive.clarity}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="SoundAlive Vocal Clarity"
                        min={0}
                        max={100}
                        value={soundAlive.clarity}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            presetId: 'custom',
                            clarity: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-cyan-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Tube Amp Pro</span>
                        <span className="font-mono text-amber-300 tabular-nums">{soundAlive.tubeWarmth}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Tube Amp Pro warmth"
                        min={0}
                        max={100}
                        value={soundAlive.tubeWarmth}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            presetId: 'custom',
                            tubeWarmth: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full accent-amber-400"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Concert Hall</span>
                        <span className="font-mono text-emerald-300 tabular-nums">{soundAlive.concertHall}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Concert Hall spatial depth"
                        min={0}
                        max={100}
                        value={soundAlive.concertHall}
                        onChange={(e) =>
                          setSoundAlive((prev) => ({
                            ...prev,
                            presetId: 'custom',
                            concertHall: Number(e.target.value),
                            stereoWidth: Math.max(prev.stereoWidth, Math.round(Number(e.target.value) * 0.8)),
                          }))
                        }
                        className="mt-1 w-full accent-emerald-400"
                      />
                    </div>
                  </div>

                  {/* SoundAlive Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {EQ_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setSoundAlive((prev) => applySoundAlivePreset(prev, preset.id));
                          showTempHud('SoundAlive', preset.name);
                        }}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                          selectedPresetId === preset.id
                            ? 'bg-emerald-500 text-slate-950'
                            : 'border border-white/10 bg-[#141923] text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>

                  {/* Crossfade Duration */}
                  <div className="flex items-center justify-between border-t border-white/10 pt-2">
                    <span className="text-[11px] text-slate-300">Smooth Fade-In</span>
                    <div className="flex gap-1">
                      {([0, 2, 5] as const).map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setSoundAlive((prev) => ({ ...prev, crossfadeSec: sec }))}
                          className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold cursor-pointer ${
                            soundAlive.crossfadeSec === sec
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-[#141923] text-slate-300 hover:text-white'
                          }`}
                        >
                          {sec === 0 ? 'Off' : `${sec}s`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 10-Band Graphic Equalizer */}
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>10-Band Fine Equalizer</span>
                    <span className="font-mono text-[10px] text-slate-400">±12 dB</span>
                  </div>

                  <div className="mt-2.5 grid grid-cols-5 gap-2 sm:grid-cols-10 sm:gap-1">
                    {EQ_BANDS.map((band, idx) => (
                      <div key={band} className="flex flex-col items-center gap-1">
                        <span className="font-mono text-[9px] text-amber-300 tabular-nums">
                          {effectiveEqGains[idx] >= 0 ? `+${Math.round(effectiveEqGains[idx])}` : Math.round(effectiveEqGains[idx])}
                        </span>
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          value={eqGains[idx]}
                          aria-label={`${band} gain`}
                          onChange={(e) => {
                            const updated: EqTenBand = [...eqGains];
                            updated[idx] = Number(e.target.value);
                            setSoundAlive((prev) => ({
                              ...prev,
                              presetId: 'custom',
                              eqGains: updated,
                            }));
                          }}
                          className="h-14 w-4 accent-emerald-400 [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="font-mono text-[9px] text-slate-400">{band}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* A-B Repeat & Sleep Timer */}
                <div className="grid gap-3 border-t border-slate-800 pt-3">
                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Repeat className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        A-B Repeat
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {pointASec !== null ? `A ${formatDuration(pointASec)}` : 'A --'} ·{' '}
                        {pointBSec !== null ? `B ${formatDuration(pointBSec)}` : 'B --'}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setPointASec(currentTimeSec)}
                        className="h-9 rounded-lg bg-[#0D0F14] text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        Set A
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const a = pointASec ?? 0;
                          if (pointASec === null) setPointASec(a);
                          setPointBSec(Math.max(a + 2, currentTimeSec));
                        }}
                        className="h-9 rounded-lg bg-[#0D0F14] text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        Set B
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPointASec(null);
                          setPointBSec(null);
                        }}
                        className="h-9 rounded-lg bg-[#0D0F14] text-xs text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        Sleep Timer
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {sleepRemainingSec !== null ? formatDuration(sleepRemainingSec) : 'Off'}
                      </span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {([0, 15, 30, 60] as const).map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setSleepRemainingSec(mins === 0 ? null : mins * 60)}
                          className={`h-8 rounded-lg text-xs font-medium cursor-pointer ${
                            (mins === 0 && sleepRemainingSec === null) ||
                            (mins > 0 && sleepRemainingSec === mins * 60)
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {mins === 0 ? 'Off' : `${mins}m`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeDrawer === 'bookmarks' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">Bookmarks</h2>
                  <button
                    type="button"
                    onClick={() => setActiveDrawer('none')}
                    aria-label="Close bookmarks panel"
                    className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {onAddBookmark && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const label =
                        bookmarkLabelInput.trim() || `Scene ${formatDuration(currentTimeSec)}`;
                      onAddBookmark(item.id, currentTimeSec, label);
                      setBookmarkLabelInput('');
                      showTempHud('Bookmark', formatDuration(currentTimeSec));
                    }}
                    className="space-y-2 rounded-xl border border-slate-800 bg-[#0D0F14] p-3"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>Mark Current Position</span>
                      <span className="font-mono text-amber-400 tabular-nums">
                        {formatDuration(currentTimeSec)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={bookmarkLabelInput}
                        onChange={(e) => setBookmarkLabelInput(e.target.value)}
                        placeholder={`Label (e.g. Intro at ${formatDuration(currentTimeSec)})`}
                        aria-label="Bookmark label"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-slate-700 bg-[#141923] px-2.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add
                      </button>
                    </div>
                  </form>
                )}

                {itemBookmarks.length === 0 ? (
                  <div className="rounded-xl border border-slate-800/80 bg-[#0D0F14] p-4 text-center text-xs text-slate-400">
                    No bookmarks yet. Save timestamps to jump straight back to key scenes.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {itemBookmarks.map((bm) => (
                      <li
                        key={bm.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#0D0F14] px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            seekTo(bm.timeSec);
                            showTempHud('Bookmark', formatDuration(bm.timeSec));
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                        >
                          <span className="shrink-0 rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300 tabular-nums">
                            {formatDuration(bm.timeSec)}
                          </span>
                          <span className="truncate text-xs font-medium text-slate-200 hover:text-white">
                            {bm.label}
                          </span>
                        </button>
                        {onRemoveBookmark && (
                          <button
                            type="button"
                            onClick={() => onRemoveBookmark(item.id, bm.id)}
                            aria-label={`Remove bookmark ${bm.label}`}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {activeDrawer === 'queue' && item.kind !== 'audio' && (
              <UpNextQueuePanel
                currentItem={item}
                queueItems={queueItems}
                isPlaying={isPlaying}
                shuffleEnabled={shuffleEnabled}
                repeatMode={repeatMode}
                onPlayItem={(queued) => onPlayItemFromQueue?.(queued)}
                onTogglePlay={togglePlay}
                onToggleShuffle={onToggleShuffle}
                onCycleRepeat={onCycleRepeat}
                onMoveItem={onMoveQueueItem}
                onRemoveItem={onRemoveFromQueue}
                onClearQueue={onClearQueue}
                onClose={() => setActiveDrawer('none')}
              />
            )}

            {activeDrawer === 'picture' && item.kind === 'video' && (
              <div data-testid="picture-studio-drawer" className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-white">
                      Cinema Picture Studio
                    </h2>
                    <p className="font-mono text-[10px] text-amber-300/90">
                      Real-time Color Grading · Mirror · Eye-Care
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPictureSettings(DEFAULT_VIDEO_PICTURE_SETTINGS);
                        showTempHud('Picture', 'Reset to Standard');
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-[#0D0F14] px-2 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('none')}
                      aria-label="Close picture studio"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Color Profiles */}
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-slate-300">Color Profile</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {VIDEO_COLOR_PRESETS.map((preset, idx) => {
                      const active = pictureSettings.profile === preset.id;
                      const isLastOdd =
                        idx === VIDEO_COLOR_PRESETS.length - 1 && VIDEO_COLOR_PRESETS.length % 2 === 1;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`picture-preset-${preset.id}`}
                          onClick={() => {
                            setPictureSettings((prev) =>
                              applyColorProfilePreset(preset.id, prev.mirrored)
                            );
                            showTempHud('Picture', preset.label);
                          }}
                          className={`rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                            isLastOdd ? 'col-span-2' : ''
                          } ${
                            active
                              ? 'border-amber-400 bg-amber-400 text-slate-950'
                              : 'border-white/10 bg-[#0D0F14] text-slate-200 hover:border-white/25'
                          }`}
                        >
                          <div className="text-xs font-bold">{preset.label}</div>
                          <div
                            className={`mt-0.5 text-[10px] leading-tight ${
                              active ? 'text-slate-900/80' : 'text-slate-400'
                            }`}
                          >
                            {preset.shortDesc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Manual Grading Sliders */}
                <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0D0F14] p-3">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="picture-contrast" className="text-slate-300">
                        Contrast
                      </label>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {pictureSettings.contrast}%
                      </span>
                    </div>
                    <input
                      id="picture-contrast"
                      type="range"
                      min={60}
                      max={160}
                      value={pictureSettings.contrast}
                      onChange={(e) =>
                        setPictureSettings((prev) => ({
                          ...prev,
                          contrast: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-amber-400"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="picture-saturate" className="text-slate-300">
                        Color Saturation
                      </label>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {pictureSettings.saturate}%
                      </span>
                    </div>
                    <input
                      id="picture-saturate"
                      type="range"
                      min={0}
                      max={180}
                      value={pictureSettings.saturate}
                      onChange={(e) =>
                        setPictureSettings((prev) => ({
                          ...prev,
                          saturate: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-amber-400"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="picture-warmth" className="text-slate-300">
                        Warmth / Night Eye-Care
                      </label>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {pictureSettings.warmth}%
                      </span>
                    </div>
                    <input
                      id="picture-warmth"
                      type="range"
                      min={0}
                      max={60}
                      value={pictureSettings.warmth}
                      onChange={(e) =>
                        setPictureSettings((prev) => ({
                          ...prev,
                          warmth: Number(e.target.value),
                        }))
                      }
                      className="mt-1 w-full accent-amber-400"
                    />
                  </div>
                </div>

                {/* Horizontal Mirror Flip */}
                <button
                  type="button"
                  data-testid="picture-mirror-toggle"
                  onClick={() => {
                    setPictureSettings((prev) => {
                      const nextMirrored = !prev.mirrored;
                      showTempHud('Mirror Flip', nextMirrored ? 'ON' : 'OFF');
                      return { ...prev, mirrored: nextMirrored };
                    });
                  }}
                  aria-pressed={pictureSettings.mirrored}
                  className={`flex min-h-[40px] w-full items-center justify-between rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                    pictureSettings.mirrored
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-slate-800 bg-[#0D0F14] text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <FlipHorizontal2 className="h-4 w-4" aria-hidden="true" />
                    Horizontal Mirror Flip
                  </span>
                  <span className="font-mono text-[11px]">
                    {pictureSettings.mirrored ? 'MIRRORED' : 'NORMAL'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Bottom Transport Dock (Floating Capsule Glass for Video; Music uses MusicNowPlayingStage transport) */}
        {item.kind === 'video' && lockMode === 'none' && controlsVisible && (
          <div
            data-testid="player-bottom-controls"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 bg-transparent pb-[max(0.65rem,env(safe-area-inset-bottom))] pl-[max(0.65rem,env(safe-area-inset-left))] pr-[max(0.65rem,env(safe-area-inset-right))] pt-2 sm:px-5 sm:pb-4 lg:px-0 lg:pb-0 lg:pt-0"
          >
            <div
              className="mx-auto max-w-5xl rounded-2xl border border-white/[0.12] bg-[#0B0D13]/78 px-2.5 py-2 text-white shadow-[0_12px_36px_rgba(0,0,0,0.48)] backdrop-blur-xl sm:px-4 sm:py-2.5 lg:max-w-none lg:rounded-none lg:border-0 lg:border-t lg:border-white/[0.08] lg:bg-[#050608]/92 lg:px-6 lg:py-3"
            >
              {/* 1. Song / Video Timeline Scrubber (or Live Broadcast Status) */}
              {item.isLiveStream ? (
                <div className="flex items-center gap-3 py-1">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-rose-400">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
                    LIVE
                  </span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15">
                    <div className="h-full w-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-rose-400 opacity-85" />
                  </div>
                  <span className="font-mono text-[11px] font-medium tabular-nums text-cyan-300">
                    {item.resolution || 'Live Broadcast'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 sm:gap-3">
                  <span
                    data-testid="player-current-time"
                    className="font-mono text-[11px] font-medium tabular-nums text-white sm:text-xs"
                  >
                    {formatDuration(videoScrubSec ?? currentTimeSec)}
                  </span>
                  <div className="relative flex h-6 flex-1 items-center">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/15"
                    >
                      <div
                        className="h-full bg-white/25 transition-[width] duration-200"
                        style={{ width: `${bufferedPct}%` }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 bg-amber-400"
                        style={{
                          width: `${durationSec > 0 ? Math.min(100, Math.max(0, ((videoScrubSec ?? currentTimeSec) / durationSec) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Seek timeline"
                      min={0}
                      max={durationSec}
                      step={0.1}
                      value={videoScrubSec ?? currentTimeSec}
                      onChange={(e) => {
                        const nextVal = Number(e.target.value);
                        setVideoScrubSec(nextVal);
                        seekTo(nextVal);
                      }}
                      onPointerUp={() => setVideoScrubSec(null)}
                      onPointerCancel={() => setVideoScrubSec(null)}
                      onBlur={() => setVideoScrubSec(null)}
                      className="mx-player-range relative z-10 w-full cursor-pointer accent-amber-500"
                    />
                    {computeTimelineMarkers(itemBookmarks, durationSec).map((marker) => (
                      <button
                        key={marker.id}
                        type="button"
                        data-testid="timeline-bookmark-marker"
                        onClick={(e) => {
                          e.stopPropagation();
                          seekTo(marker.timeSec);
                          showTempHud('Scene', `${marker.label} · ${formatDuration(marker.timeSec)}`);
                        }}
                        title={`${marker.label} (${formatDuration(marker.timeSec)})`}
                        aria-label={`Jump to bookmark ${marker.label} at ${formatDuration(marker.timeSec)}`}
                        style={{ left: `${marker.percent}%` }}
                        className="group/pin absolute top-1/2 z-20 h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300 ring-2 ring-black/70 transition-transform hover:scale-150 cursor-pointer"
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-200/80 sm:text-xs">
                    {formatDuration(durationSec)}
                  </span>
                </div>
              )}

              {/* 2. VIDEO: Single-Line Unified Outer Controls Below Timeline */}
                <div
                  data-testid="player-primary-controls"
                  className="mt-2 flex flex-nowrap items-center justify-between gap-1 overflow-x-auto sm:gap-2"
                >
                  <div className="flex shrink-0 flex-nowrap items-center gap-0.5 sm:gap-1.5">
                    {onToggleShuffle && (
                      <button
                        type="button"
                        data-testid="player-shuffle-btn"
                        onClick={() => {
                          onToggleShuffle();
                          showTempHud('Shuffle', !shuffleEnabled ? 'ON' : 'OFF');
                        }}
                        aria-label="Toggle shuffle"
                        aria-pressed={shuffleEnabled}
                        title={shuffleEnabled ? 'Shuffle On' : 'Shuffle Off'}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-full cursor-pointer transition-colors sm:h-9 sm:w-9 ${
                          shuffleEnabled
                            ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/45'
                            : 'text-slate-200 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        <Shuffle className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                      </button>
                    )}

                    {onPrevTrack && (
                      <button
                        type="button"
                        onClick={() => onPrevTrack(currentTimeSec)}
                        aria-label="Previous track"
                        title="Previous track"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 cursor-pointer sm:h-9 sm:w-9"
                      >
                        <SkipBack className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={isPlaying ? 'Pause playback' : 'Resume playback'}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-md shadow-amber-500/25 transition-transform hover:bg-amber-300 active:scale-95 cursor-pointer sm:h-10 sm:w-10"
                    >
                      {isPlaying ? (
                        <Pause className="h-4 w-4 fill-current sm:h-4.5 sm:w-4.5" aria-hidden="true" />
                      ) : (
                        <Play className="ml-0.5 h-4 w-4 fill-current sm:h-4.5 sm:w-4.5" aria-hidden="true" />
                      )}
                    </button>

                    {onNextTrack && (
                      <button
                        type="button"
                        onClick={() => onNextTrack(currentTimeSec, false)}
                        aria-label="Next track"
                        title="Next track"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 cursor-pointer sm:h-9 sm:w-9"
                      >
                        <SkipForward className="h-4 w-4 sm:h-4.5 sm:w-4.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <div
                    data-testid="player-quick-controls"
                    className="flex shrink-0 flex-nowrap items-center gap-1 sm:gap-1.5"
                  >
                    <button
                      type="button"
                      data-testid="player-audio-track-btn"
                      onClick={() => setActiveDrawer((prev) => (prev === 'languages' ? 'none' : 'languages'))}
                      aria-label="Select audio language track"
                      aria-pressed={activeDrawer === 'languages'}
                      title={selectedAudioTrack?.label ?? 'Audio Language'}
                      className={`inline-flex h-8 items-center gap-1 rounded-xl px-2 text-[11px] font-semibold transition-colors cursor-pointer sm:h-9 sm:px-2.5 sm:text-xs ${
                        activeDrawer === 'languages'
                          ? 'bg-cyan-400 text-slate-950'
                          : 'bg-white/12 text-white hover:bg-white/22'
                      }`}
                    >
                      <Languages className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="hidden sm:inline">
                        {builtInTracks.length > 1 && selectedAudioTrack?.language
                          ? `Audio · ${selectedAudioTrack.language}`
                          : 'Language'}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="player-aspect-btn"
                      onClick={() => {
                        const next = cycleAspectMode(aspectMode);
                        setAspectMode(next);
                        showTempHud('Aspect', next.toUpperCase());
                      }}
                      aria-label="Cycle aspect ratio"
                      title={`Aspect Ratio: ${aspectMode.toUpperCase()}`}
                      className={`inline-flex h-8 items-center gap-1 rounded-xl px-2 text-[11px] font-semibold uppercase transition-colors cursor-pointer sm:h-9 sm:px-2.5 sm:text-xs ${
                        aspectMode !== 'fit'
                          ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/40'
                          : 'bg-white/12 text-white hover:bg-white/22'
                      }`}
                    >
                      <Ratio className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
                      <span>{aspectMode}</span>
                    </button>

                    <button
                      type="button"
                      data-testid="player-subtitle-toggle"
                      onClick={handleQuickSubtitleToggle}
                      aria-label={subtitlesEnabled ? 'Turn subtitles off' : 'Turn subtitles on'}
                      aria-pressed={subtitlesEnabled}
                      title={
                        subtitlesEnabled
                          ? `Subtitles ON (${subtitleLabel}) — tap to turn OFF`
                          : 'Subtitles OFF — tap to turn ON'
                      }
                      className={`inline-flex h-8 items-center gap-1 rounded-xl px-2 text-[11px] font-semibold transition-colors cursor-pointer sm:h-9 sm:px-2.5 sm:text-xs ${
                        subtitlesEnabled
                          ? 'bg-amber-400 text-slate-950 shadow-sm shadow-amber-500/25'
                          : 'bg-white/12 text-white/90 hover:bg-white/22 hover:text-white'
                      }`}
                    >
                      <Captions className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="hidden sm:inline">{subtitlesEnabled ? 'CC On' : 'CC Off'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsMuted((prev) => !prev)}
                      aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                      title={isMuted ? 'Muted (0%)' : `Volume ${volumePercent}%`}
                      className="inline-flex h-8 items-center gap-1 rounded-xl bg-white/12 px-2 text-white transition-colors hover:bg-white/22 cursor-pointer sm:h-9 sm:px-2.5"
                    >
                      {isMuted ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400 sm:h-4 sm:w-4" aria-hidden="true" />
                      ) : (
                        <Volume2
                          className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${volumePercent > 100 ? 'text-amber-300' : ''}`}
                          aria-hidden="true"
                        />
                      )}
                      <span
                        data-testid="player-volume-readout"
                        className={`hidden font-mono text-[11px] font-semibold tabular-nums md:inline ${
                          isMuted
                            ? 'text-rose-400'
                            : volumePercent > 100
                            ? 'text-amber-300'
                            : 'text-white'
                        }`}
                      >
                        {isMuted ? '0%' : `${volumePercent}%`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const idx = SPEED_STEPS.indexOf(playbackSpeed as (typeof SPEED_STEPS)[number]);
                        const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
                        setPlaybackSpeed(next);
                        showTempHud('Speed', `${next}x`);
                      }}
                      aria-label="Cycle playback speed"
                      className="inline-flex h-8 items-center rounded-xl bg-white/12 px-2 font-mono text-[11px] font-semibold text-white transition-colors hover:bg-white/22 cursor-pointer sm:h-9 sm:px-2.5 sm:text-xs"
                    >
                      {playbackSpeed}x
                    </button>

                    <button
                      type="button"
                      onClick={handleFullscreen}
                      aria-label="Toggle fullscreen"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white/12 text-white transition-colors hover:bg-white/22 cursor-pointer sm:h-9 sm:w-9"
                    >
                      <Maximize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      data-testid="toggle-more-controls"
                      aria-expanded={moreControlsOpen}
                      aria-controls="player-extra-controls"
                      onClick={() => setMoreControlsOpen((prev) => !prev)}
                      className={`inline-flex h-8 items-center gap-1 rounded-xl border px-2 text-[11px] font-semibold transition-colors cursor-pointer sm:h-9 sm:px-2.5 sm:text-xs ${
                        moreControlsOpen
                          ? 'border-amber-400/60 bg-amber-400 text-slate-950'
                          : 'border-white/20 bg-white/12 text-white hover:bg-white/22'
                      }`}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                      <span className="hidden sm:inline">{moreControlsOpen ? 'Less' : 'More'}</span>
                    </button>
                  </div>
                </div>
              {/* 4. Separate Expandable Tray for Overflow Controls */}
              {moreControlsOpen && (
                <div
                  id="player-extra-controls"
                  data-testid="player-extra-controls"
                  className="mt-2.5 flex max-h-[38vh] flex-wrap items-center justify-center gap-1.5 overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#050608]/80 p-2.5 backdrop-blur-md sm:max-h-none sm:overflow-visible"
                >
                  {item.kind === 'video' && onCycleRepeat && (
                    <button
                      type="button"
                      data-testid="player-repeat-btn"
                      onClick={() => {
                        const nextMode =
                          repeatMode === 'off' ? 'All' : repeatMode === 'all' ? 'One' : 'Off';
                        onCycleRepeat();
                        showTempHud('Repeat', nextMode);
                      }}
                      aria-label={`Repeat mode: ${repeatMode}`}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                        repeatMode !== 'off'
                          ? 'bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/40'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      {repeatMode === 'one' ? (
                        <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Repeat: {repeatMode.toUpperCase()}</span>
                    </button>
                  )}

                  {onToggleFavorite && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleFavorite(item.id);
                        showTempHud('Favorite', item.isFavorite ? 'Removed' : 'Saved');
                      }}
                      aria-label="Favorite track"
                      aria-pressed={Boolean(item.isFavorite)}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-medium cursor-pointer ${
                        item.kind === 'video' ? '' : 'sm:hidden'
                      } ${
                        item.isFavorite
                          ? 'bg-rose-500/25 text-rose-300'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-current' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{item.isFavorite ? 'Liked' : 'Like'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label="Fullscreen mode"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer md:hidden"
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Full</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      seekTo(currentTimeSec - settings.seekStepSec);
                      showTempHud('Rewind', `-${settings.seekStepSec}s`);
                    }}
                    aria-label={`Rewind ${settings.seekStepSec} seconds`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <Rewind className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>-{settings.seekStepSec}s</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      seekTo(currentTimeSec + settings.seekStepSec);
                      showTempHud('Forward', `+${settings.seekStepSec}s`);
                    }}
                    aria-label={`Forward ${settings.seekStepSec} seconds`}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+{settings.seekStepSec}s</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setActiveDrawer((prev) => (prev === 'subtitles' ? 'none' : 'subtitles'))
                    }
                    aria-label="Subtitle settings"
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                      activeDrawer === 'subtitles'
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    <Captions className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Subtitles</span>
                  </button>

                  {(onAddBookmark || itemBookmarks.length > 0) && (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveDrawer((prev) => (prev === 'bookmarks' ? 'none' : 'bookmarks'))
                      }
                      aria-label="Bookmarks"
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                        activeDrawer === 'bookmarks'
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Bookmarks{itemBookmarks.length > 0 ? ` (${itemBookmarks.length})` : ''}</span>
                    </button>
                  )}

                  {(onPlayItemFromQueue || queueItems.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setActiveDrawer((prev) => (prev === 'queue' ? 'none' : 'queue'))}
                      aria-label="Playback queue"
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                        activeDrawer === 'queue'
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Queue{queueItems.length > 0 ? ` (${queueItems.length})` : ''}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const next = cycleDecoderMode(decoderMode);
                      setDecoderMode(next);
                      if (next === 'SW') {
                        if (useNativeAndroidVideo) {
                          controlAndroidEmbeddedVideo('decoderMode', { mode: 'SW' });
                          showTempHud('Decoder', 'SW (FFmpeg + 200% Boost)');
                        } else if (isAndroidWebView()) {
                          showTempHud('Decoder', 'SW (200% Boost)');
                        } else {
                          setVideoLoadStage('sw-remux');
                          showTempHud('Decoder', 'SW (FFmpeg Engine)');
                        }
                      } else {
                        if (useNativeAndroidVideo) {
                          controlAndroidEmbeddedVideo('decoderMode', { mode: next });
                        } else if (videoLoadStage === 'sw-remux') {
                          setVideoLoadStage(resolveInitialVideoLoadStage(item.sourceUrl));
                        }
                        showTempHud('Decoder', next);
                      }
                      if (next === 'HW' && volumePercent > 100) setVolumePercent(100);
                    }}
                    aria-label="Cycle decoder mode"
                    className="inline-flex min-h-[36px] items-center rounded-xl border border-white/15 bg-white/10 px-2.5 font-mono text-xs font-bold text-amber-300 hover:bg-white/20 cursor-pointer"
                  >
                    {decoderMode}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setLockMode('standard');
                      setActiveDrawer('none');
                    }}
                    aria-label="Screen Lock"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lock</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setLockMode('kids');
                      setActiveDrawer('none');
                    }}
                    aria-label="Kids Lock"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <Baby className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Kids</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const nextZoom = cycleVideoZoomPreset(videoZoom);
                      setVideoZoom(nextZoom);
                      showTempHud('Zoom', `${Math.round(nextZoom * 100)}%`);
                    }}
                    aria-label="Cycle video zoom"
                    className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 font-mono text-xs font-semibold cursor-pointer ${
                      videoZoom > 1.01
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{videoZoom.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}x</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (isAndroidWebView()) {
                        manualOrientationRef.current = true;
                        const currentlyLandscape = window.innerWidth > window.innerHeight;
                        const nextMode: 'landscape' | 'portrait' = currentlyLandscape
                          ? 'portrait'
                          : 'landscape';
                        setRotationDeg(0);
                        setAndroidOrientationMode(nextMode);
                        setAndroidScreenOrientation(nextMode);
                        showTempHud('Rotate', nextMode === 'landscape' ? 'Landscape' : 'Portrait');
                      } else {
                        const nextDeg = ((rotationDeg + 90) % 360) as 0 | 90 | 180 | 270;
                        setRotationDeg(nextDeg);
                        showTempHud('Rotate', `${nextDeg}°`);
                      }
                    }}
                    aria-label="Rotate screen"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Rotate</span>
                  </button>

                  {item.kind === 'video' && (
                    <>
                      <button
                        type="button"
                        data-testid="player-picture-btn"
                        onClick={() =>
                          setActiveDrawer((prev) => (prev === 'picture' ? 'none' : 'picture'))
                        }
                        aria-label="Cinema Picture Studio color grading"
                        aria-pressed={activeDrawer === 'picture'}
                        className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                          activeDrawer === 'picture' || pictureSettings.profile !== 'standard'
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-white/10 text-white hover:bg-white/20'
                        }`}
                      >
                        <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Picture</span>
                      </button>

                      <button
                        type="button"
                        data-testid="player-mirror-btn"
                        onClick={() => {
                          setPictureSettings((prev) => {
                            const nextMirrored = !prev.mirrored;
                            showTempHud('Mirror', nextMirrored ? 'ON' : 'OFF');
                            return { ...prev, mirrored: nextMirrored };
                          });
                        }}
                        aria-label="Mirror flip video horizontally"
                        aria-pressed={pictureSettings.mirrored}
                        className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                          pictureSettings.mirrored
                            ? 'bg-cyan-400 text-slate-950'
                            : 'bg-white/10 text-white hover:bg-white/20'
                        }`}
                      >
                        <FlipHorizontal2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Mirror</span>
                      </button>
                    </>
                  )}

                  {item.kind === 'video' && onToggleVideoBgPlay && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleVideoBgPlay();
                        showTempHud(
                          'BG Play',
                          !videoBgPlay ? 'Audio Only on Minimize' : 'PiP Window on Minimize'
                        );
                      }}
                      aria-label="Toggle video background play"
                      aria-pressed={videoBgPlay}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold cursor-pointer ${
                        videoBgPlay
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                    >
                      <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>BG Play</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleFrameScreenshot}
                    aria-label="Capture frame screenshot"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Shot</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePipToggle}
                    aria-label="Picture in Picture"
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-white/10 px-2.5 text-xs font-medium text-white hover:bg-white/20 cursor-pointer"
                  >
                    <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>PiP</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
          </>
          )}
        </div>

        {/* Floating PiP Footer Transport Controls */}
        {isFloatingPipVideo && (
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#0B0D13]/96 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-xs font-semibold text-white">
                {trackMeta.primaryTitle}
              </div>
              <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-slate-400">
                {formatDuration(currentTimeSec)} / {formatDuration(durationSec)}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {onPrevTrack && (
                <button
                  type="button"
                  onClick={() => onPrevTrack(currentTimeSec)}
                  aria-label="Previous video"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause mini video' : 'Play mini video'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-400 text-slate-950 hover:bg-amber-300 cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
              </button>
              {onNextTrack && (
                <button
                  type="button"
                  onClick={() => onNextTrack(currentTimeSec, false)}
                  aria-label="Next video"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              {onToggleVideoBgPlay && (
                <button
                  type="button"
                  onClick={onToggleVideoBgPlay}
                  aria-label="Switch video to background audio play"
                  title="Switch to Background Audio"
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                >
                  <Headphones className="h-3 w-3" aria-hidden="true" />
                  BG
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Persistent Minimized Background Audio Control Bar */}
      {minimized && !isFloatingPipVideo && (
        <aside
          data-testid="bg-mini-player"
          aria-label="Background Mini Player"
          className="fixed bottom-24 left-3 right-3 z-50 overflow-hidden rounded-3xl border border-white/[0.1] bg-[#0B0D13]/96 text-white shadow-2xl backdrop-blur-2xl md:bottom-24 md:left-auto md:right-6 md:w-[460px] lg:bottom-5 lg:right-6 lg:w-[420px]"
        >
          <div className="h-0.5 w-full bg-white/10" aria-hidden="true">
            <div
              className="h-full bg-emerald-400 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:gap-2.5 sm:p-3">
            <button
              type="button"
              onClick={() => onMinimizeChange?.(false)}
              className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 text-left cursor-pointer"
            >
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-500/20 to-teal-500/10 text-emerald-300 sm:h-11 sm:w-11"
              >
                {item.kind === 'audio' && effectiveAudioArtwork ? (
                  <img
                    src={effectiveAudioArtwork}
                    alt={musicDisplay?.title || trackMeta.primaryTitle}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : item.kind === 'audio' ? (
                  <Disc3 className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                ) : (
                  <Headphones className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-xs font-semibold text-white">
                  {musicDisplay?.title || trackMeta.primaryTitle}
                </div>
                {item.kind === 'audio' && (musicDisplay?.artist || trackMeta.hasDistinctFileName) && (
                  <div className="truncate font-mono text-[10px] text-emerald-300/90">
                    {musicDisplay?.artist || trackMeta.fileNameLabel}
                  </div>
                )}
                <div className="mt-0.5 truncate font-mono text-[10.5px] tabular-nums text-slate-400 sm:text-[11px]">
                  {isPlaying ? 'Playing' : 'Paused'} · {formatDuration(currentTimeSec)}
                  <span className="hidden sm:inline"> / {formatDuration(durationSec)}</span>
                </div>
              </div>
            </button>

            <div className="flex items-center gap-0.5 shrink-0 sm:gap-1">
              {onPrevTrack && (
                <button
                  type="button"
                  onClick={() => onPrevTrack(currentTimeSec)}
                  aria-label="Previous background track"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer sm:h-9 sm:w-9"
                >
                  <SkipBack className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause background playback' : 'Resume background playback'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-950 hover:bg-slate-100 cursor-pointer sm:h-10 sm:w-10"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                )}
              </button>
              {onNextTrack && (
                <button
                  type="button"
                  onClick={() => onNextTrack(currentTimeSec, false)}
                  aria-label="Next background track"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer sm:h-9 sm:w-9"
                >
                  <SkipForward className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {item.kind === 'video' && onToggleVideoBgPlay && (
                <button
                  type="button"
                  onClick={onToggleVideoBgPlay}
                  aria-label="Switch back to Picture-in-Picture video window"
                  title="Show Video PiP"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-amber-300 hover:bg-white/10 cursor-pointer sm:h-9 sm:w-9"
                >
                  <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onMinimizeChange?.(false)}
                aria-label="Expand player"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 cursor-pointer sm:h-9 sm:w-9"
              >
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onClose(currentTimeRef.current, durationRef.current)}
                aria-label="Close background player"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer sm:h-9 sm:w-9"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
