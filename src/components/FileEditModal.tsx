import React, { useState } from 'react';
import {
  Check,
  Film,
  Folder,
  Lock,
  LockOpen,
  Music,
  Pencil,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { formatDuration, formatFileSize } from '../utils/subtitles';

interface FileEditModalProps {
  item: MediaItem;
  existingFolders: string[];
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
  onRename: (itemId: string, newTitle: string) => void;
  onMoveFolder: (itemId: string, newFolder: string) => void;
  onToggleVault: (item: MediaItem) => void;
  onDelete: (itemId: string) => void;
}

export function FileEditModal({
  item,
  existingFolders,
  onClose,
  onPlay,
  onRename,
  onMoveFolder,
  onToggleVault,
  onDelete,
}: FileEditModalProps) {
  const [titleInput, setTitleInput] = useState(item.title);
  const [folderInput, setFolderInput] = useState(item.folder);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = titleInput.trim();
    const trimmedFolder = folderInput.trim();
    if (!trimmedTitle) {
      setErrorMsg('File name cannot be empty.');
      return;
    }
    if (!trimmedFolder) {
      setErrorMsg('Folder name cannot be empty.');
      return;
    }
    if (trimmedTitle !== item.title) {
      onRename(item.id, trimmedTitle);
    }
    if (trimmedFolder !== item.folder) {
      onMoveFolder(item.id, trimmedFolder);
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.title}`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="mx-sheet-enter glass-dock w-full max-w-md rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-cyan-500/25 via-blue-500/20 to-violet-500/25 text-cyan-200">
              {item.kind === 'audio' ? (
                <Music className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Film className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-white truncate">
                Edit File
              </h2>
              <p className="mt-0.5 text-xs text-slate-300 truncate tabular-nums">
                {item.codec} · {formatFileSize(item.sizeBytes)} · {formatDuration(item.durationSec)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close file editor"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="edit-file-title"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-200"
            >
              <Pencil className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              Rename File
            </label>
            <input
              id="edit-file-title"
              type="text"
              value={titleInput}
              onChange={(e) => {
                setErrorMsg(null);
                setTitleInput(e.target.value);
              }}
              placeholder="Enter new file name"
              className="glass-input mt-1.5 h-11 w-full rounded-xl px-3.5 text-sm text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="edit-file-folder"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-200"
            >
              <Folder className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
              Folder
            </label>
            <input
              id="edit-file-folder"
              type="text"
              value={folderInput}
              onChange={(e) => {
                setErrorMsg(null);
                setFolderInput(e.target.value);
              }}
              placeholder="Folder name"
              className="glass-input mt-1.5 h-11 w-full rounded-xl px-3.5 text-sm text-white placeholder:text-slate-400 focus:outline-none"
            />
            {existingFolders.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {existingFolders.slice(0, 6).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFolderInput(f)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                      folderInput === f
                        ? 'border-violet-400/60 bg-violet-500/25 text-violet-200'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-rose-300" role="alert">
              {errorMsg}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-xs font-semibold text-white shadow-md shadow-blue-600/25 transition-all hover:brightness-110 cursor-pointer"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              Save Changes
            </button>
            <button
              type="button"
              onClick={() => {
                onPlay(item);
                onClose();
              }}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-4 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              Play
            </button>
          </div>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={() => {
              onToggleVault(item);
              onClose();
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 cursor-pointer"
          >
            {item.isPrivate ? (
              <>
                <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Unhide from Vault
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Move to Vault
              </>
            )}
          </button>

          {confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onDelete(item.id);
                  onClose();
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-rose-600/30 hover:bg-rose-500 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-3 text-xs text-slate-300 hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete File
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
