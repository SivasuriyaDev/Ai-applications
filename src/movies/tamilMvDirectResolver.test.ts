import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeExternalUrlWithDns,
  extractDirectLinksFromTopicHtml,
  extractDirectUrlExpiryMs,
  getDirectStreamSession,
  isDirectCandidate1080pUnder5Gb,
  matchesRequestedReleaseFilename,
  normalizeMovieTitleForMatch,
  parseGoogleDriveConfirmHtml,
  resolveMultiHopDirectUrl,
  sanitizeMovieDownloadFilename,
  scoreTamilMvTopicMatch,
  unwrapRedirectUrlParams,
  type HopFetcher,
  type MockableFetchResponse,
} from './tamilMvDirectResolver.ts';

function mockResponse(opts: {
  status?: number;
  url: string;
  headers?: Record<string, string | string[]>;
  body?: string;
}): MockableFetchResponse {
  const status = opts.status ?? 200;
  const hdrs = opts.headers ?? {};
  return {
    status,
    ok: status >= 200 && status < 300,
    url: opts.url,
    headers: {
      get(name: string) {
        const key = Object.keys(hdrs).find((k) => k.toLowerCase() === name.toLowerCase());
        if (!key) return null;
        const v = hdrs[key];
        return Array.isArray(v) ? v[0] ?? null : v;
      },
      getSetCookie() {
        const key = Object.keys(hdrs).find((k) => k.toLowerCase() === 'set-cookie');
        if (!key) return [];
        const v = hdrs[key];
        return Array.isArray(v) ? v : [v];
      },
    },
    text: async () => opts.body ?? '',
  };
}

test('normalizeMovieTitleForMatch & scoreTamilMvTopicMatch accurately match cross-source titles and reject mismatches', () => {
  assert.equal(
    normalizeMovieTitleForMatch('Vikram (2022) [1080p Tamil WEB-DL x265]'),
    'vikram'
  );

  const exactMatch = scoreTamilMvTopicMatch(
    'Vikram',
    '2022',
    'Vikram (2022) Tamil True WEB-DL 1080p',
    'Vikram',
    '2022'
  );
  assert.ok(exactMatch >= 1000, `expected >= 1000, got ${exactMatch}`);

  const yearMismatch = scoreTamilMvTopicMatch(
    'Vikram',
    '2022',
    'Vikram (1986) Tamil HDRip',
    'Vikram',
    '1986'
  );
  assert.ok(yearMismatch < 480, `expected < 480 for 1986 vs 2022, got ${yearMismatch}`);

  const unrelated = scoreTamilMvTopicMatch(
    'Vikram',
    '2022',
    'Leo (2023) Tamil WEB-DL',
    'Leo',
    '2023'
  );
  assert.ok(unrelated < 250);
});

test('scoreTamilMvTopicMatch strictly rejects sequel mismatches, prefix traps, and web-series links for movies', () => {
  // Sequel mismatches
  assert.equal(
    scoreTamilMvTopicMatch('Indian', '1996', 'Indian 2 (2024) Tamil WEB-DL 1080p', 'Indian 2', '2024', false),
    0
  );
  assert.equal(
    scoreTamilMvTopicMatch('Pushpa', '2021', 'Pushpa 2 (2024) Tamil WEB-DL 1080p', 'Pushpa 2', '2024', false),
    0
  );
  // Roman numeral sequel normalization
  assert.ok(
    scoreTamilMvTopicMatch('Pushpa Part II', '2024', 'Pushpa 2 (2024) Tamil 1080p', 'Pushpa 2', '2024', false) >= 1000
  );

  // Single-word prefix / extra-word traps
  assert.equal(
    scoreTamilMvTopicMatch('Leo', '2023', 'Leonardo (2023) Tamil WEB-DL', 'Leonardo', '2023', false),
    0
  );
  assert.equal(
    scoreTamilMvTopicMatch('Leo', '2023', 'Leo Das (2023) Tamil WEB-DL', 'Leo Das', '2023', false),
    0
  );
  assert.equal(
    scoreTamilMvTopicMatch('Vikram', '2022', 'Vikram Vedha (2022) Tamil WEB-DL', 'Vikram Vedha', '2022', false),
    0
  );

  // Movie vs Web Series cross-matches
  assert.equal(
    scoreTamilMvTopicMatch('Vikram', '2022', 'Vikram (2022) S01 EP (01-08) Tamil WEB-DL', 'Vikram', '2022', false),
    0
  );
  assert.ok(
    scoreTamilMvTopicMatch('Suzhal', '2022', 'Suzhal (2022) S01 EP (01-08) Tamil WEB-DL', 'Suzhal', '2022', true) >= 1000
  );
  assert.ok(
    scoreTamilMvTopicMatch('Suzhal', '2022', 'Suzhal (2022) Tamil WEB-DL 1080p', 'Suzhal', '2022', true) < 650
  );
});

