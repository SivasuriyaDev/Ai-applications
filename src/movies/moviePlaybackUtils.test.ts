import test from 'node:test';
import assert from 'node:assert/strict';
import type { MovieCatalogItem, MovieCategorySection, MovieStreamOption } from './moviesTypes.ts';
import {
  buildOrderedMovieFallbackCandidates,
  computeSequentialPieceRanges,
  formatMovieSourceShortLabel,
  formatTransferSpeed,
  hasMetPrebufferTarget,
  resolveNextMovieCandidateIndex,
  selectSmartDefaultMovieStream,
} from './moviePlaybackUtils.ts';
import { mergeTamilMvSectionsIncremental } from './moviesStorage.ts';
import {
  PUBLIC_FALLBACK_TRACKERS,
  TORRENT_ENGINE_CONFIG,
  injectPublicTrackersIntoMagnet,
} from './torrentTrackersConfig.ts';

function makeStream(overrides: Partial<MovieStreamOption>): MovieStreamOption {
  return {
    ...overrides,
    id: overrides.id ?? 'stream_1',
    title: overrides.title ?? 'Sample 1080p Tamil',
    displayTitle: overrides.displayTitle ?? 'Sample 1080p Tamil',
    sourceAddon: overrides.sourceAddon ?? '1TamilMV',
    providerName: overrides.providerName ?? '1TamilMV Live',
    qualityLabel: overrides.qualityLabel ?? '1080p',
    qualityRank: overrides.qualityRank ?? 400,
    audioLabel: overrides.audioLabel ?? 'Tamil',
    audioLanguages: overrides.audioLanguages ?? ['Tamil'],
    isTamilOrDual: overrides.isTamilOrDual ?? true,
    isPureTamil: overrides.isPureTamil ?? true,
    isMultiAudio: overrides.isMultiAudio ?? false,
    sizeLabel: overrides.sizeLabel ?? '1.4 GB',
    seeders: overrides.seeders ?? 25,
    directUrl: overrides.directUrl,
    infoHash: overrides.infoHash,
    fileIdx: overrides.fileIdx,
    filename: overrides.filename,
    userAgent: overrides.userAgent,
    referer: overrides.referer,
    sourcesTrackers: overrides.sourcesTrackers ?? [],
    fastPlayScore: overrides.fastPlayScore ?? 300,
    isFastRecommended: overrides.isFastRecommended ?? false,
  };
}

test('injectPublicTrackersIntoMagnet parses magnets, appends UDP/WSS fallback trackers without duplicates, and blocks unsafe hosts', () => {
  const hash = 'aabbccddeeff00112233445566778899aabbccdd';
  const rawMagnet =
    `magnet:?xt=urn:btih:${hash}&dn=Leo%201080p` +
    `&tr=${encodeURIComponent('udp://tracker.opentrackr.org:1337/announce')}` +
    `&tr=${encodeURIComponent('http://127.0.0.1:8080/announce')}` +
    `&tr=${encodeURIComponent('udp://custom.example.org:6969/announce')}`;

  const result = injectPublicTrackersIntoMagnet(rawMagnet, [
    'UDP://TRACKER.OPENTRACKR.ORG:1337/ANNOUNCE/',
    'file:///etc/passwd',
  ]);

  assert.equal(result.infoHash, hash);
  assert.ok(result.magnetUri.includes(`xt=urn:btih:${hash}`));
  assert.ok(result.magnetUri.includes('dn=Leo%201080p'));
  assert.ok(result.trackers.includes('udp://custom.example.org:6969/announce'));
  assert.ok(result.trackers.some((t) => t.startsWith('wss://')));
  assert.ok(result.trackers.some((t) => t.startsWith('udp://')));
  assert.equal(
    result.trackers.filter((t) => t.toLowerCase().includes('opentrackr.org')).length,
    1
  );
  assert.equal(
    result.trackers.some((t) => t.includes('127.0.0.1') || t.startsWith('file:')),
    false
  );
  assert.ok(PUBLIC_FALLBACK_TRACKERS.length >= 10);
  assert.ok(
    TORRENT_ENGINE_CONFIG.uploadLimitBytesPerSec >= 75 * 1024 &&
      TORRENT_ENGINE_CONFIG.uploadLimitBytesPerSec <= 100 * 1024
  );
});

test('computeSequentialPieceRanges prioritizes exact first 5% and last 2% of active video pieces', () => {
  // 1000 pieces of 1 MB each, starting at piece 50
  const pieceLen = 1024 * 1024;
  const ranges = computeSequentialPieceRanges(50 * pieceLen, 1000 * pieceLen, pieceLen, 0.05, 0.02);

  assert.equal(ranges.firstPiece, 50);
  assert.equal(ranges.lastPiece, 1049);
  assert.equal(ranges.totalFilePieces, 1000);
  // First 5% = 50 pieces -> 50..99
  assert.equal(ranges.headEndPiece, 99);
  // Last 2% = 20 pieces -> 1030..1049
  assert.equal(ranges.tailStartPiece, 1030);
});

