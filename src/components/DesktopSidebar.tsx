import React, { useState } from 'react';
import {
  CheckSquare,
  Clapperboard,
  Disc3,
  Film,
  FolderOpen,
  FolderSearch,
  Globe,
  Languages,
  Lock,
  LockOpen,
  ListMusic,
  Play,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Star,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { APP_LANGUAGES, type TranslationStrings } from '../i18n/translations';
import type {
  ActiveTab,
  AppLanguage,
  MediaItem,
  MediaPlaylist,
} from '../types/media';
import type { SmartLibraryFilter } from '../utils/cinemaStudio';
import { computeResumePercent } from '../utils/playerState';
import { formatDuration } from '../utils/subtitles';

interface DesktopSidebarProps {
  activeTab: ActiveTab;
  strings: TranslationStrings;
  language: AppLanguage;
  isVaultUnlocked: boolean;
  vaultItemCount: number;
  hasSavedStorage: boolean;
  connectedFolderName: string | null;
  isScanning: boolean;
  canSelectInCurrentView: boolean;
  selectionMode: boolean;
  selectedCount: number;
  libraryFilter: SmartLibraryFilter;
  playlists: MediaPlaylist[];
  resumeItem: MediaItem | null;
  onSelectTab: (tab: ActiveTab) => void;
  onLanguageChange: (lang: AppLanguage) => void;
  onScanStorage: () => void;
  onRescanStorage: () => void;
  onOpenFiles: () => void;
  onOpenStreamDialog: () => void;
  onOpenAudioStudio: () => void;
  onToggleSelectionMode: () => void;
  onLibraryFilterChange: (filter: SmartLibraryFilter) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onPlayResumeItem: (item: MediaItem) => void;
}

const DESKTOP_TAB_STYLES: Record<
  ActiveTab,
  { activeRow: string; dot: string; iconActive: string }
> = {
  folders: {
    activeRow: 'border border-white/12 bg-white/[0.08] text-white shadow-sm',
    dot: 'bg-amber-400',
    iconActive: 'text-amber-400',
  },
  music: {
    activeRow: 'border border-emerald-400/25 bg-emerald-500/[0.12] text-white shadow-sm',
    dot: 'bg-emerald-400',
    iconActive: 'text-emerald-400',
  },
  livetv: {
    activeRow: 'border border-cyan-400/25 bg-cyan-500/[0.12] text-white shadow-sm',
    dot: 'bg-cyan-400',
    iconActive: 'text-cyan-400',
  },
  movies: {
    activeRow: 'border border-rose-500/30 bg-rose-500/[0.14] text-white shadow-sm',
    dot: 'bg-rose-500',
    iconActive: 'text-rose-400',
  },
  vault: {
    activeRow: 'border border-rose-500/30 bg-rose-500/[0.14] text-white shadow-sm',
    dot: 'bg-rose-500',
    iconActive: 'text-rose-400',
  },
  settings: {
    activeRow: 'border border-white/12 bg-white/[0.08] text-white shadow-sm',
    dot: 'bg-amber-400',
    iconActive: 'text-amber-400',
  },
};

export function DesktopSidebar({
  activeTab,
  strings,
  language,
  isVaultUnlocked,
  vaultItemCount,
  hasSavedStorage,
  connectedFolderName,
  isScanning,
  canSelectInCurrentView,
  selectionMode,
  selectedCount,
  libraryFilter,
  playlists,
  resumeItem,
  onSelectTab,
  onLanguageChange,
  onScanStorage,
  onRescanStorage,
  onOpenFiles,
  onOpenStreamDialog,
  onOpenAudioStudio,
  onToggleSelectionMode,
  onLibraryFilterChange,
  onCreatePlaylist,
  onDeletePlaylist,
  onPlayResumeItem,
}: DesktopSidebarProps) {
  const [newPlaylistName, setNewPlaylistName] = useState('');

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'folders', label: strings.navFolders, icon: FolderOpen },
    { id: 'music', label: strings.navMusic, icon: Disc3 },
    { id: 'livetv', label: strings.navLiveTv, icon: Tv },
    { id: 'movies', label: strings.navMovies, icon: Film },
    {
      id: 'vault',
      label: strings.navVault,
      icon: isVaultUnlocked ? LockOpen : Lock,
    },
    { id: 'settings', label: strings.navSettings, icon: Settings },
  ];

  const handleCreatePlaylistSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
  };

  const showLibraryPlaylists = activeTab === 'folders' || activeTab === 'music';
  const isResumeAudio = resumeItem?.kind === 'audio';
  const resumePct = resumeItem
    ? computeResumePercent(resumeItem.resumeSec, resumeItem.durationSec)
    : 0;

  return (
    <aside
      aria-label="Desktop workspace sidebar"
      className="hidden lg:flex lg:w-[252px] xl:w-[264px] lg:shrink-0 lg:flex-col lg:justify-between lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto border-r border-white/[0.07] bg-[#07090E] px-3.5 py-5"
    >
      <div className="space-y-6">
        {/* Clean Brand Wordmark */}
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/35 bg-gradient-to-br from-rose-500/25 via-amber-500/15 to-black text-white shadow-lg shadow-rose-950/30">
              <Play className="ml-0.5 h-4 w-4 fill-amber-400 text-amber-400" aria-hidden="true" />
            </div>
            <div>
              <div className="font-display text-base font-extrabold tracking-tight text-white">
                MX Studio
              </div>
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">
                Cinema &amp; Hi-Fi OTT
              </div>
            </div>
          </div>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Desktop navigation" className="space-y-1">
          <div className="px-2 pb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
            Browse &amp; Streams
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const style = DESKTOP_TAB_STYLES[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative flex h-10 w-full items-center justify-between rounded-xl px-3 text-left text-[13px] font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? style.activeRow
                    : 'border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-colors ${
                      isActive
                        ? style.iconActive
                        : 'text-slate-400 group-hover:text-slate-200'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {item.id === 'vault' && vaultItemCount > 0 && (
                    <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                      {vaultItemCount}
                    </span>
                  )}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Direct Sources & Tools (replaces hunting inside mobile Add/Tools sheets) */}
        <div className="space-y-1 border-t border-white/[0.06] pt-4">
          <div className="px-2 pb-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
            Media Sources
          </div>
          <button
            type="button"
            onClick={onScanStorage}
            disabled={isScanning}
            className="flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <FolderSearch className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="truncate">{strings.scanFolderCta}</span>
          </button>

          {hasSavedStorage && (
            <button
              type="button"
              onClick={onRescanStorage}
              disabled={isScanning}
              title={connectedFolderName ? `Rescan ${connectedFolderName}` : undefined}
              className="flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/10 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${isScanning ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="truncate">
                {connectedFolderName ? `Rescan · ${connectedFolderName}` : strings.rescanStorageBtn}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFiles}
            className="flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white cursor-pointer"
          >
            <Upload className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
            <span className="truncate">{strings.openFileBtn}</span>
          </button>

          <button
            type="button"
            onClick={onOpenStreamDialog}
            className="flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] hover:text-white cursor-pointer"
          >
            <Globe className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span className="truncate">{strings.streamUrlBtn}</span>
          </button>

          <button
            type="button"
            onClick={onOpenAudioStudio}
            className="flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/10 cursor-pointer"
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
            <span className="truncate">Audio DSP Studio</span>
          </button>

          {canSelectInCurrentView && (
            <button
              type="button"
              onClick={onToggleSelectionMode}
              aria-pressed={selectionMode}
              className={`flex h-9 w-full items-center justify-between rounded-xl px-3 text-left text-xs font-semibold transition-colors cursor-pointer ${
                selectionMode
                  ? 'bg-amber-500/15 text-amber-200'
                  : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <CheckSquare className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{selectionMode ? 'Exit Selection' : 'Select Files'}</span>
              </span>
              {selectionMode && selectedCount > 0 && (
                <span className="font-mono text-[10px] text-amber-300 tabular-nums">
                  {selectedCount}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Desktop Playlists Management (for Folders & Music tabs) */}
        {showLibraryPlaylists && (
          <div className="space-y-2 border-t border-white/[0.06] pt-4">
            <div className="px-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
              Playlists
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onLibraryFilterChange('favorites')}
                className={`flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                  libraryFilter === 'favorites'
                    ? 'bg-amber-400/15 text-amber-200'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <Star
                  className={`h-3.5 w-3.5 shrink-0 ${
                    libraryFilter === 'favorites' ? 'fill-amber-400 text-amber-400' : 'text-amber-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">Favorites</span>
              </button>

              {playlists.map((pl) => {
                const active = libraryFilter === pl.id;
                return (
                  <div
                    key={pl.id}
                    className={`group flex h-8 items-center justify-between gap-1 rounded-lg px-2.5 transition-colors ${
                      active
                        ? 'bg-cyan-500/15 text-cyan-200'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onLibraryFilterChange(active ? 'all' : pl.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium cursor-pointer"
                    >
                      <ListMusic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{pl.name}</span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {pl.itemIds.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeletePlaylist(pl.id)}
                        aria-label={`Delete playlist ${pl.name}`}
                        className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-slate-400 hover:text-rose-300 transition-opacity cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleCreatePlaylistSubmit} className="flex gap-1.5 pt-1">
              <label htmlFor="desktop-new-playlist" className="sr-only">
                New playlist name
              </label>
              <input
                id="desktop-new-playlist"
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="+ New playlist..."
                className="h-8 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#0B0D13] px-2.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
              />
              {newPlaylistName.trim() && (
                <button
                  type="submit"
                  aria-label="Create playlist"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-400 text-slate-950 hover:bg-cyan-300 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </form>
          </div>
        )}
      </div>

      {/* Sidebar Footer: Quick Resume + Compact Language */}
      <div className="mt-6 space-y-3 border-t border-white/[0.07] pt-4">
        {resumeItem && (
          <button
            type="button"
            data-testid="desktop-sidebar-resume-btn"
            onClick={() => onPlayResumeItem(resumeItem)}
            className="group flex w-full items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0D1017] p-2.5 text-left transition-colors hover:border-amber-400/40 hover:bg-[#121621] cursor-pointer"
          >
            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-[#050608]">
              {resumeItem.thumbnailUrl ? (
                <img
                  src={resumeItem.thumbnailUrl}
                  alt=""
                  className="h-full w-full object-cover opacity-80"
                />
              ) : isResumeAudio ? (
                <Disc3 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <Clapperboard className="h-4 w-4 text-amber-400" aria-hidden="true" />
              )}
              <span
                className={`absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-hover:opacity-100 ${
                  isResumeAudio ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div
                className={`font-mono text-[9.5px] font-bold uppercase tracking-wider ${
                  isResumeAudio ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {isResumeAudio ? 'Resume Track' : 'Quick Resume'}
              </div>
              <div className="truncate text-xs font-semibold text-white group-hover:text-amber-200">
                {resumeItem.title}
              </div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400 tabular-nums">
                {resumeItem.resumeSec > 0
                  ? `${formatDuration(resumeItem.resumeSec)} · ${resumePct}%`
                  : `${resumeItem.codec} · Ready`}
              </div>
            </div>
          </button>
        )}

        <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0B0D13] px-2.5 py-1.5">
          <Languages className="h-3.5 w-3.5 shrink-0 text-cyan-400" aria-hidden="true" />
          <label htmlFor="desktop-lang-select" className="sr-only">
            App Language
          </label>
          <select
            id="desktop-lang-select"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value as AppLanguage)}
            className="w-full bg-transparent text-xs font-medium text-slate-200 focus:outline-none cursor-pointer"
          >
            {APP_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code} className="bg-[#0B0D13]">
                {lang.nativeLabel}
              </option>
            ))}
          </select>
        </div>
      </div>
    </aside>
  );
}
