import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import type { ClientType as InnertubeClientType } from 'youtubei.js';
import { fetch as undiciFetch } from 'undici';
import {
  assertSafeExternalUrlWithDns as assertSafeExternalUrl,
  resolveSafeExternalRedirectChain,
  sanitizeErrorMessage,
  tryAcquireTranscodeSlot,
} from './src/utils/ssrfGuard.ts';
import { normalizeProxyRouteMode } from './src/utils/liveTvProxy.ts';
import {
  assertSafeProxyUrlWithDns,
  getActiveLiveTvProxyState,
  getDispatcherForProxyUrl,
  getPublicLiveTvProxyStatus,
  resolveLiveTvProxyDispatcher,
  saveRuntimeLiveTvProxyConfig,
} from './src/utils/liveTvProxyDispatcher.ts';
import {
  extractMediaFromHtml,
  extractYouTubeVideoId,
  inferQualityFromUrl,
  inferStreamFormat,
  isSafeExternalHttpUrl,
  isValidYtDlpFormatId,
  parseDownloaderInput,
  sanitizeDownloadFilenameForMode,
  sanitizeHttpRangeHeader,
  type DownloadFormatMode,
  type ExtractedVideoStream,
} from './src/utils/videoExtractor.ts';
import {
  BUILT_IN_SUN_ZEE_CHANNELS,
  BUILT_IN_VIJAY_CHANNELS,
  DEFAULT_TAMIL_IPTV_SOURCE,
  LIVE_TV_PRESET_AMAZEYOURSELF_URL,
  LIVE_TV_PRESET_FHD_ONLY_URL,
  LIVE_TV_PRESET_GMAX_URL,
  LIVE_TV_PRESET_MULTI_FHD_URL,
  LIVE_TV_PRESET_REGIONAL_URL,
  isHdOrBetterQuality,
  isLikelyTamilChannel,
  mergeAndPrioritizeTamilChannels,
  normalizeLiveTvPlaylistUrl,
  parseGmaxJioTvMasterJson,
  parseM3uPlaylist,
  rewriteDashManifestUrls,
  rewriteHlsManifestUrls,
  sanitizeM3uHeaderValue,
  type LiveTvChannel,
} from './src/utils/liveTv.ts';
import { registerMoviesRoutes } from './src/movies/moviesServerRouter.ts';
import { registerTelegramBotRoutes } from './src/utils/telegramBotService.ts';
import { registerConnectivityRoutes } from './src/connectivity/connectivityRouter.ts';
import { readJsonRecordEntry, writeJsonRecordEntry } from './src/utils/jsonStore.ts';
import {
  findFfmpegBin,
  findFfprobeBin,
  inferCanCopyVideoFromCodec,
} from './src/utils/ffmpegResolver.ts';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveListenPort(): number {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') {
      const val = Number(argv[i + 1]);
      if (Number.isFinite(val) && val > 0 && val <= 65535) return val;
    } else if (arg.startsWith('--port=')) {
      const val = Number(arg.slice('--port='.length));
      if (Number.isFinite(val) && val > 0 && val <= 65535) return val;
    }
  }
  const npmPort = Number(process.env.npm_config_port);
  if (Number.isFinite(npmPort) && npmPort > 0 && npmPort <= 65535) return npmPort;
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  if (Number.isFinite(envPort) && envPort > 0 && envPort <= 65535) {
    if (
      process.env.NODE_ENV !== 'production' &&
      Number.isFinite(nginxPort) &&
      envPort === nginxPort
    ) {
      return Number(process.env.DEFAULT_APP_PORT) || 3000;
    }
    return envPort;
  }
  return Number(process.env.DEFAULT_APP_PORT) || 3000;
}

function resolveListenHost(): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--host' || arg === '-H') && argv[i + 1] && !argv[i + 1].startsWith('-')) {
      return argv[i + 1];
    } else if (arg.startsWith('--host=')) {
      const val = arg.slice('--host='.length).trim();
      if (val) return val;
    }
  }
  return process.env.HOST || '0.0.0.0';
}

const PORT = resolveListenPort();
const HOST = resolveListenHost();

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 13; SM-M325F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

function resolveYtDlpBinary(): string | null {
  const binName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const appRoot = process.env.MX_APP_ROOT ? path.resolve(process.env.MX_APP_ROOT) : process.cwd();
  const unpackedRoot = process.env.MX_UNPACKED_ROOT
    ? path.resolve(process.env.MX_UNPACKED_ROOT)
    : null;
  const localCandidates = [
    unpackedRoot ? path.join(unpackedRoot, 'node_modules', 'youtube-dl-exec', 'bin', binName) : '',
    path.join(appRoot, 'node_modules', 'youtube-dl-exec', 'bin', binName),
    path.join(process.cwd(), 'node_modules', 'youtube-dl-exec', 'bin', binName),
  ].filter(Boolean);

  for (const candidate of localCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  if (process.platform === 'win32') {
    return 'yt-dlp';
  }
  const candidates = ['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp'];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

function sanitizeHeaderValue(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\r\n]+/g, ' ').trim();
  return cleaned.length > 0 && cleaned.length <= 4096 ? cleaned : undefined;
}

function normalizeDownloadMode(raw: unknown): DownloadFormatMode {
  if (
    raw === 'video-mp4' ||
    raw === 'video-mkv' ||
    raw === 'audio-mp3' ||
    raw === 'audio-m4a'
  ) {
    return raw;
  }
  return 'auto';
}

function normalizeSafeOriginHeader(raw?: string): string | undefined {
  if (!raw || !isSafeExternalHttpUrl(raw)) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    return undefined;
  }
}

function buildUpstreamHeaders(
  targetUrl: string,
  referer?: string,
  cookieHeader?: string,
  authHeader?: string,
  originHeader?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (referer && isSafeExternalHttpUrl(referer)) {
    try {
      const refOrigin = new URL(referer).origin;
      const targetOrigin = new URL(targetUrl).origin;
      if (refOrigin !== targetOrigin) {
        headers.Referer = referer;
      }
    } catch {
      // Ignore origin parse errors
    }
  }
  const safeOrigin = normalizeSafeOriginHeader(originHeader);
  if (safeOrigin) {
    try {
      const targetOrigin = new URL(targetUrl).origin;
      if (safeOrigin !== targetOrigin) {
        headers.Origin = safeOrigin;
      }
    } catch {
      // Ignore target parse errors
    }
  }
  if (cookieHeader) headers.Cookie = cookieHeader;
  if (authHeader) headers.Authorization = authHeader;
  return headers;
}

function buildFfmpegHeadersArg(
  referer?: string,
  cookieHeader?: string,
  authHeader?: string,
  originHeader?: string
): string {
  const lines = [`User-Agent: ${BROWSER_USER_AGENT}`];
  if (referer && isSafeExternalHttpUrl(referer)) {
    lines.push(`Referer: ${referer}`);
  }
  const safeOrigin = normalizeSafeOriginHeader(originHeader);
  if (safeOrigin) {
    lines.push(`Origin: ${safeOrigin}`);
  }
  if (cookieHeader) lines.push(`Cookie: ${cookieHeader}`);
  if (authHeader) lines.push(`Authorization: ${authHeader}`);
  return `${lines.join('\r\n')}\r\n`;
}

async function fetchSafeExternal(
  initialUrl: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
  maxRedirects = 5,
  useLiveTvProxy = false
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const safe = await assertSafeExternalUrl(currentUrl);
    if (!safe) {
      throw new Error('Blocked unsafe destination URL.');
    }
    const { dispatcher } = useLiveTvProxy ? resolveLiveTvProxyDispatcher(currentUrl) : {};
    const res = dispatcher
      ? ((await undiciFetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers,
          dispatcher,
        })) as unknown as Response)
      : await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers,
        });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location || hop === maxRedirects) {
        throw new Error('Too many or invalid redirects.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects.');
}

async function fetchWithRefererFallback(
  url: string,
  referer?: string,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
  cookieHeader?: string,
  authHeader?: string,
  originHeader?: string,
  useLiveTvProxy = false
): Promise<Response> {
  const firstHeaders = {
    ...buildUpstreamHeaders(url, referer, cookieHeader, authHeader, originHeader),
    ...extraHeaders,
  };
  const firstRes = await fetchSafeExternal(url, firstHeaders, signal, 5, useLiveTvProxy);
  if ((firstRes.status === 401 || firstRes.status === 403) && (firstHeaders.Referer || firstHeaders.Origin)) {
    await firstRes.body?.cancel();
    return fetchSafeExternal(
      url,
      {
        ...buildUpstreamHeaders(url, undefined, cookieHeader, authHeader, undefined),
        ...extraHeaders,
      },
      signal,
      5,
      useLiveTvProxy
    );
  }
  return firstRes;
}

async function fetchUrlMetadataAndHtml(
  url: string,
  referer?: string,
  cookieHeader?: string,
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
      cookieHeader,
      authHeader
    );

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Upstream returned HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    const lenHeader = response.headers.get('content-length');
    const contentLength = lenHeader ? Number(lenHeader) : undefined;
    const finalUrl = response.url || url;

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

interface YtDlpFormat {
  format_id?: string;
  ext?: string;
  url?: string;
  height?: number;
  width?: number;
  vcodec?: string;
  acodec?: string;
  filesize?: number;
  filesize_approx?: number;
  tbr?: number;
}

interface YtDlpDump {
  title?: string;
  webpage_url?: string;
  formats?: YtDlpFormat[];
  url?: string;
  ext?: string;
}

