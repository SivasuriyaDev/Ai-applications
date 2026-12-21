import assert from 'node:assert/strict';
import test from 'node:test';
import {
  popTabHistory,
  pushTabHistory,
  resolveLiveTvBackStep,
  resolveMoviesBackStep,
} from './appBackNavigation.ts';

test('pushTabHistory resets to folders when returning home and avoids consecutive duplicates', () => {
  let stack = pushTabHistory(['folders'], 'movies');
  assert.deepEqual(stack, ['folders', 'movies']);

  stack = pushTabHistory(stack, 'movies');
  assert.deepEqual(stack, ['folders', 'movies']);

  stack = pushTabHistory(stack, 'settings');
  assert.deepEqual(stack, ['folders', 'movies', 'settings']);

  stack = pushTabHistory(stack, 'folders');
  assert.deepEqual(stack, ['folders']);
});

test('popTabHistory steps backward through non-home tabs before landing on home', () => {
  const firstPop = popTabHistory(['folders', 'music', 'movies'], 'movies');
  assert.equal(firstPop.nextTab, 'music');
  assert.deepEqual(firstPop.nextHistory, ['folders', 'music']);

  const secondPop = popTabHistory(firstPop.nextHistory, 'music');
  assert.equal(secondPop.nextTab, 'folders');
  assert.deepEqual(secondPop.nextHistory, ['folders']);
});

test('resolveMoviesBackStep unwinds every movie sub-page layer one step at a time', () => {
  // Deepest: Web series raw sources -> episodes view inside detail page
  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: true,
      isSeries: true,
      showRawSourcesForSeries: true,
      localSearch: 'leo',
      expandedSectionId: 'tmv_tamil',
      categoryFilter: 'action',
      viewMode: 'grid',
    }),
    'close_raw_sources'
  );

  // Detail page -> preserves expanded category/search underneath
  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: true,
      isSeries: true,
      showRawSourcesForSeries: false,
      localSearch: 'leo',
      expandedSectionId: 'tmv_tamil',
      categoryFilter: 'action',
      viewMode: 'grid',
    }),
    'close_movie_detail'
  );

  // Search -> Expanded Category -> Category Filter -> Grid Mode -> None
  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: false,
      isSeries: false,
      showRawSourcesForSeries: false,
      localSearch: 'leo',
      expandedSectionId: 'tmv_tamil',
      categoryFilter: 'action',
      viewMode: 'grid',
    }),
    'clear_search'
  );

  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: false,
      isSeries: false,
      showRawSourcesForSeries: false,
      localSearch: '',
      expandedSectionId: 'tmv_tamil',
      categoryFilter: 'action',
      viewMode: 'grid',
    }),
    'close_expanded_section'
  );

  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: false,
      isSeries: false,
      showRawSourcesForSeries: false,
      localSearch: '',
      expandedSectionId: null,
      categoryFilter: 'action',
      viewMode: 'grid',
    }),
    'reset_category_filter'
  );

  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: false,
      isSeries: false,
      showRawSourcesForSeries: false,
      localSearch: '',
      expandedSectionId: null,
      categoryFilter: 'all',
      viewMode: 'grid',
    }),
    'reset_view_mode'
  );

  assert.equal(
    resolveMoviesBackStep({
      hasSelectedMovie: false,
      isSeries: false,
      showRawSourcesForSeries: false,
      localSearch: '',
      expandedSectionId: null,
      categoryFilter: 'all',
      viewMode: 'rows',
    }),
    'none'
  );
});

test('resolveLiveTvBackStep unwinds Live TV sub-views one step at a time', () => {
  assert.equal(
    resolveLiveTvBackStep({
      localSearch: 'sun',
      expandedSectionId: 'news',
      selectedCategory: 'News',
      languageScope: 'tamil',
      qualityFilter: 'hd',
      viewMode: 'grid',
    }),
    'clear_search'
  );
  assert.equal(
    resolveLiveTvBackStep({
      localSearch: '',
      expandedSectionId: 'news',
      selectedCategory: 'News',
      languageScope: 'tamil',
      qualityFilter: 'hd',
      viewMode: 'grid',
    }),
    'close_expanded_section'
  );
  assert.equal(
    resolveLiveTvBackStep({
      localSearch: '',
      expandedSectionId: null,
      selectedCategory: 'News',
      languageScope: 'all',
      qualityFilter: 'all',
      viewMode: 'grid',
    }),
    'reset_filters'
  );
  assert.equal(
    resolveLiveTvBackStep({
      localSearch: '',
      expandedSectionId: null,
      selectedCategory: 'All',
      languageScope: 'all',
      qualityFilter: 'all',
      viewMode: 'grid',
    }),
    'reset_view_mode'
  );
  assert.equal(
    resolveLiveTvBackStep({
      localSearch: '',
      expandedSectionId: null,
      selectedCategory: 'All',
      languageScope: 'all',
      qualityFilter: 'all',
      viewMode: 'rows',
    }),
    'none'
  );
});
