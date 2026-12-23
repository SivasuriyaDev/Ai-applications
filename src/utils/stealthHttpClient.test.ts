import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import {
  buildStealthHeaders,
  clearStealthCachesForTests,
  getHostCooldownRemainingMs,
  parseRetryAfterMs,
  recordHostRateLimit,
  throttledFetch,
} from './stealthHttpClient.ts';

beforeEach(() => {
  clearStealthCachesForTests();
});

test('parseRetryAfterMs respects numeric seconds, HTTP dates, exponential backoff, and clamping', () => {
  assert.equal(parseRetryAfterMs('12', 429, 1), 12_000);
  assert.equal(parseRetryAfterMs('1', 429, 1), 2_000);
  assert.equal(parseRetryAfterMs('999', 429, 1), 120_000);

  const futureDate = new Date(Date.now() + 15_000).toUTCString();
  const parsedDateMs = parseRetryAfterMs(futureDate, 429, 1);
  assert.ok(parsedDateMs >= 10_000 && parsedDateMs <= 16_000);

  // Exponential backoff without Retry-After header
  assert.equal(parseRetryAfterMs(null, 429, 1), 5_000);
  assert.equal(parseRetryAfterMs(null, 429, 2), 10_000);
  assert.equal(parseRetryAfterMs(null, 429, 3), 20_000);
  assert.equal(parseRetryAfterMs(null, 503, 1), 3_000);
});

test('buildStealthHeaders does not force Cache-Control: no-cache', () => {
  const headers = buildStealthHeaders({
    url: 'https://example.com/movies',
    referer: 'https://example.com/',
    kind: 'html',
  });
  assert.equal(headers['Cache-Control'], undefined);
  assert.equal(headers['Sec-Fetch-Site'], 'same-origin');
});

test('recordHostRateLimit escalates cooldown and throttledFetch fails fast during long cooldown', async () => {
  const host = 'rate-limited.example';
  const first = recordHostRateLimit(host, null, 429);
  assert.equal(first, 5_000);
  assert.ok(getHostCooldownRemainingMs(host) > 3_500);

  let called = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    called = true;
    return new Response('ok', { status: 200 });
  };
  try {
    await assert.rejects(
      () => throttledFetch(`https://${host}/page`),
      /cooldown active/i
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('throttledFetch enforces per-host spacing and records cooldown on HTTP 429', async () => {
  const host = 'polite-spacing.example';
  const timestamps: number[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    timestamps.push(Date.now());
    if (timestamps.length === 2) {
      return new Response('slow down', {
        status: 429,
        headers: { 'Retry-After': '10' },
      });
    }
    return new Response('ok', { status: 200 });
  };
  try {
    await throttledFetch(`https://${host}/a`, {}, { maxConcurrent: 1, minSpacingMs: 60 });
    const res2 = await throttledFetch(`https://${host}/b`, {}, { maxConcurrent: 1, minSpacingMs: 60 });
    assert.equal(res2.status, 429);
    assert.equal(timestamps.length, 2);
    assert.ok(timestamps[1] - timestamps[0] >= 50);
    assert.ok(getHostCooldownRemainingMs(host) >= 8_000);
  } finally {
    globalThis.fetch = origFetch;
  }
});
