import { deriveFallbackRgbFromSeed } from './musicStage';

export interface ParsedAudioTags {
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  artworkBytes?: Uint8Array;
  artworkMime?: string;
}

export interface ExtractedAudioMetadata {
  title: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  artworkBlob?: Blob;
}

const KNOWN_ARTIST_TOKENS = [
  'a.r. rahman',
  'ar rahman',
  'rahman',
  'anirudh',
  'anirudh ravichander',
  'yuvan',
  'yuvan shankar raja',
  'ilaiyaraaja',
  'ilayaraja',
  'harris jayaraj',
  'g.v. prakash',
  'gv prakash',
  'santhosh narayanan',
  'sid sriram',
  'shreya ghoshal',
  'arijit singh',
  'chinmayi',
  's.p. balasubrahmanyam',
  'sp balasubrahmanyam',
  'spb',
  'k.s. chithra',
  'chithra',
  'vijay yesudas',
  'yesudas',
  'dhanush',
  'karthik',
  'haricharan',
  'benny dayal',
  'pradeep kumar',
  'sean roldan',
  'd. imman',
  'imman',
  'thaman',
  'devi sri prasad',
  'hiphop tamizha',
  'vidyasagar',
  'deva',
  'sushin shyam',
  'hesham abdul wahab',
  'darbuka siva',
  'nivas k prasanna',
  'vivek - mervin',
  'ghibran',
  'sam c.s.',
  'sam cs',
  'shankar mahadevan',
  'sonu nigam',
  'sunidhi chauhan',
  'pritam',
  'vishal dadlani',
  'shekhar ravjiani',
  'jonita gandhi',
  'andrea jeremiah',
  'shilpa rao',
  'mohit chauhan',
  'the weeknd',
  'taylor swift',
  'ed sheeran',
  'drake',
  'eminem',
  'coldplay',
  'imagine dragons',
  'dua lipa',
  'billie eilish',
  'post malone',
  'bruno mars',
  'justin bieber',
  'alan walker',
  'marshmello',
  'bts',
  'blackpink',
  'kendrick lamar',
  'ariana grande',
  'adele',
  'linkin park',
];

const SITE_NOISE_REGEX =
  /\s*[\[(]?\b(?:masstamilan(?:\.[a-z]+)?|isaimini(?:\.[a-z]+)?|starmusiq(?:\.[a-z]+)?|tamilanda|sensongsmp3|isongs\.info|pagalworld(?:\.[a-z]+)?|downloadming|kuttyweb|tamiltunes|320\s*kbps|192\s*kbps|128\s*kbps|256\s*kbps|vbr|cbr|official\s+(?:audio|video|lyric\s+video|music\s+video)|lyric\s+video|full\s+(?:song|audio)|mp3\s*songs?)\b[\])]?/gi;

const SONG_MODIFIER_REGEX =
  /\((?:from\s+[^)]+|remix|reprise|unplugged|acoustic|lofi|lo-fi|slowed(?:\s*\+\s*reverb)?|bgm|theme|title\s+track|sad\s+version|instrumental|karaoke|duet|male|female|live|feat\.?\s+[^)]+|ft\.?\s+[^)]+)\)/i;

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function readSynchsafe32(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    bytes[offset] +
    (bytes[offset + 1] << 8) +
    (bytes[offset + 2] << 16) +
    ((bytes[offset + 3] << 24) >>> 0)
  );
}

function readUint24BE(bytes: Uint8Array, offset: number): number {
  if (offset + 3 > bytes.length) return 0;
  return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
}

function decodeUtf8OrLatin1(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('latin1').decode(bytes);
    } catch {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
  }
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return '';
  let raw = '';
  if (encoding === 0) {
    // ISO-8859-1 (fall back to UTF-8 if valid multi-byte characters exist)
    raw = decodeUtf8OrLatin1(bytes);
  } else if (encoding === 1) {
    // UTF-16 with BOM
    if (bytes.length >= 2) {
      const b0 = bytes[0];
      const b1 = bytes[1];
      const slice = (b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)
        ? bytes.subarray(2)
        : bytes;
      const isBe = b0 === 0xfe && b1 === 0xff;
      try {
        raw = new TextDecoder(isBe ? 'utf-16be' : 'utf-16le').decode(slice);
      } catch {
        raw = decodeUtf8OrLatin1(slice);
      }
    }
  } else if (encoding === 2) {
    // UTF-16BE without BOM
    try {
      raw = new TextDecoder('utf-16be').decode(bytes);
    } catch {
      raw = decodeUtf8OrLatin1(bytes);
    }
  } else {
    // UTF-8 (encoding === 3)
    try {
      raw = new TextDecoder('utf-8').decode(bytes);
    } catch {
      raw = decodeUtf8OrLatin1(bytes);
    }
  }
  return raw.replace(/\0+$/g, '').replace(/\0+/g, ', ').trim();
}

