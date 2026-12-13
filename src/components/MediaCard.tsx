import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  Disc3,
  Eye,
  EyeOff,
  Info,
  ListPlus,
  Lock,
  LockOpen,
  MoreVertical,
  Pencil,
  Play,
  Star,
  Trash2,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { buildGeneratedTrackArtworkDataUrl } from '../utils/audioMetadata';
import { resolveMusicTrackDisplay } from '../utils/musicStage';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface MediaCardProps {
  item: MediaItem;
  viewMode: 'grid' | 'list';
  selectionMode?: boolean;
  isSelected?: boolean;
  isHiddenFromMusic?: boolean;
  onToggleSelect?: (item: MediaItem) => void;
  onPlay: (item: MediaItem) => void;
  onToggleVault: (item: MediaItem) => void;
  onToggleFavorite?: (item: MediaItem) => void;
  onEnqueueNext?: (item: MediaItem) => void;
  onToggleHideAudio?: (item: MediaItem) => void;
  onShowInfo?: (item: MediaItem) => void;
  onEdit: (item: MediaItem) => void;
  onDelete: (itemId: string) => void;
}

export const MediaCard = React.memo(function MediaCard({
  item,
  viewMode,
  selectionMode = false,
  isSelected = false,
  isHiddenFromMusic = false,
  onToggleSelect,
  onPlay,
  onToggleVault,
  onToggleFavorite,
  onEnqueueNext,
  onToggleHideAudio,
  onShowInfo,
  onEdit,
  onDelete,
}: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [item.thumbnailUrl]);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const didLongPressRef = useRef(false);

  const progressPct =
    item.durationSec > 0
      ? Math.min(100, Math.round((item.resumeSec / item.durationSec) * 100))
      : 0;

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  useEffect(() => {
    return () => clearLongPressTimer();
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      setConfirmDelete(false);
      return;
    }
    const handleOutside = (event: PointerEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  const handleCardPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (menuOpen) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Ignore if pressing directly on a button inside actions
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-menu-trigger="true"]')) return;

    didLongPressRef.current = false;
    longPressOriginRef.current = { x: e.clientX, y: e.clientY };
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      didLongPressRef.current = true;
      longPressTimerRef.current = null;
      onEdit(item);
    }, 480);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const origin = longPressOriginRef.current;
    if (!origin) return;
    if (Math.abs(e.clientX - origin.x) > 8 || Math.abs(e.clientY - origin.y) > 8) {
      clearLongPressTimer();
    }
  };

  const handleCardPointerUpOrCancel = () => {
    clearLongPressTimer();
  };

  const handleCardContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    clearLongPressTimer();
    setMenuOpen(true);
  };

  const handlePrimaryClick = () => {
    if (didLongPressRef.current) {
      didLongPressRef.current = false;
      return;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    if (selectionMode && onToggleSelect) {
      onToggleSelect(item);
    } else {
      onPlay(item);
    }
  };

  const isAudio = item.kind === 'audio';
  const audioDisplay = isAudio ? resolveMusicTrackDisplay(item) : null;
  const displayTitle = audioDisplay ? audioDisplay.title : item.title;
  const displayArtist = audioDisplay?.artist || item.artist;
  const effectiveThumbnailUrl =
    item.thumbnailUrl ||
    (isAudio
      ? buildGeneratedTrackArtworkDataUrl(
          displayTitle,
          displayArtist,
          item.id || `${item.folder}/${item.filename}`
        )
      : undefined);
  const bookmarkCount = item.bookmarks?.length ?? 0;

  const renderOverflowMenu = () => {
    if (!menuOpen) return null;
    return (
      <div
        role="menu"
        aria-label={`Actions for ${item.title}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className="mx-sheet-enter absolute right-0 top-11 z-40 w-56 overflow-hidden rounded-2xl border border-white/15 bg-[#121622]/98 p-1.5 shadow-2xl backdrop-blur-xl"
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onPlay(item);
          }}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-white transition-colors hover:bg-white/[0.08] cursor-pointer"
        >
          <Play className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          {item.resumeSec > 0 ? 'Resume Playback' : 'Play'}
        </button>

        {onEnqueueNext && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onEnqueueNext(item);
            }}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            <ListPlus className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
            Play Next (Queue)
          </button>
        )}

        {onToggleFavorite && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onToggleFavorite(item);
            }}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            <Star
              className={`h-3.5 w-3.5 ${
                item.isFavorite ? 'fill-amber-400 text-amber-400' : 'text-amber-400'
              }`}
              aria-hidden="true"
            />
            {item.isFavorite ? 'Remove Favorite' : 'Add to Favorites'}
          </button>
        )}

        {onShowInfo && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onShowInfo(item);
            }}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            <Info className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            Media Info &amp; Specs
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onEdit(item);
          }}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
        >
          <Pencil className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
          Edit / Rename / Move
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setMenuOpen(false);
            onToggleVault(item);
          }}
          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
        >
          {item.isPrivate ? (
            <>
              <LockOpen className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Unhide from Vault
            </>
          ) : (
            <>
              <Lock className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
              Move to Vault
            </>
          )}
        </button>

        {isAudio && onToggleHideAudio && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onToggleHideAudio(item);
            }}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] cursor-pointer"
          >
            {isHiddenFromMusic ? (
              <>
                <Eye className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Show in Music
              </>
            ) : (
              <>
                <EyeOff className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                Hide from Music
              </>
            )}
          </button>
        )}

        <div className="my-1 border-t border-white/10" />

        {confirmDelete ? (
          <div className="flex items-center gap-1 p-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setConfirmDelete(false);
                onDelete(item.id);
              }}
              className="flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-rose-600 px-2 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Confirm Delete
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="min-h-[34px] rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs text-slate-300 hover:bg-white/10 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            role="menuitem"
            onClick={() => setConfirmDelete(true)}
            className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/15 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete File
          </button>
        )}
      </div>
    );
  };

  if (viewMode === 'list') {
    return (
      <article
        onPointerDown={handleCardPointerDown}
        onPointerMove={handleCardPointerMove}
        onPointerUp={handleCardPointerUpOrCancel}
        onPointerCancel={handleCardPointerUpOrCancel}
        onContextMenu={handleCardContextMenu}
        className={`glass-card group relative flex items-center justify-between gap-3 rounded-2xl p-3.5 transition-[transform,border-color] duration-150 ${
          menuOpen ? 'z-30' : ''
        } ${
          isSelected
            ? 'border-amber-400/75 bg-amber-500/10'
            : 'hover:-translate-y-0.5 hover:border-amber-400/35'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          {selectionMode && (
            <button
              type="button"
              onClick={() => onToggleSelect?.(item)}
              aria-label={`Select ${displayTitle}`}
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
            aria-label={`Play ${displayTitle}`}
            className={`mx-keep-dark relative shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0B0D13] cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 ${
              isAudio ? 'h-16 w-16' : 'h-16 w-24 sm:w-28'
            }`}
          >
            {effectiveThumbnailUrl && !imgFailed ? (
              <img
                src={effectiveThumbnailUrl}
                alt={displayTitle}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#161D2C] to-[#0B0D13]">
                {isAudio ? (
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/12 text-emerald-300 shadow-inner">
                    <Disc3 className="h-5 w-5" aria-hidden="true" />
                  </span>
                ) : (
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-500/12 text-amber-300 shadow-inner">
                    <Clapperboard className="h-5 w-5" aria-hidden="true" />
                  </span>
                )}
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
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
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrimaryClick}
                className="min-w-0 flex-1 text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-amber-300 cursor-pointer"
              >
                {displayTitle}
              </button>
              {item.isFavorite && (
                <Star
                  className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400"
                  aria-label="Favorite"
                />
              )}
            </div>
            <p className="mt-1 text-xs text-slate-300 truncate tabular-nums">
              {isAudio
                ? `${displayArtist || audioDisplay?.subtitle || item.folder} · ${formatFileSize(item.sizeBytes)} · ${item.codec}`
                : `${item.folder} · ${formatFileSize(item.sizeBytes)} · ${item.codec}`}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
              {isAudio
                ? `${item.album ? `${item.album} · ` : item.folder ? `${item.folder} · ` : ''}${item.filename || item.resolution}`
                : `${item.resolution} · ${item.audioTracks.length} ${
                    item.audioTracks.length === 1 ? 'track' : 'tracks'
                  }`}
              {bookmarkCount > 0 ? ` · ${bookmarkCount} scenes` : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleFavorite && (
            <button
              type="button"
              data-menu-trigger="true"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(item);
              }}
              aria-label={item.isFavorite ? `Remove ${item.title} from favorites` : `Favorite ${item.title}`}
              aria-pressed={Boolean(item.isFavorite)}
              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                item.isFavorite
                  ? 'border-amber-400/40 bg-amber-500/12 text-amber-400'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-amber-400/40 hover:text-amber-300'
              }`}
            >
              <Star
                className={`h-4 w-4 ${item.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          <div ref={menuContainerRef} className="relative shrink-0">
            <button
              type="button"
              data-menu-trigger="true"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((prev) => !prev);
              }}
              aria-label={`More options for ${item.title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-amber-400/45 hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
            {renderOverflowMenu()}
          </div>
        </div>
      </article>
    );
  }

  return (
    <article
      onPointerDown={handleCardPointerDown}
      onPointerMove={handleCardPointerMove}
      onPointerUp={handleCardPointerUpOrCancel}
      onPointerCancel={handleCardPointerUpOrCancel}
      onContextMenu={handleCardContextMenu}
      className={`glass-card group relative flex flex-col rounded-2xl transition-[transform,border-color] duration-150 ${
        menuOpen ? 'z-30' : ''
      } ${
        isSelected
          ? 'border-amber-400/75 bg-amber-500/10'
          : 'hover:-translate-y-0.5 hover:border-amber-400/35'
      }`}
    >
      <div className="mx-keep-dark relative overflow-hidden rounded-t-2xl">
        <button
          type="button"
          onClick={handlePrimaryClick}
          aria-label={`Play ${displayTitle}`}
          className="relative block aspect-video w-full overflow-hidden bg-[#0B0D13] cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          {effectiveThumbnailUrl && !imgFailed ? (
            <img
              src={effectiveThumbnailUrl}
              alt={displayTitle}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#171E2E] via-[#101420] to-[#090B10]">
              {isAudio ? (
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/35 bg-emerald-500/14 text-emerald-300 shadow-lg shadow-emerald-950/50">
                  <Disc3 className="h-6 w-6" aria-hidden="true" />
                </span>
              ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-500/14 text-amber-300 shadow-lg shadow-amber-950/50">
                  <Clapperboard className="h-6 w-6" aria-hidden="true" />
                </span>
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
            aria-label={`Select ${displayTitle}`}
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

        {item.isFavorite && (
          <span
            aria-label="Favorited"
            className="pointer-events-none absolute left-2.5 bottom-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-amber-400 backdrop-blur-sm"
          >
            <Star className="h-3 w-3 fill-amber-400" aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="flex flex-1 items-start justify-between gap-2 p-3.5">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={handlePrimaryClick}
            className="block w-full text-left font-display text-sm font-semibold text-white truncate transition-colors hover:text-amber-300 cursor-pointer"
          >
            {displayTitle}
          </button>
          <p className="mt-1 text-xs text-slate-300 truncate tabular-nums">
            {isAudio
              ? `${displayArtist || audioDisplay?.subtitle || item.folder} · ${formatFileSize(item.sizeBytes)}`
              : `${item.folder} · ${formatFileSize(item.sizeBytes)} · ${item.resolution}`}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400 truncate">
            {item.codec}
            {isAudio && item.album ? ` · ${item.album}` : ''}
            {!isAudio && item.audioTracks.length > 1 ? ` · ${item.audioTracks.length} Lang` : ''}
            {bookmarkCount > 0 ? ` · ${bookmarkCount} scenes` : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onToggleFavorite && (
            <button
              type="button"
              data-menu-trigger="true"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(item);
              }}
              aria-label={item.isFavorite ? `Remove ${item.title} from favorites` : `Favorite ${item.title}`}
              aria-pressed={Boolean(item.isFavorite)}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                item.isFavorite
                  ? 'border-amber-400/40 bg-amber-500/12 text-amber-400'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-amber-400/40 hover:text-amber-300'
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}

          <div ref={menuContainerRef} className="relative shrink-0">
            <button
              type="button"
              data-menu-trigger="true"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((prev) => !prev);
              }}
              aria-label={`More options for ${item.title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-amber-400/45 hover:bg-white/[0.1] hover:text-white cursor-pointer"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>
            {renderOverflowMenu()}
          </div>
        </div>
      </div>
    </article>
  );
});
