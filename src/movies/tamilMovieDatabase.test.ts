import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampMovieYear,
  compactRecordToCatalogItem,
  ensureDatabaseInitialized,
  filterMasterDatabaseRecords,
  getDatabaseGenreSections,
  getDatabaseStats,
  getHeroBanners,
  getMasterRecordById,
  getStructuredDatabaseHomeSections,
  ingestLiveCatalogItems,
  isValidImdbId,
  normalizeGenreTags,
  queryMasterDatabase,
  sanitizeDbImageUrl,
  searchMasterDatabase,
} from './tamilMovieDatabase.ts';

test('clampMovieYear enforces strict 1980-2026 year bounds', () => {
  assert.equal(clampMovieYear(1979), null);
  assert.equal(clampMovieYear(1980), 1980);
  assert.equal(clampMovieYear('2004'), 2004);
  assert.equal(clampMovieYear('Released 2026-03-10'), 2026);
  assert.equal(clampMovieYear(2027), null);
  assert.equal(clampMovieYear('invalid'), null);
});

test('isValidImdbId accepts standard tt IDs and rejects malformed values', () => {
  assert.equal(isValidImdbId('tt9179430'), true);
  assert.equal(isValidImdbId('tt0101649'), true);
  assert.equal(isValidImdbId('tmv:12345'), false);
  assert.equal(isValidImdbId(''), false);
});

test('ensureDatabaseInitialized loads 5000+ 1980-2026 titles across all 4 categories and all 5 decades', () => {
  ensureDatabaseInitialized();
  const stats = getDatabaseStats();
  assert.equal(stats.yearMin, 1980);
  assert.equal(stats.yearMax, 2026);
  assert.ok(stats.total >= 5000, `Expected >= 5000 titles, got ${stats.total}`);
  assert.ok(stats.tamilMovies >= 4000, `Expected >= 4000 Tamil movies, got ${stats.tamilMovies}`);
  assert.ok(stats.tamilSeries >= 200, `Expected >= 200 Tamil series, got ${stats.tamilSeries}`);
  assert.ok(stats.dubbedMovies >= 350, `Expected >= 350 Dubbed movies, got ${stats.dubbedMovies}`);
  assert.ok(stats.dubbedSeries >= 100, `Expected >= 100 Dubbed series, got ${stats.dubbedSeries}`);
  assert.ok((stats.byDecade['1980s'] || 0) > 100);
  assert.ok((stats.byDecade['1990s'] || 0) > 100);
  assert.ok((stats.byDecade['2000s'] || 0) > 100);
  assert.ok((stats.byDecade['2010s'] || 0) > 100);
  assert.ok((stats.byDecade['2020s'] || 0) > 100);
});

test('normalizeGenreTags normalizes raw genre descriptors cleanly', () => {
  assert.deepEqual(normalizeGenreTags(['Martial Arts', 'Action Thriller', 'Science Fiction', 'Rom-Com']), [
    'Action',
    'Thriller',
    'Sci-Fi',
    'Comedy',
  ]);
  assert.deepEqual(normalizeGenreTags(['Children', 'Animated']), ['Family', 'Animation']);
});

test('getDatabaseGenreSections builds normalized genre carousels across 5000+ DB titles', () => {
  const sections = getDatabaseGenreSections();
  const ids = new Set(sections.map((s) => s.id));
  assert.ok(ids.has('genre_action'));
  assert.ok(ids.has('genre_thriller'));
  assert.ok(ids.has('genre_drama'));
  assert.ok(ids.has('genre_comedy'));
  assert.ok(ids.has('genre_romance'));
  assert.ok(ids.has('genre_scifi'));
  assert.ok(ids.has('genre_horror'));
  for (const s of sections) {
    assert.ok(s.movies.length > 0, `Expected movies in ${s.id}`);
  }
});

test('filterMasterDatabaseRecords scans across all 5000+ titles', () => {
  const marvel = filterMasterDatabaseRecords((r) => /avengers|spider[-\s]?man/i.test(r.n), 50);
  assert.ok(marvel.length > 0);
});

test('queryMasterDatabase filters accurately by category, decade, year range, and pagination', () => {
  const res90s = queryMasterDatabase({
    category: 'tamil_movie',
    decade: '1990s',
    page: 1,
    limit: 20,
  });
  assert.ok(res90s.items.length === 20);
  assert.ok(res90s.total > 100);
  assert.equal(res90s.hasMore, true);
  for (const item of res90s.items) {
    const yr = Number(item.releaseYear);
    assert.ok(yr >= 1990 && yr <= 1999, `Unexpected year ${yr} in 1990s filter`);
    assert.equal(item.contentCategory, 'tamil_movie');
    assert.ok(item.imdbId?.startsWith('tt'));
    assert.ok(item.imdbUrl?.startsWith('https://www.imdb.com/title/tt'));
  }

  const resDubSeries = queryMasterDatabase({
    category: 'dubbed_series',
    limit: 24,
  });
  assert.ok(resDubSeries.items.length > 0);
  for (const item of resDubSeries.items) {
    assert.equal(item.contentCategory, 'dubbed_series');
    assert.equal(item.isSeries, true);
    assert.equal(item.isDubbed, true);
  }
});