function removeUnsync(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let j = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[j++] = bytes[i];
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i++;
    }
  }
  return out.subarray(0, j);
}

function normalizeImageMime(rawMime: string, imgBytes: Uint8Array): string {
  const lower = rawMime.trim().toLowerCase();
  if (lower === 'jpg' || lower === 'jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'png') return 'image/png';
  if (lower.startsWith('image/')) return lower;
  if (imgBytes.length >= 3 && imgBytes[0] === 0xff && imgBytes[1] === 0xd8 && imgBytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    imgBytes.length >= 4 &&
    imgBytes[0] === 0x89 &&
    imgBytes[1] === 0x50 &&
    imgBytes[2] === 0x4e &&
    imgBytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    imgBytes.length >= 12 &&
    readAscii(imgBytes, 0, 4) === 'RIFF' &&
    readAscii(imgBytes, 8, 4) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

function findNullTerminator(bytes: Uint8Array, start: number, encoding: number): number {
  const twoByte = encoding === 1 || encoding === 2;
  if (twoByte) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
    }
    return bytes.length;
  }
  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0) return i;
  }
  return bytes.length;
}

function parseApicFrame(payload: Uint8Array, isV22: boolean): { bytes: Uint8Array; mime: string; picType: number } | null {
  if (payload.length < 8) return null;
  const encoding = payload[0];
  let cursor = 1;
  let mime = '';

  if (isV22) {
    mime = readAscii(payload, cursor, 3);
    cursor += 3;
  } else {
    const mimeEnd = findNullTerminator(payload, cursor, 0);
    mime = readAscii(payload, cursor, mimeEnd - cursor);
    cursor = Math.min(payload.length, mimeEnd + 1);
  }

  if (cursor >= payload.length) return null;
  const picType = payload[cursor++];

  const descEnd = findNullTerminator(payload, cursor, encoding);
  const step = encoding === 1 || encoding === 2 ? 2 : 1;
  const imgStart = Math.min(payload.length, descEnd + step);
  if (imgStart >= payload.length) return null;

  const imgBytes = payload.subarray(imgStart);
  if (imgBytes.length < 32) return null;
  return {
    bytes: imgBytes,
    mime: normalizeImageMime(mime, imgBytes),
    picType,
  };
}

export function getId3v2TotalSize(headerBytes: Uint8Array): number {
  if (headerBytes.length < 10) return 0;
  if (headerBytes[0] !== 0x49 || headerBytes[1] !== 0x44 || headerBytes[2] !== 0x33) return 0;
  const tagSize = readSynchsafe32(headerBytes, 6);
  return 10 + tagSize;
}

