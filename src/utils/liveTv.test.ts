import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_SUN_ZEE_CHANNELS,
  BUILT_IN_VIJAY_CHANNELS,
  LIVE_TV_PRESET_AMAZEYOURSELF_URL,
  LIVE_TV_PRESET_GMAX_URL,
  LIVE_TV_SOURCE_PRESETS,
  channelToMediaItem,
  hexToBase64Url,
  isFullHdQuality,
  isLikelyTamilChannel,
  isSunNetworkChannel,
  isVijayNetworkChannel,
  isZeeNetworkChannel,
  mergeAndPrioritizeTamilChannels,
  normalizeLiveTvPlaylistUrl,
  parseGmaxJioTvMasterJson,
  parseM3uPlaylist,
  partitionLiveTvChannels,
  qualityRank,
  rewriteDashManifestUrls,
  rewriteHlsManifestUrls,
  sanitizeM3uHeaderValue,
  splitStreamPipeHeaders,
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

test('diagnoses Live TV HTTP 403/404/451/5xx errors distinctly from codec format errors', () => {
  const blocked = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Travelxp HD.m3u8',
    sourceUrl: 'https://cdn.example.com/live/travelxp.m3u8',
    isLiveStream: true,
    httpStatus: 403,
  });
  assert.match(blocked.title, /Geo-Blocked/i);
  assert.equal(blocked.canRetryRemux, false);

  const jioGeoBlocked = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Adithya TV.mpd',
    sourceUrl: 'https://jiotvmblive.cdn.jio.com/bpk-tv/Adithya_TV_MOB/WDVLive/index.mpd',
    isLiveStream: true,
    httpStatus: 451,
  });
  assert.match(jioGeoBlocked.title, /Geo-Blocked.*451/i);
  assert.equal(jioGeoBlocked.canRetryRemux, false);

  const host502 = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Sample.m3u8',
    sourceUrl: 'https://cdn.example.com/live/sample.m3u8',
    isLiveStream: true,
    httpStatus: 502,
  });
  assert.match(host502.title, /Host Error \(502\)/i);
  assert.equal(host502.canRetryRemux, false);

  const exhaustedRemux = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Sample.m3u8',
    sourceUrl: 'https://cdn.example.com/live/sample.m3u8',
    isLiveStream: true,
    failedStage: 'remux',
  });
  assert.match(exhaustedRemux.title, /Stream Unavailable/i);
  assert.equal(exhaustedRemux.canRetryRemux, false);

  const offline = diagnoseVideoPlaybackError({
    mediaErrorCode: 4,
    filename: 'Marutam TV.m3u8',
    sourceUrl: 'https://cdn.example.com/live/marutam.m3u8',
    isLiveStream: true,
    httpStatus: 404,
  });
  assert.match(offline.title, /Offline/i);
});

test('accurately identifies Sun Network, Zee Network, and Vijay Television channels and parses backslashes', () => {
  // Test network identification helpers
  assert.equal(isSunNetworkChannel('Sun Smart TV HD'), true);
  assert.equal(isZeeNetworkChannel('Zee News'), true);
  assert.equal(isVijayNetworkChannel('Star Vijay'), true);
  assert.equal(isVijayNetworkChannel('Vijay Takkar HD'), true);

  // Test built-in Vijay lineup
  assert.ok(BUILT_IN_VIJAY_CHANNELS.length >= 2);
  assert.equal(BUILT_IN_VIJAY_CHANNELS[0].name, 'Star Vijay');

  // Test backslash URL normalization in parseM3uPlaylist
  const m3uWithBackslashes = '#EXTM3U\n#EXTINF:-1 group-title="Entertainment",Star Vijay\nhttps://da86m1sqpm3o0.cloudfront.net/28072023/smil:starvijayuk.smil/playlist.m3u8\n';
  const parsed = parseM3uPlaylist(m3uWithBackslashes, 'Tamil');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].streamUrl, 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:starvijayuk.smil/playlist.m3u8');
});

