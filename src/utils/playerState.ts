import type {
  AspectMode,
  DecoderMode,
  EqPreset,
  FolderGroup,
  MediaBookmark,
  MediaItem,
  MediaKind,
  MediaPlaylist,
  RepeatMode,
  SortField,
} from '../types/media';

export const EQ_BANDS = [
  '31Hz',
  '62Hz',
  '125Hz',
  '250Hz',
  '500Hz',
  '1kHz',
  '2kHz',
  '4kHz',
  '8kHz',
  '16kHz',
] as const;

export const EQ_BAND_FREQUENCIES = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', name: 'Bass Boost', gains: [8, 7, 5, 3, 1, 0, 0, 1, 2, 2] },
  { id: 'vocal', name: 'Clear Vocal', gains: [-3, -2, 0, 2, 4, 5, 4, 3, 1, 0] },
  { id: 'cinema', name: 'Cinema', gains: [6, 5, 3, 1, 0, 1, 3, 4, 5, 4] },
  { id: 'night', name: 'Night Mode', gains: [-4, -2, 1, 3, 4, 4, 3, 1, -2, -4] },
  { id: 'rock', name: 'Rock', gains: [5, 4, 2, -1, -1, 1, 3, 4, 5, 5] },
];

export const SPEED_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0] as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes updated screen brightness (0.15 to 1.50) from a vertical drag delta in pixels
 * using a smooth 1% granularity sweep (~72% of viewport height covers 100% range).
 */
export function computeBrightnessFromDrag(
  startBrightness: number,
  deltaY: number,
  viewportHeight: number,
  sensitivity = 1.0
): number {
  const safeHeight = Math.max(200, viewportHeight) * 0.72;
  const deltaNormalized = (-deltaY / safeHeight) * sensitivity;
  return Number(clamp(startBrightness + deltaNormalized, 0.15, 1.5).toFixed(2));
}

export function computeBrightnessBarPercent(brightness: number): number {
  return Math.round(clamp(((brightness - 0.15) / 1.35) * 100, 0, 100));
}

/**
 * Computes updated volume (0 to 200%, supporting MX Player HW+/SW boost) from a vertical drag delta
 * with smooth calibrated step precision (~72% of viewport height covers full scale).
 */
export function computeVolumeFromDrag(
  startVolumePercent: number,
  deltaY: number,
  viewportHeight: number,
  decoder: DecoderMode,
  sensitivity = 1.0
): number {
  const maxVolume = decoder === 'HW' ? 100 : 200;
  const safeHeight = Math.max(200, viewportHeight) * 0.72;
  const deltaPercent = (-deltaY / safeHeight) * maxVolume * sensitivity;
  return Math.round(clamp(startVolumePercent + deltaPercent, 0, maxVolume));
}

export function computeVolumeBarPercent(volumePercent: number, decoder: DecoderMode): number {
  const maxVolume = decoder === 'HW' ? 100 : 200;
  return Math.round(clamp((volumePercent / maxVolume) * 100, 0, 100));
}

/**
 * Computes target seek timestamp from horizontal drag delta in pixels.
 */
export function computeSeekFromDrag(
  startSec: number,
  deltaX: number,
  viewportWidth: number,
  durationSec: number
): number {
  const safeWidth = Math.max(240, viewportWidth);
  const scrubSpanSec = Math.min(Math.max(30, durationSec * 0.45), 180);
  const deltaSec = (deltaX / safeWidth) * scrubSpanSec;
  return Number(clamp(startSec + deltaSec, 0, Math.max(0, durationSec)).toFixed(2));
}

/**
 * Evaluates whether playback should jump back to point A during A-B Repeat.
 */
export function evaluateAbRepeat(
  currentTimeSec: number,
  pointA: number | null,
  pointB: number | null
): number | null {
  if (pointA === null || pointB === null) return null;
  if (pointB <= pointA) return null;
  if (currentTimeSec >= pointB) {
    return pointA;
  }
  return null;
}

