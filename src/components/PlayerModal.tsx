import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Baby,
  Bookmark,
  BookmarkPlus,
  Camera,
  Captions,
  Clock,
  FastForward,
  Headphones,
  ListVideo,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  Music,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Rewind,
  RotateCw,
  Sliders,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TranslationStrings } from '../i18n/translations';
import type {
  AspectMode,
  DecoderMode,
  ExternalAudioTrack,
  LockMode,
  MediaItem,
  PlayerSettings,
  SubtitleCue,
  VideoColorProfile,
} from '../types/media';
import {
  COLOR_PROFILES,
  EQ_BANDS,
  EQ_BAND_FREQUENCIES,
  EQ_PRESETS,
  SPEED_STEPS,
  computeBrightnessFromDrag,
  computeSeekFromDrag,
  computeVolumeFromDrag,
  cycleAspectMode,
  cycleDecoderMode,
  evaluateAbRepeat,
  getNextQueueItem,
  resolveDragGestureMode,
  type GestureDragMode,
} from '../utils/playerState';
import {
  findActiveCue,
  formatDuration,
  formatTimeDelta,
  parseSubtitles,
} from '../utils/subtitles';

interface PlayerModalProps {
  item: MediaItem;
  settings: PlayerSettings;
  strings: TranslationStrings;
  minimized?: boolean;
  allMediaItems?: MediaItem[];
  queueIds?: string[];
  onMinimizeChange?: (minimized: boolean) => void;
  onPlayItemFromQueue?: (nextItem: MediaItem) => void;
  onRemoveFromQueue?: (itemId: string) => void;
  onClearQueue?: () => void;
  onAddBookmark?: (itemId: string, timeSec: number, label: string) => void;
  onRemoveBookmark?: (itemId: string, bookmarkId: string) => void;
  onToggleFavorite?: (itemId: string) => void;
  onClose: (resumeSec: number) => void;
}

interface RippleSpark {
  id: number;
  x: number;
  y: number;
  color: string;
}

type DrawerTab = 'none' | 'subtitles' | 'audio' | 'bookmarks' | 'queue';
type EqTenBand = [number, number, number, number, number, number, number, number, number, number];
type SubtitleColor = 'white' | 'yellow' | 'cyan';

const COLOR_PROFILE_LIST = Object.values(COLOR_PROFILES);

