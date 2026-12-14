import test from 'node:test';
import assert from 'node:assert/strict';
import type { MovieStreamOption } from './moviesTypes.ts';
import {
  buildOrderedMovieFallbackCandidates,
  formatMovieSourceShortLabel,
  resolveNextMovieCandidateIndex,
} from './moviePlaybackUtils.ts';

function makeStream(overrides: Partial<MovieStreamOption>): MovieStreamOption {
  return {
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
