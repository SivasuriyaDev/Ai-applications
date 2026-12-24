import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEntryExpiryMs,
  exportLinkIndexSnapshot,
  getLinkIndexStats,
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
});
