import React, { useState } from 'react';
import {
  Check,
  Film,
  Lock,
  LockOpen,
  Music,
  Pencil,
  Play,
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
  const fallbackGradient = isAudio
    ? 'from-emerald-500/30 via-teal-500/20 to-cyan-600/25'
    : 'from-violet-500/30 via-blue-500/20 to-cyan-500/25';

  if (viewMode === 'list') {
    return (
      <article
        className={`glass-card group flex flex-col gap-3 rounded-2xl p-3 transition-all duration-150 sm:flex-row sm:items-center sm:gap-4 ${
          isSelected
            ? 'border-cyan-400/70 bg-cyan-500/15'
            : 'hover:border-white/25 hover:bg-white/[0.09]'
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
                  ? 'border-cyan-400 bg-gradient-to-br from-cyan-500 to-blue-600 text-white'
                  : 'border-white/20 bg-black/40 text-transparent'
              }`}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={handlePrimaryClick}
            aria-label={`Play ${item.title}`}
            className="relative h-16 w-26 shrink-0 overflow-hidden rounded-xl bg-black/40 cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-400 sm:w-28"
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
              <div
                className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${fallbackGradient}`}
              >
                {isAudio ? (
                  <Music className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                ) : (
                  <Film className="h-5 w-5 text-cyan-300" aria-hidden="true" />
                )}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
            <span className="font-mono tabular-nums absolute bottom-1 right-1.5 text-[10px] font-medium text-white">
              {formatDuration(item.durationSec)}
            </span>
            {progressPct > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/20">
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-400"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={handlePrimaryClick}
              className="block w-full text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-cyan-300 cursor-pointer"
            >
              {item.title}
            </button>
            <p className="mt-1 text-xs text-slate-300 truncate tabular-nums">
              {item.folder} · {formatFileSize(item.sizeBytes)} · {item.codec}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400 truncate">
              {item.resolution} · {item.audioTracks.length}{' '}
              {item.audioTracks.length === 1 ? 'audio track' : 'audio tracks'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 border-t border-white/10 pt-2.5 sm:border-t-0 sm:pt-0">
          <button
            type="button"
            onClick={() => onEdit(item)}
            aria-label={`Edit or rename ${item.title}`}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Rename
          </button>

          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={
              item.isPrivate ? `Unhide ${item.title} from Vault` : `Move ${item.title} to Vault`
            }
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.14] cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                Unhide
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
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
              className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Delete ${item.title}`}
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-rose-400/25 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onPlay(item)}
            aria-label={`Play ${item.title}`}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-blue-600/25 transition-all hover:brightness-110 cursor-pointer"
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
          ? 'border-cyan-400/75 bg-cyan-500/15'
          : 'hover:border-white/25 hover:bg-white/[0.08]'
      }`}
    >
      <div className="relative">
        <button
          type="button"
          onClick={handlePrimaryClick}
          aria-label={`Play ${item.title}`}
          className="relative block aspect-video w-full overflow-hidden bg-black/40 cursor-pointer focus-visible:outline-2 focus-visible:outline-cyan-400"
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
            <div
              className={`flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br ${fallbackGradient}`}
            >
              {isAudio ? (
                <Music className="h-8 w-8 text-emerald-300" aria-hidden="true" />
              ) : (
                <Film className="h-8 w-8 text-cyan-300" aria-hidden="true" />
              )}
              <span className="font-mono text-[11px] font-medium text-slate-200">
                {item.codec}
              </span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
          <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-r from-cyan-500 to-violet-600 text-white shadow-lg shadow-cyan-500/35 transition-transform duration-150 group-hover:scale-105">
              <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
            </span>
          </div>
          <span className="font-mono tabular-nums absolute bottom-2 right-2.5 text-[11px] font-medium text-white drop-shadow">
            {formatDuration(item.durationSec)}
          </span>
          {progressPct > 0 && (
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 via-blue-500 to-fuchsia-500"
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
                ? 'border-cyan-300 bg-gradient-to-br from-cyan-500 to-blue-600 text-white'
                : 'border-white/30 bg-black/55 text-transparent'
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
            className="block w-full text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-cyan-300 cursor-pointer"
          >
            {item.title}
          </button>
          <p className="mt-1.5 text-xs text-slate-300 truncate tabular-nums">
            {item.folder} · {formatFileSize(item.sizeBytes)} · {item.resolution}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
            {item.codec}
            {item.audioTracks.length > 1 ? ` · ${item.audioTracks.length} Lang` : ''}
            {item.isNew ? ' · New' : ''}
          </p>
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-1.5 border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={() => onEdit(item)}
            aria-label={`Edit or rename ${item.title}`}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-2.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 cursor-pointer"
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
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.14] cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                Unhide
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 text-rose-300" aria-hidden="true" />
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
              className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-xl border border-rose-400/25 bg-rose-500/10 px-2 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
