import type { MediaItem } from '../types/media';

export interface AndroidNativeBridgeInterface {
  isNativeAndroid?: () => boolean;
  getBaseUrl?: () => string;
  getVersionName?: () => string;
  openNativePlayer?: (payloadJson: string) => boolean;
  downloadMedia?: (url: string, filename?: string, referer?: string, userAgent?: string) => void;
  openExternalUrl?: (url: string) => void;
  openTrailerPlayer?: (ytId: string, title?: string) => boolean;
  hasStoragePermission?: () => boolean;
  requestStoragePermission?: () => boolean;
  openAppStorageSettings?: () => boolean;
  setScreenOrientation?: (mode: string) => boolean;
  setFullscreenUi?: (enabled: boolean) => boolean;
  updateMediaPlayback?: (payloadJson: string) => boolean;
  clearMediaPlayback?: () => boolean;
  playNativeAudio?: (payloadJson: string) => boolean;
  updateNativeAudioQueue?: (payloadJson: string) => boolean;
  getNativeAudioState?: () => string;
  controlNativeAudio?: (action: string, value: number) => boolean;
  isEmbeddedVideoAvailable?: () => boolean;
  playEmbeddedVideo?: (payloadJson: string) => boolean;
  controlEmbeddedVideo?: (action: string, valueJson: string) => boolean;
  stopEmbeddedVideo?: () => boolean;
  getEmbeddedVideoState?: () => string;
  captureEmbeddedVideoFrame?: () => string;
}

declare global {
  interface Window {
    AndroidNativeBridge?: AndroidNativeBridgeInterface;
    __mxOnNativePlayerProgress?: (id: string, resumeSec: number, durationSec: number) => void;
    __mxOnStoragePermissionResult?: (granted: boolean) => void;
    __mxHandleAndroidBack?: () => string;
    __mxOnMediaControlAction?: (action: string, seekSec?: number) => void;
    __mxOnNativeAudioState?: (stateJson: string) => void;
    __mxOnNativeVideoState?: (stateJson: string) => void;
  }
}

export function getAndroidBridge(
  win: Pick<Window, 'AndroidNativeBridge'> | undefined = typeof window !== 'undefined'
    ? window
    : undefined
): AndroidNativeBridgeInterface | null {
  const bridge = win?.AndroidNativeBridge;
  if (!bridge) return null;
  try {
    if (typeof bridge.isNativeAndroid === 'function' && !bridge.isNativeAndroid()) {
      return null;
    }
    return bridge;
  } catch {
    return null;
  }
}

export function isAndroidWebView(
  win: Pick<Window, 'AndroidNativeBridge'> | undefined = typeof window !== 'undefined'
    ? window
    : undefined
): boolean {
  return getAndroidBridge(win) !== null;
}

export function resolveNativePlayableUrl(url: string, baseUrl?: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    const cleanBase = (baseUrl || '').replace(/\/+$/, '');
    return cleanBase ? `${cleanBase}${trimmed}` : trimmed;
  }
  return trimmed;
}

