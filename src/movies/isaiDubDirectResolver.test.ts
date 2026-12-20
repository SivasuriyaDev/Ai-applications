import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIsaiDubSlugCandidates,
  extractIsaiDubListingItemsFromHtml,
  extractIsaiDubMirrorOriginFromHtml,
  fetchIsaiDubSeriesEpisodes,
  fetchIsaiDubTamilWebSeriesCatalog,
  isIsaiDubRelatedUrl,
  normalizeQualityLabel,
  parseIsaiDubDetailPageLinks,
  parseSeasonEpisodeFromText,
  resolveIsaiDubDownloadUrl,
  scoreIsaiDubTitleMatch,
  searchIsaiDubDirectLinks,
} from './isaiDubDirectResolver.ts';
import type { HopFetcher, MockableFetchResponse } from './tamilMvDirectResolver.ts';

function mockResponse(opts: {
  url: string;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}): MockableFetchResponse {
  const status = opts.status ?? 200;
  const headerMap = new Map(
    Object.entries(opts.headers ?? { 'content-type': 'text/html; charset=UTF-8' }).map(([k, v]) => [
      k.toLowerCase(),
      v,
    ])
  );
  return {
    status,
    ok: status >= 200 && status < 300,
    url: opts.url,
    headers: {
      get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
    },
    text: async () => opts.body ?? '',
    body: { cancel: async () => {} },
  };
}

test('isIsaiDubRelatedUrl matches isaiDub entry, mirror, and download hop domains only', () => {
  assert.equal(isIsaiDubRelatedUrl('https://www.isaiidub.net/'), true);
  assert.equal(isIsaiDubRelatedUrl('https://isaidub.green/download/page/114550/'), true);
  assert.equal(isIsaiDubRelatedUrl('https://isaidubmovies.com/download/page/114480/'), true);
  assert.equal(isIsaiDubRelatedUrl('https://dubpage.xyz/download/view/114550'), true);
  assert.equal(isIsaiDubRelatedUrl('https://dubmv.xyz/download/file/114550'), true);
  assert.equal(isIsaiDubRelatedUrl('https://dub.uptodub.ch/download/file/99097'), true);
  assert.equal(isIsaiDubRelatedUrl('https://download.isaidub.dad/download.php?url=https://s07.dubshare.one/file.mp4'), true);
  assert.equal(isIsaiDubRelatedUrl('https://evil-isaidub.com/download/page/1/'), false);
  assert.equal(isIsaiDubRelatedUrl('https://www.1tamilmv.de/index.php?/forums/topic/123'), false);
  assert.equal(isIsaiDubRelatedUrl('https://drive.google.com/file/d/abc123'), false);
  assert.equal(isIsaiDubRelatedUrl('javascript:alert(1)'), false);
});

test('extractIsaiDubMirrorOriginFromHtml discovers active mirror from isaiidub.net links', () => {
  const html = `
    <html><body>
      <a href="https://isaidub.green/recent-updates/">Latest Updates</a>
      <a href="https://isaidub.green/tamil-2026-dubbed-movies/">2026 Movies</a>
      <a href="https://isaidub.green/tamil-dubbed-web-series/">Web Series</a>
      <a href="https://www.isaiidub.net/">Home</a>
    </body></html>
  `;
  assert.equal(extractIsaiDubMirrorOriginFromHtml(html), 'https://isaidub.green');
});

test('buildIsaiDubSlugCandidates generates movie and web series slugs cleanly', () => {
  const movieUrls = buildIsaiDubSlugCandidates('https://isaidub.green', 'Mutiny (2026)', '2026', false);
  assert.ok(movieUrls.includes('https://isaidub.green/movie/mutiny-2026-tamil-dubbed-movie/'));
  assert.ok(movieUrls.includes('https://isaidub.green/movie/mutiny-tamil-dubbed-movie/'));

  const seriesUrls = buildIsaiDubSlugCandidates('https://isaidub.green', 'Beast Games', '2026', true, 3);
  assert.equal(seriesUrls[0], 'https://isaidub.green/movie/beast-games-2026-tamil-dubbed-web-series/');
  assert.ok(seriesUrls.includes('https://isaidub.green/movie/beast-games-season-03-tamil-dubbed-movie/'));

  const squidS1 = buildIsaiDubSlugCandidates('https://isaidub.green', 'Squid Game', '2021', true, 1);
  assert.ok(squidS1.includes('https://isaidub.green/movie/squid-game-2021-season-01-tamil-dubbed-movie/'));
  assert.ok(squidS1.includes('https://isaidub.green/movie/squid-game-season-01-tamil-dubbed-movie/'));
});

