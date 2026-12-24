import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEntryExpiryMs,
  exportLinkIndexSnapshot,
  extractStreamSizeGbForIndex,
  getLinkIndexStats,
  isLocked1080pUnder5GbStream,
  lookupIndexedMovieLink,
  markIndexedMovieLinkExpired,
  matchTopicCandidatesToCatalog,
  pauseBackgroundLinkIndexer,
  resetLinkIndexForTests,
  sanitizeStreamsForIndex,
  startBackgroundLinkIndexer,
  upsertIndexedMovieLink,
} from './movieLinkIndexServer.ts';
import type { MovieStreamOption } from './moviesTypes.ts';
import type { CompactMasterRecord } from './tamilMovieDatabase.ts';
import {
  recordDiscoveredMirror,
  resetMirrorManagerForTests,
} from './domainMirrorManager.ts';

function makeStream(overrides: Partial<MovieStreamOption> = {}): MovieStreamOption {
  return {
    id: 'tmv_1080',
    title: 'Vikram 2022 1080p WEB-DL',
    displayTitle: 'Vikram (2022) 1080p Tamil WEB-DL',
    sourceAddon: '1TamilMV',
    providerName: '1TamilMV Direct',
    qualityLabel: '1080p',
    qualityRank: 400,
    audioLabel: 'Tamil',
    audioLanguages: ['Tamil'],
    isTamilOrDual: true,
    isPureTamil: true,
    isMultiAudio: false,
    seeders: 120,
    pendingResolveUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
    fallbackOpenUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
    directStreamToken: 'ephemeral_token_should_not_persist_123456',
    sourcesTrackers: [],
    ...overrides,
  };
}

