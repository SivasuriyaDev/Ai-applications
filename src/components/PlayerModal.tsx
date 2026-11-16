import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Baby,
  Captions,
  FastForward,
  Lock,
  LockOpen,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Rewind,
  Sliders,
  Sun,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AspectMode,
  DecoderMode,
  LockMode,
  MediaItem,
  SubtitleCue,
} from '../types/media';
import {
  EQ_BANDS,
  EQ_PRESETS,
  SPEED_STEPS,
  computeBrightnessFromDrag,
  computeSeekFromDrag,
  computeVolumeFromDrag,
  cycleAspectMode,
  cycleDecoderMode,
  evaluateAbRepeat,
} from '../utils/playerState';
import {
  findActiveCue,
  formatDuration,
  formatTimeDelta,
  parseSubtitles,
} from '../utils/subtitles';

interface PlayerModalProps {
  item: MediaItem;
  onClose: (resumeSec: number) => void;
}

interface RippleSpark {
  id: number;
  x: number;
  y: number;
  color: string;
}

type DrawerTab = 'none' | 'subtitles' | 'audio';

export function PlayerModal({ item, onClose }: PlayerModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);

  // Web Audio API refs for live 0-200% Gain + 5-band Equalizer on real <video>/<audio>
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const mediaSourceConnectedRef = useRef(false);

  const isRealMediaElement = Boolean(item.sourceUrl);

  const initialResume =
    item.resumeSec > 0 && item.resumeSec < item.durationSec - 2 ? item.resumeSec : 0;
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTimeSec, setCurrentTimeSec] = useState(initialResume);
  const demoTimeRef = useRef<number>(initialResume);
  const lastUiSyncRef = useRef<number>(0);
  const [durationSec, setDurationSec] = useState(Math.max(1, item.durationSec));
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [decoderMode, setDecoderMode] = useState<DecoderMode>('HW+');
  const [aspectMode, setAspectMode] = useState<AspectMode>('fit');
  const [brightness, setBrightness] = useState(1.0);
  const [volumePercent, setVolumePercent] = useState(100);
  const [isMuted, setIsMuted] = useState(false);

  const [lockMode, setLockMode] = useState<LockMode>('none');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>('none');

  // Subtitles state
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(item.defaultSubtitles.length > 0);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>(item.defaultSubtitles);
  const [subtitleLabel, setSubtitleLabel] = useState(
    item.defaultSubtitles.length > 0 ? 'English (Embedded)' : 'None loaded'
  );
  const [subtitleOffsetMs, setSubtitleOffsetMs] = useState(0);
  const [subtitleSize, setSubtitleSize] = useState<'sm' | 'md' | 'lg'>('md');

  // Audio / EQ / A-B Repeat state
  const [activeAudioTrack, setActiveAudioTrack] = useState(0);
  const [selectedPresetId, setSelectedPresetId] = useState('flat');
  const [eqGains, setEqGains] = useState<[number, number, number, number, number]>([0, 0, 0, 0, 0]);
  const [pointASec, setPointASec] = useState<number | null>(null);
  const [pointBSec, setPointBSec] = useState<number | null>(null);

  // Gesture HUD & Kids Lock ripples
  const [gestureHud, setGestureHud] = useState<{ label: string; value: string } | null>(null);
  const [kidsRipples, setKidsRipples] = useState<RippleSpark[]>([]);
  const [pipNotice, setPipNotice] = useState<string | null>(null);

  // Drag tracking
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
  const hudTimeoutRef = useRef<number | null>(null);

  const showTempHud = (label: string, value: string) => {
    setGestureHud({ label, value });
    if (hudTimeoutRef.current) {
      window.clearTimeout(hudTimeoutRef.current);
    }
    hudTimeoutRef.current = window.setTimeout(() => {
      setGestureHud(null);
    }, 900);
  };

  // Initialize Web Audio API GainNode + 5-band Equalizer for real HTMLMediaElement
  const ensureAudioGraph = () => {
    const videoEl = videoRef.current;
    if (!videoEl || mediaSourceConnectedRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(videoEl);
      const frequencies = [60, 230, 910, 3600, 14000];
      const filters = frequencies.map((freq, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type = idx === 0 ? 'lowshelf' : idx === frequencies.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = freq;
        filter.Q.value = 1.0;
        filter.gain.value = eqGains[idx];
        return filter;
      });
      const gain = ctx.createGain();
      gain.gain.value = isMuted ? 0 : volumePercent / 100;

      let prevNode: AudioNode = source;
      for (const f of filters) {
        prevNode.connect(f);
        prevNode = f;
      }
      prevNode.connect(gain);
      gain.connect(ctx.destination);

      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      filtersRef.current = filters;
      mediaSourceConnectedRef.current = true;
    } catch {
      // Cross-origin streams without CORS headers fall back to native element volume
    }
  };

  // Sync volume & EQ nodes
  useEffect(() => {
    const gain = gainNodeRef.current;
    if (gain) {
      gain.gain.value = isMuted ? 0 : volumePercent / 100;
    }
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
      if (!gain) {
        videoRef.current.volume = Math.min(1, volumePercent / 100);
      } else {
        videoRef.current.volume = 1;
      }
    }
  }, [volumePercent, isMuted]);

  useEffect(() => {
    filtersRef.current.forEach((filter, idx) => {
      filter.gain.value = eqGains[idx] ?? 0;
    });
  }, [eqGains]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  // Real <video> initial resume seek & autoplay
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!isRealMediaElement || !videoEl) return;

    const handleLoadedMetadata = () => {
      const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : item.durationSec;
      setDurationSec(dur);
      if (item.resumeSec > 0 && item.resumeSec < dur - 2) {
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

    const handleEnded = () => setIsPlaying(false);

    videoEl.addEventListener('loadedmetadata', handleLoadedMetadata);
    videoEl.addEventListener('timeupdate', handleTimeUpdate);
    videoEl.addEventListener('ended', handleEnded);

    return () => {
      videoEl.removeEventListener('loadedmetadata', handleLoadedMetadata);
      videoEl.removeEventListener('timeupdate', handleTimeUpdate);
      videoEl.removeEventListener('ended', handleEnded);
    };
  }, [isRealMediaElement, item.id, item.durationSec, item.resumeSec, pointASec, pointBSec]);

  // Demo Canvas Motion Cinema Engine (for built-in seeded clips without external network video)
  useEffect(() => {
    if (isRealMediaElement) return;
    let rafId = 0;
    let lastTs = performance.now();

    const img = new Image();
    if (item.thumbnailUrl) {
      img.src = item.thumbnailUrl;
    }

    const renderFrame = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (isPlaying) {
        let next = demoTimeRef.current + dt * playbackSpeed;
        const loopTarget = evaluateAbRepeat(next, pointASec, pointBSec);
        if (loopTarget !== null) {
          next = loopTarget;
          demoTimeRef.current = next;
          setCurrentTimeSec(next);
          lastUiSyncRef.current = now;
        } else {
          if (next >= durationSec) {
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
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.fillStyle = '#07090D';
          ctx.fillRect(0, 0, w, h);

          if (img.complete && img.naturalWidth > 0) {
            const t = now * 0.00035;
            const scale = aspectMode === 'crop' ? 1.18 : 1.06 + Math.sin(t) * 0.03;
            const drawW = w * scale;
            const drawH = h * scale;
            const offsetX = (w - drawW) / 2 + Math.sin(t * 0.8) * 14;
            const offsetY = (h - drawH) / 2 + Math.cos(t * 0.6) * 8;
            ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
          }

          // Subtle atmospheric motion overlay or audio visualizer bars
          if (item.kind === 'audio' || item.sceneTheme === 'audio') {
            ctx.fillStyle = 'rgba(13, 15, 20, 0.55)';
            ctx.fillRect(0, 0, w, h);
            const barCount = 36;
            const barWidth = (w * 0.65) / barCount;
            const startX = w * 0.175;
            for (let i = 0; i < barCount; i++) {
              const eqIdx = Math.min(4, Math.floor((i / barCount) * 5));
              const eqBoost = 1 + (eqGains[eqIdx] ?? 0) * 0.06;
              const phase = now * 0.004 * (isPlaying ? playbackSpeed : 0.2) + i * 0.45;
              const amp = (0.22 + 0.55 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.5))) * eqBoost;
              const barH = Math.min(h * 0.42, h * 0.35 * amp);
              ctx.fillStyle = 'rgba(59, 130, 246, 0.85)';
              ctx.fillRect(
                startX + i * barWidth + 2,
                h * 0.52 - barH / 2,
                Math.max(3, barWidth - 4),
                barH
              );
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

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [
    isRealMediaElement,
    isPlaying,
    playbackSpeed,
    durationSec,
    pointASec,
    pointBSec,
    item.thumbnailUrl,
    item.kind,
    item.sceneTheme,
    aspectMode,
    eqGains,
  ]);

  useEffect(() => {
    return () => {
      if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const seekTo = (targetSec: number) => {
    const clamped = Math.max(0, Math.min(durationSec, targetSec));
    demoTimeRef.current = clamped;
    setCurrentTimeSec(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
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

  // Pointer gesture handlers for left brightness, right volume (up to 200%), horizontal seek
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
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !drag.active || !stage || lockMode !== 'none') return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;

    drag.moved = true;
    const rect = stage.getBoundingClientRect();

    if (drag.mode === 'undecided') {
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        drag.mode = 'seek';
      } else {
        const relX = (drag.startX - rect.left) / Math.max(1, rect.width);
        drag.mode = relX < 0.5 ? 'brightness' : 'volume';
      }
    }

    if (drag.mode === 'brightness') {
      const nextB = computeBrightnessFromDrag(drag.startBrightness, dy, rect.height);
      setBrightness(nextB);
      showTempHud('Brightness', `${Math.round(nextB * 100)}%`);
    } else if (drag.mode === 'volume') {
      const nextVol = computeVolumeFromDrag(drag.startVolume, dy, rect.height, decoderMode);
      setVolumePercent(nextVol);
      if (nextVol > 0 && isMuted) setIsMuted(false);
      showTempHud(nextVol > 100 ? 'Volume Boost' : 'Volume', `${nextVol}%`);
    } else if (drag.mode === 'seek') {
      const target = computeSeekFromDrag(drag.startTimeSec, dx, rect.width, durationSec);
      seekTo(target);
      showTempHud(formatDuration(target), formatTimeDelta(target - drag.startTimeSec));
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (drag && !drag.moved && lockMode === 'none') {
      setControlsVisible((prev) => !prev);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (lockMode !== 'none' || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.35) {
      seekTo(currentTimeSec - 10);
      showTempHud('Rewind', '-10s');
    } else if (relX > 0.65) {
      seekTo(currentTimeSec + 10);
      showTempHud('Forward', '+10s');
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

  const handlePipToggle = async () => {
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
    setPipNotice('Picture-in-Picture requires a loaded local/stream video element in a supported browser.');
    window.setTimeout(() => setPipNotice(null), 2600);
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
      : 'object-contain';

  const subtitleTextSizeClass =
    subtitleSize === 'sm'
      ? 'text-sm sm:text-base'
      : subtitleSize === 'lg'
      ? 'text-lg sm:text-2xl'
      : 'text-base sm:text-lg';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${item.title}`}
      className="fixed inset-0 z-50 flex flex-col bg-black text-white select-none"
    >
      {/* Video / Gesture Stage */}
      <div
        ref={stageRef}
        data-testid="player-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        className="relative flex-1 overflow-hidden bg-black touch-none"
      >
        <div
          className="h-full w-full transition-[filter] duration-75"
          style={{ filter: `brightness(${brightness})` }}
        >
          {isRealMediaElement ? (
            <video
              ref={videoRef}
              src={item.sourceUrl}
              playsInline
              crossOrigin="anonymous"
              className={`h-full w-full ${videoObjectClass}`}
            />
          ) : (
            <canvas
              ref={canvasRef}
              width={1280}
              height={720}
              className={`h-full w-full ${videoObjectClass}`}
            />
          )}
        </div>

        {/* Subtitle Overlay */}
        {activeCue && (
          <div
            data-testid="active-subtitle"
            className="pointer-events-none absolute inset-x-4 bottom-24 flex justify-center sm:bottom-28"
          >
            <p
              className={`max-w-3xl whitespace-pre-line rounded-lg bg-black/75 px-4 py-1.5 text-center font-medium leading-snug text-white shadow-lg ${subtitleTextSizeClass}`}
            >
              {activeCue.text}
            </p>
          </div>
        )}

        {/* Gesture Feedback HUD */}
        {gestureHud && (
          <div
            data-testid="gesture-hud"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/15 bg-[#0D0F14]/90 px-5 py-3 text-center backdrop-blur-md"
          >
            <div className="text-[11px] font-medium text-slate-400">{gestureHud.label}</div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-white">
              {gestureHud.value}
            </div>
          </div>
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

        {/* PiP Fallback Notice */}
        {pipNotice && (
          <div className="pointer-events-none absolute left-1/2 top-20 -translate-x-1/2 rounded-lg bg-slate-900/95 px-4 py-2 text-xs text-slate-200 border border-slate-700">
            {pipNotice}
          </div>
        )}

        {/* Locked State Unlock Button */}
        {lockMode !== 'none' && (
          <div className="absolute left-4 top-4 z-30 flex items-center gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLockMode('none');
                setControlsVisible(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/20 bg-[#0D0F14]/90 px-4 text-xs font-semibold text-white backdrop-blur-md hover:bg-slate-800 cursor-pointer"
            >
              <LockOpen className="h-4 w-4 text-blue-400" aria-hidden="true" />
              {lockMode === 'kids' ? 'Unlock Kids Lock' : 'Unlock Screen'}
            </button>
          </div>
        )}

        {/* Top Bar Overlay */}
        {lockMode === 'none' && controlsVisible && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/50 to-transparent px-4 py-3"
          >
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => onClose(currentTimeSec)}
                aria-label="Back to library"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <h1 className="font-display text-sm font-semibold text-white truncate sm:text-base">
                  {item.title}
                </h1>
                <p className="font-mono text-[11px] text-slate-300 tabular-nums">
                  {decoderMode} · {item.resolution} · {playbackSpeed}x
                  {pointASec !== null && pointBSec !== null ? ' · A-B Loop' : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = cycleDecoderMode(decoderMode);
                  setDecoderMode(next);
                  if (next === 'HW' && volumePercent > 100) setVolumePercent(100);
                  showTempHud('Decoder', next);
                }}
                aria-label="Cycle decoder mode"
                className="min-h-[40px] rounded-lg border border-white/15 bg-black/50 px-2.5 font-mono text-xs font-semibold text-blue-400 hover:bg-white/10 cursor-pointer"
              >
                {decoderMode}
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((prev) => (prev === 'subtitles' ? 'none' : 'subtitles'))
                }
                aria-label="Subtitle settings"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
                  activeDrawer === 'subtitles'
                    ? 'bg-blue-600 text-white'
                    : 'bg-black/50 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Captions className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Subtitles</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDrawer((prev) => (prev === 'audio' ? 'none' : 'audio'))}
                aria-label="Audio and Equalizer settings"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
                  activeDrawer === 'audio'
                    ? 'bg-blue-600 text-white'
                    : 'bg-black/50 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Sliders className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Audio & EQ</span>
              </button>

              <button
                type="button"
                onClick={handlePipToggle}
                aria-label="Picture in Picture"
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg bg-black/50 text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Subtitle or Audio/EQ Utility Drawer */}
        {lockMode === 'none' && activeDrawer !== 'none' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute right-4 top-16 z-30 w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-slate-700/80 bg-[#161A22]/95 p-4 shadow-2xl backdrop-blur-md"
          >
            {activeDrawer === 'subtitles' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">Subtitles</h2>
                  <button
                    type="button"
                    onClick={() => setSubtitlesEnabled((prev) => !prev)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                      subtitlesEnabled ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {subtitlesEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="text-xs text-slate-400">
                  Track: <span className="text-slate-200">{subtitleLabel}</span> ({subtitleCues.length} cues)
                </div>

                <div>
                  <input
                    ref={subtitleInputRef}
                    type="file"
                    accept=".srt,.vtt"
                    onChange={handleSubtitleUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => subtitleInputRef.current?.click()}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#0D0F14] text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Load .SRT / .VTT File
                  </button>
                </div>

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
                      className="h-9 rounded-lg bg-[#0D0F14] text-xs font-mono text-slate-200 hover:bg-slate-800 cursor-pointer"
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
                      className="h-9 rounded-lg bg-[#0D0F14] text-xs font-mono text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      +500ms
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-xs text-slate-300">Subtitle Size</span>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(['sm', 'md', 'lg'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSubtitleSize(sz)}
                        className={`h-9 rounded-lg text-xs font-medium uppercase cursor-pointer ${
                          subtitleSize === sz
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeDrawer === 'audio' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">
                    Audio, Equalizer & A-B Loop
                  </h2>
                  <span className="font-mono text-xs text-blue-400 tabular-nums">
                    {volumePercent}%
                  </span>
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
                    className="mt-1.5 w-full accent-blue-500"
                  />
                </div>

                {/* Audio Track */}
                <div>
                  <span className="block text-xs text-slate-300">Audio Track</span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {item.audioTracks.map((track, idx) => (
                      <button
                        key={track}
                        type="button"
                        onClick={() => setActiveAudioTrack(idx)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          activeAudioTrack === idx
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {track}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Equalizer Presets & 5-band sliders */}
                <div>
                  <span className="block text-xs text-slate-300">Equalizer Preset</span>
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
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#0D0F14] text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-5 gap-2">
                    {EQ_BANDS.map((band, idx) => (
                      <div key={band} className="flex flex-col items-center gap-1">
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          value={eqGains[idx]}
                          aria-label={`${band} gain`}
                          onChange={(e) => {
                            const updated: [number, number, number, number, number] = [...eqGains];
                            updated[idx] = Number(e.target.value);
                            setSelectedPresetId('custom');
                            setEqGains(updated);
                          }}
                          className="h-16 w-4 accent-blue-500 [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="font-mono text-[10px] text-slate-400">{band}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* A-B Repeat */}
                <div className="border-t border-slate-800 pt-3">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Repeat className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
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
              </div>
            )}
          </div>
        )}

        {/* Bottom Transport Bar */}
        {lockMode === 'none' && controlsVisible && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-4 pb-4 pt-8"
          >
            {/* Scrubber Row */}
            <div className="flex items-center gap-3">
              <span
                data-testid="player-current-time"
                className="font-mono text-xs tabular-nums text-slate-200"
              >
                {formatDuration(currentTimeSec)}
              </span>
              <input
                type="range"
                aria-label="Seek timeline"
                min={0}
                max={durationSec}
                step={0.1}
                value={currentTimeSec}
                onChange={(e) => seekTo(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-blue-500"
              />
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {formatDuration(durationSec)}
              </span>
            </div>

            {/* Action Controls Row */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setLockMode('standard');
                    setActiveDrawer('none');
                  }}
                  aria-label="Screen Lock"
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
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
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <Baby className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Kids</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMuted((prev) => !prev)}
                  aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  {isMuted ? (
                    <VolumeX className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <span className="hidden md:inline-flex items-center gap-1 pl-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  {Math.round(brightness * 100)}%
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    seekTo(currentTimeSec - 10);
                    showTempHud('Rewind', '-10s');
                  }}
                  aria-label="Rewind 10 seconds"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Rewind className="h-5 w-5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause playback' : 'Resume playback'}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg transition-transform hover:bg-blue-500 active:scale-95 cursor-pointer"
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
                    seekTo(currentTimeSec + 10);
                    showTempHud('Forward', '+10s');
                  }}
                  aria-label="Forward 10 seconds"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <FastForward className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const idx = SPEED_STEPS.indexOf(playbackSpeed as (typeof SPEED_STEPS)[number]);
                    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
                    setPlaybackSpeed(next);
                    showTempHud('Speed', `${next}x`);
                  }}
                  aria-label="Cycle playback speed"
                  className="min-h-[40px] rounded-lg px-2.5 font-mono text-xs font-semibold text-slate-200 hover:bg-white/10 cursor-pointer"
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
                  className="min-h-[40px] rounded-lg px-2.5 text-xs font-medium uppercase text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  {aspectMode}
                </button>

                <button
                  type="button"
                  onClick={handleFullscreen}
                  aria-label="Toggle fullscreen"
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
