export interface MovieTrailerItem {
  id: string;
  ytId: string;
  title: string;
  thumbnailUrl: string;
  duration?: string;
  type?: 'Trailer' | 'Teaser' | 'Glimpse' | 'Clip' | 'Promo';
  embedUrl: string;
  watchUrl: string;
  quality?: string;
}

export interface MovieCatalogItem {
  id: string;
  imdbId?: string;
  topicUrl?: string;
  name: string;
  posterUrl?: string;
  backgroundUrl?: string;
  releaseYear?: string;
  description?: string;
  imdbRating?: string;
  genres?: string[];
  runtime?: string;
  catalogSource: string;
  qualityBadge?: string;
  audioBadge?: string;
  isMultiAudio?: boolean;
  hasTamilAudio?: boolean;
  isSeries?: boolean;
  progressPercent?: number;
  resumeSec?: number;
  durationSec?: number;
  trailers?: MovieTrailerItem[];
  primaryTrailerYtId?: string;
}

export interface MovieCategorySection {
  id: string;
  title: string;
  subtitle?: string;
  sourceTag?: string;
  movies: MovieCatalogItem[];
  isContinueWatching?: boolean;
}

export interface MovieAudioLanguageOption {
  language: string;
  lanCode: string;
  subjectId: string;
  detailPath: string;
  isOriginal: boolean;
  downloadInfoUrl: string;
}

export interface MovieStreamOption {
  id: string;
  title: string;
  displayTitle: string;
  sourceAddon: string;
  providerName: string;
  qualityLabel: string;
  qualityRank: number;
  audioLabel: string;
  audioLanguages: string[];
  audioTrackOptions?: MovieAudioLanguageOption[];
  isTamilOrDual: boolean;
  isPureTamil: boolean;
  isMultiAudio: boolean;
  sizeLabel?: string;
  seeders: number;
  directUrl?: string;
  infoHash?: string;
  fileIdx?: number;
  filename?: string;
  userAgent?: string;
  referer?: string;
  sourcesTrackers: string[];
  fastPlayScore?: number;
  isFastRecommended?: boolean;
  pendingResolveUrl?: string;
  needsResolve?: boolean;
  isGoogleDrive?: boolean;
  isMultiHopAdLink?: boolean;
  sourceHops?: string[];
  directStreamToken?: string;
  needsRemux?: boolean;
  blockedByCaptcha?: boolean;
  fallbackOpenUrl?: string;
}

export interface SeriesEpisodeOption {
  id: string;
  season: number;
  episode: number;
  label: string;
  episodeTitle?: string;
  thumbnailUrl?: string;
  sizeLabel?: string;
  qualityLabel: string;
  audioLabel: string;
  audioLanguages: string[];
  infoHash: string;
  fileIdx?: number;
  filename: string;
  resolveOnPlay?: boolean;
  stream: MovieStreamOption;
}

export interface SeriesEpisodesResponse {
  seriesId: string;
  selectedQuality: string;
  preferredQuality: string;
  usedFallbackQuality: boolean;
  fallbackMessage?: string;
  availableQualities: string[];
  seasons: number[];
  episodes: SeriesEpisodeOption[];
}

export interface MovieAudioTrackInfo {
  streamIndex: number;
  audioOrder: number;
  language: string;
  label: string;
  codec: string;
  channels: number;
}

export interface MoviesHomeResponse {
  sections: MovieCategorySection[];
  activeSourceSummary: string;
  usedFallbackOnly: boolean;
  tamilmvActiveMirror?: string;
  tamilmvSignature?: string;
  tamilmvSyncedAt?: number;
}

export interface TamilMvSlidesResponse {
  tamil: MovieCatalogItem[];
  hollywood: MovieCatalogItem[];
  dubbed: MovieCatalogItem[];
  sections: MovieCategorySection[];
  signature: string;
  syncedAt: number;
  mirrorUsed?: string;
}

export interface MovieTorrentPlaybackSession {
  infoHash?: string;
  fileIdx?: number;
  defaultAudioIdx: number;
  audioTrackOptions?: MovieAudioLanguageOption[];
  activeQualityLabel?: string;
  candidateStreams?: MovieStreamOption[];
  activeCandidateIndex?: number;
}
