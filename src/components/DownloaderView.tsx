import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  Film,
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
  sanitizeDownloadFilenameForMode,
  type DownloadFormatMode,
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

const FORMAT_MODES: Array<{
  id: DownloadFormatMode;
  label: string;
  sublabel: string;
  isAudio: boolean;
}> = [
  { id: 'auto', label: 'Auto (Source)', sublabel: 'Direct / HLS Copy', isAudio: false },
  { id: 'video-mp4', label: 'MP4 Video', sublabel: 'FFmpeg H.264/AAC', isAudio: false },
  { id: 'video-mkv', label: 'MKV Video', sublabel: 'FFmpeg Matroska', isAudio: false },
  { id: 'audio-mp3', label: 'MP3 Audio', sublabel: 'FFmpeg 320k/VBR', isAudio: true },
  { id: 'audio-m4a', label: 'M4A Audio', sublabel: 'FFmpeg AAC 192k', isAudio: true },
];

function getBlobMimeType(mode: DownloadFormatMode, isAudioStream: boolean): string {
  switch (mode) {
    case 'audio-mp3':
      return 'audio/mpeg';
    case 'audio-m4a':
      return 'audio/mp4';
    case 'video-mkv':
      return 'video/x-matroska';
    case 'video-mp4':
      return 'video/mp4';
    default:
      return isAudioStream ? 'audio/mp4' : 'video/mp4';
  }
}

