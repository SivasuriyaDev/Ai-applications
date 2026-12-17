export type ExtractedStreamKind =
  | 'mp4'
  | 'webm'
  | 'mkv'
  | 'hls'
  | 'dash'
  | 'audio'
  | 'embed'
  | 'ytdlp';

export type DownloadFormatMode =
  | 'auto'
  | 'video-mp4'
  | 'video-mkv'
  | 'audio-mp3'
  | 'audio-m4a';

export interface ExtractedVideoStream {
  id: string;
  url: string;
  title: string;
  formatLabel: string;
  kind: ExtractedStreamKind;
  qualityLabel: string;
  referer?: string;
  sourcePageUrl?: string;
  formatId?: string;
  sizeBytes?: number;
  isDirectDownload: boolean;
}

export interface VideoExtractionResult {
  sourceUrl: string;
  pageTitle: string;
  embedUrls: string[];
  streams: ExtractedVideoStream[];
  note?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4 - 255.255.255.255)
  if (a === 255 && b === 255 && c === 255 && d === 255) return true;
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!cleaned) return true;

  const v4 = parseIpv4Octets(cleaned);
  if (v4) {
    return isPrivateIpv4Octets(v4[0], v4[1], v4[2], v4[3]);
  }

  // Handle IPv6 addresses
  if (cleaned.includes(':')) {
    if (cleaned === '::' || cleaned === '::1' || cleaned === '0:0:0:0:0:0:0:0' || cleaned === '0:0:0:0:0:0:0:1') {
      return true;
    }
    // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1)
    const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(cleaned);
    if (mappedDotted) {
      const octets = parseIpv4Octets(mappedDotted[1]);
      return octets ? isPrivateIpv4Octets(octets[0], octets[1], octets[2], octets[3]) : true;
    }
    // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(cleaned);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
    // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8), unspecified/loopback
    const firstHextet = cleaned.split(':')[0];
    if (/^(fc|fd)[0-9a-f]{2}$/i.test(firstHextet)) return true;
    if (/^fe[89ab][0-9a-f]$/i.test(firstHextet)) return true;
    if (/^ff[0-9a-f]{2}$/i.test(firstHextet)) return true;
    if (cleaned.startsWith('::ffff:')) return true;
    if (/^2001:db8:/i.test(cleaned)) return true;
    return false;
  }

  // Reject single-integer / octal / hex numeric IPv4 aliases like http://2130706433 or 0x7f000001
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(cleaned)) {
    return true;
  }

  return false;
}

