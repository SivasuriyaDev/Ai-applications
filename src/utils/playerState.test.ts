import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveCue,
  formatDuration,
  formatFileSize,
  formatTimeDelta,
  parseSubtitles,
} from './subtitles';
import {
  ATMOS_MODE_PRESETS,
  DEFAULT_SOUND_ALIVE_PROFILE,
  EQ_BANDS,
  EQ_PRESETS,
  SPEED_STEPS,
  addBookmarkToItem,
  applyAtmosModePreset,
  applySoundAlivePreset,
  buildMediaSessionArtwork,
  buildShuffledQueueOrder,
  canAttachWebAudioElementSource,
  clampResumePosition,
  clampVideoZoom,
  computeAtmosDspParameters,
  computeBrightnessBarPercent,
  computeBrightnessFromDrag,
  computeBufferedAheadPercent,
  computeEffectiveEqGains,
  computeHeadphoneDeepBassCurve,
  computePerceptualGain,
  computePerceptualMediaVolume,
  computeResumePercent,
  computeSeekFromDrag,
  computeVolumeBarPercent,
  computeVolumeFromDrag,
  createConcertHallImpulseData,
  createPlaylist,
  createSilentWavDataUrl,
  createSpeakerVirtualBassCurve,
  createTubeWarmthCurve,
  cycleAspectMode,
  cycleDecoderMode,
  cycleRepeatMode,
  cycleVideoZoomPreset,
  deleteFolderGroup,
  deleteMediaItems,
  deletePlaylist,
  diagnoseVideoPlaybackError,
  enqueueNextItem,
  evaluateAbRepeat,
  filterMusicLibraryItems,
  getContinueWatchingItems,
  groupMediaByFolder,
  isUnwantedAudioClip,
  moveMediaItemsToFolder,
  removeBookmarkFromItem,
  removeFromQueue,
  reorderQueueItems,
  clearUpcomingQueue,
  isSubtitleFilename,
  matchSidecarSubtitleFilenames,
  renameFolderGroup,
  renameMediaItem,
  resolveAdjacentQueueItemId,
  resolveAtmosTarget,
  resolveInitialResumeSec,
  resolveInitialVideoLoadStage,
  resolveNextVideoFallbackStage,
  resolveTrackDisplayMeta,
  selectLastResumeAudio,
  selectLastResumeItem,
  selectLastResumeVideo,
  setVaultStateForItems,
  shouldKeepPlayingInBackground,
  shouldMinimizeOnBackExit,
  sortMediaItems,
  syncShuffledQueueOrder,
  toggleFavoriteItem,
  toggleItemInPlaylist,
  toggleStringInList,
  validatePinCode,
} from './playerState';
import { classifyMediaExtension } from './storageScanner';
import { buildSpotifyEmbedUrl, parseSpotifyUrlToEmbed } from './spotify';
import {
  extractMediaFromHtml,
  extractYouTubeVideoId,
  inferStreamFormat,
  isSafeExternalHttpUrl,
  parseDownloaderInput,
  sanitizeDownloadFilename,
  sanitizeDownloadFilenameForMode,
} from './videoExtractor';
import type { MediaItem } from '../types/media';

test('parses SRT and WebVTT subtitles accurately', () => {
  const srt = `1
00:00:01,000 --> 00:00:04,500
Welcome to Alpine Ridge.

2
00:00:05,200 --> 00:00:08,000
<i>Notice the glacial river below.</i>`;

  const cues = parseSubtitles(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 4500);
  assert.equal(cues[0].text, 'Welcome to Alpine Ridge.');
  assert.equal(cues[1].text, 'Notice the glacial river below.');

  const vtt = `WEBVTT

00:02.000 --> 00:06.000 align:middle
Tokyo twilight reflections.`;
  const vttCues = parseSubtitles(vtt);
  assert.equal(vttCues.length, 1);
  assert.equal(vttCues[0].startMs, 2000);
  assert.equal(vttCues[0].endMs, 6000);
});

test('resolves active cue with positive and negative sync offsets', () => {
  const cues = [
    { id: 1, startMs: 2000, endMs: 5000, text: 'First line' },
    { id: 2, startMs: 6000, endMs: 9000, text: 'Second line' },
  ];

  assert.equal(findActiveCue(cues, 3000, 0)?.text, 'First line');
  assert.equal(findActiveCue(cues, 3000, 1500), null);
  assert.equal(findActiveCue(cues, 4000, 1500)?.text, 'First line');
});

test('formats durations, deltas, and file sizes consistently', () => {
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(3661), '1:01:01');
  assert.equal(formatTimeDelta(15), '+00:15');
  assert.equal(formatTimeDelta(-10), '-00:10');
  assert.equal(formatFileSize(512 * 1024 * 1024), '512.0 MB');
  assert.equal(formatFileSize(2 * 1024 * 1024 * 1024), '2.00 GB');
});

test('computes gesture brightness, 200% HW+ volume boost, and seek scrub', () => {
  const brighter = computeBrightnessFromDrag(1.0, -100, 600);
  assert.ok(brighter > 1.0 && brighter <= 1.5);

  const hwMax = computeVolumeFromDrag(90, -400, 600, 'HW');
  assert.equal(hwMax, 100);

  const hwPlusBoost = computeVolumeFromDrag(100, -300, 600, 'HW+');
  assert.equal(hwPlusBoost, 200);

  const seekForward = computeSeekFromDrag(20, 200, 1000, 120);
  assert.ok(seekForward > 20 && seekForward <= 120);
});

test('evaluates A-B repeat, 10-band EQ, speed steps, and aspect cycling', () => {
  assert.equal(evaluateAbRepeat(14.5, 10, 15), null);
  assert.equal(evaluateAbRepeat(15.1, 10, 15), 10);
  assert.equal(evaluateAbRepeat(16, 15, 10), null);

  assert.equal(EQ_BANDS.length, 10);
  assert.ok(EQ_PRESETS.every((p) => p.gains.length === 10));
  assert.equal(SPEED_STEPS[0], 0.25);
  assert.equal(SPEED_STEPS[SPEED_STEPS.length - 1], 4.0);

  assert.equal(cycleAspectMode('fit'), 'fill');
  assert.equal(cycleAspectMode('crop'), '16:9');
  assert.equal(cycleAspectMode('16:9'), '4:3');
  assert.equal(cycleAspectMode('100%'), 'fit');
  assert.equal(cycleDecoderMode('HW'), 'HW+');
  assert.equal(cycleDecoderMode('SW'), 'HW');
});

