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
export const LIVE_TV_PRESET_AMAZEYOURSELF_URL = 'preset://amazeyourself-m3u';
export const LIVE_TV_PRESET_GMAX_URL = 'preset://gmax-jiotv';
export const LIVE_TV_PRESET_REGIONAL_URL = 'preset://tamil-regional-cable';

export const LIVE_TV_SOURCE_PRESETS: LiveTvSourcePreset[] = [
  {
    id: 'tamil-multi-fhd',
    label: 'All Tamil + Full HD (Multi-Source)',
    description:
      'Aggregated Tamil Live TV from Sun Network, Zee Network, Vijay TV, Ashoka Digital, SmartPlay, LiveBox, iptv-org, PiShow, TangoTV, YuppTV & Samsung TV Plus',
    url: LIVE_TV_PRESET_MULTI_FHD_URL,
  },
  {
    id: 'gmax-jiotv',
    label: 'Gmax-JioTV (Full Hub)',
    description:
      'Zero-login live TV catalog from github.com/purupc00-dev/Gmax-JioTV (JioTV ClearKey DASH, Pocket TV, FreeDish, Digital, Sports & Live Events) with Tamil & Other channels split separately',
    url: LIVE_TV_PRESET_GMAX_URL,
  },
  {
    id: 'amazeyourself-m3u',
    label: 'amazeyourself/m3u (Full Repo)',
    description:
      'All working playlists from github.com/amazeyourself/m3u (Ashoka Digital, MaxOTT, SmartPlay, EKTV, NeoTV, Madurai IPTV, PiShow, Samsung TV Plus, YuppTV FAST & LiveBox) with Tamil & Other channels categorized separately',
    url: LIVE_TV_PRESET_AMAZEYOURSELF_URL,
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
    description: 'Ashoka Digital, Madurai, Nellai, Vinayaga, Jayam, Joshua, LiveBox & South Tamil regional cable feeds',
    url: LIVE_TV_PRESET_REGIONAL_URL,
  },
];

export const DEFAULT_TAMIL_IPTV_SOURCE: LiveTvSourcePreset = LIVE_TV_SOURCE_PRESETS[0];

/**
 * Normalizes a user-supplied GitHub repo or blob URL into either a built-in repo preset
 * or its raw.githubusercontent.com playlist URL.
 */
export function normalizeLiveTvPlaylistUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\/(?:www\.)?github\.com\/amazeyourself\/m3u(?:\/(?:tree\/main)?)?\/?$/i.test(trimmed)) {
    return LIVE_TV_PRESET_AMAZEYOURSELF_URL;
  }
  if (/^https?:\/\/(?:www\.)?github\.com\/purupc00-dev\/Gmax-JioTV(?:\/(?:tree\/main)?)?\/?$/i.test(trimmed)) {
    return LIVE_TV_PRESET_GMAX_URL;
  }
  const blobMatch = trimmed.match(
    /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i
  );
  if (blobMatch) {
    const [, owner, repo, branch, filePath] = blobMatch;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
  }
  return trimmed;
}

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
  cookie?: string;
  origin?: string;
  clearKey?: LiveTvClearKey;
  sourceLabel?: string;
  format: 'hls' | 'dash' | 'stream';
  tvgId?: string;
}

const KNOWN_DEAD_LIVE_TV_HOSTS = new Set([
  'rtmphub.in',
  'srvvii.nellaiiptv.com',
  'ipcloud.live',
  'd2px1d6ssc60fw.cloudfront.net',
  'z5ams.akamaized.net',
  '185.63.254.79',
  'livestream10.sunnxt.com',
  'deltatesttatasky.akamaized.net',
]);

