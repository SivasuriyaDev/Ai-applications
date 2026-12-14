import test from 'node:test';
import assert from 'node:assert';
import { loadScraperConfig, resolveDirectMediaUrl } from './modularScraper.js';

test('loadScraperConfig loads successfully with default or JSON config', () => {
  const config = loadScraperConfig();
  assert.ok(config);
  assert.strictEqual(typeof config.timeoutMs, 'number');
  assert.ok(Array.isArray(config.sources));
  assert.ok(config.detail);
  assert.ok(config.validation);
  assert.ok(Array.isArray(config.validation.allowedExtensions));
});

test('resolveDirectMediaUrl returns headers and URL validation structure', async () => {
  const testUrl = 'https://archive.org/download/test/test.mp4';
  const result = await resolveDirectMediaUrl(testUrl, 'https://archive.org');
  assert.ok(result);
  assert.strictEqual(typeof result.finalUrl, 'string');
  assert.ok(result.headers);
  assert.strictEqual(typeof result.headers['User-Agent'], 'string');
  assert.strictEqual(result.headers['Referer'], 'https://archive.org');
  assert.strictEqual(typeof result.isValidVideo, 'boolean');
});
