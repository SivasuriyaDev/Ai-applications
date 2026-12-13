import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  Film,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { MediaItem, RepeatMode } from '../types/media';
import { buildGeneratedTrackArtworkDataUrl } from '../utils/audioMetadata';
import {
  deriveFallbackRgbFromSeed,
  formatCompactMusicTime,
  resolveMusicTrackDisplay,
} from '../utils/musicStage';
import { formatDuration } from '../utils/subtitles';

export interface UpNextQueuePanelProps {
  currentItem: MediaItem;
  queueItems: MediaItem[];
  isPlaying: boolean;
  isLight: boolean;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
  onTogglePlay: () => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onPlayItem: (item: MediaItem) => void;
  onMoveItem?: (fromIndex: number, toIndex: number) => void;
  onRemoveItem?: (itemId: string) => void;
  onClearQueue?: () => void;
  onClose: () => void;
}

interface QueueArtworkProps {
  item: MediaItem;
  isCurrent: boolean;
  isPlaying: boolean;
  isLight: boolean;
}

function QueueArtwork({ item, isCurrent, isPlaying, isLight }: QueueArtworkProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [item.thumbnailUrl]);

  const fallbackRgb = useMemo(
    () => deriveFallbackRgbFromSeed(item.id || item.title),
    [item.id, item.title]
  );

  const fallbackStyle = useMemo(
    () => ({
      background: `linear-gradient(135deg, rgba(${fallbackRgb.r}, ${fallbackRgb.g}, ${fallbackRgb.b}, ${
        isLight ? '0.28' : '0.45'
      }), rgba(${Math.max(12, fallbackRgb.r - 40)}, ${Math.max(
        16,
        fallbackRgb.g - 40
      )}, ${Math.max(24, fallbackRgb.b - 40)}, ${isLight ? '0.16' : '0.68'}))`,
    }),
    [fallbackRgb, isLight]
  );

  const FallbackIcon = item.isLiveStream ? Tv : item.kind === 'video' ? Film : Disc3;
  const resolvedArtworkUrl = useMemo(() => {
    if (!imgFailed && item.thumbnailUrl) return item.thumbnailUrl;
    if (item.kind === 'audio' && !item.isLiveStream) {
      const parsed = resolveMusicTrackDisplay(item);
      return buildGeneratedTrackArtworkDataUrl(
        parsed.title,
        parsed.artist || parsed.subtitle,
        item.id || item.title
      );
    }
    return undefined;
  }, [imgFailed, item]);

  return (
    <div
      className={`relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${
        isLight ? 'border-slate-900/10' : 'border-white/12'
      }`}
      style={!resolvedArtworkUrl ? fallbackStyle : undefined}
    >
      {resolvedArtworkUrl ? (
        <img
          src={resolvedArtworkUrl}
          alt={item.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            if (!imgFailed && item.thumbnailUrl) setImgFailed(true);
          }}
          className="h-full w-full object-cover"
        />
      ) : (
        <FallbackIcon
          className={`h-5 w-5 ${isLight ? 'text-slate-700' : 'text-white/85'}`}
          aria-hidden="true"
        />
      )}

      {isCurrent && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/52">
          {isPlaying ? (
            <div className="flex h-4 items-end gap-[2.5px]" aria-hidden="true">
              <span className="mx-eq-bar-1 h-3.5 w-[2.5px] rounded-full bg-emerald-400" />
              <span className="mx-eq-bar-2 h-4 w-[2.5px] rounded-full bg-emerald-300" />
              <span className="mx-eq-bar-3 h-2.5 w-[2.5px] rounded-full bg-emerald-400" />
            </div>
          ) : (
            <Pause className="h-4 w-4 fill-current text-white" aria-hidden="true" />
          )}
        </div>
      )}
    </div>
  );
}

function formatTrackSubtitle(entry: MediaItem): string {
  if (entry.kind === 'audio') {
    const parsed = resolveMusicTrackDisplay(entry);
    return [parsed.subtitle, entry.codec].filter(Boolean).join(' · ');
  }
  if (entry.isLiveStream) {
    return [entry.folder, entry.resolution].filter(Boolean).join(' · ');
  }
  return [entry.folder, entry.codec].filter(Boolean).join(' · ');
}

