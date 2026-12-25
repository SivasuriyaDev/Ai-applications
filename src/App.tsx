import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckSquare,
  ChevronRight,
  Clapperboard,
  Disc3,
  Eye,
  EyeOff,
  Folder,
  FolderSearch,
  Info,
  ListMusic,
  Lock,
  MoreVertical,
  Pencil,
  Play,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEMO_MEDIA } from './data/demoMedia';
import { TRANSLATIONS } from './i18n/translations';
import type {
  ActiveTab,
  MediaItem,
  MediaPlaylist,
  PlayerSettings,
  RepeatMode,
  SortField,
} from './types/media';
import {
  addBookmarkToItem,
  buildShuffledQueueOrder,
  clampResumePosition,
  clearUpcomingQueue,
  computeResumePercent,
  createPlaylist,
  cycleRepeatMode,
  deleteFolderGroup,
  deleteMediaItems,
  deletePlaylist,
  enqueueNextItem,
  filterMusicLibraryItems,
  getContinueWatchingItems,
  groupMediaByFolder,
  isAudioItemHidden,
  isUnwantedAudioClip,
  moveMediaItemsToFolder,
  removeBookmarkFromItem,
  removeFromQueue,
  renameFolderGroup,
  renameMediaItem,
  reorderQueueItems,
  resolveAdjacentQueueItemId,
  selectLastResumeAudio,
  selectLastResumeVideo,
  setVaultStateForItems,
  sortMediaItems,
  syncShuffledQueueOrder,
  toggleFavoriteItem,
  toggleItemInPlaylist,
  toggleStringInList,
} from './utils/playerState';
import {
  deleteMediaBlobs,
  getThumbnailBlobKey,
  loadMediaBlobUrls,
  loadSavedMediaLibrary,
  saveMediaBlobs,
  saveMediaLibrary,
} from './utils/mediaStorage';
import {
  ALL_AUDIO_FORMATS_LABEL,
  attachSidecarSubtitlesFromEntries,
  buildScannedMediaWithFiles,
  clearSavedDirectoryHandle,
  extractFolderCoverFiles,
  loadSavedDirectoryHandle,
  saveDirectoryHandle,
  scanDirectoryHandleRecursive,
  type ScannedFileEntry,
} from './utils/storageScanner';
import {
  buildGeneratedTrackArtworkDataUrl,
  compressArtworkBlob,
  extractAudioMetadataFromFile,
  parseTrackTitleAndArtist,
} from './utils/audioMetadata';
import { formatDuration, formatFileSize } from './utils/subtitles';
import { BottomDock } from './components/BottomDock';
import { DesktopSidebar } from './components/DesktopSidebar';
import { FileEditModal } from './components/FileEditModal';
import { MediaCard } from './components/MediaCard';
import { MediaInfoModal } from './components/MediaInfoModal';
import { PlayerModal } from './components/PlayerModal';
import { PlayerErrorBoundary } from './components/PlayerErrorBoundary';
import { QuickCommandBar } from './components/QuickCommandBar';
import { VaultGate } from './components/VaultGate';
import { SettingsView } from './components/SettingsView';
import { LiveTvView } from './components/LiveTvView';
import { MoviesOttView } from './movies/MoviesOttView';
import { saveMoviePlaybackProgress } from './movies/moviesStorage';
import {
  formatMovieSourceShortLabel,
  resolveNextMovieCandidateIndex,
} from './movies/moviePlaybackUtils';
import type {
  MovieAudioLanguageOption,
  MovieAudioTrackInfo,
  MovieCatalogItem,
  MovieStreamOption,
  MovieTorrentPlaybackSession,
} from './movies/moviesTypes';
import { AudioStudioModal } from './components/audio/AudioStudioModal';
import { createDefaultDspState, sanitizeDspState, type DspEngineState } from './utils/dspEngine';
import { channelToMediaItem, type LiveTvChannel } from './utils/liveTv';
import {
  computeLibraryOverviewStats,
  formatRemainingTime,
  matchesSmartLibraryFilter,
  type SmartLibraryFilter,
} from './utils/cinemaStudio';
import {
  loadOrMigrateVaultPinHash,
  saveNewVaultPin,
  verifyVaultPinHash,
} from './utils/vaultSecurity';
import {
  clearAndroidMediaPlayback,
  hasAndroidStoragePermission,
  isAndroidWebView,
  openAndroidAppStorageSettings,
  openInNativeAndroidPlayer,
  requestAndroidStoragePermission,
  scanAndroidDeviceMedia,
  sendAndroidNativeAudioControl,
} from './utils/androidBridge';
import { popTabHistory, pushTabHistory } from './utils/appBackNavigation';

const DEMO_MEDIA_IDS = new Set(DEMO_MEDIA.map((item) => item.id));

const STORAGE_PROGRESS_KEY = 'mx_studio_progress_v1';
const STORAGE_VAULT_IDS_KEY = 'mx_studio_vault_ids_v1';
const STORAGE_SETTINGS_KEY = 'mx_studio_settings_v1';
const STORAGE_SEEDED_KEY = 'mx_studio_seeded_v1';
const STORAGE_PLAYLISTS_KEY = 'mx_studio_playlists_v1';
const STORAGE_QUEUE_KEY = 'mx_studio_queue_v1';
const STORAGE_HIDDEN_AUDIO_IDS_KEY = 'mx_studio_hidden_audio_v1';
const STORAGE_HIDDEN_AUDIO_FOLDERS_KEY = 'mx_studio_hidden_audio_folders_v1';
const STORAGE_HIDE_SHORT_AUDIO_KEY = 'mx_studio_hide_short_audio_v1';
const STORAGE_LAST_PLAYED_VIDEO_ID_KEY = 'mx_studio_last_played_video_id_v1';
const STORAGE_LAST_PLAYED_AUDIO_ID_KEY = 'mx_studio_last_played_audio_id_v1';
const STORAGE_DSP_STATE_KEY = 'mx_studio_dsp_v1';
const STORAGE_LIVE_TV_FAVS_KEY = 'mx_studio_livetv_favs_v1';
const STORAGE_LIVE_TV_RECENTS_KEY = 'mx_studio_livetv_recents_v1';
const STORAGE_SHUFFLE_KEY = 'mx_studio_shuffle_v1';
const STORAGE_REPEAT_KEY = 'mx_studio_repeat_v1';

async function probeAudioDurationSec(file: Blob): Promise<number | undefined> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return undefined;
  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(file);
    return await new Promise<number | undefined>((resolve) => {
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      let settled = false;
      const finish = (val: number | undefined) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.removeAttribute('src');
        audio.load();
        resolve(val);
      };
      const timer = window.setTimeout(() => finish(undefined), 2400);
      audio.onloadedmetadata = () => {
        const dur = audio.duration;
        finish(Number.isFinite(dur) && dur > 0 ? Math.round(dur) : undefined);
      };
      audio.onerror = () => finish(undefined);
      audio.src = objectUrl;
    });
  } catch {
    return undefined;
  } finally {
    if (objectUrl) {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 100);
    }
  }
}

const DEFAULT_SETTINGS: PlayerSettings = {
  language: 'en',
  theme: 'dark',
  defaultDecoder: 'HW+',
  bufferProfile: 'smooth',
  seekStepSec: 10,
  autoScanStorage: true,
  resumePlayback: true,
  preferredAudioLanguage: 'Tamil',
  movieNativePlayerDefault: false,
};

const INITIAL_PLAYLISTS: MediaPlaylist[] = [
  {
    id: 'pl-midnight-cinema',
    name: 'Midnight Cinema',
    itemIds: ['studio-alpine-observatory', 'studio-tokyo-rain'],
    createdAt: '2026-11-16T00:00:00.000Z',
  },
];

