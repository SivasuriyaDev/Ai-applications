import express from 'express';
import path from 'path';
import { spawn } from 'child_process';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  extractFacebookMediaFromHtml,
  extractInstagramMediaFromHtml,
  extractInstagramShortcode,
  extractMediaFromHtml,
  extractTwitterStatusInfo,
  extractYouTubeVideoId,
  inferQualityFromUrl,
  inferStreamFormat,
  isFacebookVideoUrl,
  isSafeExternalHttpUrl,
  parseDownloaderInput,
  sanitizeDownloadFilename,
  type ExtractedVideoStream,
} from './src/utils/videoExtractor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

const sanitizeHeaderValue = (val?: string): string | undefined => {
  if (typeof val !== 'string') return undefined;
  const cleaned = val.replace(/[\r\n\0]/g, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 4096) : undefined;
};

function buildUpstreamHeaders(
  targetUrl: string,
  referer?: string,
  cookie?: string,
  authHeader?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const safeReferer = sanitizeHeaderValue(referer);
  if (safeReferer && isSafeExternalHttpUrl(safeReferer)) {
    try {
      const refOrigin = new URL(safeReferer).origin;
      const targetOrigin = new URL(targetUrl).origin;
      if (refOrigin !== targetOrigin) {
        headers.Referer = safeReferer;
      }
    } catch {
      // Ignore origin parse errors
    }
  }
  const safeCookie = sanitizeHeaderValue(cookie);
  if (safeCookie) headers.Cookie = safeCookie;
  const safeAuth = sanitizeHeaderValue(authHeader);
  if (safeAuth) headers.Authorization = safeAuth;
  return headers;
}

function buildFfmpegHeaderString(
  referer?: string,
  cookie?: string,
  authHeader?: string
): string {
  const lines = [`User-Agent: ${BROWSER_USER_AGENT}`];
  const safeReferer = sanitizeHeaderValue(referer);
  if (safeReferer && isSafeExternalHttpUrl(safeReferer)) {
    lines.push(`Referer: ${safeReferer}`);
  }
  const safeCookie = sanitizeHeaderValue(cookie);
  if (safeCookie) lines.push(`Cookie: ${safeCookie}`);
  const safeAuth = sanitizeHeaderValue(authHeader);
  if (safeAuth) lines.push(`Authorization: ${safeAuth}`);
  return `${lines.join('\r\n')}\r\n`;
}

async function fetchWithRefererFallback(
  url: string,
  referer?: string,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
  cookie?: string,
  authHeader?: string
): Promise<Response> {
  const firstHeaders = {
    ...buildUpstreamHeaders(url, referer, cookie, authHeader),
    ...extraHeaders,
  };
  const firstRes = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: firstHeaders,
  });
  if ((firstRes.status === 401 || firstRes.status === 403) && firstHeaders.Referer) {
    await firstRes.body?.cancel();
    return fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal,
      headers: { ...buildUpstreamHeaders(url, undefined, cookie, authHeader), ...extraHeaders },
    });
  }
  return firstRes;
}

