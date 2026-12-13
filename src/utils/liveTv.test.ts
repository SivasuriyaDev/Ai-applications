import test from 'node:test';
import assert from 'node:assert/strict';
import {
  channelToMediaItem,
  parseM3uPlaylist,
  rewriteHlsManifestUrls,
} from './liveTv';

test('parses Tamil IPTV M3U playlists with logos, groups, quality tags, and VLC header options', () => {
  const sampleM3u = `#EXTM3U
#EXTINF:-1 tvg-id="SunTV.in" tvg-logo="https://cdn.example.com/suntv.png" group-title="Entertainment;Tamil",Sun TV (1080p) [Geo-blocked]
#EXTVLCOPT:http-referrer=https://stream.example.com/player
#EXTVLCOPT:http-user-agent=Mozilla/5.0 MXTest
https://live.example.com/suntv/index.m3u8

#EXTINF:-1 tvg-id="PuthiyaThalaimurai.in" tvg-logo="https://cdn.example.com/pt.png" group-title="News",Puthiya Thalaimurai (720p)
https://live.example.com/pt/playlist.m3u8

#EXTINF:-1 group-title="General",Duplicate Sun TV
https://live.example.com/suntv/index.m3u8

#EXTINF:-1 group-title="Unsafe",Local Internal Feed
http://127.0.0.1:8080/internal.m3u8
`;

  const channels = parseM3uPlaylist(sampleM3u, 'Tamil');
  assert.equal(channels.length, 2);

  assert.equal(channels[0].name, 'Sun TV');
  assert.equal(channels[0].quality, '1080p');
  assert.equal(channels[0].group, 'Entertainment');
  assert.equal(channels[0].logoUrl, 'https://cdn.example.com/suntv.png');
  assert.equal(channels[0].referer, 'https://stream.example.com/player');
  assert.equal(channels[0].userAgent, 'Mozilla/5.0 MXTest');
  assert.equal(channels[0].format, 'hls');
  assert.ok(channels[0].id.startsWith('livetv-'));

  assert.equal(channels[1].name, 'Puthiya Thalaimurai');
  assert.equal(channels[1].quality, '720p');
  assert.equal(channels[1].group, 'News');

  const mediaItem = channelToMediaItem(channels[0]);
  assert.equal(mediaItem.isLiveStream, true);
  assert.equal(mediaItem.kind, 'video');
  assert.equal(mediaItem.codec, 'HLS LIVE');
  assert.equal(mediaItem.streamReferer, 'https://stream.example.com/player');
  assert.equal(mediaItem.streamUserAgent, 'Mozilla/5.0 MXTest');
});

test('rewrites relative and keyed HLS manifest URLs through proxy with referer/ua', () => {
  const manifest = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"
#EXTINF:4.0,
seg-001.ts
#EXTINF:4.0,
https://cdn2.example.com/chunks/seg-002.ts
`;

  const rewritten = rewriteHlsManifestUrls(
    manifest,
    'https://live.example.com/hls/master.m3u8',
    'https://ref.example.com/',
    'CustomUA/1.0'
  );

  assert.ok(
    rewritten.includes(
      'URI="/api/proxy-stream?url=https%3A%2F%2Flive.example.com%2Fhls%2Fkeys%2Fenc.key&referer=https%3A%2F%2Fref.example.com%2F&ua=CustomUA%2F1.0"'
    )
  );
  assert.ok(
    rewritten.includes(
      '/api/proxy-stream?url=https%3A%2F%2Flive.example.com%2Fhls%2Fseg-001.ts&referer=https%3A%2F%2Fref.example.com%2F&ua=CustomUA%2F1.0'
    )
  );
  assert.ok(
    rewritten.includes(
      '/api/proxy-stream?url=https%3A%2F%2Fcdn2.example.com%2Fchunks%2Fseg-002.ts&referer=https%3A%2F%2Fref.example.com%2F&ua=CustomUA%2F1.0'
    )
  );
});
