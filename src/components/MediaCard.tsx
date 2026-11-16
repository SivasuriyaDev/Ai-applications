import React, { useState } from 'react';
import { Film, Lock, LockOpen, Music, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface MediaCardProps {
  item: MediaItem;
  viewMode: 'grid' | 'list';
  onPlay: (item: MediaItem) => void;
  onToggleVault: (item: MediaItem) => void;
}

export function MediaCard({ item, viewMode, onPlay, onToggleVault }: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const progressPct =
    item.durationSec > 0
      ? Math.min(100, Math.round((item.resumeSec / item.durationSec) * 100))
      : 0;

  if (viewMode === 'list') {
    return (
      <article className="group flex items-center gap-4 rounded-xl border border-slate-800/80 bg-[#161A22] p-3 transition-colors hover:border-slate-700 hover:bg-[#1A202B]">
        <button
          type="button"
          onClick={() => onPlay(item)}
          aria-label={`Play ${item.title}`}
          className="relative h-16 w-28 shrink-0 overflow-hidden rounded-lg bg-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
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
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-800 to-slate-900 text-slate-400">
              {item.kind === 'audio' ? <Music className="h-5 w-5" /> : <Film className="h-5 w-5" />}
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
          <span className="font-mono tabular-nums absolute bottom-1 right-1.5 text-[11px] font-medium text-white">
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
            onClick={() => onPlay(item)}
            className="block w-full text-left font-display text-sm font-semibold text-slate-100 truncate hover:text-blue-400 cursor-pointer"
          >
            {item.title}
          </button>
          <p className="mt-1 text-xs text-slate-400 truncate tabular-nums">
            {item.folder} · {formatFileSize(item.sizeBytes)} · {item.resolution} · {item.codec}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={item.isPrivate ? `Remove ${item.title} from Vault` : `Move ${item.title} to Vault`}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-800 px-3 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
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
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Play
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-slate-800/80 bg-[#161A22] transition-colors hover:border-slate-700">
      <button
        type="button"
        onClick={() => onPlay(item)}
        aria-label={`Play ${item.title}`}
        className="relative aspect-video w-full overflow-hidden bg-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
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
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-800 to-slate-950 text-slate-400">
            {item.kind === 'audio' ? <Music className="h-8 w-8" /> : <Film className="h-8 w-8" />}
            <span className="text-xs font-medium text-slate-300">{item.codec}</span>
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
        <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-600/95 text-white shadow-lg">
            <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
          </span>
        </div>
        <span className="font-mono tabular-nums absolute bottom-2 right-2.5 text-xs font-medium text-white">
          {formatDuration(item.durationSec)}
        </span>
        {progressPct > 0 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
            <div className="h-full bg-blue-500" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </button>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          <button
            type="button"
            onClick={() => onPlay(item)}
            className="block w-full text-left font-display text-sm font-semibold text-slate-100 truncate hover:text-blue-400 cursor-pointer"
          >
            {item.title}
          </button>
          <p className="mt-1.5 text-xs text-slate-400 truncate tabular-nums">
            {item.folder} · {formatFileSize(item.sizeBytes)} · {item.resolution}
          </p>
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
          <span className="font-mono text-[11px] text-slate-400">
            {item.codec}
            {item.isNew ? ' · New' : ''}
          </span>
          <button
            type="button"
            onClick={() => onToggleVault(item)}
            aria-label={item.isPrivate ? `Remove ${item.title} from Vault` : `Move ${item.title} to Vault`}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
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
