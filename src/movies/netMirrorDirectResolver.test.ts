import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNetMirrorDownloadInfoUrl,
  buildNetMirrorMovieAudioOptions,
  extractQualifiedNetMirrorAudioTracks,
  isNetMirrorRelatedUrl,
  netMirrorBrowseCardToCatalogItem,
  parseNetMirrorDetailJson,
  parseNetMirrorDownloadInfoJson,
  parseNetMirrorSearchCardsHtml,
  scoreNetMirrorSearchMatch,
} from './netMirrorDirectResolver.ts';

test('parseNetMirrorSearchCardsHtml extracts cards and infers media type and year cleanly', () => {
  const html = `
    <div class="grid">
      <a class="js-card" href="/watch/maharaja-k7x?dp=maharaja-k7x" data-id="111" data-title="Maharaja" data-year="2024" data-type="movie" data-poster="https://pbcdnw.aoneroom.com/m.jpg">
        <h2>Maharaja</h2>
      </a>
      <a class="js-card" href="/watch/the-family-man-ta?dp=the-family-man-ta" data-id="222" data-title="The Family Man" data-year="2019-2025" data-type="tv" data-poster="https://pbcdnw.aoneroom.com/fm.jpg">
        <h2>The Family Man</h2>
      </a>
    </div>
  `;
  const cards = parseNetMirrorSearchCardsHtml(html);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].subjectId, '111');
  assert.equal(cards[0].detailPath, 'maharaja-k7x');
  assert.equal(cards[0].mediaType, 'movie');
  assert.equal(cards[0].year, '2024');
  assert.equal(cards[1].mediaType, 'tv');
  assert.equal(cards[1].year, '2019');
});

test('extractQualifiedNetMirrorAudioTracks keeps pure Tamil and puts Tamil first for multi-audio, ignoring subtitles', () => {
  const multiAudio = extractQualifiedNetMirrorAudioTracks(
    [
      { subjectId: '10', lanName: 'Original Audio', lanCode: 'hi', original: true, type: 0, detailPath: 'jawan-hi' },
      { subjectId: '11', lanName: 'Hindi', lanCode: 'hi', original: false, type: 0, detailPath: 'jawan-hi-dup' },
      { subjectId: '12', lanName: 'Arabic sub', lanCode: 'ar', original: false, type: 1, detailPath: 'jawan-ar-sub' },
      { subjectId: '13', lanName: 'Tamil dub', lanCode: 'ta', original: false, type: 0, detailPath: 'jawan-ta' },
      { subjectId: '14', lanName: 'English dub', lanCode: 'en', original: false, type: 0, detailPath: 'jawan-en' },
      { subjectId: '15', lanName: 'Telugu dub', lanCode: 'te', original: false, type: 0, detailPath: 'jawan-te' },
    ],
    { subjectId: '10', detailPath: 'jawan-hi', title: 'Jawan', countryName: 'India' }
  );

  assert.ok(multiAudio);
  assert.equal(multiAudio.hasTamilAudio, true);
  assert.equal(multiAudio.isMultiAudio, true);
  assert.equal(multiAudio.isPureTamil, false);
  assert.equal(multiAudio.tamilTrack.subjectId, '13');
  assert.deepEqual(multiAudio.audioLanguages, ['Tamil', 'Hindi', 'English', 'Telugu']);
  assert.ok(!multiAudio.audioLanguages.includes('Arabic'));

  const pureTamil = extractQualifiedNetMirrorAudioTracks(
    [
      { subjectId: '20', lanName: 'Original Audio', lanCode: 'ta', original: true, type: 0, detailPath: 'vikram-ta' },
      { subjectId: '21', lanName: 'Russian sub', lanCode: 'ru', original: false, type: 1, detailPath: 'vikram-ru-sub' },
    ],
    { subjectId: '20', detailPath: 'vikram-ta', title: 'Vikram', countryName: 'India' }
  );
  assert.ok(pureTamil);
  assert.equal(pureTamil.isPureTamil, true);
  assert.equal(pureTamil.isMultiAudio, false);
  assert.deepEqual(pureTamil.audioLanguages, ['Tamil']);
});

test('extractQualifiedNetMirrorAudioTracks strictly rejects titles with no Tamil audio track', () => {
  const nonTamilOnly = extractQualifiedNetMirrorAudioTracks(
    [
      { subjectId: '30', lanName: 'Original Audio', lanCode: 'en', original: true, type: 0, detailPath: 'anora-en' },
      { subjectId: '31', lanName: 'Hindi dub', lanCode: 'hi', original: false, type: 0, detailPath: 'anora-hi' },
      { subjectId: '32', lanName: 'Tamil sub', lanCode: 'ta', original: false, type: 1, detailPath: 'anora-ta-sub' },
    ],
    { subjectId: '30', detailPath: 'anora-en', title: 'Anora', countryName: 'USA' }
  );
  assert.equal(nonTamilOnly, null);
});

