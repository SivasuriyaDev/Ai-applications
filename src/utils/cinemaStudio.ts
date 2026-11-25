import type {
  MediaBookmark,
  MediaItem,
  MediaPlaylist,
  VideoColorProfile,
} from '../types/media';

export interface VideoColorPreset {
  id: VideoColorProfile;
  label: string;
  shortDesc: string;
  contrast: number; // percentage, 100 = default
  saturate: number; // percentage, 100 = default
  warmth: number; // sepia percentage, 0 = default
  brightnessMultiplier: number; // multiplier on top of gesture brightness
  grayscale?: number; // 0-100
}

export interface VideoPictureSettings {
  profile: VideoColorProfile;
  contrast: number;
  saturate: number;
  warmth: number;
  mirrored: boolean;
}

export const VIDEO_COLOR_PRESETS: VideoColorPreset[] = [
  {
    id: 'standard',
    label: 'Standard',
    shortDesc: 'Reference Rec.709 neutral',
    contrast: 100,
    saturate: 100,
    warmth: 0,
    brightnessMultiplier: 1.0,
    grayscale: 0,
  },
  {
    id: 'cinema',
    label: 'Cinema HDR',
    shortDesc: 'Deep contrast & warm film roll-off',
    contrast: 114,
    saturate: 108,
    warmth: 10,
    brightnessMultiplier: 0.98,
    grayscale: 0,
  },
  {
    id: 'vivid',
    label: 'Vivid',
    shortDesc: 'Punchy color & crisp highlights',
    contrast: 118,
    saturate: 136,
    warmth: 0,
    brightnessMultiplier: 1.04,
    grayscale: 0,
  },
  {
    id: 'night',
    label: 'Night Eye-Care',
    shortDesc: 'Reduced blue light for late viewing',
    contrast: 96,
    saturate: 90,
    warmth: 28,
    brightnessMultiplier: 0.9,
    grayscale: 0,
  },
  {
    id: 'noir',
    label: 'Noir B&W',
    shortDesc: 'High-contrast monochrome cinema',
    contrast: 126,
    saturate: 0,
    warmth: 6,
    brightnessMultiplier: 1.0,
    grayscale: 100,
  },
];

export const DEFAULT_VIDEO_PICTURE_SETTINGS: VideoPictureSettings = {
  profile: 'standard',
  contrast: 100,
  saturate: 100,
  warmth: 0,
  mirrored: false,
};

export function applyColorProfilePreset(
  profile: VideoColorProfile,
  currentMirrored = false
): VideoPictureSettings {
  const preset =
    VIDEO_COLOR_PRESETS.find((p) => p.id === profile) ?? VIDEO_COLOR_PRESETS[0];
  return {
    profile: preset.id,
    contrast: preset.contrast,
    saturate: preset.saturate,
    warmth: preset.warmth,
    mirrored: currentMirrored,
  };
}

export function cycleVideoColorProfile(current: VideoColorProfile): VideoColorProfile {
  const idx = VIDEO_COLOR_PRESETS.findIndex((p) => p.id === current);
  return VIDEO_COLOR_PRESETS[(idx + 1) % VIDEO_COLOR_PRESETS.length].id;
}

export function buildVideoFilterCss(
  gestureBrightness: number,
  picture: VideoPictureSettings
): string | undefined {
  const preset =
    VIDEO_COLOR_PRESETS.find((p) => p.id === picture.profile) ??
    VIDEO_COLOR_PRESETS[0];
  const effectiveBrightness = Math.max(
    0.2,
    Math.min(1.8, Number((gestureBrightness * preset.brightnessMultiplier).toFixed(3)))
  );
  const contrast = Math.max(50, Math.min(180, Math.round(picture.contrast)));
  const saturate = Math.max(0, Math.min(200, Math.round(picture.saturate)));
  const warmth = Math.max(0, Math.min(70, Math.round(picture.warmth)));
  const grayscale = preset.grayscale ?? 0;

  const parts: string[] = [];
  if (Math.abs(effectiveBrightness - 1) > 0.005) {
    parts.push(`brightness(${effectiveBrightness})`);
  }
  if (contrast !== 100) {
    parts.push(`contrast(${contrast}%)`);
  }
  if (grayscale > 0) {
    parts.push(`grayscale(${grayscale}%)`);
  } else if (saturate !== 100) {
    parts.push(`saturate(${saturate}%)`);
  }
  if (warmth > 0) {
    parts.push(`sepia(${warmth}%)`);
  }

  return parts.length > 0 ? parts.join(' ') : undefined;
}