test('scoreIsaiDubTitleMatch strongly prefers exact title, year, and type alignment', () => {
  const exact = scoreIsaiDubTitleMatch(
    'Mutiny',
    '2026',
    'Mutiny (2026)',
    'https://isaidub.green/movie/mutiny-2026-tamil-dubbed-movie/',
    false
  );
  const wrongYear = scoreIsaiDubTitleMatch(
    'Mutiny',
    '2026',
    'Mutiny (2019)',
    'https://isaidub.green/movie/mutiny-2019-tamil-dubbed-movie/',
    false
  );
  const unrelated = scoreIsaiDubTitleMatch(
    'Mutiny',
    '2026',
    'Moon Crash (2022)',
    'https://isaidub.green/movie/moon-crash-2022-tamil-dubbed-movie/',
    false
  );
  assert.ok(exact >= 1200, `expected strong score, got ${exact}`);
  assert.ok(exact > wrongYear);
  assert.ok(unrelated < 300);
});

test('normalizeQualityLabel and parseSeasonEpisodeFromText parse episode & resolution tags', () => {
  assert.equal(normalizeQualityLabel('Mutiny 2026 1080p HD (1.4 GB)'), '1080p');
  assert.equal(normalizeQualityLabel('Beast Games 720p HD'), '720p');
  assert.equal(normalizeQualityLabel('Sample 360p'), '360p');
  assert.deepEqual(
    parseSeasonEpisodeFromText('isaiDub.io - Beast Games (2026) Season 03 (Epi 02) 720p HD'),
    { season: 3, episode: 2 }
  );
});

test('extractIsaiDubListingItemsFromHtml and parseIsaiDubDetailPageLinks extract movies and episodes', () => {
  const listingHtml = `
    <a href="/movie/mutiny-2026-tamil-dubbed-movie/">Mutiny (2026) Tamil Dubbed Movie (Original HD) [1080p HD]</a>
    <a href="/movie/beast-games-2026-tamil-dubbed-web-series/">Beast Games (2026)</a>
    <a href="/movie/tamil-dubbed-movies-collections/">Collections</a>
  `;
  const listings = extractIsaiDubListingItemsFromHtml(listingHtml, 'https://isaidub.green/recent-updates/');
  assert.equal(listings.length, 2);
  assert.equal(listings[0].title, 'Mutiny (2026) Tamil Dubbed Movie');
  assert.equal(listings[0].isSeries, false);
  assert.equal(listings[1].isSeries, true);

  const seriesEpHtml = `
    <a href="/download/page/114486/">isaiDub.io - Beast Games (2026) Season 03 (Epi 03) 720p HD (420 MB)</a>
    <a href="/download/page/114485/">isaiDub.io - Beast Games (2026) Season 03 (Epi 02) 720p HD (410 MB)</a>
    <a href="/download/page/114484/">isaiDub.io - Beast Games (2026) Season 03 (Epi 01) 720p HD (400 MB)</a>
  `;
  const parsed = parseIsaiDubDetailPageLinks(
    seriesEpHtml,
    'https://isaidub.green/movie/beast-games-2026-season-03-movie-720p-hd/',
    { isSeries: true, targetSeason: 3, targetEpisode: 2 }
  );
  assert.equal(parsed.downloadLinks.length, 3);
  assert.equal(parsed.downloadLinks[0].episode, 2);
  assert.equal(parsed.downloadLinks[0].season, 3);
  assert.equal(parsed.downloadLinks[0].sizeLabel, '410 MB');
});

test('searchIsaiDubDirectLinks traverses movie -> Original -> 1080p/720p -> /download/page/', async () => {
  const routes: Record<string, string> = {
    'https://www.isaiidub.net/': `<a href="https://isaidub.green/recent-updates/">Latest</a>`,
    'https://isaidub.green/movie/mutiny-2026-tamil-dubbed-movie/': `
      <a href="/movie/mutiny-movie-original/">Mutiny (Original)</a>
    `,
    'https://isaidub.green/movie/mutiny-movie-original/': `
      <a href="/movie/mutiny-movie-1080p-hd/">Mutiny (1080p HD)</a>
      <a href="/movie/mutiny-movie-720p-hd/">Mutiny (720p HD)</a>
    `,
    'https://isaidub.green/movie/mutiny-movie-1080p-hd/': `
      <a href="/download/page/114550/">isaiDub.io - Mutiny 2026 Original 1080p HD (1.4 GB)</a>
    `,
    'https://isaidub.green/movie/mutiny-movie-720p-hd/': `
      <a href="/download/page/114551/">isaiDub.io - Mutiny 2026 Original 720p HD (900 MB)</a>
    `,
  };

  const fetcher: HopFetcher = async (url) => {
    const body = routes[url];
    if (!body) return mockResponse({ url, status: 404, body: 'Not Found' });
    return mockResponse({ url, body });
  };

  const results = await searchIsaiDubDirectLinks({
    title: 'Mutiny',
    year: '2026',
    isSeries: false,
    fetcher,
    dnsChecker: async () => true,
    skipCache: true,
  });

  assert.equal(results.length, 2);
  assert.equal(results[0].qualityLabel, '1080p');
  assert.equal(results[0].sizeLabel, '1.4 GB');
  assert.equal(results[0].downloadPageUrl, 'https://isaidub.green/download/page/114550/');
  assert.equal(results[1].qualityLabel, '720p');
});

