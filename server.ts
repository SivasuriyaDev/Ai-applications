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

function buildUpstreamHeaders(targetUrl: string, referer?: string): Record<string, string> {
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
  return headers;
}

async function fetchWithRefererFallback(
  url: string,
  referer?: string,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal
): Promise<Response> {
  const firstHeaders = { ...buildUpstreamHeaders(url, referer), ...extraHeaders };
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
      headers: { ...buildUpstreamHeaders(url), ...extraHeaders },
    });
  }
  return firstRes;
}

async function fetchUrlMetadataAndHtml(
  url: string,
  referer?: string
): Promise<{
  finalUrl: string;
  contentType: string;
  contentLength?: number;
  html?: string;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetchWithRefererFallback(url, referer, undefined, controller.signal);

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Upstream returned HTTP ${response.status}`);
    }

    const contentType = response.headers.get('content-type') || '';
    const lenHeader = response.headers.get('content-length');
    const contentLength = lenHeader ? Number(lenHeader) : undefined;
    const finalUrl = response.url || url;

    // If upstream is already a direct video/audio/HLS stream, cancel body and return directly
    const lowerType = contentType.toLowerCase();
    if (
      lowerType.startsWith('video/') ||
      lowerType.startsWith('audio/') ||
      lowerType.includes('mpegurl') ||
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
      const { targetUrl, wasEmbedSnippet } = parseDownloaderInput(rawInput);
      if (!targetUrl) {
        res.status(400).json({
          error: 'Enter a valid http(s) video link, webpage URL, or <iframe> embed code.',
        });
        return;
      }

      const firstPass = await fetchUrlMetadataAndHtml(targetUrl, targetUrl);
      const lowerCt = firstPass.contentType.toLowerCase();
      const isTextDocument =
        lowerCt.includes('text/html') ||
        lowerCt.includes('application/xhtml') ||
        lowerCt.includes('xml');
      const looksDirectMedia =
        lowerCt.startsWith('video/') ||
        lowerCt.startsWith('audio/') ||
        lowerCt.includes('mpegurl') ||
        (!isTextDocument &&
          /\.(mp4|m4v|webm|mkv|mov|m3u8|mpd|mp3|m4a|opus|flac)(\?|$)/i.test(firstPass.finalUrl));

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
          const nested = await fetchUrlMetadataAndHtml(embedUrl, firstPass.finalUrl);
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

      res.json({
        sourceUrl: firstPass.finalUrl,
        pageTitle: extracted.pageTitle,
        embedUrls: Array.from(allEmbeds),
        streams: allStreams,
        note:
          allStreams.length === 0 && allEmbeds.size > 0
            ? 'Embedded player detected. Some DRM or JS-encrypted hosts block automated server extraction; use Preview Embed or direct stream URLs.'
            : allStreams.length === 0
              ? 'No direct downloadable video streams found on this URL. Protected DRM streams cannot be downloaded without host authorization.'
              : undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Extraction failed';
      res.status(502).json({ error: `Could not inspect URL: ${message}` });
    }
  });

  // Direct Binary Download & HLS-to-MP4 FFmpeg Remux Endpoint
  app.get('/api/download-video', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : 'mx_studio_video';
    const rawReferer = typeof req.query.referer === 'string' ? req.query.referer : undefined;

    if (!isSafeExternalHttpUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid or restricted video URL.' });
      return;
    }

    const format = inferStreamFormat(rawUrl);
    const filename = sanitizeDownloadFilename(rawTitle, format.kind);

    if (format.kind === 'hls') {
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

      const headersArg = rawReferer && isSafeExternalHttpUrl(rawReferer)
        ? `Referer: ${rawReferer}\r\nUser-Agent: ${BROWSER_USER_AGENT}\r\n`
        : `User-Agent: ${BROWSER_USER_AGENT}\r\n`;

      const ff = spawn('ffmpeg', [
        '-loglevel',
        'error',
        '-headers',
        headersArg,
        '-i',
        rawUrl,
        '-c',
        'copy',
        '-bsf:a',
        'aac_adtstoasc',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ]);

      req.on('close', () => {
        if (!ff.killed) ff.kill('SIGTERM');
      });

      ff.stdout.pipe(res);
      ff.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'HLS remuxer unavailable.' });
        }
      });
      ff.on('close', (code) => {
        if (code !== 0 && !res.headersSent) {
          res.status(502).json({ error: 'Failed to remux HLS video stream.' });
        }
      });
      return;
    }

    try {
      const upstream = await fetchWithRefererFallback(rawUrl, rawReferer);

      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).json({
          error: `Upstream returned HTTP ${upstream.status}`,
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

  // Range-Aware Stream Proxy so CORS-restricted MP4/WebM links play inside MX Studio's PlayerModal
  app.get('/api/proxy-stream', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const rawReferer = typeof req.query.referer === 'string' ? req.query.referer : undefined;
    if (!isSafeExternalHttpUrl(rawUrl)) {
      res.status(400).end();
      return;
    }

    try {
      const extraHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        extraHeaders.Range = req.headers.range;
      }

      const upstream = await fetchWithRefererFallback(rawUrl, rawReferer, extraHeaders);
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