async function extractWithYtDlp(
  targetUrl: string,
  cookieHeader?: string
): Promise<{ pageTitle: string; streams: ExtractedVideoStream[]; botBlocked?: boolean }> {
  const ytDlpBin = resolveYtDlpBinary();
  if (!ytDlpBin) {
    return { pageTitle: '', streams: [] };
  }

  const args = [
    '--no-warnings',
    '--no-playlist',
    '--dump-single-json',
    '--skip-download',
    '--user-agent',
    BROWSER_USER_AGENT,
    '--extractor-args',
    'youtube:player_client=android_vr,ios,tv,web',
  ];
  if (cookieHeader) {
    args.push('--add-header', `Cookie: ${cookieHeader}`);
  }
  args.push('--', targetUrl);

  try {
    const { stdout } = await execFileAsync(ytDlpBin, args, {
      timeout: 22000,
      maxBuffer: 12 * 1024 * 1024,
    });
    const dump = JSON.parse(stdout) as YtDlpDump;
    const title = dump.title?.trim() || 'Extracted Video';
    const streams: ExtractedVideoStream[] = [];
    const formats = Array.isArray(dump.formats) ? dump.formats : [];

    // 1. Combined progressive/muxed formats (direct video+audio)
    const muxed = formats
      .filter(
        (f) =>
          f.url &&
          f.vcodec &&
          f.vcodec !== 'none' &&
          f.acodec &&
          f.acodec !== 'none' &&
          isSafeExternalHttpUrl(f.url)
      )
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    for (const f of muxed.slice(0, 4)) {
      if (!f.url) continue;
      streams.push({
        id: `ytdlp-mux-${streams.length + 1}`,
        url: f.url,
        title,
        formatLabel: `${(f.ext || 'MP4').toUpperCase()} (FFmpeg)`,
        kind: 'mp4',
        qualityLabel: f.height ? `${f.height}p` : 'Source',
        referer: dump.webpage_url || targetUrl,
        sourcePageUrl: dump.webpage_url || targetUrl,
        formatId: f.format_id,
        sizeBytes: f.filesize || f.filesize_approx,
        isDirectDownload: true,
      });
    }

    // 2. High-res adaptive video streams (auto-merged with best audio via yt-dlp + FFmpeg)
    const highVideo = formats
      .filter(
        (f) =>
          f.vcodec &&
          f.vcodec !== 'none' &&
          (!f.acodec || f.acodec === 'none') &&
          (f.height || 0) >= 720
      )
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    const pickedHeights = new Set<number>();
    for (const f of highVideo) {
      if (!f.format_id || !f.height || pickedHeights.has(f.height)) continue;
      pickedHeights.add(f.height);
      streams.push({
        id: `ytdlp-hd-${streams.length + 1}`,
        url: dump.webpage_url || targetUrl,
        title,
        formatLabel: 'MP4 Video + Audio (FFmpeg Merge)',
        kind: 'ytdlp',
        qualityLabel: `${f.height}p HD`,
        referer: dump.webpage_url || targetUrl,
        sourcePageUrl: dump.webpage_url || targetUrl,
        formatId: `${f.format_id}+bestaudio/best`,
        sizeBytes: f.filesize || f.filesize_approx,
        isDirectDownload: true,
      });
      if (pickedHeights.size >= 3) break;
    }

    // 3. Dedicated best audio stream
    const bestAudio = formats
      .filter(
        (f) =>
          f.url &&
          (!f.vcodec || f.vcodec === 'none') &&
          f.acodec &&
          f.acodec !== 'none' &&
          isSafeExternalHttpUrl(f.url)
      )
      .sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];

    if (bestAudio?.url) {
      streams.push({
        id: `ytdlp-aud-${streams.length + 1}`,
        url: bestAudio.url,
        title,
        formatLabel: `${(bestAudio.ext || 'AUDIO').toUpperCase()} Audio`,
        kind: 'audio',
        qualityLabel: bestAudio.tbr ? `${Math.round(bestAudio.tbr)} kbps` : 'Audio',
        referer: dump.webpage_url || targetUrl,
        sourcePageUrl: dump.webpage_url || targetUrl,
        formatId: bestAudio.format_id,
        sizeBytes: bestAudio.filesize || bestAudio.filesize_approx,
        isDirectDownload: true,
      });
    }

    // 4. Fallback single url
    if (streams.length === 0 && dump.url && isSafeExternalHttpUrl(dump.url)) {
      const fmt = inferStreamFormat(dump.url);
      streams.push({
        id: 'ytdlp-1',
        url: dump.url,
        title,
        formatLabel: fmt.formatLabel,
        kind: fmt.kind,
        qualityLabel: inferQualityFromUrl(dump.url),
        referer: targetUrl,
        sourcePageUrl: targetUrl,
        isDirectDownload: true,
      });
    }

    return { pageTitle: title, streams };
  } catch (err) {
    const stderr = (err as { stderr?: string; message?: string })?.stderr || (err as Error)?.message || '';
    const botBlocked = /sign in to confirm you.?re not a bot|cookies-from-browser|login_required/i.test(
      stderr
    );
    return { pageTitle: '', streams: [], botBlocked };
  }
}

async function extractYouTubeViaInnertube(
  videoId: string,
  pageUrl: string
): Promise<{ pageTitle: string; streams: ExtractedVideoStream[]; botBlocked: boolean }> {
  const { Innertube, ClientType } = await import('youtubei.js');
  const clientOrder: InnertubeClientType[] = [
    ClientType.ANDROID_VR,
    ClientType.IOS,
    ClientType.ANDROID,
    ClientType.TV,
    ClientType.WEB,
  ];
  let sawBotBlock = false;

  for (const clientType of clientOrder) {
    try {
      const yt = await Innertube.create({ client_type: clientType, retrieve_player: true });
      const info = await yt.getBasicInfo(videoId);
      const status = info.playability_status?.status;
      if (status !== 'OK' || !info.streaming_data) {
        if (status === 'LOGIN_REQUIRED') sawBotBlock = true;
        continue;
      }

      const title = info.basic_info?.title?.trim() || `YouTube_${videoId}`;
      const streams: ExtractedVideoStream[] = [];
      const combined = [...(info.streaming_data.formats || []), ...(info.streaming_data.adaptive_formats || [])];

      for (const fmt of combined) {
        const directUrl =
          fmt.url ||
          (typeof fmt.decipher === 'function' ? await fmt.decipher(yt.session.player) : undefined);
        if (!directUrl || !isSafeExternalHttpUrl(directUrl)) continue;
        const isAudioOnly = !fmt.has_video && fmt.has_audio;
        if (!fmt.has_audio && fmt.has_video) continue; // skip mute-only adaptive video when progressive/HLS exists
        streams.push({
          id: `yt-it-${streams.length + 1}`,
          url: directUrl,
          title,
          formatLabel: isAudioOnly ? 'M4A Audio (YouTube)' : 'MP4 (YouTube Direct)',
          kind: isAudioOnly ? 'audio' : 'mp4',
          qualityLabel: fmt.quality_label || (isAudioOnly ? 'Audio' : 'Source'),
          referer: pageUrl,
          sourcePageUrl: pageUrl,
          sizeBytes: typeof fmt.content_length === 'number' ? fmt.content_length : undefined,
          isDirectDownload: true,
        });
      }

      if (info.streaming_data.hls_manifest_url && isSafeExternalHttpUrl(info.streaming_data.hls_manifest_url)) {
        streams.push({
          id: `yt-hls-${streams.length + 1}`,
          url: info.streaming_data.hls_manifest_url,
          title,
          formatLabel: 'HLS -> MP4 (FFmpeg)',
          kind: 'hls',
          qualityLabel: 'Adaptive HD',
          referer: pageUrl,
          sourcePageUrl: pageUrl,
          isDirectDownload: true,
        });
      }

      if (streams.length > 0) {
        return { pageTitle: title, streams, botBlocked: false };
      }
    } catch {
      // Try next InnerTube client
    }
  }

  return { pageTitle: '', streams: [], botBlocked: sawBotBlock };
}

function getMimeForMode(mode: DownloadFormatMode, fallbackCt: string): string {
  switch (mode) {
    case 'video-mp4':
      return 'video/mp4';
    case 'video-mkv':
      return 'video/x-matroska';
    case 'audio-mp3':
      return 'audio/mpeg';
    case 'audio-m4a':
      return 'audio/mp4';
    default:
      return fallbackCt || 'video/mp4';
  }
}