export function parseId3v2Tag(bytes: Uint8Array): ParsedAudioTags {
  const result: ParsedAudioTags = {};
  if (bytes.length < 10) return result;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return result;

  const major = bytes[3];
  const flags = bytes[5];
  const globalUnsync = (flags & 0x80) !== 0;
  const tagSize = readSynchsafe32(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);

  let offset = 10;
  if ((flags & 0x40) !== 0 && major >= 3 && offset + 4 <= tagEnd) {
    const extSize = major === 4 ? readSynchsafe32(bytes, offset) : readUint32BE(bytes, offset);
    offset += major === 4 ? extSize : 4 + extSize;
  }

  let bestPicPriority = -1;

  while (offset < tagEnd) {
    if (major === 2) {
      if (offset + 6 > tagEnd) break;
      const frameId = readAscii(bytes, offset, 3);
      if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
      const frameSize = readUint24BE(bytes, offset + 3);
      offset += 6;
      if (frameSize <= 0 || offset + frameSize > tagEnd) break;
      let payload = bytes.subarray(offset, offset + frameSize);
      offset += frameSize;
      if (globalUnsync) payload = removeUnsync(payload);
      if (payload.length === 0) continue;

      if (frameId === 'TT2' && !result.title) {
        result.title = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TP1' && !result.artist) {
        result.artist = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TP2' && !result.artist) {
        result.artist = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TAL' && !result.album) {
        result.album = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'PIC') {
        const pic = parseApicFrame(payload, true);
        if (pic && (pic.picType === 3 || bestPicPriority < 0)) {
          result.artworkBytes = pic.bytes;
          result.artworkMime = pic.mime;
          bestPicPriority = pic.picType === 3 ? 2 : 1;
        }
      }
    } else {
      if (offset + 10 > tagEnd) break;
      const frameId = readAscii(bytes, offset, 4);
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      const frameSize =
        major === 4 ? readSynchsafe32(bytes, offset + 4) : readUint32BE(bytes, offset + 4);
      const frameFlags = (bytes[offset + 8] << 8) | bytes[offset + 9];
      offset += 10;
      if (frameSize <= 0 || offset + frameSize > tagEnd) break;

      let payload = bytes.subarray(offset, offset + frameSize);
      offset += frameSize;
      const frameUnsync = globalUnsync || (major === 4 && (frameFlags & 0x0002) !== 0);
      const hasDataLen = major === 4 && (frameFlags & 0x0001) !== 0;
      if (frameUnsync) payload = removeUnsync(payload);
      if (hasDataLen && payload.length > 4) payload = payload.subarray(4);
      if (payload.length === 0) continue;

      if (frameId === 'TIT2' && !result.title) {
        result.title = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'TPE1') {
        const val = decodeId3Text(payload.subarray(1), payload[0]);
        if (val) result.artist = val;
      } else if (frameId === 'TPE2' && !result.artist) {
        const val = decodeId3Text(payload.subarray(1), payload[0]);
        if (val) result.artist = val;
      } else if (frameId === 'TALB' && !result.album) {
        result.album = decodeId3Text(payload.subarray(1), payload[0]);
      } else if (frameId === 'APIC') {
        const pic = parseApicFrame(payload, false);
        if (pic && (pic.picType === 3 || bestPicPriority < 0)) {
          result.artworkBytes = pic.bytes;
          result.artworkMime = pic.mime;
          bestPicPriority = pic.picType === 3 ? 2 : 1;
        }
      }
    }
  }

  return result;
}

export function parseId3v1Tag(tail128: Uint8Array): ParsedAudioTags {
  if (tail128.length < 128) return {};
  if (readAscii(tail128, 0, 3) !== 'TAG') return {};
  const cleanField = (start: number, len: number) =>
    decodeUtf8OrLatin1(tail128.subarray(start, start + len))
      .replace(/\0.*$/g, '')
      .trim() || undefined;
  return {
    title: cleanField(3, 30),
    artist: cleanField(33, 30),
    album: cleanField(63, 30),
  };
}

function parseFlacPictureBlock(block: Uint8Array): { bytes: Uint8Array; mime: string; picType: number } | null {
  if (block.length < 32) return null;
  let pos = 0;
  const picType = readUint32BE(block, pos);
  pos += 4;
  const mimeLen = readUint32BE(block, pos);
  pos += 4;
  if (pos + mimeLen + 4 > block.length) return null;
  const mime = readAscii(block, pos, mimeLen);
  pos += mimeLen;
  const descLen = readUint32BE(block, pos);
  pos += 4 + descLen + 16; // skip description + width/height/depth/colors
  if (pos + 4 > block.length) return null;
  const dataLen = readUint32BE(block, pos);
  pos += 4;
  if (dataLen <= 0 || pos + dataLen > block.length) return null;
  const imgBytes = block.subarray(pos, pos + dataLen);
  return {
    bytes: imgBytes,
    mime: normalizeImageMime(mime, imgBytes),
    picType,
  };
}