test('matchesRequestedReleaseFilename filters wrong movie/series filenames without dropping generic host labels', () => {
  // Valid release filenames (dots & underscores)
  assert.equal(
    matchesRequestedReleaseFilename('www.1TamilMV.de - Vikram.2022.Tamil.1080p.WEB-DL.DDP5.1.mkv', 'Vikram', '2022', false),
    true
  );
  assert.equal(
    matchesRequestedReleaseFilename(
      'www.1TamilBlasters.Shop_Love_Bite_2026_Tamil_HQ_PreDVD_1080p_x264_HQ_Clean_AAC_2.8GB.mkv',
      'Love Bite',
      '2026',
      false
    ),
    true
  );
  assert.equal(
    matchesRequestedReleaseFilename(
      'www.1TamilMV.de_-_Love_Bite_2026_Tamil_TRUE_WEB-DL_1080p_AVC_AAC_2.6GB.mkv',
      'Love Bite',
      '2026',
      false
    ),
    true
  );
  assert.equal(
    matchesRequestedReleaseFilename('Pushpa.2.2024.Tamil.1080p.WEB-DL.mp4', 'Pushpa Part II', '2024', false),
    true
  );
  // Generic stream labels MUST stay
  assert.equal(matchesRequestedReleaseFilename('1080p GDrive Direct', 'Vikram', '2022', false), true);
  assert.equal(matchesRequestedReleaseFilename('Download 1080p GDrive', 'Vikram', '2022', false), true);
  assert.equal(matchesRequestedReleaseFilename('Fast Stream MP4', 'Vikram', '2022', false), true);
  // Wrong movie, sequel, year, or series MUST be rejected
  assert.equal(matchesRequestedReleaseFilename('Vikram.Vedha.2022.1080p.WEB-DL.mkv', 'Vikram', '2022', false), false);
  assert.equal(matchesRequestedReleaseFilename('Vikram.1986.Tamil.1080p.HDRip.mkv', 'Vikram', '2022', false), false);
  assert.equal(matchesRequestedReleaseFilename('www.1TamilMV.de_Vikram_1986_Tamil_1080p.mkv', 'Vikram', '2022', false), false);
  assert.equal(matchesRequestedReleaseFilename('Vikram.S01E01.1080p.WEB-DL.mkv', 'Vikram', '2022', false), false);
  assert.equal(matchesRequestedReleaseFilename('Vikram_S01E01_1080p_WEB-DL.mkv', 'Vikram', '2022', false), false);
  assert.equal(matchesRequestedReleaseFilename('Indian.2.2024.Tamil.1080p.mkv', 'Indian', '1996', false), false);
  assert.equal(matchesRequestedReleaseFilename('Leo.2023.Tamil.1080p.WEB-DL.mkv', 'Vikram', '2022', false), false);
});

