export type ExtractedStreamKind = 'mp4' | 'webm' | 'mkv' | 'hls' | 'dash' | 'audio' | 'embed';

export interface ExtractedVideoStream {
  id: string;
  url: string;
  title: string;
  formatLabel: string;
  kind: ExtractedStreamKind;
  qualityLabel: string;
  referer?: string;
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

const PRIVATE_HOST_REGEX =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|\[?fe80:|\[?fc00:|\[?fd)/i;

export function isSafeExternalHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_HOST_REGEX.test(host)) {
      return false;
    }
    if (host.startsWith('172.')) {
      const secondOctet = Number(host.split('.')[1]);
      if (secondOctet >= 16 && secondOctet <= 31) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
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
    return { kind: 'hls', formatLabel: 'HLS -> MP4 (FFmpeg)', isDirectDownload: true };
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
    cleanUrl.endsWith('.mp3') ||
    cleanUrl.endsWith('.m4a') ||
    cleanUrl.endsWith('.aac') ||
    cleanUrl.endsWith('.opus') ||
    cleanUrl.endsWith('.flac') ||
    cleanUrl.endsWith('.ogg') ||
    cleanUrl.endsWith('.wav') ||
    cleanUrl.endsWith('.wma') ||
    mime.startsWith('audio/')
  ) {
    return { kind: 'audio', formatLabel: 'AUDIO', isDirectDownload: true };
  }
  if (
    cleanUrl.endsWith('.mp4') ||
    cleanUrl.endsWith('.m4v') ||
    cleanUrl.endsWith('.mov') ||
    cleanUrl.endsWith('.ts') ||
    cleanUrl.endsWith('.m2ts') ||
    cleanUrl.endsWith('.avi') ||
    cleanUrl.endsWith('.flv') ||
    cleanUrl.endsWith('.wmv') ||
    cleanUrl.endsWith('.3gp') ||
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

export function sanitizeDownloadFilename(
  title: string,
  kind: ExtractedStreamKind,
  audioOnlyFormat?: 'mp3' | 'm4a'
): string {
  const base = title
    .replace(/[^a-zA-Z0-9._\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64) || 'mx_studio_video';

  if (audioOnlyFormat) {
    const cleanBase = base.replace(/\.(mp4|m4v|webm|mkv|mov|ts|m3u8|mpd)$/i, '');
    return cleanBase.toLowerCase().endsWith(`.${audioOnlyFormat}`)
      ? cleanBase
      : `${cleanBase}.${audioOnlyFormat}`;
  }

  const extMap: Record<ExtractedStreamKind, string> = {
    mp4: 'mp4',
    webm: 'webm',
    mkv: 'mkv',
    hls: 'mp4',
    dash: 'mp4',
    audio: 'm4a',
    embed: 'mp4',
  };
  const ext = extMap[kind];
  if (base.toLowerCase().endsWith(`.${ext}`)) {
    return base;
  }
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

  // 1. OpenGraph & Twitter video/audio meta tags
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:video(?::url|:secure_url)?|og:audio(?::url|:secure_url)?|twitter:player:stream)["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:video(?::url|:secure_url)?|og:audio(?::url|:secure_url)?|twitter:player:stream)["']/gi,
  ];
  for (const regex of metaPatterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) !== null) {
      if (m[1]) pushStream(m[1], 'Meta');
    }
  }

  // 2. HTML5 <video>, <audio>, and <source> elements
  const mediaTagRegex = /<(?:video|audio|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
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
    /https?:\/\/[^\s"'<>\\`]+?\.(?:mp4|m4v|webm|mkv|mov|avi|flv|ts|m2ts|m3u8|mpd|mp3|m4a|aac|opus|flac|wav)(?:\?[^\s"'<>\\`]*)?/gi;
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