test('resolveIsaiDubDownloadUrl unwraps 4-hop chain and preserves Cloudflare R2 AWS4 signature params', async () => {
  const signedR2Url =
    'https://s07.example.r2.cloudflarestorage.com/Mutiny_2026_1080p.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef123456';

  const fetcher: HopFetcher = async (url) => {
    if (url === 'https://isaidub.green/download/page/114550/') {
      return mockResponse({
        url,
        body: `<a href="https://dubpage.xyz/download/view/114550">Download Server 1</a>`,
      });
    }
    if (url === 'https://dubpage.xyz/download/view/114550') {
      return mockResponse({
        url,
        body: `<a href="https://dubmv.xyz/download/file/114550">Download Server 1</a>`,
      });
    }
    if (url === 'https://dubmv.xyz/download/file/114550') {
      return mockResponse({
        url,
        body: `
          <div class="details"><strong>File Name:</strong> isaiDub.io - Mutiny 2026 Original 1080p HD (1.4 GB).mp4 File Size: 1.44GB Video Size: 1920x960 Format: Mp4 Duration: 01:35:03 minAdded On: 19 December 2026</div>
          <a href="https://download.isaidub.dad/download.php?url=https://s07.dubshare.one/Mutiny.mp4">Download Server 1</a>
        `,
      });
    }
    if (url.startsWith('https://download.isaidub.dad/download.php')) {
      return mockResponse({
        url,
        status: 302,
        headers: { location: signedR2Url },
      });
    }
    return mockResponse({ url, status: 404, body: 'Not Found' });
  };

  const result = await resolveIsaiDubDownloadUrl('https://isaidub.green/download/page/114550/', {
    fetcher,
    dnsChecker: async () => true,
  });

  assert.equal(result.ok, true);
  assert.equal(result.finalUrl, signedR2Url);
  assert.ok(result.finalUrl?.includes('X-Amz-Signature=deadbeef123456'));
  assert.ok(result.streamUrl?.startsWith('/api/movies/direct-stream/'));
  assert.equal(result.filename, 'Mutiny 2026 Original 1080p HD.mp4');
  assert.equal(result.sizeLabel, '1.44 GB');
  assert.equal(result.usedGDrive, false);
});

test('resolveIsaiDubDownloadUrl blocks unsafe private redirect destinations', async () => {
  const fetcher: HopFetcher = async (url) => {
    if (url === 'https://isaidub.green/download/page/999/') {
      return mockResponse({
        url,
        status: 302,
        headers: { location: 'http://127.0.0.1:8080/secret.mp4' },
      });
    }
    return mockResponse({ url, status: 404 });
  };

  const result = await resolveIsaiDubDownloadUrl('https://isaidub.green/download/page/999/', {
    fetcher,
    dnsChecker: async (u) => !u.includes('127.0.0.1'),
  });

  assert.equal(result.ok, false);
  assert.match(result.error || '', /unsafe/i);
});

test('scoreIsaiDubTitleMatch matches multi-season series titles across different premiere years', () => {
  const s2Match = scoreIsaiDubTitleMatch(
    'Squid Game',
    '2021',
    'Squid Game (Season 02) (2024)',
    'https://isaidub.green/movie/squid-game-season-02-tamil-dubbed-movie/',
    true
  );
  assert.ok(s2Match >= 1000, `expected strong multi-season score, got ${s2Match}`);
});

test('searchIsaiDubDirectLinks drills straight into target episode through 4-level web series tree and ranks full episode above sample', async () => {
  const routes: Record<string, string> = {
    'https://www.isaiidub.net/': `<a href="https://isaidub.green/recent-updates/">Latest</a>`,
    'https://isaidub.green/movie/squid-game-2021-season-01-tamil-dubbed-movie/': `
      <a href="/movie/82985/">Squid Game Season 01 (Epi 09)</a>
      <a href="/movie/82980/">Squid Game Season 01 (Epi 08)</a>
      <a href="/movie/82975/">Squid Game Season 01 (Epi 07)</a>
      <a href="/movie/82945/">Squid Game Season 01 (Epi 01)</a>
    `,
    'https://isaidub.green/movie/82945/': `
      <a href="/movie/82946/">Squid Game Season 01 (Epi 01) HD</a>
    `,
    'https://isaidub.green/movie/82946/': `
      <a href="/movie/82947/">Squid Game Season 01 (Epi 01) (640x360)</a>
    `,
    'https://isaidub.green/movie/82947/': `
      <a href="/download/page/82948/">Squid Game Season 01 (Epi 01) HD Sample</a>
      <a href="/download/page/82949/">Squid Game Season 01 (Epi 01) HD</a>
    `,
  };

  const fetcher: HopFetcher = async (url) => {
    const body = routes[url];
    if (!body) return mockResponse({ url, status: 404, body: 'Not Found' });
    return mockResponse({ url, body });
  };

  const results = await searchIsaiDubDirectLinks({
    title: 'Squid Game',
    year: '2021',
    isSeries: true,
    season: 1,
    episode: 1,
    fetcher,
    dnsChecker: async () => true,
    skipCache: true,
  });

  assert.equal(results.length, 2);
  assert.equal(results[0].downloadPageUrl, 'https://isaidub.green/download/page/82949/');
  assert.equal(results[0].season, 1);
  assert.equal(results[0].episode, 1);
});

