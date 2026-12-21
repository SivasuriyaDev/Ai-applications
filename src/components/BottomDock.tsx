import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Clapperboard,
  Disc3,
  Film,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Languages,
  LayoutGrid,
  List,
  ListMusic,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { APP_LANGUAGES, type TranslationStrings } from '../i18n/translations';
import type { ActiveTab, AppLanguage, MediaPlaylist, SortField } from '../types/media';

interface BottomDockProps {
  activeTab: ActiveTab;
  strings: TranslationStrings;
  searchQuery: string;
  sortField: SortField;
  viewMode: 'grid' | 'list';
  language: AppLanguage;
  selectionMode: boolean;
  selectedCount: number;
  canSelectInCurrentView: boolean;
  isVaultUnlocked: boolean;
  vaultItemCount: number;
  hasSavedStorage: boolean;
  isScanning: boolean;
  libraryFilter: 'all' | 'favorites' | string;
  playlists: MediaPlaylist[];
  onSelectTab: (tab: ActiveTab) => void;
  onSearchChange: (q: string) => void;
  onSortChange: (sort: SortField) => void;
  onViewModeChange: (mode: 'grid' | 'list') => void;
  onLanguageChange: (lang: AppLanguage) => void;
  onToggleSelectionMode: () => void;
  onLibraryFilterChange: (filter: 'all' | 'favorites' | string) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onScanStorage: () => void;
  onRescanStorage: () => void;
  onOpenFiles: () => void;
  onOpenStreamDialog: () => void;
  // Batch actions
  onBatchRename: () => void;
  onBatchMoveFolder: () => void;
  onBatchVaultToggle: (moveToVault: boolean) => void;
  onBatchDelete: () => void;
  onBatchSelectAll: () => void;
  onClearSelection: () => void;
  batchIsPrivateContext: boolean;
  // Vault unlocked bottom actions
  onVaultImportFiles: () => void;
  onVaultOpenLibraryPicker: () => void;
  onVaultOpenChangePin: () => void;
  onVaultLock: () => void;
  // Status toast rendered inside bottom stack
  notice?: string | null;
  onDismissNotice?: () => void;
  onOpenAudioStudio?: () => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

const TAB_ACCENTS: Record<
  ActiveTab,
  { activeBg: string; activeText: string; dot: string }
> = {
  folders: {
    activeBg: 'bg-white text-slate-950 shadow-sm',
    activeText: 'text-slate-950',
    dot: 'bg-amber-400',
  },
  music: {
    activeBg: 'bg-emerald-400 text-slate-950 shadow-sm shadow-emerald-400/20',
    activeText: 'text-slate-950',
    dot: 'bg-emerald-400',
  },
  livetv: {
    activeBg: 'bg-cyan-400 text-slate-950 shadow-sm shadow-cyan-400/20',
    activeText: 'text-slate-950',
    dot: 'bg-cyan-400',
  },
  movies: {
    activeBg: 'bg-rose-500 text-white shadow-sm shadow-rose-500/25',
    activeText: 'text-white',
    dot: 'bg-rose-500',
  },
  vault: {
    activeBg: 'bg-rose-500 text-white shadow-sm shadow-rose-500/25',
    activeText: 'text-white',
    dot: 'bg-rose-500',
  },
  settings: {
    activeBg: 'bg-white text-slate-950 shadow-sm',
    activeText: 'text-slate-950',
    dot: 'bg-amber-400',
  },
};

export function BottomDock({
  activeTab,
  strings,
  searchQuery,
  sortField,
  viewMode,
  language,
  selectionMode,
  selectedCount,
  canSelectInCurrentView,
  isVaultUnlocked,
  vaultItemCount,
  hasSavedStorage,
  isScanning,
  libraryFilter,
  playlists,
  onSelectTab,
  onSearchChange,
  onSortChange,
  onViewModeChange,
  onLanguageChange,
  onToggleSelectionMode,
  onLibraryFilterChange,
  onCreatePlaylist,
  onDeletePlaylist,
  onScanStorage,
  onRescanStorage,
  onOpenFiles,
  onOpenStreamDialog,
  onBatchRename,
  onBatchMoveFolder,
  onBatchVaultToggle,
  onBatchDelete,
  onBatchSelectAll,
  onClearSelection,
  batchIsPrivateContext,
  onVaultImportFiles,
  onVaultOpenLibraryPicker,
  onVaultOpenChangePin,
  onVaultLock,
  notice,
  onDismissNotice,
  onOpenAudioStudio,
  registerBackHandler,
}: BottomDockProps) {
  const [drawerOpen, setDrawerOpen] = useState<'none' | 'tools' | 'add'>('none');
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;

  useEffect(() => {
    if (!registerBackHandler) return;
    registerBackHandler(() => {
      if (drawerOpenRef.current !== 'none') {
        setDrawerOpen('none');
        return true;
      }
      return false;
    });
    return () => {
      registerBackHandler(null);
    };
  }, [registerBackHandler]);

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

  const toggleDrawer = (target: 'tools' | 'add') => {
    setDrawerOpen((prev) => (prev === target ? 'none' : target));
  };

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectionMode || libraryFilter !== 'all';

  const handlePlaylistCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName('');
  };