export function cycleAspectMode(current: AspectMode): AspectMode {
  const order: AspectMode[] = ['fit', 'fill', 'crop', '16:9', '4:3', '100%'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

export function cycleDecoderMode(current: DecoderMode): DecoderMode {
  const order: DecoderMode[] = ['HW', 'HW+', 'SW'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

export function groupMediaByFolder(items: MediaItem[]): FolderGroup[] {
  const map = new Map<string, MediaItem[]>();

  for (const item of items) {
    const existing = map.get(item.folder) ?? [];
    existing.push(item);
    map.set(item.folder, existing);
  }

  return Array.from(map.entries())
    .map(([name, folderItems]) => {
      const videoCount = folderItems.filter((i) => i.kind === 'video').length;
      const audioCount = folderItems.filter((i) => i.kind === 'audio').length;
      const previewThumbnailUrl = folderItems.find((i) => Boolean(i.thumbnailUrl))?.thumbnailUrl;
      return {
        name,
        itemCount: folderItems.length,
        videoCount,
        audioCount,
        totalSizeBytes: folderItems.reduce((acc, item) => acc + item.sizeBytes, 0),
        totalDurationSec: folderItems.reduce((acc, item) => acc + item.durationSec, 0),
        previewThumbnailUrl,
        items: folderItems,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function sortMediaItems(
  items: MediaItem[],
  field: SortField,
  direction: 'asc' | 'desc' = 'asc'
): MediaItem[] {
  const mult = direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    switch (field) {
      case 'title':
        return a.title.localeCompare(b.title) * mult;
      case 'duration':
        return (a.durationSec - b.durationSec) * mult;
      case 'size':
        return (a.sizeBytes - b.sizeBytes) * mult;
      case 'date':
        return a.dateAdded.localeCompare(b.dateAdded) * mult;
      default:
        return 0;
    }
  });
}

export function validatePinCode(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

function toIdSet(ids: string[] | Set<string>): Set<string> {
  return ids instanceof Set ? ids : new Set(ids);
}

export function renameMediaItem(
  items: MediaItem[],
  itemId: string,
  newTitle: string
): MediaItem[] {
  const trimmed = newTitle.trim();
  if (!trimmed) return items;
  return items.map((item) => (item.id === itemId ? { ...item, title: trimmed } : item));
}

export function moveMediaItemsToFolder(
  items: MediaItem[],
  ids: string[] | Set<string>,
  newFolder: string
): MediaItem[] {
  const trimmed = newFolder.trim();
  if (!trimmed) return items;
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.map((item) => (idSet.has(item.id) ? { ...item, folder: trimmed } : item));
}

export function deleteMediaItems(
  items: MediaItem[],
  ids: string[] | Set<string>
): MediaItem[] {
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.filter((item) => !idSet.has(item.id));
}

export function setVaultStateForItems(
  items: MediaItem[],
  ids: string[] | Set<string>,
  isPrivate: boolean
): MediaItem[] {
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.map((item) => (idSet.has(item.id) ? { ...item, isPrivate } : item));
}

export function renameFolderGroup(
  items: MediaItem[],
  oldName: string,
  newName: string
): MediaItem[] {
  const trimmed = newName.trim();
  if (!trimmed || trimmed === oldName) return items;
  return items.map((item) => (item.folder === oldName ? { ...item, folder: trimmed } : item));
}

export function deleteFolderGroup(
  items: MediaItem[],
  folderName: string
): { remaining: MediaItem[]; removedIds: string[] } {
  const remaining: MediaItem[] = [];
  const removedIds: string[] = [];
  for (const item of items) {
    if (item.folder === folderName) {
      removedIds.push(item.id);
    } else {
      remaining.push(item);
    }
  }
  return { remaining, removedIds };
}

export function toggleFavoriteItem(items: MediaItem[], itemId: string): MediaItem[] {
  return items.map((item) =>
    item.id === itemId ? { ...item, isFavorite: !item.isFavorite } : item
  );
}

export function addBookmarkToItem(
  items: MediaItem[],
  itemId: string,
  timeSec: number,
  label: string
): MediaItem[] {
  const safeTime = Math.max(0, Math.round(timeSec * 10) / 10);
  const cleanLabel = label.trim() || 'Bookmark';
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const bookmark: MediaBookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timeSec: safeTime,
      label: cleanLabel,
      createdAt: new Date().toISOString(),
    };
    const nextBookmarks = [...(item.bookmarks ?? []), bookmark].sort(
      (a, b) => a.timeSec - b.timeSec
    );
    return { ...item, bookmarks: nextBookmarks };
  });
}

export function removeBookmarkFromItem(
  items: MediaItem[],
  itemId: string,
  bookmarkId: string
): MediaItem[] {
  return items.map((item) => {
    if (item.id !== itemId) return item;
    return {
      ...item,
      bookmarks: (item.bookmarks ?? []).filter((bm) => bm.id !== bookmarkId),
    };
  });
}

export function createPlaylist(playlists: MediaPlaylist[], name: string): MediaPlaylist[] {
  const trimmed = name.trim();
  if (!trimmed) return playlists;
  const newPlaylist: MediaPlaylist = {
    id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    itemIds: [],
    createdAt: new Date().toISOString(),
  };
  return [newPlaylist, ...playlists];
}

export function deletePlaylist(
  playlists: MediaPlaylist[],
  playlistId: string
): MediaPlaylist[] {
  return playlists.filter((pl) => pl.id !== playlistId);
}

export function toggleItemInPlaylist(
  playlists: MediaPlaylist[],
  playlistId: string,
  itemId: string
): MediaPlaylist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const exists = pl.itemIds.includes(itemId);
    return {
      ...pl,
      itemIds: exists
        ? pl.itemIds.filter((id) => id !== itemId)
        : [...pl.itemIds, itemId],
    };
  });
}

export function enqueueNextItem(
  queueIds: string[],
  itemId: string,
  currentItemId?: string
): string[] {
  const withoutDuplicate = queueIds.filter((id) => id !== itemId);
  if (currentItemId) {
    const currentIndex = withoutDuplicate.indexOf(currentItemId);
    if (currentIndex >= 0) {
      const next = [...withoutDuplicate];
      next.splice(currentIndex + 1, 0, itemId);
      return next;
    }
  }
  return [itemId, ...withoutDuplicate];
}

export function removeFromQueue(queueIds: string[], itemId: string): string[] {
  return queueIds.filter((id) => id !== itemId);
}

export function getContinueWatchingItems(items: MediaItem[], limit = 3): MediaItem[] {
  return items
    .filter(
      (item) =>
        item.resumeSec > 0 &&
        item.durationSec > 0 &&
        item.resumeSec < Math.max(1, item.durationSec - 2)
    )
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded))
    .slice(0, Math.max(0, limit));
}