function applyVorbisCommentPairs(
  block: Uint8Array,
  target: ParsedAudioTags
): void {
  if (block.length < 8) return;
  let pos = 0;
  const vendorLen = readUint32LE(block, pos);
  pos += 4 + vendorLen;
  if (pos + 4 > block.length) return;
  const count = readUint32LE(block, pos);
  pos += 4;
  const artists: string[] = [];

  for (let i = 0; i < count && pos + 4 <= block.length; i++) {
    const len = readUint32LE(block, pos);
    pos += 4;
    if (len <= 0 || pos + len > block.length) break;
    const entry = new TextDecoder('utf-8').decode(block.subarray(pos, pos + len));
    pos += len;
    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx).trim().toUpperCase();
    const val = entry.slice(eqIdx + 1).trim();
    if (!val) continue;

    if (key === 'TITLE' && !target.title) {
      target.title = val;
    } else if (key === 'ARTIST') {
      artists.push(val);
    } else if (key === 'ALBUMARTIST' && artists.length === 0 && !target.artist) {
      target.artist = val;
    } else if (key === 'ALBUM' && !target.album) {
      target.album = val;
    } else if (key === 'METADATA_BLOCK_PICTURE' && !target.artworkBytes) {
      try {
        const bin = atob(val);
        const picBytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) picBytes[k] = bin.charCodeAt(k);
        const pic = parseFlacPictureBlock(picBytes);
        if (pic) {
          target.artworkBytes = pic.bytes;
          target.artworkMime = pic.mime;
        }
      } catch {
        // Ignore invalid base64 picture
      }
    }
  }

  if (artists.length > 0) {
    target.artist = Array.from(new Set(artists)).join(', ');
  }
}

export function parseFlacTag(bytes: Uint8Array): ParsedAudioTags {
  const result: ParsedAudioTags = {};
  if (bytes.length < 8 || readAscii(bytes, 0, 4) !== 'fLaC') return result;

  let offset = 4;
  let bestPicPriority = -1;

  while (offset + 4 <= bytes.length) {
    const header = bytes[offset];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLen = readUint24BE(bytes, offset + 1);
    offset += 4;
    if (offset + blockLen > bytes.length) break;
    const block = bytes.subarray(offset, offset + blockLen);
    offset += blockLen;

    if (blockType === 0 && block.length >= 18) {
      // STREAMINFO sampleRate (20 bits at byte 10..12) + totalSamples (36 bits at byte 13..17)
      const sampleRate =
        (block[10] << 12) | (block[11] << 4) | ((block[12] & 0xf0) >>> 4);
      const totalSamplesHigh = block[13] & 0x0f;
      const totalSamplesLow = readUint32BE(block, 14);
      const totalSamples = totalSamplesHigh * 4294967296 + totalSamplesLow;
      if (sampleRate > 0 && totalSamples > 0) {
        result.durationSec = Math.max(1, Math.round(totalSamples / sampleRate));
      }
    } else if (blockType === 4) {
      applyVorbisCommentPairs(block, result);
    } else if (blockType === 6) {
      const pic = parseFlacPictureBlock(block);
      if (pic && (pic.picType === 3 || bestPicPriority < 0)) {
        result.artworkBytes = pic.bytes;
        result.artworkMime = pic.mime;
        bestPicPriority = pic.picType === 3 ? 2 : 1;
      }
    }

    if (isLast) break;
  }

  return result;
}

export function parseOggTag(bytes: Uint8Array): ParsedAudioTags {
  const result: ParsedAudioTags = {};
  if (bytes.length < 32 || readAscii(bytes, 0, 4) !== 'OggS') return result;
  const decoder = new TextDecoder('utf-8');

  // Locate Vorbis comment header ("\x03vorbis") or OpusTags ("OpusTags")
  for (let i = 0; i < Math.min(bytes.length - 16, 128 * 1024); i++) {
    if (
      bytes[i] === 0x03 &&
      bytes[i + 1] === 0x76 &&
      bytes[i + 2] === 0x6f &&
      bytes[i + 3] === 0x72 &&
      bytes[i + 4] === 0x62 &&
      bytes[i + 5] === 0x69 &&
      bytes[i + 6] === 0x73
    ) {
      applyVorbisCommentPairs(bytes.subarray(i + 7), result);
      break;
    }
    if (
      bytes[i] === 0x4f &&
      bytes[i + 1] === 0x70 &&
      bytes[i + 2] === 0x75 &&
      bytes[i + 3] === 0x73 &&
      bytes[i + 4] === 0x54 &&
      bytes[i + 5] === 0x61 &&
      bytes[i + 6] === 0x67 &&
      bytes[i + 7] === 0x73
    ) {
      applyVorbisCommentPairs(bytes.subarray(i + 8), result);
      break;
    }
  }
  void decoder;
  return result;
}

