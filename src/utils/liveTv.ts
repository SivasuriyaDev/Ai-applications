import type { MediaItem } from '../types/media';
import { isSafeExternalHttpUrl } from './videoExtractor.ts';

export interface LiveTvSourcePreset {
  id: string;
  label: string;
  description: string;
  url: string;
}

export const LIVE_TV_PRESET_MULTI_FHD_URL = 'preset://tamil-multi-fhd';
export const LIVE_TV_PRESET_FHD_ONLY_URL = 'preset://tamil-full-hd';
export const LIVE_TV_PRESET_REGIONAL_URL = 'preset://tamil-regional-cable';

export const LIVE_TV_SOURCE_PRESETS: LiveTvSourcePreset[] = [
  {
    id: 'tamil-multi-fhd',
    label: 'All Tamil + Full HD (Multi-Source)',
    description:
      'Aggregated Tamil Live TV from Sun Network, Zee Network, iptv-org, PiShow, TangoTV, YuppTV, Samsung TV Plus & Regional HD feeds',
    url: LIVE_TV_PRESET_MULTI_FHD_URL,
  },
  {
    id: 'tamil-full-hd',
    label: 'Full HD & HD Only (1080p / 720p)',
    description: 'High-bitrate 1080p Full HD, 4K & 720p HD Tamil live streams prioritized first',
    url: LIVE_TV_PRESET_FHD_ONLY_URL,
  },
  {
    id: 'iptv-org-tamil',
    label: 'iptv-org Tamil (GitHub)',
    description: 'Open-source community Tamil live TV channels from iptv-org/iptv',
    url: 'https://iptv-org.github.io/iptv/languages/tam.m3u',
  },
  {
    id: 'tamil-regional-cable',
    label: 'Tamil Local Cable & OTT',
    description: 'Madurai, Nellai, Chennai & South Tamil regional cable + OTT live feeds',
    url: LIVE_TV_PRESET_REGIONAL_URL,
  },
];

export const DEFAULT_TAMIL_IPTV_SOURCE: LiveTvSourcePreset = LIVE_TV_SOURCE_PRESETS[0];

export interface LiveTvClearKey {
  kid: string;
  key: string;
}

export interface LiveTvChannel {
  id: string;
  name: string;
  streamUrl: string;
  logoUrl?: string;
  group: string;
  quality?: string;
  language: string;
  referer?: string;
  userAgent?: string;
  clearKey?: LiveTvClearKey;
  sourceLabel?: string;
  format: 'hls' | 'dash' | 'stream';
  tvgId?: string;
}

const KNOWN_DEAD_LIVE_TV_HOSTS = new Set([
  'rtmphub.in',
  'srvvii.nellaiiptv.com',
  'ipcloud.live',
]);