test('getHeroBanners provides widescreen banners and IMDb links per category', () => {
  const banners = getHeroBanners(10, 'tamil_movie');
  assert.equal(banners.length, 10);
  for (const b of banners) {
    assert.ok(b.imdbId?.startsWith('tt'));
    assert.ok(b.imdbUrl?.includes(b.imdbId!));
    assert.ok(b.backgroundUrl || b.posterUrl);
  }
});

test('searchMasterDatabase matches iconic Tamil classics by title, punctuation-free query, and IMDb ID', () => {
  const byTitle = searchMasterDatabase('Vikram', 20);
  assert.ok(byTitle.length > 0);
  assert.ok(byTitle.some((m) => m.name.toLowerCase().includes('vikram')));

  const baasha = searchMasterDatabase('Baasha', 20);
  assert.ok(baasha.length > 0);

  const spiderNoHyphen = searchMasterDatabase('Spider Man', 20);
  assert.ok(spiderNoHyphen.length > 0);

  const sample = byTitle.find((m) => m.imdbId);
  if (sample?.imdbId) {
    const byId = getMasterRecordById(sample.imdbId);
    assert.ok(byId);
    assert.equal(byId.imdbId, sample.imdbId);
  }
});

test('getStructuredDatabaseHomeSections includes daily releases, all 4 categories, and decade archives', () => {
  const sections = getStructuredDatabaseHomeSections();
  const ids = new Set(sections.map((s) => s.id));
  assert.ok(ids.has('db_daily_releases'));
  assert.ok(ids.has('db_tamil_latest'));
  assert.ok(ids.has('db_tamil_series'));
  assert.ok(ids.has('db_dubbed_movies'));
  assert.ok(ids.has('db_dubbed_series'));
  assert.ok(ids.has('db_decade_1980s'));
  assert.ok(ids.has('db_decade_1990s'));
});

test('ingestLiveCatalogItems safely merges 2026 daily releases and skips duplicates', () => {
  const addedFirst = ingestLiveCatalogItems([
    {
      id: 'tt9999991',
      imdbId: 'tt9999991',
      name: 'Test Daily Tamil Release 2026',
      releaseYear: '2026',
      catalogSource: '1TamilMV',
      hasTamilAudio: true,
      isSeries: false,
      genres: ['Action', 'Thriller'],
      imdbRating: '8.2',
    },
  ]);
  assert.equal(addedFirst, 1);

  const addedDup = ingestLiveCatalogItems([
    {
      id: 'tt9999991',
      imdbId: 'tt9999991',
      name: 'Test Daily Tamil Release 2026',
      releaseYear: '2026',
      catalogSource: '1TamilMV',
      hasTamilAudio: true,
      isSeries: false,
    },
  ]);
  assert.equal(addedDup, 0);

  const found = getMasterRecordById('tt9999991');
  assert.ok(found);
  assert.equal(found.isDailyRelease, true);
  assert.equal(found.imdbRating, '8.2');
});

test('sanitizeDbImageUrl strips [redacted] URLs and upgrades live.metahub URLs cleanly', () => {
  assert.equal(
    sanitizeDbImageUrl('https://m.media-amazon.com/images/M/MV5B[redacted]0._V1_.jpg'),
    undefined
  );
  assert.equal(
    sanitizeDbImageUrl('https://live.metahub.space/poster/small/tt35434009/img'),
    'https://images.metahub.space/poster/small/tt35434009/img'
  );
  const item = compactRecordToCatalogItem({
    i: 'tt35434009',
    n: 'Delivery Boy',
    y: 2026,
    c: 'tm',
    p: 'https://m.media-amazon.com/images/M/MV5B[redacted]0._V1_.jpg',
  });
  assert.equal(item.posterUrl, 'https://images.metahub.space/poster/medium/tt35434009/img');

  ingestLiveCatalogItems([
    {
      id: 'tt9999992',
      imdbId: 'tt9999992',
      name: 'Alpha Cross Merge Test',
      releaseYear: '2026',
      catalogSource: 'Dubbed DB',
      hasTamilAudio: true,
      isDubbed: true,
      isSeries: false,
    },
  ]);
  const dupMerged = ingestLiveCatalogItems([
    {
      id: 'tmv:888888',
      name: 'Alpha Cross Merge Test',
      releaseYear: '2026',
      topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/888888-alpha/',
      catalogSource: '1TamilMV',
      hasTamilAudio: true,
      isSeries: false,
    },
  ]);
  assert.equal(dupMerged, 0);
  const merged = getMasterRecordById('tt9999992');
  assert.equal(merged?.topicUrl, 'https://www.1tamilmv.de/index.php?/forums/topic/888888-alpha/');
});