export function parseMp4Tag(bytes: Uint8Array): ParsedAudioTags {
  const result: ParsedAudioTags = {};
  if (bytes.length < 16 || readAscii(bytes, 4, 4) !== 'ftyp') return result;

  const walkBoxes = (start: number, end: number, depth = 0) => {
    if (depth > 8) return;
    let pos = start;
    while (pos + 8 <= end) {
      let size = readUint32BE(bytes, pos);
      const name = readAscii(bytes, pos + 4, 4);
      let headerLen = 8;
      if (size === 1 && pos + 16 <= end) {
        const hi = readUint32BE(bytes, pos + 8);
        const lo = readUint32BE(bytes, pos + 12);
        size = hi * 4294967296 + lo;
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerLen || pos + size > end) break;
      const boxStart = pos + headerLen;
      const boxEnd = pos + size;

      if (name === 'mvhd' && boxStart + 20 <= boxEnd) {
        const version = bytes[boxStart];
        if (version === 0 && boxStart + 20 <= boxEnd) {
          const timescale = readUint32BE(bytes, boxStart + 12);
          const dur = readUint32BE(bytes, boxStart + 16);
          if (timescale > 0 && dur > 0) {
            result.durationSec = Math.max(1, Math.round(dur / timescale));
          }
        }
      } else if (name === 'moov' || name === 'udta' || name === 'ilst') {
        walkBoxes(boxStart, boxEnd, depth + 1);
      } else if (name === 'meta') {
        // meta box has 4-byte version/flags before children
        walkBoxes(boxStart + 4, boxEnd, depth + 1);
      } else if (
        name === '\xa9nam' ||
        name === '\xa9ART' ||
        name === 'aART' ||
        name === '\xa9alb' ||
        name === 'covr'
      ) {
        // Find child 'data' atom inside tag box
        let inner = boxStart;
        while (inner + 16 <= boxEnd) {
          const dSize = readUint32BE(bytes, inner);
          const dName = readAscii(bytes, inner + 4, 4);
          if (dSize < 16 || inner + dSize > boxEnd) break;
          if (dName === 'data') {
            const typeIndicator = readUint32BE(bytes, inner + 8);
            const payload = bytes.subarray(inner + 16, inner + dSize);
            if (name === '\xa9nam' && !result.title) {
              result.title = new TextDecoder('utf-8').decode(payload).trim();
            } else if (name === '\xa9ART') {
              const val = new TextDecoder('utf-8').decode(payload).trim();
              if (val) result.artist = val;
            } else if (name === 'aART' && !result.artist) {
              const val = new TextDecoder('utf-8').decode(payload).trim();
              if (val) result.artist = val;
            } else if (name === '\xa9alb' && !result.album) {
              result.album = new TextDecoder('utf-8').decode(payload).trim();
            } else if (name === 'covr' && !result.artworkBytes && payload.length > 32) {
              const mime =
                typeIndicator === 14
                  ? 'image/png'
                  : normalizeImageMime('', payload);
              result.artworkBytes = payload;
              result.artworkMime = mime;
            }
          }
          inner += dSize;
        }
      }

      pos = boxEnd;
    }
  };

  walkBoxes(0, bytes.length);
  return result;
}

export function cleanTrackField(raw: string): string {
  return raw
    .replace(/\.(mp3|flac|wav|m4a|m4b|aac|ogg|oga|opus|wma|aiff|aif|alac|ape|wv|mka|ac3|eac3|dts)$/i, '')
    .replace(SITE_NOISE_REGEX, ' ')
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s*\[\s*\]\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—_.,:;]+|[\s\-–—_.,:;]+$/g, '')
    .trim();
}

