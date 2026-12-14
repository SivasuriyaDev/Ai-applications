import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_SUN_ZEE_CHANNELS,
  channelToMediaItem,
  hexToBase64Url,
  isFullHdQuality,
  isLikelyTamilChannel,
  isSunNetworkChannel,
  isZeeNetworkChannel,
  mergeAndPrioritizeTamilChannels,
  parseM3uPlaylist,
  qualityRank,
  rewriteDashManifestUrls,
  rewriteHlsManifestUrls,
  sanitizeM3uHeaderValue,
} from './liveTv';
import {
  diagnoseVideoPlaybackError,
  resolveNextLiveTvFallbackStage,
} from './playerState';

test('parses Tamil IPTV M3U playlists with logos, groups, quality tags, and VLC header options', () => {
  const sampleM3u = `#EXTM3U
#EXTINF:-1 tvg-id="SunTV.in" tvg-logo="https://cdn.example.com/suntv.png" group-title="Entertainment;Tamil",Sun TV (1080p) [Geo-blocked]
#EXTVLCOPT:http-referrer=https://stream.example.com/player
#EXTVLCOPT:http-user-agent=Mozilla/5.0 MXTest
https://live.example.com/suntv/index.m3u8

#EXTINF:-1 tvg-id="PuthiyaThalaimurai.in" tvg-logo="https://cdn.example.com/pt.png" group-title="News",Puthiya Thalaimurai (720p)
https://live.example.com/pt/playlist.m3u8

#EXTINF:-1 tvg-id="AathavanTV.uk" group-title="Entertainment",Aathavan TV (720p)
https://cdn.example.com/athavan/manifest.mpd

#EXTINF:-1 tvg-id="MadhimugamTV.in" http-user-agent="#EXTVLCOPT:http-user-agent=Mozilla/5.0 Chrome/147" group-title="News",Madhimugam TV (576p)
#EXTVLCOPT:http-user-agent=#EXTVLCOPT:http-user-agent=Mozilla/5.0 Chrome/147
https://cdn.example.com/live/711/master.m3u8

#EXTINF:-1 group-title="General",Duplicate Sun TV
https://live.example.com/suntv/index.m3u8

#EXTINF:-1 group-title="Unsafe",Local Internal Feed
http://127.0.0.1:8080/internal.m3u8
`;

  const channels = parseM3uPlaylist(sampleM3u, 'Tamil');
  assert.equal(channels.length, 4);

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

  assert.equal(channels[2].name, 'Aathavan TV');
  assert.equal(channels[2].format, 'dash');
  const dashMedia = channelToMediaItem(channels[2]);
  assert.equal(dashMedia.codec, 'DASH LIVE');
  assert.equal(dashMedia.filename, 'Aathavan TV.mpd');

  assert.equal(channels[3].name, 'Madhimugam TV');
  assert.equal(channels[3].userAgent, 'Mozilla/5.0 Chrome/147');

  const mediaItem = channelToMediaItem(channels[0]);
  assert.equal(mediaItem.isLiveStream, true);
  assert.equal(mediaItem.kind, 'video');
  assert.equal(mediaItem.codec, 'HLS LIVE');
  assert.equal(mediaItem.streamReferer, 'https://stream.example.com/player');
  assert.equal(mediaItem.streamUserAgent, 'Mozilla/5.0 MXTest');
});

