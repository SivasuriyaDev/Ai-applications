import type { ActiveTab } from '../types/media';

export const TAB_HISTORY_LIMIT = 12;

export function pushTabHistory(history: ActiveTab[], nextTab: ActiveTab): ActiveTab[] {
  if (nextTab === 'folders') {
    return ['folders'];
  }
  const base: ActiveTab[] = history.length > 0 ? history : ['folders'];
  if (base[base.length - 1] === nextTab) {
    return base;
  }
  const next = [...base, nextTab];
  if (next.length > TAB_HISTORY_LIMIT) {
    return ['folders', ...next.slice(next.length - (TAB_HISTORY_LIMIT - 1))];
  }
  return next;
}

export function popTabHistory(
  history: ActiveTab[],
  currentTab: ActiveTab
): { nextTab: ActiveTab; nextHistory: ActiveTab[] } {
  if (currentTab === 'folders') {
    return { nextTab: 'folders', nextHistory: ['folders'] };
  }
  const trimmed =
    history.length > 0 && history[history.length - 1] === currentTab
      ? history.slice(0, -1)
      : history;
  if (trimmed.length === 0) {
    return { nextTab: 'folders', nextHistory: ['folders'] };
  }
  const target = trimmed[trimmed.length - 1] || 'folders';
  return {
    nextTab: target,
    nextHistory: trimmed,
  };
}

export interface MoviesBackStateSnapshot {
  hasSelectedMovie: boolean;
  isSeries: boolean;
  showRawSourcesForSeries: boolean;
  localSearch: string;
  expandedSectionId: string | null;
  categoryFilter: string;
  viewMode: 'rows' | 'grid';
}

export type MoviesBackAction =
  | 'close_raw_sources'
  | 'close_movie_detail'
  | 'clear_search'
  | 'close_expanded_section'
  | 'reset_category_filter'
  | 'reset_view_mode'
  | 'none';

export function resolveMoviesBackStep(state: MoviesBackStateSnapshot): MoviesBackAction {
  if (state.hasSelectedMovie) {
    if (state.isSeries && state.showRawSourcesForSeries) {
      return 'close_raw_sources';
    }
    return 'close_movie_detail';
  }
  if (state.localSearch.trim().length > 0) {
    return 'clear_search';
  }
  if (state.expandedSectionId !== null) {
    return 'close_expanded_section';
  }
  if (state.categoryFilter !== 'all') {
    return 'reset_category_filter';
  }
  if (state.viewMode !== 'rows') {
    return 'reset_view_mode';
  }
  return 'none';
}

export interface LiveTvBackStateSnapshot {
  localSearch: string;
  expandedSectionId: string | null;
  selectedCategory: string;
  languageScope: string;
  qualityFilter: string;
  viewMode: 'rows' | 'grid';
}

export type LiveTvBackAction =
  | 'clear_search'
  | 'close_expanded_section'
  | 'reset_filters'
  | 'reset_view_mode'
  | 'none';

export function resolveLiveTvBackStep(state: LiveTvBackStateSnapshot): LiveTvBackAction {
  if (state.localSearch.trim().length > 0) {
    return 'clear_search';
  }
  if (state.expandedSectionId !== null) {
    return 'close_expanded_section';
  }
  if (
    state.selectedCategory !== 'All' ||
    state.languageScope !== 'all' ||
    state.qualityFilter !== 'all'
  ) {
    return 'reset_filters';
  }
  if (state.viewMode !== 'rows') {
    return 'reset_view_mode';
  }
  return 'none';
}
