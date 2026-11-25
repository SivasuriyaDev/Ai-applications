import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIDEO_PICTURE_SETTINGS,
  applyColorProfilePreset,
  buildVideoFilterCss,
  buildVideoTransformCss,
  computeLibraryOverviewStats,
  computeTimelineMarkers,
  cycleVideoColorProfile,
  estimateBitrateLabel,
  filterSubtitleTranscript,
  findNearestBookmarkAtTime,
  formatRemainingTime,
  matchesSmartLibraryFilter,
} from './cinemaStudio';
import type { MediaItem, MediaPlaylist } from '../types/media';

const SAMPLE_ITEMS: MediaItem[] = [
  {
    id: 'vid-1',
    title: 'Alpine 4K',
    filename: 'alpine.mkv',
    folder: 'Cinema',
    kind: 'video',
    durationSec: 400,
    resumeSec: 120,
    sizeBytes: 2_000_000_000,
    resolution: '3840x2160',
    codec: 'HEVC',
    dateAdded: '2026-11-16',
    isPrivate: false,
    isFavorite: true,
    audioTracks: ['English Atmos'],
    defaultSubtitles: [],
    bookmarks: [
      { id: 'b1', timeSec: 40, label: 'Opening', createdAt: '2026-11-16' },
      { id: 'b2', timeSec: 200, label: 'Climax', createdAt: '2026-11-16' },
    ],
  },
  {
    id: 'vid-2',
    title: 'Fresh Clip',
    filename: 'fresh.mp4',
    folder: 'Cinema',
    kind: 'video',
    durationSec: 200,
    resumeSec: 0,
    sizeBytes: 500_000_000,
    resolution: '1920x1080',
    codec: 'H.264',
    dateAdded: '2026-11-15',
    isPrivate: false,
    isFavorite: false,
    audioTracks: ['English'],
    defaultSubtitles: [],
  },
  {
    id: 'aud-1',
    title: 'Lo-Fi Master',
    filename: 'lofi.flac',
    folder: 'Music',
    kind: 'audio',
    durationSec: 240,
    resumeSec: 0,
    sizeBytes: 36_000_000,
    resolution: '96kHz FLAC',
    codec: 'FLAC',
    dateAdded: '2026-11-14',
    isPrivate: false,
    isFavorite: true,
    audioTracks: ['FLAC'],
    defaultSubtitles: [],
  },
];

const SAMPLE_PLAYLISTS: MediaPlaylist[] = [
  { id: 'pl-1', name: 'Night Watch', itemIds: ['vid-1', 'aud-1'], createdAt: '2026-11-16' },
];

test('video color grading profiles generate accurate CSS filters and cycle cleanly', () => {
  assert.equal(buildVideoFilterCss(1.0, DEFAULT_VIDEO_PICTURE_SETTINGS), undefined);

  const cinema = applyColorProfilePreset('cinema', false);
  const cinemaFilter = buildVideoFilterCss(1.0, cinema) ?? '';
  assert.ok(cinemaFilter.includes('contrast(114%)'));
  assert.ok(cinemaFilter.includes('saturate(108%)'));
  assert.ok(cinemaFilter.includes('sepia(10%)'));

  const noir = applyColorProfilePreset('noir', true);
  assert.equal(noir.mirrored, true);
  const noirFilter = buildVideoFilterCss(1.0, noir) ?? '';
  assert.ok(noirFilter.includes('grayscale(100%)'));
  assert.ok(noirFilter.includes('contrast(126%)'));

  assert.equal(cycleVideoColorProfile('standard'), 'cinema');
  assert.equal(cycleVideoColorProfile('noir'), 'standard');
});

test('video transform composes zoom, horizontal mirror flip, and rotation cleanly', () => {
  assert.equal(buildVideoTransformCss(1, 0, false), undefined);
  assert.equal(buildVideoTransformCss(1, 0, true), 'scaleX(-1)');
  assert.equal(buildVideoTransformCss(1.5, 90, true), 'scale(1.5) scaleX(-1) rotate(90deg)');
});

test('timeline chapter markers compute clamped percentages and find nearest bookmark', () => {
  const markers = computeTimelineMarkers(SAMPLE_ITEMS[0].bookmarks, 400);
  assert.equal(markers.length, 2);
  assert.equal(markers[0].percent, 10);
  assert.equal(markers[1].percent, 50);

  const near = findNearestBookmarkAtTime(SAMPLE_ITEMS[0].bookmarks, 196, 8);
  assert.equal(near?.label, 'Climax');
  const none = findNearestBookmarkAtTime(SAMPLE_ITEMS[0].bookmarks, 100, 8);
  assert.equal(none, null);
});

test('smart library filters and overview stats compute accurate library metrics', () => {
  assert.equal(
    SAMPLE_ITEMS.filter((i) => matchesSmartLibraryFilter(i, 'videos', SAMPLE_PLAYLISTS)).length,
    2
  );
  assert.equal(
    SAMPLE_ITEMS.filter((i) => matchesSmartLibraryFilter(i, 'in-progress', SAMPLE_PLAYLISTS)).length,
    1
  );
  assert.equal(
    SAMPLE_ITEMS.filter((i) => matchesSmartLibraryFilter(i, 'unwatched', SAMPLE_PLAYLISTS)).length,
    2
  );
  assert.equal(
    SAMPLE_ITEMS.filter((i) => matchesSmartLibraryFilter(i, 'pl-1', SAMPLE_PLAYLISTS)).length,
    2
  );

  const stats = computeLibraryOverviewStats(SAMPLE_ITEMS);
  assert.equal(stats.totalItems, 3);
  assert.equal(stats.videoCount, 2);
  assert.equal(stats.audioCount, 1);
  assert.equal(stats.inProgressCount, 1);
  assert.equal(stats.favoriteCount, 2);
  assert.equal(stats.totalDurationSec, 840);
});

test('bitrate estimation, remaining time formatting, and subtitle transcript search work accurately', () => {
  assert.equal(estimateBitrateLabel(2_000_000_000, 400), '40.0 Mbps');
  assert.equal(estimateBitrateLabel(3_000_000, 240), '100 kbps');
  assert.equal(estimateBitrateLabel(0, 100), 'Variable');

  assert.equal(formatRemainingTime(164, 428), '4m 24s left');
  assert.equal(formatRemainingTime(380, 428), '48s left');
  assert.equal(formatRemainingTime(0, 7500), '2h 5m left');

  const cues = [
    { id: 1, text: 'Station Four opens shutters ahead of the solstice.' },
    { id: 2, text: 'Telemetry locked on northern ridge.' },
  ];
  assert.equal(filterSubtitleTranscript(cues, 'ridge').length, 1);
  assert.equal(filterSubtitleTranscript(cues, '').length, 2);
});