export function shouldOffloadToNativePlayer(
  item: Pick<
    MediaItem,
    'kind' | 'sourceUrl' | 'filename' | 'codec' | 'isLiveStream' | 'streamClearKey' | 'audioTracks'
  >
): boolean {
  if (item.kind !== 'video') return false;
  const src = (item.sourceUrl || '').toLowerCase();
  const fn = (item.filename || '').toLowerCase();
  const codec = (item.codec || '').toLowerCase();

  if (!src || src.startsWith('blob:')) return false;

  if (item.streamClearKey?.kid && item.streamClearKey?.key) {
    return true;
  }
  if (
    src.includes('/api/movies/torrent-stream/') ||
    src.includes('/api/movies/torrent-remux/') ||
    src.includes('remux=1') ||
    src.includes('/api/live-remux') ||
    src.includes('/api/video-remux')
  ) {
    return true;
  }
  if (/\.(mkv|avi|ts|m2ts|mts|flv|mov|wmv|vob|mpg|mpeg|m4v|divx|rmvb|rm|asf|3gp|3g2|ogv|wtv|f4v)(\?|$)/i.test(src) || /\.(mkv|avi|ts|m2ts|flv|wmv)$/i.test(fn)) {
    return true;
  }
  if (/\.(mts|vob|mpg|mpeg|m4v|divx|rmvb|rm|asf|3gp|3g2|ogv|wtv|f4v)$/i.test(fn)) {
    return true;
  }
  if (
    /\b(hevc|x265|h\.?265|10[\s-]?bit|ac-?3|e-?ac-?3|eac3|dts(?:-?hd)?|truehd|atmos|mp2|wma|alac|ape)\b/i.test(
      `${fn} ${codec} ${item.audioTracks?.join(' ') || ''}`
    )
  ) {
    return true;
  }
  return false;
}

function stripQueryFlags(rawUrl: string, flagsToDrop: Set<string>): string {
  const qIdx = rawUrl.indexOf('?');
  if (qIdx < 0) return rawUrl;
  const base = rawUrl.slice(0, qIdx);
  const query = rawUrl.slice(qIdx + 1);
  const kept = query
    .split('&')
    .filter((pair) => {
      if (!pair) return false;
      const key = pair.split('=')[0].trim();
      return !flagsToDrop.has(key);
    });
  return kept.length > 0 ? `${base}?${kept.join('&')}` : base;
}

export function normalizeNativeLaunchUrl(url: string, baseUrl?: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  // Route Android Media3 directly to torrent-stream instead of ffmpeg torrent-remux
  if (trimmed.includes('/api/movies/torrent-remux/')) {
    const swapped = stripQueryFlags(
      trimmed.replace('/api/movies/torrent-remux/', '/api/movies/torrent-stream/'),
      new Set(['forceTranscode'])
    );
    return resolveNativePlayableUrl(swapped, baseUrl);
  }
  if (trimmed.includes('/api/movies/direct-stream/')) {
    const stripped = stripQueryFlags(trimmed, new Set(['remux', 'forceTranscode']));
    return resolveNativePlayableUrl(stripped, baseUrl);
  }
  return resolveNativePlayableUrl(trimmed, baseUrl);
}

export function openInNativeAndroidPlayer(
  item: MediaItem,
  options: {
    overrideUrl?: string;
    preferSwDecoder?: boolean;
    audioTrackIndex?: number;
    backgroundPlay?: boolean;
    resumeSec?: number;
  } = {}
): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.openNativePlayer !== 'function') return false;

  const baseUrl = typeof bridge.getBaseUrl === 'function' ? bridge.getBaseUrl() : '';
  const rawTarget = options.overrideUrl || item.sourceUrl || '';
  const url = normalizeNativeLaunchUrl(rawTarget, baseUrl);
  if (!url) return false;

  const subtitles: Array<{ url: string; label: string; lang: string }> = [];
  const effectiveResumeSec =
    typeof options.resumeSec === 'number' && Number.isFinite(options.resumeSec) && options.resumeSec > 0
      ? options.resumeSec
      : item.forceResumeSec ?? item.resumeSec ?? 0;

  const payload = {
    id: item.id,
    url,
    title: item.title,
    subtitle: item.artist || item.album || item.resolution || '',
    referer: item.streamReferer || '',
    userAgent: item.streamUserAgent || '',
    cookie: item.streamCookie || '',
    origin: item.streamOrigin || '',
    clearKeyKid: item.streamClearKey?.kid || '',
    clearKeyKey: item.streamClearKey?.key || '',
    resumeSec: effectiveResumeSec,
    durationSec: item.durationSec || 0,
    isLiveStream: Boolean(item.isLiveStream),
    preferSwDecoder: Boolean(options.preferSwDecoder),
    audioTrackIndex: typeof options.audioTrackIndex === 'number' ? options.audioTrackIndex : -1,
    backgroundPlay: options.backgroundPlay ?? true,
    subtitlesJson: JSON.stringify(subtitles),
  };

  try {
    return Boolean(bridge.openNativePlayer(JSON.stringify(payload)));
  } catch {
    return false;
  }
}