test('selectSmartDefaultMovieStream defaults to stream-friendly 1080p (<=3GB / x265) over 8GB+ remux and falls back to 720p', () => {
  const hugeRemux1080 = makeStream({
    id: 'remux_1080',
    displayTitle: 'Movie 2026 1080p BluRay REMUX AVC DTS-HD 14.2GB',
    qualityLabel: '1080p',
    sizeLabel: '14.2 GB',
    seeders: 120,
    infoHash: '1111111111111111111111111111111111111111',
  });
  const compactHevc1080 = makeStream({
    id: 'hevc_1080',
    displayTitle: 'Movie 2026 1080p WEB-DL x265 HEVC 10bit Tamil 2.1GB',
    qualityLabel: '1080p',
    sizeLabel: '2.1 GB',
    seeders: 60,
    infoHash: '2222222222222222222222222222222222222222',
  });
  const good720 = makeStream({
    id: 'good_720',
    displayTitle: 'Movie 2026 720p HDRip x264 Tamil 1.2GB',
    qualityLabel: '720p',
    sizeLabel: '1.2 GB',
    seeders: 150,
    infoHash: '3333333333333333333333333333333333333333',
  });
  const huge4k = makeStream({
    id: 'huge_4k',
    displayTitle: 'Movie 2026 2160p 4K UHD REMUX 24GB',
    qualityLabel: '4K',
    sizeLabel: '24 GB',
    seeders: 90,
    infoHash: '4444444444444444444444444444444444444444',
  });

  // 1080p compact x265 under 3GB beats 14.2GB 1080p REMUX, 720p, and 4K
  const chosenDefault = selectSmartDefaultMovieStream([hugeRemux1080, good720, huge4k, compactHevc1080]);
  assert.equal(chosenDefault?.id, 'hevc_1080');

  // When no 1080p is available, automatically fall back to 720p over bloated 4K
  const fallback720 = selectSmartDefaultMovieStream([huge4k, good720]);
  assert.equal(fallback720?.id, 'good_720');
});

test('formatTransferSpeed and hasMetPrebufferTarget format KB/s or MB/s and enforce 10-15s pre-buffer', () => {
  assert.equal(formatTransferSpeed(0), '0 KB/s');
  assert.equal(formatTransferSpeed(512 * 1024), '512 KB/s');
  assert.equal(formatTransferSpeed(2.5 * 1024 * 1024), '2.50 MB/s');

  assert.equal(hasMetPrebufferTarget(6, 12, 7200, 0), false);
  assert.equal(hasMetPrebufferTarget(12.2, 12, 7200, 0), true);
  // Short remaining tail near EOF should not block playback
  assert.equal(hasMetPrebufferTarget(4.5, 12, 100, 95), true);
});

test('buildOrderedMovieFallbackCandidates keeps primary first, prioritizes direct & high-score backups, and deduplicates infoHash+fileIdx', () => {
  const primary = makeStream({
    id: 'p1',
    infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    fastPlayScore: 220,
    seeders: 10,
  });
  const duplicatePrimary = makeStream({
    id: 'p1_dup',
    infoHash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    fastPlayScore: 500,
    seeders: 90,
  });
  const directFast = makeStream({
    id: 'direct_1',
    directUrl: 'https://cdn.example.com/movie.mp4',
    seeders: 0,
    fastPlayScore: 600,
  });
  const deadTorrent = makeStream({
    id: 'dead_1',
    infoHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    seeders: 0,
    fastPlayScore: 400,
  });
  const healthyTorrent = makeStream({
    id: 'healthy_1',
    infoHash: 'cccccccccccccccccccccccccccccccccccccccc',
    seeders: 85,
    fastPlayScore: 380,
  });
  const unplayable = makeStream({
    id: 'broken_1',
    directUrl: undefined,
    infoHash: undefined,
  });

  const ordered = buildOrderedMovieFallbackCandidates(
    primary,
    [duplicatePrimary, deadTorrent, healthyTorrent, directFast, unplayable],
    6
  );

  assert.deepEqual(
    ordered.map((s) => s.id),
    ['p1', 'direct_1', 'healthy_1', 'dead_1']
  );
});

test('buildOrderedMovieFallbackCandidates respects maxTotal cap', () => {
  const primary = makeStream({
    id: 'p0',
    infoHash: '0000000000000000000000000000000000000000',
  });
  const pool = Array.from({ length: 10 }, (_, idx) =>
    makeStream({
      id: `alt_${idx}`,
      infoHash: String(idx + 1).padStart(40, 'a'),
      seeders: 20 + idx,
      fastPlayScore: 200 + idx,
    })
  );

  const ordered = buildOrderedMovieFallbackCandidates(primary, pool, 4);
  assert.equal(ordered.length, 4);
  assert.equal(ordered[0].id, 'p0');
  assert.equal(ordered[1].id, 'alt_9');
});