export function PlayerModal({
  item,
  settings,
  strings,
  minimized = false,
  allMediaItems = [],
  queueIds = [],
  onMinimizeChange,
  onPlayItemFromQueue,
  onRemoveFromQueue,
  onClearQueue,
  onAddBookmark,
  onRemoveBookmark,
  onToggleFavorite,
  onClose,
}: PlayerModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const externalAudioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const audioTrackInputRef = useRef<HTMLInputElement | null>(null);

  // Web Audio API refs for live 0-200% Gain + 10-band Equalizer + AnalyserNode spectrum
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const mediaSourceConnectedRef = useRef(false);

  const isRealMediaElement = Boolean(item.sourceUrl);
  const isAudioStage = item.kind === 'audio' || item.sceneTheme === 'audio';

  const initialResume =
    settings.resumePlayback && item.resumeSec > 0 && item.resumeSec < item.durationSec - 2
      ? item.resumeSec
      : 0;

  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTimeSec, setCurrentTimeSec] = useState(initialResume);
  const demoTimeRef = useRef<number>(initialResume);
  const lastUiSyncRef = useRef<number>(0);
  const [durationSec, setDurationSec] = useState(Math.max(1, item.durationSec));
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [decoderMode, setDecoderMode] = useState<DecoderMode>(settings.defaultDecoder);
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [rotationDeg, setRotationDeg] = useState<0 | 90 | 180 | 270>(0);
  const [brightness, setBrightness] = useState(1.0);
  const [volumePercent, setVolumePercent] = useState(100);
  const [isMuted, setIsMuted] = useState(false);

  const [colorProfileId, setColorProfileId] = useState<VideoColorProfile>('standard');
  const [ambientGlowEnabled, setAmbientGlowEnabled] = useState(true);
  const [bookmarkLabelInput, setBookmarkLabelInput] = useState('');

  const [lockMode, setLockMode] = useState<LockMode>('none');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>('none');

  // Multi-Language & External Dubbed Audio Tracks state
  const builtInTracks: ExternalAudioTrack[] = useMemo(
    () =>
      item.audioTracks.map((label, idx) => ({
        id: `builtin-${idx}`,
        label,
        language: label.split(' ')[0] || 'Default',
        codec: item.codec,
        url: '',
        isExternalFile: false,
      })),
    [item.audioTracks, item.codec]
  );

  const [customAudioTracks, setCustomAudioTracks] = useState<ExternalAudioTrack[]>([]);
  const allAudioTracks = useMemo(
    () => [...builtInTracks, ...customAudioTracks],
    [builtInTracks, customAudioTracks]
  );

  const preferredTrackId = useMemo(() => {
    const match = builtInTracks.find((t) =>
      t.label.toLowerCase().includes(settings.preferredAudioLanguage.toLowerCase())
    );
    return match?.id ?? builtInTracks[0]?.id ?? 'builtin-0';
  }, [builtInTracks, settings.preferredAudioLanguage]);

  const [activeAudioTrackId, setActiveAudioTrackId] = useState<string>(preferredTrackId);
  const [audioSyncOffsetMs, setAudioSyncOffsetMs] = useState(0);

  const selectedAudioTrack = useMemo(
    () => allAudioTracks.find((t) => t.id === activeAudioTrackId) ?? allAudioTracks[0],
    [allAudioTracks, activeAudioTrackId]
  );
  const usingExternalAudioFile = Boolean(selectedAudioTrack?.isExternalFile && selectedAudioTrack.url);

  // Subtitles state
  const availableSubtitleTracks = item.subtitleTracks ?? [];
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(item.defaultSubtitles.length > 0);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>(item.defaultSubtitles);
  const [subtitleLabel, setSubtitleLabel] = useState(
    availableSubtitleTracks[0]?.label ??
      (item.defaultSubtitles.length > 0 ? 'English' : 'None loaded')
  );
  const [subtitleOffsetMs, setSubtitleOffsetMs] = useState(0);
  const [subtitleSize, setSubtitleSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [subtitleColor, setSubtitleColor] = useState<SubtitleColor>('white');

  // 10-Band EQ, A-B Repeat, Sleep Timer
  const [selectedPresetId, setSelectedPresetId] = useState('flat');
  const [eqGains, setEqGains] = useState<EqTenBand>([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const [pointASec, setPointASec] = useState<number | null>(null);
  const [pointBSec, setPointBSec] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  // Gesture HUD & Kids Lock ripples
  const [gestureHud, setGestureHud] = useState<{
    label: string;
    value: string;
    side?: 'left' | 'right' | 'center';
    percent?: number;
  } | null>(null);
  const [kidsRipples, setKidsRipples] = useState<RippleSpark[]>([]);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);

  // Drag & 2.0x Hold Speed tracking
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    mode: GestureDragMode;
    startBrightness: number;
    startVolume: number;
    startTimeSec: number;
    moved: boolean;
  } | null>(null);
  const holdSpeedTimerRef = useRef<number | null>(null);
  const priorSpeedRef = useRef<number | null>(null);
  const holdBoostActiveRef = useRef(false);
  const hudTimeoutRef = useRef<number | null>(null);

  const activeColorProfile = COLOR_PROFILES[colorProfileId];

  const queueItems = useMemo(() => {
    const map = new Map(allMediaItems.map((m) => [m.id, m]));
    return queueIds
      .map((id) => map.get(id))
      .filter((m): m is MediaItem => Boolean(m && !m.isPrivate));
  }, [allMediaItems, queueIds]);

  const bookmarks = item.bookmarks ?? [];

  const showTempHud = (
    label: string,
    value: string,
    side: 'left' | 'right' | 'center' = 'center',
    percent?: number,
    autoHide = true
  ) => {
    setGestureHud({ label, value, side, percent });
    if (hudTimeoutRef.current) {
      window.clearTimeout(hudTimeoutRef.current);
      hudTimeoutRef.current = null;
    }
    if (autoHide) {
      hudTimeoutRef.current = window.setTimeout(() => {
        setGestureHud(null);
      }, 950);
    }
  };

  const showNotice = (msg: string) => {
    setNoticeBanner(msg);
    window.setTimeout(() => setNoticeBanner(null), 2800);
  };

  // Initialize Web Audio API GainNode + 10-band Equalizer + AnalyserNode
  const ensureAudioGraph = () => {
    const videoEl = videoRef.current;
    if (!videoEl || mediaSourceConnectedRef.current) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(videoEl);
      const filters = EQ_BAND_FREQUENCIES.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type =
          idx === 0
            ? 'lowshelf'
            : idx === EQ_BAND_FREQUENCIES.length - 1
            ? 'highshelf'
            : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.1;
        filter.gain.value = eqGains[idx] ?? 0;
        return filter;
      });
      const gain = ctx.createGain();
      gain.gain.value = isMuted ? 0 : volumePercent / 100;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));

      let prevNode: AudioNode = source;
      for (const f of filters) {
        prevNode.connect(f);
        prevNode = f;
      }
      prevNode.connect(gain);
      gain.connect(analyser);
      analyser.connect(ctx.destination);

      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      analyserRef.current = analyser;
      filtersRef.current = filters;
      mediaSourceConnectedRef.current = true;
    } catch {
      // Cross-origin streams without CORS headers fall back to native element volume
    }
  };

  // Sync volume & mute to both video & external dubbed audio track
  useEffect(() => {
    const gain = gainNodeRef.current;
    if (gain) {
      gain.gain.value = isMuted || usingExternalAudioFile ? 0 : volumePercent / 100;
    }
    if (videoRef.current) {
      videoRef.current.muted = isMuted || usingExternalAudioFile;
      if (!gain) {
        videoRef.current.volume = Math.min(1, volumePercent / 100);
      } else {
        videoRef.current.volume = 1;
      }
    }
    if (externalAudioRef.current) {
      externalAudioRef.current.muted = isMuted;
      externalAudioRef.current.volume = Math.min(1, volumePercent / 100);
    }
  }, [volumePercent, isMuted, usingExternalAudioFile]);

  // Sync 10-band EQ
  useEffect(() => {
    filtersRef.current.forEach((filter, idx) => {
      filter.gain.value = eqGains[idx] ?? 0;
    });
  }, [eqGains]);

  // Sync playback rate
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
    if (externalAudioRef.current) {
      externalAudioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  // Keep external dubbed <audio> file synchronized with main video/demo timeline
  useEffect(() => {
    const extEl = externalAudioRef.current;
    if (!extEl || !usingExternalAudioFile || !selectedAudioTrack) return;

    if (extEl.src !== selectedAudioTrack.url) {
      extEl.src = selectedAudioTrack.url;
    }
    const targetSec = Math.max(0, currentTimeSec + audioSyncOffsetMs / 1000);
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
    currentTimeSec,
  ]);

  // Sleep Timer countdown
  useEffect(() => {
    if (sleepRemainingSec === null) return;
    if (sleepRemainingSec <= 0) {
      setIsPlaying(false);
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
  }, [sleepRemainingSec]);

  // Real <video> initial resume seek & autoplay + queue auto-advance on end
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!isRealMediaElement || !videoEl) return;

    const handleLoadedMetadata = () => {
      const dur =
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration
          : item.durationSec;
      setDurationSec(dur);
      if (settings.resumePlayback && item.resumeSec > 0 && item.resumeSec < dur - 2) {
        videoEl.currentTime = item.resumeSec;
      }
      videoEl.play().catch(() => setIsPlaying(false));
    };

    const handleTimeUpdate = () => {
      const t = videoEl.currentTime;
      setCurrentTimeSec(t);
      const jumpTo = evaluateAbRepeat(t, pointASec, pointBSec);
      if (jumpTo !== null) {
        videoEl.currentTime = jumpTo;
      }
    };

    const handleEnded = () => {
      const next = getNextQueueItem(allMediaItems, queueIds, item.id);
      if (next && onPlayItemFromQueue) {
        onPlayItemFromQueue(next);
        return;
      }
      setIsPlaying(false);
    };

    videoEl.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('ended', handleEnded);

    return () => {
      videoEl.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('ended', handleEnded);
    };
  }, [
    isRealMediaElement,
    item.id,
    item.durationSec,
    item.resumeSec,
    settings.resumePlayback,
    pointASec,
    pointBSec,
    allMediaItems,
    queueIds,
    onPlayItemFromQueue,
  ]);

  // Motion Cinema / Real Audio Spectrum Canvas Engine
  useEffect(() => {
    const shouldRenderCanvas = !isRealMediaElement || isAudioStage;
    if (!shouldRenderCanvas) return;

    let rafId = 0;
    let lastTs = performance.now();

    const img = new Image();
    if (item.thumbnailUrl) {
      img.src = item.thumbnailUrl;
    }

    const renderFrame = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (!isRealMediaElement && isPlaying) {
        let next = demoTimeRef.current + dt * playbackSpeed;
        const loopTarget = evaluateAbRepeat(next, pointASec, pointBSec);
        if (loopTarget !== null) {
          next = loopTarget;
          demoTimeRef.current = next;
          setCurrentTimeSec(next);
          lastUiSyncRef.current = now;
        } else {
          if (next >= durationSec) {
            const nextQueued = getNextQueueItem(allMediaItems, queueIds, item.id);
            if (nextQueued && onPlayItemFromQueue) {
              onPlayItemFromQueue(nextQueued);
              return;
            }
            next = 0;
          }
          demoTimeRef.current = next;
          if (now - lastUiSyncRef.current >= 250) {
            lastUiSyncRef.current = now;
            setCurrentTimeSec(next);
          }
        }
      }

      const canvas = canvasRef.current;
      if (canvas && !minimized) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = '#07090D';
          ctx.fillRect(0, 0, w, h);

          if (img.complete && img.naturalWidth > 0) {
            const t = now * 0.00035;
            const scale = aspectMode === 'crop' ? 1.18 : 1.06 + Math.sin(t) * 0.025;
            const drawW = w * scale;
            const drawH = h * scale;
            const offsetX = (w - drawW) / 2 + Math.sin(t * 0.8) * 12;
            const offsetY = (h - drawH) / 2 + Math.cos(t * 0.6) * 7;
            ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
          }

          if (isAudioStage) {
            ctx.fillStyle = 'rgba(8, 9, 13, 0.64)';
            ctx.fillRect(0, 0, w, h);

            // Real Web Audio AnalyserNode FFT readout when available
            let freqBins: Uint8Array<ArrayBuffer> | null = null;
            if (analyserRef.current && freqDataRef.current) {
              analyserRef.current.getByteFrequencyData(freqDataRef.current);
              freqBins = freqDataRef.current;
            }

            const barCount = 44;
            const barWidth = (w * 0.72) / barCount;
            const startX = w * 0.14;
            for (let i = 0; i < barCount; i++) {
              const eqIdx = Math.min(9, Math.floor((i / barCount) * 10));
              const eqBoost = 1 + (eqGains[eqIdx] ?? 0) * 0.05;
              const liveSample = freqBins ? freqBins[i % freqBins.length] / 255 : 0;
              const phase = now * 0.004 * (isPlaying ? playbackSpeed : 0.2) + i * 0.38;
              const fallbackAmp =
                (0.18 + 0.52 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.5))) * eqBoost;
              const amp =
                liveSample > 0.03 ? Math.max(0.15, liveSample * eqBoost) : fallbackAmp;
              const barH = Math.min(h * 0.46, h * 0.36 * amp);

              const barGrad = ctx.createLinearGradient(0, h * 0.52 - barH / 2, 0, h * 0.52 + barH / 2);
              barGrad.addColorStop(0, '#F59E0B');
              barGrad.addColorStop(0.55, '#10B981');
              barGrad.addColorStop(1, '#22D3EE');
              ctx.fillStyle = barGrad;

              ctx.fillRect(
                startX + i * barWidth + 2,
                h * 0.52 - barH / 2,
                Math.max(3, barWidth - 4),
                barH
              );
            }
          } else {
            const grad = ctx.createLinearGradient(0, h * 0.62, 0, h);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(1, 'rgba(8,9,13,0.52)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, h * 0.62, w, h * 0.38);
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [
    isRealMediaElement,
    isAudioStage,
    isPlaying,
    playbackSpeed,
    durationSec,
    pointASec,
    pointBSec,
    item.id,
    item.thumbnailUrl,
    aspectMode,
    eqGains,
    minimized,
    allMediaItems,
    queueIds,
    onPlayItemFromQueue,
  ]);

  // Cleanup URLs, timers, and AudioContext
  useEffect(() => {
    return () => {
      if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
      if (holdSpeedTimerRef.current) window.clearTimeout(holdSpeedTimerRef.current);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
      customAudioTracks.forEach((t) => {
        if (t.url.startsWith('blob:')) URL.revokeObjectURL(t.url);
      });
    };
  }, [customAudioTracks]);

  // Keyboard shortcuts
  useEffect(() => {
    if (minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        seekTo(currentTimeSec - settings.seekStepSec);
        showTempHud('Rewind', `-${settings.seekStepSec}s`);
      } else if (e.key === 'ArrowRight') {
        seekTo(currentTimeSec + settings.seekStepSec);
        showTempHud('Forward', `+${settings.seekStepSec}s`);
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((prev) => !prev);
      } else if (e.key.toLowerCase() === 'f') {
        handleFullscreen();
      } else if (e.key.toLowerCase() === 'l') {
        setLockMode((prev) => (prev === 'none' ? 'standard' : 'none'));
      } else if (e.key.toLowerCase() === 'b' && onAddBookmark) {
        const rounded = Math.round(currentTimeSec);
        onAddBookmark(item.id, rounded, `Scene @ ${formatDuration(rounded)}`);
        showTempHud('Bookmark Saved', formatDuration(rounded));
      } else if (e.key === 'Escape') {
        if (activeDrawer !== 'none') {
          setActiveDrawer('none');
        } else if (lockMode === 'none') {
          onClose(currentTimeSec);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const seekTo = (targetSec: number) => {
    const clamped = Math.max(0, Math.min(durationSec, targetSec));
    demoTimeRef.current = clamped;
    setCurrentTimeSec(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    if (externalAudioRef.current && usingExternalAudioFile) {
      externalAudioRef.current.currentTime = Math.max(0, clamped + audioSyncOffsetMs / 1000);
    }
  };

  const togglePlay = () => {
    ensureAudioGraph();
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    if (videoRef.current && isRealMediaElement) {
      if (videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  const clearHoldSpeedTimer = () => {
    if (holdSpeedTimerRef.current !== null) {
      window.clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (lockMode === 'kids') {
      const rect = e.currentTarget.getBoundingClientRect();
      const colors = ['#F59E0B', '#22D3EE', '#10B981', '#F43F5E'];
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

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      mode: 'undecided',
      startBrightness: brightness,
      startVolume: volumePercent,
      startTimeSec: currentTimeSec,
      moved: false,
    };

    clearHoldSpeedTimer();
    holdBoostActiveRef.current = false;
    holdSpeedTimerRef.current = window.setTimeout(() => {
      const drag = dragStateRef.current;
      if (drag && drag.active && !drag.moved) {
        priorSpeedRef.current = playbackSpeed;
        holdBoostActiveRef.current = true;
        setPlaybackSpeed(2.0);
        showTempHud('Speed Boost', '2.0x Hold', 'center', undefined, false);
      }
    }, 450);

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !drag.active || !stage || lockMode !== 'none') return;
    if (holdBoostActiveRef.current) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const rect = stage.getBoundingClientRect();

    if (drag.mode === 'undecided') {
      const resolved = resolveDragGestureMode(dx, dy, drag.startX, rect.left, rect.width, 12);
      if (resolved === 'undecided') return;
      drag.mode = resolved;
    }

    clearHoldSpeedTimer();
    drag.moved = true;

    if (drag.mode === 'brightness') {
      const nextB = computeBrightnessFromDrag(drag.startBrightness, dy, rect.height);
      setBrightness(nextB);
      const pct = Math.round(((nextB - 0.2) / 1.3) * 100);
      showTempHud('Brightness', `${Math.round(nextB * 100)}%`, 'left', pct, false);
    } else if (drag.mode === 'volume') {
      const nextVol = computeVolumeFromDrag(drag.startVolume, dy, rect.height, decoderMode);
      setVolumePercent(nextVol);
      if (nextVol > 0 && isMuted) setIsMuted(false);
      const maxV = decoderMode === 'HW' ? 100 : 200;
      showTempHud(
        nextVol > 100 ? 'Boost' : 'Volume',
        `${nextVol}%`,
        'right',
        Math.round((nextVol / maxV) * 100),
        false
      );
    } else if (drag.mode === 'seek') {
      const target = computeSeekFromDrag(drag.startTimeSec, dx, rect.width, durationSec);
      seekTo(target);
      showTempHud(formatDuration(target), formatTimeDelta(target - drag.startTimeSec), 'center', undefined, false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    clearHoldSpeedTimer();
    const wasHoldBoost = holdBoostActiveRef.current;
    if (wasHoldBoost) {
      holdBoostActiveRef.current = false;
      const restoreSpeed = priorSpeedRef.current ?? 1.0;
      priorSpeedRef.current = null;
      setPlaybackSpeed(restoreSpeed);
      setGestureHud(null);
    }

    const drag = dragStateRef.current;
    dragStateRef.current = null;
    try {
      if (drag && e.currentTarget.hasPointerCapture?.(drag.pointerId)) {
        e.currentTarget.releasePointerCapture?.(drag.pointerId);
      }
    } catch {
      // Ignore synthetic events
    }
    if (drag?.moved) {
      if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
      hudTimeoutRef.current = window.setTimeout(() => {
        setGestureHud(null);
      }, 750);
    }
    if (!wasHoldBoost && drag && !drag.moved && lockMode === 'none') {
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
    setSubtitleCues(parsed);
    setSubtitleLabel(file.name);
    setSubtitlesEnabled(parsed.length > 0);
    showTempHud('Subtitles', `${parsed.length} cues loaded`);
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

  const handleQuickBookmark = () => {
    if (!onAddBookmark) return;
    const rounded = Math.round(currentTimeSec);
    onAddBookmark(item.id, rounded, `Scene @ ${formatDuration(rounded)}`);
    showTempHud('Bookmark Saved', formatDuration(rounded));
  };

  const handleBookmarkFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddBookmark) return;
    const rounded = Math.round(currentTimeSec);
    const label = bookmarkLabelInput.trim() || `Scene @ ${formatDuration(rounded)}`;
    onAddBookmark(item.id, rounded, label);
    setBookmarkLabelInput('');
    showTempHud('Bookmark Saved', label);
  };

  const handleFrameScreenshot = () => {
    try {
      const offscreen = document.createElement('canvas');
      if (isRealMediaElement && !isAudioStage && videoRef.current && videoRef.current.videoWidth > 0) {
        offscreen.width = videoRef.current.videoWidth;
        offscreen.height = videoRef.current.videoHeight;
        const ctx = offscreen.getContext('2d');
        ctx?.drawImage(videoRef.current, 0, 0, offscreen.width, offscreen.height);
      } else if (canvasRef.current) {
        offscreen.width = canvasRef.current.width;
        offscreen.height = canvasRef.current.height;
        const ctx = offscreen.getContext('2d');
        ctx?.drawImage(canvasRef.current, 0, 0);
      } else {
        showNotice('Screenshot capture unavailable on this frame.');
        return;
      }
      const dataUrl = offscreen.toDataURL('image/png');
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
    const videoEl = videoRef.current;
    if (videoEl && document.pictureInPictureEnabled && isRealMediaElement && !isAudioStage) {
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
    if (!stageRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stageRef.current.requestFullscreen?.().catch(() => {});
    }
  };

  const activeCue = useMemo(() => {
    if (!subtitlesEnabled) return null;
    return findActiveCue(subtitleCues, currentTimeSec * 1000, subtitleOffsetMs);
  }, [subtitlesEnabled, subtitleCues, currentTimeSec, subtitleOffsetMs]);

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

  const stageFilter = `brightness(${brightness}) ${activeColorProfile.filterCss}`.trim();

  const hiddenAudioElement = <audio ref={externalAudioRef} className="hidden" />;

  // Background Play Mini-Player Dock (when minimized)
  if (minimized) {
    return (
      <>
        {hiddenAudioElement}
        {isRealMediaElement && (
          <video
            ref={videoRef}
            src={item.sourceUrl}
            playsInline
            preload="auto"
            crossOrigin="anonymous"
            className="hidden"
          />
        )}
        <aside
          aria-label="Background Mini Player"
          className="glass-dock fixed bottom-16 left-3 right-3 z-50 flex items-center justify-between gap-3 rounded-2xl border-amber-400/30 p-3 shadow-2xl md:bottom-4 md:left-auto md:right-6 md:w-96"
        >
          <button
            type="button"
            onClick={() => onMinimizeChange?.(false)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
          >
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-300">
              {item.kind === 'audio' ? (
                <Music className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Headphones className="h-5 w-5 text-amber-400" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-xs font-semibold text-white">
                {item.title}
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400 tabular-nums">
                {formatDuration(currentTimeSec)} / {formatDuration(durationSec)} ·{' '}
                {selectedAudioTrack?.label ?? item.codec}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause background playback' : 'Resume background playback'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onMinimizeChange?.(false)}
              aria-label="Expand player"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onClose(currentTimeSec)}
              aria-label="Close background player"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </aside>
      </>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${item.title}`}
      className="fixed inset-0 z-50 flex h-[100dvh] w-[100dvw] flex-col overflow-hidden bg-[#050609] text-white select-none"
    >
      {hiddenAudioElement}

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

      {/* Video / Gesture Stage */}
      <div
        ref={stageRef}
        data-testid="player-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className="relative flex-1 overflow-hidden bg-[#050609] touch-none"
      >
        {/* Ambient Cinema Room Glow Backdrop */}
        {ambientGlowEnabled && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-45"
            style={{
              background:
                'radial-gradient(ellipse 68% 58% at 50% 50%, rgba(245, 158, 11, 0.14), rgba(34, 211, 238, 0.06) 45%, transparent 78%)',
            }}
          />
        )}

        {/* Hidden native audio/video carrier when rendering audio canvas visualizer */}
        {isRealMediaElement && isAudioStage && (
          <video
            ref={videoRef}
            src={item.sourceUrl}
            playsInline
            preload="auto"
            crossOrigin="anonymous"
            className="hidden"
          />
        )}

        <div
          className="relative z-10 flex h-full w-full items-center justify-center transition-[filter,transform] duration-150"
          style={{
            filter: stageFilter,
            transform: rotationDeg !== 0 ? `rotate(${rotationDeg}deg)` : undefined,
          }}
        >
          {isRealMediaElement && !isAudioStage ? (
            <video
              ref={videoRef}
              src={item.sourceUrl}
              playsInline
              preload="auto"
              crossOrigin="anonymous"
              className={`h-full w-full will-change-transform ${videoObjectClass}`}
            />
          ) : (
            <canvas
              ref={canvasRef}
              width={1280}
              height={720}
              className={`h-full w-full will-change-transform ${videoObjectClass}`}
            />
          )}
        </div>

        {/* Color Grade Optical Tint Layer */}
        {activeColorProfile.tintOverlayCss !== 'transparent' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10"
            style={{ backgroundColor: activeColorProfile.tintOverlayCss }}
          />
        )}

        {/* Subtitle Overlay */}
        {activeCue && (
          <div
            data-testid="active-subtitle"
            className="pointer-events-none absolute inset-x-3 bottom-24 z-20 flex justify-center sm:inset-x-6 sm:bottom-28"
          >
            <p
              className={`max-w-3xl whitespace-pre-line rounded-lg bg-black/80 px-4 py-1.5 text-center font-medium leading-snug shadow-lg ${subtitleTextSizeClass} ${subtitleColorClass}`}
            >
              {activeCue.text}
            </p>
          </div>
        )}

        {/* Non-overlapping Edge Meter (Left Brightness / Right Volume) & Upper-Center Seek/Action HUD */}
        {gestureHud && (
          <>
            {gestureHud.side === 'left' && typeof gestureHud.percent === 'number' && (
              <div
                data-testid="gesture-hud"
                className="pointer-events-none absolute left-4 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-amber-400/35 bg-[#0B0D14]/92 px-3 py-3 shadow-xl backdrop-blur-md"
              >
                <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <div className="h-28 w-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="w-full rounded-full bg-amber-400 transition-all duration-75"
                    style={{
                      height: `${Math.max(4, Math.min(100, gestureHud.percent))}%`,
                      marginTop: `${100 - Math.max(4, Math.min(100, gestureHud.percent))}%`,
                    }}
                  />
                </div>
                <span className="font-mono text-[11px] font-bold tabular-nums text-amber-200">
                  {gestureHud.value}
                </span>
              </div>
            )}

            {gestureHud.side === 'right' && typeof gestureHud.percent === 'number' && (
              <div
                data-testid="gesture-hud"
                className="pointer-events-none absolute right-4 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-cyan-400/35 bg-[#0B0D14]/92 px-3 py-3 shadow-xl backdrop-blur-md"
              >
                <Volume2 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <div className="h-28 w-1.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="w-full rounded-full bg-cyan-400 transition-all duration-75"
                    style={{
                      height: `${Math.max(4, Math.min(100, gestureHud.percent))}%`,
                      marginTop: `${100 - Math.max(4, Math.min(100, gestureHud.percent))}%`,
                    }}
                  />
                </div>
                <span className="font-mono text-[11px] font-bold tabular-nums text-cyan-200">
                  {gestureHud.value}
                </span>
              </div>
            )}

            {gestureHud.side === 'center' && (
              <div
                data-testid="gesture-hud"
                className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-2xl border border-amber-400/35 bg-[#0B0D14]/92 px-5 py-2.5 text-center shadow-xl backdrop-blur-md"
              >
                <div className="text-[11px] font-medium text-amber-300">{gestureHud.label}</div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-white">
                  {gestureHud.value}
                </div>
              </div>
            )}
          </>
        )}

        {/* Kids Lock Tap Ripples */}
        {kidsRipples.map((spark) => (
          <span
            key={spark.id}
            aria-hidden="true"
            className="pointer-events-none absolute z-30 h-16 w-16 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-2"
            style={{ left: spark.x, top: spark.y, borderColor: spark.color }}
          />
        ))}

        {/* Transient Notice */}
        {noticeBanner && (
          <div className="pointer-events-none absolute left-1/2 top-16 z-30 -translate-x-1/2 whitespace-nowrap rounded-lg border border-amber-400/30 bg-[#0E1119]/95 px-4 py-2 text-xs text-slate-200 shadow-lg">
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
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-400/40 bg-[#0B0D14]/90 px-4 text-xs font-semibold text-white backdrop-blur-md hover:bg-white/10 cursor-pointer"
            >
              <LockOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
              {lockMode === 'kids' ? 'Unlock Kids Lock' : 'Unlock Screen'}
            </button>
          </div>
        )}

        {/* Top Bar Overlay */}
        {lockMode === 'none' && controlsVisible && (
          <div
            data-testid="player-top-controls"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/90 via-black/60 to-transparent pb-3 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 sm:py-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => onClose(currentTimeSec)}
                aria-label="Close player"
                className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-xs font-semibold text-white truncate sm:text-base">
                  {item.title}
                </h1>
                <p className="truncate font-mono text-[10px] text-slate-300 tabular-nums sm:text-[11px]">
                  {decoderMode} · {item.resolution} · {playbackSpeed}x ·{' '}
                  {selectedAudioTrack?.label ?? item.codec}
                  {colorProfileId !== 'standard' ? ` · ${activeColorProfile.label}` : ''}
                  {sleepRemainingSec !== null
                    ? ` · Sleep ${formatDuration(sleepRemainingSec)}`
                    : ''}
                  {pointASec !== null && pointBSec !== null ? ' · A-B' : ''}
                </p>
              </div>
            </div>

            <div className="no-scrollbar flex max-w-[60%] shrink-0 items-center gap-1 overflow-x-auto sm:max-w-none sm:gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = cycleDecoderMode(decoderMode);
                  setDecoderMode(next);
                  if (next === 'HW' && volumePercent > 100) setVolumePercent(100);
                  showTempHud('Decoder', next);
                }}
                aria-label="Cycle decoder mode"
                className="min-h-[38px] rounded-lg border border-amber-400/35 bg-black/60 px-2 font-mono text-xs font-semibold text-amber-300 hover:bg-white/10 cursor-pointer sm:px-2.5"
              >
                {decoderMode}
              </button>

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(item.id)}
                  aria-label={item.isFavorite ? 'Remove favorite' : 'Mark favorite'}
                  aria-pressed={Boolean(item.isFavorite)}
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-black/60 text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Star
                    className={`h-4 w-4 ${
                      item.isFavorite ? 'fill-amber-400 text-amber-400' : 'text-slate-300'
                    }`}
                    aria-hidden="true"
                  />
                </button>
              )}

              {onAddBookmark && (
                <button
                  type="button"
                  onClick={handleQuickBookmark}
                  aria-label="Bookmark current scene timestamp"
                  title="Bookmark Scene (B)"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-black/60 text-amber-300 hover:bg-white/10 cursor-pointer"
                >
                  <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((prev) => (prev === 'bookmarks' ? 'none' : 'bookmarks'))
                }
                aria-label="Scene bookmarks drawer"
                className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2 text-xs font-medium cursor-pointer sm:px-2.5 ${
                  activeDrawer === 'bookmarks'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-black/60 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Bookmark className="h-4 w-4 shrink-0" aria-hidden="true" />
                {bookmarks.length > 0 && (
                  <span className="font-mono text-[10px] tabular-nums">{bookmarks.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((prev) => (prev === 'subtitles' ? 'none' : 'subtitles'))
                }
                aria-label="Subtitles and video look"
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium cursor-pointer sm:px-2.5 ${
                  activeDrawer === 'subtitles'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-black/60 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Captions className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">Look & Subs</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDrawer((prev) => (prev === 'audio' ? 'none' : 'audio'))}
                aria-label="Audio tracks and Equalizer"
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium cursor-pointer sm:px-2.5 ${
                  activeDrawer === 'audio'
                    ? 'bg-cyan-400 text-slate-950 font-semibold'
                    : 'bg-black/60 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Sliders className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">Audio & EQ</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDrawer((prev) => (prev === 'queue' ? 'none' : 'queue'))}
                aria-label="Up Next queue"
                className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg px-2 text-xs font-medium cursor-pointer sm:px-2.5 ${
                  activeDrawer === 'queue'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-black/60 text-slate-200 hover:bg-white/10'
                }`}
              >
                <ListVideo className="h-4 w-4 shrink-0" aria-hidden="true" />
                {queueItems.length > 0 && (
                  <span className="font-mono text-[10px] tabular-nums">{queueItems.length}</span>
                )}
              </button>

              {onMinimizeChange && (
                <button
                  type="button"
                  onClick={() => onMinimizeChange(true)}
                  aria-label="Minimize to background audio play"
                  title="Background Play"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-black/60 text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={handleFrameScreenshot}
                aria-label="Capture frame screenshot"
                title="Screenshot"
                className="hidden min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-black/60 text-slate-200 hover:bg-white/10 cursor-pointer sm:inline-flex"
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handlePipToggle}
                aria-label="Picture in Picture"
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg bg-black/60 text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Drawer: Look & Subtitles / Audio & EQ / Scene Bookmarks / Up Next Queue */}
        {lockMode === 'none' && activeDrawer !== 'none' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="glass-dock absolute inset-x-2 bottom-2 top-16 z-30 overflow-y-auto rounded-2xl p-4 shadow-2xl sm:inset-x-auto sm:bottom-auto sm:right-4 sm:top-16 sm:max-h-[calc(100%-5.5rem)] sm:w-96"
          >
            {activeDrawer === 'subtitles' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Picture & Subtitles
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveDrawer('none')}
                    aria-label="Close picture and subtitle panel"
                    className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Color Grading Profiles + Ambient Glow */}
                <div className="rounded-xl border border-white/10 bg-[#0A0C12] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                      <Palette className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      Cinema Color Grade
                    </span>
                    <button
                      type="button"
                      onClick={() => setAmbientGlowEnabled((prev) => !prev)}
                      aria-pressed={ambientGlowEnabled}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                        ambientGlowEnabled
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                          : 'bg-white/5 text-slate-400 border border-white/10'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      Ambient {ambientGlowEnabled ? 'On' : 'Off'}
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {COLOR_PROFILE_LIST.map((profile) => (
                      <button
                        key={profile.id}
                        type="button"
                        onClick={() => {
                          setColorProfileId(profile.id);
                          showTempHud('Color Grade', profile.label);
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          colorProfileId === profile.id
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#141822] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {profile.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-semibold text-slate-200">
                    Subtitles ({subtitleLabel})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubtitlesEnabled((prev) => !prev)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                      subtitlesEnabled
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {subtitlesEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {availableSubtitleTracks.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {availableSubtitleTracks.map((track) => (
                      <button
                        key={track.lang}
                        type="button"
                        onClick={() => {
                          setSubtitleCues(track.cues);
                          setSubtitleLabel(track.label);
                          setSubtitlesEnabled(true);
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          subtitleLabel === track.label && subtitlesEnabled
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#0A0C12] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {track.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => subtitleInputRef.current?.click()}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-white/12 bg-[#0A0C12] text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  Load .SRT / .VTT / .ASS File ({subtitleCues.length} cues)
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
                      className="h-9 rounded-lg bg-[#0A0C12] font-mono text-xs text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      -500ms
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs(0)}
                      className="h-9 rounded-lg bg-[#0A0C12] text-xs text-slate-300 hover:bg-white/10 cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleOffsetMs((ms) => ms + 500)}
                      className="h-9 rounded-lg bg-[#0A0C12] font-mono text-xs text-slate-200 hover:bg-white/10 cursor-pointer"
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
                              : 'bg-[#0A0C12] text-slate-300 hover:bg-white/10'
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
                              : 'bg-[#0A0C12] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {col}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeDrawer === 'audio' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    {strings.audioTracksHeading}
                  </h2>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-cyan-300 tabular-nums">
                      {volumePercent}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('none')}
                      aria-label="Close audio panel"
                      className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Multi-Language Audio Track Switcher + External Dubbed File Loader */}
                <div className="rounded-xl border border-white/10 bg-[#0A0C12] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">Audio Language Tracks</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {allAudioTracks.length} available
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {allAudioTracks.map((track) => (
                      <button
                        key={track.id}
                        type="button"
                        onClick={() => {
                          setActiveAudioTrackId(track.id);
                          showTempHud('Audio Track', track.label);
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          activeAudioTrackId === track.id
                            ? 'bg-cyan-400 text-slate-950 font-semibold'
                            : 'border border-white/10 bg-[#141822] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {track.label}
                        {track.isExternalFile ? ` (${track.codec})` : ''}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => audioTrackInputRef.current?.click()}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-3 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-400 hover:text-slate-950 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {strings.loadAudioFileBtn}
                  </button>

                  {usingExternalAudioFile && (
                    <div className="pt-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>External Audio Sync</span>
                        <span className="font-mono tabular-nums">
                          {audioSyncOffsetMs >= 0 ? `+${audioSyncOffsetMs}` : audioSyncOffsetMs} ms
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-5 gap-1">
                        {([-500, -100, 0, 100, 500] as const).map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            onClick={() =>
                              setAudioSyncOffsetMs((ms) => (delta === 0 ? 0 : ms + delta))
                            }
                            className="h-8 rounded-md bg-[#141822] font-mono text-[10px] text-slate-200 hover:bg-white/10 cursor-pointer"
                          >
                            {delta === 0 ? '0ms' : delta > 0 ? `+${delta}` : delta}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Volume & 200% Boost Slider */}
                <div>
                  <label
                    htmlFor="volume-boost-range"
                    className="flex items-center justify-between text-xs text-slate-300"
                  >
                    <span>Volume ({decoderMode === 'HW' ? 'Max 100%' : 'Boost up to 200%'})</span>
                  </label>
                  <input
                    id="volume-boost-range"
                    type="range"
                    min={0}
                    max={decoderMode === 'HW' ? 100 : 200}
                    value={volumePercent}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVolumePercent(val);
                      if (val > 0 && isMuted) setIsMuted(false);
                    }}
                    className="mt-1.5 w-full accent-cyan-400"
                  />
                </div>

                {/* 10-Band Graphic Equalizer */}
                <div>
                  <span className="block text-xs text-slate-300">10-Band Equalizer</span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {EQ_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setSelectedPresetId(preset.id);
                          setEqGains([...preset.gains]);
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                          selectedPresetId === preset.id
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-[#0A0C12] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-5 gap-2 sm:grid-cols-10 sm:gap-1">
                    {EQ_BANDS.map((band, idx) => (
                      <div key={band} className="flex flex-col items-center gap-1">
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          value={eqGains[idx]}
                          aria-label={`${band} gain`}
                          onChange={(e) => {
                            const updated: EqTenBand = [...eqGains];
                            updated[idx] = Number(e.target.value);
                            setSelectedPresetId('custom');
                            setEqGains(updated);
                          }}
                          className="h-14 w-4 accent-amber-400 [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="font-mono text-[9px] text-slate-400">{band}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* A-B Repeat & Sleep Timer */}
                <div className="grid gap-3 border-t border-white/10 pt-3">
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
                        className="h-9 rounded-lg bg-[#0A0C12] text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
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
                        className="h-9 rounded-lg bg-[#0A0C12] text-xs font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        Set B
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPointASec(null);
                          setPointBSec(null);
                        }}
                        className="h-9 rounded-lg bg-[#0A0C12] text-xs text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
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
                            (mins > 0 && sleepRemainingSec !== null)
                              ? 'border border-amber-400/35 bg-amber-500/15 text-amber-200'
                              : 'bg-[#0A0C12] text-slate-300 hover:bg-white/10'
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
                  <h2 className="font-display text-sm font-semibold text-white">
                    Scene Bookmarks ({bookmarks.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveDrawer('none')}
                    aria-label="Close bookmarks panel"
                    className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {onAddBookmark && (
                  <form onSubmit={handleBookmarkFormSubmit} className="flex gap-2">
                    <input
                      type="text"
                      value={bookmarkLabelInput}
                      onChange={(e) => setBookmarkLabelInput(e.target.value)}
                      placeholder={`Note @ ${formatDuration(currentTimeSec)}`}
                      className="glass-input h-9 flex-1 rounded-lg px-3 text-xs text-white placeholder:text-slate-400 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark
                    </button>
                  </form>
                )}

                {bookmarks.length === 0 ? (
                  <p className="rounded-xl border border-white/10 bg-[#0A0C12] p-4 text-center text-xs text-slate-400">
                    No scene bookmarks saved yet. Press Mark (or keyboard B) while watching.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {bookmarks.map((bm) => (
                      <div
                        key={bm.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0A0C12] p-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            seekTo(bm.timeSec);
                            showTempHud('Scene Jump', formatDuration(bm.timeSec));
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                        >
                          <span className="shrink-0 rounded-md bg-amber-500/15 px-2 py-1 font-mono text-[11px] font-semibold text-amber-300 tabular-nums">
                            {formatDuration(bm.timeSec)}
                          </span>
                          <span className="truncate text-xs font-medium text-white hover:text-amber-200">
                            {bm.label}
                          </span>
                        </button>
                        {onRemoveBookmark && (
                          <button
                            type="button"
                            onClick={() => onRemoveBookmark(item.id, bm.id)}
                            aria-label={`Delete bookmark ${bm.label}`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeDrawer === 'queue' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Up Next Queue ({queueItems.length})
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {queueItems.length > 0 && onClearQueue && (
                      <button
                        type="button"
                        onClick={onClearQueue}
                        className="rounded-md px-2 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveDrawer('none')}
                      aria-label="Close queue panel"
                      className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {queueItems.length === 0 ? (
                  <p className="rounded-xl border border-white/10 bg-[#0A0C12] p-4 text-center text-xs text-slate-400">
                    Your Up Next queue is empty. Use the Play Next icon on any library card to queue tracks.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {queueItems.map((qItem, idx) => {
                      const isCurrent = qItem.id === item.id;
                      return (
                        <div
                          key={qItem.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                            isCurrent
                              ? 'border-amber-400/50 bg-amber-500/12'
                              : 'border-white/10 bg-[#0A0C12]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onPlayItemFromQueue?.(qItem)}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                          >
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold text-white">
                                {qItem.title}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                                {formatDuration(qItem.durationSec)} · {qItem.codec}
                              </div>
                            </div>
                          </button>
                          {onRemoveFromQueue && (
                            <button
                              type="button"
                              onClick={() => onRemoveFromQueue(qItem.id)}
                              aria-label={`Remove ${qItem.title} from queue`}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Bottom Transport Bar */}
        {lockMode === 'none' && controlsVisible && (
          <div
            data-testid="player-bottom-controls"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent pb-[max(0.875rem,env(safe-area-inset-bottom))] pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] pt-8 sm:px-5 sm:pb-4"
          >
            {/* Scrubber Row with Scene Bookmark Tick Markers */}
            <div className="flex items-center gap-2 sm:gap-3">
              <span
                data-testid="player-current-time"
                className="font-mono text-xs tabular-nums text-slate-200"
              >
                {formatDuration(currentTimeSec)}
              </span>
              <div className="relative flex flex-1 items-center">
                <input
                  type="range"
                  aria-label="Seek timeline"
                  min={0}
                  max={durationSec}
                  step={0.1}
                  value={currentTimeSec}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-amber-400"
                />
                {bookmarks.map((bm) => {
                  const pct = durationSec > 0 ? Math.min(99, Math.max(1, (bm.timeSec / durationSec) * 100)) : 0;
                  return (
                    <button
                      key={bm.id}
                      type="button"
                      title={`${bm.label} (${formatDuration(bm.timeSec)})`}
                      aria-label={`Jump to bookmark ${bm.label}`}
                      onClick={() => {
                        seekTo(bm.timeSec);
                        showTempHud('Scene Jump', bm.label);
                      }}
                      style={{ left: `${pct}%` }}
                      className="absolute top-1/2 h-3 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300 shadow cursor-pointer hover:scale-125"
                    />
                  );
                })}
              </div>
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {formatDuration(durationSec)}
              </span>
            </div>

            {/* Action Controls Row */}
            <div className="mt-2.5 flex flex-col gap-2 sm:mt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
              <div className="flex items-center justify-center gap-4 sm:order-2 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    seekTo(currentTimeSec - settings.seekStepSec);
                    showTempHud('Rewind', `-${settings.seekStepSec}s`);
                  }}
                  aria-label={`Rewind ${settings.seekStepSec} seconds`}
                  className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Rewind className="h-5 w-5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause playback' : 'Resume playback'}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow-lg transition-transform hover:bg-amber-400 active:scale-95 cursor-pointer sm:h-12 sm:w-12"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    seekTo(currentTimeSec + settings.seekStepSec);
                    showTempHud('Forward', `+${settings.seekStepSec}s`);
                  }}
                  aria-label={`Forward ${settings.seekStepSec} seconds`}
                  className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <FastForward className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-1 sm:order-1 sm:contents">
                <div className="flex items-center gap-0.5 sm:order-1 sm:gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLockMode('standard');
                      setActiveDrawer('none');
                    }}
                    aria-label="Screen Lock"
                    className="inline-flex min-h-[40px] min-w-[38px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLockMode('kids');
                      setActiveDrawer('none');
                    }}
                    aria-label="Kids Lock"
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <Baby className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden md:inline">Kids</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMuted((prev) => !prev)}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    className="inline-flex min-h-[40px] min-w-[38px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    {isMuted ? (
                      <VolumeX className="h-4 w-4 text-rose-400" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <span className="hidden lg:inline-flex items-center gap-1 pl-1 font-mono text-[11px] text-slate-400 tabular-nums">
                    <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    {Math.round(brightness * 100)}%
                  </span>
                </div>

                <div className="flex items-center gap-0.5 sm:order-3 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const idx = SPEED_STEPS.indexOf(playbackSpeed as (typeof SPEED_STEPS)[number]);
                      const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
                      setPlaybackSpeed(next);
                      showTempHud('Speed', `${next}x`);
                    }}
                    aria-label="Cycle playback speed"
                    className="min-h-[40px] rounded-lg px-2 font-mono text-xs font-semibold text-amber-300 hover:bg-white/10 cursor-pointer"
                  >
                    {playbackSpeed}x
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = cycleAspectMode(aspectMode);
                      setAspectMode(next);
                      showTempHud('Aspect', next.toUpperCase());
                    }}
                    aria-label="Cycle aspect ratio"
                    className="min-h-[40px] rounded-lg px-2 text-xs font-medium uppercase text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    {aspectMode}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const nextDeg = ((rotationDeg + 90) % 360) as 0 | 90 | 180 | 270;
                      setRotationDeg(nextDeg);
                      showTempHud('Rotate', `${nextDeg}°`);
                    }}
                    aria-label="Rotate screen"
                    className="inline-flex min-h-[40px] min-w-[38px] items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <RotateCw className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label="Toggle fullscreen"
                    className="inline-flex min-h-[40px] min-w-[38px] items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                  >
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