async function fetchUrlMetadataAndHtml(
  url: string,
  referer?: string,
  cookie?: string,
  authHeader?: string
): Promise<{
  finalUrl: string;
  contentType: string;
  contentLength?: number;
  html?: string;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetchWithRefererFallback(
      url,
      referer,
      undefined,
      controller.signal,
      cookie,
      authHeader
    );

    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `Access denied (HTTP ${response.status}). For paid/member videos, provide your Cookie or Authorization header.`
        );
      }
      throw new Error(`Upstream returned HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    const lenHeader = response.headers.get('content-length');
    const contentLength = lenHeader ? Number(lenHeader) : undefined;
    const finalUrl = response.url || url;

    // If upstream is already a direct video/audio/HLS/DASH stream, cancel body and return directly
    const lowerType = contentType.toLowerCase();
    if (
      lowerType.startsWith('video/') ||
      lowerType.startsWith('audio/') ||
      lowerType.includes('mpegurl') ||
      lowerType.includes('dash+xml') ||
      lowerType.includes('octet-stream')
    ) {
      await response.body?.cancel();
      return { finalUrl, contentType, contentLength };
    }

    const rawText = await response.text();
    const trimmed = rawText.slice(0, 1_500_000);
    return { finalUrl, contentType, contentLength, html: trimmed };
  } finally {
    clearTimeout(timeout);
  }
}

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function extractTwitterStreams(
  user: string,
  tweetId: string
): Promise<{ pageTitle: string; streams: ExtractedVideoStream[] } | null> {
  const streams: ExtractedVideoStream[] = [];
  const seen = new Set<string>();
  let pageTitle = `X Video ${tweetId}`;

  // 1. Primary: FxTwitter public API (no login needed)
  try {
    const res = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${tweetId}`, {
      headers: { 'User-Agent': 'MXStudio/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        tweet?: {
          text?: string;
          author?: { name?: string; screen_name?: string };
          media?: {
            videos?: Array<{
              url?: string;
              variants?: Array<{ url?: string; bitrate?: number; content_type?: string }>;
            }>;
          };
        };
      };
      const author = data.tweet?.author?.name || data.tweet?.author?.screen_name || user;
      const snippet = (data.tweet?.text || '').replace(/https?:\/\/\S+/g, '').trim().slice(0, 50);
      pageTitle = snippet ? `${author}: ${snippet}` : `${author} X Video`;

      const videos = data.tweet?.media?.videos || [];
      for (const vid of videos) {
        const variants = (vid.variants || [])
          .filter((v) => v.url && isSafeExternalHttpUrl(v.url))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

        for (const variant of variants) {
          if (!variant.url || seen.has(variant.url)) continue;
          seen.add(variant.url);
          const fmt = inferStreamFormat(variant.url, variant.content_type || '');
          const bitrateKbps = variant.bitrate ? Math.round(variant.bitrate / 1000) : 0;
          const q =
            fmt.kind === 'hls'
              ? 'Adaptive HLS'
              : bitrateKbps >= 5000
                ? '1080p HD'
                : bitrateKbps >= 1500
                  ? '720p HD'
                  : bitrateKbps >= 600
                    ? '480p SD'
                    : inferQualityFromUrl(variant.url);
          streams.push({
            id: `x-${streams.length + 1}`,
            url: variant.url,
            title: pageTitle,
            formatLabel: fmt.formatLabel,
            kind: fmt.kind,
            qualityLabel: q,
            referer: `https://x.com/${user}/status/${tweetId}`,
            isDirectDownload: true,
          });
        }
        if (vid.url && isSafeExternalHttpUrl(vid.url) && !seen.has(vid.url)) {
          seen.add(vid.url);
          streams.push({
            id: `x-${streams.length + 1}`,
            url: vid.url,
            title: pageTitle,
            formatLabel: 'MP4',
            kind: 'mp4',
            qualityLabel: inferQualityFromUrl(vid.url),
            referer: `https://x.com/${user}/status/${tweetId}`,
            isDirectDownload: true,
          });
        }
      }
      if (streams.length > 0) return { pageTitle, streams };
    }
  } catch {
    // Fall through to Twitter Syndication
  }

  // 2. Fallback: Twitter CDN Syndication API (no login needed)
  try {
    const res = await fetch(
      `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&token=4c2dd2s`,
      {
        headers: { 'User-Agent': DESKTOP_CHROME_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        text?: string;
        user?: { name?: string };
        video?: { variants?: Array<{ src?: string; type?: string }> };
        mediaDetails?: Array<{
          video_info?: { variants?: Array<{ url?: string; bitrate?: number; content_type?: string }> };
        }>;
      };
      if (data.user?.name) {
        pageTitle = `${data.user.name} X Video`;
      }
      for (const detail of data.mediaDetails || []) {
        const variants = (detail.video_info?.variants || [])
          .filter((v) => v.url && isSafeExternalHttpUrl(v.url))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        for (const variant of variants) {
          if (!variant.url || seen.has(variant.url)) continue;
          seen.add(variant.url);
          const fmt = inferStreamFormat(variant.url, variant.content_type || '');
          streams.push({
            id: `x-${streams.length + 1}`,
            url: variant.url,
            title: pageTitle,
            formatLabel: fmt.formatLabel,
            kind: fmt.kind,
            qualityLabel: inferQualityFromUrl(variant.url),
            referer: `https://x.com/${user}/status/${tweetId}`,
            isDirectDownload: true,
          });
        }
      }
      for (const v of data.video?.variants || []) {
        if (!v.src || !isSafeExternalHttpUrl(v.src) || seen.has(v.src)) continue;
        seen.add(v.src);
        const fmt = inferStreamFormat(v.src, v.type || '');
        streams.push({
          id: `x-${streams.length + 1}`,
          url: v.src,
          title: pageTitle,
          formatLabel: fmt.formatLabel,
          kind: fmt.kind,
          qualityLabel: inferQualityFromUrl(v.src),
          referer: `https://x.com/${user}/status/${tweetId}`,
          isDirectDownload: true,
        });
      }
      if (streams.length > 0) return { pageTitle, streams };
    }
  } catch {
    // Ignore
  }

  return null;
}

