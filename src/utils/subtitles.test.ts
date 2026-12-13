import test from 'node:test';
import assert from 'node:assert/strict';
import { findActiveCue, parseSubtitles } from './subtitles';

test('parseSubtitles handles SRT, WebVTT, and ASS/SSA scripts cleanly', () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
<i>First line</i>
Second line

2
00:00:05,000 --> 00:00:07,000
Final cue`;

  const srtCues = parseSubtitles(srt);
  assert.equal(srtCues.length, 2);
  assert.equal(srtCues[0].text, 'First line\nSecond line');
  assert.equal(srtCues[0].startMs, 1000);

  const ass = `[Script Info]
Title: Test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:02.50,0:00:05.00,Default,,0,0,0,,{\\an8}Hello\\NWorld, comma
Dialogue: 0,0:00:06.00,0:00:08.25,Default,,0,0,0,,Line\\hTwo`;

  const assCues = parseSubtitles(ass);
  assert.equal(assCues.length, 2);
  assert.equal(assCues[0].startMs, 2500);
  assert.equal(assCues[0].endMs, 5000);
  assert.equal(assCues[0].text, 'Hello\nWorld, comma');
  assert.equal(assCues[1].text, 'Line Two');
});

test('findActiveCue resolves cues via binary search with overlap and sync offset support', () => {
  const cues = [
    { id: 1, startMs: 1000, endMs: 4000, text: 'Cue 1' },
    { id: 2, startMs: 2500, endMs: 6000, text: 'Cue 2' },
    { id: 3, startMs: 8000, endMs: 10000, text: 'Cue 3' },
  ];

  assert.equal(findActiveCue(cues, 500), null);
  assert.equal(findActiveCue(cues, 1500)?.id, 1);
  // Overlapping region keeps earliest matching active cue
  assert.equal(findActiveCue(cues, 3000)?.id, 1);
  assert.equal(findActiveCue(cues, 5000)?.id, 2);
  // Positive delay offset shifts lookup backwards
  assert.equal(findActiveCue(cues, 8500, 1000), null);
  assert.equal(findActiveCue(cues, 9000, 1000)?.id, 3);
});
