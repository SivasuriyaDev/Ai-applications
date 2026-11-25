import React, { useEffect, useRef } from 'react';
import {
  LayoutGrid,
  List,
  ListMusic,
  Moon,
  Search,
  SlidersHorizontal,
  Star,
  Sun,
  X,
} from 'lucide-react';
import type { AppTheme, MediaPlaylist, SortField } from '../types/media';
import type { LibraryOverviewStats, SmartLibraryFilter } from '../utils/cinemaStudio';

interface QuickCommandBarProps {
  searchQuery: string;
  searchPlaceholder: string;
  sortField: SortField;
  viewMode: 'grid' | 'list';
  theme: AppTheme;
  libraryFilter: SmartLibraryFilter;
  playlists: MediaPlaylist[];
  stats: LibraryOverviewStats;
  showMediaTypeFilters?: boolean;
  onSearchChange: (q: string) => void;
  onSortChange: (sort: SortField) => void;
  onViewModeChange: (mode: 'grid' | 'list') => void;
  onThemeChange: (theme: AppTheme) => void;
  onFilterChange: (filter: SmartLibraryFilter) => void;
  onOpenAudioStudio: () => void;
}

export function QuickCommandBar({
  searchQuery,
  searchPlaceholder,
  sortField,
  viewMode,
  theme,
  libraryFilter,
  playlists,
  stats,
  showMediaTypeFilters = true,
  onSearchChange,
  onSortChange,
  onViewModeChange,
  onThemeChange,
  onFilterChange,
  onOpenAudioStudio,
}: QuickCommandBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Instant keyboard search trigger: '/' or Ctrl+K / Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (!inField && e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const smartTabs: { id: SmartLibraryFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: stats.totalItems },
    ...(showMediaTypeFilters
      ? [
          { id: 'videos' as const, label: 'Videos', count: stats.videoCount },
          { id: 'in-progress' as const, label: 'In Progress', count: stats.inProgressCount },
          { id: 'unwatched' as const, label: 'Unwatched', count: stats.unwatchedCount },
        ]
      : []),
    { id: 'favorites', label: 'Favorites', count: stats.favoriteCount },
  ];

  return (
    <section
      aria-label="Library search and quick filters"
      className="mb-6 space-y-3"
    >
      {/* Top Workspace Control Row */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        {/* Instant Search Field */}
        <div className="relative flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-amber-400"
            aria-hidden="true"
          />
          <label htmlFor="workspace-quick-search" className="sr-only">
            Search library
          </label>
          <input
            ref={inputRef}
            id="workspace-quick-search"
            data-testid="workspace-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="glass-input h-11 w-full rounded-xl pl-10 pr-16 text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 font-mono text-[10px] text-slate-400 sm:inline">
              /
            </kbd>
          )}
        </div>

        {/* Right Utility Controls: Sort, View Switch, DSP Studio, Theme */}
        <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
          <div className="min-w-0 flex-1 sm:w-[134px] sm:flex-none">
            <label htmlFor="workspace-sort-select" className="sr-only">
              Sort library
            </label>
            <select
              id="workspace-sort-select"
              value={sortField}
              onChange={(e) => onSortChange(e.target.value as SortField)}
              className="glass-input h-10 w-full rounded-xl px-2.5 text-xs font-medium text-slate-100 focus:outline-none sm:px-3"
            >
              <option value="date" className="bg-[#0B0D13]">
                Sort: Recent
              </option>
              <option value="title" className="bg-[#0B0D13]">
                Sort: Name
              </option>
              <option value="duration" className="bg-[#0B0D13]">
                Sort: Length
              </option>
              <option value="size" className="bg-[#0B0D13]">
                Sort: Size
              </option>
            </select>
          </div>

          <div
            role="group"
            aria-label="Layout view mode"
            className="flex shrink-0 items-center rounded-xl border border-white/10 bg-white/[0.04] p-0.5"
          >
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              aria-label="Grid layout"
              aria-pressed={viewMode === 'grid'}
              className={`flex h-9 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer sm:w-9 ${
                viewMode === 'grid'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('list')}
              aria-label="List layout"
              aria-pressed={viewMode === 'list'}
              className={`flex h-9 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer sm:w-9 ${
                viewMode === 'list'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <List className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            data-testid="workspace-dsp-studio-btn"
            onClick={onOpenAudioStudio}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/12 px-2.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/22 whitespace-nowrap cursor-pointer sm:px-3"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">DSP</span>
            <span className="hidden sm:inline">DSP Studio</span>
          </button>

          <button
            type="button"
            data-testid="workspace-theme-toggle"
            onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} theme`}
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-amber-300 transition-colors hover:border-amber-400/40 hover:bg-white/[0.09] cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Interactive Smart Filter Segmented Strip */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {smartTabs.map((tab) => {
          const active = libraryFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`smart-filter-${tab.id}`}
              onClick={() => onFilterChange(tab.id)}
              aria-pressed={active}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                active
                  ? 'border-amber-400/60 bg-amber-400 text-slate-950'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {tab.id === 'favorites' && (
                <Star
                  className={`h-3.5 w-3.5 ${
                    active ? 'fill-slate-950 text-slate-950' : 'fill-amber-400/80 text-amber-400'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>{tab.label}</span>
              <span className={`font-mono text-[10px] ${active ? 'text-slate-900/75' : 'text-slate-400'}`}>
                {tab.count}
              </span>
            </button>
          );
        })}

        {playlists.map((pl) => {
          const active = libraryFilter === pl.id;
          return (
            <button
              key={pl.id}
              type="button"
              onClick={() => onFilterChange(pl.id)}
              aria-pressed={active}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                active
                  ? 'border-cyan-400/60 bg-cyan-400 text-slate-950'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{pl.name}</span>
              <span className={`font-mono text-[10px] ${active ? 'text-slate-900/75' : 'text-slate-400'}`}>
                {pl.itemIds.length}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