function runFfmpegToResponse(
  res: express.Response,
  req: express.Request,
  sourceUrl: string,
  filename: string,
  mode: DownloadFormatMode,
  sourceKind: string,
  headersArg: string
) {
  const effectiveMode: DownloadFormatMode =
    mode === 'auto' ? 'video-mp4' : mode;

  const isTsLike = sourceKind === 'hls' || /\.(m3u8|ts|m2ts)(\?|$)/i.test(sourceUrl);
  const needsTranscodeToMp4 = /\.(webm|flv|avi)(\?|$)/i.test(sourceUrl);

  const args: string[] = [
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'http,https,tcp,tls,crypto',
    '-headers',
    headersArg,
    '-i',
    sourceUrl,
  ];

  let contentType = 'video/mp4';
  if (effectiveMode === 'audio-mp3') {
    args.push('-vn', '-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3', 'pipe:1');
    contentType = 'audio/mpeg';
  } else if (effectiveMode === 'audio-m4a') {
    args.push(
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
    contentType = 'audio/mp4';
  } else if (effectiveMode === 'video-mkv') {
    args.push('-c', 'copy', '-f', 'matroska', 'pipe:1');
    contentType = 'video/x-matroska';
  } else {
    if (needsTranscodeToMp4) {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-c:a',
        'aac',
        '-b:a',
        '192k'
      );
    } else {
      args.push('-c', 'copy');
      if (isTsLike) {
        args.push('-bsf:a', 'aac_adtstoasc');
      }
    }
    args.push('-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1');
    contentType = 'video/mp4';
  }

  const releaseTranscodeSlot = tryAcquireTranscodeSlot();
  if (!releaseTranscodeSlot) {
    res.status(503).json({ error: 'Converter busy. Please retry in a few seconds.' });
    return;
  }

  const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderrTail = '';
  let committedHeaders = false;

  const stopFf = () => {
    releaseTranscodeSlot();
    if (!ff.killed) {
      try {
        ff.kill('SIGKILL');
      } catch {
        // Ignore already-exited child
      }
    }
  };

  ff.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-800);
  });
  ff.stderr.on('error', () => {});
  ff.stdout.on('error', () => {
    stopFf();
  });

  req.on('close', () => {
    if (!res.writableFinished) stopFf();
  });
  res.on('close', () => {
    if (!res.writableFinished) stopFf();
  });
  res.on('error', () => {
    stopFf();
  });

  ff.stdout.on('data', (chunk: Buffer) => {
    if (!committedHeaders) {
      committedHeaders = true;
      if (!res.headersSent) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      }
    }
    if (!res.writableEnded) {
      const canContinue = res.write(chunk);
      if (!canContinue && !ff.stdout.destroyed) {
        ff.stdout.pause();
        res.once('drain', () => {
          if (!ff.killed && !ff.stdout.destroyed && !res.writableEnded) {
            ff.stdout.resume();
          }
        });
      }
    }
  });

  ff.stdout.on('end', () => {
    if (committedHeaders && !res.writableEnded) {
      res.end();
    }
  });

  ff.on('error', () => {
    releaseTranscodeSlot();
    if (!res.headersSent && !committedHeaders && !res.writableEnded) {
      res.status(500).json({ error: 'FFmpeg binary unavailable on server.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  ff.on('close', (code) => {
    releaseTranscodeSlot();
    if (!committedHeaders && !res.headersSent && !res.writableEnded) {
      const drmHint = /drm|widevine|sample-aes|401|403/i.test(stderrTail)
        ? ' Stream returned HTTP 401/403 or uses DRM encryption; try Optional Session Auth cookies.'
        : code !== 0
          ? ' Stream could not be decoded.'
          : ' (Empty media output)';
      res.status(502).json({
        error: `Could not download or convert stream.${drmHint}`,
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

async function runYtDlpDownloadToResponse(
  res: express.Response,
  req: express.Request,
  pageUrl: string,
  filename: string,
  mode: DownloadFormatMode,
  formatId?: string,
  cookieHeader?: string
) {
  const ytDlpBin = resolveYtDlpBinary();
  if (!ytDlpBin) {
    res.status(500).json({ error: 'Multi-site yt-dlp extractor is unavailable.' });
    return;
  }

  const releaseTranscodeSlot = tryAcquireTranscodeSlot();
  if (!releaseTranscodeSlot) {
    res.status(503).json({ error: 'Downloader busy. Please retry in a few seconds.' });
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mx-dl-'));
  const outputTemplate = path.join(tmpDir, 'media.%(ext)s');
  const args: string[] = [
    '--no-warnings',
    '--no-playlist',
    '--user-agent',
    BROWSER_USER_AGENT,
    '--extractor-args',
    'youtube:player_client=android_vr,ios,tv,web',
    '-o',
    outputTemplate,
  ];
  if (cookieHeader) {
    args.push('--add-header', `Cookie: ${cookieHeader}`);
  }

  const safeFormatId = formatId && isValidYtDlpFormatId(formatId) ? formatId.trim() : undefined;
  if (mode === 'audio-mp3') {
    args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
  } else if (mode === 'audio-m4a') {
    args.push('-x', '--audio-format', 'm4a', '--audio-quality', '0');
  } else if (mode === 'video-mkv') {
    args.push('-f', safeFormatId || 'bestvideo+bestaudio/best', '--merge-output-format', 'mkv');
  } else {
    args.push('-f', safeFormatId || 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best', '--merge-output-format', 'mp4');
  }
  args.push('--', pageUrl);

  const cleanup = () => {
    releaseTranscodeSlot();
    fs.rm(tmpDir, { recursive: true, force: true }, () => {});
  };

  try {
    await execFileAsync(ytDlpBin, args, { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
    const files = fs.readdirSync(tmpDir);
    const produced = files.find((f) => f.startsWith('media.'));
    if (!produced) {
      cleanup();
      res.status(502).json({ error: 'Extractor did not produce a media file.' });
      return;
    }
    const fullPath = path.join(tmpDir, produced);
    const stat = fs.statSync(fullPath);

    res.setHeader('Content-Type', getMimeForMode(mode, 'video/mp4'));
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const stream = fs.createReadStream(fullPath);
    stream.on('close', cleanup);
    stream.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.destroy();
    });
    res.on('close', () => {
      if (!res.writableFinished) {
        stream.destroy();
        cleanup();
      }
    });
    stream.pipe(res);
  } catch {
    cleanup();
    if (!res.headersSent) {
      res.status(502).json({ error: 'Unable to download this media source right now.' });
    }
  }
}

async function handleDownloadRequest(
  req: express.Request,
  res: express.Response,
  params: {
    rawUrl: string;
    rawTitle: string;
    rawReferer?: string;
    sourcePageUrl?: string;
    formatId?: string;
    mode: DownloadFormatMode;
    cookieHeader?: string;
    authHeader?: string;
  }
) {
  const { rawUrl, rawTitle, rawReferer, sourcePageUrl, formatId, mode, cookieHeader, authHeader } = params;

  if (!(await assertSafeExternalUrl(rawUrl))) {
    res.status(400).json({ error: 'Invalid or restricted video URL.' });
    return;
  }

  const format = inferStreamFormat(rawUrl);
  const filename = sanitizeDownloadFilenameForMode(rawTitle, mode, format.kind);

  // If this stream needs yt-dlp + FFmpeg multi-track merging (e.g., adaptive 1080p YouTube)
  if (
    formatId &&
    isValidYtDlpFormatId(formatId) &&
    sourcePageUrl &&
    (await assertSafeExternalUrl(sourcePageUrl)) &&
    (formatId.includes('+') || format.kind === 'ytdlp')
  ) {
    let resolvedSourceUrl = sourcePageUrl;
    try {
      const checked = await resolveSafeExternalRedirectChain(sourcePageUrl, {
        'User-Agent': BROWSER_USER_AGENT,
      });
      resolvedSourceUrl = checked.finalUrl;
    } catch {
      res.status(400).json({ error: 'Blocked unsafe or unreachable source URL.' });
      return;
    }
    await runYtDlpDownloadToResponse(res, req, resolvedSourceUrl, filename, mode, formatId, cookieHeader);
    return;
  }

  const shouldUseFfmpeg =
    mode !== 'auto' ||
    format.kind === 'hls' ||
    format.kind === 'dash' ||
    /\.(ts|m2ts|flv|avi)(\?|$)/i.test(rawUrl);

  if (shouldUseFfmpeg) {
    const safeReferer = rawReferer && (await assertSafeExternalUrl(rawReferer)) ? rawReferer : undefined;
    let resolvedMediaUrl = rawUrl;
    try {
      const checked = await resolveSafeExternalRedirectChain(
        rawUrl,
        buildUpstreamHeaders(rawUrl, safeReferer, cookieHeader, authHeader)
      );
      resolvedMediaUrl = checked.finalUrl;
    } catch {
      res.status(400).json({ error: 'Blocked unsafe redirect or invalid media URL.' });
      return;
    }
    const headersArg = buildFfmpegHeadersArg(safeReferer, cookieHeader, authHeader);
    runFfmpegToResponse(res, req, resolvedMediaUrl, filename, mode, format.kind, headersArg);
    return;
  }

  const controller = new AbortController();
  const connectTimeout = setTimeout(() => controller.abort(), 25_000);
  let nodeStream: Readable | null = null;
  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort();
      nodeStream?.destroy();
    }
  });

  try {
    const upstream = await fetchWithRefererFallback(
      rawUrl,
      rawReferer,
      undefined,
      controller.signal,
      cookieHeader,
      authHeader
    );
    clearTimeout(connectTimeout);

    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      res.status(upstream.status || 502).json({
        error: `Upstream returned HTTP ${upstream.status}`,
      });
      return;
    }

    const ct = (upstream.headers.get('content-type') || 'application/octet-stream').trim();
    if (/^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|(?:text|application)\/(?:x-)?(?:java|ecma)script)\b/i.test(ct)) {
      await upstream.body.cancel().catch(() => {});
      res.status(415).json({ error: 'Blocked unsafe non-media HTML/script download response.' });
      return;
    }
    const cl = upstream.headers.get('content-length');
    res.setHeader('Content-Type', ct);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    if (cl) res.setHeader('Content-Length', cl);

    nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    nodeStream.pipe(res);
  } catch {
    clearTimeout(connectTimeout);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Download failed while reaching upstream source.' });
    }
  }
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(ip);
    if (!record || record.resetAt <= now) {
      if (hits.size > 2000) hits.clear();
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    record.count += 1;
    if (record.count > maxRequests) {
      const retrySec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline HTTP security headers (iframe-compatible for AI Studio preview)
  const isProd = process.env.NODE_ENV === 'production';
  const cspHeader = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    isProd
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' https: http: data: blob:",
    "media-src 'self' https: http: data: blob:",
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://open.spotify.com",
    "connect-src 'self' https: http: ws: wss:",
  ].join('; ');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Content-Security-Policy', cspHeader);
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // Per-route abuse & resource-exhaustion rate limits
  app.use('/api/extract-video', createRateLimiter(30, 60_000));
  app.use('/api/download-video', createRateLimiter(20, 60_000));
  app.use('/api/live-tv/tamil', createRateLimiter(60, 60_000));
  app.use('/api/live-tv/proxy', createRateLimiter(30, 60_000));
  app.use('/api/live-tv/probe', createRateLimiter(90, 60_000));
  app.use('/api/live-remux', createRateLimiter(30, 60_000));
  app.use('/api/proxy-stream', createRateLimiter(360, 60_000));
  app.use('/api/movies/torrent-prepare', createRateLimiter(30, 60_000));
  app.use('/api/movies/torrent-remux', createRateLimiter(45, 60_000));
  app.use('/api/movies/search', createRateLimiter(60, 60_000));
  app.use('/api/movies/tamilmv-latest', createRateLimiter(30, 60_000));
  app.use('/api/movies/streams', createRateLimiter(90, 60_000));
  app.use('/api/movies/resolve-direct', createRateLimiter(45, 60_000));
  app.use('/api/movies/direct-stream', createRateLimiter(240, 60_000));
  app.use('/api/scraper', createRateLimiter(45, 60_000));
  app.use('/api/telegram/status', createRateLimiter(60, 60_000));
  app.use('/api/telegram/webhook', createRateLimiter(120, 60_000));
  app.use('/api/telegram/set-webhook', createRateLimiter(10, 60_000));
  app.use('/api/telegram/notify', createRateLimiter(30, 60_000));

  // Inbuilt Video, YouTube, Multi-Site & Embedded Link Extractor
  app.post('/api/extract-video', async (req, res) => {
    try {
      const rawInput = typeof req.body?.input === 'string' ? req.body.input : '';
      const cookieHeader = sanitizeHeaderValue(req.body?.cookieHeader);
      const authHeader = sanitizeHeaderValue(req.body?.authHeader);

      const { targetUrl, wasEmbedSnippet } = parseDownloaderInput(rawInput);
      if (!targetUrl || !(await assertSafeExternalUrl(targetUrl))) {
        res.status(400).json({
          error: 'Enter a valid http(s) YouTube/video link, webpage URL, or <iframe> embed code.',
        });
        return;
      }

      // 1. Dedicated Zero-Login YouTube Pipeline (yt-dlp + YouTube.js InnerTube)
      const ytId = extractYouTubeVideoId(targetUrl);
      if (ytId) {
        const ytdlpRes = await extractWithYtDlp(targetUrl, cookieHeader);
        if (ytdlpRes.streams.length > 0) {
          res.json({
            sourceUrl: targetUrl,
            pageTitle: ytdlpRes.pageTitle,
            embedUrls: [`https://www.youtube.com/embed/${ytId}`],
            streams: ytdlpRes.streams,
          });
          return;
        }

        const innertubeRes = await extractYouTubeViaInnertube(ytId, targetUrl);
        if (innertubeRes.streams.length > 0) {
          res.json({
            sourceUrl: targetUrl,
            pageTitle: innertubeRes.pageTitle,
            embedUrls: [`https://www.youtube.com/embed/${ytId}`],
            streams: innertubeRes.streams,
          });
          return;
        }

        // Honest feedback + instant YouTube Embed preview when datacenter IP hits anti-bot check
        const oembedTitle = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`
        )
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => (j && typeof j.title === 'string' ? j.title : `YouTube Video (${ytId})`))
          .catch(() => `YouTube Video (${ytId})`);

        res.json({
          sourceUrl: targetUrl,
          pageTitle: oembedTitle,
          embedUrls: [`https://www.youtube.com/embed/${ytId}`],
          streams: [],
          note:
            ytdlpRes.botBlocked || innertubeRes.botBlocked
              ? 'YouTube flagged this cloud server IP with an anti-bot check. You can watch the embedded player below, paste your browser Cookie in Optional Session Auth, or extract directly on-device in the MX Studio Android APK.'
              : 'No direct YouTube stream could be extracted right now. Try Preview Embed below or run on the Android APK.',
        });
        return;
      }

      // 2. General Direct Media & Webpage HTML Inspector
      const firstPass = await fetchUrlMetadataAndHtml(
        targetUrl,
        targetUrl,
        cookieHeader,
        authHeader
      );
      const lowerCt = firstPass.contentType.toLowerCase();
      const isTextDocument =
        lowerCt.includes('text/html') ||
        lowerCt.includes('application/xhtml') ||
        lowerCt.includes('xml');
      const looksDirectMedia =
        lowerCt.startsWith('video/') ||
        lowerCt.startsWith('audio/') ||
        lowerCt.includes('mpegurl') ||
        lowerCt.includes('dash+xml') ||
        (!isTextDocument &&
          /\.(mp4|m4v|webm|mkv|mov|ts|m2ts|flv|avi|m3u8|mpd|mp3|m4a|opus|flac|wav)(\?|$)/i.test(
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

      // Inspect up to 3 embedded iframe URLs for hidden player streams
      for (const embedUrl of extracted.embedUrls.slice(0, 3)) {
        try {
          const nested = await fetchUrlMetadataAndHtml(
            embedUrl,
            firstPass.finalUrl,
            cookieHeader,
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
          // Keep other extracted results
        }
      }

      // 3. Multi-site yt-dlp fallback (Archive.org, Dailymotion, Reddit, SoundCloud, etc.)
      if (allStreams.length === 0) {
        const ytdlpFallback = await extractWithYtDlp(firstPass.finalUrl, cookieHeader);
        for (const s of ytdlpFallback.streams) {
          if (!seen.has(s.url)) {
            seen.add(s.url);
            allStreams.push({
              ...s,
              id: `stream-${allStreams.length + 1}`,
            });
          }
        }
        if (ytdlpFallback.pageTitle && extracted.pageTitle === 'Extracted Video') {
          extracted.pageTitle = ytdlpFallback.pageTitle;
        }
      }

      res.json({
        sourceUrl: firstPass.finalUrl,
        pageTitle: extracted.pageTitle,
        embedUrls: Array.from(allEmbeds),
        streams: allStreams,
        note:
          allStreams.length === 0 && allEmbeds.size > 0
            ? 'Embedded player detected. Use Preview Embed below, or load inside the Android APK Sniffer WebView to capture dynamic streams.'
            : allStreams.length === 0
              ? 'No direct downloadable streams found on this URL. Protected DRM streams cannot be bypassed.'
              : undefined,
      });
    } catch (err) {
      res.status(502).json({
        error: `Could not inspect URL: ${sanitizeErrorMessage(err, 'Extraction failed')}`,
      });
    }
  });

  // POST Download Endpoint (keeps optional Session Cookie / Authorization headers out of URL query strings)
  app.post('/api/download-video', async (req, res) => {
    await handleDownloadRequest(req, res, {
      rawUrl: typeof req.body?.url === 'string' ? req.body.url : '',
      rawTitle: typeof req.body?.title === 'string' ? req.body.title : 'mx_studio_video',
      rawReferer: typeof req.body?.referer === 'string' ? req.body.referer : undefined,
      sourcePageUrl: typeof req.body?.sourcePageUrl === 'string' ? req.body.sourcePageUrl : undefined,
      formatId: typeof req.body?.formatId === 'string' ? req.body.formatId : undefined,
      mode: normalizeDownloadMode(req.body?.mode),
      cookieHeader: sanitizeHeaderValue(req.body?.cookieHeader),
      authHeader: sanitizeHeaderValue(req.body?.authHeader),
    });
  });

  // GET Download Endpoint (backward-compatible direct stream/FFmpeg download)
  app.get('/api/download-video', async (req, res) => {
    await handleDownloadRequest(req, res, {
      rawUrl: typeof req.query.url === 'string' ? req.query.url : '',
      rawTitle: typeof req.query.title === 'string' ? req.query.title : 'mx_studio_video',
      rawReferer: typeof req.query.referer === 'string' ? req.query.referer : undefined,
      sourcePageUrl: typeof req.query.sourcePageUrl === 'string' ? req.query.sourcePageUrl : undefined,
      formatId: typeof req.query.formatId === 'string' ? req.query.formatId : undefined,
      mode: normalizeDownloadMode(req.query.mode),
    });
  });

  const LIVE_TV_JSON_FILE = 'live-tv-channels.json';
  const LIVE_TV_CACHE_VERSION = 2;
  interface LiveTvJsonEntry {
    schemaVersion?: number;
    channels: LiveTvChannel[];
    fetchedAt: number;
    sourceUrl: string;
  }

  async function fetchLiveTvPlaylistText(
    url: string,
    parentSignal: AbortSignal,
    maxBytes = 6_000_000,
    timeoutMs = 8_500
  ): Promise<string | null> {
    if (!isSafeExternalHttpUrl(url)) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onParentAbort = () => ctrl.abort();
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
    try {
      const upstream = await fetchSafeExternal(
        url,
        {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json, audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain, */*',
        },
        ctrl.signal
      );
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        return null;
      }
      return (await upstream.text()).slice(0, maxBytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }

  function tagSupplementalQuality(channels: LiveTvChannel[], defaultQuality?: string): LiveTvChannel[] {
    if (!defaultQuality) return channels;
    return channels.map((ch) =>
      !ch.quality || (ch.quality === 'HD' && defaultQuality === '1080p')
        ? {
            ...ch,
            quality: defaultQuality,
          }
        : ch
    );
  }

  // Live TV Channels (Multi-Source Full HD + Gmax-JioTV Hub + amazeyourself/m3u Repo + Custom GitHub M3U/JSON URL)
  app.get('/api/live-tv/tamil', async (req, res) => {
    const rawRequestedUrl =
      typeof req.query.playlistUrl === 'string' && req.query.playlistUrl.trim()
        ? req.query.playlistUrl.trim()
        : DEFAULT_TAMIL_IPTV_SOURCE.url;
    const requestedUrl = normalizeLiveTvPlaylistUrl(rawRequestedUrl);
    const forceRefresh = req.query.refresh === '1';

    const isPreset =
      requestedUrl === LIVE_TV_PRESET_MULTI_FHD_URL ||
      requestedUrl === LIVE_TV_PRESET_FHD_ONLY_URL ||
      requestedUrl === LIVE_TV_PRESET_AMAZEYOURSELF_URL ||
      requestedUrl === LIVE_TV_PRESET_GMAX_URL ||
      requestedUrl === LIVE_TV_PRESET_REGIONAL_URL;

    if (!isPreset && !(await assertSafeExternalUrl(requestedUrl))) {
      res.status(400).json({ error: 'Enter a valid public http(s) M3U, JSON, or GitHub raw URL.' });
      return;
    }

    const savedJson = readJsonRecordEntry<LiveTvJsonEntry>(LIVE_TV_JSON_FILE, requestedUrl);
    if (
      !forceRefresh &&
      savedJson &&
      savedJson.schemaVersion === LIVE_TV_CACHE_VERSION &&
      savedJson.channels.length > 0
    ) {
      res.json({
        sourceUrl: savedJson.sourceUrl,
        fetchedAt: savedJson.fetchedAt,
        count: savedJson.channels.length,
        channels: savedJson.channels,
      });
      return;
    }

    const isGmaxRepo = requestedUrl === LIVE_TV_PRESET_GMAX_URL;
    const isCustomJsonUrl = !isPreset && /\.json(?:$|\?)/i.test(requestedUrl);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      isGmaxRepo || isCustomJsonUrl ? 30_000 : 20_000
    );
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });

    try {
      if (isGmaxRepo) {
        const [masterText, freeDishText, tamText, countriesInText] = await Promise.all([
          fetchLiveTvPlaylistText(
            'https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/Master.json',
            controller.signal,
            25_000_000,
            20_000
          ),
          fetchLiveTvPlaylistText(
            'https://raw.githubusercontent.com/purupc00-dev/Gmax-JioTV/main/Playlists/FreeDish.m3u',
            controller.signal,
            6_000_000,
            10_000
          ),
          fetchLiveTvPlaylistText(
            'https://iptv-org.github.io/iptv/languages/tam.m3u',
            controller.signal,
            6_000_000,
            10_000
          ),
          fetchLiveTvPlaylistText(
            'https://iptv-org.github.io/iptv/countries/in.m3u',
            controller.signal,
            6_000_000,
            10_000
          ),
        ]);
        clearTimeout(timeout);

        const gmaxChannels = masterText
          ? parseGmaxJioTvMasterJson(masterText, {
              sourcePrefix: 'Gmax',
              dropKnownDeadHosts: true,
            })
          : [];
        const freeDishChannels = freeDishText
          ? parseM3uPlaylist(freeDishText, 'India', {
              sourceLabel: 'Gmax · FreeDish',
              dropKnownDeadHosts: true,
            })
          : [];
        const tamChannels = tamText
          ? parseM3uPlaylist(tamText, 'Tamil', {
              sourceLabel: 'iptv-org Tamil',
              dropKnownDeadHosts: true,
            })
          : [];
        const catalogList = countriesInText
          ? parseM3uPlaylist(countriesInText, 'India', {
              sourceLabel: 'iptv-org India Catalog',
              dropKnownDeadHosts: true,
            })
          : [];

        const primaryList = [
          ...BUILT_IN_VIJAY_CHANNELS,
          ...BUILT_IN_SUN_ZEE_CHANNELS,
          ...freeDishChannels,
          ...tamChannels,
        ];
        const supplementalList = gmaxChannels;
        const merged = mergeAndPrioritizeTamilChannels(
          primaryList.length > 0 ? primaryList : supplementalList,
          primaryList.length > 0 ? supplementalList : [],
          catalogList,
          { maxMirrorsPerChannel: 2 }
        );

        if (merged.length === 0) {
          if (savedJson) {
            res.json({
              sourceUrl: savedJson.sourceUrl,
              fetchedAt: savedJson.fetchedAt,
              count: savedJson.channels.length,
              channels: savedJson.channels,
            });
            return;
          }
          res.status(502).json({ error: 'Unable to fetch Gmax-JioTV channel hub right now.' });
          return;
        }

        const fetchedAt = Date.now();
        writeJsonRecordEntry<LiveTvJsonEntry>(
          LIVE_TV_JSON_FILE,
          requestedUrl,
          {
            schemaVersion: LIVE_TV_CACHE_VERSION,
            channels: merged,
            fetchedAt,
            sourceUrl: requestedUrl,
          },
          20
        );

        res.json({
          sourceUrl: requestedUrl,
          fetchedAt,
          count: merged.length,
          channels: merged,
        });
        return;
      }

      if (isPreset) {
        const isRegionalOnly = requestedUrl === LIVE_TV_PRESET_REGIONAL_URL;
        const isAmazeYourselfRepo = requestedUrl === LIVE_TV_PRESET_AMAZEYOURSELF_URL;

        interface MultiLiveSourceSpec {
          key: string;
          url: string;
          label: string;
          filterTamil: boolean;
          parseLanguage?: 'Tamil' | 'India';
          defaultQuality?: string;
          excludeRawGroupPattern?: RegExp;
        }

        const multiSources: MultiLiveSourceSpec[] = isAmazeYourselfRepo
          ? [
              {
                key: 'tam',
                url: 'https://iptv-org.github.io/iptv/languages/tam.m3u',
                label: 'iptv-org Tamil',
                filterTamil: false,
                parseLanguage: 'Tamil',
              },
              {
                key: 'countries_in',
                url: 'https://iptv-org.github.io/iptv/countries/in.m3u',
                label: 'iptv-org India Catalog',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'ashoka',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u',
                label: 'Ashoka Digital',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'maxott',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/maxdigitaltv.m3u',
                label: 'MaxOTT',
                filterTamil: false,
                parseLanguage: 'India',
                excludeRawGroupPattern: /nepali/i,
              },
              {
                key: 'smartplay',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u',
                label: 'SmartPlay',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'ektv',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u',
                label: 'EKTV',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'neotv',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/neotv.m3u',
                label: 'NeoTV',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'livebox',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u',
                label: 'LiveBox',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'nelen',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/kodi21/nelen.m3u',
                label: 'Nelen ClearKey DASH',
                filterTamil: false,
                parseLanguage: 'India',
                defaultQuality: '1080p',
              },
              {
                key: 'samsung_in',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u',
                label: 'Samsung TV Plus',
                filterTamil: false,
                parseLanguage: 'India',
                defaultQuality: '1080p',
              },
              {
                key: 'yupptvfast',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u',
                label: 'YuppTV FAST',
                filterTamil: false,
                parseLanguage: 'India',
                defaultQuality: '720p',
              },
              {
                key: 'pishow',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u',
                label: 'PiShow OTT',
                filterTamil: false,
                parseLanguage: 'India',
                defaultQuality: 'HD',
              },
              {
                key: 'tangotv',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u',
                label: 'TangoTV',
                filterTamil: false,
                parseLanguage: 'India',
                defaultQuality: '720p',
              },
              {
                key: 'madurai',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u',
                label: 'Madurai IPTV',
                filterTamil: false,
                parseLanguage: 'Tamil',
              },
              {
                key: 'vinayaga',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u',
                label: 'Vinayaga OTT',
                filterTamil: false,
                parseLanguage: 'Tamil',
              },
              {
                key: 'jayam',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u',
                label: 'Jayam OTT',
                filterTamil: false,
                parseLanguage: 'Tamil',
              },
              {
                key: 'joshua',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u',
                label: 'Joshua OTT',
                filterTamil: false,
                parseLanguage: 'Tamil',
              },
              {
                key: 'ekamra',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ekamraott.m3u',
                label: 'Ekamra OTT',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'amigofx',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/amigofx.m3u',
                label: 'AmigoFX',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'vvsolutions',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/vvsolutions.m3u',
                label: 'VV Solutions',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'streambridge',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/streambridge.m3u',
                label: 'StreamBridge',
                filterTamil: false,
                parseLanguage: 'India',
              },
              {
                key: 'webchnl',
                url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/webchnl.m3u',
                label: 'WebChnl',
                filterTamil: false,
                parseLanguage: 'India',
              },
            ]
          : isRegionalOnly
            ? [
                {
                  key: 'countries_in',
                  url: 'https://iptv-org.github.io/iptv/countries/in.m3u',
                  label: 'iptv-org Catalog',
                  filterTamil: true,
                },
                {
                  key: 'ashoka',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u',
                  label: 'Ashoka Digital',
                  filterTamil: true,
                },
                {
                  key: 'madurai',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u',
                  label: 'Madurai IPTV',
                  filterTamil: true,
                },
                {
                  key: 'livebox',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u',
                  label: 'LiveBox',
                  filterTamil: true,
                },
                {
                  key: 'smartplay',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u',
                  label: 'SmartPlay',
                  filterTamil: true,
                },
                {
                  key: 'tangotv',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u',
                  label: 'TangoTV',
                  filterTamil: true,
                  defaultQuality: '720p',
                },
                {
                  key: 'pishow',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u',
                  label: 'PiShow OTT',
                  filterTamil: true,
                  defaultQuality: 'HD',
                },
                {
                  key: 'vinayaga',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u',
                  label: 'Vinayaga OTT',
                  filterTamil: true,
                },
                {
                  key: 'jayam',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u',
                  label: 'Jayam OTT',
                  filterTamil: true,
                },
                {
                  key: 'joshua',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u',
                  label: 'Joshua OTT',
                  filterTamil: true,
                },
              ]
            : [
                {
                  key: 'tam',
                  url: 'https://iptv-org.github.io/iptv/languages/tam.m3u',
                  label: 'iptv-org Tamil',
                  filterTamil: false,
                },
                {
                  key: 'streams_in',
                  url: 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/in.m3u',
                  label: 'iptv-org India',
                  filterTamil: true,
                },
                {
                  key: 'countries_in',
                  url: 'https://iptv-org.github.io/iptv/countries/in.m3u',
                  label: 'iptv-org Catalog',
                  filterTamil: true,
                },
                {
                  key: 'streams_lk',
                  url: 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/lk.m3u',
                  label: 'iptv-org Sri Lanka',
                  filterTamil: true,
                },
                {
                  key: 'ashoka',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ashokadigital.m3u',
                  label: 'Ashoka Digital',
                  filterTamil: true,
                },
                {
                  key: 'smartplay',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/smartplay.m3u',
                  label: 'SmartPlay',
                  filterTamil: true,
                },
                {
                  key: 'livebox',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/livebox.m3u',
                  label: 'LiveBox',
                  filterTamil: true,
                },
                {
                  key: 'ektv',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/ektv.m3u',
                  label: 'EKTV',
                  filterTamil: true,
                },
                {
                  key: 'nelen',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/kodi21/nelen.m3u',
                  label: 'Tamil Full HD DASH',
                  filterTamil: true,
                  defaultQuality: '1080p',
                },
                {
                  key: 'samsung_in',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/samsungtvplus/in.m3u',
                  label: 'Samsung TV Plus',
                  filterTamil: true,
                  defaultQuality: '1080p',
                },
                {
                  key: 'yupptvfast',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/yupptvfast.m3u',
                  label: 'YuppTV FAST',
                  filterTamil: true,
                  defaultQuality: '720p',
                },
                {
                  key: 'pishow',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/pishow.m3u',
                  label: 'PiShow OTT',
                  filterTamil: true,
                  defaultQuality: 'HD',
                },
                {
                  key: 'tangotv',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/tangotv.m3u',
                  label: 'TangoTV',
                  filterTamil: true,
                  defaultQuality: '720p',
                },
                {
                  key: 'madurai',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/maduraiiptv.m3u',
                  label: 'Madurai IPTV',
                  filterTamil: true,
                },
                {
                  key: 'vinayaga',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/vinayagaott.m3u',
                  label: 'Vinayaga OTT',
                  filterTamil: true,
                },
                {
                  key: 'jayam',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/jayamott.m3u',
                  label: 'Jayam OTT',
                  filterTamil: true,
                },
                {
                  key: 'joshua',
                  url: 'https://raw.githubusercontent.com/amazeyourself/m3u/main/joshuaott.m3u',
                  label: 'Joshua OTT',
                  filterTamil: true,
                },
              ];

        const settled = await Promise.allSettled(
          multiSources.map(async (src) => {
            const text = await fetchLiveTvPlaylistText(src.url, controller.signal);
            if (!text) return { src, channels: [] as LiveTvChannel[] };
            const parsed = parseM3uPlaylist(text, src.parseLanguage ?? 'Tamil', {
              sourceLabel: src.label,
              dropKnownDeadHosts: true,
              excludeRawGroupPattern: src.excludeRawGroupPattern,
            });
            const filtered = src.filterTamil
              ? parsed.filter((ch) => isLikelyTamilChannel(ch))
              : parsed;
            return {
              src,
              channels: tagSupplementalQuality(filtered, src.defaultQuality),
            };
          })
        );
        clearTimeout(timeout);

        let primaryList: LiveTvChannel[] = [];
        let catalogList: LiveTvChannel[] = [];
        const supplementalList: LiveTvChannel[] = [];

        for (const item of settled) {
          if (item.status !== 'fulfilled') continue;
          const { src, channels: list } = item.value;
          if (src.key === 'tam') {
            primaryList = list;
          } else if (src.key === 'countries_in') {
            catalogList = list;
            if (!isAmazeYourselfRepo) {
              supplementalList.push(...list);
            }
          } else {
            supplementalList.push(...list);
          }
        }

        const merged = mergeAndPrioritizeTamilChannels(
          [...BUILT_IN_VIJAY_CHANNELS, ...BUILT_IN_SUN_ZEE_CHANNELS, ...primaryList],
          supplementalList,
          catalogList,
          { maxMirrorsPerChannel: isAmazeYourselfRepo ? 2 : 3 }
        );

        const finalChannels =
          requestedUrl === LIVE_TV_PRESET_FHD_ONLY_URL
            ? merged.filter((ch) => isHdOrBetterQuality(ch.quality))
            : merged;

        if (finalChannels.length === 0) {
          if (savedJson) {
            res.json({
              sourceUrl: savedJson.sourceUrl,
              fetchedAt: savedJson.fetchedAt,
              count: savedJson.channels.length,
              channels: savedJson.channels,
            });
            return;
          }
          res.status(502).json({ error: 'Unable to fetch Live TV playlists right now.' });
          return;
        }

        const fetchedAt = Date.now();
        writeJsonRecordEntry<LiveTvJsonEntry>(
          LIVE_TV_JSON_FILE,
          requestedUrl,
          {
            schemaVersion: LIVE_TV_CACHE_VERSION,
            channels: finalChannels,
            fetchedAt,
            sourceUrl: requestedUrl,
          },
          20
        );

        res.json({
          sourceUrl: requestedUrl,
          fetchedAt,
          count: finalChannels.length,
          channels: finalChannels,
        });
        return;
      }

      const upstream = await fetchSafeExternal(
        requestedUrl,
        {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json, audio/x-mpegurl, application/vnd.apple.mpegurl, text/plain, */*',
        },
        controller.signal
      );
      clearTimeout(timeout);

      if (!upstream.ok) {
        await upstream.body?.cancel();
        if (savedJson) {
          res.json({
            sourceUrl: savedJson.sourceUrl,
            fetchedAt: savedJson.fetchedAt,
            count: savedJson.channels.length,
            channels: savedJson.channels,
          });
          return;
        }
        res.status(502).json({ error: `Playlist host returned HTTP ${upstream.status}` });
        return;
      }

      const maxCustomBytes = isCustomJsonUrl ? 25_000_000 : 8_000_000;
      const rawText = (await upstream.text()).slice(0, maxCustomBytes);
      const trimmedCustom = rawText.trimStart();
      const parsedCustom =
        isCustomJsonUrl || trimmedCustom.startsWith('{') || trimmedCustom.startsWith('[')
          ? parseGmaxJioTvMasterJson(rawText, {
              sourcePrefix: 'Custom JSON',
              dropKnownDeadHosts: true,
            })
          : parseM3uPlaylist(
              rawText,
              /\/tam\.m3u|tamil|madurai|nellai|vinayaga|jayam|joshua|livebox/i.test(
                requestedUrl
              )
                ? 'Tamil'
                : 'India',
              {
                dropKnownDeadHosts: true,
              }
            );
      const channels = mergeAndPrioritizeTamilChannels(parsedCustom, [], [], {
        maxMirrorsPerChannel: 3,
      });
      const fetchedAt = Date.now();
      if (channels.length > 0) {
        writeJsonRecordEntry<LiveTvJsonEntry>(
          LIVE_TV_JSON_FILE,
          requestedUrl,
          {
            schemaVersion: LIVE_TV_CACHE_VERSION,
            channels,
            fetchedAt,
            sourceUrl: upstream.url || requestedUrl,
          },
          20
        );
      }

      res.json({
        sourceUrl: upstream.url || requestedUrl,
        fetchedAt,
        count: channels.length,
        channels,
      });
    } catch {
      clearTimeout(timeout);
      if (savedJson) {
        res.json({
          sourceUrl: savedJson.sourceUrl,
          fetchedAt: savedJson.fetchedAt,
          count: savedJson.channels.length,
          channels: savedJson.channels,
        });
        return;
      }
      res.status(502).json({ error: 'Could not fetch Live TV list' });
    }
  });

  // Live TV Upstream India Proxy Management (masked status only; secrets never returned to browser)
  app.get('/api/live-tv/proxy', (_req, res) => {
    res.json(getPublicLiveTvProxyStatus());
  });

  app.post('/api/live-tv/proxy', async (req, res) => {
    const rawProxyUrl = typeof req.body?.proxyUrl === 'string' ? req.body.proxyUrl.trim() : '';
    const hasRouteMode = req.body?.routeMode !== undefined;
    const currentState = getActiveLiveTvProxyState();
    const routeMode = hasRouteMode
      ? normalizeProxyRouteMode(req.body?.routeMode)
      : currentState.routeMode;

    if (!rawProxyUrl) {
      if (!currentState.proxyUrl) {
        res.status(400).json({ error: 'Enter an http://, https://, or socks5:// proxy URL.' });
        return;
      }
      saveRuntimeLiveTvProxyConfig(
        currentState.source === 'runtime' ? currentState.proxyUrl : null,
        routeMode
      );
      res.json(getPublicLiveTvProxyStatus());
      return;
    }

    const validated = await assertSafeProxyUrlWithDns(rawProxyUrl, { allowPrivateHost: false });
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    saveRuntimeLiveTvProxyConfig(validated.normalizedUrl, routeMode);
    res.json(getPublicLiveTvProxyStatus());
  });

  app.delete('/api/live-tv/proxy', (_req, res) => {
    const currentState = getActiveLiveTvProxyState();
    saveRuntimeLiveTvProxyConfig(null, currentState.routeMode);
    res.json(getPublicLiveTvProxyStatus());
  });

  app.post('/api/live-tv/proxy/test', async (req, res) => {
    const rawProxyUrl = typeof req.body?.proxyUrl === 'string' ? req.body.proxyUrl.trim() : '';
    let targetProxyUrl: string | null = null;
    let ffmpegSupported = false;

    if (rawProxyUrl) {
      const validated = await assertSafeProxyUrlWithDns(rawProxyUrl, { allowPrivateHost: false });
      if (!validated.ok) {
        res.status(400).json({ ok: false, error: validated.error });
        return;
      }
      targetProxyUrl = validated.normalizedUrl;
      ffmpegSupported = validated.ffmpegSupported;
    } else {
      const active = getActiveLiveTvProxyState();
      if (active.proxyUrl) {
        const revalidated = await assertSafeProxyUrlWithDns(active.proxyUrl, { allowPrivateHost: false });
        if (!revalidated.ok) {
          res.status(400).json({ ok: false, error: revalidated.error });
          return;
        }
        targetProxyUrl = revalidated.normalizedUrl;
        ffmpegSupported = revalidated.ffmpegSupported;
      }
    }

    if (!targetProxyUrl) {
      res.status(400).json({ ok: false, error: 'Enter or save a proxy URL before testing.' });
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const dispatcher = getDispatcherForProxyUrl(targetProxyUrl);
      const checkRes = await undiciFetch('https://ipwho.is/', {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        dispatcher,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
      });
      clearTimeout(timer);
      if (!checkRes.ok) {
        res.status(502).json({
          ok: false,
          error: `Proxy test returned HTTP ${checkRes.status}. Check proxy credentials or host status.`,
        });
        return;
      }
      const data = (await checkRes.json()) as {
        success?: boolean;
        ip?: string;
        country?: string;
        country_code?: string;
      };
      const countryCode = typeof data.country_code === 'string' ? data.country_code.toUpperCase() : '';
      res.json({
        ok: true,
        ip: typeof data.ip === 'string' ? data.ip : undefined,
        country: typeof data.country === 'string' ? data.country : undefined,
        countryCode: countryCode || undefined,
        isIndia: countryCode === 'IN',
        ffmpegSupported,
      });
    } catch {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: 'Could not reach upstream proxy or tunnel timed out. Verify host, port, and auth.',
      });
    }
  });

  // Range-Aware & HLS-Rewriting Stream Proxy so CORS-restricted MP4/WebM/M3U8 links play inside MX Studio
  app.get('/api/proxy-stream', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawReferer = sanitizeM3uHeaderValue(
      sanitizeHeaderValue(typeof req.query.referer === 'string' ? req.query.referer : undefined)
    );
    const rawUa = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.ua));
    const rawCookie = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.cookie));
    const rawOrigin = normalizeSafeOriginHeader(
      sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.origin))
    );
    const hasClearKey = req.query.clearkey === '1';
    if (!(await assertSafeExternalUrl(rawUrl))) {
      res.status(400).end();
      return;
    }

    const controller = new AbortController();
    const connectTimeout = setTimeout(() => controller.abort(), 25_000);
    let nodeStream: Readable | null = null;
    res.on('close', () => {
      if (!res.writableFinished) {
        controller.abort();
        nodeStream?.destroy();
      }
    });

    try {
      const extraHeaders: Record<string, string> = {};
      const sanitizedRange = sanitizeHttpRangeHeader(req.headers.range);
      if (sanitizedRange) {
        extraHeaders.Range = sanitizedRange;
      }
      if (rawUa) {
        extraHeaders['User-Agent'] = rawUa;
      }

      const upstream = await fetchWithRefererFallback(
        rawUrl,
        rawReferer,
        extraHeaders,
        controller.signal,
        rawCookie,
        undefined,
        rawOrigin,
        true
      );
      clearTimeout(connectTimeout);

      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

      const finalUpstreamUrl = upstream.url || rawUrl;
      let upstreamType = upstream.headers.get('content-type') || '';
      const lowerPath = finalUpstreamUrl.split('?')[0].toLowerCase();
      if (!upstreamType || /application\/octet-stream/i.test(upstreamType)) {
        if (lowerPath.endsWith('.mp4') || lowerPath.endsWith('.m4v')) upstreamType = 'video/mp4';
        else if (lowerPath.endsWith('.webm')) upstreamType = 'video/webm';
        else if (lowerPath.endsWith('.mov')) upstreamType = 'video/quicktime';
        else if (lowerPath.endsWith('.mkv')) upstreamType = 'video/x-matroska';
        else if (lowerPath.endsWith('.m3u8')) upstreamType = 'application/vnd.apple.mpegurl';
        else if (lowerPath.endsWith('.mpd')) upstreamType = 'application/dash+xml';
        else if (lowerPath.endsWith('.ts')) upstreamType = 'video/mp2t';
        else if (lowerPath.endsWith('.mp3')) upstreamType = 'audio/mpeg';
        else if (lowerPath.endsWith('.flac')) upstreamType = 'audio/flac';
        else if (lowerPath.endsWith('.m4a')) upstreamType = 'audio/mp4';
        else if (lowerPath.endsWith('.ogg') || lowerPath.endsWith('.opus')) upstreamType = 'audio/ogg';
        else if (lowerPath.endsWith('.wav')) upstreamType = 'audio/wav';
      }

      const isBlockedActiveMime = (ct: string): boolean =>
        /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|(?:text|application)\/(?:x-)?(?:java|ecma)script)\b/i.test(
          ct.trim()
        );

      const explicitHls =
        upstream.ok &&
        (upstreamType.toLowerCase().includes('mpegurl') ||
          lowerPath.endsWith('.m3u8') ||
          lowerPath.endsWith('.m3u'));

      const explicitDash =
        upstream.ok &&
        (upstreamType.toLowerCase().includes('dash+xml') || lowerPath.endsWith('.mpd'));

      if (explicitDash && upstream.body) {
        const manifestText = (await upstream.text()).slice(0, 2_000_000);
        const rewritten = rewriteDashManifestUrls(
          manifestText,
          finalUpstreamUrl,
          rawReferer,
          rawUa,
          rawCookie,
          rawOrigin,
          hasClearKey
        );
        res.status(upstream.status);
        res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(rewritten);
        return;
      }

      if (explicitHls && upstream.body) {
        const manifestText = (await upstream.text()).slice(0, 2_000_000);
        const rewritten = rewriteHlsManifestUrls(
          manifestText,
          finalUpstreamUrl,
          rawReferer,
          rawUa,
          rawCookie,
          rawOrigin
        );
        res.status(upstream.status);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(rewritten);
        return;
      }

      if (!upstream.body) {
        if (isBlockedActiveMime(upstreamType)) {
          res.status(415).end();
          return;
        }
        res.status(upstream.status);
        if (upstreamType) res.setHeader('content-type', upstreamType);
        res.end();
        return;
      }

      if (isBlockedActiveMime(upstreamType)) {
        await upstream.body.cancel().catch(() => {});
        res.status(415).end();
        return;
      }

      const mayBeTextPlaylist =
        upstream.ok &&
        !req.headers.range &&
        (!upstreamType ||
          /text\/|octet-stream|xml|plain/i.test(upstreamType) ||
          !/\.(mp4|m4v|webm|mov|mkv|ts|m4s|mp3|flac|m4a|ogg|opus|wav)$/i.test(lowerPath));

      if (mayBeTextPlaylist) {
        const reader = upstream.body.getReader();
        const firstRead = await reader.read();
        if (firstRead.done) {
          res.status(upstream.status);
          if (upstreamType) res.setHeader('content-type', upstreamType);
          res.end();
          return;
        }
        const firstChunk = firstRead.value;
        const headSample = Buffer.from(firstChunk.subarray(0, 512))
          .toString('utf8')
          .replace(/^\uFEFF/, '')
          .trimStart();

        if (/^<!doctype\s+html\b|^<html\b|^<head\b|^<body\b|^<script\b|^<svg\b/i.test(headSample)) {
          await reader.cancel().catch(() => {});
          res.status(415).end();
          return;
        }

        if (headSample.startsWith('#EXTM3U')) {
          const chunks: Uint8Array[] = [firstChunk];
          let totalBytes = firstChunk.byteLength;
          while (totalBytes < 2_000_000) {
            const next = await reader.read();
            if (next.done) break;
            chunks.push(next.value);
            totalBytes += next.value.byteLength;
          }
          await reader.cancel().catch(() => {});
          const manifestText = Buffer.concat(chunks.map((c) => Buffer.from(c)))
            .toString('utf8')
            .slice(0, 2_000_000);
          const rewritten = rewriteHlsManifestUrls(
            manifestText,
            finalUpstreamUrl,
            rawReferer,
            rawUa,
            rawCookie,
            rawOrigin
          );
          res.status(upstream.status);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(rewritten);
          return;
        }

        if (/^<\?xml[\s\S]{0,200}<MPD\b|<MPD\b/i.test(headSample)) {
          const chunks: Uint8Array[] = [firstChunk];
          let totalBytes = firstChunk.byteLength;
          while (totalBytes < 2_000_000) {
            const next = await reader.read();
            if (next.done) break;
            chunks.push(next.value);
            totalBytes += next.value.byteLength;
          }
          await reader.cancel().catch(() => {});
          const manifestText = Buffer.concat(chunks.map((c) => Buffer.from(c)))
            .toString('utf8')
            .slice(0, 2_000_000);
          const rewritten = rewriteDashManifestUrls(
            manifestText,
            finalUpstreamUrl,
            rawReferer,
            rawUa,
            rawCookie,
            rawOrigin,
            hasClearKey
          );
          res.status(upstream.status);
          res.setHeader('Content-Type', 'application/dash+xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(rewritten);
          return;
        }

        res.status(upstream.status);
        if (upstreamType) res.setHeader('content-type', upstreamType);
        for (const h of ['content-length', 'content-range', 'accept-ranges']) {
          const v = upstream.headers.get(h);
          if (v) res.setHeader(h, v);
        }
        if (!upstream.headers.get('accept-ranges')) {
          res.setHeader('accept-ranges', 'bytes');
        }

        nodeStream = Readable.from(
          (async function* () {
            yield Buffer.from(firstChunk);
            while (true) {
              const next = await reader.read();
              if (next.done) break;
              yield Buffer.from(next.value);
            }
          })()
        );
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.destroy();
        });
        nodeStream.pipe(res);
        return;
      }

      res.status(upstream.status);
      if (upstreamType) res.setHeader('content-type', upstreamType);

      for (const h of ['content-length', 'content-range', 'accept-ranges']) {
        const v = upstream.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('accept-ranges', 'bytes');
      }

      nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
      nodeStream.pipe(res);
    } catch {
      clearTimeout(connectTimeout);
      if (!res.headersSent) res.status(502).end();
    }
  });

  // Fast Live TV Stream Probe (detects extensionless HLS/DASH/TS/FLV & upstream HTTP 403/404 status)
  app.get('/api/live-tv/probe', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawReferer = sanitizeM3uHeaderValue(
      sanitizeHeaderValue(typeof req.query.referer === 'string' ? req.query.referer : undefined)
    );
    const rawUa = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.ua));
    const rawCookie = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.cookie));
    const rawOrigin = normalizeSafeOriginHeader(
      sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.origin))
    );
    if (!(await assertSafeExternalUrl(rawUrl))) {
      res.status(400).json({ ok: false, error: 'Invalid stream URL' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    req.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });

    try {
      const extraHeaders: Record<string, string> = {};
      if (rawUa) extraHeaders['User-Agent'] = rawUa;
      const upstream = await fetchWithRefererFallback(
        rawUrl,
        rawReferer,
        extraHeaders,
        controller.signal,
        rawCookie,
        undefined,
        rawOrigin,
        true
      );
      clearTimeout(timeout);

      const finalUrl = upstream.url || rawUrl;
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!upstream.ok) {
        await upstream.body?.cancel().catch(() => {});
        res.json({ ok: false, status: upstream.status, finalUrl, contentType: ct });
        return;
      }

      let format: 'hls' | 'dash' | 'native' | 'remux' = 'remux';
      if (ct.includes('mpegurl') || /\.m3u8?(\?|$)/i.test(finalUrl)) {
        format = 'hls';
        await upstream.body?.cancel().catch(() => {});
      } else if (ct.includes('dash+xml') || /\.mpd(\?|$)/i.test(finalUrl)) {
        format = 'dash';
        await upstream.body?.cancel().catch(() => {});
      } else if (ct.includes('video/mp4') || ct.includes('video/webm')) {
        format = 'native';
        await upstream.body?.cancel().catch(() => {});
      } else if (upstream.body) {
        const reader = upstream.body.getReader();
        const first = await reader.read().catch(() => ({ done: true, value: undefined }));
        await reader.cancel().catch(() => {});
        const buf = first.value ? Buffer.from(first.value.subarray(0, 512)) : Buffer.alloc(0);
        const text = buf.toString('utf8').replace(/^\uFEFF/, '').trimStart();
        if (text.startsWith('#EXTM3U')) {
          format = 'hls';
        } else if (/^<\?xml[\s\S]{0,200}<MPD\b|<MPD\b/i.test(text)) {
          format = 'dash';
        } else if (/^<!doctype html|^<html/i.test(text)) {
          res.json({ ok: false, status: 415, finalUrl, contentType: ct });
          return;
        } else {
          format = 'remux';
        }
      }

      res.json({ ok: true, format, finalUrl, contentType: ct });
    } catch (err) {
      clearTimeout(timeout);
      res.json({ ok: false, status: 502, error: sanitizeErrorMessage(err, 'Probe failed') });
    }
  });

  // Live FFmpeg Compatibility Remux/Transcode endpoint for HEVC (hvc1), raw MPEG-TS, AC-3, or DASH streams on Web
  app.get('/api/live-remux', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawReferer = sanitizeM3uHeaderValue(
      sanitizeHeaderValue(typeof req.query.referer === 'string' ? req.query.referer : undefined)
    );
    const rawUa = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.ua));
    const rawCookie = sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.cookie));
    const safeOrigin = normalizeSafeOriginHeader(
      sanitizeM3uHeaderValue(sanitizeHeaderValue(req.query.origin))
    );

    if (!(await assertSafeExternalUrl(rawUrl))) {
      res.status(400).json({ error: 'Invalid stream URL' });
      return;
    }

    const safeReferer = rawReferer && (await assertSafeExternalUrl(rawReferer)) ? rawReferer : undefined;
    const { dispatcher: liveProxyDispatcher, httpProxyForFfmpeg } = resolveLiveTvProxyDispatcher(rawUrl);
    let resolvedStreamUrl = rawUrl;
    const preflightCtrl = new AbortController();
    const preflightTimer = setTimeout(() => preflightCtrl.abort(), 5000);
    try {
      const checked = await resolveSafeExternalRedirectChain(
        rawUrl,
        {
          'User-Agent': rawUa || BROWSER_USER_AGENT,
          ...(safeReferer ? { Referer: safeReferer } : {}),
          ...(safeOrigin ? { Origin: safeOrigin } : {}),
          ...(rawCookie ? { Cookie: rawCookie } : {}),
        },
        preflightCtrl.signal,
        5,
        liveProxyDispatcher
      );
      resolvedStreamUrl = checked.finalUrl;
    } catch {
      clearTimeout(preflightTimer);
      res.status(400).json({ error: 'Blocked unsafe or unreachable stream redirect.' });
      return;
    } finally {
      clearTimeout(preflightTimer);
    }

    const releaseTranscodeSlot = tryAcquireTranscodeSlot();
    if (!releaseTranscodeSlot) {
      res.status(503).json({ error: 'Transcoder busy. Please retry in a few seconds.' });
      return;
    }

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      releaseTranscodeSlot();
    });

    const ffmpegBin = findFfmpegBin();
    const ffprobeBin = findFfprobeBin();
    const headerLines = [`User-Agent: ${rawUa || BROWSER_USER_AGENT}`];
    if (safeReferer) {
      headerLines.push(`Referer: ${safeReferer}`);
    }
    if (safeOrigin) {
      headerLines.push(`Origin: ${safeOrigin}`);
    }
    if (rawCookie) {
      headerLines.push(`Cookie: ${rawCookie}`);
    }
    const headersArg = `${headerLines.join('\r\n')}\r\n`;

    const ffmpegProxyArgs = httpProxyForFfmpeg ? ['-http_proxy', httpProxyForFfmpeg] : [];
    // Fast codec probe: copy H.264 8-bit video with zero CPU transcoding; transcode only HEVC/MPEG-2/10-bit/4K
    let canCopyVideo = false;
    let videoWidth = 0;
    try {
      const { stdout } = await execFileAsync(
        ffprobeBin,
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'http,https,tcp,tls,crypto',
          ...ffmpegProxyArgs,
          '-headers',
          headersArg,
          '-timeout',
          '3000000',
          '-show_entries',
          'stream=codec_name,codec_type,pix_fmt,width,height',
          '-of',
          'json',
          resolvedStreamUrl,
        ],
        { timeout: 3500, maxBuffer: 1024 * 1024 }
      );
      const parsed = JSON.parse(stdout) as {
        streams?: Array<{
          codec_type?: string;
          codec_name?: string;
          pix_fmt?: string;
          width?: number;
        }>;
      };
      const primaryVideo = parsed.streams?.find((s) => s.codec_type === 'video');
      if (primaryVideo) {
        videoWidth = primaryVideo.width || 0;
        canCopyVideo = inferCanCopyVideoFromCodec(primaryVideo.codec_name, primaryVideo.pix_fmt);
      }
    } catch {
      // Fallback to safe H.264 transcode if probe fails/times out
    }

    if (clientClosed || res.writableEnded) {
      releaseTranscodeSlot();
      return;
    }

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'http,https,tcp,tls,crypto',
      ...ffmpegProxyArgs,
      '-headers',
      headersArg,
      '-rw_timeout',
      '12000000',
      '-reconnect',
      '1',
      '-reconnect_streamed',
      '1',
      '-reconnect_delay_max',
      '4',
      '-probesize',
      '5000000',
      '-analyzeduration',
      '5000000',
      '-fflags',
      '+genpts+discardcorrupt',
      '-i',
      resolvedStreamUrl,
      '-map',
      '0:v:0?',
      '-map',
      '0:a:0?',
    ];

    if (canCopyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '0');
      if (videoWidth > 1920) {
        args.push('-vf', "scale='min(1920,iw)':-2");
      }
      args.push(
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-crf',
        '22',
        '-maxrate',
        '5500k',
        '-bufsize',
        '11000k',
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0'
      );
    }

    args.push(
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ac',
      '2',
      '-ar',
      '44100',
      '-avoid_negative_ts',
      'make_zero',
      '-max_muxing_queue_size',
      '1024',
      '-f',
      'mp4',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    );

    const child = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let sentHeaders = false;
    let firstBytesSeen = false;

    child.stderr.resume();
    child.stderr.on('error', () => {});

    const killChild = () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    };
    const startupTimer = setTimeout(() => {
      if (!firstBytesSeen) {
        killChild();
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).end();
        }
      }
    }, 15_000);

    req.on('close', killChild);
    res.on('close', killChild);
    res.on('error', killChild);
    child.stdout.on('error', killChild);

    child.stdout.on('data', (chunk: Buffer) => {
      firstBytesSeen = true;
      clearTimeout(startupTimer);
      if (!sentHeaders && !res.headersSent) {
        sentHeaders = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        res.setHeader('Cache-Control', 'no-store');
      }
      if (!res.writableEnded) {
        const canContinue = res.write(chunk);
        if (!canContinue && !child.stdout.destroyed) {
          child.stdout.pause();
          res.once('drain', () => {
            if (!child.killed && !child.stdout.destroyed && !res.writableEnded) {
              child.stdout.resume();
            }
          });
        }
      }
    });

    child.stdout.on('end', () => {
      clearTimeout(startupTimer);
      if (!res.writableEnded) {
        if (!res.headersSent) res.status(502);
        res.end();
      }
    });

    child.on('error', () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!res.headersSent && !res.writableEnded) {
        res.status(501).json({ error: 'FFmpeg transcoder unavailable' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    child.on('close', () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!res.headersSent && !res.writableEnded) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  // Universal FFmpeg SW Remux/Transcoding endpoint for Desktop & Web
  // Resolves HEVC (H.265), MKV, AVI, AC-3, E-AC-3, DTS, 10-bit and incompatible media streams on-the-fly
  app.get('/api/video-remux', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    const startSecRaw = Number(req.query.startSec);
    const startSec = Number.isFinite(startSecRaw) && startSecRaw > 0 ? Math.min(86_400, Math.floor(startSecRaw)) : 0;
    const audioIdxRaw = Number(req.query.audioIdx);
    const audioIdx = Number.isInteger(audioIdxRaw) && audioIdxRaw >= 0 && audioIdxRaw <= 32 ? audioIdxRaw : 0;
    const forceTranscode = req.query.forceTranscode === '1' || req.query.forceTranscode === 'true';

    let inputSource = '';
    let isLocalFile = false;

    if (rawPath) {
      if (rawPath.includes('\0')) {
        res.status(400).json({ error: 'Invalid file path' });
        return;
      }
      try {
        if (!fs.existsSync(rawPath) || !fs.statSync(rawPath).isFile()) {
          res.status(404).json({ error: 'Local video file does not exist.' });
          return;
        }
        inputSource = rawPath;
        isLocalFile = true;
      } catch {
        res.status(400).json({ error: 'Inaccessible local file.' });
        return;
      }
    } else if (rawUrl) {
      const isLoopback = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(rawUrl);
      if (!isLoopback) {
        if (!(await assertSafeExternalUrl(rawUrl))) {
          res.status(400).json({ error: 'Invalid or unsafe stream URL' });
          return;
        }
      }
      inputSource = rawUrl;
    } else {
      res.status(400).json({ error: 'Missing url or path parameter' });
      return;
    }

    const releaseTranscodeSlot = tryAcquireTranscodeSlot();
    if (!releaseTranscodeSlot) {
      res.status(503).json({ error: 'Transcoder busy. Please retry in a few seconds.' });
      return;
    }

    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      releaseTranscodeSlot();
    });

    const ffmpegBin = findFfmpegBin();
    const ffprobeBin = findFfprobeBin();

    let canCopyVideo = false;
    let canCopyAudio = false;
    let videoWidth = 0;

    if (!forceTranscode) {
      try {
        const probeArgs = [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name,codec_type,pix_fmt,width,height,channels',
          '-of',
          'json',
        ];
        if (!isLocalFile) {
          probeArgs.push('-protocol_whitelist', 'http,https,tcp,tls,crypto', '-timeout', '3000000');
        }
        probeArgs.push(inputSource);
        const { stdout } = await execFileAsync(ffprobeBin, probeArgs, {
          timeout: 4000,
          maxBuffer: 1024 * 1024,
        });
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            pix_fmt?: string;
            width?: number;
            channels?: number;
          }>;
        };
        const primaryVideo = parsed.streams?.find((s) => s.codec_type === 'video');
        if (primaryVideo) {
          videoWidth = primaryVideo.width || 0;
          canCopyVideo = inferCanCopyVideoFromCodec(primaryVideo.codec_name, primaryVideo.pix_fmt);
        }
        const primaryAudio = parsed.streams?.find((s) => s.codec_type === 'audio');
        if (primaryAudio) {
          const aCodec = (primaryAudio.codec_name || '').toLowerCase();
          canCopyAudio = (aCodec === 'aac' || aCodec === 'mp3') && (primaryAudio.channels || 2) <= 2;
        }
      } catch {
        // Fall back to software transcoding for maximum safety
        canCopyVideo = false;
        canCopyAudio = false;
      }
    }

    if (clientClosed || res.writableEnded) {
      releaseTranscodeSlot();
      return;
    }

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
    ];
    if (!isLocalFile) {
      args.push(
        '-protocol_whitelist',
        'http,https,tcp,tls,crypto',
        '-rw_timeout',
        '10000000',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '4'
      );
    }
    args.push(
      '-fflags',
      '+nobuffer+genpts+discardcorrupt',
      '-probesize',
      '2000000',
      '-analyzeduration',
      '2000000'
    );
    if (startSec > 0) {
      args.push('-ss', String(startSec));
    }
    args.push('-i', inputSource);
    args.push('-map', '0:v:0?', '-map', `0:a:${audioIdx}?`);

    if (canCopyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-tune',
        'zerolatency',
        '-threads',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high',
        '-level',
        '4.1',
        '-crf',
        '23',
        '-g',
        '48',
        '-sc_threshold',
        '0'
      );
      if (videoWidth > 1920) {
        args.push('-vf', "scale='min(1920,iw)':-2");
      }
    }

    if (canCopyAudio) {
      args.push('-c:a', 'copy');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '44100');
    }

    args.push(
      '-f',
      'mp4',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    );

    const child = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let sentHeaders = false;
    let firstBytesSeen = false;

    child.stderr.resume();
    child.stderr.on('error', () => {});

    const killChild = () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    };
    const startupTimer = setTimeout(() => {
      if (!firstBytesSeen) {
        killChild();
        if (!res.headersSent && !res.writableEnded) {
          res.status(504).json({ error: 'Transcoder timed out waiting for input frames.' });
        }
      }
    }, 15_000);

    req.on('close', killChild);
    res.on('close', killChild);
    res.on('error', killChild);
    child.stdout.on('error', killChild);

    child.stdout.on('data', (chunk: Buffer) => {
      firstBytesSeen = true;
      clearTimeout(startupTimer);
      if (!sentHeaders && !res.headersSent) {
        sentHeaders = true;
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Cache-Control', 'no-store');
      }
      if (!res.writableEnded) {
        const canContinue = res.write(chunk);
        if (!canContinue && !child.stdout.destroyed) {
          child.stdout.pause();
          res.once('drain', () => {
            if (!child.killed && !child.stdout.destroyed && !res.writableEnded) {
              child.stdout.resume();
            }
          });
        }
      }
    });

    child.stdout.on('end', () => {
      clearTimeout(startupTimer);
      if (!res.writableEnded) {
        if (!res.headersSent) res.status(502);
        res.end();
      }
    });

    child.on('error', () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!res.headersSent && !res.writableEnded) {
        res.status(501).json({ error: 'FFmpeg transcoder unavailable on this system.' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });

    child.on('close', () => {
      clearTimeout(startupTimer);
      releaseTranscodeSlot();
      if (!res.headersSent && !res.writableEnded) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  const moviesApi = registerMoviesRoutes(app);
  registerTelegramBotRoutes(app, { onRefreshMovie: moviesApi.refreshMovieById });
  registerConnectivityRoutes(app);

  if (process.env.NODE_ENV === 'production') {
    const distPath = process.env.MX_DIST_DIR
      ? path.resolve(process.env.MX_DIST_DIR)
      : fs.existsSync(path.resolve(__dirname, 'dist'))
        ? path.resolve(__dirname, 'dist')
        : path.resolve(__dirname, '..', 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });

    const server = app.listen(PORT, HOST, () => {
      console.log(`MX Studio server running on http://${HOST}:${PORT}`);
    });
    server.on('error', (err) => {
      console.error('Server listen error:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    });
  } else {
    const viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
        },
        appType: 'spa',
      });
      return vite.middlewares;
    })();

    app.use(async (req, res, next) => {
      try {
        const viteMiddleware = await viteReadyPromise;
        viteMiddleware(req, res, next);
      } catch (err) {
        next(err);
      }
    });

    const server = app.listen(PORT, HOST, () => {
      console.log(`MX Studio server running on http://${HOST}:${PORT}`);
    });
    server.on('error', (err) => {
      console.error('Server listen error:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    });
    void viteReadyPromise.catch((err) => {
      console.error('Vite middleware initialization failed:', err instanceof Error ? err.message : err);
    });
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled async rejection (guarded):', reason instanceof Error ? reason.message : reason);
});

startServer();
