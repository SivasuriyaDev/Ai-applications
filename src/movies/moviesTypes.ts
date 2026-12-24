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

export type MovieContentCategory =
  | 'tamil_movie'
  | 'tamil_series'
  | 'dubbed_movie'
  | 'dubbed_series';

export interface MovieCatalogItem {
  id: string;
  imdbId?: string;
  imdbUrl?: string;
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
  isDubbed?: boolean;
  isDailyRelease?: boolean;
  contentCategory?: MovieContentCategory;
  addedAt?: number;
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

export interface DatabaseStats {
  total: number;
  tamilMovies: number;
  tamilSeries: number;
  dubbedMovies: number;
  dubbedSeries: number;
  dailyReleases: number;
  yearMin: number;
  yearMax: number;
  byDecade: Record<string, number>;
  lastDailySyncAt: number;
}

export interface DatabaseQueryResponse {
  items: MovieCatalogItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasMore: boolean;
  stats: DatabaseStats;
  banners?: MovieCatalogItem[];
}

export interface DailyUpdatesResponse {
  ok: boolean;
  syncedAt: number;
  newlyAddedCount: number;
  totalDailyCount: number;
  items: MovieCatalogItem[];
  banners: MovieCatalogItem[];
  sourcesChecked: string[];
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
  directResolvedAt?: number;
  directUrlExpiresAt?: number;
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
  heroBanners?: MovieCatalogItem[];
  databaseStats?: DatabaseStats;
  dailySyncedAt?: number;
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
