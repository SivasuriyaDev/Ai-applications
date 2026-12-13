import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAmbientMusicPalette,
  deriveFallbackRgbFromSeed,
  formatCompactMusicTime,
  resolveMusicTrackDisplay,
} from './musicStage';

test('formatCompactMusicTime matches Samsung Music compact timestamp format', () => {
  assert.equal(formatCompactMusicTime(0), '0:00');
  assert.equal(formatCompactMusicTime(-4), '0:00');
  assert.equal(formatCompactMusicTime(5), '0:05');
  assert.equal(formatCompactMusicTime(65), '1:05');
  assert.equal(formatCompactMusicTime(377), '6:17');
  assert.equal(formatCompactMusicTime(3665), '1:01:05');
});

test('computeAmbientMusicPalette produces deep dark gradient for dark theme', () => {
  const palette = computeAmbientMusicPalette({ r: 80, g: 220, b: 40 }, 'dark');
  assert.match(palette.topBg, /^#[0-9a-f]{6}$/i);
  assert.match(palette.midBg, /^#[0-9a-f]{6}$/i);
  assert.match(palette.bottomBg, /^#[0-9a-f]{6}$/i);
  assert.ok(palette.backgroundCss.startsWith('linear-gradient(180deg,'));
  // Dark theme top must remain very dark (luminance < 35)
  const topR = parseInt(palette.topBg.slice(1, 3), 16);
  const topG = parseInt(palette.topBg.slice(3, 5), 16);
  const topB = parseInt(palette.topBg.slice(5, 7), 16);
  assert.ok(topR < 35 && topG < 35 && topB < 35);
});

test('computeAmbientMusicPalette produces bright soft mist gradient for light theme', () => {
  const palette = computeAmbientMusicPalette({ r: 80, g: 220, b: 40 }, 'light');
  const topR = parseInt(palette.topBg.slice(1, 3), 16);
  const topG = parseInt(palette.topBg.slice(3, 5), 16);
  const topB = parseInt(palette.topBg.slice(5, 7), 16);
  // Light theme must stay high luminance for crisp dark ink readability
  assert.ok(topR > 215 && topG > 220 && topB > 215);
});

test('deriveFallbackRgbFromSeed is deterministic and valid RGB', () => {
  const a = deriveFallbackRgbFromSeed('studio-monsoon-lofi');
  const b = deriveFallbackRgbFromSeed('studio-monsoon-lofi');
  assert.deepEqual(a, b);
  assert.ok(a.r >= 0 && a.r <= 255);
  assert.ok(a.g >= 0 && a.g <= 255);
  assert.ok(a.b >= 0 && a.b <= 255);
});

test('resolveMusicTrackDisplay splits em-dash title cleanly and strips audio extensions', () => {
  const split = resolveMusicTrackDisplay({
    title: 'Monsoon Echoes — Tamil Lo-Fi Session',
    filename: 'Monsoon_Echoes_Tamil_LoFi.mp3',
    folder: 'Hi-Res Sessions',
    audioTracks: ['Tamil Stereo Master'],
  });
  assert.equal(split.title, 'Monsoon Echoes');
  assert.equal(split.subtitle, 'Tamil Lo-Fi Session');

  const plain = resolveMusicTrackDisplay({
    title: 'May Madham Track.flac',
    filename: 'May_Madham_Track.flac',
    folder: 'A.R. Rahman Classics',
    audioTracks: [],
  });
  assert.equal(plain.title, 'May Madham Track');
  assert.equal(plain.subtitle, 'A.R. Rahman Classics');

  const withExplicitArtist = resolveMusicTrackDisplay({
    title: 'Hukum',
    artist: 'Anirudh Ravichander',
    filename: '01_Hukum.mp3',
    folder: 'Downloads',
    audioTracks: [],
  });
  assert.equal(withExplicitArtist.title, 'Hukum');
  assert.equal(withExplicitArtist.artist, 'Anirudh Ravichander');
  assert.equal(withExplicitArtist.subtitle, 'Anirudh Ravichander');

  const withHyphenMultiArtist = resolveMusicTrackDisplay({
    title: 'Naa Ready (From Leo) - Vijay, Anirudh',
    filename: 'Naa_Ready.mp3',
    folder: 'Hits',
    audioTracks: [],
  });
  assert.equal(withHyphenMultiArtist.title, 'Naa Ready (From Leo)');
  assert.equal(withHyphenMultiArtist.artist, 'Vijay, Anirudh');
});