function formatTrackTitle(entry: MediaItem): string {
  if (entry.kind === 'audio') {
    return resolveMusicTrackDisplay(entry).title;
  }
  return entry.title || entry.filename;
}

export const UpNextQueuePanel: React.FC<UpNextQueuePanelProps> = ({
  currentItem,
  queueItems,
  isPlaying,
  isLight,
  shuffleEnabled,
  repeatMode,
  onTogglePlay,
  onToggleShuffle,
  onCycleRepeat,
  onPlayItem,
  onMoveItem,
  onRemoveItem,
  onClearQueue,
  onClose,
}) => {
  const [filterQuery, setFilterQuery] = useState('');

  const currentIdx = useMemo(
    () => queueItems.findIndex((q) => q.id === currentItem.id),
    [queueItems, currentItem.id]
  );

  const totalQueueSec = useMemo(
    () =>
      queueItems.reduce(
        (sum, q) => sum + (Number.isFinite(q.durationSec) && q.durationSec > 0 ? q.durationSec : 0),
        0
      ),
    [queueItems]
  );

  const indexedEntries = useMemo(
    () => queueItems.map((entry, idx) => ({ entry, originalIndex: idx })),
    [queueItems]
  );

  const queryLower = filterQuery.trim().toLowerCase();

  const { upcomingRows, earlierRows } = useMemo(() => {
    const matchesQuery = (entry: MediaItem) => {
      if (!queryLower) return true;
      const title = formatTrackTitle(entry).toLowerCase();
      const subtitle = formatTrackSubtitle(entry).toLowerCase();
      return title.includes(queryLower) || subtitle.includes(queryLower);
    };

    if (currentIdx === -1) {
      return {
        upcomingRows: indexedEntries.filter(({ entry }) => matchesQuery(entry)),
        earlierRows: [] as { entry: MediaItem; originalIndex: number }[],
      };
    }

    const after = indexedEntries
      .slice(currentIdx + 1)
      .filter(({ entry }) => matchesQuery(entry));
    const before = indexedEntries
      .slice(0, currentIdx)
      .filter(({ entry }) => matchesQuery(entry));

    return { upcomingRows: after, earlierRows: before };
  }, [indexedEntries, currentIdx, queryLower]);

  const primaryText = isLight ? 'text-slate-900' : 'text-white';
  const secondaryText = isLight ? 'text-slate-600' : 'text-slate-400';
  const dividerBorder = isLight ? 'border-slate-900/10' : 'border-white/10';
  const rowHover = isLight ? 'hover:bg-slate-900/[0.04]' : 'hover:bg-white/[0.06]';
  const surfaceCard = isLight
    ? 'border-slate-900/10 bg-slate-900/[0.035]'
    : 'border-white/10 bg-white/[0.045]';
  const actionBtnClass = isLight
    ? 'border-slate-900/10 bg-white text-slate-700 hover:bg-slate-100'
    : 'border-white/10 bg-white/[0.06] text-slate-300 hover:bg-white/[0.12] hover:text-white';

  const currentTitle = formatTrackTitle(currentItem);
  const currentSubtitle = formatTrackSubtitle(currentItem);

  const renderQueueRow = (
    row: { entry: MediaItem; originalIndex: number },
    displayPosition: number,
    sectionLength: number,
    sectionStartOffset: number
  ) => {
    const { entry, originalIndex } = row;
    const title = formatTrackTitle(entry);
    const subtitle = formatTrackSubtitle(entry);
    const durationText = entry.isLiveStream
      ? 'LIVE'
      : entry.durationSec > 0
      ? entry.kind === 'audio'
        ? formatCompactMusicTime(entry.durationSec)
        : formatDuration(entry.durationSec)
      : '--:--';

    const canMoveUp = Boolean(onMoveItem) && originalIndex > 0;
    const canMoveDown = Boolean(onMoveItem) && originalIndex < queueItems.length - 1;

    return (
      <li
        key={`${entry.id}-${originalIndex}`}
        data-testid={`queue-row-${entry.id}`}
        className={`group flex min-h-[60px] items-center gap-2.5 rounded-2xl px-2 py-1.5 transition-colors ${rowHover}`}
      >
        <span
          className={`w-5 shrink-0 text-center font-mono text-[11px] tabular-nums ${secondaryText}`}
        >
          {sectionStartOffset + displayPosition + 1}
        </span>

        <button
          type="button"
          onClick={() => onPlayItem(entry)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
        >
          <QueueArtwork
            item={entry}
            isCurrent={false}
            isPlaying={false}
            isLight={isLight}
          />
          <div className="min-w-0 flex-1">
            <div className={`truncate text-[13px] font-semibold leading-snug ${primaryText}`}>
              {title}
            </div>
            <div className={`mt-0.5 truncate text-[11px] tabular-nums ${secondaryText}`}>
              {subtitle} · {durationText}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {onMoveItem && sectionLength > 1 && (
            <>
              <button
                type="button"
                disabled={!canMoveUp}
                onClick={() => onMoveItem(originalIndex, originalIndex - 1)}
                aria-label={`Move ${title} up in queue`}
                title="Move up"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-25 cursor-pointer disabled:cursor-default ${secondaryText} ${rowHover}`}
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!canMoveDown}
                onClick={() => onMoveItem(originalIndex, originalIndex + 1)}
                aria-label={`Move ${title} down in queue`}
                title="Move down"
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-25 cursor-pointer disabled:cursor-default ${secondaryText} ${rowHover}`}
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}

          {onRemoveItem && (
            <button
              type="button"
              onClick={() => onRemoveItem(entry.id)}
              aria-label={`Remove ${title} from queue`}
              title="Remove from queue"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${secondaryText} hover:bg-rose-500/15 hover:text-rose-400`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div data-testid="up-next-queue-panel" className="flex h-full flex-col gap-3">
      {/* Header Row */}
      <div className={`flex items-center justify-between gap-2 border-b pb-3 ${dividerBorder}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ListMusic
              className={`h-4 w-4 shrink-0 ${
                currentItem.kind === 'audio'
                  ? isLight
                    ? 'text-emerald-600'
                    : 'text-emerald-400'
                  : isLight
                  ? 'text-amber-600'
                  : 'text-amber-400'
              }`}
              aria-hidden="true"
            />
            <h2 className={`font-display truncate text-base font-bold ${primaryText}`}>
              Playing Queue
            </h2>
          </div>
          <p className={`mt-0.5 truncate text-xs tabular-nums ${secondaryText}`}>
            {queueItems.length} {queueItems.length === 1 ? 'track' : 'tracks'}
            {totalQueueSec > 0 ? ` · ${formatDuration(totalQueueSec)} total` : ''}
            {shuffleEnabled ? ' · Shuffled' : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleShuffle && (
            <button
              type="button"
              onClick={onToggleShuffle}
              aria-label="Toggle shuffle"
              aria-pressed={shuffleEnabled}
              title={shuffleEnabled ? 'Shuffle On' : 'Shuffle Off'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                shuffleEnabled
                  ? currentItem.kind === 'audio'
                    ? 'border-emerald-400/60 bg-emerald-500 text-slate-950'
                    : 'border-amber-400/60 bg-amber-400 text-slate-950'
                  : actionBtnClass
              }`}
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          {onCycleRepeat && (
            <button
              type="button"
              onClick={onCycleRepeat}
              aria-label={`Repeat mode: ${repeatMode}`}
              aria-pressed={repeatMode !== 'off'}
              title={`Repeat: ${repeatMode}`}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                repeatMode !== 'off'
                  ? currentItem.kind === 'audio'
                    ? 'border-emerald-400/60 bg-emerald-500 text-slate-950'
                    : 'border-amber-400/60 bg-amber-400 text-slate-950'
                  : actionBtnClass
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}

          {queueItems.length > 1 && onClearQueue && (
            <button
              type="button"
              onClick={onClearQueue}
              aria-label="Clear upcoming queue"
              title="Clear upcoming"
              className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition-colors cursor-pointer ${actionBtnClass}`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close queue panel"
            className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${actionBtnClass}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Now Playing Spotlight Card */}
      <div className="space-y-1.5">
        <span className={`block text-[11px] font-semibold uppercase tracking-wider ${secondaryText}`}>
          Now Playing
        </span>
        <div
          className={`flex items-center gap-3 rounded-2xl border p-2.5 ${
            currentItem.kind === 'audio'
              ? isLight
                ? 'border-emerald-600/30 bg-emerald-500/10'
                : 'border-emerald-400/35 bg-emerald-500/12'
              : isLight
              ? 'border-amber-600/30 bg-amber-500/10'
              : 'border-amber-400/35 bg-amber-500/12'
          }`}
        >
          <QueueArtwork
            item={currentItem}
            isCurrent={true}
            isPlaying={isPlaying}
            isLight={isLight}
          />
          <div className="min-w-0 flex-1">
            <div className={`truncate text-sm font-bold ${primaryText}`}>{currentTitle}</div>
            <div className={`mt-0.5 truncate text-xs tabular-nums ${secondaryText}`}>
              {currentSubtitle}
              {' · '}
              {currentItem.isLiveStream
                ? 'LIVE'
                : currentItem.kind === 'audio'
                ? formatCompactMusicTime(currentItem.durationSec)
                : formatDuration(currentItem.durationSec)}
            </div>
          </div>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause current track' : 'Resume current track'}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform active:scale-95 cursor-pointer ${
              currentItem.kind === 'audio'
                ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
            }`}
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Inline Queue Filter for Large Playlists */}
      {queueItems.length > 6 && (
        <div className="relative">
          <Search
            className={`pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${secondaryText}`}
            aria-hidden="true"
          />
          <label htmlFor="queue-filter-input" className="sr-only">
            Filter queue tracks
          </label>
          <input
            id="queue-filter-input"
            type="search"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter tracks in queue..."
            className={`h-9 w-full rounded-xl border pl-8 pr-3 text-xs focus:outline-none ${
              isLight
                ? 'border-slate-900/12 bg-slate-100 text-slate-900 placeholder:text-slate-500 focus:border-emerald-600'
                : 'border-white/12 bg-black/35 text-white placeholder:text-slate-400 focus:border-emerald-400'
            }`}
          />
        </div>
      )}

      {/* Up Next List */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        {upcomingRows.length === 0 && earlierRows.length === 0 ? (
          <div className={`rounded-2xl border p-5 text-center text-xs ${surfaceCard} ${secondaryText}`}>
            {queryLower
              ? 'No tracks in queue match your filter.'
              : 'No upcoming tracks queued yet. Open a folder or tap Play Next on any track.'}
          </div>
        ) : (
          <>
            {upcomingRows.length > 0 && (
              <div className="space-y-1">
                <div className="flex items-center justify-between px-1">
                  <span className={`text-[11px] font-semibold uppercase tracking-wider ${secondaryText}`}>
                    Up Next
                  </span>
                  <span className={`font-mono text-[11px] tabular-nums ${secondaryText}`}>
                    {upcomingRows.length} {upcomingRows.length === 1 ? 'track' : 'tracks'}
                  </span>
                </div>
                <ul className="space-y-0.5">
                  {upcomingRows.map((row, idx) =>
                    renderQueueRow(row, idx, queueItems.length, 0)
                  )}
                </ul>
              </div>
            )}

            {earlierRows.length > 0 && (
              <div className={`space-y-1 border-t pt-2.5 ${dividerBorder}`}>
                <div className="flex items-center justify-between px-1">
                  <span className={`text-[11px] font-semibold uppercase tracking-wider ${secondaryText}`}>
                    Earlier in List
                  </span>
                  <span className={`font-mono text-[11px] tabular-nums ${secondaryText}`}>
                    {earlierRows.length}
                  </span>
                </div>
                <ul className="space-y-0.5">
                  {earlierRows.map((row, idx) =>
                    renderQueueRow(row, idx, queueItems.length, upcomingRows.length)
                  )}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