test('resolveNextMovieCandidateIndex cycles cleanly through untried indices and returns null once exhausted', () => {
  const tried = new Set<number>([0]);
  const next1 = resolveNextMovieCandidateIndex(0, 3, tried);
  assert.equal(next1, 1);
  tried.add(1);
  const next2 = resolveNextMovieCandidateIndex(1, 3, tried);
  assert.equal(next2, 2);
  tried.add(2);
  const next3 = resolveNextMovieCandidateIndex(2, 3, tried);
  assert.equal(next3, null);
});

test('formatMovieSourceShortLabel displays quality, audio, size, direct/seeders, and counter', () => {
  const direct = makeStream({
    qualityLabel: '1080p',
    audioLabel: 'Tamil',
    sizeLabel: '1.8 GB',
    directUrl: 'https://cdn.example.com/v.mp4',
  });
  assert.equal(
    formatMovieSourceShortLabel(direct, 0, 4),
    '1080p · Tamil · 1.8 GB · Direct (1/4)'
  );

  const p2p = makeStream({
    qualityLabel: '720p',
    audioLabel: 'Tamil + English',
    sizeLabel: '950 MB',
    seeders: 42,
    infoHash: 'dddddddddddddddddddddddddddddddddddddddd',
  });
  assert.equal(
    formatMovieSourceShortLabel(p2p, 1, 1),
    '720p · Tamil + English · 950 MB · 42 seeds'
  );
});

test('buildOrderedMovieFallbackCandidates keeps distinct pendingResolveUrl direct/GDrive links and prioritizes them over P2P torrents', () => {
  const torrent1 = makeStream({
    id: 'tor_1',
    qualityLabel: '1080p',
    seeders: 55,
    infoHash: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    fastPlayScore: 500,
  });
  const pendingGDrive = makeStream({
    id: 'gdrive_pending_1',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view',
    isGoogleDrive: true,
    seeders: 80,
    infoHash: undefined,
  });
  const pendingAdLink = makeStream({
    id: 'ad_pending_1',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://ouo.io/test123',
    isMultiHopAdLink: true,
    seeders: 80,
    infoHash: undefined,
  });
  const dupPending = makeStream({
    id: 'gdrive_pending_dup',
    pendingResolveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view',
    isGoogleDrive: true,
    infoHash: undefined,
  });

  const ordered = buildOrderedMovieFallbackCandidates(
    torrent1,
    [pendingAdLink, pendingGDrive, dupPending],
    6
  );

  assert.deepEqual(
    ordered.map((s) => s.id),
    ['tor_1', 'gdrive_pending_1', 'ad_pending_1']
  );

  const smartDefault = selectSmartDefaultMovieStream([torrent1, pendingGDrive, pendingAdLink]);
  assert.equal(smartDefault?.id, 'gdrive_pending_1');
  assert.equal(
    formatMovieSourceShortLabel(pendingGDrive, 0, 2),
    '1080p · Tamil · 1.4 GB · GDrive (Unwrap) (1/2)'
  );
});

test('mergeTamilMvSectionsIncremental merges only new 1TamilMV items while preserving existing sections and order', () => {
  const mkMovie = (id: string, name: string): MovieCatalogItem => ({
    id,
    name,
    isMultiAudio: false,
    hasTamilAudio: true,
    catalogSource: '1TamilMV · Tamil',
  });

  const existing: MovieCategorySection[] = [
    {
      id: 'tmv_tamil',
      title: 'Tamil Movies',
      sourceTag: '1TamilMV Live',
      movies: [mkMovie('tmv:100', 'Old Movie 100'), mkMovie('tmv:99', 'Old Movie 99')],
    },
    {
      id: 'genre_action',
      title: 'Action',
      sourceTag: 'TMDB / Catalog',
      movies: [mkMovie('tmdb:1', 'Action Hero')],
    },
  ];

  const incoming: MovieCategorySection[] = [
    {
      id: 'tmv_tamil',
      title: 'Tamil Movies',
      sourceTag: '1TamilMV Live',
      movies: [mkMovie('tmv:101', 'New Release 101'), mkMovie('tmv:100', 'Old Movie 100')],
    },
    {
      id: 'tmv_dubbed',
      title: 'Tamil Dubbed',
      sourceTag: '1TamilMV Live',
      movies: [mkMovie('tmv:200', 'Dubbed Hit 200')],
    },
  ];

  const result = mergeTamilMvSectionsIncremental(existing, incoming);
  assert.equal(result.newMoviesCount, 2);
  assert.equal(result.sections[0].id, 'tmv_tamil');
  assert.deepEqual(
    result.sections[0].movies.map((m) => m.id),
    ['tmv:101', 'tmv:100', 'tmv:99']
  );
  assert.ok(result.sections.some((s) => s.id === 'genre_action'));
  assert.ok(result.sections.some((s) => s.id === 'tmv_dubbed'));
});
