import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGeneratedTrackArtworkDataUrl,
  cleanTrackField,
  getId3v2TotalSize,
  parseFlacTag,
  parseId3v1Tag,
  parseId3v2Tag,
  parseTrackTitleAndArtist,
} from './audioMetadata';

function encodeSynchsafe(n: number): [number, number, number, number] {
  return [
    (n >> 21) & 0x7f,
    (n >> 14) & 0x7f,
    (n >> 7) & 0x7f,
    n & 0x7f,
  ];
}

function buildTextFrame(frameId: string, text: string): Uint8Array {
  const payload = new TextEncoder().encode(text);
  const frameSize = 1 + payload.length;
  const out = new Uint8Array(10 + frameSize);
  for (let i = 0; i < 4; i++) out[i] = frameId.charCodeAt(i);
  out[4] = (frameSize >> 24) & 0xff;
  out[5] = (frameSize >> 16) & 0xff;
  out[6] = (frameSize >> 8) & 0xff;
  out[7] = frameSize & 0xff;
  out[10] = 0x03; // UTF-8
  out.set(payload, 11);
  return out;
}

function buildApicFrame(mime: string, picType: number, imageBytes: Uint8Array): Uint8Array {
  const mimeBytes = new TextEncoder().encode(mime);
  const frameSize = 1 + mimeBytes.length + 1 + 1 + 1 + imageBytes.length;
  const out = new Uint8Array(10 + frameSize);
  out[0] = 'A'.charCodeAt(0);
  out[1] = 'P'.charCodeAt(0);
  out[2] = 'I'.charCodeAt(0);
  out[3] = 'C'.charCodeAt(0);
  out[4] = (frameSize >> 24) & 0xff;
  out[5] = (frameSize >> 16) & 0xff;
  out[6] = (frameSize >> 8) & 0xff;
  out[7] = frameSize & 0xff;
  let pos = 10;
  out[pos++] = 0x00; // ISO-8859-1
  out.set(mimeBytes, pos);
  pos += mimeBytes.length;
  out[pos++] = 0x00; // null terminate mime
  out[pos++] = picType;
  out[pos++] = 0x00; // empty description
  out.set(imageBytes, pos);
  return out;
}

test('parseId3v2Tag extracts UTF-8 title, artist, album, and front cover APIC artwork', () => {
  const fakeJpeg = new Uint8Array(40);
  fakeJpeg.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46], 0);
  fakeJpeg.set([0xff, 0xd9], 38);
  const frames = [
    buildTextFrame('TIT2', 'Munbe Vaa'),
    buildTextFrame('TPE1', 'A.R. Rahman, Shreya Ghoshal'),
    buildTextFrame('TALB', 'Sillunu Oru Kaadhal'),
    buildApicFrame('image/jpeg', 0x03, fakeJpeg),
  ];
  const bodyLen = frames.reduce((s, f) => s + f.length, 0);
  const buf = new Uint8Array(10 + bodyLen);
  buf[0] = 'I'.charCodeAt(0);
  buf[1] = 'D'.charCodeAt(0);
  buf[2] = '3'.charCodeAt(0);
  buf[3] = 3; // ID3v2.3
  buf[4] = 0;
  buf[5] = 0;
  const [s0, s1, s2, s3] = encodeSynchsafe(bodyLen);
  buf[6] = s0;
  buf[7] = s1;
  buf[8] = s2;
  buf[9] = s3;
  let offset = 10;
  for (const frame of frames) {
    buf.set(frame, offset);
    offset += frame.length;
  }

  assert.equal(getId3v2TotalSize(buf), 10 + bodyLen);
  const parsed = parseId3v2Tag(buf);
  assert.equal(parsed.title, 'Munbe Vaa');
  assert.equal(parsed.artist, 'A.R. Rahman, Shreya Ghoshal');
  assert.equal(parsed.album, 'Sillunu Oru Kaadhal');
  assert.equal(parsed.artworkMime, 'image/jpeg');
  assert.deepEqual(parsed.artworkBytes, fakeJpeg);
});

test('parseId3v1Tag parses trailing 128-byte TAG block cleanly', () => {
  const tag = new Uint8Array(128);
  const enc = new TextEncoder();
  tag.set(enc.encode('TAG'), 0);
  tag.set(enc.encode('Rowdy Baby'), 3);
  tag.set(enc.encode('Yuvan Shankar Raja'), 33);
  tag.set(enc.encode('Maari 2'), 63);

  const parsed = parseId3v1Tag(tag);
  assert.equal(parsed.title, 'Rowdy Baby');
  assert.equal(parsed.artist, 'Yuvan Shankar Raja');
  assert.equal(parsed.album, 'Maari 2');
});