export function triggerAndroidDownload(
  url: string,
  filename?: string,
  referer?: string,
  userAgent?: string
): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.downloadMedia !== 'function') return false;
  const baseUrl = typeof bridge.getBaseUrl === 'function' ? bridge.getBaseUrl() : '';
  const resolved = resolveNativePlayableUrl(url, baseUrl);
  if (!resolved) return false;
  try {
    bridge.downloadMedia(resolved, filename, referer, userAgent);
    return true;
  } catch {
    return false;
  }
}

export function openAndroidTrailerPlayer(ytId: string, title?: string): boolean {
  const cleaned = ytId.trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(cleaned)) return false;
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.openTrailerPlayer !== 'function') return false;
  try {
    return Boolean(bridge.openTrailerPlayer(cleaned, title || ''));
  } catch {
    return false;
  }
}

export function hasAndroidStoragePermission(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.hasStoragePermission !== 'function') return false;
  try {
    return Boolean(bridge.hasStoragePermission());
  } catch {
    return false;
  }
}

export function requestAndroidStoragePermission(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.requestStoragePermission !== 'function') return false;
  try {
    return Boolean(bridge.requestStoragePermission());
  } catch {
    return false;
  }
}

export function openAndroidAppStorageSettings(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.openAppStorageSettings !== 'function') return false;
  try {
    return Boolean(bridge.openAppStorageSettings());
  } catch {
    return false;
  }
}

export type AndroidScreenOrientationMode = 'sensor' | 'landscape' | 'portrait' | 'unspecified';

export function setAndroidScreenOrientation(mode: AndroidScreenOrientationMode): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.setScreenOrientation !== 'function') return false;
  try {
    return Boolean(bridge.setScreenOrientation(mode));
  } catch {
    return false;
  }
}

export function setAndroidFullscreenUi(enabled: boolean): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.setFullscreenUi !== 'function') return false;
  try {
    return Boolean(bridge.setFullscreenUi(enabled));
  } catch {
    return false;
  }
}

export interface AndroidMediaPlaybackPayload {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  playbackSpeed?: number;
  canPrev?: boolean;
  canNext?: boolean;
}

export function syncAndroidMediaPlayback(payload: AndroidMediaPlaybackPayload): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.updateMediaPlayback !== 'function') return false;
  try {
    return Boolean(bridge.updateMediaPlayback(JSON.stringify(payload)));
  } catch {
    return false;
  }
}

export function clearAndroidMediaPlayback(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.clearMediaPlayback !== 'function') return false;
  try {
    return Boolean(bridge.clearMediaPlayback());
  } catch {
    return false;
  }
}

export interface AndroidNativeAudioQueueItem {
  id: string;
  url: string;
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  durationSec?: number;
}

export interface AndroidNativeAudioStateSnapshot {
  trackId?: string;
  isPlaying?: boolean;
  positionSec?: number;
  durationSec?: number;
  ended?: boolean;
  trackChanged?: boolean;
  error?: string;
}

export interface AndroidNativeAudioPayload {
  id: string;
  url: string;
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  playbackSpeed?: number;
  volume?: number;
  canPrev?: boolean;
  canNext?: boolean;
  repeatMode?: 'off' | 'all' | 'one';
  queue?: AndroidNativeAudioQueueItem[];
}

export function isNativeAndroidAudioAvailable(): boolean {
  const bridge = getAndroidBridge();
  return Boolean(
    bridge &&
      typeof bridge.playNativeAudio === 'function' &&
      typeof bridge.controlNativeAudio === 'function'
  );
}