test('groups media by folder with video/audio counts and sorts cleanly', () => {
  const sample: MediaItem[] = [
    {
      id: '1',
      title: 'Beta',
      filename: 'beta.mp4',
      folder: 'Movies',
      kind: 'video',
      durationSec: 120,
      resumeSec: 0,
      sizeBytes: 2000,
      resolution: '1920x1080',
      codec: 'H.264',
      dateAdded: '2026-10-01',
      thumbnailUrl: '/thumb1.jpg',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: '2',
      title: 'Alpha',
      filename: 'alpha.mp4',
      folder: 'Camera',
      kind: 'video',
      durationSec: 45,
      resumeSec: 0,
      sizeBytes: 5000,
      resolution: '3840x2160',
      codec: 'HEVC',
      dateAdded: '2026-10-02',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: '3',
      title: 'Gamma Dubbed',
      filename: 'gamma.flac',
      folder: 'Movies',
      kind: 'audio',
      durationSec: 60,
      resumeSec: 0,
      sizeBytes: 1500,
      resolution: 'FLAC Audio',
      codec: 'FLAC',
      dateAdded: '2026-10-03',
      isPrivate: false,
      audioTracks: ['Tamil'],
      defaultSubtitles: [],
    },
  ];

  const folders = groupMediaByFolder(sample);
  assert.equal(folders.length, 2);
  assert.equal(folders[0].name, 'Camera');
  assert.equal(folders[1].name, 'Movies');
  assert.equal(folders[1].videoCount, 1);
  assert.equal(folders[1].audioCount, 1);
  assert.equal(folders[1].previewThumbnailUrl, '/thumb1.jpg');

  const byTitle = sortMediaItems(sample, 'title', 'asc');
  assert.equal(byTitle[0].title, 'Alpha');

  const bySizeDesc = sortMediaItems(sample, 'size', 'desc');
  assert.equal(bySizeDesc[0].id, '2');

  assert.equal(validatePinCode('1234'), true);
  assert.equal(validatePinCode('12a4'), false);
  assert.equal(validatePinCode('123'), false);
});

test('classifies all supported video and audio formats accurately', () => {
  assert.deepEqual(classifyMediaExtension('movie.mkv'), { kind: 'video', codec: 'MKV' });
  assert.deepEqual(classifyMediaExtension('clip.m2ts'), { kind: 'video', codec: 'M2TS' });
  assert.deepEqual(classifyMediaExtension('master.flac'), { kind: 'audio', codec: 'FLAC' });
  assert.deepEqual(classifyMediaExtension('voice.opus'), { kind: 'audio', codec: 'OPUS' });
  assert.deepEqual(classifyMediaExtension('surround.ac3'), { kind: 'audio', codec: 'AC3' });
  assert.deepEqual(classifyMediaExtension('atmos.eac3'), { kind: 'audio', codec: 'EAC3' });
  assert.deepEqual(classifyMediaExtension('concert.dts'), { kind: 'audio', codec: 'DTS' });
  assert.deepEqual(classifyMediaExtension('hd.dtshd'), { kind: 'audio', codec: 'DTSHD' });
  assert.deepEqual(classifyMediaExtension('studio.truehd'), { kind: 'audio', codec: 'TRUEHD' });
  assert.deepEqual(classifyMediaExtension('track.alac'), { kind: 'audio', codec: 'ALAC' });
  assert.deepEqual(classifyMediaExtension('archive.ape'), { kind: 'audio', codec: 'APE' });
  assert.deepEqual(classifyMediaExtension('wavpack.wv'), { kind: 'audio', codec: 'WV' });
  assert.deepEqual(classifyMediaExtension('matroska.mka'), { kind: 'audio', codec: 'MKA' });
  assert.deepEqual(classifyMediaExtension('notes.txt'), null);
});

test('parses Spotify Web URLs and URIs into dark theme embed URLs', () => {
  const track = parseSpotifyUrlToEmbed(
    'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc123'
  );
  assert.equal(track?.type, 'track');
  assert.equal(track?.id, '4cOdK2wGLETKBW3PvgPWqT');
  assert.equal(
    track?.embedUrl,
    'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT?utm_source=generator&theme=0'
  );

  const intlPlaylist = parseSpotifyUrlToEmbed(
    'https://open.spotify.com/intl-ta/playlist/37i9dQZF1DX1i3hvzHpcQV'
  );
  assert.equal(intlPlaylist?.type, 'playlist');
  assert.equal(intlPlaylist?.id, '37i9dQZF1DX1i3hvzHpcQV');

  const uri = parseSpotifyUrlToEmbed('spotify:album:1ATL5GLyefJaxhQzSPVrLX');
  assert.equal(uri?.type, 'album');
  assert.equal(uri?.id, '1ATL5GLyefJaxhQzSPVrLX');

  assert.equal(parseSpotifyUrlToEmbed('https://example.com/not-spotify'), null);
  assert.equal(
    buildSpotifyEmbedUrl('playlist', '37i9dQZF1DXcBWIGoYBM5M'),
    'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0'
  );
});

test('parses direct URLs, embed iframe snippets, and blocks unsafe private hosts', () => {
  assert.equal(isSafeExternalHttpUrl('https://cdn.example.com/movie_1080p.mp4'), true);
  assert.equal(isSafeExternalHttpUrl('http://127.0.0.1:8080/secret.mp4'), false);
  assert.equal(isSafeExternalHttpUrl('http://localhost/video.mp4'), false);
  assert.equal(isSafeExternalHttpUrl('http://192.168.1.10/cam.mp4'), false);
  assert.equal(isSafeExternalHttpUrl('file:///etc/passwd'), false);

  const iframeInput =
    '<iframe src="https://player.example.com/embed/abc?autoplay=1&amp;ref=mx" allowfullscreen></iframe>';
  const parsedIframe = parseDownloaderInput(iframeInput);
  assert.equal(parsedIframe.wasEmbedSnippet, true);
  assert.equal(parsedIframe.targetUrl, 'https://player.example.com/embed/abc?autoplay=1&ref=mx');

  const directInput = parseDownloaderInput('  https://media.example.com/clip.mp4  ');
  assert.equal(directInput.wasEmbedSnippet, false);
  assert.equal(directInput.targetUrl, 'https://media.example.com/clip.mp4');

  const blockedInput = parseDownloaderInput('<iframe src="http://10.0.0.5/internal"></iframe>');
  assert.equal(blockedInput.targetUrl, null);
});