test('normalizes amazeyourself/m3u GitHub URLs and separates Tamil vs Other channels cleanly', () => {
  assert.ok(
    LIVE_TV_SOURCE_PRESETS.some((p) => p.url === LIVE_TV_PRESET_AMAZEYOURSELF_URL)
  );
  assert.equal(
    normalizeLiveTvPlaylistUrl('https://github.com/amazeyourself/m3u'),
    LIVE_TV_PRESET_AMAZEYOURSELF_URL
  );
  assert.equal(
    normalizeLiveTvPlaylistUrl('https://github.com/amazeyourself/m3u/tree/main/'),
    LIVE_TV_PRESET_AMAZEYOURSELF_URL
  );
  assert.equal(
    normalizeLiveTvPlaylistUrl('https://github.com/amazeyourself/m3u/blob/main/ashokadigital.m3u'),
    'https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u'
  );

  const sampleMultiRepo = `#EXTM3U
#EXTINF:-1 group-title="Tamil Nadu Channels",Polimer News
https://cdn.example.com/polimer-news/index.m3u8

#EXTINF:-1 group-title="Christian Tv Channels",Angel TV HD
https://cdn.example.com/angel/index.m3u8

#EXTINF:-1 group-title="Bakthi",Sankara TV
https://cdn.example.com/sankara/index.m3u8

#EXTINF:-1 group-title="Karnataka Channels",Public TV
https://cdn.example.com/publictv-kn/index.m3u8

#EXTINF:-1 group-title="Andhra Pradesh and Telangana",TV9 Telugu
https://cdn.example.com/tv9te/index.m3u8

#EXTINF:-1 group-title="Nepali",Kantipur TV
https://cdn.example.com/kantipur/index.m3u8
`;

  const parsed = parseM3uPlaylist(sampleMultiRepo, 'India', {
    dropKnownDeadHosts: true,
    excludeRawGroupPattern: /nepali/i,
  });
  assert.equal(parsed.length, 5);

  const polimer = parsed.find((c) => c.name === 'Polimer News');
  assert.equal(polimer?.language, 'Tamil');
  assert.equal(polimer?.group, 'News');

  const angel = parsed.find((c) => c.name === 'Angel TV HD');
  assert.equal(angel?.language, 'Tamil');
  assert.equal(angel?.group, 'Devotional');

  const sankara = parsed.find((c) => c.name === 'Sankara TV');
  assert.equal(sankara?.group, 'Devotional');

  const publicTv = parsed.find((c) => c.name === 'Public TV');
  assert.equal(publicTv?.language, 'Kannada');

  const tv9 = parsed.find((c) => c.name === 'TV9 Telugu');
  assert.equal(tv9?.language, 'Telugu');

  const { tamil, other } = partitionLiveTvChannels(parsed);
  assert.equal(tamil.length, 3);
  assert.equal(other.length, 2);
  assert.ok(tamil.every((c) => c.language === 'Tamil'));
  assert.ok(other.every((c) => c.language !== 'Tamil'));
  assert.equal(channelToMediaItem(tv9!).audioTracks?.[0], 'Telugu Live Audio');
});