function normalizeQueueForBridge(
  queue: AndroidNativeAudioQueueItem[] | undefined,
  baseUrl: string
): AndroidNativeAudioQueueItem[] | undefined {
  if (!Array.isArray(queue) || queue.length === 0) return undefined;
  const resolved: AndroidNativeAudioQueueItem[] = [];
  for (const entry of queue) {
    const resolvedUrl = resolveNativePlayableUrl(entry.url, baseUrl);
    if (!entry.id || !resolvedUrl) continue;
    resolved.push({
      ...entry,
      url: resolvedUrl,
      artworkUrl: entry.artworkUrl
        ? resolveNativePlayableUrl(entry.artworkUrl, baseUrl)
        : '',
    });
  }
  return resolved.length > 0 ? resolved : undefined;
}

export function startAndroidNativeAudio(payload: AndroidNativeAudioPayload): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.playNativeAudio !== 'function') return false;
  const baseUrl = typeof bridge.getBaseUrl === 'function' ? bridge.getBaseUrl() : '';
  const resolvedUrl = resolveNativePlayableUrl(payload.url, baseUrl);
  if (!resolvedUrl) return false;
  try {
    return Boolean(
      bridge.playNativeAudio(
        JSON.stringify({
          ...payload,
          url: resolvedUrl,
          artworkUrl: payload.artworkUrl
            ? resolveNativePlayableUrl(payload.artworkUrl, baseUrl)
            : '',
          queue: normalizeQueueForBridge(payload.queue, baseUrl),
        })
      )
    );
  } catch {
    return false;
  }
}

export function updateAndroidNativeAudioQueue(payload: {
  queue: AndroidNativeAudioQueueItem[];
  repeatMode?: 'off' | 'all' | 'one';
}): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.updateNativeAudioQueue !== 'function') return false;
  const baseUrl = typeof bridge.getBaseUrl === 'function' ? bridge.getBaseUrl() : '';
  try {
    return Boolean(
      bridge.updateNativeAudioQueue(
        JSON.stringify({
          queue: normalizeQueueForBridge(payload.queue, baseUrl) ?? [],
          repeatMode: payload.repeatMode ?? 'off',
        })
      )
    );
  } catch {
    return false;
  }
}

export function getAndroidNativeAudioState(): AndroidNativeAudioStateSnapshot | null {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.getNativeAudioState !== 'function') return null;
  try {
    const raw = bridge.getNativeAudioState();
    if (!raw) return null;
    return JSON.parse(raw) as AndroidNativeAudioStateSnapshot;
  } catch {
    return null;
  }
}

export function sendAndroidNativeAudioControl(
  action: 'play' | 'pause' | 'resume' | 'seek' | 'volume' | 'speed' | 'stop',
  value = 0
): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.controlNativeAudio !== 'function') return false;
  try {
    return Boolean(bridge.controlNativeAudio(action, value));
  } catch {
    return false;
  }
}

export interface AndroidEmbeddedVideoAudioTrack {
  index: number;
  label: string;
  language: string;
  codec?: string;
  selected?: boolean;
}

export interface AndroidEmbeddedVideoSubtitleTrack {
  index: number;
  label: string;
  lang: string;
  selected?: boolean;
}

export interface AndroidEmbeddedVideoStateSnapshot {
  mediaId?: string;
  isPlaying?: boolean;
  isBuffering?: boolean;
  positionSec?: number;
  durationSec?: number;
  bufferedPct?: number;
  videoWidth?: number;
  videoHeight?: number;
  decoderMode?: 'HW+' | 'SW';
  ended?: boolean;
  activeCueText?: string;
  audioTracks?: AndroidEmbeddedVideoAudioTrack[];
  subtitleTracks?: AndroidEmbeddedVideoSubtitleTrack[];
  notice?: string;
  error?: string;
  httpStatus?: number;
}

