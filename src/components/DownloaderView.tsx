import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Loader2,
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
        'Paste a direct video URL (.mp4, .m3u8, .webm), webpage link, or <iframe src="..."> embed code.'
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
        body: JSON.stringify({ input: trimmed }),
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
          `Found ${payload.streams.length} playable stream${payload.streams.length > 1 ? 's' : ''} ready to download or play inside MX Studio.`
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
    sourceUrl: string
  ): MediaItem => {
    const filename = sanitizeDownloadFilename(stream.title, stream.kind);
    const isAudio = stream.kind === 'audio';
    return {
      id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: stream.title,
      filename,
      folder: 'Downloaded Videos',
      kind: isAudio ? 'audio' : 'video',
      durationSec: 0,
      resumeSec: 0,
      sizeBytes: stream.sizeBytes ?? 0,
      resolution: stream.qualityLabel,
      codec: stream.formatLabel,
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
    const playableUrl =
      stream.kind === 'hls'
        ? stream.url
        : `/api/proxy-stream?url=${encodeURIComponent(stream.url)}${
            stream.referer ? `&referer=${encodeURIComponent(stream.referer)}` : ''
          }`;

    const item = buildMediaItemForStream(stream, playableUrl);
    onImportAndPlay(item, true);
  };

  const handleDownloadStream = async (stream: ExtractedVideoStream) => {
    if (!stream.isDirectDownload) {
      setExtractError(
        'DASH (.mpd) manifests are multi-stream descriptors; use "Play in MX" or extract a direct MP4/HLS source.'
      );
      return;
    }

    setDownloadingId(stream.id);
    setDownloadProgressPct(0);
    setExtractError(null);
    setStatusNotice(null);

    const filename = sanitizeDownloadFilename(stream.title, stream.kind);
    const endpoint = `/api/download-video?url=${encodeURIComponent(stream.url)}&title=${encodeURIComponent(
      stream.title
    )}${stream.referer ? `&referer=${encodeURIComponent(stream.referer)}` : ''}`;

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

      const blob = new Blob(chunks, {
        type: stream.kind === 'audio' ? 'audio/mp4' : 'video/mp4',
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
        blobUrl
      );
      onImportAndPlay(importedItem, false);

      const historyEntry: DownloadedHistoryItem = {
        id: importedItem.id,
        title: filename,
        url: stream.url,
        formatLabel: stream.formatLabel,
        qualityLabel: stream.qualityLabel,
        savedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        localPlayable: true,
      };
      persistHistory([historyEntry, ...history.filter((h) => h.url !== stream.url)]);
      setDownloadProgressPct(100);
      setStatusNotice(
        `Downloaded "${filename}" (${formatFileSize(blob.size)}) and added to your "Downloaded Videos" folder.`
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
              Inbuilt Video &amp; Embed Downloader
            </h1>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
              Paste any direct video link (.mp4, .webm, .mkv, .m3u8), webpage URL, or{' '}
              <code className="rounded bg-[#171C28] px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                &lt;iframe src=&quot;...&quot;&gt;
              </code>{' '}
              embed snippet to extract, download, and play inside MX Studio.
            </p>
          </div>
        </div>

        <form onSubmit={handleExtractSubmit} className="mt-5 space-y-3">
          <label
            htmlFor="downloader-url-input"
            className="block text-xs font-medium text-slate-300"
          >
            Video Link or Embedded &lt;iframe&gt; Code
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
              'https://example.com/video.mp4\nor <iframe src="https://example.com/embed/123"></iframe>'
            }
            className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="font-mono text-[11px] text-slate-400">
              Direct MP4 · MKV · WebM · HTML &lt;iframe&gt; Embeds · HLS (.m3u8) → MP4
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

      {/* Extracted Streams List (Flat Clean Dividers) */}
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
                const isBusy = downloadingId === stream.id;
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
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                        Play in MX
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDownloadStream(stream)}
                        disabled={downloadingId !== null}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            {downloadProgressPct !== null
                              ? `Saving ${downloadProgressPct}%`
                              : 'Downloading...'}
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download File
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
            Downloaded videos and audio files will appear here and in your &quot;Downloaded Videos&quot; folder.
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
