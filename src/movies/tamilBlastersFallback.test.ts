import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractTamilBlastersAudioLanguages,
  isTamilBlastersRelatedUrl,
  parseSitemapLocs,
  parseTamilBlastersCatalogHtml,
  parseTamilBlastersDetailStreamsHtml,
  resolveTamilBlastersDownloadUrl,
  sanitizeTrustedTamilBlastersUrl,
  scoreTamilBlastersSlugMatch,
  type TamilBlastersHopFetcher,
} from './tamilBlastersFallback.ts';

test('sanitizeTrustedTamilBlastersUrl enforces https and exact hostname allowlist', () => {
  assert.equal(
    sanitizeTrustedTamilBlastersUrl('https://www.1tamilblasters.shop/killer-2026-tamil/'),
    'https://www.1tamilblasters.shop/killer-2026-tamil/'
  );
  assert.equal(
    sanitizeTrustedTamilBlastersUrl('https://1tamilblasters.shop/page/2/'),
    'https://1tamilblasters.shop/page/2/'
  );
  assert.equal(sanitizeTrustedTamilBlastersUrl('http://www.1tamilblasters.shop/killer/'), undefined);
  assert.equal(sanitizeTrustedTamilBlastersUrl('https://evil.example/killer/'), undefined);
  assert.equal(sanitizeTrustedTamilBlastersUrl('https://1tamilblasters.shop.evil.com/'), undefined);
});

test('isTamilBlastersRelatedUrl recognizes site pages and Swissupload wrapper links', () => {
  assert.equal(isTamilBlastersRelatedUrl('https://www.1tamilblasters.shop/killer-2026-tamil/'), true);
  assert.equal(
    isTamilBlastersRelatedUrl(
      'https://www.primefinancemortgageinsurancewealthcapitalinvestments.bond/files/www.1TamilBlasters.Shop_Killer_2026_1080p.mkv'
    ),
    true
  );
  assert.equal(isTamilBlastersRelatedUrl('https://evil.example/files/other.mkv'), false);
});

test('extractTamilBlastersAudioLanguages expands short tags cleanly', () => {
  assert.deepEqual(
    extractTamilBlastersAudioLanguages('Mutiny (2026) [Tam + Tel + Hin + Eng]'),
    ['Tamil', 'Telugu', 'Hindi', 'English']
  );
  assert.deepEqual(extractTamilBlastersAudioLanguages('Killer (2026) Tamil'), ['Tamil']);
});

test('parseSitemapLocs and scoreTamilBlastersSlugMatch prefer exact Tamil year match', () => {
  const xml = `
    <urlset>
      <url><loc>https://www.1tamilblasters.shop/killer-2026-tamil/</loc></url>
      <url><loc>https://www.1tamilblasters.shop/killer-2026-hin-mal-kan/</loc></url>
      <url><loc>https://www.1tamilblasters.shop/other-movie-2020-tamil/</loc></url>
    </urlset>
  `;
  const locs = parseSitemapLocs(xml);
  assert.equal(locs.length, 3);
  const sTamil = scoreTamilBlastersSlugMatch('Killer', '2026', locs[0]);
  const sNonTamil = scoreTamilBlastersSlugMatch('Killer', '2026', locs[1]);
  const sOther = scoreTamilBlastersSlugMatch('Killer', '2026', locs[2]);
  assert.ok(sTamil > sNonTamil);
  assert.ok(sTamil >= 460);
  assert.equal(sOther, 0);
});