function isKnownDeadStreamUrl(streamUrl: string): boolean {
  try {
    const parsed = new URL(streamUrl);
    const host = parsed.hostname.toLowerCase();
    if (KNOWN_DEAD_LIVE_TV_HOSTS.has(host) || host.endsWith('.proxy.nellaiiptv.com')) {
      return true;
    }
    const hdnts = parsed.searchParams.get('hdnts') || '';
    const expMatch = hdnts.match(/(?:^|~)exp=(\d+)/i);
    if (expMatch) {
      const expSec = Number(expMatch[1]);
      if (Number.isFinite(expSec) && expSec > 1_000_000_000 && expSec < Date.now() / 1000) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

export function findExtInfTitleCommaIndex(metaLine: string): number {
  let inDoubleQuotes = false;
  for (let i = 0; i < metaLine.length; i++) {
    const ch = metaLine[i];
    if (ch === '"' && metaLine[i - 1] !== '\\') {
      inDoubleQuotes = !inDoubleQuotes;
    } else if (ch === ',' && !inDoubleQuotes) {
      return i;
    }
  }
  return metaLine.lastIndexOf(',');
}

function parseExtInfAttributes(metaLine: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(metaLine)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }
  return attrs;
}

function cleanRawChannelTitle(rawName: string): string {
  return rawName
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\((?:2160p|1080p|720p|576p|480p|396p|360p|240p|Geo-blocked|Not 24\/7|Fastway)\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function extractDisplayTitleAndQuality(rawName: string): { name: string; quality?: string } {
  const qualityMatch = rawName.match(/\b(2160p|1080p|720p|576p|480p|396p|360p|240p|4K|UHD|FHD|HD|SD)\b/i);
  const cleaned = cleanRawChannelTitle(rawName);
  let quality = qualityMatch ? qualityMatch[1].toUpperCase() : undefined;
  if (quality === '1080P') quality = '1080p';
  else if (quality === '2160P') quality = '2160p';
  else if (quality === '720P') quality = '720p';
  else if (quality === '576P') quality = '576p';
  else if (quality === '480P') quality = '480p';
  else if (quality === '396P') quality = '396p';
  else if (quality === '360P') quality = '360p';
  else if (quality === '240P') quality = '240p';
  else if (!quality && /\bHD\b/i.test(cleaned)) quality = 'HD';
  else if (!quality && /\bFHD\b/i.test(cleaned)) quality = '1080p';

  return {
    name: cleaned || rawName.trim() || 'Tamil Channel',
    quality,
  };
}

function normalizeGroupTitle(rawGroup?: string): string {
  if (!rawGroup || !rawGroup.trim()) return 'General';
  const primary = rawGroup
    .split(/[;,]/)
    .map((g) => g.trim())
    .find(Boolean);
  if (!primary) return 'General';
  if (/undefined/i.test(primary)) return 'General';
  const stripped = primary.replace(/^tamil\s+/i, '').trim();
  if (/^religious$/i.test(stripped)) return 'Devotional';
  if (/^radio$/i.test(stripped)) return 'Music';
  if (/^local$/i.test(stripped)) return 'Entertainment';
  return stripped || primary;
}

export function inferChannelGroup(name: string, existingGroup = 'General'): string {
  const normalized = normalizeGroupTitle(existingGroup);
  if (normalized !== 'General') return normalized;
  const lower = name.toLowerCase();
  if (
    /\b(news|seithigal|thanthi|puthiya\s*thalaimurai|polimer\s*news|malai\s*murasu|sathiyam|news18|news\s*7|news\s*tamil|sahana\s*news|lotus\s*news|velicham|tamil\s*janam|madhimugam)\b/i.test(
      lower
    )
  ) {
    return 'News';
  }
  if (/\b(music|musix|isai|songs|melody|7s|aaryaa|tunes|murasu|jaya\s*max|isaioli)\b/i.test(lower)) {
    return 'Music';
  }
  if (/\b(movie|movies|cinema|thirai|ktv|j\s*movie|megamax|nh\s*tamil\s*gold|takkar)\b/i.test(lower)) {
    return 'Movies';
  }
  if (/\b(chutti|chithiram|kids|cartoon|pogo)\b/i.test(lower)) {
    return 'Kids';
  }
  if (/\b(comedy|sirippoli|adithya)\b/i.test(lower)) {
    return 'Comedy';
  }
  if (
    /\b(angel|aastha|sankara|hosanna|bhakti|bakthi|devotional|sivan|svbc|subin|mahimai|hebron|verbum|ratchagar|joshua|grace|dharsan|mta\d|kirubai)\b/i.test(
      lower
    )
  ) {
    return 'Devotional';
  }
  if (/\b(sports|dd\s*sports)\b/i.test(lower)) {
    return 'Sports';
  }
  if (/\b(discovery|history|travelxp|infotainment)\b/i.test(lower)) {
    return 'Infotainment';
  }
  return 'Entertainment';
}

export function sanitizeM3uHeaderValue(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.replace(/[\r\n]+/g, ' ').trim().replace(/^["']|["']$/g, '').trim();
  while (/^#?EXTVLCOPT:http-(?:user-agent|referrer)=/i.test(cleaned)) {
    cleaned = cleaned
      .replace(/^#?EXTVLCOPT:http-(?:user-agent|referrer)=/i, '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim();
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function detectStreamFormat(url: string): 'hls' | 'dash' | 'stream' {
  const fullLower = url.toLowerCase();
  const pathLower = fullLower.split('?')[0];
  if (
    pathLower.endsWith('.m3u8') ||
    pathLower.includes('.m3u8') ||
    pathLower.endsWith('.m3u') ||
    /format=m3u8/i.test(fullLower)
  ) {
    return 'hls';
  }
  if (
    pathLower.endsWith('.mpd') ||
    pathLower.includes('manifest.mpd') ||
    /format=mpd/i.test(fullLower)
  ) {
    return 'dash';
  }
  return 'stream';
}

function hashChannelId(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `livetv-${(hash >>> 0).toString(36)}`;
}

function parseClearKeyPair(rawVal: string): LiveTvClearKey | undefined {
  const cleaned = rawVal.trim();
  const pipeIdx = cleaned.indexOf('|');
  const pairPart = pipeIdx >= 0 ? cleaned.slice(pipeIdx + 1).trim() : cleaned;
  const colonIdx = pairPart.indexOf(':');
  if (colonIdx <= 0) return undefined;
  const kid = pairPart.slice(0, colonIdx).trim();
  const key = pairPart.slice(colonIdx + 1).trim();
  if (!/^[a-fA-F0-9]{16,64}$/.test(kid) || !/^[a-fA-F0-9]{16,64}$/.test(key)) {
    return undefined;
  }
  return { kid: kid.toLowerCase(), key: key.toLowerCase() };
}

export function hexToBase64Url(hex: string): string {
  const clean = hex.replace(/[^a-fA-F0-9]/g, '');
  let binary = '';
  for (let i = 0; i + 1 < clean.length; i += 2) {
    binary += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(binary, 'binary').toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function qualityRank(quality?: string): number {
  if (!quality) return 50;
  const q = quality.toLowerCase();
  if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) return 500;
  if (q.includes('1080') || q.includes('fhd') || q.includes('full hd')) return 400;
  if (q.includes('720')) return 300;
  if (q === 'hd') return 280;
  if (q.includes('abr') || q.includes('adaptive')) return 240;
  if (q.includes('576')) return 200;
  if (q.includes('480')) return 150;
  if (q.includes('396') || q.includes('360') || q.includes('240') || q === 'sd') return 100;
  return 50;
}

export function isFullHdQuality(quality?: string): boolean {
  return qualityRank(quality) >= 400;
}

export function isHdOrBetterQuality(quality?: string): boolean {
  return qualityRank(quality) >= 280;
}

export function isSunNetworkChannel(name: string): boolean {
  return /\b(sun\s*(?:tv|music|news|life|nxt|direct)|ktv|adithya|chutti)\b/i.test(name);
}

export function isZeeNetworkChannel(name: string): boolean {
  return /\b(zee\s*(?:tamil|tamizh|thirai))\b/i.test(name);
}

export const BUILT_IN_SUN_ZEE_CHANNELS: LiveTvChannel[] = [
  // Sun Network Flagship Feeds
  {
    id: 'livetv-sun-tv-hd',
    name: 'Sun TV HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_TV_HD.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/SunTV/SunTV-HDR10-IN-index.m3u8',
    format: 'hls',
    tvgId: 'SunTV.in@HD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-sun-music-hd',
    name: 'Sun Music HD',
    group: 'Music',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_Music_HD.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/SunMusic/SunMusic-HDR10-IN-index.m3u8',
    format: 'hls',
    tvgId: 'SunMusic.in@HD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-ktv-hd',
    name: 'KTV HD',
    group: 'Movies',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/KTV_HD.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/KTV/KTV-HDR10-IN-index.m3u8',
    format: 'hls',
    tvgId: 'KTV.in@HD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-sun-news',
    name: 'Sun News',
    group: 'News',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_News.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/SunNews/SunNews-HDR10-IN-index.m3u8',
    format: 'hls',
    tvgId: 'SunNews.in@SD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-adithya-tv',
    name: 'Adithya TV',
    group: 'Comedy',
    quality: 'HD',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Adithya_TV.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/AdithyaTV/AdithyaTV-IN-index.m3u8',
    format: 'hls',
    tvgId: 'AdithyaTV.in@SD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-sun-life',
    name: 'Sun Life',
    group: 'Entertainment',
    quality: 'HD',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_Life.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/SunLife/SunLife-IN-index.m3u8',
    format: 'hls',
    tvgId: 'SunLife.in@SD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-chutti-tv',
    name: 'Chutti TV',
    group: 'Kids',
    quality: 'HD',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Chutti_TV.png',
    streamUrl: 'https://d2px1d6ssc60fw.cloudfront.net/ChuttiTV/ChuttiTV-IN-index.m3u8',
    format: 'hls',
    tvgId: 'ChuttiTV.in@SD',
    sourceLabel: 'Sun Network (CDN 1)',
    referer: 'https://www.sunnxt.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  // Zee Network Flagship Feeds
  {
    id: 'livetv-zee-tamil-hd',
    name: 'Zee Tamil HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/ZeeTamilHD.png',
    streamUrl: 'https://z5ams.akamaized.net/out/v1/d6f47c41936a41ac958254ab9cfc2d2f/index.m3u8',
    format: 'hls',
    tvgId: 'ZeeTamil.in@HD',
    sourceLabel: 'Zee Network (Akamai)',
    referer: 'https://www.zee5.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-zee-thirai-hd',
    name: 'Zee Thirai HD',
    group: 'Movies',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/ZeeThiraiHD.png',
    streamUrl: 'https://z5ams.akamaized.net/out/v1/9a45610bcde84379a5e1feabcfd3e421/index.m3u8',
    format: 'hls',
    tvgId: 'ZeeThirai.in@HD',
    sourceLabel: 'Zee Network (Akamai)',
    referer: 'https://www.zee5.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  // High-reliability secondary mirrors for redundancy (Geo-bypass proxy compatible)
  {
    id: 'livetv-sun-tv-m2',
    name: 'Sun TV (Mirror 2)',
    group: 'Entertainment',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_TV_HD.png',
    streamUrl: 'http://185.63.254.79:4747/south2019/suntvhd/playlist.m3u8',
    format: 'hls',
    tvgId: 'SunTV.in@SD',
    sourceLabel: 'Sun Network (Mirror 2)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-sun-music-m2',
    name: 'Sun Music (Mirror 2)',
    group: 'Music',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Sun_Music_HD.png',
    streamUrl: 'http://185.63.254.79:4747/south2019/sunmusichd/playlist.m3u8',
    format: 'hls',
    tvgId: 'SunMusic.in@SD',
    sourceLabel: 'Sun Network (Mirror 2)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-ktv-m2',
    name: 'KTV (Mirror 2)',
    group: 'Movies',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/KTV_HD.png',
    streamUrl: 'http://185.63.254.79:4747/south2019/ktvhd/playlist.m3u8',
    format: 'hls',
    tvgId: 'KTV.in@SD',
    sourceLabel: 'Sun Network (Mirror 2)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-zee-tamil-m2',
    name: 'Zee Tamil (Mirror 2)',
    group: 'Entertainment',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/ZeeTamilHD.png',
    streamUrl: 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:zeetamil1.smil/playlist.m3u8',
    format: 'hls',
    tvgId: 'ZeeTamil.in@SD',
    sourceLabel: 'Zee Network (Mirror 2)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-zee-thirai-m2',
    name: 'Zee Thirai (Mirror 2)',
    group: 'Movies',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/ZeeThiraiHD.png',
    streamUrl: 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:zeethirai1.smil/playlist.m3u8',
    format: 'hls',
    tvgId: 'ZeeThirai.in@SD',
    sourceLabel: 'Zee Network (Mirror 2)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
];

const TAMIL_CHANNEL_PATTERN =
  /\b(tamil|tamizh|pudhu|puthu\s*yugam|puthiya|thanthi|polimer|sun\s*(?:tv|music|news|life|nxt|direct)|ktv|adithya|chutti|chithiram|vijay|kalaignar|seithigal|murasu|sirippoli|isai\s*(?:aruvi|oli)|isaioli|jaya\s*(?:tv|plus|max)|j\s*movies?|raj\s*(?:tv|news|musix|digital)|makkal|captain|sathiyam|malai\s*murasu|velicham|vendhar|vasanth|peppers|mega\s*(?:tv|24|musix)|dd\s*tamil|news\s*18\s*tamil|news18\s*tamil|news\s*7\s*tamil|news7\s*tamil|news\s*tamil|angel\s*tv|sana\s*(?:tv|plus)|aaryaa|moon\s*tv|nh\s*tamil|hosanna|tamilan|madurai|nellai|kumari|eyetv|eye\s*tamil|right\s*tv|annai\s*tamil|thirai\s*tamil|sankara|aathavan|win\s*tv|lotus\s*news|cauvery|imayam|marutam|bhagyam|oli\s*tv|sooriyan|tamilvision|shakthi|ibc\s*tamil|ibc\s*bakthi|thalaa|suriya\s*tv|vaanavil|me24|tunes\s*6|7s\s*music|madhimugam|discovery\s*tamil|kirubai|tamizh\s*tv|acp\s*hd|tamil\s*star|zee\s*(?:tamil|tamizh|thirai))\b/i;

const NON_TAMIL_CHANNEL_PATTERN =
  /\b(telugu|malayalam|kannada|hindi|bengali|bangla|marathi|gujarati|punjabi|odia|oriya|assamese|urdu|bhojpuri|rajasthan|lokmat|kerala|bihar|jharkhand|gujarat|karnataka|andhra|telangana|sinhala|nepali|arabic|spanish|portuguese|russian|chinese|hebrew|indonesia|indo-china|america|europe|africa|australia|fareast)\b/i;

export function isLikelyTamilChannel(channel: Pick<LiveTvChannel, 'name' | 'group' | 'tvgId'>): boolean {
  const combined = `${channel.name} ${channel.group} ${channel.tvgId ?? ''}`;
  if (NON_TAMIL_CHANNEL_PATTERN.test(combined)) {
    return false;
  }
  return TAMIL_CHANNEL_PATTERN.test(combined);
}

export function normalizeChannelComparisonKey(rawName: string): string {
  return rawName
    .toLowerCase()
    .replace(/^\d{1,4}\s+(?=[a-z\u0B80-\u0BFF])/, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(2160p|1080p|720p|576p|480p|396p|360p|4k|uhd|fhd|hd|sd|tv|channel|tamil|live)\b/g, ' ')
    .replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '')
    .trim();
}

export function stripLeadingChannelNumber(rawName: string): string {
  const trimmed = rawName.trim();
  const match = trimmed.match(/^(\d{1,4})\s+(.+)$/);
  if (!match) return trimmed;
  const candidate = match[2].trim();
  // Keep genuine brand names like "24 News" or "7 News", strip cable LCN prefixes like "317 News Tamil"
  if (/^(news|tv|music)\b/i.test(candidate) && Number(match[1]) < 30) {
    return trimmed;
  }
  return candidate.length >= 3 ? candidate : trimmed;
}

/**
 * Parses an M3U / M3U8 IPTV playlist (including #EXTVLCOPT and ClearKey #KODIPROP)
 * into normalized LiveTvChannel objects.
 */
export function parseM3uPlaylist(
  content: string,
  language = 'Tamil',
  options?: { sourceLabel?: string; dropKnownDeadHosts?: boolean }
): LiveTvChannel[] {
  const lines = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const channels: LiveTvChannel[] = [];
  const seenUrls = new Set<string>();

  let pendingMeta: string | null = null;
  let pendingReferer: string | undefined;
  let pendingUserAgent: string | undefined;
  let pendingClearKey: LiveTvClearKey | undefined;
  let pendingUnsupportedDrm = false;
  let pendingLicenseType: string | undefined;

  const resetPending = () => {
    pendingMeta = null;
    pendingReferer = undefined;
    pendingUserAgent = undefined;
    pendingClearKey = undefined;
    pendingUnsupportedDrm = false;
    pendingLicenseType = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) continue;

    if (line.startsWith('#EXTINF:')) {
      resetPending();
      pendingMeta = line;
      const attrs = parseExtInfAttributes(line);
      pendingReferer = sanitizeM3uHeaderValue(attrs['http-referrer']);
      pendingUserAgent = sanitizeM3uHeaderValue(attrs['http-user-agent']);
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      if (opt.toLowerCase().startsWith('http-referrer=')) {
        pendingReferer = sanitizeM3uHeaderValue(opt.slice('http-referrer='.length)) || pendingReferer;
      } else if (opt.toLowerCase().startsWith('http-user-agent=')) {
        pendingUserAgent = sanitizeM3uHeaderValue(opt.slice('http-user-agent='.length)) || pendingUserAgent;
      }
      continue;
    }

    if (line.startsWith('#KODIPROP:')) {
      const prop = line.slice('#KODIPROP:'.length).trim();
      const lowerProp = prop.toLowerCase();
      if (lowerProp.startsWith('inputstream.adaptive.drm_legacy=')) {
        const val = prop.slice('inputstream.adaptive.drm_legacy='.length).trim();
        if (/^org\.w3\.clearkey\|/i.test(val)) {
          const parsedKey = parseClearKeyPair(val);
          if (parsedKey) {
            pendingClearKey = parsedKey;
            pendingUnsupportedDrm = false;
          }
        } else if (/widevine|playready/i.test(val)) {
          pendingUnsupportedDrm = true;
        }
      } else if (lowerProp.startsWith('inputstream.adaptive.license_type=')) {
        pendingLicenseType = prop.slice('inputstream.adaptive.license_type='.length).trim().toLowerCase();
        if (/widevine|playready/.test(pendingLicenseType)) {
          pendingUnsupportedDrm = true;
        }
      } else if (lowerProp.startsWith('inputstream.adaptive.license_key=')) {
        const val = prop.slice('inputstream.adaptive.license_key='.length).trim();
        if (!pendingLicenseType || pendingLicenseType.includes('clearkey')) {
          const parsedKey = parseClearKeyPair(val);
          if (parsedKey) {
            pendingClearKey = parsedKey;
            pendingUnsupportedDrm = false;
          }
        }
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    if (!isSafeExternalHttpUrl(line)) {
      resetPending();
      continue;
    }

    if (options?.dropKnownDeadHosts && isKnownDeadStreamUrl(line)) {
      resetPending();
      continue;
    }

    if (pendingUnsupportedDrm && !pendingClearKey) {
      resetPending();
      continue;
    }

    if (seenUrls.has(line)) {
      resetPending();
      continue;
    }
    seenUrls.add(line);

    const meta = pendingMeta ?? '';
    const attrs = parseExtInfAttributes(meta);
    const commaIdx = findExtInfTitleCommaIndex(meta);
    const rawTitleAfterComma = commaIdx >= 0 ? meta.slice(commaIdx + 1).trim() : '';
    const cleanedRawTitle = stripLeadingChannelNumber(rawTitleAfterComma || 'Tamil Channel');
    const { name, quality: parsedQuality } = extractDisplayTitleAndQuality(cleanedRawTitle);
    const logoUrl =
      attrs['tvg-logo'] && isSafeExternalHttpUrl(attrs['tvg-logo']) ? attrs['tvg-logo'] : undefined;
    const group = inferChannelGroup(name, attrs['group-title'] || 'General');
    const format = detectStreamFormat(line);
    const inferredQuality =
      pendingClearKey && format === 'dash' && (!parsedQuality || parsedQuality === 'HD')
        ? '1080p'
        : parsedQuality ??
          (/1080|fhd/i.test(line) ? '1080p' : /720/i.test(line) ? '720p' : undefined);

    channels.push({
      id: hashChannelId(`${attrs['tvg-id'] || name}::${line}`),
      name,
      streamUrl: line,
      logoUrl,
      group,
      quality: inferredQuality,
      language,
      referer: pendingReferer && isSafeExternalHttpUrl(pendingReferer) ? pendingReferer : undefined,
      userAgent: pendingUserAgent || undefined,
      clearKey: pendingClearKey,
      sourceLabel: options?.sourceLabel,
      format,
      tvgId: attrs['tvg-id'] || undefined,
    });

    resetPending();
  }

  return channels;
}

/**
 * Merges multi-source Tamil IPTV lists, enriches missing logos/groups from catalog feeds,
 * deduplicates identical streams, caps mirror spam per channel, and sorts Full HD 1080p first.
 */
export function mergeAndPrioritizeTamilChannels(
  primaryChannels: LiveTvChannel[],
  supplementalChannels: LiveTvChannel[],
  catalogReferenceChannels: LiveTvChannel[] = [],
  options?: { maxMirrorsPerChannel?: number }
): LiveTvChannel[] {
  const maxMirrors = options?.maxMirrorsPerChannel ?? 2;
  const logoByTvgId = new Map<string, string>();
  const groupByTvgId = new Map<string, string>();
  const logoByNameKey = new Map<string, string>();
  const groupByNameKey = new Map<string, string>();

  const indexMetadata = (list: LiveTvChannel[]) => {
    for (const ch of list) {
      const tvgBase = ch.tvgId ? ch.tvgId.split('@')[0].toLowerCase() : '';
      const nameKey = normalizeChannelComparisonKey(ch.name);
      if (ch.logoUrl) {
        if (tvgBase && !logoByTvgId.has(tvgBase)) logoByTvgId.set(tvgBase, ch.logoUrl);
        if (nameKey && !logoByNameKey.has(nameKey)) logoByNameKey.set(nameKey, ch.logoUrl);
      }
      if (ch.group && ch.group !== 'General' && ch.group !== 'Entertainment') {
        if (tvgBase && !groupByTvgId.has(tvgBase)) groupByTvgId.set(tvgBase, ch.group);
        if (nameKey && !groupByNameKey.has(nameKey)) groupByNameKey.set(nameKey, ch.group);
      }
    }
  };

  indexMetadata(primaryChannels);
  indexMetadata(catalogReferenceChannels);
  indexMetadata(supplementalChannels);

  const byUrl = new Map<string, LiveTvChannel>();
  const ingest = (ch: LiveTvChannel) => {
    if (isKnownDeadStreamUrl(ch.streamUrl)) return;
    const normalizedUrl = ch.streamUrl.trim();
    const tvgBase = ch.tvgId ? ch.tvgId.split('@')[0].toLowerCase() : '';
    const nameKey = normalizeChannelComparisonKey(ch.name);
    const enrichedLogo =
      ch.logoUrl ||
      (tvgBase ? logoByTvgId.get(tvgBase) : undefined) ||
      (nameKey ? logoByNameKey.get(nameKey) : undefined);
    const enrichedGroup = inferChannelGroup(
      ch.name,
      ch.group !== 'General'
        ? ch.group
        : (tvgBase ? groupByTvgId.get(tvgBase) : undefined) ||
            (nameKey ? groupByNameKey.get(nameKey) : undefined) ||
            ch.group
    );

    const existing = byUrl.get(normalizedUrl);
    if (!existing) {
      byUrl.set(normalizedUrl, {
        ...ch,
        logoUrl: enrichedLogo,
        group: enrichedGroup,
      });
      return;
    }

    // Upgrade existing entry if supplemental source has higher quality label or logo/clearKey
    byUrl.set(normalizedUrl, {
      ...existing,
      logoUrl: existing.logoUrl || enrichedLogo,
      group: existing.group === 'General' ? enrichedGroup : existing.group,
      quality:
        qualityRank(ch.quality) > qualityRank(existing.quality) ? ch.quality : existing.quality,
      clearKey: existing.clearKey || ch.clearKey,
      referer: existing.referer || ch.referer,
      userAgent: existing.userAgent || ch.userAgent,
    });
  };

  for (const ch of primaryChannels) ingest(ch);
  for (const ch of supplementalChannels) ingest(ch);

  const sorted = Array.from(byUrl.values()).sort((a, b) => {
    const qDiff = qualityRank(b.quality) - qualityRank(a.quality);
    if (qDiff !== 0) return qDiff;
    const logoDiff = Number(Boolean(b.logoUrl)) - Number(Boolean(a.logoUrl));
    if (logoDiff !== 0) return logoDiff;
    return a.name.localeCompare(b.name);
  });

  // Cap duplicate mirrors per normalized channel name so users get rich channel variety + FHD backups
  const mirrorCounts = new Map<string, number>();
  const finalList: LiveTvChannel[] = [];
  for (const ch of sorted) {
    const key = normalizeChannelComparisonKey(ch.name) || ch.id;
    const count = mirrorCounts.get(key) ?? 0;
    if (count >= maxMirrors) continue;
    mirrorCounts.set(key, count + 1);
    finalList.push(ch);
  }

  return finalList;
}

/**
 * Rewrites relative & absolute URLs inside an HLS (.m3u8) manifest so segments, keys,
 * and nested variant playlists route cleanly through MX Studio's stream proxy.
 */
export function rewriteHlsManifestUrls(
  manifestText: string,
  baseManifestUrl: string,
  referer?: string,
  userAgent?: string
): string {
  const wrapProxyUrl = (rawTarget: string): string => {
    try {
      const resolved = new URL(rawTarget.trim(), baseManifestUrl).href;
      if (!isSafeExternalHttpUrl(resolved)) return rawTarget;
      const params = new URLSearchParams({ url: resolved });
      if (referer && isSafeExternalHttpUrl(referer)) {
        params.set('referer', referer);
      }
      if (userAgent) {
        params.set('ua', userAgent);
      }
      return `/api/proxy-stream?${params.toString()}`;
    } catch {
      return rawTarget;
    }
  };

  return manifestText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        if (/URI="([^"]+)"/i.test(line)) {
          return line.replace(/URI="([^"]+)"/gi, (_m, uriValue: string) => {
            return `URI="${wrapProxyUrl(uriValue)}"`;
          });
        }
        return line;
      }
      return wrapProxyUrl(trimmed);
    })
    .join('\n');
}

/**
 * Rewrites segment templates and BaseURLs inside a DASH (.mpd) manifest so CORS-restricted
 * MPEG-DASH live channels play natively via dash.js through /api/proxy-stream.
 */
export function rewriteDashManifestUrls(
  manifestText: string,
  baseManifestUrl: string,
  referer?: string,
  userAgent?: string
): string {
  let effectiveBase = baseManifestUrl;
  let cleaned = manifestText.replace(/<BaseURL>([^<]+)<\/BaseURL>/gi, (_m, rawBase: string) => {
    try {
      const resolvedBase = new URL(rawBase.trim(), baseManifestUrl).href;
      if (isSafeExternalHttpUrl(resolvedBase)) {
        effectiveBase = resolvedBase;
        return '';
      }
    } catch {
      // Leave intact if invalid
    }
    return _m;
  });

  const wrapDashUrl = (rawTarget: string): string => {
    try {
      const unescaped = rawTarget.replace(/&amp;/g, '&').trim();
      const resolved = new URL(unescaped, effectiveBase).href;
      if (!isSafeExternalHttpUrl(resolved)) return rawTarget;
      const params = new URLSearchParams({ url: resolved });
      if (referer && isSafeExternalHttpUrl(referer)) {
        params.set('referer', referer);
      }
      if (userAgent) {
        params.set('ua', userAgent);
      }
      // Restore literal DASH SegmentTemplate tokens ($RepresentationID$, $Number$, $Time$, $Bandwidth$)
      const query = params
        .toString()
        .replace(/%24(RepresentationID|Number|Time|Bandwidth)([^&]*?)%24/gi, (_m, tok: string, fmt: string) => {
          return `$${tok}${decodeURIComponent(fmt)}$`;
        });
      return `/api/proxy-stream?${query}`.replace(/&/g, '&amp;');
    } catch {
      return rawTarget;
    }
  };

  cleaned = cleaned.replace(
    /\b(media|initialization|sourceURL)="([^"]+)"/gi,
    (_m, attrName: string, attrVal: string) => {
      return `${attrName}="${wrapDashUrl(attrVal)}"`;
    }
  );

  return cleaned;
}

/**
 * Converts a LiveTvChannel into a MediaItem compatible with PlayerModal.
 */
export function channelToMediaItem(channel: LiveTvChannel): MediaItem {
  const ext = channel.format === 'dash' ? 'mpd' : channel.format === 'hls' ? 'm3u8' : 'ts';
  return {
    id: channel.id,
    title: channel.name,
    filename: `${channel.name}.${ext}`,
    folder: `Live TV · ${channel.group}`,
    kind: 'video',
    durationSec: 0,
    resumeSec: 0,
    sizeBytes: 0,
    resolution: channel.quality ? `${channel.quality} · Live` : 'Live TV',
    codec: channel.format === 'hls' ? 'HLS LIVE' : channel.format === 'dash' ? 'DASH LIVE' : 'LIVE',
    dateAdded: 'Live Stream',
    thumbnailUrl: channel.logoUrl,
    sceneTheme: 'ocean',
    sourceUrl: channel.streamUrl,
    isPrivate: false,
    isLiveStream: true,
    streamReferer: channel.referer,
    streamUserAgent: channel.userAgent,
    streamClearKey: channel.clearKey,
    audioTracks: ['Tamil Live Audio'],
    defaultSubtitles: [],
  };
}