test('parseNetMirrorDetailJson, download-info parsing, audio options, and URL allowlist work correctly', () => {
  const detail = parseNetMirrorDetailJson({
    data: {
      subject: {
        subjectId: '999',
        detailPath: 'the-family-man-abc',
        title: 'The Family Man',
        releaseDate: '2019-09-20',
        genre: 'Action,Drama',
        countryName: 'India',
        subjectType: 2,
        dubs: [
          { subjectId: '999', lanName: 'Original Audio', lanCode: 'hi', original: true, type: 0, detailPath: 'the-family-man-abc' },
          { subjectId: '1000', lanName: 'Tamil dub', lanCode: 'ta', original: false, type: 0, detailPath: 'the-family-man-ta' },
        ],
      },
      resource: {
        seasons: [{ se: 1, maxEp: 10, resolutions: [{ resolution: 1080, epNum: 10 }, { resolution: 480, epNum: 10 }] }],
      },
    },
  });
  assert.ok(detail);
  assert.equal(detail.year, '2019');
  assert.equal(detail.seasons[0].maxEp, 10);

  const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
    subjectId: detail.subjectId,
    detailPath: detail.detailPath,
    title: detail.title,
    countryName: detail.countryName,
  });
  assert.ok(audio);
  const audioOpts = buildNetMirrorMovieAudioOptions(audio.tracks, 2, 1, 3, '1080p');
  assert.equal(audioOpts[0].language, 'Tamil');
  assert.ok(audioOpts[0].downloadInfoUrl.includes('subjectId=1000'));
  assert.ok(audioOpts[0].downloadInfoUrl.includes('se=1&ep=3&type=2'));

  const dl = parseNetMirrorDownloadInfoJson({
    qualities: [
      { res: 480, size: 524288000, url: 'https://bcdnxw.hakunaymatata.com/v480.mp4' },
      { res: 1080, size: 1717986918, url: 'https://bcdnxw.hakunaymatata.com/v1080.mp4' },
    ],
  });
  assert.equal(dl.qualities[0].qualityLabel, '1080p');
  assert.equal(dl.qualities[0].sizeLabel, '1.60 GB');

  assert.equal(isNetMirrorRelatedUrl('https://netmirror.film/api/download-info?subjectId=1'), true);
  assert.equal(isNetMirrorRelatedUrl('https://netmirror.movie/api/download-info?subjectId=1'), true);
  assert.equal(isNetMirrorRelatedUrl('https://bcdnxw.hakunaymatata.com/a.mp4'), true);
  assert.equal(isNetMirrorRelatedUrl('https://evil-netmirror.film.attacker.com/x'), false);
  assert.equal(isNetMirrorRelatedUrl('https://evil-netmirror.movie.attacker.com/x'), false);
  assert.equal(isNetMirrorRelatedUrl('http://127.0.0.1/api/download-info'), false);

  const exactScore = scoreNetMirrorSearchMatch('Maharaja', '2024', 'movie', {
    subjectId: '1',
    title: 'Maharaja',
    year: '2024',
    mediaType: 'movie',
    detailPath: 'maharaja-tamil',
    watchUrl: 'https://netmirror.film/watch/maharaja-tamil?dp=maharaja-tamil',
  });
  assert.ok(exactScore >= 1400);
  const urlStr = buildNetMirrorDownloadInfoUrl('1000', 'maharaja-ta', 1, 0, 0, '1080p');
  assert.match(urlStr, /^https:\/\/netmirror\.[a-z0-9-]+\/api\/download-info\?/);
});

test('netMirrorBrowseCardToCatalogItem keeps Tamil cards and excludes Hindi-only browse cards', () => {
  const tamilCard = netMirrorBrowseCardToCatalogItem({
    subjectId: '1247971396999862152',
    title: 'Blast',
    year: '2026',
    mediaType: 'movie',
    detailPath: 'blast-mFhuBhMIbu1',
    watchUrl: 'https://netmirror.film/watch/blast-2026-1247971396999862152?dp=blast-mFhuBhMIbu1',
    posterUrl: 'https://image.tmdb.org/t/p/w342/sample.jpg',
  });
  assert.ok(tamilCard);
  assert.equal(tamilCard.hasTamilAudio, true);
  assert.equal(tamilCard.releaseYear, '2026');

  const hindiOnly = netMirrorBrowseCardToCatalogItem({
    subjectId: '892145080713338392',
    title: 'Scene',
    year: '2026',
    mediaType: 'movie',
    detailPath: 'scene-hindi-ksfGzr62U31',
    watchUrl: 'https://netmirror.film/watch/scene-2026-892145080713338392?dp=scene-hindi-ksfGzr62U31',
  });
  assert.equal(hindiOnly, null);
});