test('handles quoted commas inside http-user-agent and parses ClearKey KODIPROP DASH streams', () => {
  const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="DDTamil.in@SD" tvg-logo="https://cdn.example.com/dd.png" http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36" group-title="General",DD Tamil (1080p)
https://cdn.example.com/ddtamil/index.m3u8

#EXTINF:-1 tvg-id="22376" group-title="Tamil Entertainment",Jaya TV HD
#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|240e85c531b3557b9f80f460de9d3632:00112233445566778899aabbccddeeff
https://login.example.com/bpk-tv/22376/output/index.mpd?

#EXTINF:-1 group-title="Tamil Movies",Widevine Locked Channel
#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha
https://drm.example.com/widevine/index.mpd
`;

  const parsed = parseM3uPlaylist(m3u, 'Tamil');
  assert.equal(parsed.length, 2);

  assert.equal(parsed[0].name, 'DD Tamil');
  assert.equal(parsed[0].quality, '1080p');
  assert.ok(parsed[0].userAgent?.includes('like Gecko'));

  assert.equal(parsed[1].name, 'Jaya TV HD');
  assert.equal(parsed[1].group, 'Entertainment');
  assert.equal(parsed[1].quality, '1080p');
  assert.equal(parsed[1].format, 'dash');
  assert.deepEqual(parsed[1].clearKey, {
    kid: '240e85c531b3557b9f80f460de9d3632',
    key: '00112233445566778899aabbccddeeff',
  });
  assert.equal(hexToBase64Url('240e85c531b3557b9f80f460de9d3632'), 'JA6FxTGzVXufgPRg3p02Mg');
});

test('filters Tamil channels accurately and prioritizes Full HD streams with logo enrichment', () => {
  assert.equal(isLikelyTamilChannel({ name: 'Polimer News', group: 'News' }), true);
  assert.equal(isLikelyTamilChannel({ name: 'Jaya TV HD', group: 'Entertainment' }), true);
  assert.equal(isLikelyTamilChannel({ name: 'KTV Bangla', group: 'Movies' }), false);
  assert.equal(isLikelyTamilChannel({ name: 'ABN Andhra Jyoti', group: 'News' }), false);

  assert.ok(qualityRank('1080p') > qualityRank('720p'));
  assert.equal(isFullHdQuality('1080p'), true);
  assert.equal(isFullHdQuality('720p'), false);

  const primary = parseM3uPlaylist(
    `#EXTM3U
#EXTINF:-1 tvg-id="PolimerNews.in" tvg-logo="https://cdn.example.com/polimer.png" group-title="News",Polimer News (576p)
https://cdn1.example.com/polimer-576.m3u8
`,
    'Tamil'
  );
  const supplemental = parseM3uPlaylist(
    `#EXTM3U
#EXTINF:-1 group-title="General",317 News Tamil (1080p)
https://cdn2.example.com/newstamil-1080.m3u8
#EXTINF:-1 group-title="General",Polimer News (1080p)
https://cdn3.example.com/polimer-1080.m3u8
`,
    'Tamil'
  );

  const merged = mergeAndPrioritizeTamilChannels(primary, supplemental);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].quality, '1080p');
  assert.equal(merged[1].quality, '1080p');
  const polimer1080 = merged.find((c) => c.streamUrl.includes('polimer-1080'));
  assert.equal(polimer1080?.logoUrl, 'https://cdn.example.com/polimer.png');
  assert.equal(polimer1080?.group, 'News');
});

test('sanitizes nested #EXTVLCOPT header strings and resolves Live TV remux fallbacks', () => {
  assert.equal(
    sanitizeM3uHeaderValue('#EXTVLCOPT:http-user-agent=#EXTVLCOPT:http-user-agent=Mozilla/5.0'),
    'Mozilla/5.0'
  );
  assert.equal(
    sanitizeM3uHeaderValue('"#EXTVLCOPT:http-referrer=https://example.com/player"'),
    'https://example.com/player'
  );

  assert.equal(
    resolveNextLiveTvFallbackStage('direct-cors', 'https://cdn.example.com/live/master.m3u8', false),
    'proxy'
  );
  assert.equal(
    resolveNextLiveTvFallbackStage('proxy', 'https://cdn.example.com/live/master.m3u8', false),
    'remux'
  );
  assert.equal(
    resolveNextLiveTvFallbackStage('direct-cors', 'https://cdn.example.com/live/hevc.m3u8', true),
    'remux'
  );
  assert.equal(
    resolveNextLiveTvFallbackStage('remux', 'https://cdn.example.com/live/hevc.m3u8', true),
    null
  );

  const diag = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Bhagyam TV.m3u8',
    sourceUrl: 'https://ott.bhagyam.net/hls/bhagyamweb/index.m3u8',
    isLiveStream: true,
  });
  assert.match(diag.title, /Channel Format/i);
  assert.equal(diag.canRetryRemux, true);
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

test('rewrites DASH MPD segment templates through proxy while preserving template tokens', () => {
  const mpd = `<MPD><Period><AdaptationSet><SegmentTemplate media="video_$RepresentationID$_$Number$.mp4?m=1" initialization="video_$RepresentationID$_init.mp4"/></AdaptationSet></Period></MPD>`;
  const rewritten = rewriteDashManifestUrls(
    mpd,
    'https://tglmp01.akamaized.net/out/v1/ch1/manifest.mpd'
  );
  assert.ok(
    rewritten.includes(
      'media="/api/proxy-stream?url=https%3A%2F%2Ftglmp01.akamaized.net%2Fout%2Fv1%2Fch1%2Fvideo_$RepresentationID$_$Number$.mp4%3Fm%3D1"'
    )
  );
  assert.ok(
    rewritten.includes(
      'initialization="/api/proxy-stream?url=https%3A%2F%2Ftglmp01.akamaized.net%2Fout%2Fv1%2Fch1%2Fvideo_$RepresentationID$_init.mp4"'
    )
  );
});

test('diagnoses Live TV HTTP 403/404 errors distinctly from codec format errors', () => {
  const blocked = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Travelxp HD.m3u8',
    sourceUrl: 'https://cdn.example.com/live/travelxp.m3u8',
    isLiveStream: true,
    httpStatus: 403,
  });
  assert.match(blocked.title, /Geo-Blocked/i);
  assert.equal(blocked.canRetryRemux, false);

  const offline = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Marutam TV.m3u8',
    sourceUrl: 'https://cdn.example.com/live/marutam.m3u8',
    isLiveStream: true,
    httpStatus: 404,
  });
  assert.match(offline.title, /Offline/i);
});

test('accurately identifies Sun Network and Zee Network channels and supplies complete verified lineup', () => {
  // Test network identification helpers
  assert.equal(isSunNetworkChannel('Sun TV HD'), true);
  assert.equal(isSunNetworkChannel('Sun Music'), true);
  assert.equal(isSunNetworkChannel('Sun News 24x7'), true);
  assert.equal(isSunNetworkChannel('KTV HD'), true);
  assert.equal(isSunNetworkChannel('Adithya TV'), true);
  assert.equal(isSunNetworkChannel('Sun Life'), true);
  assert.equal(isSunNetworkChannel('Chutti TV'), true);
  assert.equal(isSunNetworkChannel('Polimer News'), false);
  assert.equal(isSunNetworkChannel('Zee Tamil HD'), false);

  assert.equal(isZeeNetworkChannel('Zee Tamil HD'), true);
  assert.equal(isZeeNetworkChannel('Zee Thirai HD'), true);
  assert.equal(isZeeNetworkChannel('Zee Tamizh'), true);
  assert.equal(isZeeNetworkChannel('Sun TV HD'), false);
  assert.equal(isZeeNetworkChannel('Star Vijay'), false);

  // Test Tamil channel filter accepts Zee Tamil and Zee Thirai, rejects non-Tamil Zee
  assert.equal(isLikelyTamilChannel({ name: 'Zee Tamil HD', group: 'Entertainment' }), true);
  assert.equal(isLikelyTamilChannel({ name: 'Zee Thirai HD', group: 'Movies' }), true);
  assert.equal(isLikelyTamilChannel({ name: 'Zee Bangla HD', group: 'Entertainment' }), false);
  assert.equal(isLikelyTamilChannel({ name: 'Zee Telugu HD', group: 'Entertainment' }), false);

  // Test built-in lineup contains all required network channels
  const names = BUILT_IN_SUN_ZEE_CHANNELS.map((c) => c.name);
  assert.ok(names.includes('Sun TV HD'));
  assert.ok(names.includes('Sun Music HD'));
  assert.ok(names.includes('KTV HD'));
  assert.ok(names.includes('Sun News'));
  assert.ok(names.includes('Adithya TV'));
  assert.ok(names.includes('Sun Life'));
  assert.ok(names.includes('Chutti TV'));
  assert.ok(names.includes('Zee Tamil HD'));
  assert.ok(names.includes('Zee Thirai HD'));

  // Test all built-in channels have valid logo URLs and groups
  for (const ch of BUILT_IN_SUN_ZEE_CHANNELS) {
    assert.ok(ch.logoUrl?.startsWith('https://'), `Expected valid logo for ${ch.name}`);
    assert.ok(ch.group.length > 0, `Expected valid group for ${ch.name}`);
    assert.ok(ch.streamUrl.startsWith('http'), `Expected valid streamUrl for ${ch.name}`);
  }

  // Test merge preserves and prioritizes Sun and Zee channels
  const merged = mergeAndPrioritizeTamilChannels(BUILT_IN_SUN_ZEE_CHANNELS, []);
  assert.ok(merged.length >= 9);
  assert.equal(merged[0].quality, '1080p');
});

