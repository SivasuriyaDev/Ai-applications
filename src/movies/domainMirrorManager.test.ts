import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSingleMirror,
  discoverActiveMirrorOrigin,
  extractMirrorOriginFromHtml,
  getAllMirrorStatuses,
  getCachedMirrorOrigin,
  getOrderedMirrorCandidates,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
  resetAllMirrors,
  resetMirrorManagerForTests,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';
import type { HopFetcher, MockableFetchResponse } from './tamilMvDirectResolver.ts';

function mockHtmlResponse(
  body: string,
  opts: { status?: number; url?: string; location?: string } = {}
): MockableFetchResponse {
  const status = opts.status ?? 200;
  const headersMap = new Map<string, string>();
  headersMap.set('content-type', 'text/html; charset=utf-8');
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

describe('domainMirrorManager', () => {
  beforeEach(() => {
    resetMirrorManagerForTests();
  });

  afterEach(() => {
    resetMirrorManagerForTests();
  });

  it('validates allowed HTTPS domain families and rejects lookalike/HTTP/SSRF hosts', () => {
    assert.equal(isAllowedMirrorOrigin('tamilmv', 'https://www.1tamilmv.pizza'), true);
    assert.equal(isAllowedMirrorOrigin('tamilmv', 'https://1tamilmv.fi/forums/topic/123'), true);
    assert.equal(isAllowedMirrorOrigin('tamilblasters', 'https://www.1tamilblasters.click'), true);
    assert.equal(isAllowedMirrorOrigin('netmirror', 'https://netmirror.movie/browse/tamil-movies/'), true);
    assert.equal(isAllowedMirrorOrigin('moviesda', 'https://moviesda42.com/tamil-web-series/'), true);
    assert.equal(isAllowedMirrorOrigin('isaidub', 'https://isaidub.love/recent-updates/'), true);
    assert.equal(isAllowedMirrorOrigin('kuttymovies', 'https://www.kuttymovies.love/tamil_new_movies'), true);

    // Reject non-HTTPS, private IPs, and spoofed lookalike domains
    assert.equal(isAllowedMirrorOrigin('tamilmv', 'http://www.1tamilmv.de'), false);
    assert.equal(isAllowedMirrorOrigin('tamilblasters', 'https://1tamilblasters.shop.evil.com'), false);
    assert.equal(isAllowedMirrorOrigin('netmirror', 'https://evil-netmirror.film'), false);
    assert.equal(isAllowedMirrorOrigin('moviesda', 'https://127.0.0.1/moviesda37.com'), false);
    assert.equal(isAllowedMirrorOrigin('isaidub', 'https://isaidub.com.attacker.org'), false);
    assert.equal(isAllowedMirrorOrigin('kuttymovies', 'https://kuttymovies.love.evil.com'), false);
  });

  it('generates forward & backward numbered Moviesda mirror candidates dynamically', async () => {
    await recordDiscoveredMirror('moviesda', 'https://moviesda39.com', 'probe', {
      dnsChecker: async () => true,
      persist: false,
    });

    const candidates = getOrderedMirrorCandidates('moviesda');
    assert.equal(candidates[0], 'https://moviesda39.com');
    assert.ok(candidates.includes('https://moviesda40.com'));
    assert.ok(candidates.includes('https://moviesda46.com'));
    assert.ok(candidates.includes('https://moviesda38.com'));
  });

  it('learns new domain from HTTP 301/302 redirect while blocking redirects to alien hosts', async () => {
    const fetcher: HopFetcher = async (url) => {
      if (url.startsWith('https://netmirror.film/')) {
        return mockHtmlResponse('', {
          status: 301,
          location: 'https://netmirror.live/browse/tamil-movies/',
        });
      }
      if (url.startsWith('https://netmirror.live/browse/tamil-movies/')) {
        return mockHtmlResponse(
          '<html><body><a class="js-card" href="/watch/leo" data-dp="leo">Leo</a></body></html>',
          { status: 200, url }
        );
      }
      return mockHtmlResponse('Not found', { status: 404, url });
    };

    const resolved = await discoverActiveMirrorOrigin('netmirror', {
      fetcher,
      dnsChecker: async () => true,
      persist: false,
      forceProbe: true,
    });

    assert.equal(resolved, 'https://netmirror.live');
    assert.equal(getCachedMirrorOrigin('netmirror'), 'https://netmirror.live');

    // Alien redirect must be rejected rather than promoted
    resetMirrorManagerForTests();
    const evilFetcher: HopFetcher = async (url) => {
      if (url.startsWith('https://netmirror.film/')) {
        return mockHtmlResponse('', {
          status: 302,
          location: 'https://evil-phishing.example/login',
        });
      }
      return mockHtmlResponse('Not found', { status: 404, url });
    };

    const fallback = await discoverActiveMirrorOrigin('netmirror', {
      fetcher: evilFetcher,
      dnsChecker: async () => true,
      persist: false,
      forceProbe: true,
    });
    assert.equal(fallback, 'https://netmirror.film');
  });

  it('rotates away from Cloudflare/parked mirrors and promotes healthy candidates', async () => {
    await recordDiscoveredMirror('moviesda', 'https://moviesda37.com', 'seed', {
      dnsChecker: async () => true,
      persist: false,
    });

    const fetcher: HopFetcher = async (url) => {
      if (url.startsWith('https://moviesda37.com')) {
        return mockHtmlResponse('<html><title>Just a moment...</title></html>', { status: 200, url });
      }
      if (url.startsWith('https://moviesda38.com')) {
        return mockHtmlResponse('<html><body>Domain for sale - Buy this domain</body></html>', {
          status: 200,
          url,
        });
      }
      if (url.startsWith('https://moviesda40.com')) {
        return mockHtmlResponse(
          '<html><body><div class="f"><a href="/coolie-2025-tamil-movie/">Coolie (2025)</a></div></body></html>',
          { status: 200, url }
        );
      }
      return mockHtmlResponse('Not found', { status: 404, url });
    };

    const rotated = await markMirrorUnhealthyAndRotate('moviesda', 'https://moviesda37.com', {
      fetcher,
      dnsChecker: async () => true,
      persist: false,
    });

    assert.equal(rotated, 'https://moviesda40.com');
    const ordered = getOrderedMirrorCandidates('moviesda');
    assert.equal(ordered[0], 'https://moviesda40.com');
    // Failed origins move to tail cooldown bucket
    assert.ok(ordered.indexOf('https://moviesda37.com') > ordered.indexOf('https://moviesda41.com'));
  });

  it('falls back to secondary probePaths when primary path returns 403/404', async () => {
    const fetcher: HopFetcher = async (url) => {
      if (url === 'https://www.1tamilblasters.love/') {
        return mockHtmlResponse('Forbidden', { status: 403, url });
      }
      if (url === 'https://www.1tamilblasters.love/wp-json/wp/v2/posts?per_page=1&_fields=link') {
        return mockHtmlResponse(
          '[{"link":"https://www.1tamilblasters.love/dragon-2025-tamil/"}]',
          { status: 200, url }
        );
      }
      return mockHtmlResponse('Not found', { status: 404, url });
    };

    const discovered = await discoverActiveMirrorOrigin('tamilblasters', {
      fetcher,
      dnsChecker: async () => true,
      persist: false,
      forceProbe: true,
    });

    assert.equal(discovered, 'https://www.1tamilblasters.love');
  });

  it('rewrites stale same-family URLs to active mirror while leaving third-party URLs untouched', async () => {
    await recordDiscoveredMirror('tamilmv', 'https://www.1tamilmv.pizza', 'probe', {
      dnsChecker: async () => true,
      persist: false,
    });

    assert.equal(
      rewriteUrlToActiveMirror('tamilmv', 'https://www.1tamilmv.de/index.php?/forums/topic/99881-test/'),
      'https://www.1tamilmv.pizza/index.php?/forums/topic/99881-test/'
    );
    assert.equal(
      rewriteUrlToActiveMirror('tamilmv', 'https://example.org/watch/123'),
      'https://example.org/watch/123'
    );
  });

  it('extracts active mirror origin from canonical / og:url / new-domain links and rejects DNS failures', async () => {
    const html = `
      <html>
        <head>
          <link rel="canonical" href="https://isaidub.love/recent-updates/" />
          <meta property="og:url" content="https://isaidub.love/" />
        </head>
        <body>
          <a href="https://isaidub.love/tamil-dubbed-web-series/">New Domain</a>
          <a href="https://evil-domain.com/ad">Ad</a>
        </body>
      </html>
    `;

    const extracted = extractMirrorOriginFromHtml('isaidub', html, 'https://www.isaiidub.net/');
    assert.equal(extracted, 'https://isaidub.love');

    const rejected = await recordDiscoveredMirror('isaidub', 'https://isaidub.love', 'html', {
      dnsChecker: async () => false,
      persist: false,
    });
    assert.equal(rejected, null);

    const statuses = getAllMirrorStatuses();
    assert.equal(statuses.length, 6);
  });

  it('clears individual mirrors and resets all mirror configurations back to unconfigured state', async () => {
    await recordDiscoveredMirror('tamilmv', 'https://www.1tamilmv.pizza', 'manual', {
      dnsChecker: async () => true,
      persist: false,
    });
    await recordDiscoveredMirror('moviesda', 'https://moviesda41.com', 'manual', {
      dnsChecker: async () => true,
      persist: false,
    });

    const afterSingleClear = clearSingleMirror('tamilmv', { persist: false });
    const tmvAfterClear = afterSingleClear.find((m) => m.source === 'tamilmv');
    const mdaAfterClear = afterSingleClear.find((m) => m.source === 'moviesda');
    assert.equal(tmvAfterClear?.configured, false);
    assert.equal(tmvAfterClear?.origin, '');
    assert.equal(mdaAfterClear?.configured, true);
    assert.equal(mdaAfterClear?.origin, 'https://moviesda41.com');

    const afterResetAll = resetAllMirrors({ persist: false });
    assert.equal(afterResetAll.length, 6);
    assert.equal(afterResetAll.every((m) => m.configured === false && m.origin === ''), true);
  });
});