test('extracts HTML5 video sources, OpenGraph tags, JSON-LD, escaped JS URLs, and nested iframes', () => {
  const sampleHtml = `
    <html>
      <head>
        <meta property="og:title" content="Sample Mountain Trailer &amp; Demo" />
        <meta property="og:video" content="https://cdn.example.com/trailer_1080p.mp4" />
      </head>
      <body>
        <video><source src="/streams/master.m3u8" type="application/x-mpegURL" /></video>
        <script>
          const cfg = { file: "https:\\/\\/cdn.example.com\\/alt_720p.mp4" };
        </script>
        <iframe src="https://embed.example.com/v/999"></iframe>
      </body>
    </html>
  `;
  const extracted = extractMediaFromHtml(sampleHtml, 'https://videos.example.com/watch/1');
  assert.equal(extracted.pageTitle, 'Sample Mountain Trailer & Demo');
  assert.equal(extracted.embedUrls.length, 1);
  assert.equal(extracted.embedUrls[0], 'https://embed.example.com/v/999');
  assert.equal(extracted.streams.length, 3);
  assert.equal(extracted.streams[0].qualityLabel, '1080p HD');
  assert.equal(extracted.streams[1].url, 'https://videos.example.com/streams/master.m3u8');
  assert.equal(extracted.streams[1].kind, 'hls');
  assert.equal(extracted.streams[2].url, 'https://cdn.example.com/alt_720p.mp4');

  assert.deepEqual(inferStreamFormat('https://cdn.example.com/live/index.m3u8'), {
    kind: 'hls',
    formatLabel: 'HLS -> MP4',
    isDirectDownload: true,
  });
  assert.equal(sanitizeDownloadFilename('My Video: 4K! (2026)', 'mp4'), 'My_Video_4K_2026.mp4');
  assert.equal(sanitizeDownloadFilename('Stream Clip', 'hls'), 'Stream_Clip.mp4');

  assert.equal(
    extractYouTubeVideoId('https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=12s'),
    'aqz-KE-bpKQ'
  );
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=xyz'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.equal(extractYouTubeVideoId('https://example.com/watch?v=aqz-KE-bpKQ'), null);

  assert.equal(
    sanitizeDownloadFilenameForMode('Concert.webm', 'audio-mp3', 'webm'),
    'Concert.mp3'
  );
  assert.equal(
    sanitizeDownloadFilenameForMode('Lecture Video', 'audio-m4a', 'mp4'),
    'Lecture_Video.m4a'
  );
  assert.equal(
    sanitizeDownloadFilenameForMode('Clip.ts', 'video-mkv', 'mp4'),
    'Clip.mkv'
  );

  assert.equal(computeBrightnessBarPercent(0.15), 0);
  assert.equal(computeBrightnessBarPercent(1.5), 100);
  assert.equal(computeVolumeBarPercent(100, 'HW+'), 50);
  assert.equal(computeVolumeBarPercent(100, 'HW'), 100);
});

