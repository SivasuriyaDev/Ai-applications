import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeExternalUrlWithDns,
  resolveSafeExternalRedirectChain,
  tryAcquireTranscodeSlot
} from './ssrfGuard.ts';
import { sanitizeHttpRangeHeader } from './videoExtractor.ts';
import { scrapeDetailVariants, scrapeListingPage, resolveDirectMediaUrl } from './modularScraper.ts';
import { hashVaultPin, verifyVaultPinHash } from './vaultSecurity.ts';

test('ssrfGuard blocks loopback, link-local metadata, private IPv6, and credential URLs', async () => {
  const blockedUrls = [
    'http://127.0.0.1:3000/api/health',
    'http://localhost:3000/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:3000/',
    'http://[fc00::1]/secret',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@1.1.1.1/private.mp4',
    'file:///etc/passwd',
    'javascript:alert(1)'
  ];

  for (const url of blockedUrls) {
    assert.equal(await assertSafeExternalUrlWithDns(url), false, `Expected blocked URL: ${url}`);
  }

  assert.equal(await assertSafeExternalUrlWithDns('https://1.1.1.1/video.mp4'), true);
});

test('resolveSafeExternalRedirectChain refuses private/internal targets before binary spawn', async () => {
  await assert.rejects(
    () => resolveSafeExternalRedirectChain('http://127.0.0.1:3000/stream.mp4'),
    /Blocked unsafe destination URL/
  );
  await assert.rejects(
    () => resolveSafeExternalRedirectChain('http://169.254.169.254/latest/meta-data/'),
    /Blocked unsafe destination URL/
  );
});

test('tryAcquireTranscodeSlot caps concurrent transcodes and releases cleanly', () => {
  const releases: Array<() => void> = [];
  for (let i = 0; i < 4; i++) {
    const rel = tryAcquireTranscodeSlot();
    assert.ok(rel, `Slot ${i + 1} should be acquired`);
    releases.push(rel);
  }
  assert.equal(tryAcquireTranscodeSlot(), null, '5th concurrent slot should be rejected');

  // Releasing once (idempotent) frees one slot
  releases[0]();
  releases[0]();
  const reacquired = tryAcquireTranscodeSlot();
  assert.ok(reacquired, 'Slot should be available after release');
  reacquired();
  for (let i = 1; i < releases.length; i++) {
    releases[i]();
  }
});

test('sanitizeHttpRangeHeader allows valid byte ranges and rejects header injection', () => {
  assert.equal(sanitizeHttpRangeHeader('bytes=0-1023'), 'bytes=0-1023');
  assert.equal(sanitizeHttpRangeHeader(' bytes=500- '), 'bytes=500-');
  assert.equal(sanitizeHttpRangeHeader('bytes=-512'), 'bytes=-512');
  assert.equal(sanitizeHttpRangeHeader('bytes=0-100, 200-300'), 'bytes=0-100, 200-300');

  assert.equal(sanitizeHttpRangeHeader(undefined), undefined);
  assert.equal(sanitizeHttpRangeHeader('bytes=0-10\r\nX-Injected: 1'), undefined);
  assert.equal(sanitizeHttpRangeHeader('items=0-5'), undefined);
  assert.equal(sanitizeHttpRangeHeader('bytes=0-1,2-3,4-5,6-7,8-9,10-11,12-13'), undefined);
});

test('modularScraper rejects SSRF targets on listing, detail, and resolve entrypoints', async () => {
  await assert.rejects(() => scrapeListingPage('http://127.0.0.1:3000/'), /Blocked unsafe/);
  await assert.rejects(() => scrapeDetailVariants('http://169.254.169.254/latest/meta-data/'), /Blocked unsafe/);
  await assert.rejects(() => resolveDirectMediaUrl('http://[::1]:3000/video.mp4'), /Blocked unsafe/);
});

test('vaultSecurity hashVaultPin generates salted PBKDF2-SHA256 records using CSPRNG', async () => {
  const rec1 = await hashVaultPin('4829');
  const rec2 = await hashVaultPin('4829');
  assert.match(rec1, /^v2p:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.match(rec2, /^v2p:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.notEqual(rec1, rec2);
  assert.equal(await verifyVaultPinHash('4829', rec1), true);
  assert.equal(await verifyVaultPinHash('0000', rec1), false);
});
