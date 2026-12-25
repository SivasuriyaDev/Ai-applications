import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAndroidWebView,
  normalizeNativeLaunchUrl,
  resolveNativePlayableUrl,
  rewriteAndroidApiUrl,
  shouldOffloadToNativePlayer,
} from './androidBridge.ts';

test('isAndroidWebView detects window.AndroidNativeBridge safely', () => {
  assert.equal(isAndroidWebView(undefined), false);
  assert.equal(isAndroidWebView({ AndroidNativeBridge: undefined }), false);
  assert.equal(
    isAndroidWebView({
      AndroidNativeBridge: { isNativeAndroid: () => true },
    }),
    true
  );
  assert.equal(
    isAndroidWebView({
      AndroidNativeBridge: { isNativeAndroid: () => false },
    }),
    false
  );
});

test('resolveNativePlayableUrl joins relative API routes against Android loopback base URL', () => {
  assert.equal(
    resolveNativePlayableUrl('/api/movies/torrent-stream/abc123?fileIdx=0', 'http://127.0.0.1:18421/'),
    'http://127.0.0.1:18421/api/movies/torrent-stream/abc123?fileIdx=0'
  );
  assert.equal(
    resolveNativePlayableUrl('https://cdn.example.com/live.m3u8', 'http://127.0.0.1:18421'),
    'https://cdn.example.com/live.m3u8'
  );
});

test('rewriteAndroidApiUrl routes relative /api/* paths to Android 127.0.0.1 server only', () => {
  assert.equal(
    rewriteAndroidApiUrl('/api/movies/home', 'http://127.0.0.1:41234/', 'https://localhost'),
    'http://127.0.0.1:41234/api/movies/home'
  );
  assert.equal(
    rewriteAndroidApiUrl('https://localhost/api/live-tv/tamil', 'http://127.0.0.1:41234', 'https://localhost'),
    'http://127.0.0.1:41234/api/live-tv/tamil'
  );
  assert.equal(
    rewriteAndroidApiUrl('https://example.com/video.mp4', 'http://127.0.0.1:41234', 'https://localhost'),
    'https://example.com/video.mp4'
  );
  assert.equal(
    rewriteAndroidApiUrl('/api/movies/home', '', 'https://localhost'),
    '/api/movies/home'
  );
});

test('normalizeNativeLaunchUrl routes torrent-remux directly to torrent-stream for Media3+NextLib', () => {
  assert.equal(
    normalizeNativeLaunchUrl(
      '/api/movies/torrent-remux/deadbeef?forceTranscode=1&fileIdx=2',
      'http://127.0.0.1:18421'
    ),
    'http://127.0.0.1:18421/api/movies/torrent-stream/deadbeef?fileIdx=2'
  );
  assert.equal(
    normalizeNativeLaunchUrl(
      '/api/movies/direct-stream/tok123?remux=1&forceTranscode=1',
      'http://127.0.0.1:18421'
    ),
    'http://127.0.0.1:18421/api/movies/direct-stream/tok123'
  );
});

test('shouldOffloadToNativePlayer identifies MKV, HEVC/AC-3, ClearKey DASH, and torrent streams', () => {
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: 'https://cdn.example.com/movie.mkv',
      filename: 'movie.mkv',
      codec: 'H.264',
      audioTracks: [],
    }),
    true
  );
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: 'https://cdn.example.com/movie.mp4',
      filename: 'Movie.1080p.HEVC.x265.DD5.1.mp4',
      codec: 'HEVC',
      audioTracks: ['Tamil AC-3 5.1'],
    }),
    true
  );
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: '/api/movies/torrent-stream/abc?fileIdx=0',
      filename: 'video.mp4',
      codec: 'H.264',
      audioTracks: [],
    }),
    true
  );
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: 'https://cdn.example.com/manifest.mpd',
      filename: 'live.mpd',
      codec: 'DASH LIVE',
      isLiveStream: true,
      streamClearKey: { kid: 'abc', key: 'def' },
      audioTracks: [],
    }),
    true
  );
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: 'blob:http://localhost:3000/1234',
      filename: 'local.mp4',
      codec: 'H.264',
      audioTracks: [],
    }),
    false
  );
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'audio',
      sourceUrl: 'https://cdn.example.com/song.mp3',
      filename: 'song.mp3',
      codec: 'MP3',
      audioTracks: [],
    }),
    false
  );
});