test('handles favorites, bookmarks, playlists, queue, folder edits, and continue watching', () => {
  const sample: MediaItem[] = [
    {
      id: 'v1',
      title: 'Intro Clip',
      filename: 'intro.mp4',
      folder: 'Movies',
      kind: 'video',
      durationSec: 120,
      resumeSec: 45,
      sizeBytes: 1000,
      resolution: '1080p',
      codec: 'H.264',
      dateAdded: '2026-10-01',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: 'v2',
      title: 'Ending Scene',
      filename: 'ending.mp4',
      folder: 'Movies',
      kind: 'video',
      durationSec: 200,
      resumeSec: 199,
      sizeBytes: 2000,
      resolution: '4K',
      codec: 'HEVC',
      dateAdded: '2026-10-03',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: 'v3',
      title: 'Mid Clip',
      filename: 'mid.mp4',
      folder: 'Camera',
      kind: 'video',
      durationSec: 300,
      resumeSec: 120,
      sizeBytes: 3000,
      resolution: '1080p',
      codec: 'H.264',
      dateAdded: '2026-10-04',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
  ];

  // Rename & move & vault & favorite
  const renamed = renameMediaItem(sample, 'v1', '  Opening Scene  ');
  assert.equal(renamed[0].title, 'Opening Scene');
  const moved = moveMediaItemsToFolder(renamed, new Set(['v1']), 'Cinema');
  assert.equal(moved[0].folder, 'Cinema');
  const vaulted = setVaultStateForItems(moved, ['v1'], true);
  assert.equal(vaulted[0].isPrivate, true);
  const faved = toggleFavoriteItem(vaulted, 'v2');
  assert.equal(faved[1].isFavorite, true);

  // Bookmarks
  const withBm = addBookmarkToItem(
    addBookmarkToItem(faved, 'v1', 80, 'Climax'),
    'v1',
    15,
    'Hook'
  );
  assert.equal(withBm[0].bookmarks?.length, 2);
  assert.equal(withBm[0].bookmarks?.[0].timeSec, 15);
  const bmId = withBm[0].bookmarks![0].id;
  const afterRemoveBm = removeBookmarkFromItem(withBm, 'v1', bmId);
  assert.equal(afterRemoveBm[0].bookmarks?.length, 1);
  assert.equal(afterRemoveBm[0].bookmarks?.[0].label, 'Climax');

  // Folder rename & delete
  const folderRenamed = renameFolderGroup(sample, 'Movies', 'Films');
  assert.equal(folderRenamed[0].folder, 'Films');
  assert.equal(folderRenamed[1].folder, 'Films');
  const { remaining, removedIds } = deleteFolderGroup(folderRenamed, 'Films');
  assert.deepEqual(removedIds, ['v1', 'v2']);
  assert.equal(remaining.length, 1);
  assert.equal(deleteMediaItems(sample, ['v2']).length, 2);

  // Continue watching excludes near-finished items (v2 at 199/200) and orders newest first
  const cw = getContinueWatchingItems(sample, 3);
  assert.deepEqual(
    cw.map((m) => m.id),
    ['v3', 'v1']
  );

  // Playlists
  const pls = createPlaylist([], 'Road Trip');
  assert.equal(pls.length, 1);
  assert.equal(pls[0].name, 'Road Trip');
  const toggledIn = toggleItemInPlaylist(pls, pls[0].id, 'v1');
  assert.deepEqual(toggledIn[0].itemIds, ['v1']);
  const toggledOut = toggleItemInPlaylist(toggledIn, pls[0].id, 'v1');
  assert.deepEqual(toggledOut[0].itemIds, []);
  assert.equal(deletePlaylist(toggledOut, pls[0].id).length, 0);

  // Queue
  const q1 = enqueueNextItem(['v1', 'v3'], 'v2', 'v1');
  assert.deepEqual(q1, ['v1', 'v2', 'v3']);
  assert.deepEqual(removeFromQueue(q1, 'v2'), ['v1', 'v3']);
  assert.deepEqual(reorderQueueItems(q1, 2, 1), ['v1', 'v3', 'v2']);
  assert.deepEqual(clearUpcomingQueue(q1, 'v2'), ['v2']);
  assert.deepEqual(clearUpcomingQueue(q1), []);
});

test('filters unwanted short audio clips, voice notes, and manually hidden tracks/folders', () => {
  const audioSample: MediaItem[] = [
    {
      id: 'a1',
      title: 'Studio FLAC Track',
      filename: 'track.flac',
      folder: 'Music',
      kind: 'audio',
      durationSec: 240,
      resumeSec: 0,
      sizeBytes: 30_000_000,
      resolution: 'FLAC',
      codec: 'FLAC',
      dateAdded: '2026-11-16',
      isPrivate: false,
      audioTracks: ['Default'],
      defaultSubtitles: [],
    },
    {
      id: 'a2',
      title: 'Galaxy Notification Ping',
      filename: 'ping.ogg',
      folder: 'Notifications',
      kind: 'audio',
      durationSec: 4,
      resumeSec: 0,
      sizeBytes: 12_000,
      resolution: 'OGG',
      codec: 'OGG',
      dateAdded: '2026-11-16',
      isPrivate: false,
      audioTracks: ['Default'],
      defaultSubtitles: [],
    },
    {
      id: 'a3',
      title: 'PTT-20261115-WA001',
      filename: 'PTT-20261115-WA001.opus',
      folder: 'WhatsApp Voice Notes',
      kind: 'audio',
      durationSec: 45,
      resumeSec: 0,
      sizeBytes: 90_000,
      resolution: 'OPUS',
      codec: 'OPUS',
      dateAdded: '2026-11-16',
      isPrivate: false,
      audioTracks: ['Default'],
      defaultSubtitles: [],
    },
  ];

  assert.equal(isUnwantedAudioClip(audioSample[0]), false);
  assert.equal(isUnwantedAudioClip(audioSample[1]), true);
  assert.equal(isUnwantedAudioClip(audioSample[2]), true);

  const hiddenIds = new Set(['a1']);
  const hiddenFolders = new Set<string>();
  const toggled = toggleStringInList([], 'a1');
  assert.deepEqual(toggled, ['a1']);
  assert.deepEqual(toggleStringInList(toggled, 'a1'), []);

  const normalView = filterMusicLibraryItems(
    audioSample,
    hiddenIds,
    hiddenFolders,
    true,
    false
  );
  assert.equal(normalView.visible.length, 0);
  assert.equal(normalView.hiddenCount, 3);

  const hiddenView = filterMusicLibraryItems(
    audioSample,
    new Set(),
    new Set(),
    true,
    true
  );
  assert.deepEqual(
    hiddenView.visible.map((m) => m.id),
    ['a2', 'a3']
  );
  assert.equal(hiddenView.hiddenCount, 2);
});

test('resolves folder queue Prev/Next, Shuffle, Repeat modes, Video Zoom, and Background Play policy', () => {
  const queue = ['s1', 's2', 's3'];

  // Repeat mode cycling
  assert.equal(cycleRepeatMode('off'), 'all');
  assert.equal(cycleRepeatMode('all'), 'one');
  assert.equal(cycleRepeatMode('one'), 'off');

  // Linear next & auto-advance with Repeat Off / All / One
  assert.equal(
    resolveAdjacentQueueItemId(queue, 's1', 'next', 'off', false, { isAutoAdvance: true }),
    's2'
  );
  assert.equal(
    resolveAdjacentQueueItemId(queue, 's3', 'next', 'off', false, { isAutoAdvance: true }),
    null
  );
  assert.equal(
    resolveAdjacentQueueItemId(queue, 's3', 'next', 'all', false, { isAutoAdvance: true }),
    's1'
  );
  assert.equal(
    resolveAdjacentQueueItemId(queue, 's2', 'next', 'one', false, { isAutoAdvance: true }),
    's2'
  );

  // Manual previous wraps when at index 0
  assert.equal(
    resolveAdjacentQueueItemId(queue, 's1', 'prev', 'off', false, { isAutoAdvance: false }),
    's3'
  );

  // Shuffle never picks the same song when > 1 tracks exist
  const shuffled = resolveAdjacentQueueItemId(queue, 's2', 'next', 'off', true, {
    isAutoAdvance: false,
    randomFn: () => 0.0,
  });
  assert.notEqual(shuffled, 's2');
  assert.ok(shuffled && queue.includes(shuffled));

  // Video Zoom clamping & presets
  assert.equal(clampVideoZoom(0.4), 1.0);
  assert.equal(clampVideoZoom(4.2), 3.0);
  assert.equal(clampVideoZoom(1.667), 1.67);
  assert.equal(cycleVideoZoomPreset(1.0), 1.25);
  assert.equal(cycleVideoZoomPreset(1.25), 1.5);
  assert.equal(cycleVideoZoomPreset(1.5), 2.0);
  assert.equal(cycleVideoZoomPreset(2.0), 3.0);
  assert.equal(cycleVideoZoomPreset(3.0), 1.0);

  // Background Play policy: music always stays alive, video respects user toggle
  assert.equal(shouldKeepPlayingInBackground('audio', false), true);
  assert.equal(shouldKeepPlayingInBackground('audio', true), true);
  assert.equal(shouldKeepPlayingInBackground('video', false), false);
  assert.equal(shouldKeepPlayingInBackground('video', true), true);
});

test('clamps/resolves video resume positions, back-exit minimize policy, MediaSession artwork & silent WAV', () => {
  // Resume clamping resets near end of finite files (>4s)
  assert.equal(clampResumePosition(42.5, 120), 42.5);
  assert.equal(clampResumePosition(118.5, 120), 0);
  assert.equal(clampResumePosition(-5, 120), 0);
  assert.equal(clampResumePosition(75, 0), 75);

  // Initial resume resolution handles disabled setting, unknown duration, and near-completion
  assert.equal(resolveInitialResumeSec(164, 512, false), 0);
  assert.equal(resolveInitialResumeSec(164, 512, true), 164);
  assert.equal(resolveInitialResumeSec(511, 512, true), 0);
  assert.equal(resolveInitialResumeSec(90, 0, true), 90);

  // Back-exit minimizes playing music or playing BG-enabled video instead of stopping
  assert.equal(shouldMinimizeOnBackExit('audio', false, true), true);
  assert.equal(shouldMinimizeOnBackExit('audio', false, false), false);
  assert.equal(shouldMinimizeOnBackExit('video', true, true), true);
  assert.equal(shouldMinimizeOnBackExit('video', false, true), false);

  // MediaSession artwork resolves relative URLs against page origin
  assert.deepEqual(buildMediaSessionArtwork(undefined, 'https://mx.example.com'), []);
  assert.deepEqual(
    buildMediaSessionArtwork('/src/assets/images/cover.jpg', 'https://mx.example.com'),
    [{ src: 'https://mx.example.com/src/assets/images/cover.jpg' }]
  );
  assert.deepEqual(
    buildMediaSessionArtwork('https://cdn.example.com/a.jpg', 'https://mx.example.com'),
    [{ src: 'https://cdn.example.com/a.jpg' }]
  );

  // Silent WAV generator produces valid RIFF/WAVE base64 data URI
  const wavUrl = createSilentWavDataUrl(0.25);
  assert.ok(wavUrl.startsWith('data:audio/wav;base64,'));
  const decoded = Buffer.from(wavUrl.replace('data:audio/wav;base64,', ''), 'base64');
  assert.equal(decoded.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(decoded.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(decoded.length, 44 + 2000);
});

test('Samsung SoundAlive presets, contour EQ math, Tube Amp curve, Concert Hall impulse & last resume selection', () => {
  // 12 SoundAlive presets, each with 10 bands
  assert.equal(EQ_PRESETS.length, 12);
  assert.ok(EQ_PRESETS.some((p) => p.id === 'soundalive'));
  assert.ok(EQ_PRESETS.some((p) => p.id === 'concert'));
  assert.ok(EQ_PRESETS.some((p) => p.id === 'tube'));

  // applySoundAlivePreset preserves smartLimiter & crossfadeSec while updating acoustic dials
  const customBase = {
    ...DEFAULT_SOUND_ALIVE_PROFILE,
    smartLimiter: false,
    crossfadeSec: 5 as const,
  };
  const hallProfile = applySoundAlivePreset(customBase, 'concert');
  assert.equal(hallProfile.presetId, 'concert');
  assert.equal(hallProfile.smartLimiter, false);
  assert.equal(hallProfile.crossfadeSec, 5);
  assert.ok(hallProfile.concertHall >= 65);

  // computeEffectiveEqGains boosts low bands with bassBoost and vocal bands with clarity, clamped to [-12, 12]
  const shaped = computeEffectiveEqGains([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 100, 100);
  assert.ok(shaped[0] > 0 && shaped[1] > 0); // Bass bands boosted
  assert.ok(shaped[5] > 0 && shaped[6] > 0); // Vocal presence bands boosted
  const maxed = computeEffectiveEqGains([12, 12, 12, 12, 12, 12, 12, 12, 12, 12], 100, 100);
  assert.ok(maxed.every((g) => g <= 12 && g >= -12));

  // Tube Amp curve is linear at 0% and smoothly saturates within [-1, 1] above 0%
  const linearCurve = createTubeWarmthCurve(0, 129);
  assert.equal(linearCurve.length, 129);
  assert.ok(Math.abs(linearCurve[64]) < 1e-6);
  assert.ok(Math.abs(linearCurve[0] - -1) < 1e-6);
  const warmCurve = createTubeWarmthCurve(80, 129);
  assert.ok(warmCurve.every((v) => v >= -1 && v <= 1));
  assert.ok(warmCurve[96] > linearCurve[96]); // Positive compression lift

  // Concert Hall impulse produces deterministic decaying stereo buffers scaled by intensity
  const impulseLow = createConcertHallImpulseData(8000, 0);
  const impulseHall = createConcertHallImpulseData(8000, 90);
  assert.ok(impulseHall.left.length > 1000);
  assert.equal(impulseHall.left.length, impulseHall.right.length);
  const tailIdx = impulseHall.left.length - 10;
  const earlyEnergyHall = impulseHall.left.slice(0, 200).reduce((s, v) => s + Math.abs(v), 0);
  const earlyEnergyLow = impulseLow.left.slice(0, 200).reduce((s, v) => s + Math.abs(v), 0);
  const tailEnergyHall = impulseHall.left.slice(tailIdx - 200, tailIdx).reduce((s, v) => s + Math.abs(v), 0);
  assert.ok(earlyEnergyHall > earlyEnergyLow);
  assert.ok(earlyEnergyHall > tailEnergyHall * 10);

  // Continue Watching prioritizes most recent lastPlayedAt over dateAdded, and selectLastResumeItem tracks lastPlayedId
  const items: MediaItem[] = [
    {
      id: 'old-date-recent-play',
      title: 'Recent Play',
      filename: 'recent.mp4',
      folder: 'Cinema',
      kind: 'video',
      durationSec: 200,
      resumeSec: 40,
      lastPlayedAt: 2_000_000,
      sizeBytes: 1000,
      resolution: '1080p',
      codec: 'MP4',
      dateAdded: '2026-01-01',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: 'new-date-older-play',
      title: 'Older Play',
      filename: 'older.mp4',
      folder: 'Cinema',
      kind: 'video',
      durationSec: 200,
      resumeSec: 80,
      lastPlayedAt: 1_000_000,
      sizeBytes: 1000,
      resolution: '1080p',
      codec: 'MP4',
      dateAdded: '2026-11-16',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: 'private-play',
      title: 'Secret Clip',
      filename: 'secret.mp4',
      folder: 'Vault',
      kind: 'video',
      durationSec: 120,
      resumeSec: 30,
      lastPlayedAt: 9_000_000,
      sizeBytes: 500,
      resolution: '720p',
      codec: 'MP4',
      dateAdded: '2026-11-17',
      isPrivate: true,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
  ];

  const orderedCw = getContinueWatchingItems(items, 3);
  assert.deepEqual(
    orderedCw.map((m) => m.id),
    ['old-date-recent-play', 'new-date-older-play']
  );

  // Explicit lastPlayedId wins if valid & public
  assert.equal(selectLastResumeItem(items, 'new-date-older-play')?.id, 'new-date-older-play');
  // Falls back to top Continue Watching item if lastPlayedId is private or missing
  assert.equal(selectLastResumeItem(items, 'private-play')?.id, 'old-date-recent-play');
  assert.equal(selectLastResumeItem(items, null)?.id, 'old-date-recent-play');

  assert.equal(computeResumePercent(0, 120), 0);
  assert.equal(computeResumePercent(1, 500), 1);
  assert.equal(computeResumePercent(60, 120), 50);
  assert.equal(computeResumePercent(120, 120), 100);
});

test('perceptual volume gain scaling matches human loudness and Headphone Deep Bass stays subtle & clean', () => {
  // Mute and 0% always produce exact silence
  assert.equal(computePerceptualGain(0, false), 0);
  assert.equal(computePerceptualGain(120, true), 0);
  assert.equal(computePerceptualMediaVolume(0, false), 0);
  assert.equal(computePerceptualMediaVolume(85, true), 0);

  // Every single 1% step from 0% to 200% increases monotonically
  let prev = -1;
  for (let pct = 0; pct <= 200; pct++) {
    const g = computePerceptualGain(pct, false);
    assert.ok(g > prev, `expected gain(${pct}) > gain(${pct - 1})`);
    prev = g;
  }

  // Calibrated anchor points: 50% perceptual (~-11dB), 100% unity (1.0), 150% (~+6dB), 200% (~+12dB)
  const g50 = computePerceptualGain(50, false);
  assert.ok(g50 > 0.24 && g50 < 0.32, `50% should sit near 0.28 perceptual loudness, got ${g50}`);
  assert.equal(computePerceptualGain(100, false), 1);
  const g150 = computePerceptualGain(150, false);
  const g200 = computePerceptualGain(200, false);
  assert.ok(g150 > 1.9 && g150 < 2.1, `150% should be ~2.0 (+6dB), got ${g150}`);
  assert.ok(g200 > 3.9 && g200 < 4.1, `200% should be ~3.98 (+12dB), got ${g200}`);

  // Native HTMLMediaElement volume fallback tracks 0..100% perceptually and clamps at 1.0 above 100%
  assert.equal(computePerceptualMediaVolume(50, false), g50);
  assert.equal(computePerceptualMediaVolume(100, false), 1);
  assert.equal(computePerceptualMediaVolume(180, false), 1);

  // Headphone Deep Bass defaults to effortless 26% so sub stays liquid without pushing speakers
  assert.equal(DEFAULT_SOUND_ALIVE_PROFILE.deepBass, 26);
  assert.deepEqual(computeHeadphoneDeepBassCurve(0), {
    subShelfDb: 0,
    subBodyDb: 0,
    mudCutDb: 0,
  });
  const lightDeep = computeHeadphoneDeepBassCurve(32);
  assert.ok(lightDeep.subShelfDb > 1.5 && lightDeep.subShelfDb < 2.5);
  assert.ok(lightDeep.subBodyDb > 0.5 && lightDeep.subBodyDb < 1.3);
  assert.ok(lightDeep.mudCutDb < 0 && lightDeep.mudCutDb > -1.0);

  // Effective EQ gains incorporate deepBass smoothly in sub bands without altering midrange
  const flatNoDeep = computeEffectiveEqGains([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, 0, 0);
  const flatWithDeep = computeEffectiveEqGains([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0, 0, 50);
  assert.ok(flatWithDeep[0] > flatNoDeep[0]);
  assert.ok(flatWithDeep[1] > flatNoDeep[1]);
  assert.equal(flatWithDeep[5], 0);
});

test('resolves audio track display title and exact file name cleanly across edge cases', () => {
  const studioTrack = resolveTrackDisplayMeta({
    title: 'Studio A — Late Night Tube Mastering',
    filename: 'Studio_A_Tube_Mastering_24bit.flac',
    folder: 'Hi-Res Sessions',
    codec: 'FLAC',
    kind: 'audio',
  });
  assert.equal(studioTrack.primaryTitle, 'Studio A — Late Night Tube Mastering');
  assert.equal(studioTrack.fileNameLabel, 'Studio_A_Tube_Mastering_24bit.flac');
  assert.equal(studioTrack.hasDistinctFileName, true);

  const untitledTrack = resolveTrackDisplayMeta({
    title: '   ',
    filename: 'Anirudh_Hukum_Master.mp3',
    folder: 'Downloads',
    codec: 'MP3',
    kind: 'audio',
  });
  assert.equal(untitledTrack.primaryTitle, 'Anirudh_Hukum_Master');
  assert.equal(untitledTrack.fileNameLabel, 'Anirudh_Hukum_Master.mp3');
  assert.equal(untitledTrack.hasDistinctFileName, true);

  const matchingFilenameTrack = resolveTrackDisplayMeta({
    title: 'Midnight_Drive.flac',
    filename: 'Midnight_Drive.flac',
    folder: 'Music',
    codec: 'FLAC',
    kind: 'audio',
  });
  assert.equal(matchingFilenameTrack.primaryTitle, 'Midnight_Drive.flac');
  assert.equal(matchingFilenameTrack.fileNameLabel, 'Midnight_Drive.flac');
  assert.equal(matchingFilenameTrack.hasDistinctFileName, false);
});

test('Dolby Atmos presets, Headphones HRTF crossfeed vs Speakers crosstalk & missing-fundamental virtual bass', () => {
  assert.equal(ATMOS_MODE_PRESETS.length, 5);
  assert.equal(DEFAULT_SOUND_ALIVE_PROFILE.atmosEnabled, true);
  assert.equal(DEFAULT_SOUND_ALIVE_PROFILE.atmosMode, 'music');
  assert.equal(DEFAULT_SOUND_ALIVE_PROFILE.atmosLeveler, false);

  // Target resolution
  assert.equal(resolveAtmosTarget('auto', 'speakers'), 'speakers');
  assert.equal(resolveAtmosTarget('auto', 'headphones'), 'headphones');
  assert.equal(resolveAtmosTarget('headphones', 'speakers'), 'headphones');
  assert.equal(resolveAtmosTarget('speakers', 'headphones'), 'speakers');

  // Mode switching updates spatial controls & turning off disables Atmos cleanly
  const voiceProfile = applyAtmosModePreset(DEFAULT_SOUND_ALIVE_PROFILE, 'voice');
  assert.equal(voiceProfile.atmosEnabled, true);
  assert.equal(voiceProfile.atmosMode, 'voice');
  assert.ok(voiceProfile.atmosDialog >= 80);

  const offProfile = applyAtmosModePreset(voiceProfile, 'off');
  assert.equal(offProfile.atmosEnabled, false);
  assert.equal(offProfile.atmosMode, 'off');
  const offDsp = computeAtmosDspParameters(offProfile, 'speakers');
  assert.equal(offDsp.active, false);
  assert.equal(offDsp.virtualBassMix, 0);
  assert.equal(offDsp.crossfeedGain, 0);
  assert.equal(offDsp.crosstalkCancelGain, 0);

  // Headphones DSP: binaural HRTF crossfeed active (1850Hz realistic head shadow), dipole crosstalk off
  const hpDsp = computeAtmosDspParameters(
    { ...DEFAULT_SOUND_ALIVE_PROFILE, atmosOutput: 'headphones' },
    'speakers'
  );
  assert.equal(hpDsp.active, true);
  assert.equal(hpDsp.resolvedTarget, 'headphones');
  assert.equal(hpDsp.highPassHz, 18);
  assert.equal(hpDsp.subWarmthHz, 56);
  assert.ok(hpDsp.crossfeedGain >= 0.05 && hpDsp.crossfeedGain <= 0.12);
  assert.equal(hpDsp.headShadowCutoffHz, 1850);
  assert.equal(hpDsp.crosstalkCancelGain, 0);
  assert.ok(hpDsp.heightAirDb > 0 && hpDsp.heightAirDb < 2.5);
  assert.ok(hpDsp.dialogBoostDb > 0 && hpDsp.dialogBoostDb < 2.5);

  // Speakers DSP (Movie preset): open 38Hz HPF, Side-only expansion, warm virtual bass, optional movie leveler
  const movieProfile = applyAtmosModePreset(DEFAULT_SOUND_ALIVE_PROFILE, 'movie');
  const spkDsp = computeAtmosDspParameters(
    { ...movieProfile, atmosOutput: 'speakers' },
    'headphones'
  );
  assert.equal(spkDsp.active, true);
  assert.equal(spkDsp.resolvedTarget, 'speakers');
  assert.equal(spkDsp.highPassHz, 38);
  assert.equal(spkDsp.subWarmthHz, 82);
  assert.equal(spkDsp.crossfeedGain, 0);
  assert.ok(spkDsp.crosstalkCancelGain > 0.12);
  assert.ok(spkDsp.virtualBassMix > hpDsp.virtualBassMix * 2);
  assert.equal(spkDsp.levelerActive, true);
  assert.ok(spkDsp.levelerRatio > 2.5);

  // Virtual bass nonlinear harmonic curve generates warm 2nd harmonics within [-1, 1]
  const zeroVb = createSpeakerVirtualBassCurve(0, 129);
  assert.ok(zeroVb.every((v) => v === 0));
  const activeVb = createSpeakerVirtualBassCurve(75, 129);
  assert.ok(activeVb.every((v) => v >= -1 && v <= 1));
  assert.ok(Math.abs(activeVb[96]) > Math.abs(activeVb[32]) * 0.5);
});

test('Video playback stage recovery omits crossOrigin for local blobs and cascades external URLs through proxy -> direct', () => {
  assert.equal(resolveInitialVideoLoadStage('blob:https://app.local/1234'), 'direct-nocors');
  assert.equal(resolveInitialVideoLoadStage('/api/proxy-stream?url=abc'), 'direct-nocors');
  assert.equal(resolveInitialVideoLoadStage('https://cdn.example.com/movie.mp4'), 'direct-cors');

  assert.equal(
    resolveNextVideoFallbackStage('direct-cors', 'https://cdn.example.com/movie.mp4'),
    'proxy'
  );
  assert.equal(
    resolveNextVideoFallbackStage('proxy', 'https://cdn.example.com/movie.mp4'),
    'direct-nocors'
  );
  assert.equal(
    resolveNextVideoFallbackStage('direct-nocors', 'https://cdn.example.com/movie.mp4'),
    'sw-remux'
  );
  assert.equal(
    resolveNextVideoFallbackStage('sw-remux', 'https://cdn.example.com/movie.mp4'),
    null
  );
  assert.equal(
    resolveNextVideoFallbackStage('direct-cors', 'https://cdn.example.com/movie.mp4', true),
    'sw-remux'
  );
  assert.equal(
    resolveNextVideoFallbackStage('direct-nocors', 'blob:https://app.local/1234'),
    'sw-remux'
  );
});

test('Video playback diagnostics explain HEVC/MKV browser limits, audio-only black screens, and network errors clearly', () => {
  const audioOnly = diagnoseVideoPlaybackError({
    filename: 'movie_4k_HEVC_10bit.mkv',
    sourceUrl: 'blob:https://app.local/vid',
    videoWidth: 0,
    hasLoadedData: true,
  });
  assert.match(audioOnly.title, /Audio-Only/i);
  assert.match(audioOnly.reason, /HEVC|H\.265|MKV/i);
  assert.match(audioOnly.suggestion, /SW|FFmpeg/i);
  assert.equal(audioOnly.canRetrySw, true);

  const unsupported = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'cinema_clip.mkv',
    sourceUrl: 'blob:https://app.local/clip',
  });
  assert.match(unsupported.title, /Unsupported Codec/i);
  assert.equal(unsupported.canRetryDirect, false);
  assert.equal(unsupported.canRetrySw, true);

  const networkErr = diagnoseVideoPlaybackError({
    mediaErrorCode: 2,
    filename: 'stream.mp4',
    sourceUrl: 'https://cdn.example.com/stream.mp4',
  });
  assert.match(networkErr.title, /Network/i);
  assert.equal(networkErr.canRetryDirect, true);

  const androidDecodeErr = diagnoseVideoPlaybackError({
    mediaErrorCode: 3,
    filename: 'LBW Love Beyond Wicket S01E80 1080p.mp4',
    sourceUrl: '/api/local-media/stream?type=video&id=42',
    isAndroid: true,
  });
  assert.match(androidDecodeErr.title, /Video Decode Error/i);
  assert.match(androidDecodeErr.suggestion, /ExoPlayer/i);
  assert.doesNotMatch(androidDecodeErr.suggestion, /Switch to SW \(FFmpeg\) Decoder/i);
  assert.equal(androidDecodeErr.canRetrySw, false);
});

test('Separate Video and Song resume selectors isolate video page resume from songs page resume', () => {
  const mixedItems: MediaItem[] = [
    {
      id: 'vid-1',
      title: 'Leo 4K',
      filename: 'Leo_4K.mkv',
      folder: 'Movies',
      kind: 'video',
      durationSec: 7200,
      resumeSec: 1240,
      lastPlayedAt: 1000,
      sizeBytes: 4_000_000_000,
      resolution: '3840x2160',
      codec: 'HEVC',
      dateAdded: '2026-11-18',
      isPrivate: false,
      audioTracks: ['Tamil 5.1'],
      defaultSubtitles: [],
    },
    {
      id: 'song-1',
      title: 'Naa Ready',
      filename: 'Naa_Ready.flac',
      folder: 'Tamil Hits',
      kind: 'audio',
      durationSec: 248,
      resumeSec: 94,
      lastPlayedAt: 5000,
      sizeBytes: 42_000_000,
      resolution: 'FLAC',
      codec: 'FLAC',
      dateAdded: '2026-11-19',
      isPrivate: false,
      audioTracks: ['FLAC'],
      defaultSubtitles: [],
    },
    {
      id: 'song-2',
      title: 'Anbenum',
      filename: 'Anbenum.mp3',
      folder: 'Tamil Hits',
      kind: 'audio',
      durationSec: 220,
      resumeSec: 0,
      sizeBytes: 8_000_000,
      resolution: 'MP3',
      codec: 'MP3',
      dateAdded: '2026-11-17',
      isPrivate: false,
      audioTracks: ['MP3'],
      defaultSubtitles: [],
    },
    {
      id: 'vid-private',
      title: 'Secret Clip',
      filename: 'Secret.mp4',
      folder: 'Vault',
      kind: 'video',
      durationSec: 300,
      resumeSec: 50,
      lastPlayedAt: 9999,
      sizeBytes: 100_000_000,
      resolution: '1080p',
      codec: 'H.264',
      dateAdded: '2026-11-19',
      isPrivate: true,
      audioTracks: ['AAC'],
      defaultSubtitles: [],
    },
  ];

  // Even though song-1 was played more recently (5000 > 1000), Video page strictly resumes vid-1
  assert.equal(selectLastResumeVideo(mixedItems, null)?.id, 'vid-1');
  assert.equal(selectLastResumeVideo(mixedItems, 'song-1')?.id, 'vid-1');
  assert.equal(selectLastResumeVideo(mixedItems, 'vid-private')?.id, 'vid-1');

  // Songs page strictly resumes song-1 (or explicit song-2), never vid-1
  assert.equal(selectLastResumeAudio(mixedItems, null)?.id, 'song-1');
  assert.equal(selectLastResumeAudio(mixedItems, 'song-2')?.id, 'song-2');
  assert.equal(selectLastResumeAudio(mixedItems, 'vid-1')?.id, 'song-1');
});

test('Sidecar subtitle matcher auto-detects .srt, .vtt, and .ass files bundled alongside a video', () => {
  assert.equal(isSubtitleFilename('Movie.srt'), true);
  assert.equal(isSubtitleFilename('Movie.en.vtt'), true);
  assert.equal(isSubtitleFilename('Movie_Tamil.ass'), true);
  assert.equal(isSubtitleFilename('Movie.mp4'), false);

  const matches = matchSidecarSubtitleFilenames('Vikram_4K.mkv', [
    'Vikram_4K.srt',
    'Vikram_4K.Tamil.vtt',
    'Vikram_4K_English.ass',
    'OtherMovie.srt',
    'Vikram_4K.mp4',
  ]);
  assert.equal(matches.length, 3);
  assert.equal(matches[0].label, 'Bundled (SRT)');
  assert.equal(matches[1].label, 'Tamil (VTT)');
  assert.equal(matches[2].label, 'English (ASS)');
});

test('Fine-tuned shuffle builds non-repeating deck anchored on current track and visits every song once', () => {
  const queue = ['t1', 't2', 't3', 't4', 't5'];
  const deck = buildShuffledQueueOrder(queue, 't3', () => 0.42);
  assert.equal(deck[0], 't3');
  assert.equal(deck.length, queue.length);
  assert.deepEqual([...deck].sort(), [...queue].sort());

  // Walk entire deck via auto-advance with repeatMode = off -> visits all 5 once then stops (null)
  const visited: string[] = [deck[0]];
  let current: string = deck[0];
  while (true) {
    const next = resolveAdjacentQueueItemId(queue, current, 'next', 'off', true, {
      isAutoAdvance: true,
      shuffledOrderIds: deck,
    });
    if (!next) break;
    visited.push(next);
    current = next;
  }
  assert.deepEqual(visited, deck);
  assert.equal(new Set(visited).size, queue.length);

  // Syncing newly added track inserts after anchor without scrambling earlier items
  const synced = syncShuffledQueueOrder(deck, [...queue, 't6'], 't3', () => 0.5);
  assert.equal(synced.length, 6);
  assert.equal(synced[0], 't3');
  assert.ok(synced.indexOf('t6') > 0);
});

test('guards Web Audio MediaElementSource against cross-origin silent taint and computes buffered %', () => {
  assert.equal(canAttachWebAudioElementSource('blob:https://app.local/abc', undefined, 'https://app.local'), true);
  assert.equal(canAttachWebAudioElementSource('/api/proxy-stream?url=x', undefined, 'https://app.local'), true);
  assert.equal(canAttachWebAudioElementSource('https://app.local/media.mp4', undefined, 'https://app.local'), true);
  assert.equal(
    canAttachWebAudioElementSource('https://cdn.example.com/movie.mp4', undefined, 'https://app.local'),
    false
  );
  assert.equal(
    canAttachWebAudioElementSource('https://cdn.example.com/movie.mp4', 'anonymous', 'https://app.local'),
    true
  );

  assert.equal(
    computeBufferedAheadPercent([{ start: 0, end: 45 }, { start: 60, end: 90 }], 20, 100),
    45
  );
  assert.equal(
    computeBufferedAheadPercent([{ start: 0, end: 45 }, { start: 60, end: 90 }], 65, 100),
    90
  );
  assert.equal(computeBufferedAheadPercent([], 10, 0), 0);
});