test('extractDirectLinksFromTopicHtml scopes to topic post body and classifies GDrive, Pixeldrain, and ad-wrapped links', () => {
  const html = `
    <html>
      <body>
        <header>
          <nav>
            <a href="https://www.1tamilmv.de/index.php?/forums/forum/11-web-hd/">Web HD</a>
            <a href="https://t.me/tamilmv_channel">Telegram</a>
          </nav>
        </header>
        <article class="ipsComment">
          <div class="cPost_contentWrap">
            <div data-role="commentContent" class="ipsType_normal ipsType_richText">
              <p><img src="https://imgbb.com/poster123.jpg" /></p>
              <p><a href="https://www.imdb.com/title/tt9179430/">IMDb</a></p>
              <p><strong>1080p Tamil + Telugu Google Drive Direct (2.1 GB)</strong></p>
              <p><a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view">Download 1080p GDrive</a></p>
              <p><a href="https://ouo.io/abc123">720p Tamil Mirror Link (1.2 GB)</a></p>
              <p><a href="https://pixeldrain.com/u/XyZ98765">1080p Fast Stream MP4</a></p>
            </div>
          </div>
        </article>
        <footer>
          <a href="https://example.org/download-app">Forum Footer Download</a>
        </footer>
      </body>
    </html>
  `;

  const candidates = extractDirectLinksFromTopicHtml(html, 'https://www.1tamilmv.de/index.php?/forums/topic/555-vikram/');
  assert.equal(candidates.length, 3);
  assert.ok(candidates.every((c) => !c.url.includes('t.me') && !c.url.includes('imdb.com') && !c.url.includes('download-app')));

  const gdrive = candidates.find((c) => c.url.includes('drive.google.com'));
  assert.ok(gdrive);
  assert.equal(gdrive.isGoogleDrive, true);
  assert.equal(gdrive.qualityLabel, '1080p');
  assert.equal(gdrive.sizeLabel, '2.1 GB');
  assert.deepEqual(gdrive.audioLanguages, ['Tamil', 'Telugu']);

  const ouo = candidates.find((c) => c.url.includes('ouo.io'));
  assert.ok(ouo);
  assert.equal(ouo.isMultiHopAdLink, true);
  assert.equal(ouo.qualityLabel, '720p');
  assert.equal(ouo.sizeLabel, '1.2 GB');
});

test('extractDirectLinksFromTopicHtml separates 4K, 1080p, and 720p inside a single <p><br> block and prioritizes 1080p over 4K', () => {
  const html = `
    <html>
      <body>
        <div class="cPost_contentWrap">
          <p>
            4K UHD Tamil HEVC (6.8 GB) - <a href="https://drive.google.com/file/d/1FourKFileId000000000000001/view">GDrive Link</a><br />
            1080p Tamil WEB-DL (2.3 GB) - <a href="https://drive.google.com/file/d/1TenEightyFileId00000000002/view">GDrive Link</a><br />
            720p Tamil HDRip (1.1 GB) - <a href="https://drive.google.com/file/d/1SevenTwentyFileId00000003/view">GDrive Link</a>
          </p>
        </div>
      </body>
    </html>
  `;

  const candidates = extractDirectLinksFromTopicHtml(
    html,
    'https://www.1tamilmv.de/index.php?/forums/topic/777-multi-res/'
  );
  assert.equal(candidates.length, 3);

  const fourK = candidates.find((c) => c.url.includes('FourKFileId'));
  const p1080 = candidates.find((c) => c.url.includes('TenEightyFileId'));
  const p720 = candidates.find((c) => c.url.includes('SevenTwentyFileId'));

  assert.equal(fourK?.qualityLabel, '4K');
  assert.equal(fourK?.sizeLabel, '6.8 GB');
  assert.equal(p1080?.qualityLabel, '1080p');
  assert.equal(p1080?.sizeLabel, '2.3 GB');
  assert.equal(p720?.qualityLabel, '720p');
  assert.equal(p720?.sizeLabel, '1.1 GB');

  // 1080p must rank first ahead of 720p and 4K when host priority ties
  assert.equal(candidates[0]?.qualityLabel, '1080p');
  assert.ok(p1080!.priorityScore > fourK!.priorityScore);
  assert.ok(p720!.priorityScore > fourK!.priorityScore);
});

test('parseGoogleDriveConfirmHtml parses large-file virus scan confirm form and metadata', () => {
  const gdriveHtml = `
    <html>
      <body>
        <span class="uc-name-size"><a href="/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456">Ghilli.2004.Tamil.1080p.mp4</a> (2.4G)</span>
        <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
          <input type="hidden" name="id" value="1AbCdEfGhIjKlMnOpQrStUvWxYz123456" />
          <input type="hidden" name="export" value="download" />
          <input type="hidden" name="confirm" value="t" />
          <input type="hidden" name="uuid" value="uuid-token-9988" />
        </form>
      </body>
    </html>
  `;

  const parsed = parseGoogleDriveConfirmHtml(gdriveHtml);
  assert.equal(parsed.filename, 'Ghilli.2004.Tamil.1080p.mp4');
  assert.equal(parsed.sizeLabel, '2.4 GB');
  assert.equal(
    parsed.downloadUrl,
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUvWxYz123456&export=download&confirm=t&uuid=uuid-token-9988'
  );
});

