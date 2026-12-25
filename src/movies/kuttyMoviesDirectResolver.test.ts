import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKuttyMoviesSlugCandidates,
  extractKuttyMoviesFromListingHtml,
  isKuttyMoviesRelatedUrl,
  kuttyMoviesEntryToCatalogItem,
  parseKuttyMoviesDetailPageHtml,
  resolveKuttyMoviesDownloadUrl,
  searchKuttyMoviesDirectMovies,
} from './kuttyMoviesDirectResolver.ts';
import type { HopFetcher, MockableFetchResponse } from './tamilMvDirectResolver.ts';

function mockHtml(
  body: string,
  opts: { status?: number; url?: string; location?: string; contentType?: string } = {}
): MockableFetchResponse {
  const status = opts.status ?? 200;
  const headersMap = new Map<string, string>();
  headersMap.set('content-type', opts.contentType || 'text/html; charset=utf-8');
  if (opts.location) headersMap.set('location', opts.location);

  return {
    status,
    ok: status >= 200 && status < 300,
    url: opts.url || '',
    headers: {
      get: (name: string) => headersMap.get(name.toLowerCase()) ?? null,
    },
    text: async () => body,
    body: null,
  };
}

describe('kuttyMoviesDirectResolver', () => {
  it('validates KuttyMovies, DownloadKutty, and KuttyLoad URLs while rejecting unsafe/local hosts', () => {
    assert.equal(isKuttyMoviesRelatedUrl('https://www.kuttymovies.love/tamil_new_movies'), true);
    assert.equal(isKuttyMoviesRelatedUrl('https://page.downloadkutty.xyz/download-page/70858'), true);
    assert.equal(isKuttyMoviesRelatedUrl('https://download.downloadkutty.xyz/download/70858'), true);
    assert.equal(
      isKuttyMoviesRelatedUrl('https://y7.kuttyload.xyz/downloadshr/abc/Cosmic Samson (2026).mp4'),
      true
    );

    assert.equal(isKuttyMoviesRelatedUrl('http://127.0.0.1/kuttymovies/70858'), false);
    assert.equal(isKuttyMoviesRelatedUrl('https://kuttymovies.love.evil.example/movie'), false);
    assert.equal(isKuttyMoviesRelatedUrl('ftp://www.kuttymovies.love/file.mp4'), false);
  });

  it('extracts Tamil & dubbed movie rows from KuttyMovies .menu listing HTML', () => {
    const html = `
      <html><body>
        <div class="menu">
          <font color="#333333"><b>Cosmic Samson (2026) HDRip </b> [360p+720p] <font color="#a27a3a"><b>Tamil</b></font> Movie Latest Added </font>
          <a href="/kuttymovies/cosmic_samson_2026.html"><font color="green"> Download Now</font></a>
        </div>
        <div class="menu">
          <a href="/kuttymovies/tamil_2026_movies.html">Tamil 2026 Movies</a>
        </div>
      </body></html>
    `;

    const entries = extractKuttyMoviesFromListingHtml(html, 'https://www.kuttymovies.love/tamil_new_movies');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].title, 'Cosmic Samson');
    assert.equal(entries[0].year, '2026');
    assert.equal(entries[0].url, 'https://www.kuttymovies.love/kuttymovies/cosmic_samson_2026.html');

    const catItem = kuttyMoviesEntryToCatalogItem(entries[0]);
    assert.equal(catItem.id, 'km:cosmic_samson_2026');
    assert.equal(catItem.catalogSource, 'KuttyMovies · Direct');
    assert.equal(catItem.contentCategory, 'tamil_movie');

    const slugs = buildKuttyMoviesSlugCandidates('https://www.kuttymovies.love', 'Cosmic Samson', '2026');
    assert.ok(slugs.includes('https://www.kuttymovies.love/kuttymovies/cosmic_samson_2026.html'));
  });

  it('crawls KuttyMovies quality folders and collects /movies/download/<id> MP4 candidates ranked 1080p > 720p > 360p', async () => {
    const pages: Record<string, string> = {
      'https://www.kuttymovies.love/kuttymovies/cosmic_samson_2026.html': `
        <html><body>
          <img src="/poster/Cosmic_Samson_(2026)_Movie_Poster.jpg" class="pr" />
          <a href="/kuttymovies/70853.html">Cosmic Samson (2026) HDRip</a>
        </body></html>
      `,
      'https://www.kuttymovies.love/kuttymovies/70853.html': `
        <html><body>
          <a href="/kuttymovies/70854.html">Cosmic Samson (640x360)</a>
          <a href="/kuttymovies/70857.html">Cosmic Samson (720p)</a>
        </body></html>
      `,
      'https://www.kuttymovies.love/kuttymovies/70857.html': `
        <html><body>
          <a href="/movies/download/70858">Cosmic Samson (2026) HDRip Single Part (720p).mp4</a>
        </body></html>
      `,
      'https://www.kuttymovies.love/kuttymovies/70854.html': `
        <html><body>
          <a href="/movies/download/70855">Cosmic Samson (2026) HDRip Single Part (640x360).mp4</a>
        </body></html>
      `,
    };

    const fetcher: HopFetcher = async (url) => {
      if (pages[url]) return mockHtml(pages[url], { status: 200, url });
      return mockHtml('Not found', { status: 404, url });
    };

    const detailParsed = parseKuttyMoviesDetailPageHtml(
      pages['https://www.kuttymovies.love/kuttymovies/cosmic_samson_2026.html'],
      'https://www.kuttymovies.love/kuttymovies/cosmic_samson_2026.html'
    );
    assert.equal(
      detailParsed.posterUrl,
      'https://www.kuttymovies.love/poster/Cosmic_Samson_(2026)_Movie_Poster.jpg'
    );
    assert.equal(detailParsed.childPages.length, 1);

    const results = await searchKuttyMoviesDirectMovies({
      title: 'Cosmic Samson',
      year: '2026',
      fetcher,
      dnsChecker: async () => true,
      skipCache: true,
    });

    assert.equal(results.length, 2);
    assert.equal(results[0].qualityLabel, '720p');
    assert.equal(results[0].downloadPageUrl, 'https://www.kuttymovies.love/movies/download/70858');
    assert.equal(results[1].qualityLabel, '360p');
    assert.equal(results[1].downloadPageUrl, 'https://www.kuttymovies.love/movies/download/70855');
  });

  it('unwraps 4-hop KuttyMovies chain and encodes literal spaces in the final KuttyLoad MP4 URL', async () => {
    const pages: Record<string, string> = {
      'https://www.kuttymovies.love/movies/download/70858': `
        <html><body>
          <div class="menu1">
            <table>
              <tr><td>Movie Name</td><td>Cosmic Samson (2026) HDRip Single Part (720p)</td></tr>
              <tr><td>Movie Size</td><td>817.95MB</td></tr>
            </table>
            <a href="https://page.downloadkutty.xyz/download-page/70858">Download Server 1</a>
          </div>
        </body></html>
      `,
      'https://page.downloadkutty.xyz/download-page/70858': `
        <html><body>
          <a href="https://download.downloadkutty.xyz/download/70858">Download Server 1</a>
        </body></html>
      `,
      'https://download.downloadkutty.xyz/download/70858': `
        <html><body>
          <a href="https://y7.kuttyload.xyz/dload/dlshr.php?t=abc&e=999&f=Cosmic">Download Server 1</a>
        </body></html>
      `,
      'https://y7.kuttyload.xyz/dload/dlshr.php?t=abc&e=999&f=Cosmic': `
        <html><body>
          <a href="https://y7.kuttyload.xyz/downloadshr/xyz/Cosmic Samson (2026) HDRip Single Part (720p).mp4">Click here to Download</a>
          <iframe src="https://y7.kuttyload.xyz/downloadshr/xyz/Cosmic Samson (2026) HDRip Single Part (720p).mp4"></iframe>
        </body></html>
      `,
    };

    const fetcher: HopFetcher = async (url) => {
      if (pages[url]) return mockHtml(pages[url], { status: 200, url });
      return mockHtml('Not found', { status: 404, url });
    };

    const res = await resolveKuttyMoviesDownloadUrl('https://www.kuttymovies.love/movies/download/70858', {
      referer: 'https://www.kuttymovies.love/kuttymovies/70857.html',
      fetcher,
      dnsChecker: async () => true,
    });

    assert.equal(res.ok, true);
    assert.ok(res.streamUrl?.startsWith('/api/movies/direct-stream/'));
    assert.equal(
      res.finalUrl,
      'https://y7.kuttyload.xyz/downloadshr/xyz/Cosmic%20Samson%20(2026)%20HDRip%20Single%20Part%20(720p).mp4'
    );
    assert.equal(res.sizeLabel, '817.95 MB');
    assert.equal(res.filename, 'Cosmic Samson (2026) HDRip Single Part (720p).mp4');
  });

  it('blocks unsafe private IP URLs cleanly during direct resolution', async () => {
    const blocked = await resolveKuttyMoviesDownloadUrl('http://127.0.0.1:8080/movies/download/70858', {
      dnsChecker: async () => false,
    });
    assert.equal(blocked.ok, false);
  });
});
