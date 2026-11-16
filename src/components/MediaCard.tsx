import React, { useState } from 'react';
import { Check, Film, Lock, LockOpen, Music, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface MediaCardProps {
  item: MediaItem;
  viewMode: 'grid' | 'list';
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (item: MediaItem) => void;
  onPlay: (item: MediaItem) => void;
  onToggleVault: (item: MediaItem) => void;
}

export function MediaCard({
  item,
  viewMode,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  onPlay,
  onToggleVault,
}: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const progressPct =
    item.durationSec > 0
      ? Math.min(100, Math.round((item.resumeSec / item.durationSec) * 100))
      : 0;

  const handlePrimaryClick = () => {
    if (selectionMode && onToggleSelect) {
      onToggleSelect(item);
    } else {
      onPlay(item);
    }
  };

  if (viewMode === 'list') {
    return (
      <article
        className={`group flex flex-col gap-3 rounded-2xl border p-3 transition-all duration-150 sm:flex-row sm:items-center sm:gap-4 ${
          isSelected
            ? 'border-blue-500/80 bg-blue-600/10'
            : 'border-white/[0.06] bg-[#11151E] hover:border-white/[0.12] hover:bg-[#161B26]'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          {selectionMode && (
            <button
              type="button"
              onClick={() => onToggleSelect?.(item)}
              aria-label={`Select ${item.title}`}
              aria-pressed={isSelected}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer ${
                isSelected
                  ? 'border-blue-500 bg-blue-600 text-white'
                  : 'border-white/[0.12] bg-[#0B0E14] text-transparent'
              }`}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={handlePrimaryClick}
            aria-label={`Play ${item.title}`}
            className="relative h-16 w-26 shrink-0 overflow-hidden rounded-xl bg-[#0B0E14] cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500 sm:w-28"
          >
            {item.thumbnailUrl && !imgFailed ? (
              <img
                src={item.thumbnailUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1A2130] to-[#0E121B] text-slate-400">
                {item.kind === 'audio' ? (
                  <Music className="h-5 w-5 text-blue-400" />
                ) : (
                  <Film className="h-5 w-5 text-blue-400" />
                )}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
            <span className="font-mono tabular-nums absolute bottom-1 right-1.5 text-[10px] font-medium text-white">
              {formatDuration(item.durationSec)}
            </span>
            {progressPct > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/20">
                <div className="h-full bg-blue-500" style={{ width: `${progressPct}%` }} />
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={handlePrimaryClick}
              className="block w-full text-left font-display text-sm font-semibold text-slate-100 truncate transition-colors hover:text-blue-400 cursor-pointer"
            >
              {item.title}
            </button>
            <p className="mt-1 text-xs text-slate-400 truncate tabular-nums">
              {item.folder} · {formatFileSize(item.sizeBytes)} · {item.codec}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {item.resolution} · {item.audioTracks.length}{' '}
              {item.audioTracks.length === 1 ? 'audio track' : 'audio tracks'}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 shrink-0 border-t border-white/[0.06] pt-2.5 sm:border-t-0 sm:pt-0">
          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={
              item.isPrivate ? `Remove ${item.title} from Vault` : `Move ${item.title} to Vault`
            }
            className="inline-flex min-h-[38px] flex-1 items-center justify-center rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-slate-300 transition-all duration-150 hover:border-white/[0.15] hover:bg-[#1E2536] hover:text-white active:scale-[0.97] cursor-pointer sm:flex-none"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="mr-1.5 h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                Unhide
              </>
            ) : (
              <>
                <Lock className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Vault
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onPlay(item)}
            aria-label={`Open player for ${item.title}`}
            className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer sm:flex-none"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Play
          </button>
        </div>
      </article>
    );
  }

  return (
    <article
      className={`group flex flex-col overflow-hidden rounded-2xl border transition-all duration-150 ${
        isSelected
          ? 'border-blue-500/80 bg-blue-600/10'
          : 'border-white/[0.06] bg-[#11151E] hover:border-white/[0.14] hover:bg-[#151A25]'
      }`}
    >
      <div className="relative">
        <button
          type="button"
          onClick={handlePrimaryClick}
          aria-label={`Play ${item.title}`}
          className="relative block aspect-video w-full overflow-hidden bg-[#0B0E14] cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
        >
          {item.thumbnailUrl && !imgFailed ? (
            <img
              src={item.thumbnailUrl}
              alt={item.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#19202F] to-[#0B0E14] text-slate-400">
              {item.kind === 'audio' ? (
                <Music className="h-8 w-8 text-blue-400/90" />
              ) : (
                <Film className="h-8 w-8 text-blue-400/90" />
              )}
              <span className="font-mono text-[11px] font-medium text-slate-400">
                {item.codec}
              </span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
          <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-600/95 text-white shadow-lg shadow-blue-600/35 transition-transform duration-150 group-hover:scale-105">
              <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
            </span>
          </div>
          <span className="font-mono tabular-nums absolute bottom-2 right-2.5 text-[11px] font-medium text-white drop-shadow">
            {formatDuration(item.durationSec)}
          </span>
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/15">
              <div className="h-full bg-blue-500" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </button>

        {selectionMode && (
          <button
            type="button"
            onClick={() => onToggleSelect?.(item)}
            aria-label={`Select ${item.title}`}
            aria-pressed={isSelected}
            className={`absolute left-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-lg border shadow cursor-pointer ${
              isSelected
                ? 'border-blue-400 bg-blue-600 text-white'
                : 'border-white/25 bg-black/60 text-transparent'
            }`}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <button
            type="button"
            onClick={handlePrimaryClick}
            className="block w-full text-left font-display text-sm font-semibold text-slate-100 truncate transition-colors hover:text-blue-400 cursor-pointer"
          >
            {item.title}
          </button>
          <p className="mt-1.5 text-xs text-slate-400 truncate tabular-nums">
            {item.folder} · {formatFileSize(item.sizeBytes)} · {item.resolution}
          </p>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3">
          <span className="font-mono text-[11px] text-slate-400 truncate">
            {item.codec}
            {item.audioTracks.length > 1 ? ` · ${item.audioTracks.length} Lang` : ''}
            {item.isNew ? ' · New' : ''}
          </span>
          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={
              item.isPrivate ? `Remove ${item.title} from Vault` : `Move ${item.title} to Vault`
            }
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1B2230] hover:text-white cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                Unhide
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Vault
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