test('unwrapRedirectUrlParams decodes raw URLs and Base64 payloads', () => {
  const target = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view';
  const b64 = Buffer.from(target, 'utf8').toString('base64');

  assert.equal(
    unwrapRedirectUrlParams(`https://redirect.example.org/go?url=${encodeURIComponent(target)}`),
    target
  );
  assert.equal(
    unwrapRedirectUrlParams(`https://safelink.example.org/landing?data=${encodeURIComponent(b64)}`),
    target
  );
});

test('resolveMultiHopDirectUrl crosses ad-shortener + POST safelink + Google Drive confirm form with cookies preserved', async () => {
  const seenHeaders: Array<{ url: string; cookie?: string }> = [];

  const mockFetcher: HopFetcher = async (url, init) => {
    seenHeaders.push({ url, cookie: init.headers.Cookie });

    if (url === 'https://adshort.example.com/v1') {
      return mockResponse({
        status: 302,
        url,
        headers: {
          location: 'https://safelink.example.net/step1',
          'set-cookie': 'ad_tracker=xyz123; Path=/; HttpOnly',
        },
      });
    }

    if (url === 'https://safelink.example.net/step1') {
      assert.equal(init.headers.Cookie, undefined);
      return mockResponse({
        status: 200,
        url,
        headers: {
          'content-type': 'text/html',
          'set-cookie': 'sl_sess=abc123; Path=/; HttpOnly',
        },
        body: `
          <form id="safelink-form" method="POST" action="/step2">
            <input type="hidden" name="newwpsafelink" value="tok999" />
          </form>
        `,
      });
    }

    if (url === 'https://safelink.example.net/step2' && init.method === 'POST') {
      assert.ok(init.headers.Cookie?.includes('sl_sess=abc123'));
      assert.ok(!init.headers.Cookie?.includes('ad_tracker=xyz123'));
      assert.equal(init.body, 'newwpsafelink=tok999');
      return mockResponse({
        status: 200,
        url,
        headers: { 'content-type': 'text/html' },
        body: `
          <div class="box">
            <a id="getlink" href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view">
              Get Link
            </a>
          </div>
        `,
      });
    }

    if (url.startsWith('https://drive.usercontent.google.com/download') && !url.includes('uuid=')) {
      assert.equal(init.headers.Cookie, undefined);
      return mockResponse({
        status: 200,
        url,
        headers: {
          'content-type': 'text/html',
          'set-cookie': 'NID=gd_cookie_77; Path=/',
        },
        body: `
          <span class="uc-name-size"><a>Ghilli.2004.Tamil.1080p.mp4</a> (2.2G)</span>
          <form id="download-form" action="https://drive.usercontent.google.com/download" method="get">
            <input type="hidden" name="id" value="1AbCdEfGhIjKlMnOpQrStUvWxYz123456" />
            <input type="hidden" name="export" value="download" />
            <input type="hidden" name="confirm" value="t" />
            <input type="hidden" name="uuid" value="confirm_uuid_77" />
          </form>
        `,
      });
    }

    if (url.includes('uuid=confirm_uuid_77')) {
      assert.ok(init.headers.Cookie?.includes('NID=gd_cookie_77'));
      assert.ok(!init.headers.Cookie?.includes('sl_sess=abc123'));
      assert.ok(!init.headers.Cookie?.includes('ad_tracker=xyz123'));
      return mockResponse({
        status: 200,
        url,
        headers: {
          'content-type': 'video/mp4',
          'content-length': '2362232012',
          'content-disposition': 'attachment; filename="Ghilli.2004.Tamil.1080p.mp4"',
        },
      });
    }

    return mockResponse({ status: 404, url });
  };

  const result = await resolveMultiHopDirectUrl('https://adshort.example.com/v1', {
    referer: 'https://www.1tamilmv.de/',
    fetcher: mockFetcher,
    skipCache: true,
  });

  assert.equal(result.ok, true);
  assert.equal(result.usedGDrive, true);
  assert.equal(result.needsRemux, false);
  assert.equal(result.filename, 'Ghilli.2004.Tamil.1080p.mp4');
  assert.equal(result.sizeLabel, '2.2 GB');
  assert.ok(result.streamUrl?.startsWith('/api/movies/direct-stream/'));
  assert.ok(result.token);
  assert.ok(result.hops.includes('adshort.example.com'));
  assert.ok(result.hops.includes('safelink.example.net'));
  assert.ok(result.hops.includes('Google Drive Direct'));

  const session = getDirectStreamSession(result.token!);
  assert.ok(session);
  assert.ok(session.cookieHeader?.includes('NID=gd_cookie_77'));
  assert.ok(!session.cookieHeader?.includes('sl_sess=abc123'));
  assert.ok(!session.cookieHeader?.includes('ad_tracker=xyz123'));
  assert.ok(session.finalUrl.includes('uuid=confirm_uuid_77'));
});