  const hasVisibleMobileBar = true;

  return (
    <>
      {/* Floating Status Toast (top-right on desktop so it never covers Movies/LiveTV content, bottom stack on mobile) */}
      {notice && (
        <div className="pointer-events-none fixed inset-x-2 bottom-24 z-50 flex justify-center sm:inset-x-4 sm:bottom-28 lg:inset-x-auto lg:bottom-auto lg:right-6 lg:top-5">
          <div
            role="status"
            className="pointer-events-auto mx-sheet-enter glass-dock flex max-w-xl items-center gap-3 rounded-full border-amber-400/30 px-4 py-2 text-xs font-medium text-amber-200 shadow-lg"
          >
            <span className="truncate">{notice}</span>
            {onDismissNotice && (
              <button
                type="button"
                onClick={onDismissNotice}
                aria-label="Dismiss notification"
                className="shrink-0 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] text-white hover:bg-white/20 cursor-pointer"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contextual Batch Action Bar (works on both Mobile and Desktop) */}
      {selectionMode && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center px-2 sm:bottom-24 sm:px-4 lg:bottom-5 lg:left-[252px] xl:left-[264px]">
          <div
            role="region"
            aria-label="Batch file actions"
            className="pointer-events-auto mx-sheet-enter glass-dock no-scrollbar flex w-full max-w-4xl flex-nowrap items-center justify-between gap-1.5 overflow-x-auto rounded-2xl px-3 py-2 sm:flex-wrap sm:gap-2 sm:px-4"
          >
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums whitespace-nowrap">
                {selectedCount} selected
              </span>
              <button
                type="button"
                onClick={onBatchSelectAll}
                className="min-h-[34px] rounded-xl border border-white/12 bg-white/5 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 whitespace-nowrap cursor-pointer"
              >
                All
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {selectedCount === 1 && (
                <button
                  type="button"
                  onClick={onBatchRename}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 whitespace-nowrap cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Rename
                </button>
              )}

              {selectedCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={onBatchMoveFolder}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25 whitespace-nowrap cursor-pointer"
                  >
                    <Folder className="h-3.5 w-3.5" aria-hidden="true" />
                    Move
                  </button>

                  <button
                    type="button"
                    onClick={() => onBatchVaultToggle(!batchIsPrivateContext)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 whitespace-nowrap cursor-pointer"
                  >
                    {batchIsPrivateContext ? (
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

                  {confirmBatchDelete ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmBatchDelete(false);
                        onBatchDelete();
                      }}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white shadow-sm shadow-rose-600/30 transition-colors hover:bg-rose-500 whitespace-nowrap cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirm Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmBatchDelete(true)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-2.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setConfirmBatchDelete(false);
                  onClearSelection();
                }}
                aria-label="Exit selection mode"
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/12 bg-white/5 px-2.5 text-xs font-medium text-slate-300 hover:bg-white/10 whitespace-nowrap cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile & Tablet Thumb Bottom Navigation Stack (hidden on lg+ Desktop which uses DesktopSidebar) */}
      {hasVisibleMobileBar && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4 sm:pb-4 lg:hidden">
          <div className="pointer-events-auto w-full max-w-4xl space-y-2">
            {/* Contextual Vault Bottom Controls */}
            {activeTab === 'vault' && isVaultUnlocked && !selectionMode && (
              <div
                role="region"
                aria-label="Vault bottom controls"
                className="mx-sheet-enter glass-dock no-scrollbar flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto rounded-2xl px-2.5 py-1.5 sm:px-4 sm:py-2"
              >
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onVaultImportFiles}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-rose-600 px-2.5 text-[11px] font-semibold text-white shadow-sm shadow-rose-600/25 transition-all hover:bg-rose-500 whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="sm:hidden">Import</span>
                    <span className="hidden sm:inline">Import to Vault</span>
                  </button>
                  <button
                    type="button"
                    onClick={onVaultOpenLibraryPicker}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-100 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                  >
                    <Clapperboard className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span className="sm:hidden">Library</span>
                    <span className="hidden sm:inline">Add from Library</span>
                  </button>
                  {vaultItemCount > 0 && (
                    <button
                      type="button"
                      onClick={onToggleSelectionMode}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                    >
                      <CheckSquare className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                      Select
                    </button>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onVaultOpenChangePin}
                    aria-label="Change PIN"
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                  >
                    <span className="sm:hidden">PIN</span>
                    <span className="hidden sm:inline">Change PIN</span>
                  </button>
                  <button
                    type="button"
                    onClick={onVaultLock}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/18 px-2.5 text-[11px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/30 whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Lock
                  </button>
                </div>
              </div>
            )}

            {/* Expandable Bottom Tools, Collections & Filter Sheet */}
            {drawerOpen === 'tools' && (
              <div
                role="dialog"
                aria-label="Search, sort, playlists, view and language options"
                className="mx-sheet-enter glass-dock max-h-[65vh] overflow-y-auto rounded-3xl p-4 sm:p-5"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold uppercase tracking-widest text-amber-300">
                    Library Controls &amp; Playlists
                  </span>
                  <div className="flex items-center gap-2">
                    {onOpenAudioStudio && (
                      <button
                        type="button"
                        onClick={() => {
                          setDrawerOpen('none');
                          onOpenAudioStudio();
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        Audio DSP Studio
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDrawerOpen('none')}
                      aria-label="Close library controls"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-12">
                  <div className="relative md:col-span-5">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-amber-400"
                      aria-hidden="true"
                    />
                    <label htmlFor="bottom-media-search" className="sr-only">
                      Search media library
                    </label>
                    <input
                      id="bottom-media-search"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => onSearchChange(e.target.value)}
                      placeholder={strings.searchPlaceholder}
                      className="glass-input h-10 w-full rounded-xl pl-9 pr-3 text-sm text-white placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 md:col-span-4">
                    <div>
                      <label htmlFor="bottom-sort-select" className="sr-only">
                        Sort media
                      </label>
                      <select
                        id="bottom-sort-select"
                        value={sortField}
                        onChange={(e) => onSortChange(e.target.value as SortField)}
                        className="glass-input h-10 w-full rounded-xl px-3 text-xs font-medium text-slate-100 focus:outline-none"
                      >
                        <option value="date" className="bg-[#0B0D13]">Sort: Recent</option>
                        <option value="title" className="bg-[#0B0D13]">Sort: Name</option>
                        <option value="duration" className="bg-[#0B0D13]">Sort: Length</option>
                        <option value="size" className="bg-[#0B0D13]">Sort: Size</option>
                      </select>
                    </div>

                    <div className="relative flex items-center">
                      <Languages
                        className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-cyan-400"
                        aria-hidden="true"
                      />
                      <label htmlFor="bottom-lang-select" className="sr-only">
                        App Language
                      </label>
                      <select
                        id="bottom-lang-select"
                        value={language}
                        onChange={(e) => onLanguageChange(e.target.value as AppLanguage)}
                        className="glass-input h-10 w-full rounded-xl pl-8 pr-2 text-xs font-medium text-slate-100 focus:outline-none"
                      >
                        {APP_LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code} className="bg-[#0B0D13]">
                            {lang.nativeLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 md:col-span-3 md:justify-end">
                    {canSelectInCurrentView && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleSelectionMode();
                          setDrawerOpen('none');
                        }}
                        aria-pressed={selectionMode}
                        className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer md:flex-none ${
                          selectionMode
                            ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                            : 'border-white/12 bg-white/[0.05] text-slate-200 hover:bg-white/[0.1]'
                        }`}
                      >
                        <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        Select
                      </button>
                    )}

                    <div className="flex items-center rounded-xl border border-white/12 bg-black/40 p-0.5">
                      <button
                        type="button"
                        onClick={() => onViewModeChange('grid')}
                        aria-label="Grid view"
                        aria-pressed={viewMode === 'grid'}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                          viewMode === 'grid'
                            ? 'bg-white text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewModeChange('list')}
                        aria-label="List view"
                        aria-pressed={viewMode === 'list'}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                          viewMode === 'list'
                            ? 'bg-white text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        <List className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Collections & Custom Playlists Row */}
                <div className="mt-3.5 space-y-2.5 border-t border-white/[0.08] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onLibraryFilterChange('all')}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        libraryFilter === 'all'
                          ? 'border-white bg-white text-slate-950'
                          : 'border-white/12 bg-white/[0.04] text-slate-300 hover:text-white'
                      }`}
                    >
                      All Media
                    </button>
                    <button
                      type="button"
                      onClick={() => onLibraryFilterChange('favorites')}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        libraryFilter === 'favorites'
                          ? 'border-amber-400 bg-amber-400 text-slate-950'
                          : 'border-white/12 bg-white/[0.04] text-slate-300 hover:text-amber-300'
                      }`}
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden="true" />
                      Favorites
                    </button>

                    {playlists.map((pl) => {
                      const active = libraryFilter === pl.id;
                      return (
                        <div key={pl.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => onLibraryFilterChange(pl.id)}
                            className={`inline-flex h-8 items-center gap-1.5 rounded-l-full border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                                : 'border-white/12 bg-white/[0.04] text-slate-300 hover:text-white'
                            }`}
                          >
                            <ListMusic className="h-3 w-3" aria-hidden="true" />
                            {pl.name} ({pl.itemIds.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeletePlaylist(pl.id)}
                            aria-label={`Delete playlist ${pl.name}`}
                            className="inline-flex h-8 items-center justify-center rounded-r-full border border-l-0 border-white/12 bg-white/[0.04] px-2 text-slate-400 hover:text-rose-300 cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <form onSubmit={handlePlaylistCreateSubmit} className="flex gap-2">
                    <label htmlFor="new-playlist-input" className="sr-only">
                      Create playlist
                    </label>
                    <input
                      id="new-playlist-input"
                      type="text"
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      placeholder="New playlist name (e.g. Weekend Watch)..."
                      className="glass-input h-9 flex-1 rounded-xl px-3 text-xs text-white placeholder:text-slate-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-9 items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Create Playlist
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* Expandable Bottom Add / Import / Storage Sheet */}
            {drawerOpen === 'add' && (
              <div
                role="dialog"
                aria-label="Import media and scan storage"
                className="mx-sheet-enter glass-dock rounded-3xl p-4 sm:p-5"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-display text-xs font-bold uppercase tracking-widest text-amber-300">
                    Import &amp; Storage
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen('none')}
                    aria-label="Close import menu"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen('none');
                      onScanStorage();
                    }}
                    disabled={isScanning}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-white px-3.5 text-xs font-bold text-slate-950 shadow-md transition-all hover:bg-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    <FolderSearch className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {strings.scanFolderCta}
                  </button>

                  {hasSavedStorage && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen('none');
                        onRescanStorage();
                      }}
                      disabled={isScanning}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-4 w-4 shrink-0 ${isScanning ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      {strings.rescanStorageBtn}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen('none');
                      onOpenFiles();
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-3.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
                    {strings.openFileBtn}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen('none');
                      onOpenStreamDialog();
                    }}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 whitespace-nowrap cursor-pointer"
                  >
                    <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {strings.streamUrlBtn}
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Floating Obsidian Capsule Dock */}
            <nav
              aria-label="Bottom navigation dock"
              className="glass-dock flex items-center justify-between gap-1 rounded-[22px] px-1.5 py-1.5 sm:gap-2 sm:rounded-full sm:px-2.5 sm:py-1.5"
            >
              {/* 6 Primary Tabs */}
              <div className="grid flex-1 grid-cols-6 gap-0.5 sm:gap-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  const accent = TAB_ACCENTS[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        setDrawerOpen('none');
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      aria-label={item.label}
                      className={`relative flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-2xl px-0.5 py-1 text-[9px] leading-none font-semibold tracking-tight transition-all duration-150 cursor-pointer active:scale-95 sm:flex-row sm:gap-1.5 sm:rounded-full sm:px-3 sm:text-xs sm:tracking-normal ${
                        isActive
                          ? `${accent.activeBg} ${accent.activeText}`
                          : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
                      <span className="whitespace-nowrap">{item.label}</span>
                      {item.id === 'vault' && vaultItemCount > 0 && (
                        <span className="hidden font-mono text-[10px] opacity-75 tabular-nums lg:inline">
                          ({vaultItemCount})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Dock Utility Triggers (Tools + Add) */}
              <div className="flex shrink-0 items-center gap-1 border-l border-white/10 pl-1.5 sm:gap-1.5 sm:pl-2">
                <button
                  type="button"
                  onClick={() => toggleDrawer('tools')}
                  aria-label="Search, sort, playlists and display controls"
                  aria-expanded={drawerOpen === 'tools'}
                  className={`relative flex min-h-[44px] min-w-[40px] items-center justify-center gap-1.5 rounded-2xl border px-2 text-xs font-semibold transition-all duration-150 cursor-pointer sm:rounded-full sm:px-3 ${
                    drawerOpen === 'tools' || hasActiveFilters
                      ? 'border-amber-400/50 bg-amber-500/18 text-amber-200'
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden md:inline whitespace-nowrap">Tools</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDrawer('add')}
                  aria-label="Add media, scan storage or open stream URL"
                  aria-expanded={drawerOpen === 'add'}
                  className={`flex min-h-[44px] min-w-[42px] items-center justify-center gap-1.5 rounded-2xl px-2.5 text-xs font-bold shadow-md transition-all duration-150 active:scale-95 cursor-pointer sm:rounded-full sm:px-4 ${
                    drawerOpen === 'add'
                      ? 'bg-rose-500 text-white shadow-rose-500/25'
                      : 'bg-amber-400 text-slate-950 shadow-amber-500/20 hover:bg-amber-300'
                  }`}
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline whitespace-nowrap">Add</span>
                </button>
              </div>
            </nav>
          </div>
        </div>
      )}
    </>
  );
}
