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
  EQ_BANDS,
  EQ_PRESETS,
  SPEED_STEPS,
  computeBrightnessFromDrag,
  computeSeekFromDrag,
  computeVolumeFromDrag,
  cycleAspectMode,
  cycleDecoderMode,
  deleteFolderGroup,
  deleteMediaItems,
  evaluateAbRepeat,
  groupMediaByFolder,
  moveMediaItemsToFolder,
  renameFolderGroup,
  renameMediaItem,
  resolveDragGestureMode,
  setVaultStateForItems,
  sortMediaItems,
  validatePinCode,
} from './playerState';
import { classifyMediaExtension } from './storageScanner';
import { buildSpotifyEmbedUrl, parseSpotifyUrlToEmbed } from './spotify';
import {
  extractMediaFromHtml,
  inferStreamFormat,
  isSafeExternalHttpUrl,
  parseDownloaderInput,
  sanitizeDownloadFilename,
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

  assert.equal(resolveDragGestureMode(5, 8, 100, 0, 1000, 12), 'undecided');
  assert.equal(resolveDragGestureMode(40, 10, 500, 0, 1000, 12), 'seek');
  assert.equal(resolveDragGestureMode(4, -30, 200, 0, 1000, 12), 'brightness');
  assert.equal(resolveDragGestureMode(4, -30, 800, 0, 1000, 12), 'volume');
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

test('renames, moves, vaults, and deletes media items and folders safely', () => {
  const sample: MediaItem[] = [
    {
      id: 'a1',
      title: 'Old Clip',
      filename: 'old_clip.mp4',
      folder: 'Camera',
      kind: 'video',
      durationSec: 90,
      resumeSec: 12,
      sizeBytes: 1024,
      resolution: '1920x1080',
      codec: 'MP4',
      dateAdded: '2026-11-16',
      isPrivate: false,
      audioTracks: ['Tamil'],
      defaultSubtitles: [],
    },
    {
      id: 'a2',
      title: 'Secret Song',
      filename: 'secret.mp3',
      folder: 'Camera',
      kind: 'audio',
      durationSec: 180,
      resumeSec: 0,
      sizeBytes: 2048,
      resolution: 'MP3 Audio',
      codec: 'MP3',
      dateAdded: '2026-11-16',
      isPrivate: true,
      audioTracks: ['Tamil'],
      defaultSubtitles: [],
    },
  ];

  const renamed = renameMediaItem(sample, 'a1', 'Sunset Ride');
  assert.equal(renamed[0].title, 'Sunset Ride');
  assert.equal(renamed[0].filename, 'Sunset Ride.mp4');
  assert.equal(renameMediaItem(sample, 'a1', '   ')[0].title, 'Old Clip');

  const moved = moveMediaItemsToFolder(renamed, ['a1'], 'Favorites');
  assert.equal(moved[0].folder, 'Favorites');
  assert.equal(moved[1].folder, 'Camera');

  const vaulted = setVaultStateForItems(moved, ['a1'], true);
  assert.equal(vaulted[0].isPrivate, true);
  const unvaulted = setVaultStateForItems(vaulted, ['a1'], false);
  assert.equal(unvaulted[0].isPrivate, false);

  const folderRenamed = renameFolderGroup(unvaulted, 'Favorites', 'Trips');
  assert.equal(folderRenamed[0].folder, 'Trips');
  // Private item in Camera shouldn't be affected when Camera isn't targeted
  assert.equal(folderRenamed[1].folder, 'Camera');

  const { remaining, removedIds } = deleteFolderGroup(folderRenamed, 'Trips');
  assert.deepEqual(removedIds, ['a1']);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'a2');

  const deleted = deleteMediaItems(sample, ['a1']);
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].id, 'a2');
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
    formatLabel: 'HLS -> MP4 (FFmpeg)',
    isDirectDownload: true,
  });
  assert.deepEqual(inferStreamFormat('https://cdn.example.com/dash/manifest.mpd'), {
    kind: 'dash',
    formatLabel: 'DASH -> MP4 (FFmpeg)',
    isDirectDownload: true,
  });
  assert.equal(sanitizeDownloadFilename('My Video: 4K! (2026)', 'mp4'), 'My_Video_4K_2026.mp4');
  assert.equal(sanitizeDownloadFilename('Stream Clip', 'hls'), 'Stream_Clip.mp4');
  assert.equal(sanitizeDownloadFilename('Concert_Clip.mp4', 'mp4', 'mp3'), 'Concert_Clip.mp3');
  assert.equal(sanitizeDownloadFilename('Live_Set', 'hls', 'm4a'), 'Live_Set.m4a');
});


