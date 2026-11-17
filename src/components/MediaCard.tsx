import React, { useState } from 'react';
import {
  Check,
  Film,
  ListPlus,
  Lock,
  LockOpen,
  Music,
  Pencil,
  Play,
  Star,
  Trash2,
} from 'lucide-react';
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
  onToggleFavorite?: (item: MediaItem) => void;
  onEnqueueNext?: (item: MediaItem) => void;
  onEdit: (item: MediaItem) => void;
  onDelete: (itemId: string) => void;
}

export function MediaCard({
  item,
  viewMode,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  onPlay,
  onToggleVault,
  onToggleFavorite,
  onEnqueueNext,
  onEdit,
  onDelete,
}: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  const isAudio = item.kind === 'audio';
  const bookmarkCount = item.bookmarks?.length ?? 0;

  if (viewMode === 'list') {
    return (
      <article
        className={`glass-card group flex flex-col gap-3 rounded-2xl p-3 transition-all duration-150 sm:flex-row sm:items-center sm:gap-4 ${
          isSelected
            ? 'border-amber-400/70 bg-amber-500/10'
            : 'hover:border-white/20 hover:bg-white/[0.04]'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          {selectionMode && (
            <button
              type="button"
              onClick={() => onToggleSelect?.(item)}
              aria-label={`Select ${item.title}`}
              aria-pressed={isSelected}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                isSelected
                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                  : 'border-white/20 bg-black/50 text-transparent'
              }`}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={handlePrimaryClick}
            aria-label={`Play ${item.title}`}
            className="relative h-16 w-26 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0B0D13] cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 sm:w-28"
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
              <div className="flex h-full w-full items-center justify-center bg-[#121621]">
                {isAudio ? (
                  <Music className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Film className="h-5 w-5 text-amber-400" aria-hidden="true" />
                )}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
            <span className="font-mono tabular-nums absolute bottom-1 right-1.5 text-[10px] font-medium text-white">
              {formatDuration(item.durationSec)}
            </span>
            {progressPct > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/15">
                <div
                  className="h-full bg-amber-400"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={handlePrimaryClick}
              className="block w-full text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-amber-300 cursor-pointer"
            >
              {item.title}
            </button>
            <p className="mt-1 text-xs text-slate-300 truncate tabular-nums">
              {item.folder} · {formatFileSize(item.sizeBytes)} · {item.codec}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
              {item.resolution} · {item.audioTracks.length}{' '}
              {item.audioTracks.length === 1 ? 'track' : 'tracks'}
              {bookmarkCount > 0 ? ` · ${bookmarkCount} scenes` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 border-t border-white/[0.07] pt-2.5 sm:border-t-0 sm:pt-0">
          {onToggleFavorite && (
            <button
              type="button"
              onClick={() => onToggleFavorite(item)}
              aria-label={item.isFavorite ? `Remove ${item.title} from Favorites` : `Favorite ${item.title}`}
              aria-pressed={Boolean(item.isFavorite)}
              className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border px-2 transition-colors cursor-pointer ${
                item.isFavorite
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                  : 'border-white/10 bg-white/[0.04] text-slate-400 hover:text-amber-300'
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          {onEnqueueNext && (
            <button
              type="button"
              onClick={() => onEnqueueNext(item)}
              aria-label={`Add ${item.title} to Up Next queue`}
              title="Play Next"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-2 text-slate-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-300 cursor-pointer"
            >
              <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onEdit(item)}
            aria-label={`Edit or rename ${item.title}`}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/40 hover:text-amber-200 cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>

          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={
              item.isPrivate ? `Unhide ${item.title} from Vault` : `Move ${item.title} to Vault`
            }
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.12] cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Unhide
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                Vault
              </>
            )}
          </button>

          {confirmDelete ? (
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                onDelete(item.id);
              }}
              aria-label={`Confirm delete ${item.title}`}
              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Delete ${item.title}`}
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 px-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onPlay(item)}
            aria-label={`Play ${item.title}`}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 shadow-sm shadow-amber-500/20 transition-all hover:bg-amber-300 cursor-pointer"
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
      className={`glass-card group flex flex-col overflow-hidden rounded-2xl transition-all duration-150 ${
        isSelected
          ? 'border-amber-400/75 bg-amber-500/10'
          : 'hover:border-white/20 hover:bg-white/[0.04]'
      }`}
    >
      <div className="relative">
        <button
          type="button"
          onClick={handlePrimaryClick}
          aria-label={`Play ${item.title}`}
          className="relative block aspect-video w-full overflow-hidden bg-[#0B0D13] cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          {item.thumbnailUrl && !imgFailed ? (
            <img
              src={item.thumbnailUrl}
              alt={item.title}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#161B26] to-[#0B0D13]">
              {isAudio ? (
                <Music className="h-8 w-8 text-emerald-400" aria-hidden="true" />
              ) : (
                <Film className="h-8 w-8 text-amber-400" aria-hidden="true" />
              )}
              <span className="font-mono text-[11px] font-medium text-slate-300">
                {item.codec}
              </span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
          <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/35 transition-transform duration-150 group-hover:scale-105">
              <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
            </span>
          </div>
          <span className="font-mono tabular-nums absolute bottom-2 right-2.5 text-[11px] font-medium text-white drop-shadow">
            {formatDuration(item.durationSec)}
          </span>
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/15">
              <div
                className="h-full bg-amber-400"
                style={{ width: `${progressPct}%` }}
              />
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
                ? 'border-amber-300 bg-amber-400 text-slate-950'
                : 'border-white/30 bg-black/60 text-transparent'
            }`}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {onToggleFavorite && (
          <button
            type="button"
            onClick={() => onToggleFavorite(item)}
            aria-label={item.isFavorite ? `Remove ${item.title} from Favorites` : `Favorite ${item.title}`}
            aria-pressed={Boolean(item.isFavorite)}
            className={`absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-xl border backdrop-blur-md transition-colors cursor-pointer ${
              item.isFavorite
                ? 'border-amber-400/60 bg-black/65 text-amber-400'
                : 'border-white/15 bg-black/50 text-slate-300 opacity-85 hover:opacity-100 hover:text-amber-300'
            }`}
          >
            <Star
              className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <button
            type="button"
            onClick={handlePrimaryClick}
            className="block w-full text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-amber-300 cursor-pointer"
          >
            {item.title}
          </button>
          <p className="mt-1.5 text-xs text-slate-300 truncate tabular-nums">
            {item.folder} · {formatFileSize(item.sizeBytes)} · {item.resolution}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
            {item.codec}
            {item.audioTracks.length > 1 ? ` · ${item.audioTracks.length} Lang` : ''}
            {bookmarkCount > 0 ? ` · ${bookmarkCount} scenes` : ''}
          </p>
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-1.5 border-t border-white/[0.08] pt-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onEdit(item)}
              aria-label={`Edit or rename ${item.title}`}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/40 hover:text-amber-200 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </button>

            <button
              type="button"
              onClick={() => onToggleVault(item)}
              aria-label={
                item.isPrivate ? `Unhide ${item.title} from Vault` : `Move ${item.title} to Vault`
              }
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.12] cursor-pointer"
            >
              {item.isPrivate ? (
                <>
                  <LockOpen className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  Unhide
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                  Vault
                </>
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {onEnqueueNext && (
              <button
                type="button"
                onClick={() => onEnqueueNext(item)}
                aria-label={`Queue ${item.title} next`}
                title="Queue Next"
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-xl border border-white/12 bg-white/[0.05] px-2 text-slate-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-300 cursor-pointer"
              >
                <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}

            {confirmDelete ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  onDelete(item.id);
                }}
                aria-label={`Confirm delete ${item.title}`}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Confirm
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label={`Delete ${item.title}`}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 px-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
