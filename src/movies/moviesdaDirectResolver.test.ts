import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractMoviesdaPageItems,
  extractMoviesdaSeriesFromIndexHtml,
  fetchMoviesdaSeriesEpisodes,
  isMoviesdaRelatedUrl,
  normalizeMoviesdaQualityLabel,
  parseMoviesdaSeasonEpisode,
  resolveMoviesdaDownloadUrl,
  slugifyMoviesdaTitle,
} from './moviesdaDirectResolver.ts';
import { isEligibleForIsaiDub } from './isaiDubDirectResolver.ts';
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

test('isMoviesdaRelatedUrl accepts moviesda37 and hop CDN domains while rejecting unrelated hosts', () => {
  assert.equal(isMoviesdaRelatedUrl('https://moviesda37.com/tamil-web-series-download/'), true);
  assert.equal(isMoviesdaRelatedUrl('https://download.moviespage.xyz/download/file/411022'), true);
  assert.equal(isMoviesdaRelatedUrl('https://movies.downloadpage.xyz/download/page/411022'), true);
  assert.equal(isMoviesdaRelatedUrl('https://cdn.uptomkv.ch/download.php?dl=abc'), true);
  assert.equal(isMoviesdaRelatedUrl('https://download.fastbytes.xyz/download.php?dl=abc'), true);
  assert.equal(isMoviesdaRelatedUrl('https://evil-moviesda.com/download/abc/'), false);
  assert.equal(isMoviesdaRelatedUrl('https://isaidub.green/download/page/114550/'), false);
  assert.equal(isMoviesdaRelatedUrl('javascript:alert(1)'), false);
});

test('normalizeMoviesdaQualityLabel, parseMoviesdaSeasonEpisode, and slugifyMoviesdaTitle handle typical naming', () => {
  assert.equal(normalizeMoviesdaQualityLabel('Heartbeat S01 Ep 04 (1080p HD)'), '1080p');
  assert.equal(normalizeMoviesdaQualityLabel('Police Police 720p HD'), '720p');
  assert.equal(normalizeMoviesdaQualityLabel('Sample (1280x720)'), '720p');
  assert.deepEqual(parseMoviesdaSeasonEpisode('Season 02 Epi 09 (720p HD)'), { season: 2, episode: 9 });
  assert.equal(slugifyMoviesdaTitle('Police Police (2025) Tamil Web Series'), 'police-police');
});

test('extractMoviesdaSeriesFromIndexHtml extracts series links cleanly and skips nav/pagination', () => {
  const html = `
    <div class="f"><a href="/police-police-2025-tamil-web-series/">Police Police (2025) Tamil Web Series</a></div>
    <div class="f"><a href="/suzhal-2022-tamil-web-series/">Suzhal: The Vortex (2022)</a></div>
    <a href="/tamil-web-series-download/?get-page=2">Next</a>
    <a href="/download/12345/">Download</a>
  `;
  const entries = extractMoviesdaSeriesFromIndexHtml(html);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].id, 'mda:police-police-2025-tamil-web-series');
  assert.equal(entries[0].title, 'Police Police');
  assert.equal(entries[0].year, '2025');
  assert.equal(entries[1].id, 'mda:suzhal-2022-tamil-web-series');
});

test('fetchMoviesdaSeriesEpisodes crawls season folders + pagination and orders episodes numerically', async () => {
  const routes: Record<string, string> = {
    'https://moviesda37.com/police-police-2025-tamil-web-series/': `
      <div class="f"><a href="/police-police-2025-season-01-web-series/">Season 01</a></div>
    `,
    'https://moviesda37.com/police-police-2025-season-01-web-series/': `
      <div class="f"><a href="/police-police-season-01-720p-hd/">720p HD</a></div>
    `,
    'https://moviesda37.com/police-police-season-01-720p-hd/': `
      <a href="/download/police-police-s01-ep-03-720p/">Police Police S01 Epi 03 (720p HD) (180 MB)</a>
      <a href="/download/police-police-s01-ep-01-720p/">Police Police S01 Epi 01 (720p HD) (165 MB)</a>
      <a href="/police-police-season-01-720p-hd/?page=2">2</a>
    `,
    'https://moviesda37.com/police-police-season-01-720p-hd/?page=2': `
      <a href="/download/police-police-s01-ep-02-720p/">Police Police S01 Epi 02 (720p HD) (170 MB)</a>
    `,
  };

  const fetcher: HopFetcher = async (url) => {
    const body = routes[url];
    if (!body) return mockResponse({ url, status: 404, body: 'Not Found' });
    return mockResponse({ url, body });
  };

  const res = await fetchMoviesdaSeriesEpisodes({
    seriesId: 'mda:police-police-2025-tamil-web-series',
    requestedQuality: '720p',
    skipCache: true,
    fetcher,
    dnsChecker: async () => true,
  });

  assert.ok(res);
  assert.equal(res.episodes.length, 3);
  assert.deepEqual(
    res.episodes.map((e) => e.episode),
    [1, 2, 3]
  );
  assert.equal(res.episodes[0].stream?.sourceAddon, 'Moviesda Direct');
  assert.equal(
    res.episodes[0].stream?.pendingResolveUrl,
    'https://moviesda37.com/download/police-police-s01-ep-01-720p/'
  );
});

