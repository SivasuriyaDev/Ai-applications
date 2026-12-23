import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'net';
import {
  clearSniBypassCachesForTests,
  createSniFragmentedSocket,
  fetchWithSniBypass,
  getRememberedSniBypassMode,
  isLikelyNetworkOrSniResetError,
  isMovieSourceHostForSniBypass,
  isTlsClientHelloRecord,
  parseDohJsonAnswers,
  rememberSniBypassMode,
  splitClientHelloTcpSegments,
  splitClientHelloTlsRecords,
} from './sniBypass.ts';

function buildSampleClientHelloRecord(sniHostname: string): Buffer {
  const hostBuf = Buffer.from(sniHostname, 'ascii');
  // Put realistic TLS ClientHello preamble (~48 bytes) before the SNI extension bytes
  const preamble = Buffer.alloc(48, 0x22);
  preamble[0] = 0x01; // HandshakeType: ClientHello
  const sniArea = Buffer.concat([preamble, hostBuf, Buffer.from([0x00, 0x10, 0x00, 0x00])]);
  const header = Buffer.alloc(5);
  header[0] = 0x16; // ContentType: Handshake
  header[1] = 0x03;
  header[2] = 0x01;
  header.writeUInt16BE(sniArea.length, 3);
  return Buffer.concat([header, sniArea]);
}

describe('sniBypass', () => {
  beforeEach(() => {
    clearSniBypassCachesForTests();
  });

  afterEach(() => {
    clearSniBypassCachesForTests();
  });

  it('detects TLS ClientHello records and rejects non-ClientHello packets', () => {
    const ch = buildSampleClientHelloRecord('www.1tamilmv.de');
    assert.equal(isTlsClientHelloRecord(ch), true);

    const appData = Buffer.from([0x17, 0x03, 0x03, 0x00, 0x05, 0x01, 0x02, 0x03, 0x04, 0x05]);
    assert.equal(isTlsClientHelloRecord(appData), false);

    const serverHello = Buffer.from(ch);
    serverHello[5] = 0x02;
    assert.equal(isTlsClientHelloRecord(serverHello), false);

    const httpGet = Buffer.from('GET / HTTP/1.1\r\nHost: example.com\r\n\r\n');
    assert.equal(isTlsClientHelloRecord(httpGet), false);
  });

  it('splits ClientHello into small TCP segments without altering any bytes or exposing full SNI', () => {
    const ch = buildSampleClientHelloRecord('www.1tamilmv.de');
    const segments = splitClientHelloTcpSegments(ch);

    assert.ok(segments.length >= 4);
    assert.equal(Buffer.concat(segments).equals(ch), true);

    // No early handshake chunk should hold the complete hostname untouched
    for (const seg of segments.slice(0, -1)) {
      assert.equal(seg.includes(Buffer.from('www.1tamilmv.de')), false);
    }
  });

  it('splits a valid ClientHello into multiple valid 0x16 TLS Handshake records', () => {
    const ch = buildSampleClientHelloRecord('www.1tamilblasters.shop');
    const records = splitClientHelloTlsRecords(ch, 24);

    assert.ok(records.length >= 3);
    const reassembledPayload: Buffer[] = [];
    for (const rec of records) {
      assert.equal(rec[0], 0x16);
      assert.equal(rec[1], 0x03);
      assert.equal(rec[2], 0x01);
      const len = rec.readUInt16BE(3);
      assert.equal(len + 5, rec.length);
      reassembledPayload.push(rec.subarray(5));
    }

    assert.equal(Buffer.concat(reassembledPayload).equals(ch.subarray(5)), true);
  });

  it('fragments outgoing ClientHello writes over a real loopback socket and passes application data through', async () => {
    const receivedChunks: Buffer[] = [];
    const server = net.createServer((sock) => {
      sock.on('data', (chunk) => {
        receivedChunks.push(Buffer.from(chunk));
        if (Buffer.concat(receivedChunks).length >= 70) {
          sock.write(Buffer.from('OK'));
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as net.AddressInfo;

    try {
      const rawClient = net.connect({ host: '127.0.0.1', port: addr.port });
      await new Promise<void>((resolve, reject) => {
        rawClient.once('connect', resolve);
        rawClient.once('error', reject);
      });

      const frag = createSniFragmentedSocket(rawClient, 'tls-record');
      const sampleHello = buildSampleClientHelloRecord('moviesda37.com');
      const replyPromise = new Promise<Buffer>((resolve) => {
        frag.once('data', (d) => resolve(Buffer.from(d)));
      });

      await new Promise<void>((resolve, reject) => {
        frag.write(sampleHello, (err) => (err ? reject(err) : resolve()));
      });
      await new Promise<void>((resolve, reject) => {
        frag.write(Buffer.from('APP_PAYLOAD'), (err) => (err ? reject(err) : resolve()));
      });

      const reply = await replyPromise;
      assert.equal(reply.toString('utf8'), 'OK');
      const total = Buffer.concat(receivedChunks);
      // Verify server received valid split TLS records + passthrough payload
      assert.ok(receivedChunks.length >= 2);
      assert.ok(total.includes(Buffer.from('APP_PAYLOAD')));

      frag.destroy();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('identifies all 5 movie source families for proactive SNI bypass', () => {
    assert.equal(isMovieSourceHostForSniBypass('www.1tamilmv.de'), true);
    assert.equal(isMovieSourceHostForSniBypass('www.1tamilblasters.shop'), true);
    assert.equal(isMovieSourceHostForSniBypass('netmirror.film'), true);
    assert.equal(isMovieSourceHostForSniBypass('moviesda39.com'), true);
    assert.equal(isMovieSourceHostForSniBypass('isaidubmovies.com'), true);
    assert.equal(isMovieSourceHostForSniBypass('www.isaiidub.net'), true);
    assert.equal(isMovieSourceHostForSniBypass('example.com'), false);
  });

  it('parses DoH JSON A-records safely and filters private/loopback IPs', () => {
    const json = JSON.stringify({
      Answer: [
        { type: 5, data: 'alias.example.com' },
        { type: 1, data: '127.0.0.1' },
        { type: 1, data: '10.0.0.5' },
        { type: 1, data: '104.21.48.12' },
        { type: 1, data: '172.67.182.9' },
      ],
    });
    assert.deepEqual(parseDohJsonAnswers(json), ['104.21.48.12', '172.67.182.9']);
  });

  it('remembers working SNI mode per host, detects DPI resets, and blocks unsafe URLs', async () => {
    rememberSniBypassMode('www.1tamilmv.de', 'tls-record');
    assert.equal(getRememberedSniBypassMode('www.1tamilmv.de'), 'tls-record');

    assert.equal(
      isLikelyNetworkOrSniResetError(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })),
      true
    );
    assert.equal(
      isLikelyNetworkOrSniResetError(new Error('HTTP 404 Not Found')),
      false
    );

    await assert.rejects(
      () => fetchWithSniBypass('https://127.0.0.1/secret'),
      /Blocked unsafe upstream URL/
    );
    await assert.rejects(
      () => fetchWithSniBypass('http://169.254.169.254/latest/meta-data/'),
      /Blocked unsafe upstream URL/
    );
  });
});
