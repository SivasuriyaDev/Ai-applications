import express from 'express';
import path from 'path';
import { spawn } from 'child_process';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  extractMediaFromHtml,
  inferQualityFromUrl,
  inferStreamFormat,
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
          error: 'Enter a valid http(s) video link, webpage URL, or <iframe> embed code.',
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

  // Inbuilt FFmpeg Downloader: Supports Video (MP4/HLS/DASH/MKV/WebM/AVI/FLV/TS) + Audio Only (MP3/M4A) + Auth Cookies
  app.get('/api/download-video', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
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
      (format.kind === 'hls' ||
        format.kind === 'dash' ||
        isTsContainer ||
        isLegacyTranscodeContainer);

    if (mode === 'audio' || needsFfmpegVideoTransmux) {
      const ffArgs: string[] = [
        '-loglevel',
        'error',
        '-headers',
        ffHeaders,
        '-i',
        rawUrl,
      ];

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
        if (isLegacyTranscodeContainer) {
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