test('parses Gmax-JioTV URLs, pipe headers, #EXTHTTP JSON headers, and Master.json with Tamil vs Other split', () => {
  assert.ok(LIVE_TV_SOURCE_PRESETS.some((p) => p.url === LIVE_TV_PRESET_GMAX_URL));
  assert.equal(
    normalizeLiveTvPlaylistUrl('https://github.com/purupc00-dev/Gmax-JioTV'),
    LIVE_TV_PRESET_GMAX_URL
  );
  assert.equal(
    normalizeLiveTvPlaylistUrl('https://github.com/purupc00-dev/Gmax-JioTV/tree/main/'),
    LIVE_TV_PRESET_GMAX_URL
  );

  const pipeParsed = splitStreamPipeHeaders(
    'https://jiotvmblive.cdn.jio.com/bpk-tv/Sun_TV_MOB/output/index.mpd?|cookie=__hdnea__%3Dst%3D123~hmac%3Dabc&user-agent=PlaYtv%2F7.1.3&origin=https%3A%2F%2Fwww.jiocinema.com&referer=https%3A%2F%2Fwww.jiocinema.com%2F'
  );
  assert.equal(
    pipeParsed.url,
    'https://jiotvmblive.cdn.jio.com/bpk-tv/Sun_TV_MOB/output/index.mpd'
  );
  assert.equal(pipeParsed.cookie, '__hdnea__=st=123~hmac=abc');
  assert.equal(pipeParsed.userAgent, 'PlaYtv/7.1.3');
  assert.equal(pipeParsed.origin, 'https://www.jiocinema.com');
  assert.equal(pipeParsed.referer, 'https://www.jiocinema.com/');

  const m3uWithExtHttp = `#EXTM3U
#EXTINF:-1 group-title="Tamil",Sun TV HD
#EXTHTTP:{"cookie":"session=xyz","user-agent":"JioAgent/1.0","origin":"https://player.example.com","referer":"https://player.example.com/"}
https://cdn.example.com/suntv/master.m3u8?|cookie=pipe_override%3D1
`;
  const m3uParsed = parseM3uPlaylist(m3uWithExtHttp, 'Tamil');
  assert.equal(m3uParsed.length, 1);
  assert.equal(m3uParsed[0].streamUrl, 'https://cdn.example.com/suntv/master.m3u8');
  assert.equal(m3uParsed[0].cookie, 'pipe_override=1');
  assert.equal(m3uParsed[0].userAgent, 'JioAgent/1.0');
  assert.equal(m3uParsed[0].origin, 'https://player.example.com');
  assert.equal(m3uParsed[0].referer, 'https://player.example.com/');

  const masterJson = JSON.stringify({
    channels: [
      {
        id: '899',
        source: 'JioTV_S1',
        isPrimary: true,
        name: 'Colors Tamil HD',
        logo: 'https://cdn.example.com/colors_tamil.png',
        group: 'Tamil',
        language: 'Hindi',
        tvgId: 'ColorsTamil.in',
        url: 'https://jiotv.example.com/colors_tamil/index.mpd?|cookie=__hdnea__=abc',
        streamType: 'mpd',
        licenseKey: '0123456789abcdef0123456789abcdef:fedcba9876543210fedcba9876543210',
        cookie: '__hdnea__=abc',
        origin: 'https://www.jio.com',
        referrer: 'https://www.jio.com/',
        userAgent: 'plaYtv/7.1.5',
      },
      {
        id: 'ss2t',
        source: 'JioTV_S2',
        isPrimary: false,
        name: 'STAR SPORTS 2 Tamil',
        logo: 'https://cdn.example.com/ss2t.png',
        group: 'Sports',
        language: 'Multi',
        url: 'https://cdn.example.com/ss2t/playlist.m3u8',
        streamType: 'hls',
      },
      {
        id: 'dd1',
        source: 'FreeDish',
        isPrimary: false,
        name: 'DD India',
        logo: 'https://cdn.example.com/ddindia.png',
        group: 'News',
        language: 'English',
        url: 'https://d2lk5u59tns74c.cloudfront.net/out/v1/ddindia/index.m3u8',
        streamType: 'hls',
      },
      {
        id: 'unsafe',
        name: 'Bad SSRF',
        url: 'http://127.0.0.1/internal.m3u8',
      },
    ],
  });

  const gmaxChannels = parseGmaxJioTvMasterJson(masterJson, { sourcePrefix: 'Gmax' });
  assert.equal(gmaxChannels.length, 3);
  const colorsTamil = gmaxChannels.find((c) => c.name === 'Colors Tamil HD');
  assert.equal(colorsTamil?.language, 'Tamil');
  assert.equal(colorsTamil?.format, 'dash');
  assert.equal(colorsTamil?.clearKey?.kid, '0123456789abcdef0123456789abcdef');
  assert.equal(colorsTamil?.cookie, '__hdnea__=abc');
  assert.equal(colorsTamil?.origin, 'https://www.jio.com');

  const mediaItem = channelToMediaItem(colorsTamil!);
  assert.equal(mediaItem.streamCookie, '__hdnea__=abc');
  assert.equal(mediaItem.streamOrigin, 'https://www.jio.com');

  const { tamil, other } = partitionLiveTvChannels(gmaxChannels);
  assert.equal(tamil.length, 2);
  assert.equal(other.length, 1);
  assert.equal(other[0].name, 'DD India');

  const rewrittenHls = rewriteHlsManifestUrls(
    '#EXTM3U\n#EXTINF:6,\nseg0.ts\n',
    'https://cdn.example.com/live/master.m3u8',
    'https://www.jio.com/',
    'plaYtv/7.1.5',
    '__hdnea__=abc',
    'https://www.jio.com'
  );
  assert.ok(rewrittenHls.includes('cookie=__hdnea__%3Dabc'));
  assert.ok(rewrittenHls.includes('origin=https%3A%2F%2Fwww.jio.com'));

  const rewrittenDash = rewriteDashManifestUrls(
    '<MPD><Period><AdaptationSet><SegmentTemplate media="seg_$Number$.m4s"/></AdaptationSet></Period></MPD>',
    'https://cdn.example.com/live/index.mpd',
    'https://www.jio.com/',
    'plaYtv/7.1.5',
    '__hdnea__=abc',
    'https://www.jio.com'
  );
  assert.ok(rewrittenDash.includes('cookie=__hdnea__%3Dabc'));
  assert.ok(rewrittenDash.includes('origin=https%3A%2F%2Fwww.jio.com'));

  const multiDrmMpd = `<MPD><Period><AdaptationSet contentType="audio"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="928E0F52"/><ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED"><cenc:pssh>wv</cenc:pssh></ContentProtection><ContentProtection schemeIdUri="urn:uuid:9A04F079-9840-4286-AB92-E65BE0885F95" value="MSPR 2.0"><cenc:pssh>pr</cenc:pssh></ContentProtection><SegmentTemplate media="a.m4s"/></AdaptationSet><AdaptationSet contentType="video"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="928E0F52"/><ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED"/><SegmentTemplate media="v.m4s"/></AdaptationSet></Period></MPD>`;
  const clearKeyOnlyMpd = rewriteDashManifestUrls(
    multiDrmMpd,
    'https://login.example.com/bpk-tv/22378/output/index.mpd',
    undefined,
    undefined,
    undefined,
    undefined,
    true
  );
  assert.equal(clearKeyOnlyMpd.includes('EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED'), false);
  assert.equal(clearKeyOnlyMpd.includes('9A04F079-9840-4286-AB92-E65BE0885F95'), false);
  assert.equal(clearKeyOnlyMpd.match(/e2719d58-a985-b3c9-781a-b030af78d30e/gi)?.length, 2);

  const prioritized = mergeAndPrioritizeTamilChannels(
    [
      {
        id: 'jio-vijay',
        name: 'Star Vijay',
        streamUrl: 'https://jiotvpllive.cdn.jio.com/bpk-tv/Star_Vijay_BTS/WDVLive/index.mpd',
        group: 'Entertainment',
        quality: '1080p',
        language: 'Tamil',
        format: 'dash',
        sourceLabel: 'Gmax · JioTV_S11',
      },
      {
        id: 'cf-vijay',
        name: 'Star Vijay',
        streamUrl: 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:starvijayuk.smil/playlist.m3u8',
        group: 'Entertainment',
        quality: '1080p',
        language: 'Tamil',
        format: 'hls',
        sourceLabel: 'Vijay Network (CloudFront)',
      },
    ],
    []
  );
  assert.equal(prioritized[0].id, 'cf-vijay');
});
