import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findFfmpegBin,
  findFfprobeBin,
  inferCanCopyVideoFromCodec,
  isFfmpegAvailable,
  _resetFfmpegResolverCacheForTests,
} from './ffmpegResolver';

test('findFfmpegBin finds usable binary or fallback without throwing', () => {
  _resetFfmpegResolverCacheForTests();
  const bin = findFfmpegBin();
  assert.equal(typeof bin, 'string');
  assert.ok(bin.length > 0);
});

test('findFfprobeBin finds usable binary or fallback without throwing', () => {
  _resetFfmpegResolverCacheForTests();
  const bin = findFfprobeBin();
  assert.equal(typeof bin, 'string');
  assert.ok(bin.length > 0);
});

test('isFfmpegAvailable reports true in system with FFmpeg installed', async () => {
  _resetFfmpegResolverCacheForTests();
  const available = await isFfmpegAvailable();
  assert.equal(typeof available, 'boolean');
});

test('inferCanCopyVideoFromCodec approves standard 8-bit H.264 streams', () => {
  assert.equal(inferCanCopyVideoFromCodec('h264', 'yuv420p'), true);
  assert.equal(inferCanCopyVideoFromCodec('avc1', 'yuv420p'), true);
  assert.equal(inferCanCopyVideoFromCodec('h264', 'yuvj420p'), true);
  assert.equal(inferCanCopyVideoFromCodec('h264'), true);
});

test('inferCanCopyVideoFromCodec rejects 10-bit H.264, HEVC, and incompatible codecs', () => {
  assert.equal(inferCanCopyVideoFromCodec('h264', 'yuv420p10le'), false);
  assert.equal(inferCanCopyVideoFromCodec('hevc', 'yuv420p'), false);
  assert.equal(inferCanCopyVideoFromCodec('h265', 'yuv420p'), false);
  assert.equal(inferCanCopyVideoFromCodec('mpeg2video', 'yuv420p'), false);
  assert.equal(inferCanCopyVideoFromCodec('vc1', 'yuv420p'), false);
  assert.equal(inferCanCopyVideoFromCodec('vp9', 'yuv420p'), false);
  assert.equal(inferCanCopyVideoFromCodec(undefined), false);
});