async function extractFacebookStreams(
  targetUrl: string,
  cookie?: string
): Promise<{ pageTitle: string; finalUrl: string; streams: ExtractedVideoStream[] } | null> {
  const navHeaders: Record<string, string> = {
    'User-Agent': DESKTOP_CHROME_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-Dest': 'document',
    ...(cookie ? { Cookie: cookie } : {}),
  };

  let finalUrl = targetUrl;
  const candidatePages = [targetUrl];
  let bestTitle = 'Facebook Video';
  const combined: ExtractedVideoStream[] = [];
  const seen = new Set<string>();

  try {
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      headers: navHeaders,
      signal: AbortSignal.timeout(12000),
    });
    finalUrl = res.url || targetUrl;
    if (res.ok) {
      const html = (await res.text()).slice(0, 1_800_000);
      const parsed = extractFacebookMediaFromHtml(html, finalUrl);
      bestTitle = parsed.pageTitle;
      for (const s of parsed.streams) {
        if (!seen.has(s.url)) {
          seen.add(s.url);
          combined.push({ ...s, id: `fb-${combined.length + 1}` });
        }
      }
    }
  } catch {
    // Continue to plugin fallback
  }

  if (combined.length === 0) {
    try {
      const pluginUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(finalUrl)}&show_text=0`;
      candidatePages.push(pluginUrl);
      const pluginRes = await fetch(pluginUrl, {
        redirect: 'follow',
        headers: navHeaders,
        signal: AbortSignal.timeout(10000),
      });
      if (pluginRes.ok) {
        const html = (await pluginRes.text()).slice(0, 1_500_000);
        const parsed = extractFacebookMediaFromHtml(html, finalUrl);
        if (parsed.pageTitle !== 'Facebook Video') bestTitle = parsed.pageTitle;
        for (const s of parsed.streams) {
          if (!seen.has(s.url)) {
            seen.add(s.url);
            combined.push({ ...s, id: `fb-${combined.length + 1}` });
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  return combined.length > 0 ? { pageTitle: bestTitle, finalUrl, streams: combined } : null;
}

async function extractInstagramStreams(
  targetUrl: string,
  shortcode: string,
  userCookie?: string
): Promise<{ pageTitle: string; streams: ExtractedVideoStream[] } | null> {
  const streams: ExtractedVideoStream[] = [];
  const seen = new Set<string>();
  let pageTitle = `Instagram ${shortcode}`;

  const addStream = (url: string, quality: string) => {
    if (!isSafeExternalHttpUrl(url) || seen.has(url)) return;
    seen.add(url);
    streams.push({
      id: `ig-${streams.length + 1}`,
      url,
      title: pageTitle,
      formatLabel: 'MP4',
      kind: 'mp4',
      qualityLabel: quality,
      referer: `https://www.instagram.com/p/${shortcode}/`,
      isDirectDownload: true,
    });
  };

  // 1. Check /embed/captioned/ HTML directly (often returns full JSON without login)
  try {
    const emRes = await fetch(`https://www.instagram.com/p/${shortcode}/embed/captioned/`, {
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(userCookie ? { Cookie: userCookie } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    if (emRes.ok) {
      const html = await emRes.text();
      const parsed = extractInstagramMediaFromHtml(html, targetUrl);
      pageTitle = parsed.pageTitle;
      for (const s of parsed.streams) {
        addStream(s.url, s.qualityLabel);
      }
      if (streams.length > 0) return { pageTitle, streams };
    }
  } catch {
    // Continue to guest GraphQL
  }

  // 2. Acquire anonymous guest CSRF / LSD tokens and query Instagram GraphQL API
  try {
    const initRes = await fetch(`https://www.instagram.com/p/${shortcode}/`, {
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(userCookie ? { Cookie: userCookie } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    const initHtml = initRes.ok ? await initRes.text() : '';
    if (initHtml) {
      const parsedHtml = extractInstagramMediaFromHtml(initHtml, targetUrl);
      if (parsedHtml.pageTitle !== 'Instagram Video') pageTitle = parsedHtml.pageTitle;
      for (const s of parsedHtml.streams) {
        addStream(s.url, s.qualityLabel);
      }
      if (streams.length > 0) return { pageTitle, streams };
    }

    const setCookies =
      typeof (initRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (initRes.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
        : [];
    const cookiePairs: string[] = [];
    let csrf = '';
    for (const rawCookie of setCookies) {
      const kv = rawCookie.split(';')[0]?.trim();
      if (kv) cookiePairs.push(kv);
      if (kv?.startsWith('csrftoken=')) csrf = kv.slice('csrftoken='.length);
    }
    if (!csrf) {
      csrf = initHtml.match(/"csrf_token"\s*:\s*"([^"]+)"/)?.[1] || '';
      if (csrf) cookiePairs.push(`csrftoken=${csrf}`);
    }
    const lsd = initHtml.match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1] || 'AVqbxe3J_YA';
    const mergedCookie = [cookiePairs.join('; '), userCookie].filter(Boolean).join('; ');

    for (const docId of ['10015901848480474', '8845758582119845']) {
      const form = new URLSearchParams({
        variables: JSON.stringify({
          shortcode,
          fetch_tagged_user_count: null,
          hoisted_comment_id: null,
          hoisted_reply_id: null,
        }),
        doc_id: docId,
        lsd,
      });
      const gqlRes = await fetch('https://www.instagram.com/api/graphql', {
        method: 'POST',
        headers: {
          'User-Agent': DESKTOP_CHROME_UA,
          'X-IG-App-ID': '936619743392459',
          'X-CSRFToken': csrf,
          'X-FB-LSD': lsd,
          'X-ASBD-ID': '129477',
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://www.instagram.com/p/${shortcode}/`,
          Origin: 'https://www.instagram.com',
          ...(mergedCookie ? { Cookie: mergedCookie } : {}),
        },
        body: form.toString(),
        signal: AbortSignal.timeout(10000),
      });
      if (!gqlRes.ok) continue;
      const text = await gqlRes.text();
      if (!text.trim().startsWith('{')) continue;
      const json = JSON.parse(text) as {
        data?: {
          xdt_shortcode_media?: {
            video_url?: string;
            video_versions?: Array<{ url?: string; width?: number; height?: number }>;
            edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> };
            edge_sidecar_to_children?: {
              edges?: Array<{ node?: { video_url?: string } }>;
            };
          };
        };
      };
      const media = json.data?.xdt_shortcode_media;
      const caption = media?.edge_media_to_caption?.edges?.[0]?.node?.text?.trim().slice(0, 60);
      if (caption) pageTitle = caption;
      if (media?.video_url) addStream(media.video_url, 'Original HD');
      for (const ver of media?.video_versions || []) {
        if (ver.url) addStream(ver.url, ver.width && ver.height ? `${ver.width}x${ver.height}` : 'HD');
      }
      for (const child of media?.edge_sidecar_to_children?.edges || []) {
        if (child.node?.video_url) addStream(child.node.video_url, 'Carousel HD');
      }
      if (streams.length > 0) return { pageTitle, streams };
    }
  } catch {
    // Ignore
  }

  return null;
}

async function extractYouTubeStreams(
  videoId: string,
  targetUrl: string,
  cookie?: string
): Promise<{ pageTitle: string; streams: ExtractedVideoStream[]; botBlocked?: boolean }> {
  let visitorData = '';
  let apiKey = '';
  let pageTitle = `YouTube Video (${videoId})`;
  let botBlocked = false;

  // Fetch embed HTML to obtain current visitorData & Innertube API key
  try {
    const embedRes = await fetch(`https://www.youtube.com/embed/${videoId}`, {
      headers: {
        'User-Agent': DESKTOP_CHROME_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    if (embedRes.ok) {
      const embedHtml = await embedRes.text();
      visitorData = embedHtml.match(/"visitorData"\s*:\s*"([^"]+)"/)?.[1] || '';
      apiKey = embedHtml.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1] || '';
      const tMatch = embedHtml.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
      if (tMatch) pageTitle = tMatch.replace(/\s*-\s*YouTube$/i, '').trim() || pageTitle;
    }
  } catch {
    // Ignore and try Innertube clients directly
  }

  interface YtFormat {
    itag?: number;
    url?: string;
    mimeType?: string;
    qualityLabel?: string;
    bitrate?: number;
    contentLength?: string;
  }

  interface YtPlayerResponse {
    playabilityStatus?: { status?: string; reason?: string };
    videoDetails?: { title?: string; author?: string };
    streamingData?: {
      formats?: YtFormat[];
      adaptiveFormats?: YtFormat[];
      hlsManifestUrl?: string;
    };
  }

  const parseStreamingData = (pr: YtPlayerResponse): ExtractedVideoStream[] => {
    const out: ExtractedVideoStream[] = [];
    const seen = new Set<string>();
    if (pr.videoDetails?.title) pageTitle = pr.videoDetails.title;

    const fmts = pr.streamingData?.formats || [];
    const afmts = pr.streamingData?.adaptiveFormats || [];
    const bestM4aAudio = afmts
      .filter((f) => f.url && (f.mimeType || '').toLowerCase().includes('audio/mp4'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];

    // 1. Muxed MP4 streams (complete video + audio)
    for (const f of fmts) {
      if (!f.url || !isSafeExternalHttpUrl(f.url) || seen.has(f.url)) continue;
      seen.add(f.url);
      out.push({
        id: `yt-${out.length + 1}`,
        url: f.url,
        title: pageTitle,
        formatLabel: 'MP4',
        kind: 'mp4',
        qualityLabel: f.qualityLabel || '360p/720p',
        referer: targetUrl,
        sizeBytes: f.contentLength ? Number(f.contentLength) : undefined,
        isDirectDownload: true,
      });
    }

    // 2. High-res adaptive MP4 video streams (auto-muxed with bestM4aAudio via FFmpeg)
    const highVideo = afmts
      .filter(
        (f) =>
          f.url &&
          (f.mimeType || '').toLowerCase().includes('video/mp4') &&
          bestM4aAudio?.url &&
          !seen.has(f.url)
      )
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
      .slice(0, 3);

    for (const f of highVideo) {
      if (!f.url || !isSafeExternalHttpUrl(f.url)) continue;
      seen.add(f.url);
      out.push({
        id: `yt-${out.length + 1}`,
        url: f.url,
        audioTrackUrl: bestM4aAudio?.url,
        title: pageTitle,
        formatLabel: 'MP4 (FFmpeg Mux)',
        kind: 'mp4',
        qualityLabel: `${f.qualityLabel || 'HD'} + Audio`,
        referer: targetUrl,
        sizeBytes: f.contentLength ? Number(f.contentLength) : undefined,
        isDirectDownload: true,
      });
    }

    // 3. Best Audio stream
    if (bestM4aAudio?.url && isSafeExternalHttpUrl(bestM4aAudio.url) && !seen.has(bestM4aAudio.url)) {
      seen.add(bestM4aAudio.url);
      out.push({
        id: `yt-${out.length + 1}`,
        url: bestM4aAudio.url,
        title: pageTitle,
        formatLabel: 'M4A Audio',
        kind: 'audio',
        qualityLabel: bestM4aAudio.bitrate
          ? `${Math.round(bestM4aAudio.bitrate / 1000)} kbps`
          : 'Audio',
        referer: targetUrl,
        sizeBytes: bestM4aAudio.contentLength ? Number(bestM4aAudio.contentLength) : undefined,
        isDirectDownload: true,
      });
    }

    if (pr.streamingData?.hlsManifestUrl && isSafeExternalHttpUrl(pr.streamingData.hlsManifestUrl)) {
      out.push({
        id: `yt-${out.length + 1}`,
        url: pr.streamingData.hlsManifestUrl,
        title: pageTitle,
        formatLabel: 'HLS -> MP4 (FFmpeg)',
        kind: 'hls',
        qualityLabel: 'Auto HLS',
        referer: targetUrl,
        isDirectDownload: true,
      });
    }
    return out;
  };

  const clients = [
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.61.48',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      extra: { androidSdkVersion: 32 },
    },
    {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      extra: {},
    },
    {
      clientName: 'TVHTML5',
      clientVersion: '7.20250312.16.00',
      ua: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
      extra: {},
    },
    {
      clientName: 'MWEB',
      clientVersion: '2.20250312.04.00',
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
      extra: {},
    },
  ];

  const playerEndpoint = apiKey
    ? `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}&prettyPrint=false`
    : 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';

  for (const c of clients) {
    try {
      const res = await fetch(playerEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': c.ua,
          ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: c.clientName,
              clientVersion: c.clientVersion,
              hl: 'en',
              gl: 'US',
              ...(visitorData ? { visitorData } : {}),
              ...c.extra,
            },
          },
        }),
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) continue;
      const pr = (await res.json()) as YtPlayerResponse;
      if (pr.playabilityStatus?.status === 'LOGIN_REQUIRED') {
        botBlocked = true;
      }
      const parsed = parseStreamingData(pr);
      if (parsed.length > 0) return { pageTitle, streams: parsed };
    } catch {
      // Try next Innertube client
    }
  }

  return { pageTitle, streams: [], botBlocked };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Inbuilt Video & Embedded Link Extractor
  app.post('/api/extract-video', async (req, res) => {
    try {
      const rawInput = typeof req.body?.input === 'string' ? req.body.input : '';
      const cookie = sanitizeHeaderValue(req.body?.cookie);
      const authHeader = sanitizeHeaderValue(req.body?.authHeader);

      const { targetUrl, wasEmbedSnippet } = parseDownloaderInput(rawInput);
      if (!targetUrl) {
        res.status(400).json({
          error: 'Enter a valid YouTube, Instagram, X/Twitter, Facebook, or direct media URL.',
        });
        return;
      }

      // Platform-specific no-login extractors for Twitter/X, Facebook, Instagram, and YouTube
      const twInfo = extractTwitterStatusInfo(targetUrl);
      if (twInfo) {
        const twResult = await extractTwitterStreams(twInfo.user, twInfo.id);
        if (twResult && twResult.streams.length > 0) {
          res.json({
            sourceUrl: targetUrl,
            pageTitle: twResult.pageTitle,
            embedUrls: [],
            streams: twResult.streams,
          });
          return;
        }
      }

      if (isFacebookVideoUrl(targetUrl)) {
        const fbResult = await extractFacebookStreams(targetUrl, cookie);
        if (fbResult && fbResult.streams.length > 0) {
          res.json({
            sourceUrl: fbResult.finalUrl,
            pageTitle: fbResult.pageTitle,
            embedUrls: [],
            streams: fbResult.streams,
          });
          return;
        }
      }

      const igShortcode = extractInstagramShortcode(targetUrl);
      if (igShortcode) {
        const igResult = await extractInstagramStreams(targetUrl, igShortcode, cookie);
        if (igResult && igResult.streams.length > 0) {
          res.json({
            sourceUrl: targetUrl,
            pageTitle: igResult.pageTitle,
            embedUrls: [],
            streams: igResult.streams,
          });
          return;
        }
      }

      const ytVideoId = extractYouTubeVideoId(targetUrl);
      if (ytVideoId) {
        const ytResult = await extractYouTubeStreams(ytVideoId, targetUrl, cookie);
        if (ytResult.streams.length > 0) {
          res.json({
            sourceUrl: targetUrl,
            pageTitle: ytResult.pageTitle,
            embedUrls: [`https://www.youtube.com/embed/${ytVideoId}`],
            streams: ytResult.streams,
          });
          return;
        }
        res.json({
          sourceUrl: targetUrl,
          pageTitle: ytResult.pageTitle,
          embedUrls: [`https://www.youtube.com/embed/${ytVideoId}`],
          streams: [],
          note: ytResult.botBlocked
            ? 'YouTube flagged the cloud server IP as automated traffic. In the MX Studio Android APK, Innertube runs directly from your phone network without login; on the web preview, paste an optional Cookie header below if needed.'
            : 'No direct YouTube stream returned for this video. Try the Android APK or preview embed.',
        });
        return;
      }

      const firstPass = await fetchUrlMetadataAndHtml(targetUrl, targetUrl, cookie, authHeader);
      const lowerCt = firstPass.contentType.toLowerCase();
      const isTextDocument =
        lowerCt.includes('text/html') ||
        lowerCt.includes('application/xhtml') ||
        (lowerCt.includes('xml') && !lowerCt.includes('dash+xml'));
      const looksDirectMedia =
        lowerCt.startsWith('video/') ||
        lowerCt.startsWith('audio/') ||
        lowerCt.includes('mpegurl') ||
        lowerCt.includes('dash+xml') ||
        (!isTextDocument &&
          /\.(mp4|m4v|webm|mkv|mov|avi|flv|wmv|ts|m2ts|3gp|m3u8|mpd|mp3|m4a|opus|flac|aac|ogg|wav)(\?|$)/i.test(
            firstPass.finalUrl
          ));

      if (!firstPass.html || looksDirectMedia) {
        const format = inferStreamFormat(firstPass.finalUrl, firstPass.contentType);
        const rawName =
          new URL(firstPass.finalUrl).pathname.split('/').filter(Boolean).pop() || 'Video Download';
        const directStream: ExtractedVideoStream = {
          id: 'stream-1',
          url: firstPass.finalUrl,
          title: decodeURIComponent(rawName),
          formatLabel: format.formatLabel,
          kind: format.kind,
          qualityLabel: inferQualityFromUrl(firstPass.finalUrl),
          referer: targetUrl,
          sizeBytes: firstPass.contentLength,
          isDirectDownload: format.isDirectDownload,
        };
        res.json({
          sourceUrl: firstPass.finalUrl,
          pageTitle: directStream.title,
          embedUrls: wasEmbedSnippet ? [firstPass.finalUrl] : [],
          streams: [directStream],
        });
        return;
      }

      const extracted = extractMediaFromHtml(firstPass.html, firstPass.finalUrl);
      const allStreams: ExtractedVideoStream[] = [...extracted.streams];
      const seen = new Set(allStreams.map((s) => s.url));
      const allEmbeds = new Set(extracted.embedUrls);
      if (wasEmbedSnippet) {
        allEmbeds.add(firstPass.finalUrl);
      }

      // Recursively inspect up to 3 embedded iframe URLs to extract hidden player streams
      for (const embedUrl of extracted.embedUrls.slice(0, 3)) {
        try {
          const nested = await fetchUrlMetadataAndHtml(
            embedUrl,
            firstPass.finalUrl,
            cookie,
            authHeader
          );
          if (!nested.html) {
            const fmt = inferStreamFormat(nested.finalUrl, nested.contentType);
            if (!seen.has(nested.finalUrl)) {
              seen.add(nested.finalUrl);
              allStreams.push({
                id: `stream-${allStreams.length + 1}`,
                url: nested.finalUrl,
                title: `${extracted.pageTitle} (Embedded)`,
                formatLabel: fmt.formatLabel,
                kind: fmt.kind,
                qualityLabel: inferQualityFromUrl(nested.finalUrl),
                referer: embedUrl,
                sizeBytes: nested.contentLength,
                isDirectDownload: fmt.isDirectDownload,
              });
            }
          } else {
            const nestedExtracted = extractMediaFromHtml(nested.html, nested.finalUrl);
            for (const s of nestedExtracted.streams) {
              if (!seen.has(s.url)) {
                seen.add(s.url);
                allStreams.push({
                  ...s,
                  id: `stream-${allStreams.length + 1}`,
                  title:
                    s.title === 'Extracted Video'
                      ? `${extracted.pageTitle} (Embed)`
                      : s.title,
                  referer: nested.finalUrl,
                });
              }
            }
          }
        } catch {
          // Ignore individual failing iframe frames and keep other extracted results
        }
      }

      const mentionsDrm = /widevine|fairplay|playready|eme|drm/i.test(firstPass.html);
      res.json({
        sourceUrl: firstPass.finalUrl,
        pageTitle: extracted.pageTitle,
        embedUrls: Array.from(allEmbeds),
        streams: allStreams,
        note:
          allStreams.length === 0 && mentionsDrm
            ? 'This page uses encrypted hardware DRM (Widevine/FairPlay) or requires a logged-in session Cookie. Hardware DRM streams cannot be decrypted.'
            : allStreams.length === 0 && allEmbeds.size > 0
              ? 'Embedded player detected. Add Session Cookie / Auth Header above if it is a paid/member stream, or use Preview Embed.'
              : allStreams.length === 0
                ? 'No direct downloadable streams found. For paid/member pages, paste your session Cookie or Authorization header above.'
                : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Extraction failed';
      res.status(502).json({ error: `Could not inspect URL: ${message}` });
    }
  });

  // Inbuilt FFmpeg Downloader: Supports Video (MP4/HLS/DASH/MKV/WebM/AVI/FLV/TS), Adaptive Video+Audio muxing, Audio Only (MP3/M4A), and Auth Cookies
  app.get('/api/download-video', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawAudioUrl = typeof req.query.audioUrl === 'string' ? req.query.audioUrl : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : 'mx_studio_video';
    const rawReferer = typeof req.query.referer === 'string' ? req.query.referer : undefined;
    const rawCookie = typeof req.query.cookie === 'string' ? req.query.cookie : undefined;
    const rawAuth = typeof req.query.authHeader === 'string' ? req.query.authHeader : undefined;
    const mode = req.query.mode === 'audio' ? 'audio' : 'video';
    const audioFormat = req.query.audioFormat === 'm4a' ? 'm4a' : 'mp3';

    if (!isSafeExternalHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid or restricted video URL.' });
      return;
    }

    const hasValidAudioUrl = Boolean(rawAudioUrl) && isSafeExternalHttpUrl(rawAudioUrl);
    const hasPairedAudio = mode === 'video' && hasValidAudioUrl;

    const format = inferStreamFormat(rawUrl);
    const cleanSourcePath = rawUrl.split('?')[0].split('#')[0].toLowerCase();
    const isLegacyTranscodeContainer = /\.(avi|flv|wmv)$/.test(cleanSourcePath);
    const isTsContainer = /\.(ts|m2ts)$/.test(cleanSourcePath);
    const filename = sanitizeDownloadFilename(
      rawTitle,
      format.kind,
      mode === 'audio' ? audioFormat : undefined
    );
    const ffHeaders = buildFfmpegHeaderString(rawReferer, rawCookie, rawAuth);

    const needsFfmpegVideoTransmux =
      mode === 'video' &&
      (hasPairedAudio ||
        format.kind === 'hls' ||
        format.kind === 'dash' ||
        isTsContainer ||
        isLegacyTranscodeContainer);

    if (mode === 'audio' || needsFfmpegVideoTransmux) {
      const audioInputUrl =
        mode === 'audio' && hasValidAudioUrl ? rawAudioUrl : rawUrl;
      const ffArgs: string[] = [
        '-loglevel',
        'error',
        '-headers',
        ffHeaders,
        '-i',
        mode === 'audio' ? audioInputUrl : rawUrl,
      ];

      if (hasPairedAudio && mode === 'video') {
        ffArgs.push('-headers', ffHeaders, '-i', rawAudioUrl);
      }

      if (mode === 'audio') {
        if (audioFormat === 'mp3') {
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          ffArgs.push('-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3', 'pipe:1');
        } else {
          res.setHeader('Content-Type', 'audio/mp4');
          res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          ffArgs.push(
            '-vn',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-movflags',
            'frag_keyframe+empty_moov',
            '-f',
            'mp4',
            'pipe:1'
          );
        }
      } else {
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        if (hasPairedAudio) {
          ffArgs.push(
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-shortest',
            '-movflags',
            'frag_keyframe+empty_moov',
            '-f',
            'mp4',
            'pipe:1'
          );
        } else if (isLegacyTranscodeContainer) {
          ffArgs.push(
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-movflags',
            'frag_keyframe+empty_moov',
            '-f',
            'mp4',
            'pipe:1'
          );
        } else {
          ffArgs.push(
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-movflags',
            'frag_keyframe+empty_moov',
            '-f',
            'mp4',
            'pipe:1'
          );
        }
      }

      const ff = spawn('ffmpeg', ffArgs);
      let stderrMsg = '';
      ff.stderr.on('data', (chunk: Buffer) => {
        if (stderrMsg.length < 1000) stderrMsg += chunk.toString();
      });

      req.on('close', () => {
        if (!ff.killed) ff.kill('SIGTERM');
      });

      ff.stdout.pipe(res);
      ff.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'FFmpeg engine unavailable.' });
        }
      });
      ff.on('close', (code) => {
        if (code !== 0 && !res.headersSent) {
          res.status(502).json({
            error: stderrMsg.trim()
              ? `FFmpeg failed: ${stderrMsg.trim()}`
              : 'FFmpeg could not process this stream. Check auth cookies or DRM protection.',
          });
        }
      });
      return;
    }

    try {
      const upstream = await fetchWithRefererFallback(
        rawUrl,
        rawReferer,
        undefined,
        undefined,
        rawCookie,
        rawAuth
      );

      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).json({
          error:
            upstream.status === 401 || upstream.status === 403
              ? `Access denied (HTTP ${upstream.status}). Add your Session Cookie or Authorization header.`
              : `Upstream returned HTTP ${upstream.status}`,
        });
        return;
      }

      const ct = upstream.headers.get('content-type') || 'application/octet-stream';
      const cl = upstream.headers.get('content-length');
      res.setHeader('Content-Type', ct);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      if (cl) res.setHeader('Content-Length', cl);

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => nodeStream.destroy());
      nodeStream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        const message = err instanceof Error ? err.message : 'Download failed';
        res.status(502).json({ error: message });
      }
    }
  });

  // Range-Aware Stream Proxy so CORS-restricted & authenticated MP4/WebM links play inside MX Studio's PlayerModal
  app.get('/api/proxy-stream', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawReferer = typeof req.query.referer === 'string' ? req.query.referer : undefined;
    const rawCookie = typeof req.query.cookie === 'string' ? req.query.cookie : undefined;
    const rawAuth = typeof req.query.authHeader === 'string' ? req.query.authHeader : undefined;
    if (!isSafeExternalHttpUrl(rawUrl)) {
      res.status(400).end();
      return;
    }

    try {
      const extraHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        extraHeaders.Range = req.headers.range;
      }

      const upstream = await fetchWithRefererFallback(
        rawUrl,
        rawReferer,
        extraHeaders,
        undefined,
        rawCookie,
        rawAuth
      );
      res.status(upstream.status);
      for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }

      if (!upstream.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => nodeStream.destroy());
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MX Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