const UNWANTED_AUDIO_PATTERN =
  /ringtone|notification|alarm|call[\s_-]*rec|voice[\s_-]*note|ptt[-_]|audioclip/i;

export function isUnwantedAudioClip(item: MediaItem, minDurationSec = 30): boolean {
  if (item.kind !== 'audio') return false;
  if (item.durationSec > 0 && item.durationSec < minDurationSec) return true;
  const hay = `${item.title} ${item.filename} ${item.folder}`;
  return UNWANTED_AUDIO_PATTERN.test(hay);
}

export function toggleStringInList(list: string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((entry) => entry !== value)
    : [...list, value];
}

export function isAudioItemHidden(
  item: MediaItem,
  hiddenAudioIds: Set<string>,
  hiddenAudioFolders: Set<string>,
  hideShortAudio: boolean
): boolean {
  if (item.kind !== 'audio') return false;
  if (hiddenAudioIds.has(item.id) || hiddenAudioFolders.has(item.folder)) return true;
  if (hideShortAudio && isUnwantedAudioClip(item)) return true;
  return false;
}

export function filterMusicLibraryItems(
  items: MediaItem[],
  hiddenAudioIds: Set<string>,
  hiddenAudioFolders: Set<string>,
  hideShortAudio: boolean,
  showHiddenOnly: boolean
): { visible: MediaItem[]; hiddenCount: number } {
  const visible: MediaItem[] = [];
  let hiddenCount = 0;

  for (const item of items) {
    if (item.kind !== 'audio') continue;
    const hidden = isAudioItemHidden(
      item,
      hiddenAudioIds,
      hiddenAudioFolders,
      hideShortAudio
    );
    if (hidden) hiddenCount++;
    if (showHiddenOnly ? hidden : !hidden) {
      visible.push(item);
    }
  }

  return { visible, hiddenCount };
}

export const VIDEO_ZOOM_PRESETS = [1.0, 1.25, 1.5, 2.0, 3.0] as const;

export function clampVideoZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1.0;
  return Number(clamp(zoom, 1.0, 3.0).toFixed(2));
}

export function cycleVideoZoomPreset(currentZoom: number): number {
  const safe = clampVideoZoom(currentZoom);
  const nextPreset = VIDEO_ZOOM_PRESETS.find((preset) => preset > safe + 0.04);
  return nextPreset ?? 1.0;
}

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  if (current === 'off') return 'all';
  if (current === 'all') return 'one';
  return 'off';
}

export function shouldKeepPlayingInBackground(
  kind: MediaKind,
  videoBackgroundPlayEnabled: boolean
): boolean {
  if (kind === 'audio') return true;
  return videoBackgroundPlayEnabled;
}

