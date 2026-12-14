import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateOrReservedIp,
  isSafeExternalHttpUrl,
  isSafeExternalTrackerUrl,
  isValidYtDlpFormatId,
} from './videoExtractor.ts';
import {
  hashVaultPin,
  isSafeMediaHref,
  timingSafeEqualStr,
  verifyVaultPinHash,
} from './vaultSecurity.ts';

test('blocks private, loopback, metadata, CGNAT, mapped-IPv6, and obfuscated IPs', () => {
  const blockedUrls = [
    'http://127.0.0.1/admin',
    'http://localhost:3000/api/movies/home',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'http://172.16.0.1/secret',
    'http://192.168.1.1/router',
    'http://100.64.0.1/cgnat',
    'http://0.0.0.0:3000/',
    'http://[::1]:3000/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:7f00:1]/',
    'http://[fc00::1]/',
    'http://[fe80::1]/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://service.internal/api',
    'https://user:pass@example.com/video.mp4',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://example.com/a\r\nX-Injected: 1',
  ];

  for (const url of blockedUrls) {
    assert.equal(isSafeExternalHttpUrl(url), false, `Expected blocked URL: ${url}`);
  }

  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.10.2'), true);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  const allowedUrls = [
    'https://mediafusion.elfhosted.com/manifest.json',
    'https://v3-cinemeta.strem.io/catalog/movie/top.json',
    'https://cdn.example.com/stream/master.m3u8?token=abc123',
  ];
  for (const url of allowedUrls) {
    assert.equal(isSafeExternalHttpUrl(url), true, `Expected allowed URL: ${url}`);
  }
});

test('validates yt-dlp format IDs and rejects option injection', () => {
  assert.equal(isValidYtDlpFormatId('137+140'), true);
  assert.equal(isValidYtDlpFormatId('bestvideo[ext=mp4]+bestaudio[ext=m4a]/best'), true);
  assert.equal(isValidYtDlpFormatId('--exec=id'), false);
  assert.equal(isValidYtDlpFormatId('-o /tmp/pwn'), false);
  assert.equal(isValidYtDlpFormatId('137; rm -rf /'), false);
});

test('validates external torrent tracker URLs and blocks private hosts', () => {
  assert.equal(isSafeExternalTrackerUrl('udp://tracker.opentrackr.org:1337/announce'), true);
  assert.equal(isSafeExternalTrackerUrl('https://tracker.tamersunion.org:443/announce'), true);
  assert.equal(isSafeExternalTrackerUrl('wss://tracker.openwebtorrent.com'), true);
  assert.equal(isSafeExternalTrackerUrl('http://127.0.0.1:3000/announce'), false);
  assert.equal(isSafeExternalTrackerUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeExternalTrackerUrl('file:///etc/passwd'), false);
});

test('hashes Vault PIN with unique salt and verifies securely without storing plaintext', async () => {
  const hash1 = await hashVaultPin('4829');
  const hash2 = await hashVaultPin('4829');

  assert.notEqual(hash1, hash2, 'Each hash should use a fresh random salt');
  assert.equal(hash1.includes('4829'), false, 'Stored hash must never contain plaintext PIN');
  assert.equal(await verifyVaultPinHash('4829', hash1), true);
  assert.equal(await verifyVaultPinHash('1234', hash1), false);
  assert.equal(await verifyVaultPinHash('4829', hash2), true);
  assert.equal(timingSafeEqualStr('abcd', 'abcd'), true);
  assert.equal(timingSafeEqualStr('abcd', 'abce'), false);
});

test('validates safe media hrefs and blocks script/data protocols', () => {
  assert.equal(isSafeMediaHref('/api/movies/torrent-remux/abc'), true);
  assert.equal(isSafeMediaHref('https://cdn.example.com/movie.mp4'), true);
  assert.equal(isSafeMediaHref('blob:http://localhost:3000/1234'), true);
  assert.equal(isSafeMediaHref('javascript:alert(1)'), false);
  assert.equal(isSafeMediaHref('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeMediaHref('//evil.example.com/x'), false);
});
