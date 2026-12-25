import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getDefaultCleanScraperConfig,
  loadScraperConfig,
  resetScraperConfig,
  resolveDirectMediaUrl,
  saveScraperConfig,
} from './modularScraper.js';

test('loadScraperConfig loads successfully with clean reset defaults', () => {
  const config = loadScraperConfig();
  assert.ok(config);
  assert.strictEqual(typeof config.timeoutMs, 'number');
  assert.ok(Array.isArray(config.sources));
  assert.ok(config.detail);
  assert.ok(config.validation);
  assert.ok(Array.isArray(config.validation.allowedExtensions));
});

test('saveScraperConfig and resetScraperConfig allow configuring and resetting from scratch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-scraper-cfg-'));
  const tmpConfigPath = path.join(tmpDir, 'scraperConfig.json');
  const prevEnv = process.env.MX_SCRAPER_CONFIG_PATH;
  process.env.MX_SCRAPER_CONFIG_PATH = tmpConfigPath;
  try {
    const clean = getDefaultCleanScraperConfig();
    assert.deepStrictEqual(clean.sources, []);
    assert.strictEqual(clean.defaultReferer, '');

    const saved = saveScraperConfig({
      timeoutMs: 12000,
      defaultReferer: 'https://www.1tamilmv.de',
      sources: [
        {
          name: 'Custom Mirror',
          url: 'https://www.1tamilmv.de/',
        },
      ],
    });
    assert.strictEqual(saved.timeoutMs, 12000);
    assert.strictEqual(saved.sources?.length, 1);

    const reset = resetScraperConfig();
    assert.deepStrictEqual(reset.sources, []);
    assert.strictEqual(reset.defaultReferer, '');
    assert.strictEqual(reset.userAgent, '');
  } finally {
    if (prevEnv === undefined) delete process.env.MX_SCRAPER_CONFIG_PATH;
    else process.env.MX_SCRAPER_CONFIG_PATH = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveDirectMediaUrl returns non-empty User-Agent fallback and URL validation structure', async () => {
  const testUrl = 'https://archive.org/download/test/test.mp4';
  const result = await resolveDirectMediaUrl(testUrl, 'https://archive.org');
  assert.ok(result);
  assert.strictEqual(typeof result.finalUrl, 'string');
  assert.ok(result.headers);
  assert.ok(result.headers['User-Agent'].length > 10);
  assert.strictEqual(result.headers['Referer'], 'https://archive.org');
  assert.strictEqual(typeof result.isValidVideo, 'boolean');
});