describe('movieLinkIndexServer', () => {
  beforeEach(() => {
    resetMirrorManagerForTests();
    resetLinkIndexForTests();
  });

  afterEach(() => {
    resetLinkIndexForTests();
    resetMirrorManagerForTests();
  });

  it('upserts and looks up saved links instantly by movieId, imdbId, and normalized title+year', () => {
    upsertIndexedMovieLink(
      {
        movieId: 'tt9179430',
        title: 'Vikram',
        year: '2022',
        isSeries: false,
        topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
        source: '1TamilMV',
        streams: [makeStream()],
        matchScore: 1320,
      },
      { persist: false }
    );

    const byId = lookupIndexedMovieLink({ movieId: 'tt9179430' });
    assert.equal(byId.found, true);
    assert.equal(byId.isExpired, false);
    assert.equal(byId.matchedBy, 'movieId');
    assert.equal(byId.entry?.streams.length, 1);

    const byImdb = lookupIndexedMovieLink({ movieId: 'tmv:999', imdbId: 'tt9179430' });
    assert.equal(byImdb.found, true);
    assert.equal(byImdb.matchedBy, 'imdbId');

    const byTitle = lookupIndexedMovieLink({ title: 'Vikram!', year: '2022', isSeries: false });
    assert.equal(byTitle.found, true);
    assert.equal(byTitle.matchedBy, 'titleYear');

    // Movie entry must NOT collide with a series query of the same title
    const wrongKind = lookupIndexedMovieLink({ title: 'Vikram', year: '2022', isSeries: true });
    assert.equal(wrongKind.found, false);
  });

  it('strips ephemeral directStreamToken and rewrites stale mirror URLs automatically', async () => {
    await recordDiscoveredMirror('tamilmv', 'https://www.1tamilmv.pizza', 'probe', {
      dnsChecker: async () => true,
      persist: false,
    });

    const sanitized = sanitizeStreamsForIndex([makeStream()]);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].directStreamToken, undefined);
    assert.equal(
      sanitized[0].pendingResolveUrl,
      'https://www.1tamilmv.pizza/index.php?/forums/topic/195001-vikram-2022/'
    );

    upsertIndexedMovieLink(
      {
        movieId: 'tt9179430',
        title: 'Vikram',
        year: '2022',
        isSeries: false,
        topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
        source: '1TamilMV',
        streams: [makeStream()],
      },
      { persist: false }
    );

    const lookup = lookupIndexedMovieLink({ movieId: 'tt9179430' });
    assert.equal(
      lookup.entry?.topicUrl,
      'https://www.1tamilmv.pizza/index.php?/forums/topic/195001-vikram-2022/'
    );
  });

  it('uses short TTL for direct-only links and long TTL for durable topic/magnet/pending links', () => {
    const now = 1_700_000_000_000;
    const directOnlyExpiry = computeEntryExpiryMs(
      [makeStream({ directUrl: 'https://cdn.example.com/v.mp4', pendingResolveUrl: undefined, fallbackOpenUrl: undefined })],
      undefined,
      'ready',
      now
    );
    const durableExpiry = computeEntryExpiryMs(
      [makeStream()],
      'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
      'ready',
      now
    );
    assert.equal(directOnlyExpiry - now, 3 * 60 * 60 * 1000);
    assert.equal(durableExpiry - now, 7 * 24 * 60 * 60 * 1000);
  });

  it('marks broken links expired so only that movie is re-searched on next request', () => {
    upsertIndexedMovieLink(
      {
        movieId: 'tt15654328',
        title: 'Leo',
        year: '2023',
        isSeries: false,
        topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/155555-leo-2023/',
        source: '1TamilMV',
        streams: [makeStream({ id: 'leo_1080', displayTitle: 'Leo (2023) 1080p' })],
      },
      { persist: false }
    );

    const expired = markIndexedMovieLinkExpired('tt15654328', 'HTTP 404 link removed', {
      persist: false,
    });
    assert.equal(expired?.status, 'expired');
    assert.equal(expired?.failCount, 1);

    const after = lookupIndexedMovieLink({ movieId: 'tt15654328' });
    assert.equal(after.found, true);
    assert.equal(after.isExpired, true);
    assert.equal(after.entry?.lastError, 'HTTP 404 link removed');

    // Re-indexing resets failCount and marks ready again
    const refreshed = upsertIndexedMovieLink(
      {
        movieId: 'tt15654328',
        title: 'Leo',
        year: '2023',
        isSeries: false,
        topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/166666-leo-2023/',
        source: '1TamilMV',
        streams: [makeStream({ id: 'leo_new', displayTitle: 'Leo (2023) 1080p Repack' })],
      },
      { persist: false }
    );
    assert.equal(refreshed?.status, 'ready');
    assert.equal(refreshed?.failCount, 0);
  });

  it('strictly matches bulk forum topics to catalog movies and rejects sequels/wrong years/series', () => {
    const sampleCatalog: CompactMasterRecord[] = [
      { i: 'tt1000001', n: 'Indian', y: 1996, c: 'tm' },
      { i: 'tt1000002', n: 'Indian 2', y: 2024, c: 'tm' },
      { i: 'tt1000003', n: 'Amaran', y: 2024, c: 'tm' },
      { i: 'tt1000004', n: 'Suzhal', y: 2022, c: 'ts' },
    ];

    const res = matchTopicCandidatesToCatalog(
      [
        {
          source: '1TamilMV',
          topicId: '200100',
          topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/200100-indian-2-2024/',
          rawTitle: 'Indian 2 (2024) Tamil HQ HDRip 1080p',
          cleanName: 'Indian 2',
          year: '2024',
        },
        {
          source: '1TamilMV',
          topicId: '200101',
          topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/200101-amaran-2024/',
          rawTitle: 'Amaran (2024) Tamil TRUE WEB-DL 1080p',
          cleanName: 'Amaran',
          year: '2024',
        },
        {
          source: '1TamilMV',
          topicId: '200102',
          topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/200102-amaran-1992/',
          rawTitle: 'Amaran (1992) Tamil DVDRip',
          cleanName: 'Amaran',
          year: '1992',
        },
      ],
      sampleCatalog,
      { persist: false }
    );

    assert.equal(res.matchedCount, 2);
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt1000001' }).found, false);
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt1000002' }).found, true);
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt1000003' }).entry?.topicId, '200101');
  });

  it('runs background forum harvest, tracks stats/export, and supports safe pause', async () => {
    const statsAfterHarvest = await startBackgroundLinkIndexer(
      { mode: 'forums', persist: false },
      {
        harvestForums: async () => [
          {
            source: '1TamilMV',
            topicId: '300001',
            topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/300001-amaran-2024/',
            rawTitle: 'Amaran (2024) Tamil 1080p TRUE WEB-DL',
            cleanName: 'Amaran',
            year: '2024',
          },
        ],
      }
    );

    assert.equal(statsAfterHarvest.runner.status, 'idle');
    assert.ok(statsAfterHarvest.totalCatalog >= 5000);
    assert.ok(statsAfterHarvest.runner.forumMatchesAdded >= 0);

    const exported = exportLinkIndexSnapshot(50);
    assert.equal(exported.version, 1);

    const paused = pauseBackgroundLinkIndexer();
    assert.equal(paused.runner.status, 'idle');
    assert.ok(getLinkIndexStats().totalCatalog >= 5000);
  });

  it('rejects all torrent/magnet links and enforces category routing across allowed direct sources', () => {
    const torrentStream = makeStream({
      id: 't_ih',
      sourceAddon: '1TamilMV',
      infoHash: '16d7b6edfdeeafa1ef47e17bdca9796e7b98c54b',
    });
    const magnetStream = makeStream({
      id: 't_mag',
      sourceAddon: '1TamilMV',
      pendingResolveUrl: 'magnet:?xt=urn:btih:16d7b6edfdeeafa1ef47e17bdca9796e7b98c54b',
      fallbackOpenUrl: undefined,
    });
    const torrentsDbStream = makeStream({
      id: 't_db',
      sourceAddon: 'TorrentsDB',
      providerName: '1tamilblasters',
    });
    const netMirrorStream = makeStream({
      id: 'nm_1',
      sourceAddon: 'NetMirror Direct',
      providerName: 'NetMirror · Tamil HD',
      directUrl: 'https://cdn.example.com/movie.mp4',
      pendingResolveUrl: undefined,
      fallbackOpenUrl: undefined,
    });
    const tamilBlastersStream = makeStream({
      id: 'tb_1',
      sourceAddon: '1TamilBlasters Direct',
      providerName: '1TamilBlasters',
      pendingResolveUrl: 'https://www.1tamilblasters.shop/index.php?/forums/topic/44-test/',
      fallbackOpenUrl: 'https://www.1tamilblasters.shop/index.php?/forums/topic/44-test/',
    });
    const validTmvDirect = makeStream({
      id: 'tmv_ok',
      sourceAddon: '1TamilMV Direct',
      providerName: '1TamilMV · Ad-Cross Direct',
      pendingResolveUrl: 'https://gplinks.co/abc123',
      fallbackOpenUrl: 'https://gplinks.co/abc123',
    });
    const moviesdaSeriesStream = makeStream({
      id: 'mda_ep1',
      sourceAddon: 'Moviesda Direct',
      providerName: 'Moviesda · Direct',
      pendingResolveUrl: 'https://moviesda37.com/series-ep1/',
      fallbackOpenUrl: 'https://moviesda37.com/series-ep1/',
    });
    const isaidubSeriesStream = makeStream({
      id: 'idb_ep1',
      sourceAddon: 'isaiDub Direct',
      providerName: 'isaiDub · Tamil Dubbed Series',
      pendingResolveUrl: 'https://isaidubmovies.com/movie/series-s1/',
      fallbackOpenUrl: 'https://isaidubmovies.com/movie/series-s1/',
    });

    // Movies allow 1TamilMV + NetMirror + 1TamilBlasters, reject torrents & series-only sources,
    // and lock ONLY 1 best 1080p <= 5GB stream per title
    const movieSanitized = sanitizeStreamsForIndex(
      [
        torrentStream,
        magnetStream,
        torrentsDbStream,
        netMirrorStream,
        tamilBlastersStream,
        validTmvDirect,
        moviesdaSeriesStream,
        isaidubSeriesStream,
      ],
      'tm'
    );
    assert.deepEqual(
      movieSanitized.map((s) => s.id),
      ['nm_1']
    );

    // Tamil Series strictly allows Moviesda (1 locked 1080p <= 5GB stream)
    const tsSanitized = sanitizeStreamsForIndex(
      [validTmvDirect, moviesdaSeriesStream, isaidubSeriesStream, torrentStream],
      'ts'
    );
    assert.deepEqual(
      tsSanitized.map((s) => s.id),
      ['mda_ep1']
    );

    // Dubbed Series strictly allows isaiDub (1 locked 1080p <= 5GB stream)
    const dsSanitized = sanitizeStreamsForIndex(
      [validTmvDirect, moviesdaSeriesStream, isaidubSeriesStream, torrentsDbStream],
      'ds'
    );
    assert.deepEqual(
      dsSanitized.map((s) => s.id),
      ['idb_ep1']
    );

    // Torrent-only upsert is rejected
    const rejected = upsertIndexedMovieLink(
      {
        movieId: 'tt9999999',
        title: 'TorrentOnly',
        year: '2025',
        isSeries: false,
        category: 'tm',
        source: 'TorrentsDB',
        streams: [torrentStream, torrentsDbStream],
      },
      { persist: false }
    );
    assert.equal(rejected, null);
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt9999999' }).found, false);

    // Once 1 locked 1080p <= 5GB link is saved for a title, it stays locked (never adds extra links)
    upsertIndexedMovieLink(
      {
        movieId: 'tt8888888',
        title: 'Coolie',
        year: '2025',
        isSeries: false,
        category: 'tm',
        topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/500001-coolie-2025/',
        source: '1TamilMV',
        streams: [validTmvDirect],
      },
      { persist: false }
    );
    const merged = upsertIndexedMovieLink(
      {
        movieId: 'tt8888888',
        title: 'Coolie',
        year: '2025',
        isSeries: false,
        category: 'tm',
        sourceTopics: {
          tamilblasters: 'https://www.1tamilblasters.shop/index.php?/forums/topic/44-coolie/',
        },
        source: 'NetMirror+1TamilBlasters',
        streams: [netMirrorStream, tamilBlastersStream],
      },
      { persist: false }
    );
    assert.equal(merged?.streams.length, 1);
    assert.equal(merged?.streams[0].id, 'tmv_ok');
    assert.ok(merged?.sourceTopics?.tamilmv);
    assert.ok(merged?.sourceTopics?.tamilblasters);
  });

  it('routes bulk catalog candidates strictly by category (Moviesda->ts, isaiDub->ds, Blasters->tm/dm)', () => {
    const sampleCatalog: CompactMasterRecord[] = [
      { i: 'tt2000001', n: 'Suzhal', y: 2022, c: 'ts' },
      { i: 'tt2000002', n: 'Dark', y: 2020, c: 'ds' },
      { i: 'tt2000003', n: 'Maharaja', y: 2024, c: 'tm' },
    ];
    const res = matchTopicCandidatesToCatalog(
      [
        {
          source: 'Moviesda',
          topicUrl: 'https://moviesda37.com/suzhal-2022-tamil-web-series/',
          rawTitle: 'Suzhal (2022)',
          cleanName: 'Suzhal',
          year: '2022',
          isSeries: true,
        },
        {
          source: 'isaiDub',
          topicUrl: 'https://isaidubmovies.com/movie/dark-2020-tamil-dubbed-series/',
          rawTitle: 'Dark (2020)',
          cleanName: 'Dark',
          year: '2020',
          isSeries: true,
        },
        {
          source: '1TamilBlasters',
          topicUrl: 'https://www.1tamilblasters.shop/index.php?/forums/topic/77-maharaja-2024/',
          rawTitle: 'Maharaja (2024) Tamil 1080p',
          cleanName: 'Maharaja',
          year: '2024',
          isSeries: false,
        },
        // Cross-routed Moviesda candidate for a dubbed series must NOT attach
        {
          source: 'Moviesda',
          topicUrl: 'https://moviesda37.com/dark-2020-series/',
          rawTitle: 'Dark (2020)',
          cleanName: 'Dark',
          year: '2020',
          isSeries: true,
        },
      ],
      sampleCatalog,
      { persist: false }
    );
    assert.equal(res.matchedCount, 3);
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt2000001' }).entry?.source, 'Moviesda');
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt2000002' }).entry?.source, 'isaiDub');
    assert.equal(lookupIndexedMovieLink({ movieId: 'tt2000003' }).entry?.source, '1TamilBlasters');
  });

  it('runs parallel workers concurrently and tracks per-source and category stats', async () => {
    let activeNow = 0;
    let peakConcurrency = 0;
    await startBackgroundLinkIndexer(
      { mode: 'search', maxMovies: 8, concurrency: 4, delayMs: 0, yearFrom: 2024, persist: false },
      {
        indexSingleMovie: async (rec) => {
          activeNow++;
          if (activeNow > peakConcurrency) peakConcurrency = activeNow;
          await new Promise((r) => setTimeout(r, 15));
          activeNow--;
          if (rec.c === 'ts') {
            return {
              source: 'Moviesda',
              topicUrl: `https://moviesda37.com/${rec.i}-series/`,
              sourceTopics: { moviesda: `https://moviesda37.com/${rec.i}-series/` },
              streams: [
                makeStream({
                  id: `mda_${rec.i}`,
                  sourceAddon: 'Moviesda Direct',
                  providerName: 'Moviesda · Direct',
                  pendingResolveUrl: `https://moviesda37.com/${rec.i}-ep1/`,
                  fallbackOpenUrl: `https://moviesda37.com/${rec.i}-ep1/`,
                }),
              ],
            };
          }
          if (rec.c === 'ds') {
            return {
              source: 'isaiDub',
              topicUrl: `https://isaidubmovies.com/movie/${rec.i}/`,
              sourceTopics: { isaidub: `https://isaidubmovies.com/movie/${rec.i}/` },
              streams: [
                makeStream({
                  id: `idb_${rec.i}`,
                  sourceAddon: 'isaiDub Direct',
                  providerName: 'isaiDub · Tamil Dubbed Series',
                  pendingResolveUrl: `https://isaidubmovies.com/movie/${rec.i}-ep1/`,
                  fallbackOpenUrl: `https://isaidubmovies.com/movie/${rec.i}-ep1/`,
                }),
              ],
            };
          }
          return {
            source: '1TamilMV+NetMirror',
            streams: [
              makeStream({
                id: `nm_${rec.i}`,
                sourceAddon: 'NetMirror Direct',
                providerName: 'NetMirror · Tamil HD',
                directUrl: `https://cdn.example.com/${rec.i}.mp4`,
                pendingResolveUrl: undefined,
                fallbackOpenUrl: undefined,
              }),
            ],
          };
        },
      }
    );

    // Wait briefly for detached background search runner to finish
    const deadline = Date.now() + 2000;
    while (getLinkIndexStats().runner.status === 'running' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }

    const stats = getLinkIndexStats();
    assert.ok(peakConcurrency >= 2, `Expected parallel workers >= 2, got ${peakConcurrency}`);
    assert.equal(stats.runner.processed, 8);
    assert.equal(stats.totalStreamsSaved, 8);
    assert.ok(stats.sourceCounts.netmirror + stats.sourceCounts.moviesda + stats.sourceCounts.isaidub === 8);
  });

  it('strictly locks only 1080p streams <= 5GB, drops >5GB/non-1080p, and skips locked titles on next run', async () => {
    const s720 = makeStream({
      id: 'tmv_720',
      qualityLabel: '720p',
      sizeLabel: '1.2GB',
      displayTitle: 'Movie 2025 720p HDRip 1.2GB',
      pendingResolveUrl: 'https://gplinks.co/720',
    });
    const s4k = makeStream({
      id: 'tmv_4k',
      qualityLabel: '4K',
      sizeLabel: '4.5GB',
      displayTitle: 'Movie 2025 2160p WEB-DL 4.5GB',
      pendingResolveUrl: 'https://gplinks.co/4k',
    });
    const sOver5Gb = makeStream({
      id: 'tmv_66gb',
      qualityLabel: '1080p',
      sizeLabel: '6.6GB',
      displayTitle: 'Movie 2025 1080p TRUE WEB-DL 6.6GB',
      pendingResolveUrl: 'https://gplinks.co/66gb',
    });
    const sRemux = makeStream({
      id: 'tmv_remux',
      qualityLabel: '1080p',
      sizeLabel: undefined,
      displayTitle: 'Movie 2025 1080p BluRay REMUX',
      pendingResolveUrl: 'https://gplinks.co/remux',
    });
    const sGood28 = makeStream({
      id: 'tmv_28gb',
      qualityLabel: '1080p',
      sizeLabel: '2.8GB',
      displayTitle: 'Movie 2025 1080p TRUE WEB-DL HEVC 2.8GB',
      pendingResolveUrl: 'https://gplinks.co/28gb',
    });
    const sGood48 = makeStream({
      id: 'tmv_48gb',
      qualityLabel: '1080p',
      sizeLabel: '4.8GB',
      displayTitle: 'Movie 2025 1080p AVC 4.8GB',
      pendingResolveUrl: 'https://gplinks.co/48gb',
    });

    assert.equal(isLocked1080pUnder5GbStream(s720), false);
    assert.equal(isLocked1080pUnder5GbStream(s4k), false);
    assert.equal(isLocked1080pUnder5GbStream(sOver5Gb), false);
    assert.equal(isLocked1080pUnder5GbStream(sRemux), false);
    assert.equal(isLocked1080pUnder5GbStream(sGood28), true);
    assert.equal(isLocked1080pUnder5GbStream(sGood48), true);
    assert.equal(extractStreamSizeGbForIndex(sOver5Gb), 6.6);

    const sanitized = sanitizeStreamsForIndex([s720, s4k, sOver5Gb, sRemux, sGood48, sGood28], 'tm');
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].id, 'tmv_28gb');

    // Run background indexer once for 1 movie -> saves 1 locked 1080p <= 5GB link
    let callCount = 0;
    await startBackgroundLinkIndexer(
      { mode: 'search', maxMovies: 1, concurrency: 1, delayMs: 0, yearFrom: 2025, enrichExisting: true, persist: false },
      {
        indexSingleMovie: async (rec) => {
          callCount++;
          return {
            source: '1TamilMV',
            topicUrl: `https://www.1tamilmv.de/index.php?/forums/topic/700001-${rec.i}/`,
            streams: [sOver5Gb, s720, sGood28],
          };
        },
      }
    );
    const deadline1 = Date.now() + 1500;
    while (getLinkIndexStats().runner.status === 'running' && Date.now() < deadline1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(callCount, 1);
    assert.equal(getLinkIndexStats().totalStreamsSaved, 1);

    // Run again with maxMovies: 2 -> first movie MUST be skipped immediately (already locked), only 2nd movie processed
    const processedIds: string[] = [];
    await startBackgroundLinkIndexer(
      { mode: 'search', maxMovies: 1, concurrency: 1, delayMs: 0, yearFrom: 2025, enrichExisting: true, persist: false },
      {
        indexSingleMovie: async (rec) => {
          processedIds.push(rec.i);
          return {
            source: '1TamilMV',
            topicUrl: `https://www.1tamilmv.de/index.php?/forums/topic/700002-${rec.i}/`,
            streams: [sGood48],
          };
        },
      }
    );
    const deadline2 = Date.now() + 1500;
    while (getLinkIndexStats().runner.status === 'running' && Date.now() < deadline2) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(processedIds.length, 1);
    assert.equal(getLinkIndexStats().totalStreamsSaved, 2);
  });
});