interface PermissionDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vaultFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [settings, setSettings] = useState<PlayerSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_SETTINGS_KEY) || 'null');
      if (!saved) return DEFAULT_SETTINGS;
      const merged: PlayerSettings = { ...DEFAULT_SETTINGS, ...saved, theme: 'dark' };
      // One-time migration: restore full-control MX Studio PlayerModal as default for all videos
      if (localStorage.getItem('mx_studio_full_player_default_v5') !== '1') {
        merged.movieNativePlayerDefault = false;
        localStorage.setItem('mx_studio_full_player_default_v5', '1');
      }
      return merged;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [dspState, setDspState] = useState<DspEngineState>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_DSP_STATE_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        return sanitizeDspState(saved);
      }
    } catch {
      // Ignore corrupt DSP storage
    }
    return createDefaultDspState();
  });
  const [showAudioStudio, setShowAudioStudio] = useState(false);
  const [playbackAnalyser, setPlaybackAnalyser] = useState<AnalyserNode | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_DSP_STATE_KEY, JSON.stringify(dspState));
    } catch {
      // Ignore storage quota errors
    }
  }, [dspState]);

  const [mediaList, setMediaList] = useState<MediaItem[]>(() => {
    try {
      const runningOnAndroid = isAndroidWebView();
      const savedLibrary = loadSavedMediaLibrary();
      const alreadySeeded = localStorage.getItem(STORAGE_SEEDED_KEY) === '1';
      const rawBase =
        savedLibrary.length > 0
          ? savedLibrary
          : alreadySeeded || runningOnAndroid
            ? []
            : DEMO_MEDIA;
      const baseList = runningOnAndroid
        ? rawBase.filter((item) => !DEMO_MEDIA_IDS.has(item.id))
        : rawBase;
      if (!alreadySeeded) {
        localStorage.setItem(STORAGE_SEEDED_KEY, '1');
      }
      const savedProgress = JSON.parse(
        localStorage.getItem(STORAGE_PROGRESS_KEY) || '{}'
      ) as Record<string, number>;
      const savedVaultIds = JSON.parse(
        localStorage.getItem(STORAGE_VAULT_IDS_KEY) || 'null'
      ) as string[] | null;

      return baseList.map((item) => {
        const resumeSec = savedProgress[item.id] ?? item.resumeSec;
        const isPrivate = savedVaultIds ? savedVaultIds.includes(item.id) : item.isPrivate;
        if (item.kind !== 'audio' || item.isLiveStream) {
          return { ...item, resumeSec, isPrivate };
        }
        const parsed =
          !item.artist && item.isLocalUpload
            ? parseTrackTitleAndArtist({
                tagTitle: item.title,
                tagArtist: item.artist,
                tagAlbum: item.album,
                filename: item.filename,
                folder: item.folder,
              })
            : null;
        const resolvedTitle = parsed?.title || item.title;
        const resolvedArtist = item.artist || parsed?.artist;
        const fallbackThumb =
          item.thumbnailUrl ||
          buildGeneratedTrackArtworkDataUrl(resolvedTitle, resolvedArtist, item.id);
        return {
          ...item,
          title: resolvedTitle,
          ...(resolvedArtist ? { artist: resolvedArtist } : {}),
          thumbnailUrl: fallbackThumb,
          resumeSec,
          isPrivate,
        };
      });
    } catch {
      return DEMO_MEDIA;
    }
  });
  const mediaListRef = useRef<MediaItem[]>(mediaList);
  mediaListRef.current = mediaList;

  const [playlists, setPlaylists] = useState<MediaPlaylist[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PLAYLISTS_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
      return INITIAL_PLAYLISTS;
    } catch {
      return INITIAL_PLAYLISTS;
    }
  });

  const [queueIds, setQueueIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_QUEUE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
      return isAndroidWebView()
        ? []
        : ['studio-alpine-observatory', 'studio-tokyo-rain', 'studio-dune-eclipse'];
    } catch {
      return isAndroidWebView()
        ? []
        : ['studio-alpine-observatory', 'studio-tokyo-rain', 'studio-dune-eclipse'];
    }
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('folders');
  const tabHistoryRef = useRef<ActiveTab[]>(['folders']);
  const moviesBackHandlerRef = useRef<(() => boolean) | null>(null);
  const liveTvBackHandlerRef = useRef<(() => boolean) | null>(null);
  const dockBackHandlerRef = useRef<(() => boolean) | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedMusicFolder, setSelectedMusicFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [libraryFilter, setLibraryFilter] = useState<SmartLibraryFilter>('all');

  // Batch multi-select mode
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // File & Folder Edit modals + Media Info modal + 3-dot folder menus
  const [editingItem, setEditingItem] = useState<MediaItem | null>(null);
  const [mediaInfoItemId, setMediaInfoItemId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState<string | null>(null);
  const [folderRenameInput, setFolderRenameInput] = useState('');
  const [confirmFolderDelete, setConfirmFolderDelete] = useState(false);
  const [openFolderMenuKey, setOpenFolderMenuKey] = useState<string | null>(null);
  const folderLongPressTimerRef = useRef<number | null>(null);
  const folderLongPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const folderDidLongPressRef = useRef(false);

  // Music Page Hide Unwanted Audio state
  const [hiddenAudioIds, setHiddenAudioIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_HIDDEN_AUDIO_IDS_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [hiddenAudioFolders, setHiddenAudioFolders] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_HIDDEN_AUDIO_FOLDERS_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [hideShortAudio, setHideShortAudio] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_HIDE_SHORT_AUDIO_KEY);
      return raw === null ? true : raw === '1';
    } catch {
      return true;
    }
  });
  const [showHiddenMusic, setShowHiddenMusic] = useState(false);

  // Batch Move Folder modal
  const [showBatchMoveModal, setShowBatchMoveModal] = useState(false);
  const [batchFolderInput, setBatchFolderInput] = useState('');

  // Persistent storage folder handle & auto-scan state
  const [savedDirHandle, setSavedDirHandle] = useState<PermissionDirectoryHandle | null>(null);
  const [connectedFolderName, setConnectedFolderName] = useState<string | null>(() =>
    isAndroidWebView() && hasAndroidStoragePermission() ? 'Device Storage' : null
  );
  const [detectedFileCount, setDetectedFileCount] = useState(0);
  const [androidStorageGranted, setAndroidStorageGranted] = useState<boolean>(() =>
    !isAndroidWebView() || hasAndroidStoragePermission()
  );
  const [isScanning, setIsScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  // Vault state & modals (PIN stored only as salted PBKDF2-SHA256 hash)
  const [vaultPinHash, setVaultPinHash] = useState<string>('');
  const [isDefaultVaultPin, setIsDefaultVaultPin] = useState<boolean>(true);
  const [isVaultUnlocked, setIsVaultUnlocked] = useState(false);
  const [showChangePinModal, setShowChangePinModal] = useState(false);
  const [showVaultLibraryPicker, setShowVaultLibraryPicker] = useState(false);

  const [activePlayerId, setActivePlayerId] = useState<string | null>(null);
  const [activePlayerFallback, setActivePlayerFallback] = useState<MediaItem | null>(null);
  const [lastPlayedVideoId, setLastPlayedVideoId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_LAST_PLAYED_VIDEO_ID_KEY);
    } catch {
      return null;
    }
  });
  const [lastPlayedAudioId, setLastPlayedAudioId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_LAST_PLAYED_AUDIO_ID_KEY);
    } catch {
      return null;
    }
  });
  const [playerMinimized, setPlayerMinimized] = useState(false);
  const [shuffleEnabled, setShuffleEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_SHUFFLE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_REPEAT_KEY);
      if (saved === 'all' || saved === 'one' || saved === 'off') return saved;
    } catch {
      // Ignore
    }
    return 'off';
  });
  const [shuffledQueueIds, setShuffledQueueIds] = useState<string[]>(() =>
    shuffleEnabled ? buildShuffledQueueOrder(queueIds) : []
  );
  const [videoBgPlay, setVideoBgPlay] = useState(() => isAndroidWebView());
  const [playHistoryIds, setPlayHistoryIds] = useState<string[]>([]);
  const [showStreamDialog, setShowStreamDialog] = useState(false);
  const [streamUrlInput, setStreamUrlInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const activePlayerIdRef = useRef(activePlayerId);
  activePlayerIdRef.current = activePlayerId;
  const shuffleEnabledRef = useRef(shuffleEnabled);
  shuffleEnabledRef.current = shuffleEnabled;
  const shuffledQueueIdsRef = useRef(shuffledQueueIds);
  shuffledQueueIdsRef.current = shuffledQueueIds;

  // Live TV Favorites, Recents & Session Channels
  const [favoriteLiveChannelIds, setFavoriteLiveChannelIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_LIVE_TV_FAVS_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [recentLiveChannelIds, setRecentLiveChannelIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_LIVE_TV_RECENTS_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  });
  const [liveTvSessionItems, setLiveTvSessionItems] = useState<MediaItem[]>([]);
  const activeMovieMetaRef = useRef<MovieCatalogItem | null>(null);
  const lastNativeMovieMetaRef = useRef<{ meta: MovieCatalogItem; startOffsetSec: number } | null>(
    null
  );
  const activeMovieStreamContextRef = useRef<{
    infoHash?: string;
    fileIdx?: number;
    startOffsetSec: number;
    activeAudioIdx: number;
    audioTrackOptions?: MovieAudioLanguageOption[];
    qualityLabel?: string;
  }>({ startOffsetSec: 0, activeAudioIdx: 0 });
  const [activeMovieAudioIdx, setActiveMovieAudioIdx] = useState<number>(0);
  const [activeMovieCandidates, setActiveMovieCandidates] = useState<MovieStreamOption[]>([]);
  const [activeMovieCandidateIdx, setActiveMovieCandidateIdx] = useState<number>(0);
  const [activeMovieTorrentHash, setActiveMovieTorrentHash] = useState<string | null>(null);
  const [isSwitchingMovieSource, setIsSwitchingMovieSource] = useState<boolean>(false);
  const activeMovieCandidatesRef = useRef<MovieStreamOption[]>([]);
  activeMovieCandidatesRef.current = activeMovieCandidates;
  const activeMovieCandidateIdxRef = useRef<number>(0);
  activeMovieCandidateIdxRef.current = activeMovieCandidateIdx;
  const triedMovieCandidateIndicesRef = useRef<Set<number>>(new Set());
  const switchingMovieSourceRef = useRef<boolean>(false);
  const [nativePlayerReturnCount, setNativePlayerReturnCount] = useState(0);
  const playerExitHandlerRef = useRef<(() => void) | null>(null);
  const registerPlayerExitHandler = useCallback((handler: (() => void) | null) => {
    playerExitHandlerRef.current = handler;
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LIVE_TV_FAVS_KEY, JSON.stringify(favoriteLiveChannelIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [favoriteLiveChannelIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LIVE_TV_RECENTS_KEY, JSON.stringify(recentLiveChannelIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentLiveChannelIds]);

  const allMediaForPlayer = useMemo(
    () => (liveTvSessionItems.length > 0 ? [...mediaList, ...liveTvSessionItems] : mediaList),
    [mediaList, liveTvSessionItems]
  );

  const strings = TRANSLATIONS[settings.language];

  const activePlayerItem = useMemo(() => {
    if (!activePlayerId) return null;
    return allMediaForPlayer.find((m) => m.id === activePlayerId) ?? activePlayerFallback;
  }, [activePlayerId, allMediaForPlayer, activePlayerFallback]);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  // Rehydrate locally persisted IndexedDB blobs & song album artwork thumbnails in one batched transaction
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const currentItems = mediaListRef.current;
      const keysToLoad = new Set<string>();
      for (const m of currentItems) {
        if (m.isLocalUpload && !m.sourceUrl) {
          keysToLoad.add(m.id);
        }
        if (
          m.isLocalUpload &&
          m.kind === 'audio' &&
          (!m.thumbnailUrl || m.thumbnailUrl.startsWith('data:image/svg+xml'))
        ) {
          keysToLoad.add(getThumbnailBlobKey(m.id));
        }
      }
      if (keysToLoad.size === 0) return;

      const urlMap = await loadMediaBlobUrls(Array.from(keysToLoad));
      if (cancelled) {
        for (const url of Object.values(urlMap)) {
          URL.revokeObjectURL(url);
        }
        return;
      }

      if (Object.keys(urlMap).length > 0) {
        setMediaList((prev) =>
          prev.map((item) => {
            const mediaUrl = urlMap[item.id];
            const thumbUrl = urlMap[getThumbnailBlobKey(item.id)];
            let nextItem = item;

            if (mediaUrl) {
              if (item.sourceUrl) {
                URL.revokeObjectURL(mediaUrl);
              } else {
                nextItem = { ...nextItem, sourceUrl: mediaUrl };
              }
            }
            if (thumbUrl) {
              if (
                nextItem.thumbnailUrl &&
                !nextItem.thumbnailUrl.startsWith('data:image/svg+xml')
              ) {
                URL.revokeObjectURL(thumbUrl);
              } else {
                nextItem = { ...nextItem, thumbnailUrl: thumbUrl };
              }
            }
            return nextItem;
          })
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load any previously granted storage directory handle on mount and auto-scan if permission persists
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const handle = (await loadSavedDirectoryHandle()) as PermissionDirectoryHandle | null;
      if (!handle || cancelled) return;
      setSavedDirHandle(handle);
      setConnectedFolderName(handle.name);
      if (!settings.autoScanStorage) return;
      try {
        const perm = await handle.queryPermission?.({ mode: 'read' });
        if (perm === 'granted' && !cancelled) {
          setIsScanning(true);
          const entries = await scanDirectoryHandleRecursive(handle);
          if (!cancelled) {
            await mergeScannedEntries(entries, handle.name, false);
          }
        }
      } catch {
        // Requires gesture to re-authorize
      } finally {
        if (!cancelled) setIsScanning(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify({ ...settings, theme: 'dark' }));
    } catch {
      // Ignore
    }
    const root = document.documentElement;
    root.classList.remove('light');
    root.classList.add('dark');
    root.setAttribute('data-theme', 'dark');
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(playlists));
    } catch {
      // Ignore
    }
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(queueIds));
    } catch {
      // Ignore
    }
  }, [queueIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SHUFFLE_KEY, shuffleEnabled ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [shuffleEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_REPEAT_KEY, repeatMode);
    } catch {
      // Ignore
    }
  }, [repeatMode]);

  useEffect(() => {
    if (!shuffleEnabled) return;
    setShuffledQueueIds((prev) =>
      syncShuffledQueueOrder(prev, queueIds, activePlayerIdRef.current)
    );
  }, [shuffleEnabled, queueIds]);

  const flushMediaPersistence = useCallback((itemsToSave: MediaItem[]) => {
    saveMediaLibrary(itemsToSave);
    try {
      const progressMap: Record<string, number> = {};
      const vaultIds: string[] = [];
      for (const item of itemsToSave) {
        if (item.resumeSec > 0) {
          progressMap[item.id] = Number(item.resumeSec.toFixed(1));
        }
        if (item.isPrivate) {
          vaultIds.push(item.id);
        }
      }
      localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(progressMap));
      localStorage.setItem(STORAGE_VAULT_IDS_KEY, JSON.stringify(vaultIds));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const persistTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      flushMediaPersistence(mediaList);
    }, 900);

    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [mediaList, flushMediaPersistence]);

  useEffect(() => {
    const flushNow = () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      flushMediaPersistence(mediaListRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushNow();
    };
  }, [flushMediaPersistence]);

  useEffect(() => {
    let active = true;
    void loadOrMigrateVaultPinHash().then(({ hash, isDefaultPin }) => {
      if (!active) return;
      setVaultPinHash(hash);
      setIsDefaultVaultPin(isDefaultPin);
    });
    return () => {
      active = false;
    };
  }, []);

  // Automatically re-lock Private Vault whenever browser tab/window becomes hidden
  useEffect(() => {
    if (!isVaultUnlocked) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setIsVaultUnlocked(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isVaultUnlocked]);

  const handleVerifyVaultPin = useCallback(
    async (candidatePin: string): Promise<boolean> => {
      let currentHash = vaultPinHash;
      if (!currentHash) {
        const loaded = await loadOrMigrateVaultPinHash();
        currentHash = loaded.hash;
        setVaultPinHash(loaded.hash);
        setIsDefaultVaultPin(loaded.isDefaultPin);
      }
      return verifyVaultPinHash(candidatePin, currentHash);
    },
    [vaultPinHash]
  );

  const handleUpdateVaultPin = useCallback(async (newPin: string): Promise<void> => {
    const saved = await saveNewVaultPin(newPin);
    setVaultPinHash(saved.hash);
    setIsDefaultVaultPin(saved.isDefaultPin);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HIDDEN_AUDIO_IDS_KEY, JSON.stringify(hiddenAudioIds));
    } catch {
      // Ignore
    }
  }, [hiddenAudioIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HIDDEN_AUDIO_FOLDERS_KEY, JSON.stringify(hiddenAudioFolders));
    } catch {
      // Ignore
    }
  }, [hiddenAudioFolders]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HIDE_SHORT_AUDIO_KEY, hideShortAudio ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [hideShortAudio]);

  useEffect(() => {
    try {
      if (lastPlayedVideoId) {
        localStorage.setItem(STORAGE_LAST_PLAYED_VIDEO_ID_KEY, lastPlayedVideoId);
      } else {
        localStorage.removeItem(STORAGE_LAST_PLAYED_VIDEO_ID_KEY);
      }
    } catch {
      // Ignore
    }
  }, [lastPlayedVideoId]);

  useEffect(() => {
    try {
      if (lastPlayedAudioId) {
        localStorage.setItem(STORAGE_LAST_PLAYED_AUDIO_ID_KEY, lastPlayedAudioId);
      } else {
        localStorage.removeItem(STORAGE_LAST_PLAYED_AUDIO_ID_KEY);
      }
    } catch {
      // Ignore
    }
  }, [lastPlayedAudioId]);

  useEffect(() => {
    if (!openFolderMenuKey) return;
    const closeMenu = () => setOpenFolderMenuKey(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('pointerdown', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openFolderMenuKey]);

  useEffect(() => {
    if (!editingFolderName && !showBatchMoveModal && !showStreamDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingFolderName) setEditingFolderName(null);
      if (showBatchMoveModal) setShowBatchMoveModal(false);
      if (showStreamDialog) {
        setShowStreamDialog(false);
        setStreamError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingFolderName, showBatchMoveModal, showStreamDialog]);

  const showTimedNotice = useCallback((msg: string, ms = 4000) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setScanNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setScanNotice(null);
      noticeTimerRef.current = null;
    }, ms);
  }, []);

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch, theme: 'dark' }));
  };

  const handleSelectTab = (tab: ActiveTab) => {
    tabHistoryRef.current = pushTabHistory(tabHistoryRef.current, tab);
    setActiveTab(tab);
    setSelectedFolder(null);
    setSelectedMusicFolder(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const enrichAudioMetadataInBackground = useCallback(
    async (
      items: MediaItem[],
      fileById: Map<string, File>,
      folderCovers?: Map<string, File>
    ) => {
      const audioTargets = items.filter(
        (item) => item.kind === 'audio' && fileById.has(item.id)
      );
      if (audioTargets.length === 0) return;

      const compressedFolderCovers = new Map<string, Blob>();
      if (folderCovers && folderCovers.size > 0) {
        for (const [folderKey, coverFile] of folderCovers.entries()) {
          try {
            const compressed = await compressArtworkBlob(coverFile);
            compressedFolderCovers.set(folderKey, compressed);
          } catch {
            compressedFolderCovers.set(folderKey, coverFile);
          }
        }
      }

      const BATCH_SIZE = 4;
      for (let i = 0; i < audioTargets.length; i += BATCH_SIZE) {
        const batch = audioTargets.slice(i, i + BATCH_SIZE);
        const blobsToSave: Array<{ id: string; blob: Blob }> = [];
        const patches = new Map<
          string,
          {
            title: string;
            artist?: string;
            album?: string;
            durationSec?: number;
            thumbnailUrl?: string;
          }
        >();

        await Promise.all(
          batch.map(async (item) => {
            const file = fileById.get(item.id);
            if (!file) return;
            try {
              const meta = await extractAudioMetadataFromFile(file, item.folder);
              let durationSec = meta.durationSec;
              if (!durationSec && file.size <= 150 * 1024 * 1024) {
                durationSec = await probeAudioDurationSec(file);
              }
              const artBlob =
                meta.artworkBlob ?? compressedFolderCovers.get(item.folder);
              let thumbnailUrl: string | undefined;
              if (artBlob) {
                blobsToSave.push({ id: getThumbnailBlobKey(item.id), blob: artBlob });
                thumbnailUrl = URL.createObjectURL(artBlob);
              } else {
                thumbnailUrl = buildGeneratedTrackArtworkDataUrl(
                  meta.title,
                  meta.artist,
                  item.id
                );
              }
              patches.set(item.id, {
                title: meta.title,
                artist: meta.artist,
                album: meta.album,
                durationSec,
                thumbnailUrl,
              });
            } catch {
              // Keep filename-derived fallback metadata
            }
          })
        );

        if (blobsToSave.length > 0) {
          void saveMediaBlobs(blobsToSave);
        }

        if (patches.size > 0) {
          setMediaList((prev) =>
            prev.map((m) => {
              const patch = patches.get(m.id);
              if (!patch) return m;
              if (
                m.thumbnailUrl?.startsWith('blob:') &&
                patch.thumbnailUrl &&
                patch.thumbnailUrl !== m.thumbnailUrl
              ) {
                URL.revokeObjectURL(m.thumbnailUrl);
              }
              return {
                ...m,
                title: patch.title || m.title,
                ...(patch.artist ? { artist: patch.artist } : {}),
                ...(patch.album ? { album: patch.album } : {}),
                ...(patch.durationSec && patch.durationSec > 0
                  ? { durationSec: patch.durationSec }
                  : {}),
                ...(patch.thumbnailUrl ? { thumbnailUrl: patch.thumbnailUrl } : {}),
              };
            })
          );

          const activeId = activePlayerIdRef.current;
          if (activeId && patches.has(activeId)) {
            const activePatch = patches.get(activeId)!;
            setActivePlayerFallback((prevFallback) => {
              if (!prevFallback || prevFallback.id !== activeId) return prevFallback;
              return {
                ...prevFallback,
                title: activePatch.title || prevFallback.title,
                ...(activePatch.artist ? { artist: activePatch.artist } : {}),
                ...(activePatch.album ? { album: activePatch.album } : {}),
                ...(activePatch.durationSec && activePatch.durationSec > 0
                  ? { durationSec: activePatch.durationSec }
                  : {}),
                ...(activePatch.thumbnailUrl ? { thumbnailUrl: activePatch.thumbnailUrl } : {}),
              };
            });
          }
        }

        if (i + BATCH_SIZE < audioTargets.length) {
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }
    },
    []
  );

  const mergeScannedEntries = async (
    entries: ScannedFileEntry[],
    rootName: string,
    switchToFolders = true
  ) => {
    const existingKeys = new Set(
      mediaListRef.current.map((m) => `${m.folder}/${m.filename}`)
    );
    const { items: rawNewItems, fileById, matchedFilesByKey } = buildScannedMediaWithFiles(
      entries,
      existingKeys
    );

    if (rawNewItems.length === 0 && matchedFilesByKey.size === 0) {
      showTimedNotice(`Scanned "${rootName}" — no supported video or audio files found.`);
      return;
    }

    const newItems =
      rawNewItems.length > 0
        ? await attachSidecarSubtitlesFromEntries(rawNewItems, entries)
        : [];
    const folderCovers = extractFolderCoverFiles(entries);

    setConnectedFolderName(rootName);
    setDetectedFileCount(newItems.length + matchedFilesByKey.size);

    const existingNeedingEnrich: MediaItem[] = [];
    const existingFileMap = new Map<string, File>(fileById);

    setMediaList((prev) => {
      const prevKeys = new Set(prev.map((m) => `${m.folder}/${m.filename}`));
      // Guard against concurrent state updates creating duplicates
      const uniqueNew = newItems.filter((item) => {
        const key = `${item.folder}/${item.filename}`;
        if (prevKeys.has(key)) {
          if (item.sourceUrl?.startsWith('blob:')) URL.revokeObjectURL(item.sourceUrl);
          return false;
        }
        return true;
      });

      const refreshedPrev = prev.map((item) => {
        const matchedFile = matchedFilesByKey.get(`${item.folder}/${item.filename}`);
        if (!matchedFile) return item;
        if (
          item.kind === 'audio' &&
          (!item.artist || !item.thumbnailUrl || item.thumbnailUrl.startsWith('data:image/svg+xml'))
        ) {
          existingNeedingEnrich.push(item);
          existingFileMap.set(item.id, matchedFile);
        }
        if (item.sourceUrl) return item;
        return {
          ...item,
          sourceUrl: URL.createObjectURL(matchedFile),
          sizeBytes: matchedFile.size,
        };
      });

      return [...uniqueNew, ...refreshedPrev];
    });

    if (newItems.length > 0 || existingNeedingEnrich.length > 0) {
      void enrichAudioMetadataInBackground(
        [...newItems, ...existingNeedingEnrich],
        existingFileMap,
        folderCovers
      );
    }

    if (switchToFolders) {
      tabHistoryRef.current = ['folders'];
      setActiveTab('folders');
      setSelectedFolder(null);
    }
    const totalDetected = newItems.length + matchedFilesByKey.size;
    const folderCount = new Set([
      ...newItems.map((i) => i.folder),
      ...mediaListRef.current
        .filter((m) => matchedFilesByKey.has(`${m.folder}/${m.filename}`))
        .map((m) => m.folder),
    ]).size;
    showTimedNotice(
      `Auto-detected ${totalDetected} files across ${Math.max(1, folderCount)} folders in "${rootName}".`,
      5000
    );
  };

  const androidSyncedOnceRef = useRef(false);

  const syncAndroidDeviceMedia = useCallback(
    async (showNoticeOnComplete = false, switchToFolders = false) => {
      if (!isAndroidWebView()) return false;
      setIsScanning(true);
      try {
        const res = await scanAndroidDeviceMedia();
        setAndroidStorageGranted(res.hasPermission);
        if (!res.ok || !res.hasPermission) {
          return false;
        }
        androidSyncedOnceRef.current = true;
        setConnectedFolderName('Device Storage');
        setDetectedFileCount(res.items.length);

        setMediaList((prev) => {
          const prevById = new Map(prev.map((m) => [m.id, m]));
          const preservedManual = prev.filter(
            (m) =>
              !DEMO_MEDIA_IDS.has(m.id) &&
              !m.id.startsWith('android_vid_') &&
              !m.id.startsWith('android_aud_')
          );
          const mergedScanned = res.items.map((scanned) => {
            const existing = prevById.get(scanned.id);
            if (!existing) return scanned;
            return {
              ...scanned,
              title: existing.title || scanned.title,
              folder: existing.folder || scanned.folder,
              resumeSec: existing.resumeSec ?? scanned.resumeSec,
              isPrivate: existing.isPrivate,
              isFavorite: existing.isFavorite,
              bookmarks: existing.bookmarks,
              lastPlayedAt: existing.lastPlayedAt,
            };
          });
          return [...mergedScanned, ...preservedManual];
        });

        if (switchToFolders) {
          tabHistoryRef.current = ['folders'];
          setActiveTab('folders');
          setSelectedFolder(null);
        }
        if (showNoticeOnComplete) {
          const folderCount = new Set(res.items.map((i) => i.folder)).size;
          showTimedNotice(
            res.items.length > 0
              ? `Found ${res.items.length} device media files across ${Math.max(1, folderCount)} folders.`
              : 'Device scanned — no local video or audio files found on storage.',
            4500
          );
        }
        return true;
      } finally {
        setIsScanning(false);
      }
    },
    [showTimedNotice]
  );

  useEffect(() => {
    if (!isAndroidWebView()) return;
    window.__mxOnStoragePermissionResult = (granted: boolean) => {
      setAndroidStorageGranted(granted);
      if (granted) {
        void syncAndroidDeviceMedia(true, false);
      } else {
        showTimedNotice('Allow storage permission to view local device videos and music.', 4500);
      }
    };
    if (hasAndroidStoragePermission()) {
      setAndroidStorageGranted(true);
      void syncAndroidDeviceMedia(false, false);
    }
    return () => {
      delete window.__mxOnStoragePermissionResult;
    };
  }, [syncAndroidDeviceMedia, showTimedNotice]);

  useEffect(() => {
    if (!isAndroidWebView()) return;
    if ((activeTab === 'folders' || activeTab === 'music') && !androidSyncedOnceRef.current) {
      if (hasAndroidStoragePermission()) {
        void syncAndroidDeviceMedia(false, false);
      }
    }
  }, [activeTab, syncAndroidDeviceMedia]);

  const handleScanStorageFolder = async () => {
    if (isAndroidWebView()) {
      if (hasAndroidStoragePermission()) {
        await syncAndroidDeviceMedia(true, activeTab !== 'music');
      } else {
        showTimedNotice('Please allow storage permission to scan device folders & music.', 3500);
        requestAndroidStoragePermission();
      }
      return;
    }

    const picker = (
      window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: 'read' }) => Promise<PermissionDirectoryHandle>;
      }
    ).showDirectoryPicker;

    if (typeof picker === 'function') {
      try {
        setIsScanning(true);
        const dirHandle = await picker({ mode: 'read' });
        setSavedDirHandle(dirHandle);
        await saveDirectoryHandle(dirHandle);
        const entries = await scanDirectoryHandleRecursive(dirHandle);
        await mergeScannedEntries(entries, dirHandle.name, true);
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return;
      } finally {
        setIsScanning(false);
      }
    }
    folderInputRef.current?.click();
  };

  const handleRescanSavedStorage = async () => {
    if (isAndroidWebView()) {
      await handleScanStorageFolder();
      return;
    }
    if (!savedDirHandle) {
      await handleScanStorageFolder();
      return;
    }
    try {
      setIsScanning(true);
      let perm = await savedDirHandle.queryPermission?.({ mode: 'read' });
      if (perm !== 'granted') {
        perm = await savedDirHandle.requestPermission?.({ mode: 'read' });
      }
      if (perm === 'granted') {
        const entries = await scanDirectoryHandleRecursive(savedDirHandle);
        await mergeScannedEntries(entries, savedDirHandle.name, true);
      } else {
        await handleScanStorageFolder();
      }
    } catch {
      await handleScanStorageFolder();
    } finally {
      setIsScanning(false);
    }
  };

  const handleDisconnectStorage = async () => {
    if (isAndroidWebView()) {
      openAndroidAppStorageSettings();
      return;
    }
    await clearSavedDirectoryHandle();
    setSavedDirHandle(null);
    setConnectedFolderName(null);
    setDetectedFileCount(0);
    showTimedNotice('Saved storage connection cleared.');
  };

  const handleFolderInputFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsScanning(true);
    try {
      const entries: ScannedFileEntry[] = [];
      let rootFolder = 'Storage';

      Array.from(files).forEach((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const parts = rel.split('/').filter(Boolean);
        if (parts.length > 0) rootFolder = parts[0];
        const folderName =
          parts.length >= 2 ? parts.slice(0, parts.length - 1).join(' / ') : rootFolder;
        entries.push({ file, folderName });
      });

      await mergeScannedEntries(entries, rootFolder, true);
    } finally {
      setIsScanning(false);
    }
  };

  const addLocalFiles = async (files: FileList | null, targetPrivate = false) => {
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    const entries: ScannedFileEntry[] = fileArray.map((file) => ({
      file,
      folderName: targetPrivate
        ? 'Private Vault'
        : file.type.startsWith('audio/')
          ? 'Local Audio'
          : 'Local Imports',
    }));
    const { items: rawBuilt, fileById } = buildScannedMediaWithFiles(entries);
    const rawAdded = rawBuilt.map((item) => ({
      ...item,
      isPrivate: targetPrivate,
    }));
    const added = await attachSidecarSubtitlesFromEntries(rawAdded, entries);

    if (added.length > 0) {
      // Update library and start playback immediately; persist blobs to IndexedDB in background
      setMediaList((prev) => [...added, ...prev]);
      if (targetPrivate) {
        showTimedNotice(
          `Added ${added.length} file${added.length > 1 ? 's' : ''} directly to Private Vault.`
        );
      } else {
        handlePlayItem(added[0]);
      }

      const blobsToPersist: Array<{ id: string; blob: Blob }> = [];
      for (const item of added) {
        const file = fileById.get(item.id);
        if (file) blobsToPersist.push({ id: item.id, blob: file });
      }
      if (blobsToPersist.length > 0) {
        void saveMediaBlobs(blobsToPersist);
      }
      void enrichAudioMetadataInBackground(added, fileById);
    }
  };

  const handleOpenStreamSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = streamUrlInput.trim();
    if (!trimmed) {
      setStreamError('Enter a valid HTTP, HTTPS, or HLS (.m3u8) stream URL.');
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        setStreamError('Only http:// or https:// stream URLs are supported in browser playback.');
        return;
      }
      const title = parsed.pathname.split('/').filter(Boolean).pop() || 'Network Stream';
      const isHls = trimmed.toLowerCase().includes('.m3u8');
      const streamItem: MediaItem = {
        id: `stream-${Date.now()}`,
        title,
        filename: title,
        folder: 'Network Streams',
        kind: 'video',
        durationSec: 180,
        resumeSec: 0,
        sizeBytes: 0,
        resolution: 'Network Stream',
        codec: isHls ? 'HLS' : 'HTTP',
        dateAdded: new Date().toISOString().slice(0, 10),
        sourceUrl: isHls ? trimmed : `/api/proxy-stream?url=${encodeURIComponent(trimmed)}`,
        isNew: true,
        isPrivate: false,
        audioTracks: ['Stream Audio'],
        defaultSubtitles: [],
      };
      setMediaList((prev) => [streamItem, ...prev]);
      setStreamError(null);
      setStreamUrlInput('');
      setShowStreamDialog(false);
      handlePlayItem(streamItem);
    } catch {
      setStreamError('Please enter a valid URL (e.g. https://example.com/video.mp4).');
    }
  };

  // File, Favorite, Bookmark, Playlist, Queue & Folder Handlers
  const handleRenameFile = (itemId: string, newTitle: string) => {
    setMediaList((prev) => renameMediaItem(prev, itemId, newTitle));
    showTimedNotice(`Renamed to "${newTitle.trim()}".`);
  };

  const handleMoveFileFolder = (itemId: string, newFolder: string) => {
    setMediaList((prev) => moveMediaItemsToFolder(prev, [itemId], newFolder));
    showTimedNotice(`Moved to "${newFolder.trim()}".`);
  };

  const handleDeleteFiles = useCallback(
    (ids: string[]) => {
      const idSet = new Set(ids);
      mediaListRef.current.forEach((item) => {
        if (idSet.has(item.id) && item.sourceUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(item.sourceUrl);
        }
      });
      void deleteMediaBlobs(ids);
      setMediaList((prev) => deleteMediaItems(prev, idSet));
      setQueueIds((prev) => prev.filter((id) => !idSet.has(id)));
      setActivePlayerId((prevId) => {
        if (prevId && idSet.has(prevId)) {
          setActivePlayerFallback(null);
          setPlayerMinimized(false);
          return null;
        }
        return prevId;
      });
      setLastPlayedVideoId((prev) => (prev && idSet.has(prev) ? null : prev));
      setLastPlayedAudioId((prev) => (prev && idSet.has(prev) ? null : prev));
      setSelectedIds(new Set());
      setSelectionMode(false);
      showTimedNotice(`Deleted ${ids.length} ${ids.length === 1 ? 'file' : 'files'}.`);
    },
    [showTimedNotice]
  );

  const handleDeleteSingleItem = useCallback(
    (id: string) => handleDeleteFiles([id]),
    [handleDeleteFiles]
  );

  const handleToggleVault = useCallback(
    (target: MediaItem) => {
      const nextPrivate = !target.isPrivate;
      setMediaList((prev) => setVaultStateForItems(prev, [target.id], nextPrivate));
      showTimedNotice(
        nextPrivate
          ? `Moved "${target.title}" to Private Vault.`
          : `Unhid "${target.title}" back to library.`
      );
    },
    [showTimedNotice]
  );

  const handleToggleFavoriteById = useCallback((itemId: string) => {
    setMediaList((prev) => toggleFavoriteItem(prev, itemId));
  }, []);

  const handleToggleFavoriteItem = useCallback(
    (target: MediaItem) => handleToggleFavoriteById(target.id),
    [handleToggleFavoriteById]
  );

  const handleShowInfoItem = useCallback((target: MediaItem) => {
    setMediaInfoItemId(target.id);
  }, []);

  const handleAddBookmark = (itemId: string, timeSec: number, label: string) => {
    setMediaList((prev) => addBookmarkToItem(prev, itemId, timeSec, label));
  };

  const handleRemoveBookmark = (itemId: string, bookmarkId: string) => {
    setMediaList((prev) => removeBookmarkFromItem(prev, itemId, bookmarkId));
  };

  const handleCreatePlaylist = (name: string) => {
    const next = createPlaylist(playlists, name);
    setPlaylists(next);
    if (next[0]) {
      setLibraryFilter(next[0].id);
      showTimedNotice(`Created playlist "${next[0].name}".`);
    }
  };

  const handleDeletePlaylist = (playlistId: string) => {
    setPlaylists((prev) => deletePlaylist(prev, playlistId));
    if (libraryFilter === playlistId) {
      setLibraryFilter('all');
    }
    showTimedNotice('Playlist deleted.');
  };

  const handleTogglePlaylistItem = (playlistId: string, itemId: string) => {
    setPlaylists((prev) => toggleItemInPlaylist(prev, playlistId, itemId));
  };

  const handleEnqueueNext = useCallback(
    (item: MediaItem) => {
      setQueueIds((prev) => enqueueNextItem(prev, item.id, activePlayerId ?? undefined));
      if (shuffleEnabledRef.current) {
        setShuffledQueueIds((prev) =>
          enqueueNextItem(prev, item.id, activePlayerId ?? undefined)
        );
      }
      showTimedNotice(`Added "${item.title}" to Up Next queue.`);
    },
    [activePlayerId, showTimedNotice]
  );

  const handleRemoveFromQueue = useCallback((itemId: string) => {
    setQueueIds((prev) => removeFromQueue(prev, itemId));
    setShuffledQueueIds((prev) => removeFromQueue(prev, itemId));
  }, []);

  const handleMoveQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    if (shuffleEnabledRef.current) {
      setShuffledQueueIds((prev) => reorderQueueItems(prev, fromIndex, toIndex));
    } else {
      setQueueIds((prev) => reorderQueueItems(prev, fromIndex, toIndex));
    }
  }, []);

  const handleToggleFavoriteLiveChannel = useCallback((channelId: string) => {
    setFavoriteLiveChannelIds((prev) => toggleStringInList(prev, channelId));
  }, []);

  const clearFolderLongPress = () => {
    if (folderLongPressTimerRef.current !== null) {
      window.clearTimeout(folderLongPressTimerRef.current);
      folderLongPressTimerRef.current = null;
    }
    folderLongPressOriginRef.current = null;
  };

  const startFolderLongPress = (folderName: string, e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('[data-menu-trigger="true"]')) return;
    folderDidLongPressRef.current = false;
    folderLongPressOriginRef.current = { x: e.clientX, y: e.clientY };
    clearFolderLongPress();
    folderLongPressTimerRef.current = window.setTimeout(() => {
      folderDidLongPressRef.current = true;
      folderLongPressTimerRef.current = null;
      setEditingFolderName(folderName);
      setFolderRenameInput(folderName);
      setConfirmFolderDelete(false);
    }, 480);
  };

  const moveFolderLongPress = (e: React.PointerEvent<HTMLElement>) => {
    const origin = folderLongPressOriginRef.current;
    if (!origin) return;
    if (Math.abs(e.clientX - origin.x) > 8 || Math.abs(e.clientY - origin.y) > 8) {
      clearFolderLongPress();
    }
  };

  const hiddenAudioIdsRef = useRef(hiddenAudioIds);
  hiddenAudioIdsRef.current = hiddenAudioIds;
  const hiddenAudioFoldersRef = useRef(hiddenAudioFolders);
  hiddenAudioFoldersRef.current = hiddenAudioFolders;
  const hideShortAudioRef = useRef(hideShortAudio);
  hideShortAudioRef.current = hideShortAudio;

  const handleToggleHideAudio = useCallback(
    (target: MediaItem) => {
      const idSet = new Set(hiddenAudioIdsRef.current);
      const folderSet = new Set(hiddenAudioFoldersRef.current);
      const hideShort = hideShortAudioRef.current;
      const currentlyHidden = isAudioItemHidden(target, idSet, folderSet, hideShort);
      if (currentlyHidden) {
        if (idSet.has(target.id)) {
          setHiddenAudioIds((prev) => toggleStringInList(prev, target.id));
        }
        if (folderSet.has(target.folder)) {
          setHiddenAudioFolders((prev) => prev.filter((f) => f !== target.folder));
        }
        if (hideShort && isUnwantedAudioClip(target)) {
          setHideShortAudio(false);
        }
        showTimedNotice(`Restored "${target.title}" to Music library.`);
      } else {
        setHiddenAudioIds((prev) => toggleStringInList(prev, target.id));
        showTimedNotice(`Hidden "${target.title}" from Music.`);
      }
    },
    [showTimedNotice]
  );

  const handleToggleHideMusicFolder = (folderName: string) => {
    const willHide = !hiddenAudioFolders.includes(folderName);
    setHiddenAudioFolders((prev) => toggleStringInList(prev, folderName));
    if (willHide && selectedMusicFolder === folderName) {
      setSelectedMusicFolder(null);
    }
    showTimedNotice(
      willHide
        ? `Hidden folder "${folderName}" from Music.`
        : `Restored folder "${folderName}" to Music.`
    );
  };

  const handleRestoreAllHiddenMusic = () => {
    setHiddenAudioIds([]);
    setHiddenAudioFolders([]);
    setHideShortAudio(false);
    setShowHiddenMusic(false);
    showTimedNotice('All hidden music tracks and folders restored.');
  };

  const handleAddLibraryItemsToVault = (ids: string[]) => {
    if (ids.length === 0) return;
    setMediaList((prev) => setVaultStateForItems(prev, ids, true));
    showTimedNotice(`Locked ${ids.length} ${ids.length === 1 ? 'file' : 'files'} in Private Vault.`);
  };

  const handleToggleSelectItem = useCallback((target: MediaItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(target.id)) next.delete(target.id);
      else next.add(target.id);
      return next;
    });
  }, []);

  const handleBatchVaultToggle = (moveToVault: boolean) => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    setMediaList((prev) => setVaultStateForItems(prev, selectedIds, moveToVault));
    setSelectedIds(new Set());
    setSelectionMode(false);
    showTimedNotice(
      moveToVault ? `Moved ${count} files to Private Vault.` : `Unhid ${count} files from Vault.`
    );
  };

  const handleBatchRename = () => {
    if (selectedIds.size !== 1) return;
    const targetId = Array.from(selectedIds)[0];
    const target = mediaList.find((m) => m.id === targetId);
    if (target) {
      setEditingItem(target);
      setSelectionMode(false);
      setSelectedIds(new Set());
    }
  };

  const handleBatchMoveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetFolder = batchFolderInput.trim();
    if (!targetFolder || selectedIds.size === 0) return;
    setMediaList((prev) => moveMediaItemsToFolder(prev, selectedIds, targetFolder));
    showTimedNotice(`Moved ${selectedIds.size} files to "${targetFolder}".`);
    setShowBatchMoveModal(false);
    setBatchFolderInput('');
    setSelectedIds(new Set());
    setSelectionMode(false);
  };

  const handleFolderRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFolderName) return;
    const nextName = folderRenameInput.trim();
    if (!nextName) return;
    setMediaList((prev) => renameFolderGroup(prev, editingFolderName, nextName));
    if (selectedFolder === editingFolderName) setSelectedFolder(nextName);
    if (selectedMusicFolder === editingFolderName) setSelectedMusicFolder(nextName);
    showTimedNotice(`Renamed folder to "${nextName}".`);
    setEditingFolderName(null);
    setConfirmFolderDelete(false);
  };

  const handleFolderDeleteConfirm = () => {
    if (!editingFolderName) return;
    const { remaining, removedIds } = deleteFolderGroup(mediaList, editingFolderName);
    removedIds.forEach((id) => {
      const found = mediaList.find((m) => m.id === id);
      if (found?.sourceUrl?.startsWith('blob:')) URL.revokeObjectURL(found.sourceUrl);
    });
    void deleteMediaBlobs(removedIds);
    setMediaList(remaining);
    if (selectedFolder === editingFolderName) setSelectedFolder(null);
    if (selectedMusicFolder === editingFolderName) setSelectedMusicFolder(null);
    showTimedNotice(`Deleted folder "${editingFolderName}" (${removedIds.length} files).`);
    setEditingFolderName(null);
    setConfirmFolderDelete(false);
  };

  const queueIdsRef = useRef(queueIds);
  queueIdsRef.current = queueIds;

  const handleToggleShuffle = useCallback(() => {
    setShuffleEnabled((prev) => {
      const next = !prev;
      if (next) {
        setShuffledQueueIds(
          buildShuffledQueueOrder(queueIdsRef.current, activePlayerIdRef.current)
        );
      }
      return next;
    });
  }, []);

  const handlePlayItem = useCallback(
    (
      item: MediaItem,
      overrideStartSec?: number,
      contextItems?: MediaItem[],
      preserveShuffleDeck = false
    ) => {
      const playedAt = Date.now();
      if (item.kind !== 'audio' && isAndroidWebView()) {
        sendAndroidNativeAudioControl('stop');
      }
      const resolvedItem: MediaItem = {
        ...item,
        lastPlayedAt: playedAt,
        ...(typeof overrideStartSec === 'number' ? { resumeSec: overrideStartSec } : {}),
      };
      setMediaList((prev) =>
        prev.map((m) =>
          m.id === item.id
            ? {
                ...m,
                lastPlayedAt: playedAt,
                ...(typeof overrideStartSec === 'number' ? { resumeSec: overrideStartSec } : {}),
              }
            : m
        )
      );
      if (!item.isPrivate) {
        if (item.kind === 'audio') {
          setLastPlayedAudioId(item.id);
        } else {
          setLastPlayedVideoId(item.id);
        }
      }

      let resolvedNextQueue: string[] | null = null;
      if (contextItems && contextItems.length > 0) {
        const nextQueue = contextItems.map((m) => m.id);
        resolvedNextQueue = nextQueue.includes(item.id) ? nextQueue : [item.id, ...nextQueue];
      } else if (!queueIdsRef.current.includes(item.id) || queueIdsRef.current.length <= 1) {
        const folderSiblings = mediaListRef.current
          .filter((m) => !m.isPrivate && m.kind === item.kind && m.folder === item.folder)
          .map((m) => m.id);
        if (folderSiblings.length > 1) {
          resolvedNextQueue = folderSiblings.includes(item.id)
            ? folderSiblings
            : [item.id, ...folderSiblings];
        } else {
          const allKindSiblings = mediaListRef.current
            .filter((m) => !m.isPrivate && m.kind === item.kind)
            .map((m) => m.id);
          if (allKindSiblings.length > 0) {
            resolvedNextQueue = allKindSiblings.includes(item.id)
              ? allKindSiblings
              : [item.id, ...allKindSiblings];
          } else {
            resolvedNextQueue = [item.id];
          }
        }
      }

      if (resolvedNextQueue) {
        setQueueIds(resolvedNextQueue);
        if (shuffleEnabledRef.current) {
          setShuffledQueueIds(buildShuffledQueueOrder(resolvedNextQueue, item.id));
        }
      } else if (shuffleEnabledRef.current && !preserveShuffleDeck) {
        setShuffledQueueIds(buildShuffledQueueOrder(queueIdsRef.current, item.id));
      }

      setPlayHistoryIds([]);

      if (
        isAndroidWebView() &&
        resolvedItem.kind === 'video' &&
        settings.movieNativePlayerDefault === true
      ) {
        clearAndroidMediaPlayback();
        const launched = openInNativeAndroidPlayer(resolvedItem, {
          backgroundPlay: videoBgPlay,
        });
        if (launched) {
          setActivePlayerId(null);
          setActivePlayerFallback(null);
          setPlayerMinimized(false);
          return;
        }
      }

      setActivePlayerId(item.id);
      setActivePlayerFallback(resolvedItem);
      setPlayerMinimized(false);
    },
    [settings.movieNativePlayerDefault, videoBgPlay]
  );

  const handlePlayItemFromQueue = useCallback(
    (nextItem: MediaItem) => {
      handlePlayItem(nextItem, nextItem.kind === 'audio' ? 0 : undefined, undefined, true);
    },
    [handlePlayItem]
  );

  const handlePlayLiveChannel = useCallback(
    (channel: LiveTvChannel, channelList: LiveTvChannel[]) => {
      if (isAndroidWebView()) {
        sendAndroidNativeAudioControl('stop');
      }
      const convertedList = (channelList.length > 0 ? channelList : [channel]).map(channelToMediaItem);
      const selected =
        convertedList.find((entry) => entry.id === channel.id) ?? channelToMediaItem(channel);
      setLiveTvSessionItems(convertedList);
      setRecentLiveChannelIds((prev) => [channel.id, ...prev.filter((id) => id !== channel.id)].slice(0, 12));
      const liveQueueIds = convertedList.map((entry) => entry.id);
      setQueueIds(liveQueueIds);
      if (shuffleEnabledRef.current) {
        setShuffledQueueIds(buildShuffledQueueOrder(liveQueueIds, selected.id));
      }
      setPlayHistoryIds([]);

      if (
        isAndroidWebView() &&
        settings.movieNativePlayerDefault === true
      ) {
        clearAndroidMediaPlayback();
        const launched = openInNativeAndroidPlayer(selected, {
          backgroundPlay: videoBgPlay,
        });
        if (launched) {
          setActivePlayerId(null);
          setActivePlayerFallback(null);
          setPlayerMinimized(false);
          return;
        }
      }

      setActivePlayerId(selected.id);
      setActivePlayerFallback(selected);
      setPlayerMinimized(false);
    },
    [settings.movieNativePlayerDefault, videoBgPlay]
  );

  const handlePlayMovieOtt = useCallback(
    (
      mediaItem: MediaItem,
      movieMeta: MovieCatalogItem,
      torrentSession?: MovieTorrentPlaybackSession
    ) => {
      activeMovieMetaRef.current = movieMeta;
      lastNativeMovieMetaRef.current = { meta: movieMeta, startOffsetSec: 0 };
      const initialIdx = torrentSession?.defaultAudioIdx ?? 0;
      const candidates = torrentSession?.candidateStreams ?? [];
      const initialCandIdx = torrentSession?.activeCandidateIndex ?? 0;
      activeMovieStreamContextRef.current = {
        infoHash: torrentSession?.infoHash,
        fileIdx: torrentSession?.fileIdx,
        startOffsetSec: 0,
        activeAudioIdx: initialIdx,
        audioTrackOptions: torrentSession?.audioTrackOptions,
        qualityLabel: torrentSession?.activeQualityLabel || mediaItem.resolution,
      };
      triedMovieCandidateIndicesRef.current = new Set([initialCandIdx]);
      switchingMovieSourceRef.current = false;
      setIsSwitchingMovieSource(false);
      setActiveMovieCandidates(candidates);
      setActiveMovieCandidateIdx(initialCandIdx);
      setActiveMovieTorrentHash(torrentSession?.infoHash ?? null);
      setActiveMovieAudioIdx(initialIdx);
      setQueueIds([mediaItem.id]);
      setPlayHistoryIds([]);

      if (
        isAndroidWebView() &&
        settings.movieNativePlayerDefault === true
      ) {
        clearAndroidMediaPlayback();
        const launched = openInNativeAndroidPlayer(mediaItem, {
          audioTrackIndex: initialIdx,
          backgroundPlay: videoBgPlay,
        });
        if (launched) {
          setActivePlayerId(null);
          setActivePlayerFallback(null);
          setPlayerMinimized(false);
          return;
        }
      }

      if (isAndroidWebView()) {
        sendAndroidNativeAudioControl('stop');
      }
      setActivePlayerId(mediaItem.id);
      setActivePlayerFallback(mediaItem);
      setPlayerMinimized(false);
    },
    [settings.movieNativePlayerDefault, videoBgPlay]
  );

  const handleSwitchMovieSource = useCallback(async (autoFailover = false): Promise<boolean> => {
    const candidates = activeMovieCandidatesRef.current;
    if (candidates.length <= 1 || switchingMovieSourceRef.current) return false;

    const currentIdx = activeMovieCandidateIdxRef.current;
    const tried = autoFailover ? triedMovieCandidateIndicesRef.current : new Set<number>([currentIdx]);
    let nextIdx = resolveNextMovieCandidateIndex(currentIdx, candidates.length, tried);
    if (nextIdx === null) return false;

    switchingMovieSourceRef.current = true;
    setIsSwitchingMovieSource(true);
    try {
      const localTried = new Set<number>(tried);
      while (nextIdx !== null) {
        localTried.add(nextIdx);
        triedMovieCandidateIndicesRef.current.add(nextIdx);
        const candidate = candidates[nextIdx];
        if (!candidate) break;

        let resolvedDirectUrl = candidate.directUrl;
        let resolvedNeedsRemux = Boolean(candidate.needsRemux);

        if (!resolvedDirectUrl && candidate.pendingResolveUrl) {
          try {
            const res = await fetch('/api/movies/resolve-direct', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url: candidate.pendingResolveUrl,
                referer: candidate.referer,
              }),
            });
            const data = (await res.json()) as {
              ok?: boolean;
              streamUrl?: string;
              needsRemux?: boolean;
            };
            if (res.ok && data.ok && data.streamUrl) {
              resolvedDirectUrl = data.streamUrl;
              resolvedNeedsRemux = Boolean(data.needsRemux);
              candidate.directUrl = data.streamUrl;
              candidate.needsRemux = resolvedNeedsRemux;
              candidate.needsResolve = false;
            }
          } catch {
            // Try next candidate
          }
        }

        if (resolvedDirectUrl) {
          const isInternalApi = resolvedDirectUrl.startsWith('/api/');
          const finalDirectUrl = isInternalApi
            ? resolvedNeedsRemux && !resolvedDirectUrl.includes('remux=1')
              ? `${resolvedDirectUrl}${resolvedDirectUrl.includes('?') ? '&' : '?'}remux=1`
              : resolvedDirectUrl
            : candidate.referer || candidate.userAgent
            ? `/api/proxy-stream?url=${encodeURIComponent(resolvedDirectUrl)}${
                candidate.referer ? `&referer=${encodeURIComponent(candidate.referer)}` : ''
              }${candidate.userAgent ? `&ua=${encodeURIComponent(candidate.userAgent)}` : ''}`
            : resolvedDirectUrl;
          activeMovieStreamContextRef.current = {
            infoHash: undefined,
            fileIdx: undefined,
            startOffsetSec: 0,
            activeAudioIdx: 0,
            audioTrackOptions: candidate.audioTrackOptions,
            qualityLabel: candidate.qualityLabel,
          };
          setActiveMovieCandidateIdx(nextIdx);
          setActiveMovieTorrentHash(null);
          setActiveMovieAudioIdx(0);
          setActivePlayerFallback((prev) =>
            prev
              ? {
                  ...prev,
                  sourceUrl: finalDirectUrl,
                  resolution: candidate.qualityLabel,
                  codec: `${candidate.qualityLabel} · ${candidate.audioLabel}`,
                  streamReferer: isInternalApi ? undefined : candidate.referer,
                  streamUserAgent: isInternalApi ? undefined : candidate.userAgent,
                  audioTracks:
                    candidate.audioLanguages.length > 0
                      ? candidate.audioLanguages
                      : [candidate.audioLabel || 'Tamil'],
                  lastPlayedAt: Date.now(),
                }
              : prev
          );
          return true;
        }

        if (candidate.infoHash) {
          try {
            const params = new URLSearchParams({
              infoHash: candidate.infoHash,
              dn: candidate.filename || activeMovieMetaRef.current?.name || candidate.displayTitle,
            });
            if (typeof candidate.fileIdx === 'number' && candidate.fileIdx >= 0) {
              params.set('fileIdx', String(candidate.fileIdx));
            }
            if (candidate.sourcesTrackers.length > 0) {
              params.set('trackers', candidate.sourcesTrackers.slice(0, 16).join(','));
            }
            const prepRes = await fetch(`/api/movies/torrent-prepare?${params.toString()}`);
            const prepData = (await prepRes.json()) as {
              playUrl?: string;
              infoHash?: string;
              fileIdx?: number;
              audioTracks?: MovieAudioTrackInfo[];
              defaultAudioIdx?: number;
            };
            if (prepRes.ok && prepData.playUrl) {
              const nextAudioIdx = prepData.defaultAudioIdx ?? 0;
              activeMovieStreamContextRef.current = {
                infoHash: prepData.infoHash || candidate.infoHash,
                fileIdx:
                  typeof prepData.fileIdx === 'number' ? prepData.fileIdx : candidate.fileIdx,
                startOffsetSec: 0,
                activeAudioIdx: nextAudioIdx,
              };
              const audioLabels =
                prepData.audioTracks && prepData.audioTracks.length > 0
                  ? prepData.audioTracks.map((t) => t.label)
                  : candidate.audioLanguages.length > 0
                  ? candidate.audioLanguages
                  : [candidate.audioLabel || 'Tamil'];
              setActiveMovieCandidateIdx(nextIdx);
              setActiveMovieTorrentHash(prepData.infoHash || candidate.infoHash || null);
              setActiveMovieAudioIdx(nextAudioIdx);
              setActivePlayerFallback((prev) =>
                prev
                  ? {
                      ...prev,
                      sourceUrl: prepData.playUrl!,
                      resolution: candidate.qualityLabel,
                      codec: `${candidate.qualityLabel} P2P · ${candidate.audioLabel}`,
                      audioTracks: audioLabels,
                      lastPlayedAt: Date.now(),
                    }
                  : prev
              );
              return true;
            }
          } catch {
            // Try next candidate
          }
        }

        nextIdx = resolveNextMovieCandidateIndex(nextIdx, candidates.length, localTried);
      }
      return false;
    } finally {
      switchingMovieSourceRef.current = false;
      setIsSwitchingMovieSource(false);
    }
  }, []);

  const handleSwitchMovieAudioTrack = useCallback(
    async (trackIndex: number, label: string, currentSec: number) => {
      const ctx = activeMovieStreamContextRef.current;
      setActiveMovieAudioIdx(trackIndex);
      ctx.activeAudioIdx = trackIndex;

      const selectedOpt = ctx.audioTrackOptions?.[trackIndex];
      if (selectedOpt?.downloadInfoUrl) {
        try {
          const res = await fetch('/api/movies/resolve-direct', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: selectedOpt.downloadInfoUrl,
              quality: ctx.qualityLabel,
            }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            streamUrl?: string;
            needsRemux?: boolean;
          };
          if (res.ok && data.ok && data.streamUrl) {
            const seekTarget = Math.max(0, Math.floor(Number.isFinite(currentSec) ? currentSec : 0));
            const nextUrl =
              data.needsRemux && !data.streamUrl.includes('remux=1')
                ? `${data.streamUrl}${data.streamUrl.includes('?') ? '&' : '?'}remux=1`
                : data.streamUrl;
            setActivePlayerFallback((prev) =>
              prev
                ? {
                    ...prev,
                    sourceUrl: nextUrl,
                    codec: `${ctx.qualityLabel || prev.resolution || 'HD'} Direct · ${label}`,
                    forceResumeSec: seekTarget > 0 ? seekTarget : undefined,
                    resumeSec: seekTarget,
                    lastPlayedAt: Date.now(),
                  }
                : prev
            );
          }
        } catch {
          // Keep current stream if target language fails to resolve
        }
        return;
      }

      if (!ctx.infoHash) return;

      const seekTarget = Math.max(0, Math.floor(ctx.startOffsetSec + (Number.isFinite(currentSec) ? currentSec : 0)));
      ctx.startOffsetSec = seekTarget;
      const fileIdxParam = ctx.fileIdx !== undefined ? `&fileIdx=${ctx.fileIdx}` : '';
      const nextUrl = `/api/movies/torrent-remux/${ctx.infoHash}?audioIdx=${trackIndex}${fileIdxParam}${
        seekTarget > 0 ? `&startSec=${seekTarget}` : ''
      }`;
      setActivePlayerFallback((prev) =>
        prev
          ? {
              ...prev,
              sourceUrl: nextUrl,
              forceResumeSec: undefined,
              resumeSec: 0,
              lastPlayedAt: Date.now(),
            }
          : prev
      );
    },
    []
  );

  const handleSwitchTrack = (
    direction: 'next' | 'prev',
    isAutoAdvance: boolean,
    currentSec: number
  ) => {
    if (!activePlayerId) return;
    const prevId = activePlayerId;
    const prevIsLive = Boolean(activePlayerItem?.isLiveStream);
    if (!prevIsLive) {
      setMediaList((prev) =>
        prev.map((m) => (m.id === prevId ? { ...m, resumeSec: currentSec } : m))
      );
    }

    const activeQueue =
      queueIds.length > 0
        ? queueIds
        : allMediaForPlayer
            .filter(
              (m) =>
                !m.isPrivate &&
                activePlayerItem &&
                m.kind === activePlayerItem.kind &&
                m.folder === activePlayerItem.folder
            )
            .map((m) => m.id);

    const activeShuffleDeck = shuffleEnabled
      ? shuffledQueueIds.length > 0
        ? syncShuffledQueueOrder(shuffledQueueIds, activeQueue, prevId)
        : buildShuffledQueueOrder(activeQueue, prevId)
      : undefined;

    let targetId: string | null = null;
    if (direction === 'prev' && shuffleEnabled && playHistoryIds.length > 0) {
      const historyCopy = [...playHistoryIds];
      while (historyCopy.length > 0) {
        const candidate = historyCopy.pop()!;
        if (allMediaForPlayer.some((m) => m.id === candidate)) {
          targetId = candidate;
          break;
        }
      }
      setPlayHistoryIds(historyCopy);
    }

    if (!targetId) {
      targetId = resolveAdjacentQueueItemId(
        activeQueue,
        prevId,
        direction,
        repeatMode,
        shuffleEnabled,
        {
          isAutoAdvance,
          shuffledOrderIds: activeShuffleDeck,
          playedIds: [...playHistoryIds, prevId],
        }
      );
    }

    if (!targetId) return;

    if (shuffleEnabled && activeShuffleDeck && activeShuffleDeck.length > 1) {
      const deckIdx = activeShuffleDeck.indexOf(prevId);
      const wrappedCycle =
        (direction === 'next' && deckIdx === activeShuffleDeck.length - 1) ||
        (direction === 'prev' && deckIdx === 0 && playHistoryIds.length === 0);
      if (wrappedCycle && targetId !== prevId) {
        setShuffledQueueIds(buildShuffledQueueOrder(activeQueue, targetId));
      } else if (shuffledQueueIds.length === 0) {
        setShuffledQueueIds(activeShuffleDeck);
      }
    }

    if (direction === 'next' && targetId !== prevId) {
      setPlayHistoryIds((prev) => [...prev.slice(-99), prevId]);
    }

    const nextItem = allMediaForPlayer.find((m) => m.id === targetId);
    if (!nextItem) return;

    const playedAt = Date.now();
    if (nextItem.kind !== 'audio' && isAndroidWebView()) {
      sendAndroidNativeAudioControl('stop');
    }
    if (nextItem.isLiveStream) {
      setRecentLiveChannelIds((prev) =>
        [nextItem.id, ...prev.filter((id) => id !== nextItem.id)].slice(0, 12)
      );
    } else {
      // Reset target track's resumeSec in mediaList too, because activePlayerItem reads from allMediaForPlayer first.
      setMediaList((prev) =>
        prev.map((m) =>
          m.id === nextItem.id ? { ...m, resumeSec: 0, lastPlayedAt: playedAt } : m
        )
      );
      if (!nextItem.isPrivate) {
        if (nextItem.kind === 'audio') {
          setLastPlayedAudioId(nextItem.id);
        } else {
          setLastPlayedVideoId(nextItem.id);
        }
      }
    }
    setActivePlayerId(nextItem.id);
    setActivePlayerFallback({ ...nextItem, resumeSec: 0, lastPlayedAt: playedAt });
  };

  const handleSyncNativeTrack = useCallback(
    (trackId: string, positionSec: number, durationSec: number, _isPlaying: boolean) => {
      if (!trackId) return;
      const target = mediaListRef.current.find((m) => m.id === trackId);
      if (!target) return;
      const syncedAt = Date.now();
      const safeDur = Number.isFinite(durationSec) && durationSec > 1 ? Math.round(durationSec) : target.durationSec;
      const safePos = clampResumePosition(positionSec, safeDur);
      setPlayHistoryIds((prev) => {
        const curId = activePlayerId;
        if (!curId || curId === trackId) return prev;
        return [...prev.slice(-99), curId];
      });
      setMediaList((prev) =>
        prev.map((m) =>
          m.id === trackId
            ? { ...m, durationSec: safeDur, resumeSec: safePos, lastPlayedAt: syncedAt }
            : m
        )
      );
      if (!target.isPrivate && target.kind === 'audio') {
        setLastPlayedAudioId(trackId);
      }
      setActivePlayerId(trackId);
      setActivePlayerFallback({
        ...target,
        durationSec: safeDur,
        resumeSec: safePos,
        forceResumeSec: safePos,
        lastPlayedAt: syncedAt,
      });
    },
    [activePlayerId]
  );

  const handlePlayerProgressUpdate = useCallback(
    (itemId: string, currentSec: number, realDurationSec?: number) => {
      if (itemId.startsWith('livetv-')) return;
      if (itemId.startsWith('movie:')) {
        const activeMeta = activeMovieMetaRef.current;
        const nativeMeta = lastNativeMovieMetaRef.current;
        const meta =
          activeMeta && `movie:${activeMeta.id}` === itemId
            ? activeMeta
            : nativeMeta && `movie:${nativeMeta.meta.id}` === itemId
              ? nativeMeta.meta
              : null;
        if (meta) {
          const offsetSec =
            activeMeta && `movie:${activeMeta.id}` === itemId
              ? activeMovieStreamContextRef.current.startOffsetSec || 0
              : nativeMeta?.startOffsetSec || 0;
          saveMoviePlaybackProgress(
            meta,
            offsetSec + currentSec,
            realDurationSec ?? meta.durationSec ?? 0
          );
        }
        return;
      }
      const updatedAt = Date.now();
      setMediaList((prev) =>
        prev.map((item) => {
          if (item.id !== itemId || item.isLiveStream) return item;
          const nextDuration =
            typeof realDurationSec === 'number' &&
            Number.isFinite(realDurationSec) &&
            realDurationSec > 1
              ? Math.round(realDurationSec)
              : item.durationSec;
          const nextResume = clampResumePosition(currentSec, nextDuration);
          if (item.durationSec === nextDuration && Math.abs(item.resumeSec - nextResume) < 0.4) {
            return item;
          }
          return {
            ...item,
            durationSec: nextDuration,
            resumeSec: nextResume,
            lastPlayedAt: updatedAt,
          };
        })
      );
    },
    []
  );

  const handleClosePlayer = (resumeSec: number, realDurationSec?: number) => {
    if (activePlayerId && activePlayerId.startsWith('movie:')) {
      const meta = activeMovieMetaRef.current;
      if (meta && `movie:${meta.id}` === activePlayerId) {
        const offsetSec = activeMovieStreamContextRef.current.startOffsetSec || 0;
        saveMoviePlaybackProgress(
          meta,
          offsetSec + resumeSec,
          realDurationSec ?? meta.durationSec ?? 0
        );
      }
      activeMovieMetaRef.current = null;
      activeMovieStreamContextRef.current = { startOffsetSec: 0, activeAudioIdx: 0 };
      triedMovieCandidateIndicesRef.current = new Set();
      switchingMovieSourceRef.current = false;
      setIsSwitchingMovieSource(false);
      setActiveMovieCandidates([]);
      setActiveMovieCandidateIdx(0);
      setActiveMovieTorrentHash(null);
      setActiveMovieAudioIdx(0);
    } else if (activePlayerId && !activePlayerItem?.isLiveStream) {
      const targetId = activePlayerId;
      const closedAt = Date.now();
      setMediaList((prev) =>
        prev.map((item) => {
          if (item.id !== targetId || item.isLiveStream) return item;
          const nextDuration =
            typeof realDurationSec === 'number' &&
            Number.isFinite(realDurationSec) &&
            realDurationSec > 1
              ? Math.round(realDurationSec)
              : item.durationSec;
          return {
            ...item,
            durationSec: nextDuration,
            resumeSec: clampResumePosition(resumeSec, nextDuration),
            lastPlayedAt: closedAt,
          };
        })
      );
      const closedItem = mediaList.find((m) => m.id === targetId);
      if (closedItem && !closedItem.isPrivate) {
        if (closedItem.kind === 'audio') {
          setLastPlayedAudioId(targetId);
        } else {
          setLastPlayedVideoId(targetId);
        }
      }
    }
    clearAndroidMediaPlayback();
    setActivePlayerId(null);
    setActivePlayerFallback(null);
    setPlayerMinimized(false);
  };

  const handleAppBackRef = useRef<() => 'handled' | 'none'>(() => 'none');
  handleAppBackRef.current = () => {
    if (showAudioStudio) {
      setShowAudioStudio(false);
      return 'handled';
    }
    if (showStreamDialog) {
      setShowStreamDialog(false);
      setStreamError(null);
      return 'handled';
    }
    if (showChangePinModal) {
      setShowChangePinModal(false);
      return 'handled';
    }
    if (showVaultLibraryPicker) {
      setShowVaultLibraryPicker(false);
      return 'handled';
    }
    if (showBatchMoveModal) {
      setShowBatchMoveModal(false);
      return 'handled';
    }
    if (editingFolderName) {
      setEditingFolderName(null);
      setConfirmFolderDelete(false);
      return 'handled';
    }
    if (editingItem) {
      setEditingItem(null);
      return 'handled';
    }
    if (mediaInfoItemId) {
      setMediaInfoItemId(null);
      return 'handled';
    }
    if (activePlayerId && !playerMinimized) {
      if (playerExitHandlerRef.current) {
        playerExitHandlerRef.current();
      } else {
        setPlayerMinimized(true);
      }
      return 'handled';
    }
    if (openFolderMenuKey) {
      setOpenFolderMenuKey(null);
      return 'handled';
    }
    if (dockBackHandlerRef.current?.()) {
      return 'handled';
    }
    if (selectionMode) {
      setSelectionMode(false);
      setSelectedIds(new Set());
      return 'handled';
    }
    if (activeTab === 'movies' && moviesBackHandlerRef.current?.()) {
      return 'handled';
    }
    if (activeTab === 'livetv' && liveTvBackHandlerRef.current?.()) {
      return 'handled';
    }
    if (activeTab === 'folders' && selectedFolder !== null) {
      setSelectedFolder(null);
      return 'handled';
    }
    if (activeTab === 'music' && selectedMusicFolder !== null) {
      setSelectedMusicFolder(null);
      return 'handled';
    }
    if (searchQuery.trim().length > 0) {
      setSearchQuery('');
      return 'handled';
    }
    if ((activeTab === 'folders' || activeTab === 'music') && libraryFilter !== 'all') {
      setLibraryFilter('all');
      return 'handled';
    }
    if (activeTab !== 'folders') {
      const { nextTab, nextHistory } = popTabHistory(tabHistoryRef.current, activeTab);
      tabHistoryRef.current = nextHistory;
      setActiveTab(nextTab);
      setSelectedFolder(null);
      setSelectedMusicFolder(null);
      setSelectionMode(false);
      setSelectedIds(new Set());
      window.scrollTo({ top: 0, behavior: 'auto' });
      return 'handled';
    }
    return 'none';
  };

  const registerMoviesBackHandler = useCallback((handler: (() => boolean) | null) => {
    moviesBackHandlerRef.current = handler;
  }, []);

  const registerLiveTvBackHandler = useCallback((handler: (() => boolean) | null) => {
    liveTvBackHandlerRef.current = handler;
  }, []);

  const registerDockBackHandler = useCallback((handler: (() => boolean) | null) => {
    dockBackHandlerRef.current = handler;
  }, []);

  const hasBrowserBackGuardState =
    activeTab !== 'folders' ||
    selectedFolder !== null ||
    selectedMusicFolder !== null ||
    showAudioStudio ||
    showStreamDialog ||
    showChangePinModal ||
    showVaultLibraryPicker ||
    showBatchMoveModal ||
    editingFolderName !== null ||
    editingItem !== null ||
    mediaInfoItemId !== null ||
    selectionMode ||
    openFolderMenuKey !== null ||
    searchQuery.trim().length > 0 ||
    libraryFilter !== 'all' ||
    (activePlayerId !== null && !playerMinimized);

  const hasBrowserBackGuardRef = useRef(hasBrowserBackGuardState);
  hasBrowserBackGuardRef.current = hasBrowserBackGuardState;

  useEffect(() => {
    window.__mxOnNativePlayerProgress = (id, resumeSec, durationSec) => {
      handlePlayerProgressUpdate(id, resumeSec, durationSec);
      setNativePlayerReturnCount((c) => c + 1);
    };
    window.__mxHandleAndroidBack = () => handleAppBackRef.current();
    return () => {
      delete window.__mxOnNativePlayerProgress;
      delete window.__mxHandleAndroidBack;
    };
  }, [handlePlayerProgressUpdate]);

  // Web browser / PWA Back gesture support without touching Android WebView's OnBackPressedDispatcher
  useEffect(() => {
    if (isAndroidWebView() || typeof window === 'undefined') return;
    if (hasBrowserBackGuardState) {
      const currentState = window.history.state as { mxBackGuard?: boolean } | null;
      if (!currentState?.mxBackGuard) {
        try {
          window.history.pushState({ mxBackGuard: true }, '', window.location.href);
        } catch {
          // Ignore restricted history environments
        }
      }
    }
  }, [hasBrowserBackGuardState]);

  useEffect(() => {
    if (isAndroidWebView() || typeof window === 'undefined') return;
    const onPopState = () => {
      const result = handleAppBackRef.current();
      if (result === 'handled') {
        window.setTimeout(() => {
          if (hasBrowserBackGuardRef.current) {
            const st = window.history.state as { mxBackGuard?: boolean } | null;
            if (!st?.mxBackGuard) {
              try {
                window.history.pushState({ mxBackGuard: true }, '', window.location.href);
              } catch {
                // Ignore
              }
            }
          }
        }, 0);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const queryLower = searchQuery.trim().toLowerCase();

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === libraryFilter) ?? null,
    [playlists, libraryFilter]
  );

  const publicLibraryItems = useMemo(() => {
    return mediaList.filter((item) => !item.isPrivate);
  }, [mediaList]);

  const libraryOverviewStats = useMemo(
    () => computeLibraryOverviewStats(publicLibraryItems),
    [publicLibraryItems]
  );

  const filteredPublicItems = useMemo(() => {
    return publicLibraryItems.filter((item) =>
      matchesSmartLibraryFilter(item, libraryFilter, playlists)
    );
  }, [publicLibraryItems, libraryFilter, playlists]);

  const mediaInfoItem = useMemo(
    () => (mediaInfoItemId ? mediaList.find((m) => m.id === mediaInfoItemId) ?? null : null),
    [mediaInfoItemId, mediaList]
  );

  const handleResetProgress = (itemId: string) => {
    setMediaList((prev) =>
      prev.map((m) => (m.id === itemId ? { ...m, resumeSec: 0 } : m))
    );
  };

  const handleMarkWatched = (itemId: string) => {
    setMediaList((prev) =>
      prev.map((m) =>
        m.id === itemId ? { ...m, resumeSec: Math.max(0, m.durationSec) } : m
      )
    );
  };

  const continueWatchingItems = useMemo(
    () => getContinueWatchingItems(publicLibraryItems, 3),
    [publicLibraryItems]
  );

  const lastResumeVideo = useMemo(
    () => selectLastResumeVideo(publicLibraryItems, lastPlayedVideoId),
    [publicLibraryItems, lastPlayedVideoId]
  );

  const lastResumeAudio = useMemo(
    () => selectLastResumeAudio(publicLibraryItems, lastPlayedAudioId),
    [publicLibraryItems, lastPlayedAudioId]
  );

  const folderGroups = useMemo(() => {
    return groupMediaByFolder(filteredPublicItems).filter(
      (folder) =>
        queryLower === '' ||
        folder.name.toLowerCase().includes(queryLower) ||
        folder.items.some(
          (item) =>
            item.title.toLowerCase().includes(queryLower) ||
            (item.artist?.toLowerCase().includes(queryLower) ?? false) ||
            (item.album?.toLowerCase().includes(queryLower) ?? false)
        )
    );
  }, [filteredPublicItems, queryLower]);

  const existingFolderNames = useMemo(() => {
    return Array.from(new Set(mediaList.map((m) => m.folder))).sort();
  }, [mediaList]);

  const hiddenAudioIdSet = useMemo(() => new Set(hiddenAudioIds), [hiddenAudioIds]);
  const hiddenAudioFolderSet = useMemo(
    () => new Set(hiddenAudioFolders),
    [hiddenAudioFolders]
  );

  const musicFilterResult = useMemo(
    () =>
      filterMusicLibraryItems(
        filteredPublicItems,
        hiddenAudioIdSet,
        hiddenAudioFolderSet,
        hideShortAudio,
        showHiddenMusic
      ),
    [filteredPublicItems, hiddenAudioIdSet, hiddenAudioFolderSet, hideShortAudio, showHiddenMusic]
  );

  const hiddenMusicCount = musicFilterResult.hiddenCount;

  const visibleMusic = useMemo(() => {
    const filtered = musicFilterResult.visible.filter(
      (item) =>
        queryLower === '' ||
        item.title.toLowerCase().includes(queryLower) ||
        (item.artist?.toLowerCase().includes(queryLower) ?? false) ||
        (item.album?.toLowerCase().includes(queryLower) ?? false) ||
        item.folder.toLowerCase().includes(queryLower) ||
        item.codec.toLowerCase().includes(queryLower)
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [musicFilterResult.visible, queryLower, sortField]);

  const musicFolderGroups = useMemo(() => {
    return groupMediaByFolder(visibleMusic);
  }, [visibleMusic]);

  const activeMusicFolderItems = useMemo(() => {
    if (!selectedMusicFolder) return [];
    return visibleMusic.filter((item) => item.folder === selectedMusicFolder);
  }, [visibleMusic, selectedMusicFolder]);

  const vaultItems = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.isPrivate &&
        (queryLower === '' ||
          item.title.toLowerCase().includes(queryLower) ||
          (item.artist?.toLowerCase().includes(queryLower) ?? false) ||
          (item.album?.toLowerCase().includes(queryLower) ?? false) ||
          item.folder.toLowerCase().includes(queryLower) ||
          item.codec.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

  const vaultTotalSizeBytes = useMemo(
    () => vaultItems.reduce((sum, item) => sum + item.sizeBytes, 0),
    [vaultItems]
  );

  const vaultVideoCount = useMemo(
    () => vaultItems.filter((i) => i.kind === 'video').length,
    [vaultItems]
  );
  const vaultAudioCount = useMemo(
    () => vaultItems.filter((i) => i.kind === 'audio').length,
    [vaultItems]
  );

  const activeFolderItems = useMemo(() => {
    if (!selectedFolder) return [];
    return sortMediaItems(
      filteredPublicItems.filter(
        (item) =>
          item.folder === selectedFolder &&
          (queryLower === '' ||
            item.title.toLowerCase().includes(queryLower) ||
            (item.artist?.toLowerCase().includes(queryLower) ?? false) ||
            (item.album?.toLowerCase().includes(queryLower) ?? false))
      ),
      sortField,
      sortField === 'title' ? 'asc' : 'desc'
    );
  }, [filteredPublicItems, selectedFolder, queryLower, sortField]);

  const currentSelectableItems = useMemo(() => {
    if (activeTab === 'folders' && selectedFolder !== null) return activeFolderItems;
    if (activeTab === 'music' && selectedMusicFolder !== null) {
      return activeMusicFolderItems;
    }
    if (activeTab === 'vault' && isVaultUnlocked) return vaultItems;
    return [];
  }, [
    activeTab,
    selectedFolder,
    selectedMusicFolder,
    isVaultUnlocked,
    activeFolderItems,
    activeMusicFolderItems,
    vaultItems,
  ]);

  const canSelectInCurrentView =
    (activeTab === 'folders' && selectedFolder !== null) ||
    (activeTab === 'music' && selectedMusicFolder !== null) ||
    (activeTab === 'vault' && isVaultUnlocked);

  const handleBatchSelectAll = () => {
    setSelectedIds(new Set(currentSelectableItems.map((i) => i.id)));
  };

  const topTitleInfo = useMemo(() => {
    const filterSuffix =
      libraryFilter === 'favorites'
        ? ' · Favorites'
        : libraryFilter === 'videos'
        ? ' · Videos'
        : libraryFilter === 'in-progress'
        ? ' · In Progress'
        : libraryFilter === 'unwatched'
        ? ' · Unwatched'
        : activePlaylist
        ? ` · ${activePlaylist.name}`
        : '';

    switch (activeTab) {
      case 'folders':
        return selectedFolder
          ? { title: selectedFolder, count: `${activeFolderItems.length} files${filterSuffix}` }
          : { title: strings.mediaFoldersTitle, count: `${folderGroups.length} folders${filterSuffix}` };
      case 'music':
        return selectedMusicFolder
          ? { title: selectedMusicFolder, count: `${activeMusicFolderItems.length} tracks` }
          : {
              title: strings.navMusic,
              count: `${musicFolderGroups.length} folders · ${visibleMusic.length} tracks`,
            };
      case 'livetv':
        return {
          title: strings.navLiveTv,
          count: 'Tamil IPTV · GitHub',
        };
      case 'movies':
        return {
          title: strings.navMovies,
          count: 'Tamil OTT · Multi-Source',
        };
      case 'vault':
        return {
          title: 'Private Vault',
          count: isVaultUnlocked ? `${vaultItems.length} hidden` : 'PIN Protected',
        };
      case 'settings':
        return { title: strings.settingsTitle, count: 'Engine & APK' };
      default:
        return { title: 'MX Studio', count: '' };
    }
  }, [
    activeTab,
    selectedFolder,
    selectedMusicFolder,
    activeFolderItems.length,
    activeMusicFolderItems.length,
    folderGroups.length,
    musicFolderGroups.length,
    visibleMusic.length,
    isVaultUnlocked,
    vaultItems.length,
    libraryFilter,
    activePlaylist,
    strings,
  ]);

  const activeFolderItemsRef = useRef(activeFolderItems);
  activeFolderItemsRef.current = activeFolderItems;
  const activeMusicFolderItemsRef = useRef(activeMusicFolderItems);
  activeMusicFolderItemsRef.current = activeMusicFolderItems;
  const vaultItemsRef = useRef(vaultItems);
  vaultItemsRef.current = vaultItems;

  const handlePlayFolderItem = useCallback(
    (target: MediaItem) => handlePlayItem(target, undefined, activeFolderItemsRef.current),
    [handlePlayItem]
  );
  const handlePlayMusicItem = useCallback(
    (target: MediaItem) => handlePlayItem(target, undefined, activeMusicFolderItemsRef.current),
    [handlePlayItem]
  );
  const handlePlayVaultItem = useCallback(
    (target: MediaItem) => handlePlayItem(target, undefined, vaultItemsRef.current),
    [handlePlayItem]
  );

  const showCollectionStrip =
    (activeTab === 'folders' || activeTab === 'music') &&
    publicLibraryItems.length > 0;

  const spotlightLead = continueWatchingItems[0] ?? null;
  const spotlightRest = continueWatchingItems.slice(1);
  const desktopSidebarResumeItem = !activePlayerItem
    ? activeTab === 'music'
      ? lastResumeAudio ?? lastResumeVideo
      : lastResumeVideo ?? lastResumeAudio
    : null;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        void addLocalFiles(e.dataTransfer.files, activeTab === 'vault' && isVaultUnlocked);
      }}
      className={`mx-app-shell relative min-h-screen overflow-x-hidden bg-[#050608] text-slate-100 ${
        activePlayerItem && playerMinimized ? 'pb-56 sm:pb-44 lg:pb-10' : 'pb-40 lg:pb-10'
      }`}
    >
      {/* Restrained OLED Studio Ambient Glow */}
      <div aria-hidden="true" className="mx-app-backdrop pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute inset-x-0 top-0 h-[440px]"
          style={{
            background:
              'radial-gradient(ellipse 72% 52% at 18% 0%, rgba(245, 158, 11, 0.065), rgba(244, 63, 94, 0.035) 45%, transparent 78%)',
          }}
        />
      </div>

      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.vob,.mpg,.mpeg,.rmvb,.rm,.divx,.asf,.ogv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.mlp,.alac,.wma,.ogg,.oga,.aac,.m4a,.m4b,.wav,.ape,.wv,.mka,.amr,.aiff,.dsf,.dff,.tta,.srt,.vtt,.ass,.ssa,.sub"
        onChange={(e) => {
          void addLocalFiles(e.target.files, false);
          e.target.value = '';
        }}
        className="hidden"
      />

      <input
        ref={vaultFileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.vob,.mpg,.mpeg,.rmvb,.rm,.divx,.asf,.ogv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.mlp,.alac,.wma,.ogg,.oga,.aac,.m4a,.m4b,.wav,.ape,.wv,.mka,.amr,.aiff,.dsf,.dff,.tta"
        onChange={(e) => {
          void addLocalFiles(e.target.files, true);
          e.target.value = '';
        }}
        className="hidden"
      />

      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={(e) => {
          void handleFolderInputFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-amber-400 bg-[#08090D]/85 backdrop-blur-md">
          <div className="glass-panel rounded-3xl px-8 py-6 text-center">
            <Upload className="mx-auto h-10 w-10 text-amber-400" aria-hidden="true" />
            <p className="mt-2 font-display text-lg font-semibold text-white">
              {activeTab === 'vault' && isVaultUnlocked
                ? 'Drop media files to lock inside Private Vault'
                : 'Drop video or audio files to play'}
            </p>
          </div>
        </div>
      )}

      <div className="mx-app-backdrop lg:flex lg:min-h-screen">
        <DesktopSidebar
          activeTab={activeTab}
          strings={strings}
          language={settings.language}
          isVaultUnlocked={isVaultUnlocked}
          vaultItemCount={vaultItems.length}
          hasSavedStorage={Boolean(savedDirHandle) || isAndroidWebView()}
          connectedFolderName={connectedFolderName}
          isScanning={isScanning}
          canSelectInCurrentView={canSelectInCurrentView}
          selectionMode={selectionMode}
          selectedCount={selectedIds.size}
          libraryFilter={libraryFilter}
          playlists={playlists}
          resumeItem={desktopSidebarResumeItem}
          onSelectTab={handleSelectTab}
          onLanguageChange={(lang) => updateSettings({ language: lang })}
          onScanStorage={handleScanStorageFolder}
          onRescanStorage={handleRescanSavedStorage}
          onOpenFiles={() => fileInputRef.current?.click()}
          onOpenStreamDialog={() => setShowStreamDialog(true)}
          onOpenAudioStudio={() => setShowAudioStudio(true)}
          onToggleSelectionMode={() => {
            setSelectionMode((prev) => !prev);
            setSelectedIds(new Set());
          }}
          onLibraryFilterChange={(nextFilter) => {
            setLibraryFilter(nextFilter);
            if (nextFilter !== 'all' && activeTab === 'folders') {
              setSelectedFolder(null);
            }
          }}
          onCreatePlaylist={handleCreatePlaylist}
          onDeletePlaylist={handleDeletePlaylist}
          onPlayResumeItem={(target) => handlePlayItem(target)}
        />

        <main className="relative min-w-0 flex-1 px-3.5 pt-5 sm:px-6 sm:pt-7 lg:px-8 lg:py-6">
          <div className="mx-auto max-w-[1380px]">
            {/* Editorial Studio Masthead */}
            <header className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-white/[0.06] pb-3.5 px-0.5">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-400/90 lg:hidden">
                  MX Studio · OTT
                </p>
                <h1 className="mt-0.5 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:mt-0 truncate">
                  {topTitleInfo.title}
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-slate-400 tabular-nums">
                <span className="text-slate-200">{topTitleInfo.count}</span>
                {activeTab !== 'settings' && libraryOverviewStats.totalSizeBytes > 0 && (
                  <span className="hidden sm:inline">
                    · {formatFileSize(libraryOverviewStats.totalSizeBytes)}
                  </span>
                )}
                {connectedFolderName && (
                  <span className="text-amber-300">· {connectedFolderName}</span>
                )}
              </div>
            </header>

        {/* Studio Quick Command Bar */}
        {showCollectionStrip && (
          <QuickCommandBar
            searchQuery={searchQuery}
            searchPlaceholder={strings.searchPlaceholder}
            sortField={sortField}
            viewMode={viewMode}
            libraryFilter={libraryFilter}
            playlists={playlists}
            stats={libraryOverviewStats}
            showMediaTypeFilters={activeTab === 'folders'}
            onSearchChange={setSearchQuery}
            onSortChange={setSortField}
            onViewModeChange={setViewMode}
            onFilterChange={(nextFilter) => {
              setLibraryFilter(nextFilter);
              if (nextFilter !== 'all' && activeTab === 'folders') {
                setSelectedFolder(null);
              }
            }}
            onOpenAudioStudio={() => setShowAudioStudio(true)}
          />
        )}

        {/* Tab 1: Auto-Detected Folders & Continue Watching Spotlight */}
        {activeTab === 'folders' && (
          <section aria-label="Folders library" className="space-y-7">
            {selectedFolder === null &&
              libraryFilter === 'all' &&
              queryLower === '' &&
              spotlightLead && (
                <div
                  aria-label="Continue Watching Spotlight"
                  className="grid gap-4 lg:grid-cols-[1.6fr_1fr] lg:items-stretch"
                >
                  {/* Full-Bleed Widescreen Cinema Hero */}
                  <div className="group relative min-w-0 overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0B0D13] shadow-2xl">
                    <div className="relative flex min-h-[240px] w-full flex-col justify-between sm:min-h-[270px]">
                      {spotlightLead.thumbnailUrl ? (
                        <img
                          src={spotlightLead.thumbnailUrl}
                          alt={spotlightLead.title}
                          className="absolute inset-0 h-full w-full object-cover opacity-75 transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#151A26] to-[#07090E]">
                          <Clapperboard className="h-12 w-12 text-amber-400/50" aria-hidden="true" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#050608] via-[#050608]/55 to-black/20" />
                      <div className="absolute inset-0 bg-gradient-to-r from-[#050608]/85 via-transparent to-transparent" />

                      <div className="relative z-10 flex items-center justify-between px-4 pt-4 sm:px-6 sm:pt-5">
                        <span className="rounded-md border border-amber-400/35 bg-black/70 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300 backdrop-blur-md">
                          Continue Watching
                        </span>
                        <span className="rounded-md border border-white/10 bg-black/55 px-2 py-0.5 font-mono text-[10.5px] text-slate-200 tabular-nums backdrop-blur-sm">
                          {spotlightLead.resolution} · {spotlightLead.codec}
                        </span>
                      </div>

                      <div className="relative z-10 min-w-0 p-4 sm:p-6">
                        <h2 className="font-display text-lg font-bold tracking-tight text-white line-clamp-2 sm:truncate sm:text-2xl">
                          {spotlightLead.title}
                        </h2>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                          <p className="font-mono text-xs text-slate-300 tabular-nums">
                            {formatRemainingTime(spotlightLead.resumeSec, spotlightLead.durationSec)} ·{' '}
                            {Math.max(
                              1,
                              Math.round(
                                (spotlightLead.resumeSec / Math.max(1, spotlightLead.durationSec)) * 100
                              )
                            )}
                            % {spotlightLead.kind === 'audio' ? 'played' : 'watched'}
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              data-testid="spotlight-info-btn"
                              onClick={() => setMediaInfoItemId(spotlightLead.id)}
                              aria-label={`Media info for ${spotlightLead.title}`}
                              title="Media Info & Technical Specs"
                              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black/55 text-slate-200 backdrop-blur-md transition-colors hover:border-cyan-400/60 hover:text-cyan-300 cursor-pointer"
                            >
                              <Info className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlayItem(spotlightLead)}
                              aria-label={`Resume ${spotlightLead.title}`}
                              title={`Resume ${spotlightLead.title}`}
                              className="group/btn relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full cursor-pointer transition-transform hover:scale-105 active:scale-95"
                            >
                              {(() => {
                                const pct = computeResumePercent(
                                  spotlightLead.resumeSec,
                                  spotlightLead.durationSec
                                );
                                const r = 21;
                                const circ = 2 * Math.PI * r;
                                const offset = circ - (pct / 100) * circ;
                                return (
                                  <svg
                                    viewBox="0 0 48 48"
                                    className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                                    aria-hidden="true"
                                  >
                                    <circle
                                      cx="24"
                                      cy="24"
                                      r={r}
                                      fill="none"
                                      stroke="rgba(255,255,255,0.18)"
                                      strokeWidth="2.5"
                                    />
                                    <circle
                                      cx="24"
                                      cy="24"
                                      r={r}
                                      fill="none"
                                      stroke="#F59E0B"
                                      strokeWidth="2.5"
                                      strokeLinecap="round"
                                      strokeDasharray={circ}
                                      strokeDashoffset={offset}
                                    />
                                  </svg>
                                );
                              })()}
                              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow-lg shadow-amber-500/30 transition-colors group-hover/btn:bg-amber-300">
                                <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                              </span>
                            </button>
                          </div>
                        </div>

                        {spotlightLead.bookmarks && spotlightLead.bookmarks.length > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            {spotlightLead.bookmarks.slice(0, 3).map((bm) => (
                              <button
                                key={bm.id}
                                type="button"
                                onClick={() => handlePlayItem(spotlightLead, bm.timeSec)}
                                className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-lg border border-white/15 bg-black/65 px-2.5 py-1 font-mono text-[10px] text-amber-200 backdrop-blur-sm transition-colors hover:border-amber-400/50 hover:bg-amber-500/20 cursor-pointer"
                              >
                                <Bookmark className="h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
                                <span className="truncate">
                                  {formatDuration(bm.timeSec)} · {bm.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="h-1 w-full bg-white/[0.08]">
                      <div
                        className="h-full bg-amber-400"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (spotlightLead.resumeSec / Math.max(1, spotlightLead.durationSec)) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Clean Vertical Resume Rail */}
                  {spotlightRest.length > 0 && (
                    <div className="flex min-w-0 flex-col justify-between rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-3.5 sm:p-4">
                      <div className="mb-2 flex items-center justify-between px-1">
                        <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                          Up Next
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {spotlightRest.length} queued
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col justify-center divide-y divide-white/[0.06]">
                        {spotlightRest.map((item) => {
                          const pct =
                            item.durationSec > 0
                              ? Math.min(100, Math.round((item.resumeSec / item.durationSec) * 100))
                              : 0;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handlePlayItem(item)}
                              className="group flex w-full min-w-0 items-center gap-3 py-2.5 px-1.5 text-left transition-colors hover:bg-white/[0.04] rounded-xl cursor-pointer"
                            >
                              <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#06070A] sm:w-24">
                                {item.thumbnailUrl ? (
                                  <img
                                    src={item.thumbnailUrl}
                                    alt=""
                                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#161D2C] to-[#0A0C12]">
                                    <Clapperboard className="h-5 w-5 text-amber-300" aria-hidden="true" />
                                  </div>
                                )}
                                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-white/15">
                                  <div className="h-full bg-amber-400" style={{ width: `${pct}%` }} />
                                </div>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-display text-xs font-semibold text-white group-hover:text-amber-300">
                                  {item.title}
                                </div>
                                <div className="mt-1 truncate font-mono text-[11px] text-slate-400 tabular-nums">
                                  {formatRemainingTime(item.resumeSec, item.durationSec)} · {pct}% · {item.codec}
                                </div>
                              </div>
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-slate-200 transition-colors group-hover:bg-amber-400 group-hover:text-slate-950">
                                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

            {selectedFolder === null ? (
              folderGroups.length === 0 ? (
                <div className="mx-panel-enter glass-panel rounded-3xl px-6 py-12 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-500/12 text-amber-300">
                    <Folder className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 font-display text-lg font-bold text-white">
                    {searchQuery || libraryFilter !== 'all'
                      ? 'No matching folders'
                      : isAndroidWebView() && !androidStorageGranted
                        ? 'Allow Storage Permission'
                        : 'No device folders scanned yet'}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                    {searchQuery || libraryFilter !== 'all'
                      ? 'Clear your active search or collection filter, or add files to this view.'
                      : isAndroidWebView() && !androidStorageGranted
                        ? 'Grant Photos & Videos + Music & Audio access so MX Studio can automatically load all videos and folders from your phone.'
                        : 'Scan your device storage to automatically detect local video folders, or open video files directly.'}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    {libraryFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={() => setLibraryFilter('all')}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                      >
                        Show All Files
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleScanStorageFolder}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 shadow-md transition-colors hover:bg-amber-400 cursor-pointer"
                        >
                          <FolderSearch className="h-4 w-4" aria-hidden="true" />
                          {isAndroidWebView()
                            ? androidStorageGranted
                              ? 'Scan Device Storage'
                              : 'Allow Storage Access'
                            : strings.connectStorageBtn}
                        </button>
                        {isAndroidWebView() && !androidStorageGranted ? (
                          <button
                            type="button"
                            onClick={() => openAndroidAppStorageSettings()}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                          >
                            Open App Settings
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                          >
                            <Upload className="h-4 w-4 text-amber-300" aria-hidden="true" />
                            {strings.openFileBtn}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {folderGroups.map((folder) => {
                    const folderMenuKey = `video:${folder.name}`;
                    const isMenuOpen = openFolderMenuKey === folderMenuKey;
                    return (
                      <div
                        key={folder.name}
                        onPointerDown={(e) => startFolderLongPress(folder.name, e)}
                        onPointerMove={moveFolderLongPress}
                        onPointerUp={clearFolderLongPress}
                        onPointerCancel={clearFolderLongPress}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          clearFolderLongPress();
                          setOpenFolderMenuKey(folderMenuKey);
                        }}
                        className={`group relative flex items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0D13] p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-white/20 hover:bg-[#10131C] sm:p-4 ${
                          isMenuOpen ? 'z-30' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (folderDidLongPressRef.current) {
                              folderDidLongPressRef.current = false;
                              return;
                            }
                            setSelectedFolder(folder.name);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                        >
                          <div className="mx-keep-dark relative flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/12 bg-[#0B0D13] text-amber-300 shadow-sm">
                            {folder.previewThumbnailUrl ? (
                              <img
                                src={folder.previewThumbnailUrl}
                                alt=""
                                onError={(e) => {
                                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                                }}
                                className="h-full w-full object-cover opacity-90 transition-transform duration-200 group-hover:scale-105"
                              />
                            ) : (
                              <Folder className="h-6 w-6 text-amber-400" aria-hidden="true" />
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-black/65 to-transparent" />
                            <Folder
                              className="absolute bottom-1 left-1.5 h-3.5 w-3.5 text-amber-300 drop-shadow"
                              aria-hidden="true"
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="font-display text-sm font-semibold text-white truncate transition-colors group-hover:text-amber-300">
                              {folder.name}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300 tabular-nums">
                              {folder.videoCount > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <Clapperboard className="h-3 w-3 text-amber-400" aria-hidden="true" />
                                  {folder.videoCount}
                                </span>
                              )}
                              {folder.audioCount > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <Disc3 className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                                  {folder.audioCount}
                                </span>
                              )}
                              <span>· {formatFileSize(folder.totalSizeBytes)}</span>
                              <span>· {formatDuration(folder.totalDurationSec)}</span>
                            </div>
                          </div>
                        </button>

                        <div
                          className="relative shrink-0"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-menu-trigger="true"
                            onClick={() =>
                              setOpenFolderMenuKey((prev) =>
                                prev === folderMenuKey ? null : folderMenuKey
                              )
                            }
                            aria-label={`More options for folder ${folder.name}`}
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-amber-400/45 hover:bg-white/[0.1] hover:text-white cursor-pointer"
                          >
                            <MoreVertical className="h-4 w-4" aria-hidden="true" />
                          </button>

                          {isMenuOpen && (
                            <div
                              role="menu"
                              aria-label={`Folder options for ${folder.name}`}
                              className="mx-sheet-enter absolute right-0 top-11 z-40 w-52 overflow-hidden rounded-2xl border border-white/15 bg-[#121622]/98 p-1.5 shadow-2xl backdrop-blur-xl"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenFolderMenuKey(null);
                                  setSelectedFolder(folder.name);
                                }}
                                className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-white hover:bg-white/[0.08] cursor-pointer"
                              >
                                <ChevronRight className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                                Open Folder
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenFolderMenuKey(null);
                                  setEditingFolderName(folder.name);
                                  setFolderRenameInput(folder.name);
                                  setConfirmFolderDelete(false);
                                }}
                                className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                                Edit / Rename / Delete
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="space-y-4">
                {/* Desktop Top Folder Navigation & Actions */}
                <div className="hidden lg:flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#0B0D13] px-4 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(null)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      All Folders
                    </button>
                    <span className="truncate font-display text-sm font-semibold text-slate-200">
                      {selectedFolder}
                    </span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      ({activeFolderItems.length})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectionMode((prev) => !prev);
                        setSelectedIds(new Set());
                      }}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                        selectionMode
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                          : 'border-white/12 bg-white/[0.05] text-slate-200 hover:bg-white/[0.1]'
                      }`}
                    >
                      <CheckSquare className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      {selectionMode ? 'Cancel Select' : 'Select Files'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFolderName(selectedFolder);
                        setFolderRenameInput(selectedFolder);
                        setConfirmFolderDelete(false);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit Folder
                    </button>
                  </div>
                </div>

                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                      : 'space-y-3'
                  }
                >
                  {activeFolderItems.map((item) => (
                    <MediaCard
                      key={item.id}
                      item={item}
                      viewMode={viewMode}
                      selectionMode={selectionMode}
                      isSelected={selectedIds.has(item.id)}
                      onToggleSelect={handleToggleSelectItem}
                      onPlay={handlePlayFolderItem}
                      onToggleVault={handleToggleVault}
                      onToggleFavorite={handleToggleFavoriteItem}
                      onEnqueueNext={handleEnqueueNext}
                      onShowInfo={handleShowInfoItem}
                      onEdit={setEditingItem}
                      onDelete={handleDeleteSingleItem}
                    />
                  ))}
                </div>

                {/* Mobile Bottom-placed Folder Navigation & Edit Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0D13] px-4 py-3 lg:hidden">
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    All Folders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolderName(selectedFolder);
                      setFolderRenameInput(selectedFolder);
                      setConfirmFolderDelete(false);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-500/12 px-3.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Folder
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Music — Folder-Grouped Local Audio */}
        {activeTab === 'music' && (
          <section aria-label="Music library" className="space-y-5">
              <div className="space-y-4">
                {/* Music Hide & Cleanup Filter Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0D13] px-3.5 py-2.5 sm:px-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setHideShortAudio((prev) => !prev);
                        setSelectedMusicFolder(null);
                      }}
                      aria-pressed={hideShortAudio}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        hideShortAudio
                          ? 'border-emerald-400/55 bg-emerald-500/18 text-emerald-200'
                          : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-white'
                      }`}
                    >
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Hide &lt;30s &amp; Voice Notes
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHiddenMusic((prev) => !prev);
                        setSelectedMusicFolder(null);
                      }}
                      aria-pressed={showHiddenMusic}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                        showHiddenMusic
                          ? 'border-amber-400/55 bg-amber-500 text-slate-950'
                          : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-white'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      {showHiddenMusic ? 'Viewing Hidden' : 'Hidden'} ({hiddenMusicCount})
                    </button>
                  </div>

                  {showHiddenMusic && hiddenMusicCount > 0 && (
                    <button
                      type="button"
                      onClick={handleRestoreAllHiddenMusic}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Restore All
                    </button>
                  )}
                </div>

                {visibleMusic.length === 0 ? (
                  <div className="mx-panel-enter glass-panel rounded-3xl px-6 py-12 text-center">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/20 to-cyan-500/10 text-emerald-300 shadow-lg">
                      <Disc3 className="h-7 w-7" aria-hidden="true" />
                    </div>
                    <h2 className="mt-4 font-display text-lg font-bold text-white">
                      {showHiddenMusic
                        ? 'No hidden audio files'
                        : libraryFilter !== 'all'
                        ? 'Active filter hides music tracks'
                        : hiddenMusicCount > 0
                        ? `${hiddenMusicCount} audio ${hiddenMusicCount === 1 ? 'file is' : 'files are'} hidden`
                        : isAndroidWebView() && !androidStorageGranted
                        ? 'Allow Music & Audio Access'
                        : 'No local audio tracks scanned yet'}
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                      {libraryFilter !== 'all' && !showHiddenMusic
                        ? 'Your current library filter or playlist does not include any audio tracks.'
                        : hiddenMusicCount > 0 && !showHiddenMusic
                        ? 'Short voice notes, ringtones, or tracks you hid are filtered out. Switch to Viewing Hidden to restore any track.'
                        : isAndroidWebView() && !androidStorageGranted
                        ? 'Grant Music & Audio permission so MX Studio can load songs, folders, and album artwork directly from your phone.'
                        : ALL_AUDIO_FORMATS_LABEL.join(' · ')}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                      {libraryFilter !== 'all' && !showHiddenMusic ? (
                        <button
                          type="button"
                          onClick={() => setLibraryFilter('all')}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 shadow-md transition-colors hover:bg-emerald-400 cursor-pointer"
                        >
                          Show All Music
                        </button>
                      ) : hiddenMusicCount > 0 && !showHiddenMusic ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowHiddenMusic(true)}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 shadow-md transition-colors hover:bg-amber-400 cursor-pointer"
                          >
                            <Eye className="h-4 w-4" aria-hidden="true" />
                            View Hidden ({hiddenMusicCount})
                          </button>
                          <button
                            type="button"
                            onClick={handleRestoreAllHiddenMusic}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                          >
                            Restore All Audio
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={handleScanStorageFolder}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 shadow-md transition-colors hover:bg-emerald-400 cursor-pointer"
                          >
                            <FolderSearch className="h-4 w-4" aria-hidden="true" />
                            {isAndroidWebView()
                              ? androidStorageGranted
                                ? 'Scan Device Music'
                                : 'Allow Audio Access'
                              : strings.connectStorageBtn}
                          </button>
                          {isAndroidWebView() && !androidStorageGranted ? (
                            <button
                              type="button"
                              onClick={() => openAndroidAppStorageSettings()}
                              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                            >
                              Open App Settings
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                            >
                              <Upload className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                              {strings.openFileBtn}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : selectedMusicFolder === null ? (
                  <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                    {musicFolderGroups.map((folder) => {
                      const folderMenuKey = `music:${folder.name}`;
                      const isMenuOpen = openFolderMenuKey === folderMenuKey;
                      const isFolderHidden = hiddenAudioFolderSet.has(folder.name);
                      return (
                        <div
                          key={folder.name}
                          onPointerDown={(e) => startFolderLongPress(folder.name, e)}
                          onPointerMove={moveFolderLongPress}
                          onPointerUp={clearFolderLongPress}
                          onPointerCancel={clearFolderLongPress}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            clearFolderLongPress();
                            setOpenFolderMenuKey(folderMenuKey);
                          }}
                          className={`group relative flex items-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0D13] p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-emerald-400/35 hover:bg-[#10131C] sm:p-4 ${
                            isMenuOpen ? 'z-30' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (folderDidLongPressRef.current) {
                                folderDidLongPressRef.current = false;
                                return;
                              }
                              setSelectedMusicFolder(folder.name);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                          >
                            <div className="mx-keep-dark relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/18 to-cyan-500/8 text-emerald-300 shadow-inner">
                              <img
                                src={
                                  folder.previewThumbnailUrl ||
                                  buildGeneratedTrackArtworkDataUrl(
                                    folder.name,
                                    undefined,
                                    folder.name
                                  )
                                }
                                alt=""
                                loading="lazy"
                                decoding="async"
                                onError={(e) => {
                                  const img = e.currentTarget as HTMLImageElement;
                                  const fallback = buildGeneratedTrackArtworkDataUrl(
                                    folder.name,
                                    undefined,
                                    folder.name
                                  );
                                  if (img.src !== fallback) {
                                    img.src = fallback;
                                  }
                                }}
                                className="h-full w-full object-cover opacity-90 transition-transform duration-200 group-hover:scale-105"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
                              <Disc3
                                className="absolute bottom-1 left-1.5 h-3.5 w-3.5 text-emerald-300 drop-shadow"
                                aria-hidden="true"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="font-display text-sm font-semibold text-white truncate transition-colors group-hover:text-emerald-300">
                                {folder.name}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300 tabular-nums">
                                <span>
                                  {folder.audioCount} {folder.audioCount === 1 ? 'track' : 'tracks'}
                                </span>
                                <span>· {formatFileSize(folder.totalSizeBytes)}</span>
                                {folder.totalDurationSec > 0 && (
                                  <span>· {formatDuration(folder.totalDurationSec)}</span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div
                            className="relative shrink-0"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              data-menu-trigger="true"
                              onClick={() =>
                                setOpenFolderMenuKey((prev) =>
                                  prev === folderMenuKey ? null : folderMenuKey
                                )
                              }
                              aria-label={`More options for music folder ${folder.name}`}
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 transition-colors hover:border-emerald-400/45 hover:bg-white/[0.1] hover:text-white cursor-pointer"
                            >
                              <MoreVertical className="h-4 w-4" aria-hidden="true" />
                            </button>

                            {isMenuOpen && (
                              <div
                                role="menu"
                                aria-label={`Music folder options for ${folder.name}`}
                                className="mx-sheet-enter absolute right-0 top-11 z-40 w-56 overflow-hidden rounded-2xl border border-white/15 bg-[#121622]/98 p-1.5 shadow-2xl backdrop-blur-xl"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenFolderMenuKey(null);
                                    setSelectedMusicFolder(folder.name);
                                  }}
                                  className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-white hover:bg-white/[0.08] cursor-pointer"
                                >
                                  <ChevronRight className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                  Open Folder
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenFolderMenuKey(null);
                                    setEditingFolderName(folder.name);
                                    setFolderRenameInput(folder.name);
                                    setConfirmFolderDelete(false);
                                  }}
                                  className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                                  Edit / Rename / Delete
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenFolderMenuKey(null);
                                    handleToggleHideMusicFolder(folder.name);
                                  }}
                                  className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-emerald-200 hover:bg-white/[0.08] cursor-pointer"
                                >
                                  {isFolderHidden ? (
                                    <>
                                      <Eye className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                      Show Folder in Music
                                    </>
                                  ) : (
                                    <>
                                      <EyeOff className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                      Hide Folder from Music
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Desktop Top Music Folder Navigation & Actions */}
                    <div className="hidden lg:flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#0B0D13] px-4 py-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedMusicFolder(null)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
                        >
                          <ArrowLeft className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          All Music Folders
                        </button>
                        <span className="truncate font-display text-sm font-semibold text-slate-200">
                          {selectedMusicFolder}
                        </span>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          ({activeMusicFolderItems.length})
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectionMode((prev) => !prev);
                            setSelectedIds(new Set());
                          }}
                          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                            selectionMode
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/12 bg-white/[0.05] text-slate-200 hover:bg-white/[0.1]'
                          }`}
                        >
                          <CheckSquare className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          {selectionMode ? 'Cancel Select' : 'Select Tracks'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFolderName(selectedMusicFolder);
                            setFolderRenameInput(selectedMusicFolder);
                            setConfirmFolderDelete(false);
                          }}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit Folder
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {activeMusicFolderItems.map((item) => (
                        <MediaCard
                          key={item.id}
                          item={item}
                          viewMode="list"
                          selectionMode={selectionMode}
                          isSelected={selectedIds.has(item.id)}
                          isHiddenFromMusic={isAudioItemHidden(
                            item,
                            hiddenAudioIdSet,
                            hiddenAudioFolderSet,
                            hideShortAudio
                          )}
                          onToggleSelect={handleToggleSelectItem}
                          onPlay={handlePlayMusicItem}
                          onToggleVault={handleToggleVault}
                          onToggleFavorite={handleToggleFavoriteItem}
                          onEnqueueNext={handleEnqueueNext}
                          onToggleHideAudio={handleToggleHideAudio}
                          onShowInfo={handleShowInfoItem}
                          onEdit={setEditingItem}
                          onDelete={handleDeleteSingleItem}
                        />
                      ))}
                    </div>

                    <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 lg:hidden">
                      <button
                        type="button"
                        onClick={() => setSelectedMusicFolder(null)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
                      >
                        <ArrowLeft className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        All Music Folders
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderName(selectedMusicFolder);
                          setFolderRenameInput(selectedMusicFolder);
                          setConfirmFolderDelete(false);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit Folder
                      </button>
                    </div>
                  </div>
                )}
              </div>

            {visibleMusic.length > 0 && (
              <p className="px-1 font-mono text-[11px] text-slate-500">
                Supported formats: {ALL_AUDIO_FORMATS_LABEL.join(' · ')}
              </p>
            )}
          </section>
        )}

        {/* Tab 3: Tamil Live TV (GitHub IPTV Integration) */}
        {activeTab === 'livetv' && (
          <LiveTvView
            globalSearchQuery={searchQuery}
            favoriteChannelIds={favoriteLiveChannelIds}
            recentChannelIds={recentLiveChannelIds}
            activeChannelId={activePlayerItem?.isLiveStream ? activePlayerItem.id : null}
            onPlayChannel={handlePlayLiveChannel}
            onToggleFavoriteChannel={handleToggleFavoriteLiveChannel}
            registerBackHandler={registerLiveTvBackHandler}
          />
        )}

        {/* Tab 4: Isolated Tamil & Global Movies OTT */}
        {activeTab === 'movies' && (
          <MoviesOttView
            globalSearchQuery={searchQuery}
            activeMovieId={activePlayerId}
            nativePlayerReturnCount={nativePlayerReturnCount}
            onPlayMovie={handlePlayMovieOtt}
            registerBackHandler={registerMoviesBackHandler}
          />
        )}

        {/* Tab 4: Usable Private Vault */}
        {activeTab === 'vault' && (
          <section aria-label="Private Vault">
            <VaultGate
              isDefaultPin={isDefaultVaultPin}
              isUnlocked={isVaultUnlocked}
              itemCount={vaultItems.length}
              videoCount={vaultVideoCount}
              audioCount={vaultAudioCount}
              totalSizeBytes={vaultTotalSizeBytes}
              showChangePinModal={showChangePinModal}
              showLibraryPickerModal={showVaultLibraryPicker}
              publicLibraryItems={publicLibraryItems}
              selectionMode={selectionMode}
              onImportFiles={() => vaultFileInputRef.current?.click()}
              onOpenLibraryPicker={() => setShowVaultLibraryPicker(true)}
              onToggleSelectionMode={() => {
                setSelectionMode((prev) => !prev);
                setSelectedIds(new Set());
              }}
              onOpenChangePin={() => setShowChangePinModal(true)}
              onLockVault={() => {
                setIsVaultUnlocked(false);
                setSelectionMode(false);
                setSelectedIds(new Set());
              }}
              onCloseChangePinModal={() => setShowChangePinModal(false)}
              onCloseLibraryPickerModal={() => setShowVaultLibraryPicker(false)}
              onAddLibraryItemsToVault={handleAddLibraryItemsToVault}
              onVerifyPin={handleVerifyVaultPin}
              onUnlock={() => setIsVaultUnlocked(true)}
              onUpdatePin={handleUpdateVaultPin}
            >
              {vaultItems.length === 0 ? (
                <div className="glass-panel rounded-3xl px-6 py-12 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/35 bg-rose-500/12 text-rose-300">
                    <Lock className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-bold text-white">
                    Your Private Vault is empty
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                    Import private videos or audio directly into the Vault, or move files from your public library.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => vaultFileInputRef.current?.click()}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-rose-500 px-4 text-xs font-semibold text-white shadow-md transition-colors hover:bg-rose-400 cursor-pointer"
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      Import to Vault
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowVaultLibraryPicker(true)}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                    >
                      <Clapperboard className="h-4 w-4 text-amber-300" aria-hidden="true" />
                      Add from Library
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                      : 'space-y-3'
                  }
                >
                  {vaultItems.map((item) => (
                    <MediaCard
                      key={item.id}
                      item={item}
                      viewMode={viewMode}
                      selectionMode={selectionMode}
                      isSelected={selectedIds.has(item.id)}
                      onToggleSelect={handleToggleSelectItem}
                      onPlay={handlePlayVaultItem}
                      onToggleVault={handleToggleVault}
                      onToggleFavorite={handleToggleFavoriteItem}
                      onShowInfo={handleShowInfoItem}
                      onEdit={setEditingItem}
                      onDelete={handleDeleteSingleItem}
                    />
                  ))}
                </div>
              )}
            </VaultGate>
          </section>
        )}

        {/* Tab 6: Dedicated Settings + Android APK & CI Build */}
        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            strings={strings}
            connectedFolderName={connectedFolderName}
            detectedFileCount={detectedFileCount}
            hasSavedStorageHandle={Boolean(savedDirHandle) || isAndroidWebView()}
            activeDspProfileName={dspState.profileId}
            onOpenAudioStudio={() => setShowAudioStudio(true)}
            onUpdateSettings={updateSettings}
            onScanStorageFolder={handleScanStorageFolder}
            onRescanSavedStorage={handleRescanSavedStorage}
            onDisconnectStorage={handleDisconnectStorage}
          />
        )}
          </div>
        </main>
      </div>

      <div className="mx-app-backdrop">
      {/* Bottom Dock */}
      <BottomDock
        activeTab={activeTab}
        strings={strings}
        searchQuery={searchQuery}
        sortField={sortField}
        viewMode={viewMode}
        language={settings.language}
        selectionMode={selectionMode}
        selectedCount={selectedIds.size}
        canSelectInCurrentView={canSelectInCurrentView}
        isVaultUnlocked={isVaultUnlocked}
        vaultItemCount={vaultItems.length}
        hasSavedStorage={Boolean(savedDirHandle) || isAndroidWebView()}
        isScanning={isScanning}
        libraryFilter={libraryFilter}
        playlists={playlists}
        onSelectTab={handleSelectTab}
        onSearchChange={setSearchQuery}
        onSortChange={setSortField}
        onViewModeChange={setViewMode}
        onLanguageChange={(lang) => updateSettings({ language: lang })}
        onToggleSelectionMode={() => {
          setSelectionMode((prev) => !prev);
          setSelectedIds(new Set());
        }}
        onLibraryFilterChange={setLibraryFilter}
        onCreatePlaylist={handleCreatePlaylist}
        onDeletePlaylist={handleDeletePlaylist}
        onScanStorage={handleScanStorageFolder}
        onRescanStorage={handleRescanSavedStorage}
        onOpenFiles={() => fileInputRef.current?.click()}
        onOpenStreamDialog={() => setShowStreamDialog(true)}
        onBatchRename={handleBatchRename}
        onBatchMoveFolder={() => {
          setBatchFolderInput('');
          setShowBatchMoveModal(true);
        }}
        onBatchVaultToggle={handleBatchVaultToggle}
        onBatchDelete={() => handleDeleteFiles(Array.from(selectedIds))}
        onBatchSelectAll={handleBatchSelectAll}
        onClearSelection={() => {
          setSelectionMode(false);
          setSelectedIds(new Set());
        }}
        batchIsPrivateContext={activeTab === 'vault'}
        onVaultImportFiles={() => vaultFileInputRef.current?.click()}
        onVaultOpenLibraryPicker={() => setShowVaultLibraryPicker(true)}
        onVaultOpenChangePin={() => setShowChangePinModal(true)}
        onVaultLock={() => {
          setIsVaultUnlocked(false);
          setSelectionMode(false);
          setSelectedIds(new Set());
        }}
        notice={scanNotice}
        onDismissNotice={() => setScanNotice(null)}
        onOpenAudioStudio={() => setShowAudioStudio(true)}
        registerBackHandler={registerDockBackHandler}
      />

      {/* Separate Dedicated Floating Quick-Resume Play Button: Video Page -> Resume Video, Songs Page -> Resume Song */}
      {!activePlayerItem &&
        (activeTab === 'folders' || activeTab === 'music') && (() => {
          const isMusicPage = activeTab === 'music';
          const contextualResumeItem = isMusicPage ? lastResumeAudio : lastResumeVideo;
          if (!contextualResumeItem) return null;

          const pct = computeResumePercent(
            contextualResumeItem.resumeSec,
            contextualResumeItem.durationSec
          );
          const radius = 25;
          const circumference = 2 * Math.PI * radius;
          const strokeOffset = circumference - (pct / 100) * circumference;
          const resumeKindLabel = isMusicPage ? 'Resume Song' : 'Resume Video';

          return (
            <div className="group fixed bottom-[86px] right-4 z-30 flex items-center gap-2.5 sm:bottom-24 sm:right-6 lg:hidden">
              <div className="pointer-events-none hidden max-w-[220px] flex-col rounded-2xl border border-white/12 bg-[#0B0D13]/95 px-3.5 py-2 text-right text-white shadow-2xl backdrop-blur-xl lg:group-hover:flex">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {resumeKindLabel}
                </span>
                <span className="truncate font-display text-xs font-semibold text-white">
                  {contextualResumeItem.title}
                </span>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    isMusicPage ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {contextualResumeItem.resumeSec > 0
                    ? `${formatDuration(contextualResumeItem.resumeSec)} (${pct}%)`
                    : `${contextualResumeItem.codec} · Ready`}
                </span>
              </div>
              <button
                type="button"
                data-testid={isMusicPage ? 'resume-song-fab' : 'resume-video-fab'}
                onClick={() => handlePlayItem(contextualResumeItem)}
                aria-label={`${resumeKindLabel}: ${contextualResumeItem.title}`}
                title={`${resumeKindLabel}: ${contextualResumeItem.title}${
                  contextualResumeItem.resumeSec > 0
                    ? ` (${formatDuration(contextualResumeItem.resumeSec)})`
                    : ''
                }`}
                className="relative flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-[#0B0D13]/95 shadow-2xl shadow-black/60 backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 cursor-pointer"
              >
                {contextualResumeItem.thumbnailUrl && (
                  <img
                    src={contextualResumeItem.thumbnailUrl}
                    alt=""
                    className="pointer-events-none absolute inset-1.5 h-[calc(100%-0.75rem)] w-[calc(100%-0.75rem)] rounded-full object-cover opacity-35"
                  />
                )}
                <svg
                  viewBox="0 0 56 56"
                  className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  aria-hidden="true"
                >
                  <circle
                    cx="28"
                    cy="28"
                    r={radius}
                    fill="none"
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="3"
                  />
                  <circle
                    cx="28"
                    cy="28"
                    r={radius}
                    fill="none"
                    stroke={isMusicPage ? '#10B981' : '#F59E0B'}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={strokeOffset}
                  />
                </svg>
                <span
                  className={`relative z-10 flex h-9 w-9 items-center justify-center rounded-full text-slate-950 shadow-md ${
                    isMusicPage
                      ? 'bg-emerald-500 group-hover:bg-emerald-400'
                      : 'bg-amber-400 group-hover:bg-amber-300'
                  }`}
                >
                  <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                </span>
                <span
                  aria-hidden="true"
                  className={`absolute -bottom-1 right-0 flex h-5 w-5 items-center justify-center rounded-full border border-[#050608] shadow ${
                    isMusicPage ? 'bg-emerald-500 text-slate-950' : 'bg-amber-500 text-slate-950'
                  }`}
                >
                  {isMusicPage ? (
                    <Disc3 className="h-3 w-3" />
                  ) : (
                    <Clapperboard className="h-3 w-3" />
                  )}
                </span>
              </button>
            </div>
          );
        })()}

      {/* File Edit Bottom Sheet */}
      {editingItem && (
        <FileEditModal
          item={editingItem}
          existingFolders={existingFolderNames}
          playlists={playlists}
          isHiddenFromMusic={
            editingItem.kind === 'audio' &&
            isAudioItemHidden(
              editingItem,
              hiddenAudioIdSet,
              hiddenAudioFolderSet,
              hideShortAudio
            )
          }
          onClose={() => setEditingItem(null)}
          onPlay={handlePlayItem}
          onRename={handleRenameFile}
          onMoveFolder={handleMoveFileFolder}
          onToggleVault={handleToggleVault}
          onToggleHideAudio={
            editingItem.kind === 'audio' ? handleToggleHideAudio : undefined
          }
          onTogglePlaylistItem={handleTogglePlaylistItem}
          onDelete={(id) => handleDeleteFiles([id])}
        />
      )}

      {/* Media Info & Technical Specs Modal */}
      {mediaInfoItem && (
        <MediaInfoModal
          item={mediaInfoItem}
          onClose={() => setMediaInfoItemId(null)}
          onPlay={(target, startSec) => handlePlayItem(target, startSec)}
          onResetProgress={handleResetProgress}
          onMarkWatched={handleMarkWatched}
          onToggleFavorite={handleToggleFavoriteById}
        />
      )}

      {/* Folder Edit Modal */}
      {editingFolderName && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit folder ${editingFolderName}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-4"
          onClick={() => setEditingFolderName(null)}
        >
          <div
            className="mx-sheet-enter glass-dock w-full max-w-sm rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-white">Edit Folder</h2>
              <button
                type="button"
                onClick={() => setEditingFolderName(null)}
                aria-label="Close folder editor"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleFolderRenameSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="edit-folder-name"
                  className="block text-xs font-medium text-slate-200"
                >
                  Folder Name
                </label>
                <input
                  id="edit-folder-name"
                  type="text"
                  value={folderRenameInput}
                  onChange={(e) => setFolderRenameInput(e.target.value)}
                  className="glass-input mt-1.5 h-11 w-full rounded-xl px-3.5 text-sm text-white focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                {confirmFolderDelete ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleFolderDeleteConfirm}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmFolderDelete(false)}
                      className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-3 text-xs text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmFolderDelete(true)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete Folder
                  </button>
                )}

                <button
                  type="submit"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch Move Folder Modal */}
      {showBatchMoveModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Move selected files to folder"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-4"
          onClick={() => setShowBatchMoveModal(false)}
        >
          <div
            className="mx-sheet-enter glass-dock w-full max-w-sm rounded-t-3xl p-5 sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />
            <h2 className="font-display text-base font-bold text-white">
              Move {selectedIds.size} Files to Folder
            </h2>
            <form onSubmit={handleBatchMoveSubmit} className="mt-4 space-y-4">
              <input
                type="text"
                value={batchFolderInput}
                onChange={(e) => setBatchFolderInput(e.target.value)}
                placeholder="Enter destination folder name"
                className="glass-input h-11 w-full rounded-xl px-3.5 text-sm text-white focus:outline-none"
              />
              {existingFolderNames.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {existingFolderNames.slice(0, 6).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setBatchFolderInput(f)}
                      className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/15 cursor-pointer"
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBatchMoveModal(false)}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-4 text-xs text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Move Files
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Network Stream URL Dialog */}
      {showStreamDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Open Network Stream"
          onClick={() => {
            setShowStreamDialog(false);
            setStreamError(null);
          }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-sheet-enter glass-dock w-full max-w-md rounded-t-3xl p-5 shadow-2xl sm:rounded-3xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />
            <h2 className="font-display text-lg font-bold text-white">Open Network Stream</h2>
            <p className="mt-1 text-xs text-slate-300">
              Paste a direct MP4, WebM, HLS (.m3u8), or audio stream URL to launch playback.
            </p>

            <form onSubmit={handleOpenStreamSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="stream-url-input" className="block text-xs font-medium text-slate-200">
                  Stream URL
                </label>
                <input
                  id="stream-url-input"
                  type="url"
                  value={streamUrlInput}
                  onChange={(e) => {
                    setStreamError(null);
                    setStreamUrlInput(e.target.value);
                  }}
                  placeholder="https://example.com/movie.mp4"
                  className="glass-input mt-1.5 h-11 w-full rounded-xl px-3.5 text-sm text-white placeholder:text-slate-400 focus:outline-none"
                />
              </div>

              {streamError && (
                <p className="text-xs font-medium text-rose-300" role="alert">
                  {streamError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowStreamDialog(false);
                    setStreamError(null);
                  }}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 cursor-pointer"
                >
                  Play Stream
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      </div>

      {/* Full Theater / Background Mini Audio & Floating PiP Video Player */}
      {activePlayerItem && (
        <PlayerErrorBoundary
          resetKey={activePlayerItem.id}
          onClose={() => handleClosePlayer(activePlayerItem.resumeSec || 0, activePlayerItem.durationSec)}
        >
          <PlayerModal
            key={activePlayerItem.id}
            item={activePlayerItem}
            settings={settings}
            strings={strings}
            minimized={playerMinimized}
            allMediaItems={allMediaForPlayer}
            queueIds={
              shuffleEnabled && shuffledQueueIds.length > 0 ? shuffledQueueIds : queueIds
            }
            shuffleEnabled={shuffleEnabled}
            repeatMode={repeatMode}
            videoBgPlay={videoBgPlay}
            onMinimizeChange={setPlayerMinimized}
            onToggleShuffle={handleToggleShuffle}
            onCycleRepeat={() => setRepeatMode((prev) => cycleRepeatMode(prev))}
            onToggleVideoBgPlay={() => setVideoBgPlay((prev) => !prev)}
            onPrevTrack={(currentSec) => handleSwitchTrack('prev', false, currentSec)}
            onNextTrack={(currentSec, isAuto) => handleSwitchTrack('next', isAuto, currentSec)}
            onPlayItemFromQueue={handlePlayItemFromQueue}
            onMoveQueueItem={handleMoveQueueItem}
            onRemoveFromQueue={handleRemoveFromQueue}
            onClearQueue={() => {
              setQueueIds((prev) => clearUpcomingQueue(prev, activePlayerId ?? undefined));
              setShuffledQueueIds((prev) => clearUpcomingQueue(prev, activePlayerId ?? undefined));
            }}
            onAddBookmark={handleAddBookmark}
            onRemoveBookmark={handleRemoveBookmark}
            onToggleFavorite={handleToggleFavoriteById}
            onProgressUpdate={handlePlayerProgressUpdate}
            dspState={dspState}
            onDspStateChange={setDspState}
            onOpenAudioStudio={() => setShowAudioStudio(true)}
            onAnalyserReady={setPlaybackAnalyser}
            activeAudioTrackIndex={
              activePlayerId?.startsWith('movie:') ? activeMovieAudioIdx : undefined
            }
            onSwitchBuiltInAudioTrack={
              activePlayerId?.startsWith('movie:') ? handleSwitchMovieAudioTrack : undefined
            }
            movieSourceLabel={
              activePlayerId?.startsWith('movie:') && activeMovieCandidates[activeMovieCandidateIdx]
                ? formatMovieSourceShortLabel(
                    activeMovieCandidates[activeMovieCandidateIdx],
                    activeMovieCandidateIdx,
                    activeMovieCandidates.length
                  )
                : undefined
            }
            movieSourceCount={
              activePlayerId?.startsWith('movie:') ? activeMovieCandidates.length : undefined
            }
            isSwitchingMovieSource={
              activePlayerId?.startsWith('movie:') ? isSwitchingMovieSource : false
            }
            activeTorrentInfoHash={
              activePlayerId?.startsWith('movie:') ? activeMovieTorrentHash ?? undefined : undefined
            }
            onSwitchMovieSource={
              activePlayerId?.startsWith('movie:') && activeMovieCandidates.length > 1
                ? handleSwitchMovieSource
                : undefined
            }
            onSyncNativeTrack={handleSyncNativeTrack}
            registerExitHandler={registerPlayerExitHandler}
            onClose={handleClosePlayer}
          />
        </PlayerErrorBoundary>
      )}

      {/* Full Audio DSP Mastering Studio */}
      <AudioStudioModal
        isOpen={showAudioStudio}
        dspState={dspState}
        activePlaybackAnalyser={playbackAnalyser}
        onChangeDspState={setDspState}
        onClose={() => setShowAudioStudio(false)}
      />
    </div>
  );
}