export type AndroidEmbeddedVideoControlAction =
  | 'play'
  | 'pause'
  | 'seek'
  | 'speed'
  | 'volume'
  | 'aspect'
  | 'transform'
  | 'audioTrack'
  | 'subtitleTrack'
  | 'backgroundPlay'
  | 'decoderMode'
  | 'dsp'
  | 'visibility'
  | 'pipBounds'
  | 'stop';

export function isEmbeddedAndroidVideoAvailable(
  win: Pick<Window, 'AndroidNativeBridge'> | undefined = typeof window !== 'undefined'
    ? window
    : undefined
): boolean {
  const bridge = getAndroidBridge(win);
  if (!bridge) return false;
  try {
    if (typeof bridge.isEmbeddedVideoAvailable === 'function') {
      return Boolean(
        bridge.isEmbeddedVideoAvailable() &&
          typeof bridge.playEmbeddedVideo === 'function' &&
          typeof bridge.controlEmbeddedVideo === 'function'
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function startAndroidEmbeddedVideo(
  item: MediaItem,
  options: {
    overrideUrl?: string;
    preferSwDecoder?: boolean;
    audioTrackIndex?: number;
    subtitleTrackIndex?: number;
    backgroundPlay?: boolean;
    resumeSec?: number;
    playbackSpeed?: number;
    volumePercent?: number;
    aspectMode?: string;
  } = {}
): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.playEmbeddedVideo !== 'function') return false;

  const baseUrl = typeof bridge.getBaseUrl === 'function' ? bridge.getBaseUrl() : '';
  const rawTarget = options.overrideUrl || item.sourceUrl || '';
  const url = normalizeNativeLaunchUrl(rawTarget, baseUrl);
  if (!url) return false;

  const effectiveResumeSec =
    typeof options.resumeSec === 'number' && Number.isFinite(options.resumeSec) && options.resumeSec > 0
      ? options.resumeSec
      : item.forceResumeSec ?? item.resumeSec ?? 0;

  const payload = {
    id: item.id,
    url,
    title: item.title,
    subtitle: item.artist || item.album || item.resolution || '',
    referer: item.streamReferer || '',
    userAgent: item.streamUserAgent || '',
    cookie: item.streamCookie || '',
    origin: item.streamOrigin || '',
    clearKeyKid: item.streamClearKey?.kid || '',
    clearKeyKey: item.streamClearKey?.key || '',
    resumeSec: effectiveResumeSec,
    durationSec: item.durationSec || 0,
    isLiveStream: Boolean(item.isLiveStream),
    preferSwDecoder: Boolean(options.preferSwDecoder),
    audioTrackIndex: typeof options.audioTrackIndex === 'number' ? options.audioTrackIndex : -1,
    subtitleTrackIndex:
      typeof options.subtitleTrackIndex === 'number' ? options.subtitleTrackIndex : -1,
    backgroundPlay: Boolean(options.backgroundPlay),
    playbackSpeed: options.playbackSpeed ?? 1.0,
    volumePercent: options.volumePercent ?? 100,
    aspectMode: options.aspectMode ?? 'fit',
  };

  try {
    return Boolean(bridge.playEmbeddedVideo(JSON.stringify(payload)));
  } catch {
    return false;
  }
}

export function controlAndroidEmbeddedVideo(
  action: AndroidEmbeddedVideoControlAction,
  value?: Record<string, unknown> | string | number
): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.controlEmbeddedVideo !== 'function') return false;
  try {
    const serialized =
      value === undefined
        ? ''
        : typeof value === 'string'
        ? value
        : typeof value === 'number'
        ? String(value)
        : JSON.stringify(value);
    return Boolean(bridge.controlEmbeddedVideo(action, serialized));
  } catch {
    return false;
  }
}

export function stopAndroidEmbeddedVideo(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.stopEmbeddedVideo !== 'function') return false;
  try {
    return Boolean(bridge.stopEmbeddedVideo());
  } catch {
    return false;
  }
}