test('parseTamilBlastersCatalogHtml extracts movie cards, posters, and flags', () => {
  const html = `
    <article>
      <a class="post-card-image" href="https://www.1tamilblasters.shop/killer-2026-tamil/" aria-label="Killer (2026) Tamil">
        <img src="https://www.1tamilblasters.shop/wp-content/uploads/2026/12/killer.jpg" alt="Killer (2026) Tamil" />
      </a>
      <h2><a href="https://www.1tamilblasters.shop/killer-2026-tamil/">Killer (2026) Tamil</a></h2>
    </article>
    <article>
      <a class="post-card-image" href="https://www.1tamilblasters.shop/mutiny-2026-tam-tel-hin-eng/">
        <img src="https://www.1tamilblasters.shop/wp-content/uploads/2026/12/mutiny.jpg" />
      </a>
      <h2><a href="https://www.1tamilblasters.shop/mutiny-2026-tam-tel-hin-eng/">Mutiny (2026) [Tam + Tel + Hin + Eng]</a></h2>
    </article>
    <article>
      <a class="post-card-image" href="https://www.1tamilblasters.shop/the-maze-2026-telugu/">
        <img src="https://www.1tamilblasters.shop/wp-content/uploads/2026/12/maze.jpg" />
      </a>
      <h2><a href="https://www.1tamilblasters.shop/the-maze-2026-telugu/">The Maze (2026) Telugu</a></h2>
    </article>
  `;
  const entries = parseTamilBlastersCatalogHtml(html);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].cleanName, 'Killer');
  assert.equal(entries[0].year, '2026');
  assert.equal(entries[0].isTamil, true);
  assert.equal(entries[0].isHollywood, false);
  assert.equal(entries[1].isHollywood, true);
  assert.equal(entries[1].isMultiAudio, true);
  assert.equal(entries[2].isTamil, false);
});

test('parseTamilBlastersDetailStreamsHtml marks Swissupload /files/ links for on-demand resolve', () => {
  const html = `
    <h1>Killer (2026) Tamil</h1>
    <a href="https://wrapper.example.com/files/www.1TamilBlasters.Shop_Killer_2026_1080p_2.7GB.mkv">1080p FULL HD 2.7GB</a>
    <a href="https://cdn.example.com/direct/Killer_2026_720p_1.3GB.mkv">720p HD READY 1.3GB</a>
    <a href="https://cdn.example.com/watch/embed">Player</a>
  `;
  const streams = parseTamilBlastersDetailStreamsHtml(
    html,
    'https://www.1tamilblasters.shop/killer-2026-tamil/'
  );
  assert.equal(streams.length, 2);
  assert.equal(streams[0].qualityLabel, '1080p');
  assert.equal(streams[0].needsResolve, true);
  assert.equal(streams[0].directUrl, undefined);
  assert.ok(streams[0].pendingResolveUrl?.includes('/files/'));
  assert.equal(streams[1].qualityLabel, '720p');
  assert.equal(streams[1].needsResolve, false);
  assert.ok(streams[1].directUrl?.includes('/direct/'));
});

test('resolveTamilBlastersDownloadUrl unwraps 3-hop Swissupload flow to direct video stream', async () => {
  const mockFetcher: TamilBlastersHopFetcher = async (url) => {
    if (url.includes('/files/')) {
      return {
        status: 200,
        ok: true,
        url,
        headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'text/html' : null) },
        text: async () => '<a href="/download/movie.mkv">Continue to download</a>',
      };
    }
    if (url.includes('/download/')) {
      return {
        status: 200,
        ok: true,
        url,
        headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'text/html' : null) },
        text: async () => '<a href="/download-now/movie.mkv?expires=1&signature=abc">Download file</a>',
      };
    }
    return {
      status: 206,
      ok: true,
      url,
      headers: {
        get: (n) => {
          const k = n.toLowerCase();
          if (k === 'content-type') return 'video/x-matroska';
          if (k === 'content-range') return 'bytes 0-1023/123456789';
          return null;
        },
      },
      text: async () => '',
    };
  };

  const result = await resolveTamilBlastersDownloadUrl(
    'https://wrapper.example.com/files/www.1TamilBlasters.Shop_Movie.mkv',
    { fetcher: mockFetcher }
  );
  assert.equal(result.ok, true);
  assert.equal(result.hops.length, 3);
  assert.equal(result.contentLength, 123456789);
  assert.equal(result.needsRemux, true);
  assert.ok(result.streamUrl?.startsWith('/api/movies/direct-stream/'));
});