test('resolveMultiHopDirectUrl detects hard CAPTCHA walls and rejects unsafe local/DNS-rebound SSRF targets', async () => {
  const ssrfResult = await resolveMultiHopDirectUrl('http://127.0.0.1:8080/internal.mp4', {
    skipCache: true,
  });
  assert.equal(ssrfResult.ok, false);

  assert.equal(await assertSafeExternalUrlWithDns('http://localhost/internal.mp4'), false);
  assert.equal(await assertSafeExternalUrlWithDns('http://169.254.169.254/latest/meta-data/'), false);

  const rebindBlocked = await resolveMultiHopDirectUrl('https://rebind.attacker.example/video.mp4', {
    dnsChecker: async (target) => !target.includes('rebind.attacker.example'),
    fetcher: async () => {
      throw new Error('Should never fetch DNS-rebound private host');
    },
    skipCache: true,
  });
  assert.equal(rebindBlocked.ok, false);

  const redirectRebindBlocked = await resolveMultiHopDirectUrl('https://adshort.example.com/safe-entry', {
    dnsChecker: async (target) => !target.includes('internal-rebind.example'),
    fetcher: async (url) => {
      if (url === 'https://adshort.example.com/safe-entry') {
        return mockResponse({
          status: 302,
          url,
          headers: { location: 'http://internal-rebind.example:8080/secret.mp4' },
        });
      }
      throw new Error('Should never follow redirect to DNS-rebound host');
    },
    skipCache: true,
  });
  assert.equal(redirectRebindBlocked.ok, false);

  const captchaFetcher: HopFetcher = async (url) =>
    mockResponse({
      status: 200,
      url,
      headers: { 'content-type': 'text/html' },
      body: '<html><body><div class="cf-turnstile"></div>Verify you are human</body></html>',
    });

  const captchaResult = await resolveMultiHopDirectUrl('https://shortener.example.org/locked', {
    fetcher: captchaFetcher,
    skipCache: true,
  });
  assert.equal(captchaResult.ok, false);
  assert.equal(captchaResult.blockedByCaptcha, true);
  assert.equal(captchaResult.fallbackOpenUrl, 'https://shortener.example.org/locked');
});

test('sanitizeMovieDownloadFilename blocks path traversal, header injection, and unsafe extensions', () => {
  assert.equal(
    sanitizeMovieDownloadFilename('../../etc/passwd\r\nX-Evil: 1;filename=pwn.exe', 'video/mp4'),
    'passwdX-Evil_ 1_filename=pwn.mp4'
  );
  assert.equal(
    sanitizeMovieDownloadFilename('Ghilli.2004.Tamil.1080p.mkv', 'video/x-matroska'),
    'Ghilli.2004.Tamil.1080p.mkv'
  );
  assert.equal(
    sanitizeMovieDownloadFilename(undefined, 'video/x-matroska', 'Vikram 1080p'),
    'Vikram 1080p.mkv'
  );
  assert.equal(
    sanitizeMovieDownloadFilename('payload.html', 'video/mp4'),
    'payload.mp4'
  );
});

