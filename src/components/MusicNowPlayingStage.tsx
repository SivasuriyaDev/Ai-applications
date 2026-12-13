import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Bookmark,
  ChevronDown,
  Clock,
  Disc3,
  Gauge,
  Heart,
  ListMusic,
  Moon,
  MoreVertical,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaItem, RepeatMode } from '../types/media';
import { buildGeneratedTrackArtworkDataUrl } from '../utils/audioMetadata';
import {
  computeAmbientMusicPalette,
  deriveFallbackRgbFromSeed,
  formatCompactMusicTime,
  resolveMusicTrackDisplay,
  type RgbColor,
} from '../utils/musicStage';

export interface MusicNowPlayingStageProps {
  item: MediaItem;
  isLight: boolean;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  volumePercent: number;
  maxVolumePercent: number;
  playbackSpeed: number;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
  isFavorite: boolean;
  activeDrawer: string;
  sleepRemainingSec: number | null;
  pointASec: number | null;
  pointBSec: number | null;
  atmosActive: boolean;
  analyserNode?: AnalyserNode | null;
  queueCount: number;
  bookmarksCount: number;
  onExit: () => void;
  onToggleTheme?: () => void;
  onTogglePlay: () => void;
  onSeek: (sec: number) => void;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onToggleFavorite?: () => void;
  onVolumeChange: (nextPercent: number) => void;
  onSpeedChange: (nextSpeed: number) => void;
  onToggleEqualizerDrawer: () => void;
  onToggleQueueDrawer: () => void;
  onToggleBookmarksDrawer: () => void;
  onCycleSleepTimer: () => void;
  onCycleABLoop: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/**
 * Samsung Music 4-bar Equalizer / SoundAlive icon silhouette.
 */
const SoundAliveBarsIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.1"
    strokeLinecap="round"
    aria-hidden="true"
    className={className}
  >
    <line x1="5" y1="18" x2="5" y2="11" />
    <line x1="9.6" y1="18" x2="9.6" y2="6" />
    <line x1="14.4" y1="18" x2="14.4" y2="10" />
    <line x1="19" y1="18" x2="19" y2="14" />
  </svg>
);