export function getAndroidEmbeddedVideoState(): AndroidEmbeddedVideoStateSnapshot | null {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.getEmbeddedVideoState !== 'function') return null;
  try {
    const raw = bridge.getEmbeddedVideoState();
    if (!raw) return null;
    return JSON.parse(raw) as AndroidEmbeddedVideoStateSnapshot;
  } catch {
    return null;
  }
}

export function captureAndroidEmbeddedVideoFrame(): string {
  const bridge = getAndroidBridge();
  if (!bridge || typeof bridge.captureEmbeddedVideoFrame !== 'function') return '';
  try {
    return String(bridge.captureEmbeddedVideoFrame() || '');
  } catch {
    return '';
  }
}

export interface AndroidMediaScanResponse {
  ok: boolean;
  hasPermission: boolean;
  hasVideoPermission?: boolean;
  hasAudioPermission?: boolean;
  items: MediaItem[];
}

export function rewriteAndroidApiUrl(rawUrl: string, baseUrl?: string, origin?: string): string {
  const trimmed = rawUrl.trim();
  const cleanBase = (baseUrl || '').replace(/\/+$/, '');
  if (!cleanBase || !/^https?:\/\/127\.0\.0\.1(?::\d+)?$/i.test(cleanBase)) {
    return rawUrl;
  }
  if (trimmed.startsWith('/api/') || trimmed === '/healthz' || trimmed.startsWith('/healthz?')) {
    return `${cleanBase}${trimmed}`;
  }
  if (origin && trimmed.startsWith(origin)) {
    const rest = trimmed.slice(origin.length);
    if (rest.startsWith('/api/') || rest === '/healthz' || rest.startsWith('/healthz?')) {
      return `${cleanBase}${rest}`;
    }
  }
  return rawUrl;
}

export function installAndroidApiFetchShim(): boolean {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return false;
  const bridge = getAndroidBridge(window);
  if (!bridge || typeof bridge.getBaseUrl !== 'function') return false;
  const baseUrl = String(bridge.getBaseUrl() || '').trim();
  if (!/^https?:\/\/127\.0\.0\.1(?::\d+)?$/i.test(baseUrl.replace(/\/+$/, ''))) {
    return false;
  }
  const patchedMarker = '__mxFetchShimmed';
  const winObj = window as unknown as Record<string, unknown>;
  if (winObj[patchedMarker]) return true;

  const originalFetch = window.fetch.bind(window);
  const currentOrigin = window.location?.origin || '';
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const liveBase = String(bridge.getBaseUrl?.() || baseUrl).trim();
    if (typeof input === 'string') {
      return originalFetch(rewriteAndroidApiUrl(input, liveBase, currentOrigin), init);
    }
    if (typeof URL !== 'undefined' && input instanceof URL) {
      return originalFetch(rewriteAndroidApiUrl(input.toString(), liveBase, currentOrigin), init);
    }
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const nextUrl = rewriteAndroidApiUrl(input.url, liveBase, currentOrigin);
      if (nextUrl !== input.url) {
        return originalFetch(new Request(nextUrl, input), init);
      }
    }
    return originalFetch(input, init);
  };
  winObj[patchedMarker] = true;
  return true;
}

export async function scanAndroidDeviceMedia(): Promise<AndroidMediaScanResponse> {
  try {
    const res = await fetch('/api/local-media/scan', { cache: 'no-store' });
    if (!res.ok) {
      return { ok: false, hasPermission: false, items: [] };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      hasPermission?: boolean;
      hasVideoPermission?: boolean;
      hasAudioPermission?: boolean;
      items?: MediaItem[];
    };
    return {
      ok: Boolean(data.ok),
      hasPermission: Boolean(data.hasPermission),
      hasVideoPermission: Boolean(data.hasVideoPermission),
      hasAudioPermission: Boolean(data.hasAudioPermission),
      items: Array.isArray(data.items) ? data.items : [],
    };
  } catch {
    return { ok: false, hasPermission: false, items: [] };
  }
}