export function resolveAdjacentQueueItemId(
  queueIds: string[],
  currentId: string,
  direction: 'next' | 'prev',
  repeatMode: RepeatMode,
  shuffleEnabled: boolean,
  options?: {
    isAutoAdvance?: boolean;
    randomFn?: () => number;
  }
): string | null {
  if (queueIds.length === 0) return null;

  const isAutoAdvance = options?.isAutoAdvance ?? false;
  const randomFn = options?.randomFn ?? Math.random;
  const currentIdx = queueIds.indexOf(currentId);

  if (currentIdx < 0) {
    return queueIds[0] ?? null;
  }

  if (isAutoAdvance && repeatMode === 'one') {
    return currentId;
  }

  if (shuffleEnabled && queueIds.length > 1) {
    const candidateIndices: number[] = [];
    for (let i = 0; i < queueIds.length; i++) {
      if (i !== currentIdx) candidateIndices.push(i);
    }
    const randVal = clamp(randomFn(), 0, 0.999999);
    const chosenIndex = candidateIndices[Math.floor(randVal * candidateIndices.length)];
    return queueIds[chosenIndex] ?? null;
  }

  if (queueIds.length === 1) {
    if (repeatMode === 'all' || repeatMode === 'one' || !isAutoAdvance) {
      return queueIds[0];
    }
    return null;
  }

  if (direction === 'next') {
    const nextIdx = currentIdx + 1;
    if (nextIdx < queueIds.length) {
      return queueIds[nextIdx];
    }
    if (repeatMode === 'all' || !isAutoAdvance) {
      return queueIds[0];
    }
    return null;
  } else {
    const prevIdx = currentIdx - 1;
    if (prevIdx >= 0) {
      return queueIds[prevIdx];
    }
    if (repeatMode === 'all' || !isAutoAdvance) {
      return queueIds[queueIds.length - 1];
    }
    return null;
  }
}

/**
 * Clamps and normalizes a playback position for resume persistence.
 * Resets to 0 if playback reached within the final 2 seconds of a finite media file (>4s).
 */
export function clampResumePosition(posSec: number, durationSec: number): number {
  if (!Number.isFinite(posSec) || posSec <= 0) return 0;
  if (Number.isFinite(durationSec) && durationSec > 4 && posSec >= durationSec - 2) {
    return 0;
  }
  const rounded = Number(posSec.toFixed(2));
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Number(clamp(rounded, 0, durationSec).toFixed(2));
  }
  return Math.max(0, rounded);
}

/**
 * Resolves the initial resume position when opening a media file.
 * Handles items whose metadata duration is not yet known (durationSec <= 0).
 */
export function resolveInitialResumeSec(
  resumeSec: number,
  durationSec: number,
  resumeEnabled: boolean
): number {
  if (!resumeEnabled || !Number.isFinite(resumeSec) || resumeSec <= 0) return 0;
  if (Number.isFinite(durationSec) && durationSec > 4 && resumeSec >= durationSec - 2) {
    return 0;
  }
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Number(clamp(resumeSec, 0, durationSec).toFixed(2));
  }
  return Number(Math.max(0, resumeSec).toFixed(2));
}

/**
 * Determines whether pressing Back / exiting a playing media file inside the app
 * should minimize into persistent audio controls instead of terminating playback.
 */
export function shouldMinimizeOnBackExit(
  kind: MediaKind,
  videoBackgroundPlayEnabled: boolean,
  isPlaying: boolean
): boolean {
  return shouldKeepPlayingInBackground(kind, videoBackgroundPlayEnabled) && isPlaying;
}

/**
 * Resolves thumbnail URLs (including relative asset paths) to absolute URLs for OS MediaSession artwork.
 */
export function buildMediaSessionArtwork(
  thumbnailUrl: string | undefined,
  origin: string
): { src: string }[] {
  if (!thumbnailUrl || !thumbnailUrl.trim()) return [];
  const trimmed = thumbnailUrl.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return [{ src: trimmed }];
  }
  try {
    const resolved = new URL(trimmed, origin || 'http://localhost').href;
    return [{ src: resolved }];
  } catch {
    return [{ src: trimmed }];
  }
}

/**
 * Creates a valid tiny PCM silence WAV data URL (8kHz 8-bit mono) so demo audio tracks
 * activate OS-level MediaSession notification & lock screen controls.
 */
export function createSilentWavDataUrl(durationSec = 0.5): string {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.round(sampleRate * durationSec));
  const dataSize = numSamples;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      bytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  bytes.fill(0x80, 44); // unsigned 8-bit PCM midpoint = silence

  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}
