export type MediaKind = 'video' | 'audio';
export type DecoderMode = 'HW' | 'HW+' | 'SW';
export type AspectMode = 'fit' | 'fill' | 'crop' | '16:9' | '4:3' | '100%';
export type LockMode = 'none' | 'standard' | 'kids';
export type ActiveTab = 'folders' | 'music' | 'livetv' | 'movies' | 'vault' | 'settings';
export type BrowserUserAgentMode = 'desktop' | 'mobile';
export type SearchEngineType = 'google' | 'duckduckgo' | 'bing' | 'youtube';

export interface BrowserBookmark {
  id: string;
  title: string;
  url: string;
  icon?: string;
  category: 'streaming' | 'movies' | 'music' | 'tools' | 'custom';
  description?: string;
  isPreset?: boolean;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  favicon?: string;
  isLoading?: boolean;
}

export type SortField = 'title' | 'duration' | 'size' | 'date';
export type AppLanguage = 'en' | 'ta' | 'hi' | 'es' | 'ja';
export type BufferProfile = 'smooth' | 'fast';
export type VideoColorProfile = 'standard' | 'cinema' | 'vivid' | 'night' | 'noir';
export type RepeatMode = 'off' | 'all' | 'one';
export type AtmosOutputTarget = 'auto' | 'headphones' | 'speakers';
export type AtmosMode = 'off' | 'movie' | 'music' | 'game' | 'voice' | 'custom';

export interface MediaBookmark {
  id: string;
  timeSec: number;
  label: string;
  createdAt: string;
}

export interface MediaPlaylist {
  id: string;
  name: string;
  itemIds: string[];
  createdAt: string;
}

export type AppTheme = 'dark' | 'light';

export interface PlayerSettings {
  language: AppLanguage;
  theme: AppTheme;
  defaultDecoder: DecoderMode;
  bufferProfile: BufferProfile;
  seekStepSec: 5 | 10 | 15 | 30;
  autoScanStorage: boolean;
  resumePlayback: boolean;
  preferredAudioLanguage: string;
  movieNativePlayerDefault?: boolean;
}

export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface SubtitleTrack {
  lang: string;
  label: string;
  cues: SubtitleCue[];
}

export interface ExternalAudioTrack {
  id: string;
  label: string;
  language: string;
  codec: string;
  url: string;
  isExternalFile: boolean;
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
  gains: [number, number, number, number, number, number, number, number, number, number];
  bassBoost?: number;
  deepBass?: number;
  clarity?: number;
  tubeWarmth?: number;
  concertHall?: number;
  stereoWidth?: number;
}

export interface SoundAliveProfile {
  presetId: string;
  eqGains: [number, number, number, number, number, number, number, number, number, number];
  bassBoost: number;
  deepBass: number;
  clarity: number;
  tubeWarmth: number;
  concertHall: number;
  stereoWidth: number;
  smartLimiter: boolean;
  crossfadeSec: 0 | 2 | 5;
  atmosEnabled: boolean;
  atmosOutput: AtmosOutputTarget;
  atmosMode: AtmosMode;
  atmosSurround: number;
  atmosHeight: number;
  atmosDialog: number;
  atmosVirtualBass: number;
  atmosLeveler: boolean;
}

export interface MediaItem {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  filename: string;
  folder: string;
  kind: MediaKind;
  durationSec: number;
  resumeSec: number;
  forceResumeSec?: number;
  lastPlayedAt?: number;
  sizeBytes: number;
  resolution: string;
  codec: string;
  dateAdded: string;
  thumbnailUrl?: string;
  sceneTheme?: 'alpine' | 'tokyo' | 'studio' | 'ocean' | 'audio';
  sourceUrl?: string;
  filePath?: string;
  isLocalUpload?: boolean;
  isNew?: boolean;
  isPrivate: boolean;
  isFavorite?: boolean;
  isLiveStream?: boolean;
  streamReferer?: string;
  streamUserAgent?: string;
  streamCookie?: string;
  streamOrigin?: string;
  streamClearKey?: { kid: string; key: string };
  bookmarks?: MediaBookmark[];
  audioTracks: string[];
  defaultSubtitles: SubtitleCue[];
  subtitleTracks?: SubtitleTrack[];
}

export interface FolderGroup {
  name: string;
  itemCount: number;
  videoCount: number;
  audioCount: number;
  totalSizeBytes: number;
  totalDurationSec: number;
  previewThumbnailUrl?: string;
  items: MediaItem[];
}
