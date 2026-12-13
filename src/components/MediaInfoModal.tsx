import React, { useEffect } from 'react';
import {
  AudioLines,
  Bookmark,
  Captions,
  CheckCircle2,
  Clapperboard,
  Disc3,
  Play,
  RotateCcw,
  Star,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { buildGeneratedTrackArtworkDataUrl } from '../utils/audioMetadata';
import { estimateBitrateLabel, formatRemainingTime } from '../utils/cinemaStudio';
import { resolveMusicTrackDisplay } from '../utils/musicStage';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface MediaInfoModalProps {
  item: MediaItem;
  onClose: () => void;
  onPlay: (item: MediaItem, startSec?: number) => void;
  onResetProgress?: (itemId: string) => void;
  onMarkWatched?: (itemId: string) => void;
  onToggleFavorite?: (itemId: string) => void;
}

export function MediaInfoModal({
  item,
  onClose,
  onPlay,
  onResetProgress,
  onMarkWatched,
  onToggleFavorite,
}: MediaInfoModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const progressPct =
    item.durationSec > 0
      ? Math.min(100, Math.round((item.resumeSec / item.durationSec) * 100))
      : 0;
  const bitrateLabel = estimateBitrateLabel(item.sizeBytes, item.durationSec);
  const subtitleTracks = item.subtitleTracks ?? [];
  const bookmarks = [...(item.bookmarks ?? [])].sort((a, b) => a.timeSec - b.timeSec);
  const isAudio = item.kind === 'audio';
  const musicDisplay = isAudio ? resolveMusicTrackDisplay(item) : null;
  const displayTitle = musicDisplay ? musicDisplay.title : item.title;
  const artworkUrl =
    item.thumbnailUrl ||
    (isAudio
      ? buildGeneratedTrackArtworkDataUrl(
          displayTitle,
          musicDisplay?.artist || musicDisplay?.subtitle,
          item.id || item.title
        )
      : undefined);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Media info for ${displayTitle}`}
      data-testid="media-info-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="mx-sheet-enter glass-dock max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`mx-keep-dark relative h-14 shrink-0 overflow-hidden rounded-xl border border-white/12 bg-[#0A0C12] ${
                isAudio ? 'w-14' : 'w-20'
              }`}
            >
              {artworkUrl ? (
                <img
                  src={artworkUrl}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  {isAudio ? (
                    <Disc3 className="h-6 w-6 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <Clapperboard className="h-6 w-6 text-amber-400" aria-hidden="true" />
                  )}
                </div>
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-white truncate">
                {displayTitle}
              </h2>
              {isAudio && (musicDisplay?.artist || item.album) && (
                <p className="mt-0.5 truncate text-xs font-medium text-emerald-300">
                  {[musicDisplay?.artist || musicDisplay?.subtitle, item.album]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                {item.filename}
              </p>
              <p className="mt-0.5 text-xs text-slate-300">
                {item.folder} · {item.dateAdded}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close media info"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Technical Specs Grid */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-y border-white/10 py-4 sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-slate-400">Codec</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-white">
              {item.codec}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">
              {isAudio ? 'Sample Format' : 'Resolution'}
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-white tabular-nums">
              {item.resolution}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Est. Bitrate</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-amber-300 tabular-nums">
              {bitrateLabel}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">File Size</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-white tabular-nums">
              {formatFileSize(item.sizeBytes)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Duration</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-white tabular-nums">
              {formatDuration(item.durationSec)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Status</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
              {progressPct >= 95
                ? 'Watched'
                : item.resumeSec > 0
                ? formatRemainingTime(item.resumeSec, item.durationSec)
                : 'Unwatched'}
            </div>
          </div>
        </div>

        {/* Watch Progress Control */}
        <div className="mt-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Playback Progress</span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              {formatDuration(item.resumeSec)} / {formatDuration(item.durationSec)} ({progressPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-amber-400 transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5 pt-1 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={() => {
                onClose();
                onPlay(item);
              }}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              {item.resumeSec > 0 ? 'Resume' : 'Play Now'}
            </button>

            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(item.id)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.1] whitespace-nowrap cursor-pointer"
              >
                <Star
                  className={`h-3.5 w-3.5 ${
                    item.isFavorite ? 'fill-amber-400 text-amber-400' : 'text-amber-400'
                  }`}
                  aria-hidden="true"
                />
                {item.isFavorite ? 'Favorited' : 'Favorite'}
              </button>
            )}

            {onResetProgress && item.resumeSec > 0 && (
              <button
                type="button"
                onClick={() => onResetProgress(item.id)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-xs font-medium text-slate-300 hover:bg-white/[0.1] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset
              </button>
            )}

            {onMarkWatched && progressPct < 95 && (
              <button
                type="button"
                onClick={() => onMarkWatched(item.id)}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-xs font-medium text-slate-300 hover:bg-white/[0.1] hover:text-white whitespace-nowrap cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Mark Watched
              </button>
            )}
          </div>
        </div>

        {/* Audio & Subtitle Streams */}
        <div className="mt-5 grid gap-4 border-t border-white/10 pt-4 sm:grid-cols-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <AudioLines className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              Audio Tracks ({item.audioTracks.length})
            </div>
            <ul className="mt-2 space-y-1 text-xs text-slate-300">
              {item.audioTracks.map((trk, i) => (
                <li key={`${trk}-${i}`} className="truncate font-mono text-[11px]">
                  {i + 1}. {trk}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Captions className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Subtitles ({subtitleTracks.length || (item.defaultSubtitles.length > 0 ? 1 : 0)})
            </div>
            <ul className="mt-2 space-y-1 text-xs text-slate-300">
              {subtitleTracks.length > 0 ? (
                subtitleTracks.map((sub) => (
                  <li key={sub.lang} className="truncate font-mono text-[11px]">
                    {sub.label} · {sub.cues.length} cues
                  </li>
                ))
              ) : item.defaultSubtitles.length > 0 ? (
                <li className="font-mono text-[11px]">
                  Default Track · {item.defaultSubtitles.length} cues
                </li>
              ) : (
                <li className="text-[11px] text-slate-400">No bundled subtitles</li>
              )}
            </ul>
          </div>
        </div>

        {/* Saved Scene Bookmarks */}
        {bookmarks.length > 0 && (
          <div className="mt-5 border-t border-white/10 pt-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Bookmark className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Scene Bookmarks ({bookmarks.length})
            </div>
            <div className="mt-2.5 space-y-1.5">
              {bookmarks.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onPlay(item, bm.timeSec);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-left text-xs transition-colors hover:border-amber-400/45 hover:bg-white/[0.08] cursor-pointer"
                >
                  <span className="truncate font-medium text-white">{bm.label}</span>
                  <span className="shrink-0 font-mono text-[11px] font-semibold text-amber-300 tabular-nums">
                    {formatDuration(bm.timeSec)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