test('resolveMultiHopDirectUrl unwraps CyberLoom -> Continue -> MessyCloud [M1] DIRECT with transient DB error retry', async () => {
  let outAttempts = 0;
  const cyberFetcher: HopFetcher = async (url) => {
    if (url === 'https://www.cyberloom.cloud/l/olzFmmEe') {
      return mockResponse({
        status: 302,
        url,
        headers: { location: 'https://www.stackmint.ink/go?t=abc123' },
      });
    }
    if (url === 'https://www.stackmint.ink/go?t=abc123') {
      return mockResponse({
        status: 200,
        url,
        headers: { 'content-type': 'text/html; charset=UTF-8' },
        body: `
          <html><body>
            <a id="continueBtn" href="https://www.cyberloom.cloud/out?t=xyz789">Continue</a>
          </body></html>
        `,
      });
    }
    if (url === 'https://www.cyberloom.cloud/out?t=xyz789') {
      outAttempts++;
      if (outAttempts === 1) {
        return mockResponse({
          status: 200,
          url,
          headers: { 'content-type': 'text/html; charset=UTF-8' },
          body: 'Database connection failed. Please check configuration.',
        });
      }
      return mockResponse({
        status: 302,
        url,
        headers: { location: 'https://www.messycloud.ink/JYjQ6fReDT6R' },
      });
    }
    if (url === 'https://www.messycloud.ink/JYjQ6fReDT6R') {
      return mockResponse({
        status: 200,
        url,
        headers: { 'content-type': 'text/html; charset=UTF-8' },
        body: `
          <html><body>
            <main>
              <button onclick="copyLink()">Copy</button>
              <a href="https://cdn.juicybits.site/files/Hail_Mary_2026_1080p_2.9GB.mkv?token=tok123&exp=1798141494" class="download-btn">[M1] DIRECT</a>
              <a href="/">Back to Home</a>
            </main>
          </body></html>
        `,
      });
    }
    if (url.startsWith('https://cdn.juicybits.site/files/Hail_Mary_2026_1080p_2.9GB.mkv')) {
      return mockResponse({
        status: 200,
        url,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': '3113851289',
        },
      });
    }
    return mockResponse({ status: 404, url });
  };

  const result = await resolveMultiHopDirectUrl('https://www.cyberloom.cloud/l/olzFmmEe', {
    referer: 'https://www.1tamilmv.de/',
    fetcher: cyberFetcher,
    skipCache: true,
  });

  assert.equal(outAttempts, 2);
  assert.equal(result.ok, true);
  assert.equal(
    result.finalUrl,
    'https://cdn.juicybits.site/files/Hail_Mary_2026_1080p_2.9GB.mkv?token=tok123&exp=1798141494'
  );
  assert.equal(result.filename, 'Hail_Mary_2026_1080p_2.9GB.mkv');
  assert.ok(result.hops.includes('cyberloom.cloud'));
  assert.ok(result.hops.includes('stackmint.ink'));
  assert.ok(result.hops.includes('messycloud.ink'));
  assert.equal(extractDirectUrlExpiryMs(result.finalUrl), 1798141494000);
});

test('isDirectCandidate1080pUnder5Gb keeps strictly 1080p <= 5GB non-REMUX candidates', () => {
  assert.equal(
    isDirectCandidate1080pUnder5Gb({
      url: 'https://www.cyberloom.cloud/l/olzFmmEe',
      anchorText: 'DIRECT',
      contextText: 'Hail Mary 1080p 2.9GB',
      qualityLabel: '1080p',
      sizeLabel: '2.9GB',
      audioLanguages: ['Tamil'],
      isDirectMediaHost: false,
      isGoogleDrive: false,
      isMultiHopAdLink: true,
      priorityScore: 520,
    }),
    true
  );
  assert.equal(
    isDirectCandidate1080pUnder5Gb({
      url: 'https://www.cyberloom.cloud/l/Ts0wVIoN',
      anchorText: 'DIRECT',
      contextText: 'Hail Mary 1080p 8.8GB',
      qualityLabel: '1080p',
      sizeLabel: '8.8GB',
      audioLanguages: ['Tamil'],
      isDirectMediaHost: false,
      isGoogleDrive: false,
      isMultiHopAdLink: true,
      priorityScore: 520,
    }),
    false
  );
  assert.equal(
    isDirectCandidate1080pUnder5Gb({
      url: 'https://www.cyberloom.cloud/l/720',
      anchorText: 'DIRECT',
      contextText: 'Hail Mary 720p 1.4GB',
      qualityLabel: '720p',
      sizeLabel: '1.4GB',
      audioLanguages: ['Tamil'],
      isDirectMediaHost: false,
      isGoogleDrive: false,
      isMultiHopAdLink: true,
      priorityScore: 420,
    }),
    false
  );
});