function normalizeForCompare(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function scoreArtistLikelihood(segment: string, folderName?: string): number {
  const lower = segment.toLowerCase().trim();
  if (!lower) return -10;

  let score = 0;

  if (SONG_MODIFIER_REGEX.test(segment)) {
    score -= 6;
  }
  if (/\bfrom\s+['"]?[a-z0-9]/i.test(segment)) {
    score -= 5;
  }

  for (const known of KNOWN_ARTIST_TOKENS) {
    if (lower === known) {
      score += 8;
      break;
    }
    if (lower.includes(known)) {
      score += 5;
      break;
    }
  }

  // Comma-separated names or "&" / "feat." outside parens strongly indicate artist credits
  if (/,\s*[a-z]/i.test(segment)) score += 4;
  if (/\s+(?:&|feat\.?|ft\.?|featuring)\s+/i.test(segment) && !/\([^)]*(?:feat\.|ft\.)/i.test(segment)) {
    score += 3;
  }

  if (folderName) {
    const cleanFolder = normalizeForCompare(folderName);
    const cleanSeg = normalizeForCompare(segment);
    if (cleanFolder && cleanSeg && (cleanFolder === cleanSeg || cleanFolder.includes(cleanSeg))) {
      score += 4;
    }
  }

  if (/^(?:dj|mc|dr\.?)\s+/i.test(segment)) score += 3;

  return score;
}

/**
 * Resolves clean Song Title and Artist Name from embedded tags + filename/folder heuristics.
 */
export function parseTrackTitleAndArtist(input: {
  tagTitle?: string;
  tagArtist?: string;
  tagAlbum?: string;
  filename: string;
  folder?: string;
}): {
  title: string;
  artist?: string;
  album?: string;
} {
  const cleanAlbum = input.tagAlbum ? cleanTrackField(input.tagAlbum) : undefined;
  let tagTitle = input.tagTitle ? cleanTrackField(input.tagTitle) : '';
  let tagArtist = input.tagArtist ? cleanTrackField(input.tagArtist) : '';

  // Clean filename fallback (strip extension, underscores, leading track numbers like "01 - " or "02.")
  let baseName = input.filename.replace(/\.[^/.]+$/, '').trim();
  if (!/\s/.test(baseName) && /_/.test(baseName)) {
    baseName = baseName.replace(/_/g, ' ');
  } else {
    baseName = baseName.replace(/_-_/g, ' - ').replace(/_/g, ' ');
  }
  baseName = baseName
    .replace(/^(?:track\s*)?(?:\[\s*\d{1,3}\s*\]|\(\s*\d{1,3}\s*\)|\d{1,3})\s*(?:[-–—.]\s*|\s+(?=[a-zA-Z]))/i, '')
    .trim();
  const cleanFilenameBase = cleanTrackField(baseName);

  // If tagTitle already has both "Artist - Song" and matches tagArtist, strip duplicate artist prefix
  if (tagTitle && tagArtist) {
    const dashParts = tagTitle.split(/\s+[—–-]\s+/).map((p) => cleanTrackField(p)).filter(Boolean);
    if (dashParts.length === 2) {
      const normArtist = normalizeForCompare(tagArtist);
      const normLeft = normalizeForCompare(dashParts[0]);
      const normRight = normalizeForCompare(dashParts[1]);
      if (normLeft && (normLeft === normArtist || normArtist.includes(normLeft))) {
        tagTitle = dashParts[1];
      } else if (normRight && (normRight === normArtist || normArtist.includes(normRight))) {
        tagTitle = dashParts[0];
      }
    }
    return {
      title: tagTitle || cleanFilenameBase || 'Untitled Track',
      artist: tagArtist,
      album: cleanAlbum || undefined,
    };
  }

  const candidate = tagTitle || cleanFilenameBase;

  // Handle "Song Name [Artist Name]" or "Song Name (by Artist Name)"
  const byMatch = candidate.match(/^(.+?)\s+\bby\s+([^()[\]]+)$/i);
  if (byMatch && byMatch[1].trim() && byMatch[2].trim()) {
    return {
      title: cleanTrackField(byMatch[1]),
      artist: tagArtist || cleanTrackField(byMatch[2]),
      album: cleanAlbum || undefined,
    };
  }

  const bracketArtistMatch = candidate.match(/^(.+?)\s*\[([^\]]+)\]$/);
  if (bracketArtistMatch && bracketArtistMatch[1].trim() && bracketArtistMatch[2].trim()) {
    const inside = cleanTrackField(bracketArtistMatch[2]);
    if (inside && !/^\d+$/.test(inside) && !/kbps|flac|mp3|audio|hq|hd/i.test(inside)) {
      return {
        title: cleanTrackField(bracketArtistMatch[1]),
        artist: tagArtist || inside,
        album: cleanAlbum || undefined,
      };
    }
  }

  // Split by dash separators ("A - B", "A — B", "A – B")
  const parts = candidate
    .split(/\s+(?:—|–|-)\s+/)
    .map((p) => cleanTrackField(p))
    .filter(Boolean);

  if (parts.length === 2) {
    const [left, right] = parts;
    const leftScore = scoreArtistLikelihood(left, input.folder);
    const rightScore = scoreArtistLikelihood(right, input.folder);

    // If right side clearly looks like Artist (e.g. "Naa Ready - Vijay, Anirudh" or "Hukum - Anirudh Ravichander")
    if (rightScore > leftScore) {
      return {
        title: left,
        artist: tagArtist || right,
        album: cleanAlbum || undefined,
      };
    }
    // If left side clearly looks like Artist (e.g. "Anirudh Ravichander - Hukum" or "A.R. Rahman - Munbe Vaa")
    if (leftScore > rightScore) {
      return {
        title: right,
        artist: tagArtist || left,
        album: cleanAlbum || undefined,
      };
    }

    // Tie-breaker: standard "Artist - Title" convention when left is concise (<= 3 words) and has no song modifiers
    const leftWords = left.split(/\s+/).length;
    const rightWords = right.split(/\s+/).length;
    if (leftWords <= 3 && !SONG_MODIFIER_REGEX.test(left)) {
      return {
        title: right,
        artist: tagArtist || left,
        album: cleanAlbum || undefined,
      };
    }
    if (rightWords <= 3 && !SONG_MODIFIER_REGEX.test(right)) {
      return {
        title: left,
        artist: tagArtist || right,
        album: cleanAlbum || undefined,
      };
    }

    return {
      title: right,
      artist: tagArtist || left,
      album: cleanAlbum || undefined,
    };
  }

  if (parts.length >= 3) {
    // e.g. "Movie - Song - Artist" or "Artist - Song - Remix"
    const scored = parts.map((seg, index) => ({
      seg,
      index,
      score: scoreArtistLikelihood(seg, input.folder),
    }));
    const bestArtist = [...scored].sort((a, b) => b.score - a.score)[0];
    if (bestArtist && bestArtist.score >= 3) {
      const remaining = parts.filter((_, idx) => idx !== bestArtist.index);
      return {
        title: remaining.join(' — '),
        artist: tagArtist || bestArtist.seg,
        album: cleanAlbum || undefined,
      };
    }
    return {
      title: parts.slice(1).join(' — '),
      artist: tagArtist || parts[0],
      album: cleanAlbum || undefined,
    };
  }

  return {
    title: candidate || cleanFilenameBase || 'Untitled Track',
    artist: tagArtist || undefined,
    album: cleanAlbum || undefined,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds a compact, high-craft studio vinyl/cover SVG artwork data URL for audio tracks
 * that lack embedded APIC/covr art so every song always displays a crisp album thumbnail.
 */
export function buildGeneratedTrackArtworkDataUrl(
  title: string,
  artist?: string,
  seed?: string
): string {
  const rgb = deriveFallbackRgbFromSeed(seed || artist || title || 'mx-audio');
  const darkR = Math.max(12, Math.round(rgb.r * 0.34));
  const darkG = Math.max(16, Math.round(rgb.g * 0.34));
  const darkB = Math.max(22, Math.round(rgb.b * 0.38));
  const lightR = Math.min(245, Math.round(rgb.r * 1.28 + 26));
  const lightG = Math.min(245, Math.round(rgb.g * 1.28 + 26));
  const lightB = Math.min(245, Math.round(rgb.b * 1.28 + 26));

  const cleanSource = (title || artist || 'MX').trim();
  const words = cleanSource.split(/\s+/).filter(Boolean);
  const monogram =
    words.length >= 2
      ? `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase()
      : cleanSource.slice(0, 2).toUpperCase() || 'MX';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="rgb(${lightR},${lightG},${lightB})"/><stop offset="55%" stop-color="rgb(${rgb.r},${rgb.g},${rgb.b})"/><stop offset="100%" stop-color="rgb(${darkR},${darkG},${darkB})"/></linearGradient><radialGradient id="s" cx="35%" cy="25%" r="70%"><stop offset="0%" stop-color="rgba(255,255,255,0.32)"/><stop offset="100%" stop-color="rgba(0,0,0,0.45)"/></radialGradient></defs><rect width="240" height="240" fill="url(#g)"/><rect width="240" height="240" fill="url(#s)"/><circle cx="120" cy="120" r="82" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/><circle cx="120" cy="120" r="64" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/><circle cx="120" cy="120" r="46" fill="rgba(8,10,16,0.42)" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/><text x="120" y="131" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="34" font-weight="800" letter-spacing="1" fill="rgba(255,255,255,0.94)">${escapeXml(monogram)}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export async function compressArtworkBlob(rawBlob: Blob): Promise<Blob> {
  if (rawBlob.size <= 45 * 1024 || typeof document === 'undefined') {
    return rawBlob;
  }
  try {
    const imgUrl = URL.createObjectURL(rawBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load error'));
        el.src = imgUrl;
      });
      const maxDim = 360;
      const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return rawBlob;
      ctx.drawImage(img, 0, 0, w, h);
      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
      );
      return compressed && compressed.size < rawBlob.size ? compressed : rawBlob;
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  } catch {
    return rawBlob;
  }
}

export async function extractAudioMetadataFromFile(
  file: File,
  folderName?: string
): Promise<ExtractedAudioMetadata> {
  let parsed: ParsedAudioTags = {};
  try {
    const headLen = Math.min(file.size, 512 * 1024);
    const headBuf = new Uint8Array(await file.slice(0, headLen).arrayBuffer());

    if (headBuf.length >= 10 && readAscii(headBuf, 0, 3) === 'ID3') {
      const totalTagSize = getId3v2TotalSize(headBuf);
      const id3Bytes =
        totalTagSize > headBuf.length && totalTagSize <= 8 * 1024 * 1024
          ? new Uint8Array(await file.slice(0, Math.min(file.size, totalTagSize)).arrayBuffer())
          : headBuf;
      parsed = parseId3v2Tag(id3Bytes);
      if ((!parsed.title || !parsed.artist) && file.size >= 128) {
        const tailBuf = new Uint8Array(
          await file.slice(file.size - 128, file.size).arrayBuffer()
        );
        const v1 = parseId3v1Tag(tailBuf);
        parsed = {
          ...v1,
          ...parsed,
          title: parsed.title || v1.title,
          artist: parsed.artist || v1.artist,
          album: parsed.album || v1.album,
        };
      }
    } else if (headBuf.length >= 8 && readAscii(headBuf, 0, 4) === 'fLaC') {
      const flacLimit = Math.min(file.size, 4 * 1024 * 1024);
      const flacBytes =
        flacLimit > headBuf.length
          ? new Uint8Array(await file.slice(0, flacLimit).arrayBuffer())
          : headBuf;
      parsed = parseFlacTag(flacBytes);
      if (!parsed.artworkBytes && headBuf.length >= 512) {
        parsed = parseFlacTag(headBuf);
      }
    } else if (headBuf.length >= 16 && readAscii(headBuf, 4, 4) === 'ftyp') {
      const mp4Limit = Math.min(file.size, 2 * 1024 * 1024);
      const mp4Bytes =
        mp4Limit > headBuf.length
          ? new Uint8Array(await file.slice(0, mp4Limit).arrayBuffer())
          : headBuf;
      parsed = parseMp4Tag(mp4Bytes);
    } else if (headBuf.length >= 32 && readAscii(headBuf, 0, 4) === 'OggS') {
      parsed = parseOggTag(headBuf);
    } else if (file.size >= 128) {
      const tailBuf = new Uint8Array(
        await file.slice(file.size - 128, file.size).arrayBuffer()
      );
      parsed = parseId3v1Tag(tailBuf);
    }
  } catch {
    // Fall back gracefully to filename parsing
  }

  const resolved = parseTrackTitleAndArtist({
    tagTitle: parsed.title,
    tagArtist: parsed.artist,
    tagAlbum: parsed.album,
    filename: file.name,
    folder: folderName,
  });

  let artworkBlob: Blob | undefined;
  if (parsed.artworkBytes && parsed.artworkBytes.length > 32) {
    const rawCopy = new Uint8Array(parsed.artworkBytes.length);
    rawCopy.set(parsed.artworkBytes);
    const rawBlob = new Blob([rawCopy.buffer], {
      type: parsed.artworkMime || 'image/jpeg',
    });
    artworkBlob = await compressArtworkBlob(rawBlob);
  }

  return {
    title: resolved.title,
    artist: resolved.artist,
    album: resolved.album,
    durationSec: parsed.durationSec,
    artworkBlob,
  };
}
