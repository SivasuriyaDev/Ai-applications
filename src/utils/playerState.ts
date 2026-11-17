import type {
  AspectMode,
  DecoderMode,
  EqPreset,
  FolderGroup,
  MediaItem,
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