test('extractMoviesdaPageItems skips trailer/sample downloads and detects folders', () => {
  const html = `
    <a href="/download/sample-123/">Sample Video</a>
    <a href="/download/ep-05-720p/">S01 Ep 05 720p HD (210 MB)</a>
    <a href="/some-show-season-02/">Season 02</a>
  `;
  const parsed = extractMoviesdaPageItems(html, 'https://moviesda37.com/some-show/');
  assert.equal(parsed.episodes.length, 1);
  assert.equal(parsed.episodes[0].episode, 5);
  assert.equal(parsed.subFolders.length, 1);
});

test('resolveMoviesdaDownloadUrl unwraps 4-hop chain and encodes literal spaces in uptomkv CDN redirect URLs', async () => {
  const rawRedirectWithSpaces =
    'https://mv1.uptomkv.ch/files/Tamil 2025 Movies/Police_Police_Ep01.mp4?h=abc123&e=999999';

  const fetcher: HopFetcher = async (url) => {
    if (url === 'https://moviesda37.com/download/police-police-s01-ep-01-720p/') {
      return mockResponse({
        url,
        body: `<a href="https://download.moviespage.xyz/download/file/411022">Download Server 1</a>`,
      });
    }
    if (url === 'https://download.moviespage.xyz/download/file/411022') {
      return mockResponse({
        url,
        body: `
          <div class="details">File Name: Moviesda.Mobi - Police Police S01 Ep01 720p HD.mp4 File Size: 165.4MB Duration: 34:10</div>
          <a href="https://movies.downloadpage.xyz/download/page/411022">Download Server 1</a>
        `,
      });
    }
    if (url === 'https://movies.downloadpage.xyz/download/page/411022') {
      return mockResponse({
        url,
        body: `<a href="https://cdn.uptomkv.ch/download.php?dl=encodedPayload">Download Server 1</a>`,
      });
    }
    if (url === 'https://cdn.uptomkv.ch/download.php?dl=encodedPayload') {
      return mockResponse({
        url,
        status: 302,
        headers: { location: rawRedirectWithSpaces },
      });
    }
    return mockResponse({ url, status: 404, body: 'Not Found' });
  };

  const result = await resolveMoviesdaDownloadUrl(
    'https://moviesda37.com/download/police-police-s01-ep-01-720p/',
    {
      fetcher,
      dnsChecker: async () => true,
    }
  );

  assert.equal(result.ok, true);
  assert.equal(
    result.finalUrl,
    'https://mv1.uptomkv.ch/files/Tamil%202025%20Movies/Police_Police_Ep01.mp4?h=abc123&e=999999'
  );
  assert.equal(result.filename, 'Police Police S01 Ep01 720p HD.mp4');
  assert.equal(result.sizeLabel, '165.4 MB');
  assert.ok(result.streamUrl?.startsWith('/api/movies/direct-stream/'));
});

test('isEligibleForIsaiDub allows Tamil Dubbed & Hollywood Movies/Web Series while blocking native Tamil content', () => {
  // Allowed: Hollywood & Tamil Dubbed movies
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: false,
      movieId: 'tmv:123',
      catalogSource: '1TamilMV · Hollywood',
      title: 'Captain America: Brave New World',
    }),
    true
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: false,
      movieId: 'tt1234567',
      catalogSource: 'Tamil Dubbed',
      title: 'Pushpa 2',
    }),
    true
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: false,
      movieId: 'tt999888',
      catalogSource: 'Genre',
      title: 'Interstellar',
      language: 'English',
      country: 'United States',
    }),
    true
  );

  // Allowed: Tamil Dubbed & Hollywood / Marvel Web Series
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: true,
      movieId: 'tt123456',
      catalogSource: '1TamilMV · Hollywood',
      title: 'Daredevil: Born Again',
    }),
    true
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: true,
      movieId: 'idb:squid-game-2021-tamil-dubbed-web-series',
      catalogSource: 'isaiDub · Tamil Dubbed Web Series',
      title: 'Squid Game',
    }),
    true
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: true,
      movieId: 'tt10919420',
      catalogSource: 'Global Series',
      title: 'Squid Game',
      language: 'Korean',
      country: 'South Korea',
    }),
    true
  );

  // Blocked: Native Tamil Web Series (Moviesda) & native Tamil movies
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: true,
      movieId: 'mda:police-police-2025-tamil-web-series',
      catalogSource: 'Moviesda · Tamil Web Series',
      title: 'Police Police',
    }),
    false
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: true,
      movieId: 'tt887766',
      catalogSource: 'MediaFusion · Tamil Web Series',
      title: 'Suzhal: The Vortex',
      language: 'Tamil',
      country: 'India',
    }),
    false
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: false,
      movieId: 'tmv:9876',
      catalogSource: '1TamilMV · Tamil',
      title: 'Vidaamuyarchi',
    }),
    false
  );
  assert.equal(
    isEligibleForIsaiDub({
      isSeries: false,
      movieId: 'tt554433',
      catalogSource: 'Genre',
      title: 'Amaran',
      language: 'Tamil',
      country: 'India',
    }),
    false
  );
});
