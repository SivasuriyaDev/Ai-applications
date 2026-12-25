import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureAndroidEmbeddedVideoFrame,
  controlAndroidEmbeddedVideo,
  getAndroidEmbeddedVideoState,
  isAndroidWebView,
  isEmbeddedAndroidVideoAvailable,
  normalizeNativeLaunchUrl,
  openInNativeAndroidPlayer,
  resolveNativePlayableUrl,
  rewriteAndroidApiUrl,
  shouldOffloadToNativePlayer,
  startAndroidEmbeddedVideo,
  stopAndroidEmbeddedVideo,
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

test('shouldOffloadToNativePlayer identifies MKV, VOB, RMVB, MPG, HEVC/AC-3/DTS/TrueHD, ClearKey DASH, and torrent streams', () => {
  for (const ext of ['mkv', 'avi', 'ts', 'm2ts', 'flv', 'wmv', 'vob', 'mpg', 'mpeg', 'rmvb', 'divx', 'asf']) {
    assert.equal(
      shouldOffloadToNativePlayer({
        kind: 'video',
        sourceUrl: `https://cdn.example.com/movie.${ext}`,
        filename: `movie.${ext}`,
        codec: 'H.264',
        audioTracks: [],
      }),
      true,
      `Expected .${ext} to offload to NativePlayerActivity`
    );
    assert.equal(
      shouldOffloadToNativePlayer({
        kind: 'video',
        sourceUrl: '/api/local-media/stream?type=file&id=42',
        filename: `local_clip.${ext}`,
        codec: '',
        audioTracks: [],
      }),
      true,
      `Expected extensionless local stream with .${ext} filename to offload`
    );
  }
  assert.equal(
    shouldOffloadToNativePlayer({
      kind: 'video',
      sourceUrl: 'https://cdn.example.com/movie.mp4',
      filename: 'Movie.1080p.HEVC.x265.DD5.1.mp4',
      codec: 'HEVC',
      audioTracks: ['Tamil DTS-HD MA 5.1', 'English TrueHD Atmos'],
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

test('openInNativeAndroidPlayer includes backgroundPlay flag in native launch payload', () => {
  const captured: Array<Record<string, unknown>> = [];
  const g = globalThis as unknown as { window?: unknown };
  const prevWindow = g.window;
  g.window = {
    AndroidNativeBridge: {
      isNativeAndroid: () => true,
      getBaseUrl: () => 'http://127.0.0.1:18421',
      openNativePlayer: (raw: string) => {
        captured.push(JSON.parse(raw) as Record<string, unknown>);
        return true;
      },
    },
  };
  try {
    const ok = openInNativeAndroidPlayer(
      {
        id: 'm1',
        title: 'Street Fighter',
        filename: 'Street.Fighter.2026.mkv',
        folder: 'Movies',
        kind: 'video',
        durationSec: 7200,
        resumeSec: 0,
        sizeBytes: 1200000000,
        resolution: '1080p',
        codec: 'HEVC',
        dateAdded: '2026-12-25',
        isPrivate: false,
        sourceUrl: '/api/movies/torrent-stream/hash123?fileIdx=0',
        audioTracks: ['Tamil'],
        defaultSubtitles: [],
      },
      { backgroundPlay: true, audioTrackIndex: 0 }
    );
    assert.equal(ok, true);
    assert.equal(captured[0]?.url, 'http://127.0.0.1:18421/api/movies/torrent-stream/hash123?fileIdx=0');
    assert.equal(captured[0]?.backgroundPlay, true);
    assert.equal(captured[0]?.audioTrackIndex, 0);

    const okWithResume = openInNativeAndroidPlayer(
      {
        id: 'm1',
        title: 'LBW',
        filename: 'LBW.mp4',
        folder: 'Download',
        kind: 'video',
        durationSec: 1208,
        resumeSec: 0,
        sizeBytes: 500000000,
        resolution: '1080p',
        codec: 'MP4',
        dateAdded: '2026-12-25',
        isPrivate: false,
        sourceUrl: '/api/local-media/stream?type=video&id=7',
        audioTracks: ['Default'],
        defaultSubtitles: [],
      },
      { preferSwDecoder: true, resumeSec: 129.4 }
    );
    assert.equal(okWithResume, true);
    assert.equal(captured[1]?.resumeSec, 129.4);
    assert.equal(captured[1]?.preferSwDecoder, true);
  } finally {
    g.window = prevWindow;
  }
});

test('embedded Android ExoPlayer bridge starts, controls, captures frames, and stops cleanly', () => {
  const startedPayloads: Array<Record<string, unknown>> = [];
  const controls: Array<{ action: string; value: string }> = [];
  let stopped = false;

  const g = globalThis as unknown as { window?: unknown };
  const prevWindow = g.window;
  g.window = {
    AndroidNativeBridge: {
      isNativeAndroid: () => true,
      getBaseUrl: () => 'http://127.0.0.1:18421',
      isEmbeddedVideoAvailable: () => true,
      playEmbeddedVideo: (raw: string) => {
        startedPayloads.push(JSON.parse(raw) as Record<string, unknown>);
        return true;
      },
      controlEmbeddedVideo: (action: string, valueJson: string) => {
        controls.push({ action, value: valueJson });
        return true;
      },
      stopEmbeddedVideo: () => {
        stopped = true;
        return true;
      },
      getEmbeddedVideoState: () =>
        JSON.stringify({ mediaId: 'vid-1', isPlaying: true, decoderMode: 'SW', positionSec: 45 }),
      captureEmbeddedVideoFrame: () => 'data:image/png;base64,iVBORw0KGgo=',
    },
  };

  try {
    assert.equal(isEmbeddedAndroidVideoAvailable(), true);
    const ok = startAndroidEmbeddedVideo(
      {
        id: 'vid-1',
        title: 'LBW Episode 80',
        filename: 'LBW.mp4',
        folder: 'Download',
        kind: 'video',
        durationSec: 1208,
        resumeSec: 129,
        sizeBytes: 500000000,
        resolution: '1080p',
        codec: 'MP4',
        dateAdded: '2026-12-25',
        isPrivate: false,
        sourceUrl: '/api/local-media/stream?type=video&id=7',
        audioTracks: ['Default'],
        defaultSubtitles: [],
      },
      { playbackSpeed: 1.25, volumePercent: 150, aspectMode: 'crop', preferSwDecoder: true }
    );
    assert.equal(ok, true);
    assert.equal(startedPayloads[0]?.url, 'http://127.0.0.1:18421/api/local-media/stream?type=video&id=7');
    assert.equal(startedPayloads[0]?.resumeSec, 129);
    assert.equal(startedPayloads[0]?.playbackSpeed, 1.25);
    assert.equal(startedPayloads[0]?.volumePercent, 150);
    assert.equal(startedPayloads[0]?.aspectMode, 'crop');
    assert.equal(startedPayloads[0]?.preferSwDecoder, true);

    assert.equal(controlAndroidEmbeddedVideo('seek', { sec: 200 }), true);
    assert.equal(controls[0]?.action, 'seek');
    assert.deepEqual(JSON.parse(controls[0]?.value || '{}'), { sec: 200 });

    const snap = getAndroidEmbeddedVideoState();
    assert.equal(snap?.decoderMode, 'SW');
    assert.equal(snap?.positionSec, 45);

    assert.equal(captureAndroidEmbeddedVideoFrame(), 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(stopAndroidEmbeddedVideo(), true);
    assert.equal(stopped, true);
  } finally {
    g.window = prevWindow;
  }
});
