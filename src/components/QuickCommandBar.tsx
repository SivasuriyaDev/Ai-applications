import React, { useEffect, useRef } from 'react';
import {
  LayoutGrid,
  List,
  ListMusic,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import type { MediaPlaylist, SortField } from '../types/media';
import type { LibraryOverviewStats, SmartLibraryFilter } from '../utils/cinemaStudio';

interface QuickCommandBarProps {
  searchQuery: string;
  searchPlaceholder: string;
  sortField: SortField;
  viewMode: 'grid' | 'list';
  libraryFilter: SmartLibraryFilter;
  playlists: MediaPlaylist[];
  stats: LibraryOverviewStats;
  showMediaTypeFilters?: boolean;
  onSearchChange: (q: string) => void;
  onSortChange: (sort: SortField) => void;
  onViewModeChange: (mode: 'grid' | 'list') => void;
  onFilterChange: (filter: SmartLibraryFilter) => void;
  onOpenAudioStudio: () => void;
}

export function QuickCommandBar({
  searchQuery,
  searchPlaceholder,
  sortField,
  viewMode,
  libraryFilter,
  playlists,
  stats,
  showMediaTypeFilters = true,
  onSearchChange,
  onSortChange,
  onViewModeChange,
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
      className="mb-7 space-y-3.5"
    >
      {/* Top Studio Command Row */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        {/* Instant Search Capsule */}
        <div className="relative flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400"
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
            className="h-11 w-full rounded-2xl border border-white/[0.08] bg-[#0B0D13] pl-10 pr-16 text-sm text-white placeholder:text-slate-500 transition-colors focus:border-amber-400/60 focus:bg-[#0E1118] focus:outline-none"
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
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline">
              ⌘K
            </kbd>
          )}
        </div>

        {/* Right Utility Controls: Sort, View Switch, DSP Studio */}
        <div className="flex flex-nowrap items-center gap-2">
          <div className="min-w-0 flex-1 sm:w-[140px] sm:flex-none">
            <label htmlFor="workspace-sort-select" className="sr-only">
              Sort library
            </label>
            <select
              id="workspace-sort-select"
              value={sortField}
              onChange={(e) => onSortChange(e.target.value as SortField)}
              className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#0B0D13] px-3 text-xs font-medium text-slate-200 transition-colors focus:border-amber-400/60 focus:outline-none"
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
            className="flex shrink-0 items-center rounded-xl border border-white/[0.08] bg-[#0B0D13] p-0.5"
          >
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              aria-label="Grid layout"
              aria-pressed={viewMode === 'grid'}
              className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-white text-slate-950 shadow-sm'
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
              className={`flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-slate-950 shadow-sm'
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
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-200 transition-colors hover:border-cyan-400/50 hover:bg-cyan-500/20 whitespace-nowrap cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sm:hidden">DSP</span>
            <span className="hidden sm:inline">DSP Studio</span>
          </button>
        </div>
      </div>

      {/* Clean Segmented Filter Strip */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible">
        {smartTabs.map((tab) => {
          const active = libraryFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`smart-filter-${tab.id}`}
              onClick={() => onFilterChange(tab.id)}
              aria-pressed={active}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                active
                  ? 'border-white bg-white text-slate-950 shadow-sm'
                  : 'border-white/[0.08] bg-[#0B0D13] text-slate-300 hover:border-white/20 hover:text-white'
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
              <span className={`font-mono text-[10px] ${active ? 'text-slate-600' : 'text-slate-500'}`}>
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
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                active
                  ? 'border-amber-400 bg-amber-400 text-slate-950'
                  : 'border-white/[0.08] bg-[#0B0D13] text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{pl.name}</span>
              <span className={`font-mono text-[10px] ${active ? 'text-slate-900/75' : 'text-slate-500'}`}>
                {pl.itemIds.length}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