test('parseFlacTag extracts STREAMINFO duration, VORBIS_COMMENT fields, and PICTURE art', () => {
  const enc = new TextEncoder();
  const vendor = enc.encode('MX');
  const c1 = enc.encode('TITLE=Hukum');
  const c2 = enc.encode('ARTIST=Anirudh Ravichander');
  const c3 = enc.encode('ALBUM=Jailer');

  // STREAMINFO (34 bytes): sampleRate = 44100, totalSamples = 44100 * 210 = 9261000
  const streamInfo = new Uint8Array(34);
  const sampleRate = 44100;
  const totalSamples = 44100 * 210;
  streamInfo[10] = (sampleRate >> 12) & 0xff;
  streamInfo[11] = (sampleRate >> 4) & 0xff;
  streamInfo[12] = ((sampleRate & 0x0f) << 4) | 0x02; // 2 channels
  // upper 4 bits of 36-bit totalSamples live in low nibble of byte 13
  streamInfo[13] = 0x10 | Math.floor(totalSamples / 0x100000000);
  const low32 = totalSamples >>> 0;
  streamInfo[14] = (low32 >>> 24) & 0xff;
  streamInfo[15] = (low32 >>> 16) & 0xff;
  streamInfo[16] = (low32 >>> 8) & 0xff;
  streamInfo[17] = low32 & 0xff;

  const vorbisLen = 4 + vendor.length + 4 + (4 + c1.length) + (4 + c2.length) + (4 + c3.length);
  const vorbis = new Uint8Array(vorbisLen);
  const dvV = new DataView(vorbis.buffer);
  let vp = 0;
  dvV.setUint32(vp, vendor.length, true);
  vp += 4;
  vorbis.set(vendor, vp);
  vp += vendor.length;
  dvV.setUint32(vp, 3, true);
  vp += 4;
  for (const c of [c1, c2, c3]) {
    dvV.setUint32(vp, c.length, true);
    vp += 4;
    vorbis.set(c, vp);
    vp += c.length;
  }

  const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const mime = enc.encode('image/png');
  const picBlock = new Uint8Array(32 + mime.length + fakePng.length);
  const dvP = new DataView(picBlock.buffer);
  dvP.setUint32(0, 3, false); // front cover
  dvP.setUint32(4, mime.length, false);
  picBlock.set(mime, 8);
  dvP.setUint32(8 + mime.length, 0, false); // desc len
  dvP.setUint32(28 + mime.length, fakePng.length, false);
  picBlock.set(fakePng, 32 + mime.length);

  const totalSize = 4 + (4 + streamInfo.length) + (4 + vorbis.length) + (4 + picBlock.length);
  const out = new Uint8Array(totalSize);
  out.set(enc.encode('fLaC'), 0);
  let p = 4;

  const writeBlock = (type: number, isLast: boolean, body: Uint8Array) => {
    out[p] = (isLast ? 0x80 : 0x00) | type;
    out[p + 1] = (body.length >> 16) & 0xff;
    out[p + 2] = (body.length >> 8) & 0xff;
    out[p + 3] = body.length & 0xff;
    out.set(body, p + 4);
    p += 4 + body.length;
  };

  writeBlock(0, false, streamInfo);
  writeBlock(4, false, vorbis);
  writeBlock(6, true, picBlock);

  const parsed = parseFlacTag(out);
  assert.equal(parsed.title, 'Hukum');
  assert.equal(parsed.artist, 'Anirudh Ravichander');
  assert.equal(parsed.album, 'Jailer');
  assert.equal(parsed.durationSec, 210);
  assert.equal(parsed.artworkMime, 'image/png');
  assert.deepEqual(parsed.artworkBytes, fakePng);
});

test('parseTrackTitleAndArtist accurately separates Song Name vs Artist Name across filename & tag styles', () => {
  assert.equal(cleanTrackField('01. Kanmani_Anbodu_(Masstamilan).mp3'), '01. Kanmani_Anbodu');

  const artistFirst = parseTrackTitleAndArtist({
    filename: '01 - Anirudh Ravichander - Hukum [320kbps] (Masstamilan.dev).mp3',
    folder: 'Jailer',
  });
  assert.equal(artistFirst.title, 'Hukum');
  assert.equal(artistFirst.artist, 'Anirudh Ravichander');

  const songFirstMultiArtist = parseTrackTitleAndArtist({
    filename: 'Naa Ready (From Leo) - Vijay, Anirudh Ravichander.mp3',
    folder: 'Tamil Hits',
  });
  assert.equal(songFirstMultiArtist.title, 'Naa Ready (From Leo)');
  assert.equal(songFirstMultiArtist.artist, 'Vijay, Anirudh Ravichander');

  const dupPrefixInTag = parseTrackTitleAndArtist({
    tagTitle: 'A.R. Rahman - New York Nagaram',
    tagArtist: 'A.R. Rahman',
    filename: 'New_York_Nagaram.flac',
  });
  assert.equal(dupPrefixInTag.title, 'New York Nagaram');
  assert.equal(dupPrefixInTag.artist, 'A.R. Rahman');

  const underscorePlain = parseTrackTitleAndArtist({
    filename: '04_Kanmani_Anbodu_Kadhalan.mp3',
    folder: 'Ilaiyaraaja',
  });
  assert.equal(underscorePlain.title, 'Kanmani Anbodu Kadhalan');
});

test('buildGeneratedTrackArtworkDataUrl returns valid encoded SVG data URL', () => {
  const url = buildGeneratedTrackArtworkDataUrl('Munbe Vaa', 'A.R. Rahman', 'track-1');
  assert.ok(url.startsWith('data:image/svg+xml;utf8,'));
  assert.ok(decodeURIComponent(url).includes('MV'));
});