export function isSafeExternalHttpUrl(raw: string): boolean {
  try {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 4096 || /[\r\n\0]/.test(trimmed)) {
      return false;
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host) return false;
    if (
      BLOCKED_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.home.arpa')
    ) {
      return false;
    }
    if (isPrivateOrReservedIp(host)) {
      return false;
    }
    // Reject obscure dotted octal/hex IPv4 hostnames (e.g. 0177.0.0.1, 0x7f.0.0.1)
    const dotParts = host.split('.');
    if (dotParts.length >= 2 && dotParts.every((p) => /^(0x[0-9a-f]+|\d+)$/i.test(p))) {
      if (dotParts.length !== 4 || dotParts.some((p) => p.startsWith('0x') || (p.length > 1 && p.startsWith('0')))) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function isValidYtDlpFormatId(formatId: string | undefined): boolean {
  if (!formatId) return true;
  const trimmed = formatId.trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (trimmed.startsWith('-')) return false;
  return /^[a-zA-Z0-9_+[\]=./-]+$/.test(trimmed);
}

export function sanitizeHttpRangeHeader(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128 || /[\r\n\0]/.test(trimmed)) {
    return undefined;
  }
  if (!/^bytes=(?:\d+-\d*|-\d+)(?:\s*,\s*(?:\d+-\d*|-\d+)){0,4}$/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function isSafeExternalTrackerUrl(raw: string): boolean {
  try {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 512 || /[\r\n\0\s]/.test(trimmed)) return false;
    const parsed = new URL(trimmed);
    if (!['udp:', 'http:', 'https:', 'wss:'].includes(parsed.protocol)) {
      return false;
    }
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (
      !host ||
      BLOCKED_HOSTNAMES.has(host) ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isPrivateOrReservedIp(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (
      host === 'youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v')
      ) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function parseDownloaderInput(rawInput: string): {
  targetUrl: string | null;
  wasEmbedSnippet: boolean;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { targetUrl: null, wasEmbedSnippet: false };
  }

  // Handle pasted <iframe src="...">, <video src="...">, <source src="...">
  const srcMatch = trimmed.match(/<(?:iframe|video|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
  if (srcMatch?.[1]) {
    const candidate = decodeHtmlEntities(srcMatch[1].trim());
    const normalized = candidate.startsWith('//') ? `https:${candidate}` : candidate;
    return {
      targetUrl: isSafeExternalHttpUrl(normalized) ? normalized : null,
      wasEmbedSnippet: true,
    };
  }

  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (isSafeExternalHttpUrl(normalized)) {
    return { targetUrl: normalized, wasEmbedSnippet: false };
  }

  // Extract first http(s) URL inside arbitrary pasted text
  const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch?.[0] && isSafeExternalHttpUrl(urlMatch[0])) {
    return { targetUrl: urlMatch[0], wasEmbedSnippet: false };
  }

  return { targetUrl: null, wasEmbedSnippet: false };
}

export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\\\//g, '/')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&');
}

export function inferStreamFormat(
  url: string,
  mimeType = ''
): { kind: ExtractedStreamKind; formatLabel: string; isDirectDownload: boolean } {
  const cleanUrl = url.split('?')[0].split('#')[0].toLowerCase();
  const mime = mimeType.toLowerCase();

  if (cleanUrl.endsWith('.m3u8') || mime.includes('mpegurl') || mime.includes('m3u8')) {
    return { kind: 'hls', formatLabel: 'HLS -> MP4', isDirectDownload: true };
  }
  if (cleanUrl.endsWith('.mpd') || mime.includes('dash+xml')) {
    return { kind: 'dash', formatLabel: 'DASH -> MP4 (FFmpeg)', isDirectDownload: true };
  }
  if (cleanUrl.endsWith('.webm') || mime.includes('video/webm')) {
    return { kind: 'webm', formatLabel: 'WEBM', isDirectDownload: true };
  }
  if (cleanUrl.endsWith('.mkv') || mime.includes('matroska')) {
    return { kind: 'mkv', formatLabel: 'MKV', isDirectDownload: true };
  }
  if (
    cleanUrl.endsWith('.ts') ||
    cleanUrl.endsWith('.m2ts') ||
    cleanUrl.endsWith('.flv') ||
    cleanUrl.endsWith('.avi')
  ) {
    return { kind: 'mp4', formatLabel: 'VIDEO -> MP4 (FFmpeg)', isDirectDownload: true };
  }
  if (
    cleanUrl.endsWith('.mp3') ||
    cleanUrl.endsWith('.m4a') ||
    cleanUrl.endsWith('.aac') ||
    cleanUrl.endsWith('.opus') ||
    cleanUrl.endsWith('.flac') ||
    cleanUrl.endsWith('.ogg') ||
    cleanUrl.endsWith('.wav') ||
    mime.startsWith('audio/')
  ) {
    return { kind: 'audio', formatLabel: 'AUDIO', isDirectDownload: true };
  }
  if (
    cleanUrl.endsWith('.mp4') ||
    cleanUrl.endsWith('.m4v') ||
    cleanUrl.endsWith('.mov') ||
    mime.startsWith('video/')
  ) {
    return { kind: 'mp4', formatLabel: 'MP4', isDirectDownload: true };
  }

  return { kind: 'mp4', formatLabel: 'VIDEO', isDirectDownload: true };
}

export function inferQualityFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('2160') || lower.includes('4k')) return '4K UHD';
  if (lower.includes('1440')) return '1440p QHD';
  if (lower.includes('1080')) return '1080p HD';
  if (lower.includes('720')) return '720p HD';
  if (lower.includes('480')) return '480p SD';
  if (lower.includes('360')) return '360p';
  return 'Source Quality';
}

export function sanitizeDownloadFilename(title: string, kind: ExtractedStreamKind): string {
  const base = title
    .replace(/[^a-zA-Z0-9._\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64) || 'mx_studio_video';

  const extMap: Record<ExtractedStreamKind, string> = {
    mp4: 'mp4',
    webm: 'webm',
    mkv: 'mkv',
    hls: 'mp4',
    dash: 'mp4',
    audio: 'm4a',
    embed: 'mp4',
    ytdlp: 'mp4',
  };
  const ext = extMap[kind];
  if (base.toLowerCase().endsWith(`.${ext}`)) {
    return base;
  }
  return `${base}.${ext}`;
}

export function sanitizeDownloadFilenameForMode(
  title: string,
  mode: DownloadFormatMode,
  fallbackKind: ExtractedStreamKind
): string {
  if (mode === 'auto') {
    return sanitizeDownloadFilename(title, fallbackKind);
  }
  const cleanTitle = title.replace(/\.(mp4|mkv|webm|mp3|m4a|flv|ts|mov|avi)$/i, '');
  const base = cleanTitle
    .replace(/[^a-zA-Z0-9._\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64) || 'mx_studio_media';

  const modeExtMap: Record<Exclude<DownloadFormatMode, 'auto'>, string> = {
    'video-mp4': 'mp4',
    'video-mkv': 'mkv',
    'audio-mp3': 'mp3',
    'audio-m4a': 'm4a',
  };
  const ext = modeExtMap[mode];
  return `${base}.${ext}`;
}

function resolveUrlSafe(raw: string, baseUrl: string): string | null {
  try {
    const decoded = decodeHtmlEntities(raw.trim());
    if (!decoded || decoded.startsWith('data:') || decoded.startsWith('blob:') || decoded.startsWith('javascript:')) {
      return null;
    }
    const resolved = new URL(decoded, baseUrl).toString();
    return isSafeExternalHttpUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export function extractMediaFromHtml(html: string, baseUrl: string): {
  pageTitle: string;
  embedUrls: string[];
  streams: ExtractedVideoStream[];
} {
  const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const titleTagMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pageTitle = decodeHtmlEntities(
    (ogTitleMatch?.[1] || titleTagMatch?.[1] || 'Extracted Video').trim()
  );

  const seenUrls = new Set<string>();
  const streams: ExtractedVideoStream[] = [];
  const embedSet = new Set<string>();

  const pushStream = (rawUrl: string, labelPrefix = '') => {
    const resolved = resolveUrlSafe(rawUrl, baseUrl);
    if (!resolved || seenUrls.has(resolved)) return;
    seenUrls.add(resolved);

    const { kind, formatLabel, isDirectDownload } = inferStreamFormat(resolved);
    const quality = inferQualityFromUrl(resolved);
    streams.push({
      id: `stream-${streams.length + 1}`,
      url: resolved,
      title: labelPrefix ? `${pageTitle} (${labelPrefix})` : pageTitle,
      formatLabel,
      kind,
      qualityLabel: quality,
      referer: baseUrl,
      isDirectDownload,
    });
  };

  // 1. OpenGraph & Twitter video meta tags
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:video(?::url|:secure_url)?|twitter:player:stream)["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:video(?::url|:secure_url)?|twitter:player:stream)["']/gi,
  ];
  for (const regex of metaPatterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) !== null) {
      if (m[1]) pushStream(m[1], 'Meta');
    }
  }

  // 2. HTML5 <video> and <source> elements
  const mediaTagRegex = /<(?:video|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  let mediaMatch: RegExpExecArray | null;
  while ((mediaMatch = mediaTagRegex.exec(html)) !== null) {
    if (mediaMatch[1]) pushStream(mediaMatch[1]);
  }

  // 3. JSON-LD contentUrl
  const jsonLdContentRegex = /"contentUrl"\s*:\s*"([^"]+)"/gi;
  let jsonMatch: RegExpExecArray | null;
  while ((jsonMatch = jsonLdContentRegex.exec(html)) !== null) {
    if (jsonMatch[1]) pushStream(jsonMatch[1], 'JSON-LD');
  }

  // 4. Direct media URLs embedded in inline JS / config objects (including escaped slashes)
  const unescapedHtml = html.replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
  const rawMediaRegex =
    /https?:\/\/[^\s"'<>\\`]+?\.(?:mp4|m4v|webm|mkv|mov|ts|m2ts|flv|avi|m3u8|mpd|mp3|m4a|aac|opus|flac|wav)(?:\?[^\s"'<>\\`]*)?/gi;
  let rawMatch: RegExpExecArray | null;
  while ((rawMatch = rawMediaRegex.exec(unescapedHtml)) !== null) {
    if (rawMatch[0]) pushStream(rawMatch[0]);
  }

  // 5. Embedded iframes & twitter:player / embedUrl
  const iframeRegex = /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
  let iframeMatch: RegExpExecArray | null;
  while ((iframeMatch = iframeRegex.exec(html)) !== null) {
    const resolved = iframeMatch[1] ? resolveUrlSafe(iframeMatch[1], baseUrl) : null;
    if (resolved) embedSet.add(resolved);
  }
  const embedJsonRegex = /"embedUrl"\s*:\s*"([^"]+)"/gi;
  let embedJsonMatch: RegExpExecArray | null;
  while ((embedJsonMatch = embedJsonRegex.exec(unescapedHtml)) !== null) {
    const resolved = embedJsonMatch[1] ? resolveUrlSafe(embedJsonMatch[1], baseUrl) : null;
    if (resolved) embedSet.add(resolved);
  }

  return {
    pageTitle,
    embedUrls: Array.from(embedSet),
    streams,
  };
}
