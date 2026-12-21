import test from 'node:test';
import assert from 'node:assert/strict';
import type { MovieCatalogItem, MovieCategorySection, MovieStreamOption, SeriesEpisodeOption } from './moviesTypes.ts';
import {
  buildOrderedMovieFallbackCandidates,
  cleanDisplayEpisodeTitle,
  cleanQualityBadge,
  computeSeasonCoverageSummary,
  computeSequentialPieceRanges,
  formatMovieSourceShortLabel,
  formatTransferSpeed,
  getEpisodeSourceShortBadge,
  getStreamPrioritySourceLabel,
  getStreamPriorityTier,
  hasMetPrebufferTarget,
  is1080pQuality,
  is1TamilMvStream,
  isIsaiDubStream,
  isMoviesdaStream,
  isNetMirrorStream,
  normalizeAndSortSeriesEpisodes,
  resolveNextMovieCandidateIndex,
  selectSmartDefaultMovieStream,
  selectStrict1080pSeriesPlayTarget,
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

test('selectSmartDefaultMovieStream picks NetMirror 1080p by default over 720p, 4K, 1TamilMV Direct, and Torrents', () => {
  const tmvDirect1080 = makeStream({
    id: 'tmv_1080',
    sourceAddon: '1TamilMV · Direct',
    providerName: '1TamilMV',
    qualityLabel: '1080p',
    directUrl: 'https://cdn.example.com/tmv.mp4',
  });
  const nm720 = makeStream({
    id: 'nm_720',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror · Tamil HD',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=720p',
  });
  const nm1080 = makeStream({
    id: 'nm_1080',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror · Multi-Audio',
    qualityLabel: '1080p',
    isMultiAudio: true,
    isPureTamil: false,
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=1080p',
  });
  const nm4k = makeStream({
    id: 'nm_4k',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror · Multi-Audio',
    qualityLabel: '4K',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=4K',
  });

  assert.equal(isNetMirrorStream(nm1080), true);
  assert.equal(isNetMirrorStream(tmvDirect1080), false);

  const picked = selectSmartDefaultMovieStream([tmvDirect1080, nm4k, nm720, nm1080]);
  assert.equal(picked?.id, 'nm_1080');

  // If 1080p is absent on NetMirror, falls back to NetMirror 720p before non-NetMirror sources
  const pickedFallback720 = selectSmartDefaultMovieStream([tmvDirect1080, nm4k, nm720]);
  assert.equal(pickedFallback720?.id, 'nm_720');
});

test('cleanDisplayEpisodeTitle strips redundant series prefixes & codec noise while keeping genuine episode titles', () => {
  assert.equal(
    cleanDisplayEpisodeTitle('Heart Beat S1-S3 S01E01.mkv', 'Heart Beat S1-S3', 1, 1),
    undefined
  );
  assert.equal(
    cleanDisplayEpisodeTitle('Beast Games · S01E02 1080p WEB-DL ESub', 'Beast Games', 1, 2),
    undefined
  );
  assert.equal(
    cleanDisplayEpisodeTitle('Heart Beat - S01E03 - The First Shift 1080p HEVC.mkv', 'Heart Beat', 1, 3),
    'The First Shift'
  );
  assert.equal(
    cleanDisplayEpisodeTitle('Beast Games (2026) (Epi 01)', 'Beast Games', 3, 1),
    undefined
  );
  assert.equal(
    cleanDisplayEpisodeTitle('LBW Love Beyond Wicket 2025 (Epi 01)', 'LBW Love Beyond Wicket 2025', 1, 1),
    undefined
  );
});

test('normalizeAndSortSeriesEpisodes merges multi-source episodes, keeps NetMirror 1080p links over placeholders, and sorts strictly', () => {
  const mkEp = (
    season: number,
    episode: number,
    overrides: Partial<SeriesEpisodeOption> & { sourceAddon?: string; pendingResolveUrl?: string } = {}
  ): SeriesEpisodeOption => ({
    id: overrides.id || `ep_s${season}e${episode}`,
    season,
    episode,
    label: `Episode ${episode}`,
    episodeTitle: overrides.episodeTitle,
    qualityLabel: overrides.qualityLabel || '1080p',
    audioLabel: 'Tamil',
    audioLanguages: ['Tamil'],
    infoHash: overrides.infoHash ?? '',
    filename: `Show.S0${season}E0${episode}.mp4`,
    resolveOnPlay: overrides.resolveOnPlay,
    stream: makeStream({
      id: `st_s${season}e${episode}`,
      sourceAddon: overrides.sourceAddon ?? 'isaiDub Direct',
      qualityLabel: overrides.qualityLabel || '1080p',
      pendingResolveUrl: overrides.pendingResolveUrl,
      infoHash: overrides.infoHash,
    }),
  });

  const placeholderS1E1 = mkEp(1, 1, {
    id: 'ph_1_1',
    episodeTitle: 'Real Pilot Name',
    resolveOnPlay: true,
    pendingResolveUrl: undefined,
  });
  const nmS1E1 = mkEp(1, 1, {
    id: 'nm_1_1',
    sourceAddon: 'NetMirror Direct',
    episodeTitle: 'Beast Games S01E01',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?se=1&ep=1',
  });
  const mdaS2E1 = mkEp(2, 1, {
    id: 'mda_2_1',
    sourceAddon: 'Moviesda Direct',
    pendingResolveUrl: 'https://moviesda37.com/download/123',
  });
  const tmvS1E2 = mkEp(1, 2, {
    id: 'tmv_1_2',
    sourceAddon: '1TamilMV Series',
    infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  });

  const result = normalizeAndSortSeriesEpisodes([mdaS2E1, tmvS1E2, placeholderS1E1, nmS1E1], {
    seriesTitle: 'Beast Games',
    requestedQuality: '1080p',
  });

  assert.deepEqual(result.seasons, [1, 2]);
  assert.deepEqual(
    result.episodes.map((e) => `${e.season}:${e.episode}:${e.id}`),
    ['1:1:nm_1_1', '1:2:tmv_1_2', '2:1:mda_2_1']
  );
  // Preserves clean episodeTitle enriched from placeholder metadata while preferring NetMirror stream link
  assert.equal(result.episodes[0].episodeTitle, 'Real Pilot Name');
  assert.equal(getEpisodeSourceShortBadge(result.episodes[0]), 'NetMirror');
  assert.equal(getEpisodeSourceShortBadge(result.episodes[1]), '1TamilMV');
  assert.equal(getEpisodeSourceShortBadge(result.episodes[2]), 'Moviesda');
});

test('computeSeasonCoverageSummary reports complete range from 1 and accurately lists missing gaps', () => {
  const full = Array.from({ length: 20 }, (_, i) => ({ episode: i + 1 }));
  assert.deepEqual(computeSeasonCoverageSummary(full), {
    minEp: 1,
    maxEp: 20,
    count: 20,
    missingRanges: [],
    isCompleteFromOne: true,
  });

  const missingStart = Array.from({ length: 12 }, (_, i) => ({ episode: i + 9 }));
  assert.deepEqual(computeSeasonCoverageSummary(missingStart), {
    minEp: 9,
    maxEp: 20,
    count: 12,
    missingRanges: ['1–8'],
    isCompleteFromOne: false,
  });

  const midGaps = [{ episode: 1 }, { episode: 2 }, { episode: 4 }, { episode: 5 }, { episode: 8 }];
  assert.deepEqual(computeSeasonCoverageSummary(midGaps), {
    minEp: 1,
    maxEp: 8,
    count: 5,
    missingRanges: ['3', '6–7'],
    isCompleteFromOne: false,
  });

  assert.equal(computeSeasonCoverageSummary([]), null);
});

test('normalizeAndSortSeriesEpisodes picks 1TamilMV/isaiDub 1080p over NetMirror 480p/720p while keeping NetMirror 1080p #1', () => {
  const mkEp = (
    id: string,
    sourceAddon: string,
    qualityLabel: string,
    pendingResolveUrl?: string,
    infoHash?: string
  ): SeriesEpisodeOption => ({
    id,
    season: 1,
    episode: 1,
    label: 'Episode 1',
    qualityLabel,
    audioLabel: 'Tamil',
    audioLanguages: ['Tamil'],
    infoHash: infoHash ?? '',
    filename: `Show.S01E01.${qualityLabel}.mp4`,
    stream: makeStream({
      id: `st_${id}`,
      sourceAddon,
      providerName: sourceAddon,
      qualityLabel,
      pendingResolveUrl,
      infoHash,
    }),
  });

  const nm480 = mkEp('nm_480', 'NetMirror Direct', '480p', 'https://netmirror.movie/api/download-info?q=480p');
  const nm720 = mkEp('nm_720', 'NetMirror Direct', '720p', 'https://netmirror.movie/api/download-info?q=720p');
  const tmv1080 = mkEp('tmv_1080', '1TamilMV Series', '1080p', undefined, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  const idb1080 = mkEp('idb_1080', 'isaiDub Direct', '1080p', 'https://isaidubmovies.com/download/99');
  const nm1080 = mkEp('nm_1080', 'NetMirror Direct', '1080p', 'https://netmirror.movie/api/download-info?q=1080p');

  const withoutNm1080 = normalizeAndSortSeriesEpisodes([nm480, nm720, tmv1080, idb1080], {
    requestedQuality: '1080p',
  });
  assert.equal(withoutNm1080.episodes[0].id, 'idb_1080');

  const withTmvOnly = normalizeAndSortSeriesEpisodes([nm480, nm720, tmv1080], {
    requestedQuality: '1080p',
  });
  assert.equal(withTmvOnly.episodes[0].id, 'tmv_1080');

  const withNm1080 = normalizeAndSortSeriesEpisodes([nm480, tmv1080, idb1080, nm1080], {
    requestedQuality: '1080p',
  });
  assert.equal(withNm1080.episodes[0].id, 'nm_1080');
});

test('category priority picks NetMirror -> 1TamilMV for Movie, NetMirror -> isaiDub for Dubbed Series, and NetMirror -> Moviesda for Tamil Series', () => {
  const netMirror = makeStream({
    id: 'nm_1080',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=1080p',
  });
  const isaiDub = makeStream({
    id: 'idb_720',
    sourceAddon: 'isaiDub Direct',
    providerName: 'isaiDub',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://isaidubmovies.com/download/42',
  });
  const moviesda = makeStream({
    id: 'mda_720',
    sourceAddon: 'Moviesda Direct',
    providerName: 'Moviesda',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://moviesda37.com/download/88',
  });
  const tmvDirect = makeStream({
    id: 'tmv_direct',
    sourceAddon: '1TamilMV · Direct',
    providerName: '1TamilMV',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view',
    isGoogleDrive: true,
  });
  const tmvTorrent = makeStream({
    id: 'tmv_torrent',
    sourceAddon: '1TamilMV',
    providerName: '1TamilMV Live',
    qualityLabel: '1080p',
    infoHash: 'cccccccccccccccccccccccccccccccccccccccc',
    seeders: 45,
  });

  assert.equal(is1TamilMvStream(tmvDirect), true);
  assert.equal(isIsaiDubStream(isaiDub), true);
  assert.equal(isMoviesdaStream(moviesda), true);
  assert.equal(getStreamPrioritySourceLabel(netMirror), 'NetMirror');
  assert.equal(getStreamPrioritySourceLabel(isaiDub), 'isaiDub');
  assert.equal(getStreamPrioritySourceLabel(moviesda), 'Moviesda');
  assert.equal(getStreamPrioritySourceLabel(tmvTorrent), '1TamilMV');

  // 1. Movie: NetMirror #1, 1TamilMV #2
  assert.equal(
    selectSmartDefaultMovieStream([tmvTorrent, moviesda, isaiDub, tmvDirect, netMirror], { category: 'movie' })?.id,
    'nm_1080'
  );
  assert.equal(
    selectSmartDefaultMovieStream([tmvTorrent, moviesda, isaiDub, tmvDirect], { category: 'movie' })?.id,
    'tmv_direct'
  );
  assert.equal(
    selectSmartDefaultMovieStream([moviesda, isaiDub, tmvTorrent], { category: 'movie' })?.id,
    'tmv_torrent'
  );

  // 2. Dubbed Series: NetMirror #1, isaiDub #2, 1TamilMV #3
  assert.equal(
    selectSmartDefaultMovieStream([tmvDirect, isaiDub, moviesda, netMirror], { category: 'dubbed_series' })?.id,
    'nm_1080'
  );
  assert.equal(
    selectSmartDefaultMovieStream([tmvDirect, moviesda, isaiDub], { category: 'dubbed_series' })?.id,
    'idb_720'
  );
  assert.equal(
    selectSmartDefaultMovieStream([moviesda, tmvTorrent, tmvDirect], { category: 'dubbed_series' })?.id,
    'tmv_direct'
  );

  // 3. Tamil Series: NetMirror #1, Moviesda #2, 1TamilMV #3
  assert.equal(
    selectSmartDefaultMovieStream([tmvDirect, isaiDub, moviesda, netMirror], { category: 'tamil_series' })?.id,
    'nm_1080'
  );
  assert.equal(
    selectSmartDefaultMovieStream([tmvDirect, isaiDub, moviesda], { category: 'tamil_series' })?.id,
    'mda_720'
  );
  assert.equal(
    selectSmartDefaultMovieStream([isaiDub, tmvTorrent, tmvDirect], { category: 'tamil_series' })?.id,
    'tmv_direct'
  );

  // List ordering tiers (higher tier sorts earlier in list)
  const movieSorted = [tmvTorrent, moviesda, isaiDub, tmvDirect, netMirror].sort(
    (a, b) => getStreamPriorityTier(b, 'movie') - getStreamPriorityTier(a, 'movie')
  );
  assert.deepEqual(
    movieSorted.map((s) => s.id),
    ['nm_1080', 'tmv_direct', 'tmv_torrent', 'mda_720', 'idb_720']
  );
});

test('normalizeAndSortSeriesEpisodes enforces NetMirror -> isaiDub -> 1TamilMV for dubbed series and NetMirror -> Moviesda -> 1TamilMV for tamil series', () => {
  const mkEp = (
    id: string,
    sourceAddon: string,
    qualityLabel: string,
    pendingResolveUrl?: string,
    infoHash?: string
  ): SeriesEpisodeOption => ({
    id,
    season: 1,
    episode: 1,
    label: 'Episode 1',
    qualityLabel,
    audioLabel: 'Tamil',
    audioLanguages: ['Tamil'],
    infoHash: infoHash ?? '',
    filename: `Show.S01E01.${qualityLabel}.mp4`,
    stream: makeStream({
      id: `st_${id}`,
      sourceAddon,
      providerName: sourceAddon,
      qualityLabel,
      pendingResolveUrl,
      infoHash,
    }),
  });

  const nm720 = mkEp('nm_720', 'NetMirror Direct', '720p', 'https://netmirror.movie/api/download-info?q=720p');
  const idb720 = mkEp('idb_720', 'isaiDub Direct', '720p', 'https://isaidubmovies.com/download/12');
  const mda720 = mkEp('mda_720', 'Moviesda Direct', '720p', 'https://moviesda37.com/download/12');
  const tmv1080 = mkEp('tmv_1080', '1TamilMV Series', '1080p', undefined, 'dddddddddddddddddddddddddddddddddddddddd');

  // Dubbed Series: NetMirror beats all, isaiDub beats 1TamilMV & Moviesda, 1TamilMV beats Moviesda
  assert.equal(
    normalizeAndSortSeriesEpisodes([tmv1080, mda720, idb720, nm720], { seriesCategory: 'dubbed' }).episodes[0].id,
    'nm_720'
  );
  assert.equal(
    normalizeAndSortSeriesEpisodes([tmv1080, mda720, idb720], { seriesCategory: 'dubbed' }).episodes[0].id,
    'idb_720'
  );
  assert.equal(
    normalizeAndSortSeriesEpisodes([mda720, tmv1080], { seriesCategory: 'dubbed' }).episodes[0].id,
    'tmv_1080'
  );

  // Tamil Series: NetMirror beats all, Moviesda beats 1TamilMV & isaiDub, 1TamilMV beats isaiDub
  assert.equal(
    normalizeAndSortSeriesEpisodes([tmv1080, idb720, mda720, nm720], { seriesCategory: 'tamil' }).episodes[0].id,
    'nm_720'
  );
  assert.equal(
    normalizeAndSortSeriesEpisodes([tmv1080, idb720, mda720], { seriesCategory: 'tamil' }).episodes[0].id,
    'mda_720'
  );
  assert.equal(
    normalizeAndSortSeriesEpisodes([idb720, tmv1080], { seriesCategory: 'tamil' }).episodes[0].id,
    'tmv_1080'
  );
});

test('is1080pQuality and cleanQualityBadge recognize 1080p labels including torrent fallbacks and reject other resolutions', () => {
  assert.equal(is1080pQuality('1080p'), true);
  assert.equal(is1080pQuality('1080P'), true);
  assert.equal(is1080pQuality('1080p [Torrent Link Fallback]'), true);
  assert.equal(cleanQualityBadge('1080p [Torrent Link Fallback]'), '1080p');
  assert.equal(is1080pQuality('720p'), false);
  assert.equal(is1080pQuality('360p'), false);
  assert.equal(is1080pQuality('4K'), false);
  assert.equal(is1080pQuality('2160p'), false);
});

test('selectSmartDefaultMovieStream with lock1080p strictly plays 1080p only across Movie, Dubbed Series, and Tamil Series', () => {
  const nm360 = makeStream({
    id: 'nm_360',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror',
    qualityLabel: '360p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=360p',
  });
  const nm720 = makeStream({
    id: 'nm_720',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=720p',
  });
  const nm1080 = makeStream({
    id: 'nm_1080',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=1080p',
  });
  const idb1080 = makeStream({
    id: 'idb_1080',
    sourceAddon: 'isaiDub Direct',
    providerName: 'isaiDub',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://isaidubmovies.com/download/1080',
  });
  const mda720 = makeStream({
    id: 'mda_720',
    sourceAddon: 'Moviesda Direct',
    providerName: 'Moviesda',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://moviesda37.com/download/720',
  });
  const tmv1080Fallback = makeStream({
    id: 'tmv_1080_tor',
    sourceAddon: '1TamilMV Live',
    providerName: '1TamilMV',
    qualityLabel: '1080p [Torrent Link Fallback]',
    infoHash: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    seeders: 40,
  });
  const uhd4k = makeStream({
    id: 'nm_4k',
    sourceAddon: 'NetMirror Direct',
    providerName: 'NetMirror',
    qualityLabel: '4K',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=4K',
  });

  // Movie: NetMirror 360p/720p skipped -> 1TamilMV 1080p selected
  assert.equal(
    selectSmartDefaultMovieStream([nm360, nm720, uhd4k, tmv1080Fallback], {
      category: 'movie',
      lock1080p: true,
    })?.id,
    'tmv_1080_tor'
  );
  // Movie: NetMirror 1080p wins when available
  assert.equal(
    selectSmartDefaultMovieStream([nm360, tmv1080Fallback, nm1080], {
      category: 'movie',
      lock1080p: true,
    })?.id,
    'nm_1080'
  );
  // Dubbed Series: NetMirror 720p skipped -> isaiDub 1080p beats 1TamilMV 1080p
  assert.equal(
    selectSmartDefaultMovieStream([nm720, tmv1080Fallback, idb1080], {
      category: 'dubbed_series',
      lock1080p: true,
    })?.id,
    'idb_1080'
  );
  // Tamil Series: NetMirror 720p & Moviesda 720p skipped -> 1TamilMV 1080p selected
  assert.equal(
    selectSmartDefaultMovieStream([nm720, mda720, tmv1080Fallback], {
      category: 'tamil_series',
      lock1080p: true,
    })?.id,
    'tmv_1080_tor'
  );
  // Zero 1080p streams -> returns null (Play Video locked)
  assert.equal(
    selectSmartDefaultMovieStream([nm360, nm720, mda720, uhd4k], {
      category: 'movie',
      lock1080p: true,
    }),
    null
  );
});

test('buildOrderedMovieFallbackCandidates with lock1080p excludes non-1080p failover mirrors', () => {
  const nm1080 = makeStream({
    id: 'nm_1080',
    sourceAddon: 'NetMirror Direct',
    qualityLabel: '1080p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=1080p',
  });
  const nm720 = makeStream({
    id: 'nm_720',
    sourceAddon: 'NetMirror Direct',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=720p',
  });
  const tmv1080 = makeStream({
    id: 'tmv_1080',
    sourceAddon: '1TamilMV Live',
    qualityLabel: '1080p [Torrent Link Fallback]',
    infoHash: 'ffffffffffffffffffffffffffffffffffffffff',
    seeders: 30,
  });
  const uhd4k = makeStream({
    id: 'nm_4k',
    qualityLabel: '4K',
    directUrl: 'https://cdn.example.com/4k.mp4',
  });

  const strictCandidates = buildOrderedMovieFallbackCandidates(
    nm1080,
    [nm720, uhd4k, tmv1080],
    6,
    { lock1080p: true }
  );
  assert.deepEqual(
    strictCandidates.map((s) => s.id),
    ['nm_1080', 'tmv_1080']
  );
});

test('selectStrict1080pSeriesPlayTarget plays 1080p Ep 1, falls back to 1080p stream pack when Ep 1 is 720p, and returns null if no 1080p exists', () => {
  const mkEp = (id: string, qualityLabel: string, episode = 1): SeriesEpisodeOption => ({
    id,
    season: 1,
    episode,
    label: `Episode ${episode}`,
    qualityLabel,
    audioLabel: 'Tamil',
    audioLanguages: ['Tamil'],
    infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    filename: `Show.S01E0${episode}.${qualityLabel}.mp4`,
    stream: makeStream({
      id: `st_${id}`,
      sourceAddon: 'Moviesda Direct',
      qualityLabel,
      pendingResolveUrl: 'https://moviesda37.com/dl/1',
    }),
  });

  const ep1080 = mkEp('ep_1080', '1080p', 1);
  const ep720 = mkEp('ep_720', '720p', 1);
  const tmvEpPack1080 = makeStream({
    id: 'tmv_pack_1080',
    sourceAddon: '1TamilMV Live',
    providerName: '1TamilMV',
    displayTitle: 'Police Police (2025) EP (01-04) 1080p WEB-DL Tamil',
    title: 'Police Police (2025) EP (01-04) 1080p',
    qualityLabel: '1080p [Torrent Link Fallback]',
    infoHash: '1212121212121212121212121212121212121212',
    seeders: 50,
  });
  const nm720Stream = makeStream({
    id: 'nm_720',
    sourceAddon: 'NetMirror Direct',
    qualityLabel: '720p',
    pendingResolveUrl: 'https://netmirror.movie/api/download-info?q=720p',
  });

  const resEp = selectStrict1080pSeriesPlayTarget([ep1080], [tmvEpPack1080], {
    category: 'tamil_series',
  });
  assert.equal(resEp?.kind, 'episode');

  const resPack = selectStrict1080pSeriesPlayTarget([ep720], [nm720Stream, tmvEpPack1080], {
    category: 'tamil_series',
  });
  assert.equal(resPack?.kind, 'stream');
  if (resPack?.kind === 'stream') {
    assert.equal(resPack.stream.id, 'tmv_pack_1080');
  }

  const resNone = selectStrict1080pSeriesPlayTarget([ep720], [nm720Stream], {
    category: 'tamil_series',
  });
  assert.equal(resNone, null);
});



