import type { MediaItem } from '../types/media';
import { isSafeExternalHttpUrl } from './videoExtractor';

export interface LiveTvSourcePreset {
  id: string;
  label: string;
  description: string;
  url: string;
}

export const DEFAULT_TAMIL_IPTV_SOURCE: LiveTvSourcePreset = {
  id: 'iptv-org-tamil',
  label: 'iptv-org Tamil (GitHub)',
  description: 'Open-source community Tamil live TV channels from iptv-org/iptv',
  url: 'https://iptv-org.github.io/iptv/languages/tam.m3u',
};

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
  format: 'hls' | 'dash' | 'stream';
  tvgId?: string;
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

function extractDisplayTitleAndQuality(rawName: string): { name: string; quality?: string } {
  const qualityMatch = rawName.match(/\b(2160p|1080p|720p|576p|480p|360p|4K|FHD|HD|SD)\b/i);
  const cleaned = rawName
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\((?:2160p|1080p|720p|576p|480p|360p|Geo-blocked|Not 24\/7)\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return {
    name: cleaned || rawName.trim() || 'Tamil Channel',
    quality: qualityMatch ? qualityMatch[1] : undefined,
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
  return primary;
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

/**
 * Parses an M3U / M3U8 IPTV playlist (e.g. iptv-org tam.m3u) into normalized LiveTvChannel objects.
 */
export function parseM3uPlaylist(content: string, language = 'Tamil'): LiveTvChannel[] {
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

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) continue;

    if (line.startsWith('#EXTINF:')) {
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

    if (line.startsWith('#')) continue;

    if (!isSafeExternalHttpUrl(line)) {
      pendingMeta = null;
      pendingReferer = undefined;
      pendingUserAgent = undefined;
      continue;
    }

    if (seenUrls.has(line)) {
      pendingMeta = null;
      pendingReferer = undefined;
      pendingUserAgent = undefined;
      continue;
    }
    seenUrls.add(line);

    const meta = pendingMeta ?? '';
    const attrs = parseExtInfAttributes(meta);
    const commaIdx = meta.indexOf(',');
    const rawName = commaIdx >= 0 ? meta.slice(commaIdx + 1).trim() : '';
    const { name, quality } = extractDisplayTitleAndQuality(rawName || 'Tamil Channel');
    const logoUrl =
      attrs['tvg-logo'] && isSafeExternalHttpUrl(attrs['tvg-logo']) ? attrs['tvg-logo'] : undefined;
    const group = normalizeGroupTitle(attrs['group-title']);
    const format = detectStreamFormat(line);

    channels.push({
      id: hashChannelId(`${attrs['tvg-id'] || name}::${line}`),
      name,
      streamUrl: line,
      logoUrl,
      group,
      quality,
      language,
      referer: pendingReferer && isSafeExternalHttpUrl(pendingReferer) ? pendingReferer : undefined,
      userAgent: pendingUserAgent || undefined,
      format,
      tvgId: attrs['tvg-id'] || undefined,
    });

    pendingMeta = null;
    pendingReferer = undefined;
    pendingUserAgent = undefined;
  }

  return channels;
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
    audioTracks: ['Tamil Live Audio'],
    defaultSubtitles: [],
  };
}