export function DownloaderView({ onImportAndPlay }: DownloaderViewProps) {
  const [inputValue, setInputValue] = useState('');
  const [downloadMode, setDownloadMode] = useState<DownloadFormatMode>('video-mp4');
  const [showAuthOptions, setShowAuthOptions] = useState(false);
  const [cookieHeader, setCookieHeader] = useState('');
  const [authHeader, setAuthHeader] = useState('');

  const [isExtracting, setIsExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [result, setResult] = useState<VideoExtractionResult | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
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
        'Paste any YouTube URL, direct video/audio link (.mp4, .m3u8, .mpd, .mkv), webpage URL, or <iframe> embed code.'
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
          cookieHeader: cookieHeader.trim() || undefined,
          authHeader: authHeader.trim() || undefined,
        }),
      });

      const payload = (await response.json()) as VideoExtractionResult & { error?: string };
      if (!response.ok) {
        setResult(null);
        setExtractError(payload.error || 'Could not extract video streams from this input.');
        return;
      }

      setResult(payload);
      if (payload.streams.length > 0) {
        setStatusNotice(
          `Found ${payload.streams.length} playable stream${payload.streams.length > 1 ? 's' : ''} ready for FFmpeg video or audio download.`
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
    mode: DownloadFormatMode
  ): MediaItem => {
    const filename = sanitizeDownloadFilenameForMode(stream.title, mode, stream.kind);
    const isAudio =
      mode === 'audio-mp3' ||
      mode === 'audio-m4a' ||
      (mode === 'auto' && stream.kind === 'audio');
    return {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: stream.title,
      filename,
      folder: isAudio ? 'Downloaded Audio' : 'Downloaded Videos',
      kind: isAudio ? 'audio' : 'video',
      durationSec: 0,
      resumeSec: 0,
      sizeBytes: stream.sizeBytes ?? 0,
      resolution: isAudio ? 'Extracted Audio' : stream.qualityLabel,
      codec:
        mode === 'audio-mp3'
          ? 'MP3'
          : mode === 'audio-m4a'
            ? 'M4A'
            : mode === 'video-mkv'
              ? 'MKV'
              : stream.formatLabel,
      dateAdded: new Date().toISOString().slice(0, 10),
      sourceUrl,
      isLocalUpload: sourceUrl.startsWith('blob:'),
      isNew: true,
      isPrivate: false,
      audioTracks: ['Default Audio'],
      defaultSubtitles: [],
    };
  };

  const handlePlayInMx = (stream: ExtractedVideoStream) => {
    if (stream.kind === 'ytdlp') {
      handleDownloadStream(stream, 'video-mp4');
      return;
    }
    const playableUrl =
      stream.kind === 'hls'
        ? stream.url
        : `/api/proxy-stream?url=${encodeURIComponent(stream.url)}${
            stream.referer ? `&referer=${encodeURIComponent(stream.referer)}` : ''
          }`;

    const item = buildMediaItemForStream(stream, playableUrl, 'auto');
    onImportAndPlay(item, true);
  };

  const handleDownloadStream = async (
    stream: ExtractedVideoStream,
    overrideMode?: DownloadFormatMode
  ) => {
    const activeMode = overrideMode ?? downloadMode;
    setDownloadingId(`${stream.id}-${activeMode}`);
    setDownloadProgressPct(0);
    setExtractError(null);
    setStatusNotice(null);

    const filename = sanitizeDownloadFilenameForMode(stream.title, activeMode, stream.kind);
    const isAudioOutput =
      activeMode === 'audio-mp3' ||
      activeMode === 'audio-m4a' ||
      (activeMode === 'auto' && stream.kind === 'audio');

    try {
      const response = await fetch('/api/download-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: stream.url,
          title: stream.title,
          referer: stream.referer,
          sourcePageUrl: stream.sourcePageUrl,
          formatId: stream.formatId,
          mode: activeMode,
          cookieHeader: cookieHeader.trim() || undefined,
          authHeader: authHeader.trim() || undefined,
        }),
      });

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

      const blob = new Blob(chunks, {
        type: getBlobMimeType(activeMode, stream.kind === 'audio'),
      });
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
        activeMode
      );
      onImportAndPlay(importedItem, false);

      const historyEntry: DownloadedHistoryItem = {
        id: importedItem.id,
        title: filename,
        url: stream.sourcePageUrl || stream.url,
        formatLabel: importedItem.codec,
        qualityLabel: importedItem.resolution,
        savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        localPlayable: true,
      };
      persistHistory([historyEntry, ...history.filter((h) => h.title !== filename)]);
      setDownloadProgressPct(100);
      setStatusNotice(
        `Saved "${filename}" (${formatFileSize(blob.size)}) into "${
          isAudioOutput ? 'Downloaded Audio' : 'Downloaded Videos'
        }".`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      setExtractError(msg);
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <section
      aria-label="Inbuilt Video and Embed Downloader"
      className="mx-panel-enter mx-auto max-w-4xl space-y-5"
    >
      {/* Header & Input Panel */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
            <Download className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-white">
              Universal FFmpeg Video &amp; Audio Downloader
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
              No login required — paste any YouTube URL, direct stream (.mp4, .mkv, .webm, .m3u8, .mpd), webpage URL, or{' '}
              <code className="rounded bg-[#171C28] px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                &lt;iframe src=&quot;...&quot;&gt;
              </code>{' '}
              embed to download MP4/MKV video or extract MP3/M4A audio via FFmpeg.
            </p>
          </div>
        </div>

        <form onSubmit={handleExtractSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="downloader-url-input"
              className="block text-xs font-medium text-slate-300"
            >
              YouTube, Video Link, Webpage URL, or &lt;iframe&gt; Embed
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
                'https://www.youtube.com/watch?v=...\nor https://example.com/stream.m3u8\nor <iframe src="https://example.com/embed/123"></iframe>'
              }
              className="mt-1.5 w-full rounded-xl border border-white/[0.08] bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* FFmpeg Target Output Format Selector */}
          <div>
            <span className="block text-[11px] font-medium text-slate-400">
              FFmpeg Output Mode
            </span>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {FORMAT_MODES.map((m) => {
                const active = downloadMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDownloadMode(m.id)}
                    className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-blue-500 bg-blue-600/15 text-white'
                        : 'border-white/[0.07] bg-[#0B0E14] text-slate-300 hover:border-white/[0.15] hover:bg-[#171C28]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                      {m.isAudio ? (
                        <Music className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                      ) : (
                        <Film className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                      )}
                      {m.label}
                    </span>
                    <span className="mt-0.5 font-mono text-[10px] text-slate-400">
                      {m.sublabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Session Cookie / Auth Header Drawer for Subscriber Non-DRM Content */}
          <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14]">
            <button
              type="button"
              onClick={() => setShowAuthOptions((prev) => !prev)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                Optional Session Cookie / Auth Header (Member &amp; Private Streams)
              </span>
              <ChevronDown
                className={`h-4 w-4 text-slate-400 transition-transform ${
                  showAuthOptions ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {showAuthOptions && (
              <div className="space-y-3 border-t border-white/[0.06] px-3.5 py-3">
                <div>
                  <label htmlFor="dl-cookie-header" className="block text-[11px] text-slate-400">
                    Session Cookie Header (optional)
                  </label>
                  <input
                    id="dl-cookie-header"
                    type="text"
                    value={cookieHeader}
                    onChange={(e) => setCookieHeader(e.target.value)}
                    placeholder="session_id=...; auth_token=..."
                    className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#11151E] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="dl-auth-header" className="block text-[11px] text-slate-400">
                    Authorization Header (optional)
                  </label>
                  <input
                    id="dl-auth-header"
                    type="text"
                    value={authHeader}
                    onChange={(e) => setAuthHeader(e.target.value)}
                    placeholder="Bearer eyJhbG..."
                    className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#11151E] px-3 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Forwards your own valid account cookies/headers to download subscriber streams you are authorized to access. DRM-encrypted streams (Widevine/PlayReady) cannot be decrypted or bypassed.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="font-mono text-[11px] text-slate-400">
              YouTube · MP4 · MKV · WebM · HLS (.m3u8) · DASH (.mpd) · MP3/M4A Audio
            </p>

            <button
              type="submit"
              disabled={isExtracting}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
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
            className="mt-4 flex items-start gap-2 rounded-xl border border-blue-500/35 bg-blue-600/10 px-3.5 py-2.5 text-xs text-blue-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
            <span>{statusNotice}</span>
          </div>
        )}
      </div>

      {/* Extracted Streams List */}
      {result && (
        <div className="mx-panel-enter rounded-2xl border border-white/[0.07] bg-[#11151E]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-5 py-4 sm:px-6">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-white truncate">
                {result.pageTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400 truncate">{result.sourceUrl}</p>
            </div>
            <span className="font-mono text-xs text-blue-400 tabular-nums">
              {result.streams.length} stream{result.streams.length === 1 ? '' : 's'}
            </span>
          </div>

          {result.note && (
            <p className="mx-5 mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 sm:mx-6">
              {result.note}
            </p>
          )}

          {result.streams.length > 0 && (
            <ul className="divide-y divide-white/[0.06]">
              {result.streams.map((stream) => {
                const isBusyVideo =
                  downloadingId === `${stream.id}-${downloadMode}`;
                const isBusyMp3 = downloadingId === `${stream.id}-audio-mp3`;
                return (
                  <li
                    key={stream.id}
                    className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#151A25] sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs font-medium text-blue-400 tabular-nums">
                        {stream.formatLabel} · {stream.qualityLabel}
                        {stream.sizeBytes && stream.sizeBytes > 0
                          ? ` · ${formatFileSize(stream.sizeBytes)}`
                          : ''}
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-300 truncate">
                        {stream.url}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handlePlayInMx(stream)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                        Play
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadStream(stream, 'audio-mp3')}
                        disabled={downloadingId !== null}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-blue-500/40 hover:bg-[#1E2536] disabled:opacity-50 cursor-pointer"
                      >
                        {isBusyMp3 ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" aria-hidden="true" />
                        ) : (
                          <Music className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                        )}
                        MP3 Audio
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadStream(stream)}
                        disabled={downloadingId !== null}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
                      >
                        {isBusyVideo ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            {downloadProgressPct !== null
                              ? `Saving ${downloadProgressPct}%`
                              : 'FFmpeg Saving...'}
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            {downloadMode === 'audio-mp3'
                              ? 'Download MP3'
                              : downloadMode === 'audio-m4a'
                                ? 'Download M4A'
                                : downloadMode === 'video-mkv'
                                  ? 'Download MKV'
                                  : 'Download Video'}
                          </>
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Embedded Frame Inspector & Preview */}
          {result.embedUrls.length > 0 && (
            <div className="border-t border-white/[0.06] px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Detected Embedded Player Frames ({result.embedUrls.length})
                </h3>
                {activeEmbedPreviewUrl && (
                  <button
                    type="button"
                    onClick={() => setActiveEmbedPreviewUrl(null)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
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
                        ? 'border-blue-500 bg-blue-600/15 text-blue-200'
                        : 'border-white/[0.08] bg-[#171C28] text-slate-300 hover:text-white'
                    }`}
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    Preview Embed #{idx + 1}
                  </button>
                ))}
              </div>

              {activeEmbedPreviewUrl && (
                <div className="mt-3 overflow-hidden rounded-xl border border-white/[0.08] bg-black">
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
      <div className="rounded-2xl border border-white/[0.07] bg-[#11151E]">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4 sm:px-6">
          <h2 className="font-display text-sm font-semibold text-white">
            Recent Downloads ({history.length})
          </h2>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => persistHistory([])}
              className="inline-flex items-center gap-1 text-xs text-slate-400 transition-colors hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear History
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <p className="px-5 py-5 text-xs text-slate-400 sm:px-6">
            Downloaded MP4/MKV videos and FFmpeg MP3/M4A audio files will appear here and inside your MX Studio library folders.
          </p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {history.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 transition-colors hover:bg-[#151A25] sm:px-6"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-white truncate">{entry.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {entry.formatLabel} · {entry.qualityLabel} · Saved at {entry.savedAt}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInputValue(entry.url)}
                  className="rounded-xl border border-white/[0.08] bg-[#171C28] px-3 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-white/[0.15] hover:text-white cursor-pointer"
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
