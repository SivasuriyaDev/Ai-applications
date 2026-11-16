import React, { useState } from 'react';
import {
  Check,
  Download,
  Film,
  Folder,
  FolderOpen,
  FolderSearch,
  Globe,
  Languages,
  LayoutGrid,
  List,
  Lock,
  LockOpen,
  Music,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
  CheckSquare,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { APP_LANGUAGES, type TranslationStrings } from '../i18n/translations';
import type { ActiveTab, AppLanguage, SortField } from '../types/media';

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
  onSelectTab: (tab: ActiveTab) => void;
  onSearchChange: (q: string) => void;
  onSortChange: (sort: SortField) => void;
  onViewModeChange: (mode: 'grid' | 'list') => void;
  onLanguageChange: (lang: AppLanguage) => void;
  onToggleSelectionMode: () => void;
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
}

const TAB_ACCENTS: Record<
  ActiveTab,
  { activeBg: string; activeText: string; glow: string }
> = {
  folders: {
    activeBg: 'from-cyan-500/30 to-blue-500/25 border-cyan-400/45',
    activeText: 'text-cyan-300',
    glow: 'bg-cyan-400',
  },
  videos: {
    activeBg: 'from-violet-500/30 to-fuchsia-500/25 border-violet-400/45',
    activeText: 'text-violet-300',
    glow: 'bg-violet-400',
  },
  music: {
    activeBg: 'from-emerald-500/30 to-teal-500/25 border-emerald-400/45',
    activeText: 'text-emerald-300',
    glow: 'bg-emerald-400',
  },
  downloader: {
    activeBg: 'from-amber-500/30 to-rose-500/25 border-amber-400/45',
    activeText: 'text-amber-300',
    glow: 'bg-amber-400',
  },
  vault: {
    activeBg: 'from-rose-500/30 to-pink-500/25 border-rose-400/45',
    activeText: 'text-rose-300',
    glow: 'bg-rose-400',
  },
  settings: {
    activeBg: 'from-sky-500/30 to-indigo-500/25 border-sky-400/45',
    activeText: 'text-sky-300',
    glow: 'bg-sky-400',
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
  onSelectTab,
  onSearchChange,
  onSortChange,
  onViewModeChange,
  onLanguageChange,
  onToggleSelectionMode,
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
}: BottomDockProps) {
  const [drawerOpen, setDrawerOpen] = useState<'none' | 'tools' | 'add'>('none');
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'folders', label: strings.navFolders, icon: FolderOpen },
    { id: 'videos', label: strings.navVideos, icon: Film },
    { id: 'music', label: strings.navMusic, icon: Music },
    { id: 'downloader', label: strings.navDownloader, icon: Download },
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

  const hasActiveFilters = searchQuery.trim().length > 0 || selectionMode;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center px-2 pb-2 sm:px-4 sm:pb-4">
      <div className="pointer-events-auto w-full max-w-6xl space-y-2">
        {/* Bottom-Floating Status Toast (stacked cleanly above bars, zero overlap) */}
        {notice && (
          <div className="flex justify-center">
            <div
              role="status"
              className="mx-sheet-enter glass-dock flex max-w-xl items-center gap-3 rounded-2xl border-cyan-400/40 px-3.5 py-2 text-xs font-medium text-cyan-200 shadow-lg"
            >
              <span className="truncate">{notice}</span>
              {onDismissNotice && (
                <button
                  type="button"
                  onClick={onDismissNotice}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-lg border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] text-white hover:bg-white/20 cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}

        {/* Contextual Bottom Batch Action Bar when items are selected */}
        {selectionMode && (
          <div
            role="region"
            aria-label="Batch file actions"
            className="mx-sheet-enter glass-dock no-scrollbar flex flex-nowrap items-center justify-between gap-1.5 overflow-x-auto rounded-2xl px-2.5 py-1.5 sm:flex-wrap sm:gap-2 sm:px-4 sm:py-2.5"
          >
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-xs font-semibold text-cyan-300 tabular-nums whitespace-nowrap">
                {selectedCount} selected
              </span>
              <button
                type="button"
                onClick={onBatchSelectAll}
                className="min-h-[34px] rounded-xl border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 whitespace-nowrap cursor-pointer"
              >
                All
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {selectedCount === 1 && (
                <button
                  type="button"
                  onClick={onBatchRename}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25 whitespace-nowrap cursor-pointer"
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
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/15 px-2.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25 whitespace-nowrap cursor-pointer"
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
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-2.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 whitespace-nowrap cursor-pointer"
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
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-slate-300 hover:bg-white/10 whitespace-nowrap cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Contextual Vault Bottom Controls (single compact row on mobile, <=15% sticky height) */}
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
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-fuchsia-600 px-2.5 text-[11px] font-semibold text-white shadow-sm shadow-rose-600/25 transition-all hover:brightness-110 whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">Import</span>
                <span className="hidden sm:inline">Import to Vault</span>
              </button>
              <button
                type="button"
                onClick={onVaultOpenLibraryPicker}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.08] px-2.5 text-[11px] font-medium text-slate-100 transition-colors hover:bg-white/[0.15] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
              >
                <Film className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                <span className="sm:hidden">Library</span>
                <span className="hidden sm:inline">Add from Library</span>
              </button>
              {vaultItemCount > 0 && (
                <button
                  type="button"
                  onClick={onToggleSelectionMode}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
                >
                  <CheckSquare className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                  Select
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onVaultOpenChangePin}
                aria-label="Change PIN"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
              >
                <span className="sm:hidden">PIN</span>
                <span className="hidden sm:inline">Change PIN</span>
              </button>
              <button
                type="button"
                onClick={onVaultLock}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/20 px-2.5 text-[11px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/30 whitespace-nowrap cursor-pointer sm:min-h-[36px] sm:px-3 sm:text-xs"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Lock
              </button>
            </div>
          </div>
        )}

        {/* Expandable Bottom Tools & Filter Glass Sheet */}
        {drawerOpen === 'tools' && (
          <div
            role="dialog"
            aria-label="Search, sort, view and language options"
            className="mx-sheet-enter glass-dock rounded-2xl p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-xs font-semibold uppercase tracking-wider text-cyan-300">
                Library Controls
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen('none')}
                aria-label="Close library controls"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-12">
              <div className="relative md:col-span-5">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-300"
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
                    <option value="date" className="bg-slate-900">Sort: Recent</option>
                    <option value="title" className="bg-slate-900">Sort: Name</option>
                    <option value="duration" className="bg-slate-900">Sort: Length</option>
                    <option value="size" className="bg-slate-900">Sort: Size</option>
                  </select>
                </div>

                <div className="relative flex items-center">
                  <Languages
                    className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-violet-300"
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
                      <option key={lang.code} value={lang.code} className="bg-slate-900">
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
                        ? 'border-cyan-400/60 bg-cyan-500/25 text-cyan-200'
                        : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    Select
                  </button>
                )}

                <div className="flex items-center rounded-xl border border-white/15 bg-black/30 p-0.5">
                  <button
                    type="button"
                    onClick={() => onViewModeChange('grid')}
                    aria-label="Grid view"
                    aria-pressed={viewMode === 'grid'}
                    className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'grid'
                        ? 'bg-gradient-to-br from-cyan-500 to-blue-600 text-white'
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
                        ? 'bg-gradient-to-br from-cyan-500 to-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <List className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Expandable Bottom Add / Import / Storage Sheet */}
        {drawerOpen === 'add' && (
          <div
            role="dialog"
            aria-label="Import media and scan storage"
            className="mx-sheet-enter glass-dock rounded-2xl p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-xs font-semibold uppercase tracking-wider text-fuchsia-300">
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
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3.5 text-xs font-semibold text-white shadow-md shadow-cyan-500/20 transition-all hover:brightness-110 whitespace-nowrap cursor-pointer"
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
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-violet-400/35 bg-violet-500/15 px-3.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25 whitespace-nowrap cursor-pointer"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                {strings.openFileBtn}
              </button>

              <button
                type="button"
                onClick={() => {
                  setDrawerOpen('none');
                  onOpenStreamDialog();
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 whitespace-nowrap cursor-pointer"
              >
                <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                {strings.streamUrlBtn}
              </button>
            </div>
          </div>
        )}

        {/* Main Colorful Glass Bottom Navigation & Quick Action Dock */}
        <nav
          aria-label="Bottom navigation dock"
          className="glass-dock flex items-center justify-between gap-1 rounded-2xl px-1 py-1 sm:gap-2 sm:rounded-3xl sm:px-3 sm:py-2"
        >
          {/* 6 Primary Colorful Tabs */}
          <div className="grid flex-1 grid-cols-6 gap-0.5 sm:gap-1.5">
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
                  className={`relative flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 py-1 text-[9px] leading-none font-semibold tracking-tight transition-all duration-150 cursor-pointer active:scale-95 sm:flex-row sm:gap-2 sm:rounded-2xl sm:px-2.5 sm:text-xs sm:tracking-normal ${
                    isActive
                      ? `bg-gradient-to-br ${accent.activeBg} ${accent.activeText} shadow-sm`
                      : 'border-transparent text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
                  <span className="whitespace-nowrap">{item.label}</span>
                  {item.id === 'vault' && vaultItemCount > 0 && (
                    <span className="hidden font-mono text-[10px] opacity-80 tabular-nums lg:inline">
                      ({vaultItemCount})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Bottom Dock Action Triggers (Tools/Search + Add/Scan) */}
          <div className="flex shrink-0 items-center gap-1 border-l border-white/15 pl-1 sm:gap-1.5 sm:pl-2">
            <button
              type="button"
              onClick={() => toggleDrawer('tools')}
              aria-label="Search, sort and display controls"
              aria-expanded={drawerOpen === 'tools'}
              className={`relative flex min-h-[42px] min-w-[40px] items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition-all duration-150 cursor-pointer sm:min-h-[44px] sm:min-w-[44px] sm:rounded-2xl sm:px-3 ${
                drawerOpen === 'tools' || hasActiveFilters
                  ? 'border-cyan-400/50 bg-gradient-to-br from-cyan-500/25 to-blue-500/25 text-cyan-200'
                  : 'border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12] hover:text-white'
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
              className={`flex min-h-[42px] min-w-[40px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold text-white shadow-md transition-all duration-150 hover:brightness-110 active:scale-95 cursor-pointer sm:min-h-[44px] sm:min-w-[44px] sm:rounded-2xl sm:px-3.5 ${
                drawerOpen === 'add'
                  ? 'bg-gradient-to-r from-fuchsia-500 to-rose-500 shadow-fuchsia-500/30'
                  : 'bg-gradient-to-r from-cyan-500 via-blue-500 to-violet-600 shadow-blue-600/25'
              }`}
            >
              <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline whitespace-nowrap">Add</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}