export function buildVideoTransformCss(
  zoom: number,
  rotationDeg: 0 | 90 | 180 | 270,
  mirrored: boolean
): string | undefined {
  const parts: string[] = [];
  if (Math.abs(zoom - 1) > 0.005) {
    parts.push(`scale(${Number(zoom.toFixed(3))})`);
  }
  if (mirrored) {
    parts.push('scaleX(-1)');
  }
  if (rotationDeg !== 0) {
    parts.push(`rotate(${rotationDeg}deg)`);
  }
  return parts.length > 0 ? parts.join(' ') : undefined;
}

export interface TimelineMarker {
  id: string;
  label: string;
  timeSec: number;
  percent: number;
}

export function computeTimelineMarkers(
  bookmarks: MediaBookmark[] | undefined,
  durationSec: number
): TimelineMarker[] {
  if (!bookmarks || bookmarks.length === 0 || durationSec <= 0) return [];
  return [...bookmarks]
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((bm) => ({
      id: bm.id,
      label: bm.label,
      timeSec: bm.timeSec,
      percent: Math.max(0, Math.min(100, (bm.timeSec / durationSec) * 100)),
    }));
}

export function findNearestBookmarkAtTime(
  bookmarks: MediaBookmark[] | undefined,
  timeSec: number,
  toleranceSec = 8
): MediaBookmark | null {
  if (!bookmarks || bookmarks.length === 0) return null;
  let best: MediaBookmark | null = null;
  let bestDist = Infinity;
  for (const bm of bookmarks) {
    const dist = Math.abs(bm.timeSec - timeSec);
    if (dist <= toleranceSec && dist < bestDist) {
      best = bm;
      bestDist = dist;
    }
  }
  return best;
}

export type SmartLibraryFilter =
  | 'all'
  | 'videos'
  | 'audio'
  | 'in-progress'
  | 'unwatched'
  | 'favorites'
  | string;

export function matchesSmartLibraryFilter(
  item: MediaItem,
  filter: SmartLibraryFilter,
  playlists: MediaPlaylist[]
): boolean {
  if (filter === 'all') return true;
  if (filter === 'videos') return item.kind === 'video';
  if (filter === 'audio') return item.kind === 'audio';
  if (filter === 'favorites') return Boolean(item.isFavorite);
  if (filter === 'in-progress') {
    const pct = item.durationSec > 0 ? item.resumeSec / item.durationSec : 0;
    return item.resumeSec >= 3 && pct < 0.95;
  }
  if (filter === 'unwatched') {
    return item.resumeSec < 3;
  }
  const matchedPlaylist = playlists.find((p) => p.id === filter);
  if (matchedPlaylist) {
    return matchedPlaylist.itemIds.includes(item.id);
  }
  return true;
}

export interface LibraryOverviewStats {
  totalItems: number;
  videoCount: number;
  audioCount: number;
  inProgressCount: number;
  unwatchedCount: number;
  favoriteCount: number;
  totalSizeBytes: number;
  totalDurationSec: number;
}

export function computeLibraryOverviewStats(items: MediaItem[]): LibraryOverviewStats {
  let videoCount = 0;
  let audioCount = 0;
  let inProgressCount = 0;
  let unwatchedCount = 0;
  let favoriteCount = 0;
  let totalSizeBytes = 0;
  let totalDurationSec = 0;

  for (const item of items) {
    if (item.kind === 'video') videoCount++;
    else audioCount++;
    if (item.isFavorite) favoriteCount++;
    const pct = item.durationSec > 0 ? item.resumeSec / item.durationSec : 0;
    if (item.resumeSec >= 3 && pct < 0.95) inProgressCount++;
    else if (item.resumeSec < 3) unwatchedCount++;
    totalSizeBytes += Math.max(0, item.sizeBytes || 0);
    totalDurationSec += Math.max(0, item.durationSec || 0);
  }

  return {
    totalItems: items.length,
    videoCount,
    audioCount,
    inProgressCount,
    unwatchedCount,
    favoriteCount,
    totalSizeBytes,
    totalDurationSec,
  };
}

export function estimateBitrateLabel(sizeBytes: number, durationSec: number): string {
  if (!Number.isFinite(sizeBytes) || !Number.isFinite(durationSec) || sizeBytes <= 0 || durationSec <= 0) {
    return 'Variable';
  }
  const bitsPerSec = (sizeBytes * 8) / durationSec;
  if (bitsPerSec >= 1_000_000) {
    return `${(bitsPerSec / 1_000_000).toFixed(1)} Mbps`;
  }
  return `${Math.round(bitsPerSec / 1_000)} kbps`;
}

export function formatRemainingTime(currentSec: number, durationSec: number): string {
  const remaining = Math.max(0, Math.round(durationSec - currentSec));
  if (remaining < 60) return `${remaining}s left`;
  const hrs = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;
  if (hrs > 0) return `${hrs}h ${mins}m left`;
  return `${mins}m ${secs}s left`;
}

export function filterSubtitleTranscript<T extends { text: string }>(
  cues: T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return cues;
  return cues.filter((cue) => cue.text.toLowerCase().includes(q));
}
