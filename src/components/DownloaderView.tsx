import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Music,
  Play,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { formatFileSize } from '../utils/subtitles';
import {
  sanitizeDownloadFilename,
  type ExtractedVideoStream,
  type VideoExtractionResult,
} from '../utils/videoExtractor';

interface DownloadedHistoryItem {
  id: string;
  title: string;
  url: string;
  formatLabel: string;
  qualityLabel: string;
  savedAt: string;
  localPlayable: boolean;
}

interface DownloaderViewProps {
  onImportAndPlay: (item: MediaItem, autoPlay: boolean) => void;
}

const HISTORY_STORAGE_KEY = 'mx_studio_downloader_history_v1';

export function DownloaderView({ onImportAndPlay }: DownloaderViewProps) {
  const [inputValue, setInputValue] = useState('');
  const [showAuthOptions, setShowAuthOptions] = useState(false);
  const [cookieHeader, setCookieHeader] = useState('');
  const [authHeader, setAuthHeader] = useState('');

  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [result, setResult] = useState<VideoExtractionResult | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadProgressPct, setDownloadProgressPct] = useState<number | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [activeEmbedPreviewUrl, setActiveEmbedPreviewUrl] = useState<string | null>(null);

  const [history, setHistory] = useState<DownloadedHistoryItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  const persistHistory = (items: DownloadedHistoryItem[]) => {
    setHistory(items);
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 30)));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleExtractSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setExtractError(
        'Paste a YouTube, Instagram, X/Twitter, Facebook, direct media (.mp4/.mkv/.m3u8/.mpd), or <iframe> embed link.'
      );
      return;
    }

    setIsExtracting(true);
    setExtractError(null);
    setStatusNotice(null);
    setActiveEmbedPreviewUrl(null);

    try {
      const response = await fetch('/api/extract-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: trimmed,
          cookie: cookieHeader.trim() || undefined,
          authHeader: authHeader.trim() || undefined,
        }),
      });

      const payload = (await response.json()) as VideoExtractionResult & { error?: string };
      if (!response.ok) {
        setResult(null);
        setExtractError(payload.error || 'Could not extract streams from this input.');
        return;
      }

      setResult(payload);
      if (payload.streams.length > 0) {
        setStatusNotice(
          `Found ${payload.streams.length} stream${payload.streams.length > 1 ? 's' : ''}. Choose Video or FFmpeg Audio (MP3/M4A) download.`
        );
      } else if (payload.embedUrls.length > 0) {
        setActiveEmbedPreviewUrl(payload.embedUrls[0]);
      }
    } catch {
      setResult(null);
      setExtractError('Network error while inspecting link. Make sure the URL is reachable.');
    } finally {
      setIsExtracting(false);
    }
  };

  const buildMediaItemForStream = (
    stream: ExtractedVideoStream,
    sourceUrl: string,
    audioOutputFormat?: 'mp3' | 'm4a'
  ): MediaItem => {
    const filename = sanitizeDownloadFilename(stream.title, stream.kind, audioOutputFormat);
    const isAudio = Boolean(audioOutputFormat) || stream.kind === 'audio';
    return {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: stream.title,
      filename,
      folder: isAudio ? 'Downloaded Music' : 'Downloaded Videos',
      kind: isAudio ? 'audio' : 'video',
      durationSec: 0,
      resumeSec: 0,
      sizeBytes: stream.sizeBytes ?? 0,
      resolution: audioOutputFormat ? `${audioOutputFormat.toUpperCase()} Audio` : stream.qualityLabel,
      codec: audioOutputFormat ? audioOutputFormat.toUpperCase() : stream.formatLabel,
      dateAdded: new Date().toISOString().slice(0, 10),
      sourceUrl,
      isLocalUpload: sourceUrl.startsWith('blob:'),
      isNew: true,
      isPrivate: false,
      audioTracks: ['Default Audio'],
      defaultSubtitles: [],
    };
  };

  const buildAuthQuerySuffix = () => {
    const params = new URLSearchParams();
    if (cookieHeader.trim()) params.set('cookie', cookieHeader.trim());
    if (authHeader.trim()) params.set('authHeader', authHeader.trim());
    const qs = params.toString();
    return qs ? `&${qs}` : '';
  };

  const handlePlayInMx = (stream: ExtractedVideoStream) => {
    const authSuffix = buildAuthQuerySuffix();
    let playableUrl: string;
    if (stream.audioTrackUrl) {
      const params = new URLSearchParams({
        url: stream.url,
        audioUrl: stream.audioTrackUrl,
        title: stream.title,
        mode: 'video',
      });
      if (stream.referer) params.set('referer', stream.referer);
      if (cookieHeader.trim()) params.set('cookie', cookieHeader.trim());
      if (authHeader.trim()) params.set('authHeader', authHeader.trim());
      playableUrl = `/api/download-video?${params.toString()}`;
    } else if (stream.kind === 'hls' && !authSuffix) {
      playableUrl = stream.url;
    } else {
      playableUrl = `/api/proxy-stream?url=${encodeURIComponent(stream.url)}${
        stream.referer ? `&referer=${encodeURIComponent(stream.referer)}` : ''
      }${authSuffix}`;
    }

    const item = buildMediaItemForStream(stream, playableUrl);
    onImportAndPlay(item, true);
  };

  const handleDownloadStream = async (
    stream: ExtractedVideoStream,
    mode: 'video' | 'audio',
    audioFormat?: 'mp3' | 'm4a'
  ) => {
    const key = `${stream.id}-${mode}-${audioFormat ?? 'src'}`;
    setDownloadingKey(key);
    setDownloadProgressPct(0);
    setExtractError(null);
    setStatusNotice(null);

    const resolvedAudioFmt = mode === 'audio' ? audioFormat ?? 'mp3' : undefined;
    const filename = sanitizeDownloadFilename(stream.title, stream.kind, resolvedAudioFmt);
    const params = new URLSearchParams({
      url: stream.url,
      title: stream.title,
      mode,
    });
    if (stream.audioTrackUrl) params.set('audioUrl', stream.audioTrackUrl);
    if (resolvedAudioFmt) params.set('audioFormat', resolvedAudioFmt);
    if (stream.referer) params.set('referer', stream.referer);
    if (cookieHeader.trim()) params.set('cookie', cookieHeader.trim());
    if (authHeader.trim()) params.set('authHeader', authHeader.trim());

    const endpoint = `/api/download-video?${params.toString()}`;

    try {
      const response = await fetch(endpoint);
      if (!response.ok) {
        let message = `Download failed (HTTP ${response.status})`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) message = errJson.error;
        } catch {
          // Ignore non-json body
        }
        throw new Error(message);
      }

      const contentLength = Number(response.headers.get('content-length') || stream.sizeBytes || 0);
      const reader = response.body?.getReader();

      if (!reader) {
        throw new Error('Browser streaming reader is unavailable.');
      }

      const chunks: BlobPart[] = [];
      let received = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
          received += value.byteLength;
          if (contentLength > 0) {
            setDownloadProgressPct(Math.min(99, Math.round((received / contentLength) * 100)));
          } else {
            setDownloadProgressPct(null);
          }
        }
      }

      const mimeType =
        mode === 'audio'
          ? resolvedAudioFmt === 'mp3'
            ? 'audio/mpeg'
            : 'audio/mp4'
          : stream.kind === 'audio'
            ? 'audio/mp4'
            : 'video/mp4';
      const blob = new Blob(chunks, { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);

      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      const importedItem = buildMediaItemForStream(
        { ...stream, sizeBytes: blob.size },
        blobUrl,
        resolvedAudioFmt
      );
      onImportAndPlay(importedItem, false);

      const historyEntry: DownloadedHistoryItem = {
        id: importedItem.id,
        title: filename,
        url: stream.url,
        formatLabel: resolvedAudioFmt ? `FFmpeg ${resolvedAudioFmt.toUpperCase()}` : stream.formatLabel,
        qualityLabel: stream.qualityLabel,
        savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        localPlayable: true,
      };
      persistHistory([historyEntry, ...history.filter((h) => h.title !== filename)]);
      setDownloadProgressPct(100);
      setStatusNotice(
        `Saved "${filename}" (${formatFileSize(blob.size)}) to "${importedItem.folder}".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      setExtractError(msg);
    } finally {
      setDownloadingKey(null);
    }
  };

  return (
    <section
      aria-label="Inbuilt FFmpeg Video and Audio Downloader"
      className="mx-panel-enter mx-auto max-w-4xl space-y-5"
    >
      {/* Header & Input Panel */}
      <div className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-500/12 text-amber-300">
            <Download className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-white">
              Inbuilt FFmpeg Video &amp; Audio Downloader
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
              Download public YouTube, Instagram, X (Twitter), Facebook, HLS (.m3u8), DASH (.mpd), MKV/MP4 videos or extract MP3/M4A audio via inbuilt FFmpeg — no login required.
            </p>
          </div>
        </div>

        <form onSubmit={handleExtractSubmit} className="mt-5 space-y-3">
          <label
            htmlFor="downloader-url-input"
            className="block text-xs font-medium text-slate-200"
          >
            YouTube, Instagram, X/Twitter, Facebook, Direct Stream URL, or &lt;iframe&gt; Code
          </label>
          <textarea
            id="downloader-url-input"
            rows={3}
            value={inputValue}
            onChange={(e) => {
              setExtractError(null);
              setInputValue(e.target.value);
            }}
            placeholder={
              'https://youtube.com/watch?v=... or https://instagram.com/reel/...\nhttps://x.com/user/status/... or https://facebook.com/watch/?v=...\nor direct .mp4 / .m3u8 / <iframe src="..."></iframe>'
            }
            className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />

          {/* Collapsible Paid / Member Session Headers Drawer */}
          <div className="rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5">
            <button
              type="button"
              onClick={() => setShowAuthOptions((prev) => !prev)}
              className="flex w-full items-center justify-between text-left text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                Paid / Member Session Headers (Cookie &amp; Authorization)
              </span>
              <span className="font-mono text-[11px] text-slate-300">
                {showAuthOptions ? 'Hide' : 'Optional'}
              </span>
            </button>

            {showAuthOptions && (
              <div className="mt-3 space-y-2.5 border-t border-white/10 pt-3">
                <div>
                  <label htmlFor="dl-cookie" className="block text-[11px] text-slate-300">
                    Cookie Header (for member / paid courses &amp; private portals)
                  </label>
                  <input
                    id="dl-cookie"
                    type="text"
                    value={cookieHeader}
                    onChange={(e) => setCookieHeader(e.target.value)}
                    placeholder="session_id=...; cf_clearance=..."
                    className="glass-input mt-1 h-9 w-full rounded-lg px-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="dl-auth" className="block text-[11px] text-slate-300">
                    Authorization Header (Bearer Token)
                  </label>
                  <input
                    id="dl-auth"
                    type="text"
                    value={authHeader}
                    onChange={(e) => setAuthHeader(e.target.value)}
                    placeholder="Bearer eyJhbGciOi..."
                    className="glass-input mt-1 h-9 w-full rounded-lg px-3 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  Works on authenticated/member HTTP, HLS &amp; DASH streams. Hardware-encrypted Widevine/FairPlay DRM cannot be bypassed without license keys.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="font-mono text-[11px] text-slate-300">
              FFmpeg Engine · YouTube · IG · X · FB · HLS · DASH → MP4 &amp; MP3/M4A
            </p>

            <button
              type="submit"
              disabled={isExtracting}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 text-xs font-bold text-slate-950 shadow-md shadow-amber-500/20 transition-all duration-150 hover:bg-amber-300 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Extracting Streams...
                </>
              ) : (
                <>
                  <Globe className="h-4 w-4" aria-hidden="true" />
                  Extract &amp; Analyze
                </>
              )}
            </button>
          </div>
        </form>

        {extractError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{extractError}</span>
          </div>
        )}

        {statusNotice && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
            <span>{statusNotice}</span>
          </div>
        )}
      </div>

      {/* Extracted Streams List */}
      {result && (
        <div className="mx-panel-enter glass-panel rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-white truncate">
                {result.pageTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-300 truncate">{result.sourceUrl}</p>
            </div>
            <span className="font-mono text-xs text-amber-300 tabular-nums">
              {result.streams.length} stream{result.streams.length === 1 ? '' : 's'}
            </span>
          </div>

          {result.note && (
            <p className="mx-5 mt-4 rounded-xl border border-amber-400/30 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-100 sm:mx-6">
              {result.note}
            </p>
          )}

          {result.streams.length > 0 && (
            <ul className="divide-y divide-white/[0.08]">
              {result.streams.map((stream) => {
                const videoKey = `${stream.id}-video-src`;
                const mp3Key = `${stream.id}-audio-mp3`;
                const m4aKey = `${stream.id}-audio-m4a`;
                const isVideoBusy = downloadingKey === videoKey;
                const isMp3Busy = downloadingKey === mp3Key;
                const isM4aBusy = downloadingKey === m4aKey;

                return (
                  <li
                    key={stream.id}
                    className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-white/[0.03] lg:flex-row lg:items-center lg:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs font-medium text-cyan-300 tabular-nums">
                        {stream.formatLabel} · {stream.qualityLabel}
                        {stream.sizeBytes && stream.sizeBytes > 0
                          ? ` · ${formatFileSize(stream.sizeBytes)}`
                          : ''}
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-200 truncate">
                        {stream.url}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handlePlayInMx(stream)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.06] px-3 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.12] cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                        Play
                      </button>

                      {stream.kind !== 'audio' && (
                        <button
                          type="button"
                          onClick={() => handleDownloadStream(stream, 'video')}
                          disabled={downloadingKey !== null}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 transition-all duration-150 hover:bg-amber-300 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
                        >
                          {isVideoBusy ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              {downloadProgressPct !== null
                                ? `${downloadProgressPct}%`
                                : 'Muxing...'}
                            </>
                          ) : (
                            <>
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Video MP4
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDownloadStream(stream, 'audio', 'mp3')}
                        disabled={downloadingKey !== null}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                      >
                        {isMp3Busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Music className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isMp3Busy ? 'FFmpeg...' : 'Audio MP3'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadStream(stream, 'audio', 'm4a')}
                        disabled={downloadingKey !== null}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-300 transition-colors hover:bg-cyan-500/25 disabled:opacity-50 cursor-pointer"
                      >
                        {isM4aBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Music className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {isM4aBusy ? 'FFmpeg...' : 'Audio M4A'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Embedded Frame Inspector & Preview */}
          {result.embedUrls.length > 0 && (
            <div className="border-t border-white/[0.08] px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Detected Embedded Player Frames ({result.embedUrls.length})
                </h3>
                {activeEmbedPreviewUrl && (
                  <button
                    type="button"
                    onClick={() => setActiveEmbedPreviewUrl(null)}
                    className="text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Hide Frame
                  </button>
                )}
              </div>

              <div className="mt-2.5 flex flex-wrap gap-2">
                {result.embedUrls.map((embedUrl, idx) => (
                  <button
                    key={embedUrl}
                    type="button"
                    onClick={() =>
                      setActiveEmbedPreviewUrl((prev) => (prev === embedUrl ? null : embedUrl))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition-colors cursor-pointer ${
                      activeEmbedPreviewUrl === embedUrl
                        ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                        : 'border-white/12 bg-white/[0.05] text-slate-200 hover:text-white'
                    }`}
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    Preview Embed #{idx + 1}
                  </button>
                ))}
              </div>

              {activeEmbedPreviewUrl && (
                <div className="mt-3 overflow-hidden rounded-xl border border-white/15 bg-black">
                  <iframe
                    src={activeEmbedPreviewUrl}
                    title="Embedded Video Preview"
                    className="h-[320px] w-full sm:h-[380px]"
                    allow="autoplay; fullscreen; encrypted-media"
                    allowFullScreen
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Download History */}
      <div className="glass-panel rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4 sm:px-6">
          <h2 className="font-display text-sm font-semibold text-white">
            Recent Downloads ({history.length})
          </h2>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => persistHistory([])}
              className="inline-flex items-center gap-1 text-xs text-slate-300 transition-colors hover:text-rose-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear History
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <p className="px-5 py-5 text-xs text-slate-300 sm:px-6">
            Downloaded videos and audio files will appear here and in your &quot;Downloaded Videos&quot; folder.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.08]">
            {history.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 transition-colors hover:bg-white/[0.03] sm:px-6"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-white truncate">{entry.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-300">
                    {entry.formatLabel} · {entry.qualityLabel} · Saved at {entry.savedAt}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInputValue(entry.url)}
                  className="rounded-xl border border-white/12 bg-white/[0.05] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] cursor-pointer"
                >
                  Load URL
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
