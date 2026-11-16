import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveCue,
  formatDuration,
  formatFileSize,
  formatTimeDelta,
  parseSubtitles,
} from './subtitles';
import {
  computeBrightnessFromDrag,
  computeSeekFromDrag,
  computeVolumeFromDrag,
  cycleAspectMode,
  cycleDecoderMode,
  evaluateAbRepeat,
  groupMediaByFolder,
  sortMediaItems,
  validatePinCode,
} from './playerState';
import type { MediaItem } from '../types/media';

test('parses SRT and WebVTT subtitles accurately', () => {
  const srt = `1
00:00:01,000 --> 00:00:04,500
Welcome to Alpine Ridge.

2
00:00:05,200 --> 00:00:08,000
<i>Notice the glacial river below.</i>`;

  const cues = parseSubtitles(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 4500);
  assert.equal(cues[0].text, 'Welcome to Alpine Ridge.');
  assert.equal(cues[1].text, 'Notice the glacial river below.');

  const vtt = `WEBVTT

00:02.000 --> 00:06.000 align:middle
Tokyo twilight reflections.`;
  const vttCues = parseSubtitles(vtt);
  assert.equal(vttCues.length, 1);
  assert.equal(vttCues[0].startMs, 2000);
  assert.equal(vttCues[0].endMs, 6000);
});

test('resolves active cue with positive and negative sync offsets', () => {
  const cues = [
    { id: 1, startMs: 2000, endMs: 5000, text: 'First line' },
    { id: 2, startMs: 6000, endMs: 9000, text: 'Second line' },
  ];

  assert.equal(findActiveCue(cues, 3000, 0)?.text, 'First line');
  // Delay subtitles by +1500ms: at 3000ms effective time is 1500ms -> nothing yet
  assert.equal(findActiveCue(cues, 3000, 1500), null);
  // At 4000ms with +1500ms delay -> effective time 2500ms -> First line
  assert.equal(findActiveCue(cues, 4000, 1500)?.text, 'First line');
});

test('formats durations, deltas, and file sizes consistently', () => {
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(3661), '1:01:01');
  assert.equal(formatTimeDelta(15), '+00:15');
  assert.equal(formatTimeDelta(-10), '-00:10');
  assert.equal(formatFileSize(512 * 1024 * 1024), '512.0 MB');
  assert.equal(formatFileSize(2 * 1024 * 1024 * 1024), '2.00 GB');
});

test('computes gesture brightness, 200% HW+ volume boost, and seek scrub', () => {
  // Dragging upward (negative deltaY) increases brightness and volume
  const brighter = computeBrightnessFromDrag(1.0, -100, 600);
  assert.ok(brighter > 1.0 && brighter <= 1.5);

  const hwMax = computeVolumeFromDrag(90, -400, 600, 'HW');
  assert.equal(hwMax, 100);

  const hwPlusBoost = computeVolumeFromDrag(100, -300, 600, 'HW+');
  assert.equal(hwPlusBoost, 200);

  const seekForward = computeSeekFromDrag(20, 200, 1000, 120);
  assert.ok(seekForward > 20 && seekForward <= 120);
});

test('evaluates A-B repeat loop points and mode cycling', () => {
  assert.equal(evaluateAbRepeat(14.5, 10, 15), null);
  assert.equal(evaluateAbRepeat(15.1, 10, 15), 10);
  assert.equal(evaluateAbRepeat(16, 15, 10), null);

  assert.equal(cycleAspectMode('fit'), 'fill');
  assert.equal(cycleAspectMode('100%'), 'fit');
  assert.equal(cycleDecoderMode('HW'), 'HW+');
  assert.equal(cycleDecoderMode('SW'), 'HW');
});

test('groups media by folder, sorts items, and validates vault PIN', () => {
  const sample: MediaItem[] = [
    {
      id: '1',
      title: 'Beta',
      filename: 'beta.mp4',
      folder: 'Movies',
      kind: 'video',
      durationSec: 120,
      resumeSec: 0,
      sizeBytes: 2000,
      resolution: '1920x1080',
      codec: 'H.264',
      dateAdded: '2026-10-01',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
    {
      id: '2',
      title: 'Alpha',
      filename: 'alpha.mp4',
      folder: 'Camera',
      kind: 'video',
      durationSec: 45,
      resumeSec: 0,
      sizeBytes: 5000,
      resolution: '3840x2160',
      codec: 'HEVC',
      dateAdded: '2026-10-02',
      isPrivate: false,
      audioTracks: ['English'],
      defaultSubtitles: [],
    },
  ];

  const folders = groupMediaByFolder(sample);
  assert.equal(folders.length, 2);
  assert.equal(folders[0].name, 'Camera');

  const byTitle = sortMediaItems(sample, 'title', 'asc');
  assert.equal(byTitle[0].title, 'Alpha');

  const bySizeDesc = sortMediaItems(sample, 'size', 'desc');
  assert.equal(bySizeDesc[0].id, '2');

  assert.equal(validatePinCode('1234'), true);
  assert.equal(validatePinCode('12a4'), false);
  assert.equal(validatePinCode('123'), false);
});