test('fetchIsaiDubTamilWebSeriesCatalog scrapes dubbed web series index pages with idb: IDs', async () => {
  const routes: Record<string, string> = {
    'https://www.isaiidub.net/': `<a href="https://isaidub.green/recent-updates/">Latest</a>`,
    'https://isaidub.green/tamil-dubbed-web-series/': `
      <div class="f"><a href="/movie/squid-game-2021-tamil-dubbed-web-series/">Squid Game (2021) Tamil Dubbed Web Series</a></div>
      <div class="f"><a href="/movie/daredevil-born-again-2025-tamil-dubbed-web-series/">Daredevil Born Again (2025)</a></div>
      <a href="/tamil-dubbed-web-series/?get-page=2">Next</a>
    `,
  };

  const fetcher: HopFetcher = async (url) => {
    const body = routes[url];
    if (!body) return mockResponse({ url, status: 404, body: 'Not Found' });
    return mockResponse({ url, body });
  };

  const entries = await fetchIsaiDubTamilWebSeriesCatalog({
    maxPages: 1,
    skipCache: true,
    fetcher,
    dnsChecker: async () => true,
  });

  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, 'idb:squid-game-2021-tamil-dubbed-web-series');
  assert.equal(entries[0].title, 'Squid Game');
  assert.equal(entries[0].year, '2021');
  assert.equal(entries[1].id, 'idb:daredevil-born-again-2025-tamil-dubbed-web-series');
});

test('fetchIsaiDubSeriesEpisodes crawls full dubbed web series tree and sorts episodes season/episode-wise', async () => {
  const routes: Record<string, string> = {
    'https://www.isaiidub.net/': `<a href="https://isaidub.green/recent-updates/">Latest</a>`,
    'https://isaidub.green/movie/squid-game-2021-tamil-dubbed-web-series/': `
      <a href="/movie/squid-game-season-01/">Squid Game Season 01</a>
      <a href="/movie/squid-game-season-02/">Squid Game Season 02</a>
    `,
    'https://isaidub.green/movie/squid-game-season-01/': `
      <a href="/movie/sg-s01-720p/">Squid Game Season 01 (720p HD)</a>
    `,
    'https://isaidub.green/movie/sg-s01-720p/': `
      <a href="/download/page/90002/">isaiDub - Squid Game S01 (Epi 02) 720p HD (320 MB)</a>
      <a href="/download/page/90001/">isaiDub - Squid Game S01 (Epi 01) 720p HD (310 MB)</a>
    `,
    'https://isaidub.green/movie/squid-game-season-02/': `
      <a href="/movie/sg-s02-720p/">Squid Game Season 02 (720p HD)</a>
    `,
    'https://isaidub.green/movie/sg-s02-720p/': `
      <a href="/download/page/90011/">isaiDub - Squid Game S02 (Epi 01) 720p HD (400 MB)</a>
    `,
  };

  const fetcher: HopFetcher = async (url) => {
    const body = routes[url];
    if (!body) return mockResponse({ url, status: 404, body: 'Not Found' });
    return mockResponse({ url, body });
  };

  const res = await fetchIsaiDubSeriesEpisodes({
    seriesId: 'idb:squid-game-2021-tamil-dubbed-web-series',
    requestedQuality: '720p',
    skipCache: true,
    fetcher,
    dnsChecker: async () => true,
  });

  assert.ok(res);
  assert.deepEqual(res.seasons, [1, 2]);
  assert.equal(res.episodes.length, 3);
  assert.deepEqual(
    res.episodes.map((ep) => `S${ep.season}E${ep.episode}`),
    ['S1E1', 'S1E2', 'S2E1']
  );
  assert.equal(res.episodes[0].stream?.sourceAddon, 'isaiDub Direct');
  assert.equal(res.episodes[0].stream?.pendingResolveUrl, 'https://isaidub.green/download/page/90001/');
});

