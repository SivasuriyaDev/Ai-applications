import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeQualityLabel,
  shouldReplaceIsaiDubEpisode,
  type IsaiDubDirectLinkCandidate,
} from './isaiDubDirectResolver.ts';

function makeCandidate(overrides: Partial<IsaiDubDirectLinkCandidate>): IsaiDubDirectLinkCandidate {
  return {
    downloadPageUrl: overrides.downloadPageUrl ?? 'https://isaidubmovies.com/download/1',
    title: overrides.title ?? 'Show S01E01 1080p',
    qualityLabel: overrides.qualityLabel ?? '1080p',
    sizeLabel: overrides.sizeLabel,
    season: overrides.season ?? 1,
    episode: overrides.episode ?? 1,
    sourcePageUrl: overrides.sourcePageUrl ?? 'https://isaidubmovies.com/show/',
    isSeries: true,
    priorityScore: overrides.priorityScore ?? 500,
  };
}

test('normalizeQualityLabel maps FHD, Full HD, 1920x1080 to 1080p and 1280x720 to 720p', () => {
  assert.equal(normalizeQualityLabel('Beast Games S01E01 Full HD Tamil'), '1080p');
  assert.equal(normalizeQualityLabel('Tantara E05 FHD 1920x1080 mp4'), '1080p');
  assert.equal(normalizeQualityLabel('Show 1280x720 HEVC'), '720p');
  assert.equal(normalizeQualityLabel('Show 2160p WEB-DL'), '4K');
  assert.equal(normalizeQualityLabel('Show Unknown Rip'), 'HD');
});

test('shouldReplaceIsaiDubEpisode never downgrades 1080p to lower resolution and upgrades 720p to 1080p', () => {
  const prev1080 = makeCandidate({ qualityLabel: '1080p', priorityScore: 400 });
  const next720HighScore = makeCandidate({ qualityLabel: '720p', priorityScore: 1200 });
  const next360HighScore = makeCandidate({ qualityLabel: '360p', priorityScore: 2000 });
  const next1080HigherScore = makeCandidate({ qualityLabel: '1080p', priorityScore: 900 });

  assert.equal(shouldReplaceIsaiDubEpisode(undefined, next720HighScore, '1080p'), true);
  assert.equal(shouldReplaceIsaiDubEpisode(prev1080, next720HighScore, '1080p'), false);
  assert.equal(shouldReplaceIsaiDubEpisode(prev1080, next360HighScore, '1080p'), false);
  assert.equal(shouldReplaceIsaiDubEpisode(prev1080, next1080HigherScore, '1080p'), true);

  const prev720 = makeCandidate({ qualityLabel: '720p', priorityScore: 1500 });
  assert.equal(shouldReplaceIsaiDubEpisode(prev720, prev1080, '1080p'), true);

  // If 720p is explicitly requested, prefer 720p over 1080p
  assert.equal(shouldReplaceIsaiDubEpisode(prev1080, next720HighScore, '720p'), true);
  assert.equal(shouldReplaceIsaiDubEpisode(prev720, prev1080, '720p'), false);
});