function isKnownDeadStreamUrl(streamUrl: string): boolean {
  try {
    const parsed = new URL(streamUrl);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (
      KNOWN_DEAD_LIVE_TV_HOSTS.has(host) ||
      host.endsWith('.proxy.nellaiiptv.com') ||
      /smil:zeetamil1\.smil|smil:zeethirai1\.smil|smil:zeecinemaapachd\.smil|smil:zeetelugu\.smil/i.test(pathname)
    ) {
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
  let primary = rawGroup
    .split(/[;,]/)
    .map((g) => g.trim())
    .find(Boolean);
  if (!primary) return 'General';

  primary = primary
    .replace(/^jiotv\+\s*(?:▶\s*)?\|\s*/i, '')
    .replace(/\s*\|\s*streamx$/i, '')
    .replace(/\s+by\s+premium\s+plugx$/i, '')
    .trim();

  if (
    !primary ||
    /^(?:undefined|unknown|channels?|local\s*channels?|others?|extras?|overseas|astro|newly\s*launched|premium\s*24\/7|izzigo|jiotv\+?|jiotvstb\+?|jiohotstar|zee5\s*worldwide|zee5\s*india|sonyliv(?:\s*events)?|prime\s*video\s*events|dangal\s*play|fancode|vzy|wow\s*kidz|24\/7\s*kids\+goldmines\s*pack|dd\s*channels?|sunnxt|live\s*sports|join\s*telegram|message\s*from)$/i.test(
      primary
    )
  ) {
    if (/fancode|live\s*sports|ucl|liga\s*ing/i.test(rawGroup)) return 'Sports';
    if (/wow\s*kidz|24\/7\s*kids/i.test(rawGroup)) return 'Kids';
    return 'General';
  }

  if (
    /^(?:tamil|hindi|telugu|kannada|english|malayalam|malyalam|bengali|punjabi|marathi|gujarati|odia|urdu|bhojpuri|assamese|nepali|french|tamil\s*nadu|karnataka|andhra\s*pradesh(?:\s*and\s*telangana)?|delhi|sri\s*lanka|regional|all\s*channels?)(?:\s*channels?)?$/i.test(
      primary
    )
  ) {
    return 'General';
  }

  const stripped = primary
    .replace(/^(?:tamil|hindi|telugu|kannada|english|malayalam|malyalam|bengali|punjabi|marathi|gujarati|odia)\s+/i, '')
    .trim();
  if (
    /^religious$/i.test(stripped) ||
    /devotional|darshan|bakthi|bhakti|christian\s*tv|spiritual|culture/i.test(primary)
  ) {
    return 'Devotional';
  }
  if (/fm\s*radio|^radio$/i.test(stripped) || /fm\s*radio/i.test(primary)) return 'Radio';
  if (/^music\s*channels?$/i.test(primary)) return 'Music';
  if (/^local$/i.test(stripped) || /^dd\s*channels?$/i.test(primary)) return 'General';
  if (/^kids\b/i.test(stripped)) return 'Kids';
  if (/sports?\s*world|football|cricket|boxing|ufc|mma|motorsport|baseball|^ucl$|liga\s*ing|^sports$/i.test(primary)) {
    return 'Sports';
  }
  if (/wild\s*animals|infotainment|knowledge|documentary/i.test(primary)) return 'Infotainment';
  if (/^educational?$/i.test(stripped)) return 'Education';
  if (/business\s*news/i.test(primary)) return 'News';
  if (/^food$/i.test(stripped) || /travel|shopping/i.test(primary)) return 'Lifestyle';
  if (/sun\s*network|zee\s*entertainment|eenadu\s*network/i.test(primary)) return 'General';
  return stripped || primary;
}

export function inferChannelGroup(name: string, existingGroup = 'General'): string {
  const normalized = normalizeGroupTitle(existingGroup);
  if (normalized !== 'General') return normalized;
  const lower = name.toLowerCase();
  if (
    /\b(news|seithigal|thanthi|puthiya|polimer\s*news|malai\s*murasu|sathiyam|news18|news\s*7|news\s*tamil|sahana\s*news|lotus\s*news|velicham|tamil\s*janam|madhimugam|aaj\s*tak|ndtv|republic|wion|cnbc|zee\s*news|dd\s*news|al\s*jazeera|cnn|bbc\s*news|india\s*tv|abp)\b/i.test(
      lower
    )
  ) {
    return 'News';
  }
  if (/\b(fm|radio|mirchi|suryan|hello\s*fm)\b/i.test(lower)) {
    return 'Radio';
  }
  if (/\b(music|musix|isai|songs|melody|7s|aaryaa|tunes|murasu|jaya\s*max|isaioli|mtv|9xm|mastiii|zoom|zing|vh1|b4u\s*music)\b/i.test(lower)) {
    return 'Music';
  }
  if (/\b(movie|movies|cinema|thirai|ktv|j\s*movie|megamax|nh\s*tamil\s*gold|takkar|sony\s*max|sony\s*pix|colors\s*cineplex|star\s*gold|zee\s*cinema|b4u\s*movies|and\s*pictures|&pictures)\b/i.test(lower)) {
    return 'Movies';
  }
  if (/\b(chutti|chithiram|kids|cartoon|pogo|nick|nickelodeon|sonic|hungama|disney|sony\s*yay)\b/i.test(lower)) {
    return 'Kids';
  }
  if (/\b(comedy|sirippoli|adithya)\b/i.test(lower)) {
    return 'Comedy';
  }
  if (
    /\b(angel|aastha|sankara|hosanna|bhakti|bakthi|devotional|sivan|svbc|subin|mahimai|hebron|verbum|ratchagar|joshua|grace|dharsan|mta\d|kirubai|sanskar|darshan)\b/i.test(
      lower
    )
  ) {
    return 'Devotional';
  }
  if (/\b(sports?|dd\s*sports|sony\s*(?:sports?|ten)|star\s*sports|eurosport|ptv\s*sports|a\s*sports|tennis|cricket|fancode|ucl|premier\s*league|nba|ufc)\b/i.test(lower)) {
    return 'Sports';
  }
  if (/\b(discovery|history|travelxp|infotainment|sony\s*bbc\s*earth|animal\s*planet|nat\s*geo|national\s*geographic|epic\s*tv)\b/i.test(lower)) {
    return 'Infotainment';
  }
  if (/\b(swayam|prabha|kalvi|edu|pm\s*evidya|vande\s*gujarat)\b/i.test(lower)) {
    return 'Education';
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
  return /\b(sun\s*(?:tv|music|news|life|nxt|direct|smart)|ktv|adithya|chutti)\b/i.test(name);
}

export function isZeeNetworkChannel(name: string): boolean {
  return /\b(zee\s*(?:tamil|tamizh|thirai|news|bharat|business|24|bangla|marathi|kannada))\b/i.test(name);
}

export function isVijayNetworkChannel(name: string): boolean {
  return /\b(star\s*vijay|vijay\s*(?:tv|television|super|takkar|music|hd|uk)|vj\s*tv|dakkar\s*tv)\b/i.test(name);
}

export const BUILT_IN_VIJAY_CHANNELS: LiveTvChannel[] = [
  {
    id: 'livetv-star-vijay-hd',
    name: 'Star Vijay',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Star_Vijay_HD.png',
    streamUrl: 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:starvijayuk.smil/playlist.m3u8',
    format: 'hls',
    tvgId: 'StarVijay.in@UK',
    sourceLabel: 'Vijay Network (CloudFront)',
    referer: 'https://www.hotstar.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
  {
    id: 'livetv-vijay-takkar-hd',
    name: 'Vijay Takkar HD',
    group: 'Movies',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Vijay_Takkar.png',
    streamUrl: 'https://tglmp01.akamaized.net/out/v1/c1071012b73f4f189b202e1529e8f802/manifest.mpd',
    format: 'dash',
    tvgId: 'VijayTakkar.in@APAC',
    sourceLabel: 'Vijay Network (Akamai DASH)',
    referer: 'https://www.hotstar.com/',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  },
];

export const BUILT_IN_SUN_ZEE_CHANNELS: LiveTvChannel[] = [
  // Sun Network & Regional Flagship Feeds
  {
    id: 'livetv-sun-smart-tv',
    name: 'Sun Smart TV HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://raw.githubusercontent.com/amazeyourself/tamil-local-iptv/main/logos/SunSmartTV.png',
    streamUrl: 'https://live3.onecloudlive.in/sunsmart/sunsmarttvhd/index.m3u8',
    format: 'hls',
    tvgId: 'SunSmartTV.in@HD',
    sourceLabel: 'Sun Network (OneCloud)',
  },
  {
    id: 'livetv-colors-tamil-hd',
    name: 'Colors Tamil HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Colors_Tamil_HD.png',
    streamUrl: 'https://da86m1sqpm3o0.cloudfront.net/28072023/smil:colorstamilhd11.smil/playlist.m3u8',
    format: 'hls',
    tvgId: 'ColorsTamil.in@HD',
    sourceLabel: 'Viacom18 (CloudFront)',
  },
  {
    id: 'livetv-kalaignar-tv',
    name: 'Kalaignar TV',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Kalaignar_TV.png',
    streamUrl: 'https://segment.yuppcdn.net/240122/kalaignartv/playlist.m3u8',
    format: 'hls',
    tvgId: 'KalaignarTV.in@HD',
    sourceLabel: 'YuppTV FAST',
  },
  {
    id: 'livetv-kalaignar-sirippoli',
    name: 'Kalaignar Sirippoli',
    group: 'Comedy',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://dtil.tmsimg.com/assets/s143791_ld_h9_aa.png?lock=720x540',
    streamUrl: 'https://segment.yuppcdn.net/240122/siripoli/playlist.m3u8',
    format: 'hls',
    tvgId: 'SirippoliTV.in@SD',
    sourceLabel: 'YuppTV FAST',
  },
  {
    id: 'livetv-kalaignar-murasu',
    name: 'Kalaignar Murasu',
    group: 'Movies',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://dtil.tmsimg.com/assets/s143561_ld_h15_aa.png?lock=720x540',
    streamUrl: 'https://yuppmedtaorire.akamaized.net/v1/master/a0d007312bfd99c47f76b77ae26b1ccdaae76cb1/murasu_nim_https/050522/murasu/playlist.m3u8',
    format: 'hls',
    tvgId: 'KalaignarMurasu.in@SD',
    sourceLabel: 'YuppTV Akamai',
  },
  {
    id: 'livetv-kalaignar-seithigal',
    name: 'Kalaignar Seithigal',
    group: 'News',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://dtil.tmsimg.com/assets/s143769_ld_h15_aa.png?lock=720x540',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/KalaignarSeithigal.m3u8',
    format: 'hls',
    tvgId: 'KalaignarSeithigal.in@SD',
    sourceLabel: 'Adaptive Streams',
  },
  {
    id: 'livetv-polimer-tv',
    name: 'Polimer TV',
    group: 'Entertainment',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Polimer_TV.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PolimerTV.m3u8',
    format: 'hls',
    tvgId: 'PolimerTV.in@SD',
    sourceLabel: 'Adaptive Streams',
  },
  {
    id: 'livetv-polimer-news',
    name: 'Polimer News',
    group: 'News',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Polimer_News.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PolimerNews.m3u8',
    format: 'hls',
    tvgId: 'PolimerNews.in@SD',
    sourceLabel: 'Adaptive Streams',
  },
  {
    id: 'livetv-puthu-yugam',
    name: 'Puthu Yugam',
    group: 'Entertainment',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Puthu_Yugam.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/PuthuyugamTV.m3u8',
    format: 'hls',
    tvgId: 'PuthuYugam.in@SD',
    sourceLabel: 'Adaptive Streams',
  },
  {
    id: 'livetv-vendhar-tv',
    name: 'Vendhar TV',
    group: 'Entertainment',
    quality: '720p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Vendhar_TV.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/VendharTV.m3u8',
    format: 'hls',
    tvgId: 'VendharTV.in@SD',
    sourceLabel: 'Adaptive Streams',
  },
  {
    id: 'livetv-raj-tv-hd',
    name: 'Raj TV HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_TV.png',
    streamUrl: 'https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/RAJTV/master_1.m3u8',
    format: 'hls',
    tvgId: 'RajTV.in@HD',
    sourceLabel: 'Raj TV Official',
  },
  {
    id: 'livetv-raj-digital-plus',
    name: 'Raj Digital Plus HD',
    group: 'Movies',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_Digital_Plus.png',
    streamUrl: 'https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/RajTV_Digital_plus/master_1.m3u8',
    format: 'hls',
    tvgId: 'RajDigital.in@HD',
    sourceLabel: 'Raj TV Official',
  },
  {
    id: 'livetv-raj-musix',
    name: 'Raj Musix Tamil HD',
    group: 'Music',
    quality: '1080p',
    language: 'Tamil',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Raj_Musix.png',
    streamUrl: 'https://livestream.rajtv.tv/hlslive/Admin/px08241087/live/Raj_Musix/master_1.m3u8',
    format: 'hls',
    tvgId: 'RajMusix.in@HD',
    sourceLabel: 'Raj TV Official',
  },
  // Zee Network Flagship Feeds
  {
    id: 'livetv-zee-news',
    name: 'Zee News',
    group: 'News',
    quality: '1080p',
    language: 'Hindi',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_News.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/ZMCL/ZeeNews.m3u8',
    format: 'hls',
    tvgId: 'ZeeNews.in@HD',
    sourceLabel: 'Zee Network',
  },
  {
    id: 'livetv-zee-bangla-hd',
    name: 'Zee Bangla HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Bengali',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_Bangla_HD.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/ZeeBanglaHD.m3u8',
    format: 'hls',
    tvgId: 'ZeeBangla.in@HD',
    sourceLabel: 'Zee Network',
  },
  {
    id: 'livetv-zee-marathi-hd',
    name: 'Zee Marathi HD',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Marathi',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Zee_Marathi_HD.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/in/YuppTV/ZeeMarathiHD.m3u8',
    format: 'hls',
    tvgId: 'ZeeMarathi.in@HD',
    sourceLabel: 'Zee Network',
  },
  {
    id: 'livetv-utsav-plus',
    name: 'Utsav Plus',
    group: 'Entertainment',
    quality: '1080p',
    language: 'Hindi',
    logoUrl: 'https://jiotv.catchup.cdn.jio.com/dare_images/images/Star_Plus_HD.png',
    streamUrl: 'https://raw.githubusercontent.com/amazeyourself/adaptive-streams/main/streams/gb/YuppTV/UtsavPlus.m3u8',
    format: 'hls',
    tvgId: 'UtsavPlus.uk@HD',
    sourceLabel: 'Star Network',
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

export function isTamilLiveChannel(
  channel: Pick<LiveTvChannel, 'language' | 'name' | 'group' | 'tvgId'>
): boolean {
  const lang = (channel.language || '').trim().toLowerCase();
  if (lang === 'tamil') return true;
  if (lang && lang !== 'india') return false;
  return isLikelyTamilChannel(channel);
}

export function partitionLiveTvChannels(channels: LiveTvChannel[]): {
  tamil: LiveTvChannel[];
  other: LiveTvChannel[];
} {
  const tamil: LiveTvChannel[] = [];
  const other: LiveTvChannel[] = [];
  for (const ch of channels) {
    if (isTamilLiveChannel(ch)) {
      tamil.push(ch);
    } else {
      other.push(ch);
    }
  }
  return { tamil, other };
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
  options?: {
    sourceLabel?: string;
    dropKnownDeadHosts?: boolean;
    excludeRawGroupPattern?: RegExp;
  }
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
  let pendingCookie: string | undefined;
  let pendingOrigin: string | undefined;
  let pendingClearKey: LiveTvClearKey | undefined;
  let pendingUnsupportedDrm = false;
  let pendingLicenseType: string | undefined;

  const resetPending = () => {
    pendingMeta = null;
    pendingReferer = undefined;
    pendingUserAgent = undefined;
    pendingCookie = undefined;
    pendingOrigin = undefined;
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

    if (line.startsWith('#EXTHTTP:')) {
      const jsonRaw = line.slice('#EXTHTTP:'.length).trim();
      try {
        const parsedHttp = JSON.parse(jsonRaw) as Record<string, unknown>;
        if (typeof parsedHttp.cookie === 'string') {
          pendingCookie = sanitizeM3uHeaderValue(parsedHttp.cookie) || pendingCookie;
        }
        if (typeof parsedHttp['user-agent'] === 'string') {
          pendingUserAgent = sanitizeM3uHeaderValue(parsedHttp['user-agent']) || pendingUserAgent;
        }
        if (typeof parsedHttp.referer === 'string') {
          pendingReferer = sanitizeM3uHeaderValue(parsedHttp.referer) || pendingReferer;
        }
        if (typeof parsedHttp.origin === 'string') {
          pendingOrigin = sanitizeM3uHeaderValue(parsedHttp.origin) || pendingOrigin;
        }
      } catch {
        // Ignore malformed #EXTHTTP JSON metadata
      }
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

    const splitPipe = splitStreamPipeHeaders(line);
    let normalizedUrl = splitPipe.url;
    if (normalizedUrl.includes('\\')) {
      normalizedUrl = normalizedUrl.replace(/\\/g, '/');
    }

    if (!isSafeExternalHttpUrl(normalizedUrl)) {
      resetPending();
      continue;
    }

    if (options?.dropKnownDeadHosts && isKnownDeadStreamUrl(normalizedUrl)) {
      resetPending();
      continue;
    }

    if (pendingUnsupportedDrm && !pendingClearKey) {
      resetPending();
      continue;
    }

    if (seenUrls.has(normalizedUrl)) {
      resetPending();
      continue;
    }
    seenUrls.add(normalizedUrl);

    const meta = pendingMeta ?? '';
    const attrs = parseExtInfAttributes(meta);
    const rawGroupTitle = attrs['group-title'] || 'General';
    if (options?.excludeRawGroupPattern && options.excludeRawGroupPattern.test(rawGroupTitle)) {
      resetPending();
      continue;
    }
    const commaIdx = findExtInfTitleCommaIndex(meta);
    const rawTitleAfterComma = commaIdx >= 0 ? meta.slice(commaIdx + 1).trim() : '';
    const fallbackTitle = language === 'Tamil' ? 'Tamil Channel' : 'Live Channel';
    const cleanedRawTitle = stripLeadingChannelNumber(rawTitleAfterComma || fallbackTitle);
    const { name, quality: parsedQuality } = extractDisplayTitleAndQuality(cleanedRawTitle);
    const logoUrl =
      attrs['tvg-logo'] && isSafeExternalHttpUrl(attrs['tvg-logo']) ? attrs['tvg-logo'] : undefined;
    const group = inferChannelGroup(name, rawGroupTitle);
    const format = detectStreamFormat(normalizedUrl);
    const inferredQuality =
      pendingClearKey && format === 'dash' && (!parsedQuality || parsedQuality === 'HD')
        ? '1080p'
        : parsedQuality ??
          (/1080|fhd/i.test(normalizedUrl) ? '1080p' : /720/i.test(normalizedUrl) ? '720p' : undefined);

    const resolvedReferer = sanitizeM3uHeaderValue(splitPipe.referer || pendingReferer);
    const resolvedOrigin = sanitizeM3uHeaderValue(splitPipe.origin || pendingOrigin);
    const resolvedCookie = sanitizeM3uHeaderValue(splitPipe.cookie || pendingCookie);
    const resolvedUserAgent = sanitizeM3uHeaderValue(splitPipe.userAgent || pendingUserAgent);

    const rawTvgLang = (attrs['tvg-language'] || '').trim().toLowerCase();
    const langHintText = `${rawGroupTitle} ${name} ${attrs['tvg-id'] ?? ''}`;
    const resolvedLanguage =
      language !== 'India'
        ? language
        : rawTvgLang === 'ta' || rawTvgLang.includes('tamil')
          ? 'Tamil'
          : rawTvgLang === 'hi' || rawTvgLang.includes('hindi')
            ? 'Hindi'
            : rawTvgLang === 'en' || rawTvgLang.includes('english')
              ? 'English'
              : rawTvgLang === 'te' || rawTvgLang.includes('telugu')
                ? 'Telugu'
                : rawTvgLang === 'kn' || rawTvgLang.includes('kannada')
                  ? 'Kannada'
                  : rawTvgLang === 'ml' || rawTvgLang.includes('malayalam')
                    ? 'Malayalam'
                    : isLikelyTamilChannel({ name, group: rawGroupTitle, tvgId: attrs['tvg-id'] }) ||
                        (/\b(?:tamil\s*nadu|sri\s*lanka)\b/i.test(rawGroupTitle) &&
                          !NON_TAMIL_CHANNEL_PATTERN.test(`${name} ${attrs['tvg-id'] ?? ''}`))
                      ? 'Tamil'
                      : /\b(?:karnataka|kannada)\b/i.test(langHintText)
                        ? 'Kannada'
                        : /\b(?:andhra|telangana|telugu|eenadu)\b/i.test(langHintText)
                          ? 'Telugu'
                          : /\b(?:malayalam|kerala)\b/i.test(langHintText)
                            ? 'Malayalam'
                            : /\b(?:hindi|delhi|dangal|b4u|goldmines|aaj\s*tak)\b/i.test(langHintText)
                              ? 'Hindi'
                              : /\b(?:english|bbc|cnn|al\s*jazeera|euronews|bloomberg)\b/i.test(langHintText)
                                ? 'English'
                                : /\b(?:punjabi)\b/i.test(langHintText)
                                  ? 'Punjabi'
                                  : /\b(?:bengali|bangla)\b/i.test(langHintText)
                                    ? 'Bengali'
                                    : /\b(?:marathi)\b/i.test(langHintText)
                                      ? 'Marathi'
                                      : /\b(?:gujarati)\b/i.test(langHintText)
                                        ? 'Gujarati'
                                        : 'India';

    channels.push({
      id: hashChannelId(`${attrs['tvg-id'] || name}::${normalizedUrl}`),
      name,
      streamUrl: normalizedUrl,
      logoUrl,
      group,
      quality: inferredQuality,
      language: resolvedLanguage,
      referer: resolvedReferer && isSafeExternalHttpUrl(resolvedReferer) ? resolvedReferer : undefined,
      origin: resolvedOrigin && isSafeExternalHttpUrl(resolvedOrigin) ? resolvedOrigin : undefined,
      cookie: resolvedCookie,
      userAgent: resolvedUserAgent,
      clearKey: pendingClearKey,
      sourceLabel: options?.sourceLabel,
      format,
      tvgId: attrs['tvg-id'] || undefined,
    });

    resetPending();
  }

  return channels;
}

export function splitStreamPipeHeaders(rawUrl: string): {
  url: string;
  cookie?: string;
  referer?: string;
  origin?: string;
  userAgent?: string;
} {
  const trimmed = rawUrl.trim();
  const pipeIdx = trimmed.indexOf('|');
  if (pipeIdx < 0) {
    return { url: trimmed };
  }
  let baseUrl = trimmed.slice(0, pipeIdx).trim();
  baseUrl = baseUrl.replace(/[?&]+$/, '');
  const headerSegment = trimmed.slice(pipeIdx + 1).trim();
  const result: {
    url: string;
    cookie?: string;
    referer?: string;
    origin?: string;
    userAgent?: string;
  } = { url: baseUrl };

  for (const pair of headerSegment.split('&')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    let key = pair.slice(0, eq).trim();
    let val = pair.slice(eq + 1).trim();
    try {
      key = decodeURIComponent(key).toLowerCase();
      val = decodeURIComponent(val);
    } catch {
      key = key.toLowerCase();
    }
    const cleanVal = sanitizeM3uHeaderValue(val);
    if (!cleanVal) continue;
    if (key === 'cookie' || key === 'http-cookie') result.cookie = cleanVal;
    else if (key === 'user-agent' || key === 'ua' || key === 'http-user-agent') result.userAgent = cleanVal;
    else if (key === 'referer' || key === 'referrer' || key === 'http-referrer') result.referer = cleanVal;
    else if (key === 'origin') result.origin = cleanVal;
  }
  return result;
}

interface RawGmaxMasterChannel {
  id?: string | number;
  source?: string;
  isPrimary?: boolean;
  name?: string;
  logo?: string;
  group?: string;
  language?: string;
  tvgId?: string;
  url?: string;
  streamType?: string;
  licenseKey?: string;
  cookie?: string;
  userAgent?: string;
  referrer?: string;
  referer?: string;
  origin?: string;
}

export function parseGmaxJioTvMasterJson(
  rawJson: string,
  options?: {
    sourcePrefix?: string;
    dropKnownDeadHosts?: boolean;
  }
): LiveTvChannel[] {
  let parsed: { channels?: RawGmaxMasterChannel[] } | RawGmaxMasterChannel[];
  try {
    parsed = JSON.parse(rawJson) as { channels?: RawGmaxMasterChannel[] } | RawGmaxMasterChannel[];
  } catch {
    return [];
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.channels)
      ? parsed.channels
      : [];

  const seenUrls = new Set<string>();
  const priorityScored: { score: number; channel: LiveTvChannel }[] = [];

  for (const entry of rawList) {
    if (!entry || typeof entry.url !== 'string' || !entry.url.trim()) continue;
    const splitPipe = splitStreamPipeHeaders(entry.url);
    let cleanUrl = splitPipe.url;
    if (cleanUrl.includes('\\')) {
      cleanUrl = cleanUrl.replace(/\\/g, '/');
    }
    if (!isSafeExternalHttpUrl(cleanUrl)) continue;
    if (options?.dropKnownDeadHosts && isKnownDeadStreamUrl(cleanUrl)) continue;
    if (seenUrls.has(cleanUrl)) continue;
    seenUrls.add(cleanUrl);

    const rawName = (entry.name || 'Live Channel').replace(/\s*\|\s*Gmax\s*$/i, '').trim();
    const rawGroup = entry.group || 'General';
    if (
      /join\s+telegram|temporarily\s+stopped|message\s+from|@streamstartv|little\s+codr/i.test(
        `${rawName} ${rawGroup}`
      )
    ) {
      continue;
    }
    const cleanedTitle = stripLeadingChannelNumber(rawName || 'Live Channel');
    const { name, quality: parsedQuality } = extractDisplayTitleAndQuality(cleanedTitle);

    const clearKey = entry.licenseKey ? parseClearKeyPair(entry.licenseKey) : undefined;
    const streamTypeLower = (entry.streamType || '').toLowerCase();
    const format: 'hls' | 'dash' | 'stream' =
      streamTypeLower === 'mpd' || streamTypeLower === 'dash'
        ? 'dash'
        : streamTypeLower === 'hls' || streamTypeLower === 'm3u8'
          ? 'hls'
          : detectStreamFormat(cleanUrl);

    const group = inferChannelGroup(name, rawGroup);
    const tvgId = entry.tvgId ? String(entry.tvgId) : entry.id ? String(entry.id) : undefined;

    const rawLang = (entry.language || '').trim();
    let resolvedLanguage = 'India';
    if (
      isLikelyTamilChannel({ name, group: rawGroup, tvgId }) ||
      ((/tamil/i.test(rawLang) || /tamil/i.test(rawGroup)) &&
        !NON_TAMIL_CHANNEL_PATTERN.test(`${name} ${tvgId ?? ''}`))
    ) {
      resolvedLanguage = 'Tamil';
    } else if (
      rawLang &&
      !/^(other|multi|unknown|india)$/i.test(rawLang) &&
      !(rawLang.toLowerCase() === 'tamil' && NON_TAMIL_CHANNEL_PATTERN.test(name))
    ) {
      resolvedLanguage = rawLang;
    } else {
      const hint = `${rawGroup} ${name}`;
      if (/\b(?:hindi)\b/i.test(hint)) resolvedLanguage = 'Hindi';
      else if (/\b(?:telugu)\b/i.test(hint)) resolvedLanguage = 'Telugu';
      else if (/\b(?:malayalam)\b/i.test(hint)) resolvedLanguage = 'Malayalam';
      else if (/\b(?:kannada)\b/i.test(hint)) resolvedLanguage = 'Kannada';
      else if (/\b(?:english|tnt|sky sports|bt sport|formula 1|f1)\b/i.test(hint)) resolvedLanguage = 'English';
      else if (/\b(?:bengali|bangla)\b/i.test(hint)) resolvedLanguage = 'Bengali';
      else if (/\b(?:marathi)\b/i.test(hint)) resolvedLanguage = 'Marathi';
      else if (/\b(?:gujarati)\b/i.test(hint)) resolvedLanguage = 'Gujarati';
      else if (/\b(?:punjabi)\b/i.test(hint)) resolvedLanguage = 'Punjabi';
    }

    const quality =
      parsedQuality ??
      (/1080|fhd/i.test(cleanUrl)
        ? '1080p'
        : format === 'dash' && clearKey && entry.isPrimary
          ? '1080p'
          : /\bhd\b/i.test(name) || entry.isPrimary
            ? 'HD'
            : undefined);

    const referer = sanitizeM3uHeaderValue(splitPipe.referer || entry.referrer || entry.referer);
    const origin = sanitizeM3uHeaderValue(splitPipe.origin || entry.origin);
    const cookie = sanitizeM3uHeaderValue(splitPipe.cookie || entry.cookie);
    const userAgent = sanitizeM3uHeaderValue(splitPipe.userAgent || entry.userAgent);
    const logoUrl = entry.logo && isSafeExternalHttpUrl(entry.logo) ? entry.logo : undefined;
    const sourceTag = entry.source?.trim() || 'Hub';
    const sourceLabel = options?.sourcePrefix ? `${options.sourcePrefix} · ${sourceTag}` : `Gmax · ${sourceTag}`;

    // Prefer globally-accessible open HLS/FreeDish streams ahead of India-only JioTV CDNs and flaky worker relays
    const isDirectFreeSource = /freedish|tnt|liveevent/i.test(sourceTag);
    const isRegionalJioOrLockedCdn =
      /(?:jiotv(?:mb|pl|be)?live\.cdn\.jio\.com|sunnxt\.com|hotstar\.com)/i.test(cleanUrl);
    const isFlakyWorker = /\.workers\.dev/i.test(cleanUrl);
    const score =
      (isDirectFreeSource ? 60 : 0) +
      (format === 'hls' && !isRegionalJioOrLockedCdn && !isFlakyWorker ? 45 : format === 'hls' ? 15 : 0) +
      (entry.isPrimary && !isRegionalJioOrLockedCdn ? 15 : 0) +
      (!isRegionalJioOrLockedCdn ? 25 : 0) +
      (!isFlakyWorker ? 10 : 0) +
      (logoUrl ? 4 : 0);

    priorityScored.push({
      score,
      channel: {
        id: hashChannelId(`gmax::${sourceTag}::${tvgId || name}::${cleanUrl}`),
        name,
        streamUrl: cleanUrl,
        logoUrl,
        group,
        quality,
        language: resolvedLanguage,
        referer: referer && isSafeExternalHttpUrl(referer) ? referer : undefined,
        origin: origin && isSafeExternalHttpUrl(origin) ? origin : undefined,
        cookie,
        userAgent,
        clearKey,
        sourceLabel,
        format,
        tvgId,
      },
    });
  }

  priorityScored.sort((a, b) => b.score - a.score);
  return priorityScored.map((item) => item.channel);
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
      cookie: existing.cookie || ch.cookie,
      origin: existing.origin || ch.origin,
    });
  };

  for (const ch of primaryChannels) ingest(ch);
  for (const ch of supplementalChannels) ingest(ch);

  const streamPlayabilityRank = (ch: LiveTvChannel): number => {
    const url = ch.streamUrl.toLowerCase();
    const label = (ch.sourceLabel || '').toLowerCase();
    const isRegionalGeoCdn =
      /(?:jiotv(?:mb|pl|be)?live\.cdn\.jio\.com|sunnxt\.com|zee5\.com|sonyliv\.com)/i.test(url) ||
      /jio\s*tv_s\d+/i.test(label);
    const isFlakyWorker = /\.workers\.dev/i.test(url);
    const isEncryptedDash = ch.format === 'dash' && Boolean(ch.clearKey);
    if (isRegionalGeoCdn) return 1;
    if (isFlakyWorker || isEncryptedDash) return 2;
    return 3;
  };

  const sorted = Array.from(byUrl.values()).sort((a, b) => {
    const aScore = qualityRank(a.quality) + streamPlayabilityRank(a) * 180;
    const bScore = qualityRank(b.quality) + streamPlayabilityRank(b) * 180;
    if (bScore !== aScore) return bScore - aScore;
    const logoDiff = Number(Boolean(b.logoUrl)) - Number(Boolean(a.logoUrl));
    if (logoDiff !== 0) return logoDiff;
    return a.name.localeCompare(b.name);
  });

  // Cap duplicate mirrors per normalized channel name + language so multi-language repos retain each language feed
  const mirrorCounts = new Map<string, number>();
  const finalList: LiveTvChannel[] = [];
  for (const ch of sorted) {
    const baseKey = normalizeChannelComparisonKey(ch.name) || ch.id;
    const key = `${(ch.language || 'tamil').toLowerCase()}::${baseKey}`;
    const count = mirrorCounts.get(key) ?? 0;
    if (count >= maxMirrors) continue;
    mirrorCounts.set(key, count + 1);
    finalList.push(ch);
  }

  return finalList;
}

const sanitizeManifestFallbackToken = (value: string): string =>
  value.replace(/[\r\n"'<>`\\]/g, '').trim();

const escapeXmlAttrValue = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\r\n]/g, '');

/**
 * Rewrites relative & absolute URLs inside an HLS (.m3u8) manifest so segments, keys,
 * and nested variant playlists route cleanly through MX Studio's stream proxy.
 */
export function rewriteHlsManifestUrls(
  manifestText: string,
  baseManifestUrl: string,
  referer?: string,
  userAgent?: string,
  cookie?: string,
  origin?: string
): string {
  const wrapProxyUrl = (rawTarget: string): string => {
    try {
      const resolved = new URL(rawTarget.trim(), baseManifestUrl).href;
      if (!isSafeExternalHttpUrl(resolved)) {
        return sanitizeManifestFallbackToken(rawTarget);
      }
      const params = new URLSearchParams({ url: resolved });
      if (referer && isSafeExternalHttpUrl(referer)) {
        params.set('referer', referer);
      }
      if (userAgent) {
        params.set('ua', userAgent);
      }
      if (cookie) {
        params.set('cookie', cookie);
      }
      if (origin && isSafeExternalHttpUrl(origin)) {
        params.set('origin', origin);
      }
      return `/api/proxy-stream?${params.toString()}`;
    } catch {
      return sanitizeManifestFallbackToken(rawTarget);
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
  userAgent?: string,
  cookie?: string,
  origin?: string,
  preferClearKey = false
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
      // Drop malformed BaseURL
    }
    return '';
  });

  if (preferClearKey) {
    // Remove Widevine & PlayReady blocks when a ClearKey license is provided so browsers use org.w3.clearkey cleanly
    cleaned = cleaned
      .replace(
        /<ContentProtection\b[^>]*schemeIdUri="urn:uuid:(?:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED|9A04F079-9840-4286-AB92-E65BE0885F95)"[^>]*>[\s\S]*?<\/ContentProtection>/gi,
        ''
      )
      .replace(
        /<ContentProtection\b[^>]*schemeIdUri="urn:uuid:(?:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED|9A04F079-9840-4286-AB92-E65BE0885F95)"[^>]*\/>/gi,
        ''
      );
    if (!/urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e/i.test(cleaned)) {
      cleaned = cleaned.replace(
        /(<ContentProtection\b[^>]*schemeIdUri="urn:mpeg:dash:mp4protection:2011"[^>]*?(?:\/>|>[\s\S]*?<\/ContentProtection>))/gi,
        '$1\n      <ContentProtection schemeIdUri="urn:uuid:e2719d58-a985-b3c9-781a-b030af78d30e" value="ClearKey1.0"/>'
      );
    }
  }

  const wrapDashUrl = (rawTarget: string): string => {
    try {
      const unescaped = rawTarget.replace(/&amp;/g, '&').trim();
      const resolved = new URL(unescaped, effectiveBase).href;
      if (!isSafeExternalHttpUrl(resolved)) {
        return escapeXmlAttrValue(sanitizeManifestFallbackToken(rawTarget));
      }
      const params = new URLSearchParams({ url: resolved });
      if (referer && isSafeExternalHttpUrl(referer)) {
        params.set('referer', referer);
      }
      if (userAgent) {
        params.set('ua', userAgent);
      }
      if (cookie) {
        params.set('cookie', cookie);
      }
      if (origin && isSafeExternalHttpUrl(origin)) {
        params.set('origin', origin);
      }
      // Restore literal DASH SegmentTemplate tokens ($RepresentationID$, $Number$, $Time$, $Bandwidth$)
      const query = params
        .toString()
        .replace(/%24(RepresentationID|Number|Time|Bandwidth)([^&]*?)%24/gi, (_m, tok: string, fmt: string) => {
          return `$${tok}${decodeURIComponent(fmt)}$`;
        });
      return `/api/proxy-stream?${query}`.replace(/&/g, '&amp;');
    } catch {
      return escapeXmlAttrValue(sanitizeManifestFallbackToken(rawTarget));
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
    streamCookie: channel.cookie,
    streamOrigin: channel.origin,
    streamClearKey: channel.clearKey,
    audioTracks: [
      channel.language && channel.language !== 'India'
        ? `${channel.language} Live Audio`
        : 'Live Audio',
    ],
    defaultSubtitles: [],
  };
}
