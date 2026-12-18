import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isGeoRestrictedLiveTvHost,
  maskProxyUrl,
  parseAndValidateProxyUrl,
  shouldRouteViaUpstreamProxy,
} from './liveTvProxy';

test('parseAndValidateProxyUrl accepts valid http, https, and socks5 proxy URLs', () => {
  const httpRes = parseAndValidateProxyUrl('http://user1:secretPass@in-proxy.example.com:8080/');
  assert.equal(httpRes.ok, true);
  if (httpRes.ok) {
    assert.equal(httpRes.scheme, 'http');
    assert.equal(httpRes.port, 8080);
    assert.equal(httpRes.hasAuth, true);
    assert.equal(httpRes.ffmpegSupported, true);
    assert.equal(httpRes.normalizedUrl, 'http://user1:secretPass@in-proxy.example.com:8080');
  }

  const socksRes = parseAndValidateProxyUrl('socks5://proxy.example.org:1080');
  assert.equal(socksRes.ok, true);
  if (socksRes.ok) {
    assert.equal(socksRes.scheme, 'socks5');
    assert.equal(socksRes.port, 1080);
    assert.equal(socksRes.hasAuth, false);
    assert.equal(socksRes.ffmpegSupported, false);
  }
});

test('parseAndValidateProxyUrl blocks private, loopback, metadata, and unsafe schemes', () => {
  const blocked = [
    'http://127.0.0.1:8080',
    'http://localhost:8888',
    'socks5://10.0.0.5:1080',
    'http://192.168.1.10:3128',
    'http://169.254.169.254:80',
    'ftp://proxy.example.com:21',
    'javascript:alert(1)',
    'http://proxy.example.com:99999',
  ];

  for (const url of blocked) {
    const res = parseAndValidateProxyUrl(url);
    assert.equal(res.ok, false, `Expected ${url} to be rejected`);
  }
});

test('maskProxyUrl strips credentials while keeping scheme, host, and port', () => {
  assert.equal(
    maskProxyUrl('http://myuser:superSecret@mumbai-res.example.net:8080'),
    'http://***@mumbai-res.example.net:8080'
  );
  assert.equal(
    maskProxyUrl('socks5://chennai.example.org:1080'),
    'socks5://chennai.example.org:1080'
  );
});

test('isGeoRestrictedLiveTvHost and shouldRouteViaUpstreamProxy distinguish India CDNs from global CDNs', () => {
  const jioUrl = 'https://jiotvmblive.cdn.jio.com/bpk-tv/Adithya_TV_MOB/Fallback/index.m3u8';
  const sunUrl = 'https://sundirectgo-live.akamaized.net/sunnxt/suntv.m3u8';
  const globalVijayUrl = 'https://d229kpbsb5jevy.cloudfront.net/vijay/index.m3u8';

  assert.equal(isGeoRestrictedLiveTvHost(jioUrl), true);
  assert.equal(isGeoRestrictedLiveTvHost(sunUrl), true);
  assert.equal(isGeoRestrictedLiveTvHost(globalVijayUrl), false);

  assert.equal(shouldRouteViaUpstreamProxy(jioUrl, 'geo-only'), true);
  assert.equal(shouldRouteViaUpstreamProxy(globalVijayUrl, 'geo-only'), false);
  assert.equal(shouldRouteViaUpstreamProxy(globalVijayUrl, 'all'), true);
});