export const MusicNowPlayingStage: React.FC<MusicNowPlayingStageProps> = ({
  item,
  isLight,
  isPlaying,
  currentTimeSec,
  durationSec,
  volumePercent,
  maxVolumePercent,
  playbackSpeed,
  shuffleEnabled,
  repeatMode,
  isFavorite,
  activeDrawer,
  sleepRemainingSec,
  pointASec,
  pointBSec,
  atmosActive,
  analyserNode = null,
  queueCount,
  bookmarksCount,
  onExit,
  onToggleTheme,
  onTogglePlay,
  onSeek,
  onPrevTrack,
  onNextTrack,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onVolumeChange,
  onSpeedChange,
  onToggleEqualizerDrawer,
  onToggleQueueDrawer,
  onToggleBookmarksDrawer,
  onCycleSleepTimer,
  onCycleABLoop,
}) => {
  const [sampledRgb, setSampledRgb] = useState<RgbColor | null>(null);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showVisualizer, setShowVisualizer] = useState(true);
  const [artLoadFailed, setArtLoadFailed] = useState(false);
  const volumePopoverRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const visualizerCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setArtLoadFailed(false);
  }, [item.id, item.thumbnailUrl]);

  // Extract dominant ambient RGB tint from album artwork when available
  useEffect(() => {
    const fallback = deriveFallbackRgbFromSeed(item.id || item.title);
    if (!item.thumbnailUrl) {
      setSampledRgb(fallback);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement('canvas');
        const size = 16;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setSampledRgb(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const chroma = maxC - minC;
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          // Prefer mid-tone saturated pixels for rich Samsung Music ambient mood
          if (luma < 18 || luma > 242) continue;
          const weight = 1 + chroma / 48;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum > 0) {
          setSampledRgb({
            r: Math.round(rSum / weightSum),
            g: Math.round(gSum / weightSum),
            b: Math.round(bSum / weightSum),
          });
        } else {
          setSampledRgb(fallback);
        }
      } catch {
        setSampledRgb(fallback);
      }
    };
    img.onerror = () => {
      if (!cancelled) setSampledRgb(fallback);
    };
    img.src = item.thumbnailUrl;

    return () => {
      cancelled = true;
    };
  }, [item.id, item.title, item.thumbnailUrl]);

  // Close popovers on outside click
  useEffect(() => {
    if (!volumeOpen && !moreMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (volumeOpen && volumePopoverRef.current && !volumePopoverRef.current.contains(target)) {
        setVolumeOpen(false);
      }
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [volumeOpen, moreMenuOpen]);

  // Live Ambient Spectrum Visualizer (Web Audio AnalyserNode or smooth organic demo bars)
  useEffect(() => {
    if (!showVisualizer) return;
    const canvas = visualizerCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const bins = analyserNode ? new Uint8Array(analyserNode.frequencyBinCount) : null;
    const barCount = 32;

    const draw = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      let hasLiveAudio = false;
      if (analyserNode && bins && isPlaying) {
        analyserNode.getByteFrequencyData(bins);
        for (let k = 0; k < Math.min(20, bins.length); k++) {
          if (bins[k] > 3) {
            hasLiveAudio = true;
            break;
          }
        }
      }

      const gap = 4;
      const barW = Math.max(3, (w - gap * (barCount - 1)) / barCount);
      ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.42)' : 'rgba(255, 255, 255, 0.56)';

      for (let i = 0; i < barCount; i++) {
        let energy: number;
        if (hasLiveAudio && bins) {
          const idx = Math.min(bins.length - 1, Math.floor((i / barCount) * bins.length * 0.65));
          energy = Math.max(0.12, bins[idx] / 255);
        } else if (isPlaying) {
          const phase = now * 0.0036 + i * 0.42;
          const envelope = Math.sin((i / (barCount - 1)) * Math.PI);
          energy =
            0.14 +
            (0.28 + 0.56 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.47))) *
              (0.45 + 0.55 * envelope);
        } else {
          energy = 0.14;
        }

        const barH = Math.max(4, Math.min(h - 2, h * energy));
        const x = i * (barW + gap);
        const y = (h - barH) / 2;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(x, y, barW, barH, barW / 2);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, barW, barH);
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(draw);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(draw);
    } else {
      draw(performance.now());
    }

    return () => cancelAnimationFrame(rafId);
  }, [showVisualizer, isPlaying, isLight, analyserNode]);

  const palette = useMemo(
    () => computeAmbientMusicPalette(sampledRgb, isLight ? 'light' : 'dark'),
    [sampledRgb, isLight],
  );

  const trackDisplay = useMemo(() => resolveMusicTrackDisplay(item), [item]);
  const generatedArtUrl = useMemo(
    () =>
      buildGeneratedTrackArtworkDataUrl(
        trackDisplay.title,
        trackDisplay.artist || trackDisplay.subtitle,
        item.id || item.title
      ),
    [trackDisplay.title, trackDisplay.artist, trackDisplay.subtitle, item.id, item.title]
  );
  const effectiveArtUrl =
    !artLoadFailed && item.thumbnailUrl ? item.thumbnailUrl : generatedArtUrl;
  const safeDuration = Math.max(1, durationSec || item.durationSec || 1);
  const progressRatio = Math.max(0, Math.min(1, currentTimeSec / safeDuration));
  const progressPercent = progressRatio * 100;

  const primaryInk = isLight ? 'text-slate-900' : 'text-white';
  const secondaryInk = isLight ? 'text-slate-600' : 'text-white/65';
  const iconHover = isLight ? 'hover:bg-slate-900/8' : 'hover:bg-white/10';
  const popoverSurface = isLight
    ? 'border-slate-900/12 bg-white/95 text-slate-900 shadow-[0_20px_50px_-14px_rgba(15,23,42,0.22)]'
    : 'border-white/14 bg-[#121714]/95 text-white shadow-[0_24px_60px_-12px_rgba(0,0,0,0.82)]';

  const abStatusLabel =
    pointASec !== null && pointBSec !== null
      ? `A-B Active (${formatCompactMusicTime(pointASec)}–${formatCompactMusicTime(pointBSec)})`
      : pointASec !== null
      ? `Point A set (${formatCompactMusicTime(pointASec)}) · Tap for B`
      : 'A-B Loop (Off)';

  return (
    <div
      data-testid="music-now-playing-stage"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className="absolute inset-0 z-20 flex flex-col items-center overflow-hidden select-none transition-[background] duration-500"
      style={{ background: palette.backgroundCss }}
    >
      {/* Subtle full-bleed ambient artwork bloom behind lower half for Samsung Music depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isLight
            ? `radial-gradient(ellipse 85% 55% at 50% 68%, ${palette.midBg}CC 0%, transparent 72%)`
            : `radial-gradient(ellipse 88% 52% at 50% 72%, ${palette.midBg}E6 0%, transparent 74%)`,
        }}
      />

      {/* Centered Responsive Samsung Music Column (Full-bleed on Mobile, Harmoniously Balanced on Desktop) */}
      <div className="relative z-10 flex h-full w-full max-w-[460px] flex-col justify-between px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-7 sm:pb-8 sm:pt-5">
        {/* 1. Boxless Minimal Top Bar */}
        <header
          data-testid="music-top-bar"
          className="relative flex items-center justify-between py-1"
        >
          <button
            type="button"
            data-testid="music-minimize-btn"
            onClick={onExit}
            aria-label="Minimize music player and return to library"
            title="Minimize"
            className={`inline-flex h-11 w-11 -ml-2 items-center justify-center rounded-full transition-colors cursor-pointer ${primaryInk} ${iconHover}`}
          >
            <ChevronDown className="h-6 w-6" strokeWidth={1.85} aria-hidden="true" />
          </button>

          <div className="flex items-center gap-0.5 sm:gap-1">
            {onToggleTheme && (
              <button
                type="button"
                data-testid="player-theme-toggle"
                onClick={onToggleTheme}
                aria-label={`Switch player to ${isLight ? 'Dark' : 'Light'} theme`}
                title={isLight ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
                className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${primaryInk} ${iconHover}`}
              >
                {isLight ? (
                  <Moon className="h-[21px] w-[21px]" strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Sun className="h-[21px] w-[21px]" strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>
            )}

            {/* Volume & 200% Boost Control */}
            <div ref={volumePopoverRef} className="relative">
              <button
                type="button"
                data-testid="music-volume-btn"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setVolumeOpen((prev) => !prev);
                }}
                aria-label="Adjust volume and boost"
                aria-expanded={volumeOpen}
                title={`Volume ${volumePercent}%`}
                className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  volumeOpen
                    ? isLight
                      ? 'bg-slate-900/12 text-slate-950'
                      : 'bg-white/15 text-white'
                    : `${primaryInk} ${iconHover}`
                }`}
              >
                {volumePercent === 0 ? (
                  <VolumeX className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <Volume2 className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>

              {volumeOpen && (
                <div
                  data-testid="music-volume-popover"
                  className={`absolute right-0 top-12 z-40 w-60 rounded-2xl border p-3.5 backdrop-blur-2xl ${popoverSurface}`}
                >
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                    <span>Volume{volumePercent > 100 ? ' Boost' : ''}</span>
                    <span
                      data-testid="player-volume-readout"
                      className={`font-mono tabular-nums ${
                        volumePercent > 100
                          ? isLight
                            ? 'text-amber-600'
                            : 'text-amber-300'
                          : secondaryInk
                      }`}
                    >
                      {volumePercent}%
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Music volume slider"
                    min={0}
                    max={maxVolumePercent}
                    step={5}
                    value={volumePercent}
                    onChange={(e) => onVolumeChange(Number(e.target.value))}
                    className={`h-1.5 w-full cursor-pointer rounded-full ${
                      isLight ? 'accent-slate-900' : 'accent-white'
                    }`}
                  />
                  <div className={`mt-1.5 flex justify-between font-mono text-[10px] ${secondaryInk}`}>
                    <span>0%</span>
                    <span>100%</span>
                    {maxVolumePercent > 100 && <span>{maxVolumePercent}%</span>}
                  </div>
                </div>
              )}
            </div>

            {/* 4-Bar Equalizer / SoundAlive + Dolby Atmos */}
            <button
              type="button"
              data-testid="music-eq-btn"
              onClick={() => {
                setVolumeOpen(false);
                setMoreMenuOpen(false);
                onToggleEqualizerDrawer();
              }}
              aria-label="SoundAlive Equalizer and Dolby Atmos"
              aria-pressed={activeDrawer === 'audio'}
              title="SoundAlive & Dolby Atmos"
              className={`relative inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
                activeDrawer === 'audio'
                  ? isLight
                    ? 'bg-slate-900/12 text-slate-950'
                    : 'bg-white/15 text-white'
                  : `${primaryInk} ${iconHover}`
              }`}
            >
              <SoundAliveBarsIcon className="h-[22px] w-[22px]" />
              {atmosActive && (
                <span
                  aria-hidden="true"
                  className={`absolute right-2 top-2 h-1.5 w-1.5 rounded-full ${
                    isLight ? 'bg-emerald-600' : 'bg-emerald-400'
                  }`}
                />
              )}
            </button>

            {/* More Menu (Speed, Sleep Timer, A-B Loop, Bookmarks, Audio Studio) */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                data-testid="music-more-btn"
                onClick={() => {
                  setVolumeOpen(false);
                  setMoreMenuOpen((prev) => !prev);
                }}
                aria-label="More music playback options"
                aria-expanded={moreMenuOpen}
                title="More options"
                className={`inline-flex h-11 w-11 -mr-2 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  moreMenuOpen
                    ? isLight
                      ? 'bg-slate-900/12 text-slate-950'
                      : 'bg-white/15 text-white'
                    : `${primaryInk} ${iconHover}`
                }`}
              >
                <MoreVertical className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              </button>

              {moreMenuOpen && (
                <div
                  data-testid="music-more-menu"
                  className={`absolute right-0 top-12 z-40 w-64 rounded-2xl border p-2 backdrop-blur-2xl ${popoverSurface}`}
                >
                  <div className="px-2.5 py-2">
                    <div className={`mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider ${secondaryInk}`}>
                      <span className="inline-flex items-center gap-1.5">
                        <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                        Playback Speed
                      </span>
                      <span className="font-mono tabular-nums">{playbackSpeed}x</span>
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                      {SPEED_OPTIONS.map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => onSpeedChange(spd)}
                          className={`rounded-lg py-1.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                            Math.abs(playbackSpeed - spd) < 0.01
                              ? isLight
                                ? 'mx-keep-dark bg-slate-900 text-white'
                                : 'bg-white text-slate-950'
                              : isLight
                              ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              : 'bg-white/8 text-white/80 hover:bg-white/15'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={`my-1 h-px ${isLight ? 'bg-slate-900/8' : 'bg-white/10'}`} />

                  <button
                    type="button"
                    onClick={() => {
                      onCycleSleepTimer();
                      setMoreMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${iconHover}`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Clock className="h-4 w-4 opacity-75" aria-hidden="true" />
                      Sleep Timer
                    </span>
                    <span className={`font-mono text-[11px] tabular-nums ${secondaryInk}`}>
                      {sleepRemainingSec !== null ? formatCompactMusicTime(sleepRemainingSec) : 'Off'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onCycleABLoop();
                      setMoreMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${iconHover}`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Repeat className="h-4 w-4 opacity-75" aria-hidden="true" />
                      A-B Repeat
                    </span>
                    <span className={`truncate pl-2 font-mono text-[11px] ${secondaryInk}`}>
                      {pointASec !== null && pointBSec !== null
                        ? 'Active'
                        : pointASec !== null
                        ? 'Set B'
                        : 'Off'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onToggleBookmarksDrawer();
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${iconHover}`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Bookmark className="h-4 w-4 opacity-75" aria-hidden="true" />
                      Bookmarks
                    </span>
                    <span className={`font-mono text-[11px] tabular-nums ${secondaryInk}`}>
                      {bookmarksCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowVisualizer((prev) => !prev);
                      setMoreMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${iconHover}`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <AudioWaveform className="h-4 w-4 opacity-75" aria-hidden="true" />
                      Live Spectrum Bars
                    </span>
                    <span className={`font-mono text-[11px] ${secondaryInk}`}>
                      {showVisualizer ? 'On' : 'Off'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onToggleEqualizerDrawer();
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${iconHover}`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Sliders className="h-4 w-4 opacity-75" aria-hidden="true" />
                      SoundAlive &amp; Atmos
                    </span>
                    <span className={`font-mono text-[11px] ${secondaryInk}`}>
                      {atmosActive ? 'Atmos' : 'EQ'}
                    </span>
                  </button>
                  {abStatusLabel && pointASec !== null && (
                    <div className={`px-3 pt-1 pb-1.5 text-[10px] ${secondaryInk}`}>{abStatusLabel}</div>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* 2. Centerpiece Large Rounded-Square Album Artwork + Title & Artist */}
        <section className="mt-2 flex flex-col items-center sm:mt-4">
          <div
            data-testid="music-album-art"
            className={`relative aspect-square w-[min(82vw,336px)] overflow-hidden rounded-[24px] transition-transform duration-500 sm:w-[min(70vw,344px)] ${
              isLight
                ? 'shadow-[0_24px_56px_-16px_rgba(15,23,42,0.22)] ring-1 ring-slate-900/6'
                : 'shadow-[0_28px_72px_-16px_rgba(0,0,0,0.72)]'
            }`}
          >
            {effectiveArtUrl ? (
              <img
                src={effectiveArtUrl}
                alt={trackDisplay.title}
                referrerPolicy="no-referrer"
                onError={() => setArtLoadFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{
                  background: isLight
                    ? `linear-gradient(135deg, ${palette.midBg}, ${palette.bottomBg})`
                    : `linear-gradient(135deg, ${palette.midBg}, #0D1410)`,
                }}
              >
                <Disc3
                  className={`h-24 w-24 opacity-70 ${primaryInk} ${isPlaying ? 'mx-vinyl-spin' : ''}`}
                  strokeWidth={1.35}
                  aria-hidden="true"
                />
              </div>
            )}
          </div>

          <div className="mt-7 w-full px-2 text-center">
            <h1
              data-testid="playing-music-title"
              className={`font-display truncate text-[22px] font-bold leading-tight tracking-[-0.02em] sm:text-[24px] ${primaryInk}`}
            >
              {trackDisplay.title}
            </h1>
            <p
              data-testid="playing-music-artist"
              className={`mt-1.5 truncate text-sm font-medium ${secondaryInk}`}
            >
              {trackDisplay.subtitle}
            </p>
            {(atmosActive || Math.abs(playbackSpeed - 1) > 0.01 || sleepRemainingSec !== null || (pointASec !== null && pointBSec !== null)) && (
              <p className={`mt-1.5 truncate font-mono text-[11px] tabular-nums ${secondaryInk}`}>
                {[
                  atmosActive ? 'Dolby Atmos' : null,
                  Math.abs(playbackSpeed - 1) > 0.01 ? `${playbackSpeed}x` : null,
                  sleepRemainingSec !== null ? `Sleep ${formatCompactMusicTime(sleepRemainingSec)}` : null,
                  pointASec !== null && pointBSec !== null ? 'A-B Loop' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
          </div>

          {showVisualizer && (
            <div className="mt-4 flex w-full justify-center px-4">
              <canvas
                ref={visualizerCanvasRef}
                data-testid="music-live-visualizer"
                width={280}
                height={28}
                aria-hidden="true"
                className="h-7 w-[min(78%,280px)] opacity-85"
              />
            </div>
          )}
        </section>

        {/* 3. Open Ambient Breathing Space (Samsung Music signature negative space) */}
        <div className="min-h-[16px] flex-1" aria-hidden="true" />

        {/* 4. Lower Controls Cluster: 3-Icon Utility Row -> Slim Seekbar -> 5-Button Transport */}
        <section className="w-full pb-1">
          {/* 3-Icon Utility Row: Queue (Left), Heart Favorite (Center), Add/Bookmark (Right) */}
          <div
            data-testid="music-utility-row"
            className="mb-4 flex items-center justify-between px-3"
          >
            <button
              type="button"
              data-testid="music-queue-btn"
              onClick={onToggleQueueDrawer}
              aria-label={`Open up next queue (${queueCount} tracks)`}
              aria-pressed={activeDrawer === 'queue'}
              title={`Up Next Queue (${queueCount})`}
              className={`relative inline-flex h-11 min-w-[44px] items-center justify-center gap-1 rounded-full px-2 transition-colors cursor-pointer ${
                activeDrawer === 'queue'
                  ? isLight
                    ? 'bg-slate-900/12 text-slate-950'
                    : 'bg-white/15 text-white'
                  : `${primaryInk} opacity-90 hover:opacity-100 ${iconHover}`
              }`}
            >
              <ListMusic className="h-[22px] w-[22px]" strokeWidth={1.85} aria-hidden="true" />
              {queueCount > 1 && (
                <span
                  className={`font-mono text-[10px] font-bold tabular-nums ${
                    isLight ? 'text-slate-700' : 'text-white/80'
                  }`}
                >
                  {queueCount}
                </span>
              )}
            </button>

            <button
              type="button"
              data-testid="music-favorite-btn"
              onClick={onToggleFavorite}
              aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={isFavorite}
              title={isFavorite ? 'Favorited' : 'Add to Favorites'}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-90 cursor-pointer ${
                isFavorite
                  ? 'text-rose-500'
                  : `${primaryInk} opacity-90 hover:opacity-100 ${iconHover}`
              }`}
            >
              <Heart
                className={`h-[22px] w-[22px] transition-colors ${isFavorite ? 'fill-rose-500 text-rose-500' : ''}`}
                strokeWidth={1.85}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              data-testid="music-add-btn"
              onClick={onToggleBookmarksDrawer}
              aria-label="Add bookmark or view saved moments"
              aria-pressed={activeDrawer === 'bookmarks'}
              title="Add Bookmark"
              className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors cursor-pointer ${
                activeDrawer === 'bookmarks'
                  ? isLight
                    ? 'bg-slate-900/12 text-slate-950'
                    : 'bg-white/15 text-white'
                  : `${primaryInk} opacity-90 hover:opacity-100 ${iconHover}`
              }`}
            >
              <Plus className="h-[24px] w-[24px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>

          {/* Ultra-Clean Slim Seekbar with Crisp Circular Thumb + Timestamps BELOW */}
          <div data-testid="music-seekbar-block" className="px-1">
            <div className="relative flex h-7 items-center">
              {/* Inactive Track */}
              <div
                className={`pointer-events-none h-[3px] w-full rounded-full ${
                  isLight ? 'bg-slate-900/18' : 'bg-white/24'
                }`}
              />
              {/* Active Progress Fill */}
              <div
                className={`pointer-events-none absolute left-0 h-[3px] rounded-full ${
                  isLight ? 'bg-slate-900' : 'bg-white'
                }`}
                style={{ width: `${progressPercent}%` }}
              />
              {/* Crisp Circular Thumb */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute h-[14px] w-[14px] -translate-x-1/2 rounded-full shadow-md transition-transform ${
                  isLight ? 'bg-slate-900' : 'bg-white'
                }`}
                style={{ left: `${progressPercent}%` }}
              />
              {/* Accessible Native Range Overlay */}
              <input
                type="range"
                data-testid="music-seek-input"
                aria-label="Seek audio timeline"
                min={0}
                max={safeDuration}
                step={0.1}
                value={Math.min(currentTimeSec, safeDuration)}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>

            <div className={`mt-0.5 flex items-center justify-between font-mono text-[11px] font-medium tabular-nums ${secondaryInk}`}>
              <span data-testid="player-current-time">
                {formatCompactMusicTime(currentTimeSec)}
              </span>
              <span data-testid="player-total-time">
                {formatCompactMusicTime(safeDuration)}
              </span>
            </div>
          </div>

          {/* 5-Button Bare Transport Row (Shuffle · Prev · Play/Pause · Next · Repeat) */}
          <div
            data-testid="music-transport-row"
            className="mt-4 flex items-center justify-between px-2"
          >
            <button
              type="button"
              data-testid="player-shuffle-btn"
              onClick={onToggleShuffle}
              aria-label="Toggle shuffle"
              aria-pressed={shuffleEnabled}
              title={shuffleEnabled ? 'Shuffle On' : 'Shuffle Off'}
              className={`relative inline-flex h-12 w-12 items-center justify-center rounded-full transition-colors cursor-pointer ${primaryInk} ${iconHover} ${
                shuffleEnabled ? 'opacity-100' : 'opacity-50 hover:opacity-80'
              }`}
            >
              <Shuffle className="h-[20px] w-[20px]" strokeWidth={1.9} aria-hidden="true" />
              {shuffleEnabled && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-1.5 h-1 w-1 rounded-full ${
                    isLight ? 'bg-slate-900' : 'bg-white'
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              data-testid="music-prev-btn"
              onClick={onPrevTrack}
              aria-label="Previous track"
              title="Previous"
              className={`inline-flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 cursor-pointer ${primaryInk} ${iconHover}`}
            >
              <SkipBack className="h-[26px] w-[26px] fill-current" strokeWidth={1.6} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="music-play-pause-btn"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause' : 'Play'}
              className={`inline-flex h-14 w-14 items-center justify-center rounded-full transition-transform active:scale-90 cursor-pointer ${primaryInk} ${iconHover}`}
            >
              {isPlaying ? (
                <Pause className="h-[36px] w-[36px] fill-current" strokeWidth={1.4} aria-hidden="true" />
              ) : (
                <Play className="h-[36px] w-[36px] translate-x-0.5 fill-current" strokeWidth={1.4} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              data-testid="music-next-btn"
              onClick={onNextTrack}
              aria-label="Next track"
              title="Next"
              className={`inline-flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90 cursor-pointer ${primaryInk} ${iconHover}`}
            >
              <SkipForward className="h-[26px] w-[26px] fill-current" strokeWidth={1.6} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="player-repeat-btn"
              onClick={onCycleRepeat}
              aria-label={`Repeat mode: ${repeatMode}`}
              aria-pressed={repeatMode !== 'off'}
              title={`Repeat: ${repeatMode}`}
              className={`relative inline-flex h-12 w-12 items-center justify-center rounded-full transition-colors cursor-pointer ${primaryInk} ${iconHover} ${
                repeatMode !== 'off' ? 'opacity-100' : 'opacity-50 hover:opacity-80'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <Repeat className="h-[21px] w-[21px]" strokeWidth={1.9} aria-hidden="true" />
              )}
              {repeatMode !== 'off' && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-1.5 h-1 w-1 rounded-full ${
                    isLight ? 'bg-slate-900' : 'bg-white'
                  }`}
                />
              )}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
