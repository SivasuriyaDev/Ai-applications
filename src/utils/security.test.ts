import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeErrorMessage } from './ssrfGuard.ts';
import { rewriteDashManifestUrls, rewriteHlsManifestUrls } from './liveTv.ts';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('CI workflow does not contain hardcoded keystore passphrases or API secrets', () => {
  const workflowPath = path.join(ROOT_DIR, '.github', 'workflows', 'build-apk.yml');
  const yml = fs.readFileSync(workflowPath, 'utf8');
  assert.equal(yml.includes('mxstudio_release_2026'), false);
  assert.match(yml, /openssl rand -hex 24/);
  assert.match(yml, /ANDROID_KEYSTORE_BASE64 is configured without/);
  assert.match(yml, /::add-mask::\$STOREPASS/);
});

test('.env.example defines empty placeholders with zero committed secrets', () => {
  const envExample = fs.readFileSync(path.join(ROOT_DIR, '.env.example'), 'utf8');
  for (const line of envExample.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    assert.ok(eqIdx > 0, `Expected KEY= line, got: ${trimmed}`);
    const val = trimmed.slice(eqIdx + 1).trim();
    assert.equal(val, '', `Secret placeholder ${trimmed.slice(0, eqIdx)} must be empty in .env.example`);
  }
});

test('sanitizeErrorMessage redacts embedded proxy credentials, tokens, and internal paths', () => {
  const rawErr = new Error(
    'Failed connecting to http://alice:superSecret99@103.50.10.2:8080/live?token=abc123xyz&hdnts=exp=999~hmac=deadbeef from /app/applet/server.ts'
  );
  const cleaned = sanitizeErrorMessage(rawErr, 'Fallback');
  assert.equal(cleaned.includes('superSecret99'), false);
  assert.equal(cleaned.includes('alice'), false);
  assert.equal(cleaned.includes('abc123xyz'), false);
  assert.equal(cleaned.includes('deadbeef'), false);
  assert.equal(cleaned.includes('/app/applet/server.ts'), false);
  assert.match(cleaned, /\[redacted\]/);
  assert.match(cleaned, /\[path\]/);
});

test('rewriteHlsManifestUrls strips unsafe attribute breakout payloads in fallback paths', () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="http://127.0.0.1/key\'><script>"',
    'javascript:alert(1)"<script>',
    'https://cdn.example.com/live/seg1.ts',
  ].join('\n');

  const rewritten = rewriteHlsManifestUrls(m3u8, 'https://cdn.example.com/live/master.m3u8');
  assert.equal(rewritten.includes('127.0.0.1'), true); // scheme+host sanitized without breaking quotes/tags
  assert.equal(rewritten.includes('<script>'), false);
  assert.equal(rewritten.includes("'"), false);
  assert.equal(rewritten.includes('/api/proxy-stream?url=https%3A%2F%2Fcdn.example.com%2Flive%2Fseg1.ts'), true);
});

test('rewriteDashManifestUrls blocks attribute breakout and drops malformed BaseURL', () => {
  const mpd = [
    '<?xml version="1.0"?>',
    '<MPD>',
    '<BaseURL>javascript:alert(1)</BaseURL>',
    '<SegmentTemplate media="http://169.254.169.254/foo&quot;><script>alert(1)</script>" initialization="init-$RepresentationID$.mp4"/>',
    '</MPD>',
  ].join('\n');

  const rewritten = rewriteDashManifestUrls(mpd, 'https://cdn.example.com/dash/manifest.mpd');
  assert.equal(rewritten.includes('<BaseURL>'), false);
  assert.equal(rewritten.includes('<script>'), false);
  assert.match(rewritten, /\/api\/proxy-stream\?url=https%3A%2F%2Fcdn\.example\.com%2Fdash%2Finit-\$RepresentationID\$\.mp4/);
});

test('server.ts enforces active MIME blocking and CSP sandbox on proxy-stream and download-video', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT_DIR, 'server.ts'), 'utf8');
  assert.match(serverSrc, /isBlockedActiveMime/);
  assert.match(serverSrc, /default-src 'none'; sandbox/);
  assert.match(serverSrc, /X-Content-Type-Options', 'nosniff'/);
  assert.match(serverSrc, /\^<!doctype\\s\+html\\b\|\^<html\\b/);
});

test('electron main window blocks off-origin top-level navigation', () => {
  const electronMain = fs.readFileSync(path.join(ROOT_DIR, 'electron', 'main.cjs'), 'utf8');
  assert.match(electronMain, /will-navigate/);
  assert.match(electronMain, /parsed\.origin === allowedOrigin/);
});

test('Android Capacitor MainActivity and Manifest enforce FileProvider scoping and safe WebView defaults', () => {
  const mainActivityJava = fs.readFileSync(
    path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'java', 'com', 'mxstudio', 'player', 'MainActivity.java'),
    'utf8'
  );
  const manifestXml = fs.readFileSync(
    path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.match(mainActivityJava, /extends BridgeActivity/);
  assert.match(mainActivityJava, /__mxHandleAndroidBack/);
  assert.match(mainActivityJava, /SplashScreen\.installSplashScreen\(this\)/);
  assert.match(manifestXml, /android:name="androidx\.core\.content\.FileProvider"[\s\S]*?android:exported="false"/);
  assert.match(manifestXml, /android:grantUriPermissions="true"/);
});

test('Android launch theme and embedded PlayerView keep video surface unobstructed by splash drawable', () => {
  const stylesXml = fs.readFileSync(
    path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'res', 'values', 'styles.xml'),
    'utf8'
  );
  const embeddedLayoutXml = fs.readFileSync(
    path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'res', 'layout', 'view_embedded_player.xml'),
    'utf8'
  );
  assert.equal(stylesXml.includes('@drawable/splash'), false);
  assert.match(stylesXml, /postSplashScreenTheme">@style\/AppTheme\.NoActionBar/);
  assert.match(embeddedLayoutXml, /<androidx\.media3\.ui\.PlayerView[\s\S]*?android:background="@android:color\/transparent"/);
});
