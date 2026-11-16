export type MediaKind = 'video' | 'audio';
export type DecoderMode = 'HW' | 'HW+' | 'SW';
export type AspectMode = 'fit' | 'fill' | 'crop' | '100%';
export type LockMode = 'none' | 'standard' | 'kids';
export type ActiveTab = 'videos' | 'folders' | 'music' | 'vault' | 'apk';
export type SortField = 'title' | 'duration' | 'size' | 'date';

export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface SubtitleConfig {
  enabled: boolean;
  label: string;
  offsetMs: number;
  fontSize: 'sm' | 'md' | 'lg';
  cues: SubtitleCue[];
}

export interface EqPreset {
  id: string;
  name: string;
  gains: [number, number, number, number, number]; // dB for 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz
}

export interface MediaItem {
  id: string;
  title: string;
  filename: string;
  folder: string;
  kind: MediaKind;
  durationSec: number;
  resumeSec: number;
  sizeBytes: number;
  resolution: string;
  codec: string;
  dateAdded: string;
  thumbnailUrl?: string;
  sceneTheme?: 'alpine' | 'tokyo' | 'studio' | 'ocean' | 'audio';
  sourceUrl?: string;
  isLocalUpload?: boolean;
  isNew?: boolean;
  isPrivate: boolean;
  audioTracks: string[];
  defaultSubtitles: SubtitleCue[];
}

export interface FolderGroup {
  name: string;
  itemCount: number;
  totalSizeBytes: number;
  totalDurationSec: number;
  items: MediaItem[];
}
