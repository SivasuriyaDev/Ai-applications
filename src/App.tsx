import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Check,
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
  clampResumePosition,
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
  resolveAdjacentQueueItemId,
  selectLastResumeAudio,
  selectLastResumeVideo,
  setVaultStateForItems,
  sortMediaItems,
  toggleFavoriteItem,
  toggleItemInPlaylist,
  toggleStringInList,
} from './utils/playerState';
import {
  deleteMediaBlobs,
  loadMediaBlobUrl,
  loadSavedMediaLibrary,
  saveMediaBlob,
  saveMediaLibrary,
} from './utils/mediaStorage';
import {
  ALL_AUDIO_FORMATS_LABEL,
  attachSidecarSubtitlesFromEntries,
  buildMediaItemsFromScannedFiles,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  saveDirectoryHandle,
  scanDirectoryHandleRecursive,
  type ScannedFileEntry,
} from './utils/storageScanner';
import { formatDuration, formatFileSize } from './utils/subtitles';
import { BottomDock } from './components/BottomDock';
import { FileEditModal } from './components/FileEditModal';
import { MediaCard } from './components/MediaCard';
import { MediaInfoModal } from './components/MediaInfoModal';
import { PlayerModal } from './components/PlayerModal';
import { QuickCommandBar } from './components/QuickCommandBar';
import { VaultGate } from './components/VaultGate';
import { SettingsView } from './components/SettingsView';
import { AudioStudioModal } from './components/audio/AudioStudioModal';
import { createDefaultDspState, type DspEngineState } from './utils/dspEngine';
import {
  computeLibraryOverviewStats,
  formatRemainingTime,
  matchesSmartLibraryFilter,
  type SmartLibraryFilter,
} from './utils/cinemaStudio';

const STORAGE_PROGRESS_KEY = 'mx_studio_progress_v1';
const STORAGE_VAULT_IDS_KEY = 'mx_studio_vault_ids_v1';
const STORAGE_VAULT_PIN_KEY = 'mx_studio_vault_pin_v1';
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

const DEFAULT_SETTINGS: PlayerSettings = {
  language: 'en',
  theme: 'dark',
  defaultDecoder: 'HW+',
  bufferProfile: 'smooth',
  seekStepSec: 10,
  autoScanStorage: true,
  resumePlayback: true,
  preferredAudioLanguage: 'Tamil',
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
      return saved ? { ...DEFAULT_SETTINGS, ...saved } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [dspState, setDspState] = useState<DspEngineState>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_DSP_STATE_KEY) || 'null');
      if (saved && Array.isArray(saved.eqGains) && saved.eqGains.length === 10) {
        return { ...createDefaultDspState(), ...saved };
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
      const savedLibrary = loadSavedMediaLibrary();
      const alreadySeeded = localStorage.getItem(STORAGE_SEEDED_KEY) === '1';
      const baseList =
        savedLibrary.length > 0 ? savedLibrary : alreadySeeded ? [] : DEMO_MEDIA;
      if (!alreadySeeded) {
        localStorage.setItem(STORAGE_SEEDED_KEY, '1');
      }
      const savedProgress = JSON.parse(
        localStorage.getItem(STORAGE_PROGRESS_KEY) || '{}'
      ) as Record<string, number>;
      const savedVaultIds = JSON.parse(
        localStorage.getItem(STORAGE_VAULT_IDS_KEY) || 'null'
      ) as string[] | null;

      return baseList.map((item) => ({
        ...item,
        resumeSec: savedProgress[item.id] ?? item.resumeSec,
        isPrivate: savedVaultIds ? savedVaultIds.includes(item.id) : item.isPrivate,
      }));
    } catch {
      return DEMO_MEDIA;
    }
  });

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
      return ['studio-alpine-observatory', 'studio-tokyo-rain', 'studio-dune-eclipse'];
    } catch {
      return ['studio-alpine-observatory', 'studio-tokyo-rain', 'studio-dune-eclipse'];
    }
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('folders');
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
  const [connectedFolderName, setConnectedFolderName] = useState<string | null>(null);
  const [detectedFileCount, setDetectedFileCount] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  // Vault state & modals
  const [vaultPin, setVaultPin] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_VAULT_PIN_KEY) || '1234';
    } catch {
      return '1234';
    }
  });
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
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [videoBgPlay, setVideoBgPlay] = useState(false);
  const [playHistoryIds, setPlayHistoryIds] = useState<string[]>([]);
  const [showStreamDialog, setShowStreamDialog] = useState(false);
  const [streamUrlInput, setStreamUrlInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const strings = TRANSLATIONS[settings.language];

  const activePlayerItem = useMemo(() => {
    if (!activePlayerId) return null;
    return mediaList.find((m) => m.id === activePlayerId) ?? activePlayerFallback;
  }, [activePlayerId, mediaList, activePlayerFallback]);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  // Rehydrate locally persisted IndexedDB blobs for saved library & vaulted files
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const itemsNeedingBlob = mediaList.filter((m) => m.isLocalUpload && !m.sourceUrl);
      if (itemsNeedingBlob.length === 0) return;

      const resolvedEntries = await Promise.all(
        itemsNeedingBlob.map(async (item) => ({
          id: item.id,
          url: await loadMediaBlobUrl(item.id),
        }))
      );
      if (cancelled) return;

      const urlMap = new Map<string, string>();
      for (const entry of resolvedEntries) {
        if (entry.url) urlMap.set(entry.id, entry.url);
      }
      if (urlMap.size > 0) {
        setMediaList((prev) =>
          prev.map((item) => {
            const url = urlMap.get(item.id);
            return url ? { ...item, sourceUrl: url } : item;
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
            mergeScannedEntries(entries, handle.name, false);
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
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore
    }
    const root = document.documentElement;
    if (settings.theme === 'light') {
      root.classList.remove('dark');
      root.classList.add('light');
      root.setAttribute('data-theme', 'light');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      root.setAttribute('data-theme', 'dark');
    }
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
    saveMediaLibrary(mediaList);
    try {
      const progressMap: Record<string, number> = {};
      const vaultIds: string[] = [];
      for (const item of mediaList) {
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
  }, [mediaList]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_VAULT_PIN_KEY, vaultPin);
    } catch {
      // Ignore
    }
  }, [vaultPin]);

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

  const showTimedNotice = (msg: string, ms = 4000) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setScanNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setScanNotice(null);
      noticeTimerRef.current = null;
    }, ms);
  };

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setSelectedFolder(null);
    setSelectedMusicFolder(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const mergeScannedEntries = async (
    entries: ScannedFileEntry[],
    rootName: string,
    switchToFolders = true
  ) => {
    const rawItems = buildMediaItemsFromScannedFiles(entries);
    if (rawItems.length === 0) {
      showTimedNotice(`Scanned "${rootName}" — no supported video or audio files found.`);
      return;
    }
    const newItems = await attachSidecarSubtitlesFromEntries(rawItems, entries);
    setConnectedFolderName(rootName);
    setDetectedFileCount(newItems.length);
    setMediaList((prev) => {
      const existingKeys = new Set(prev.map((m) => `${m.folder}/${m.filename}`));
      const unique = newItems.filter(
        (item) => !existingKeys.has(`${item.folder}/${item.filename}`)
      );
      return [...unique, ...prev];
    });
    if (switchToFolders) {
      setActiveTab('folders');
      setSelectedFolder(null);
    }
    const folderCount = new Set(newItems.map((i) => i.folder)).size;
    showTimedNotice(
      `Auto-detected ${newItems.length} files across ${folderCount} folders in "${rootName}".`,
      5000
    );
  };

  const handleScanStorageFolder = async () => {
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
        mergeScannedEntries(entries, dirHandle.name, true);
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
        mergeScannedEntries(entries, savedDirHandle.name, true);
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
    await clearSavedDirectoryHandle();
    setSavedDirHandle(null);
    setConnectedFolderName(null);
    setDetectedFileCount(0);
    showTimedNotice('Saved storage connection cleared.');
  };

  const handleFolderInputFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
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

    mergeScannedEntries(entries, rootFolder, true);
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
    const rawAdded = buildMediaItemsFromScannedFiles(entries).map((item) => ({
      ...item,
      isPrivate: targetPrivate,
    }));
    const added = await attachSidecarSubtitlesFromEntries(rawAdded, entries);

    if (added.length > 0) {
      await Promise.all(
        added.map((item) => {
          const matchingFile = fileArray.find((f) => f.name === item.filename);
          return matchingFile ? saveMediaBlob(item.id, matchingFile) : Promise.resolve();
        })
      );
      setMediaList((prev) => [...added, ...prev]);
      if (targetPrivate) {
        showTimedNotice(
          `Added ${added.length} file${added.length > 1 ? 's' : ''} directly to Private Vault.`
        );
      } else {
        handlePlayItem(added[0]);
      }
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

  const handleDeleteFiles = (ids: string[]) => {
    const idSet = new Set(ids);
    mediaList.forEach((item) => {
      if (idSet.has(item.id) && item.sourceUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(item.sourceUrl);
      }
    });
    void deleteMediaBlobs(ids);
    setMediaList((prev) => deleteMediaItems(prev, idSet));
    setQueueIds((prev) => prev.filter((id) => !idSet.has(id)));
    if (activePlayerId && idSet.has(activePlayerId)) {
      setActivePlayerId(null);
      setActivePlayerFallback(null);
      setPlayerMinimized(false);
    }
    if (lastPlayedVideoId && idSet.has(lastPlayedVideoId)) {
      setLastPlayedVideoId(null);
    }
    if (lastPlayedAudioId && idSet.has(lastPlayedAudioId)) {
      setLastPlayedAudioId(null);
    }
    setSelectedIds(new Set());
    setSelectionMode(false);
    showTimedNotice(`Deleted ${ids.length} ${ids.length === 1 ? 'file' : 'files'}.`);
  };

  const handleToggleVault = (target: MediaItem) => {
    const nextPrivate = !target.isPrivate;
    setMediaList((prev) => setVaultStateForItems(prev, [target.id], nextPrivate));
    showTimedNotice(
      nextPrivate
        ? `Moved "${target.title}" to Private Vault.`
        : `Unhid "${target.title}" back to library.`
    );
  };

  const handleToggleFavoriteById = (itemId: string) => {
    setMediaList((prev) => toggleFavoriteItem(prev, itemId));
  };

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

  const handleEnqueueNext = (item: MediaItem) => {
    setQueueIds((prev) => enqueueNextItem(prev, item.id, activePlayerId ?? undefined));
    showTimedNotice(`Added "${item.title}" to Up Next queue.`);
  };

  const handleRemoveFromQueue = (itemId: string) => {
    setQueueIds((prev) => removeFromQueue(prev, itemId));
  };

  const clearFolderLongPress = () => {
    if (folderLongPressTimerRef.current !== null) {
      window.clearTimeout(folderLongPressTimerRef.current);
      folderLongPressTimerRef.current = null;
    }
    folderLongPressOriginRef.current = null;
  };

  const startFolderLongPress = (folderName: string, e: React.PointerEvent<HTMLElement>) => {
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

  const handleToggleHideAudio = (target: MediaItem) => {
    const currentlyHidden = isAudioItemHidden(
      target,
      hiddenAudioIdSet,
      hiddenAudioFolderSet,
      hideShortAudio
    );
    if (currentlyHidden) {
      if (hiddenAudioIdSet.has(target.id)) {
        setHiddenAudioIds((prev) => toggleStringInList(prev, target.id));
      }
      if (hiddenAudioFolderSet.has(target.folder)) {
        setHiddenAudioFolders((prev) => prev.filter((f) => f !== target.folder));
      }
      if (hideShortAudio && isUnwantedAudioClip(target)) {
        setHideShortAudio(false);
      }
      showTimedNotice(`Restored "${target.title}" to Music library.`);
    } else {
      setHiddenAudioIds((prev) => toggleStringInList(prev, target.id));
      showTimedNotice(`Hidden "${target.title}" from Music.`);
    }
  };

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

  const handleToggleSelectItem = (target: MediaItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(target.id)) next.delete(target.id);
      else next.add(target.id);
      return next;
    });
  };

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

  const handlePlayItem = (
    item: MediaItem,
    overrideStartSec?: number,
    contextItems?: MediaItem[]
  ) => {
    const playedAt = Date.now();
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

    if (contextItems && contextItems.length > 0) {
      const nextQueue = contextItems.map((m) => m.id);
      setQueueIds(nextQueue.includes(item.id) ? nextQueue : [item.id, ...nextQueue]);
    } else if (!queueIds.includes(item.id)) {
      const folderSiblings = mediaList
        .filter((m) => !m.isPrivate && m.kind === item.kind && m.folder === item.folder)
        .map((m) => m.id);
      if (folderSiblings.length > 0) {
        setQueueIds(folderSiblings.includes(item.id) ? folderSiblings : [item.id, ...folderSiblings]);
      } else {
        setQueueIds([item.id]);
      }
    }

    setPlayHistoryIds([]);
    setActivePlayerId(item.id);
    setActivePlayerFallback(resolvedItem);
    setPlayerMinimized(false);
  };

  const handleSwitchTrack = (
    direction: 'next' | 'prev',
    isAutoAdvance: boolean,
    currentSec: number
  ) => {
    if (!activePlayerId) return;
    const prevId = activePlayerId;
    setMediaList((prev) =>
      prev.map((m) => (m.id === prevId ? { ...m, resumeSec: currentSec } : m))
    );

    const activeQueue =
      queueIds.length > 0
        ? queueIds
        : mediaList
            .filter(
              (m) =>
                !m.isPrivate &&
                activePlayerItem &&
                m.kind === activePlayerItem.kind &&
                m.folder === activePlayerItem.folder
            )
            .map((m) => m.id);

    let targetId: string | null = null;
    if (direction === 'prev' && shuffleEnabled && playHistoryIds.length > 0) {
      const historyCopy = [...playHistoryIds];
      while (historyCopy.length > 0) {
        const candidate = historyCopy.pop()!;
        if (mediaList.some((m) => m.id === candidate)) {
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
        { isAutoAdvance }
      );
    }

    if (!targetId) return;

    if (direction === 'next' && targetId !== prevId) {
      setPlayHistoryIds((prev) => [...prev.slice(-24), prevId]);
    }

    const nextItem = mediaList.find((m) => m.id === targetId);
    if (!nextItem) return;

    const playedAt = Date.now();
    setMediaList((prev) =>
      prev.map((m) => (m.id === nextItem.id ? { ...m, lastPlayedAt: playedAt } : m))
    );
    if (!nextItem.isPrivate) {
      if (nextItem.kind === 'audio') {
        setLastPlayedAudioId(nextItem.id);
      } else {
        setLastPlayedVideoId(nextItem.id);
      }
    }
    setActivePlayerId(nextItem.id);
    setActivePlayerFallback({ ...nextItem, resumeSec: 0, lastPlayedAt: playedAt });
  };

  const handlePlayerProgressUpdate = (
    itemId: string,
    currentSec: number,
    realDurationSec?: number
  ) => {
    const updatedAt = Date.now();
    setMediaList((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const nextDuration =
          typeof realDurationSec === 'number' && Number.isFinite(realDurationSec) && realDurationSec > 1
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
  };

  const handleClosePlayer = (resumeSec: number, realDurationSec?: number) => {
    if (activePlayerId) {
      const targetId = activePlayerId;
      const closedAt = Date.now();
      setMediaList((prev) =>
        prev.map((item) => {
          if (item.id !== targetId) return item;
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
    setActivePlayerId(null);
    setActivePlayerFallback(null);
    setPlayerMinimized(false);
  };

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
        folder.items.some((item) => item.title.toLowerCase().includes(queryLower))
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
          (queryLower === '' || item.title.toLowerCase().includes(queryLower))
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
      case 'vault':
        return {
          title: 'Private Vault',
          count: isVaultUnlocked ? `${vaultItems.length} hidden` : 'PIN Protected',
        };
      case 'settings':
        return { title: strings.settingsTitle, count: 'Engine & APK' };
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

  const showCollectionStrip =
    (activeTab === 'folders' || activeTab === 'music') &&
    publicLibraryItems.length > 0;

  const spotlightLead = continueWatchingItems[0] ?? null;
  const spotlightRest = continueWatchingItems.slice(1);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        void addLocalFiles(e.dataTransfer.files, activeTab === 'vault' && isVaultUnlocked);
      }}
      className={`mx-app-shell relative min-h-screen overflow-x-hidden bg-[#08090D] text-slate-100 ${
        activePlayerItem && playerMinimized ? 'pb-56 sm:pb-44' : 'pb-40'
      }`}
    >
      {/* Subtle Screening Room Projection Vignette */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute inset-x-0 top-0 h-[420px]"
          style={{
            background:
              settings.theme === 'light'
                ? 'radial-gradient(ellipse 70% 55% at 22% 0%, rgba(245, 158, 11, 0.10), rgba(14, 165, 233, 0.06) 45%, transparent 78%)'
                : 'radial-gradient(ellipse 70% 55% at 22% 0%, rgba(245, 158, 11, 0.08), rgba(34, 211, 238, 0.04) 45%, transparent 78%)',
          }}
        />
      </div>

      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.alac,.wma,.ogg,.oga,.aac,.m4a,.wav,.ape,.wv,.mka,.amr,.aiff,.srt,.vtt,.ass,.ssa,.sub"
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
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.alac,.wma,.ogg,.oga,.aac,.m4a,.wav,.ape,.wv,.mka,.amr,.aiff"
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
          handleFolderInputFiles(e.target.files);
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

      <main className="relative mx-auto max-w-7xl px-3.5 pt-6 sm:px-6 sm:pt-8">
        {/* Editorial Top Header */}
        <header className="mb-5 flex flex-wrap items-end justify-between gap-2 px-0.5">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-bold uppercase tracking-[0.22em] text-amber-400">
              MX Studio
            </p>
            <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl truncate">
              {topTitleInfo.title}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-slate-300 tabular-nums">
            <span>{topTitleInfo.count}</span>
            {activeTab !== 'settings' && libraryOverviewStats.totalSizeBytes > 0 && (
              <span className="hidden text-slate-400 sm:inline">
                · {formatFileSize(libraryOverviewStats.totalSizeBytes)}
              </span>
            )}
            {connectedFolderName && (
              <span className="text-amber-300">· {connectedFolderName}</span>
            )}
          </div>
        </header>

        {/* Upgraded Quick Command Bar: Instant Search (/ & Ctrl+K), Sort, View, DSP Studio, Theme & Smart Filters */}
        {showCollectionStrip && (
          <QuickCommandBar
            searchQuery={searchQuery}
            searchPlaceholder={strings.searchPlaceholder}
            sortField={sortField}
            viewMode={viewMode}
            theme={settings.theme}
            libraryFilter={libraryFilter}
            playlists={playlists}
            stats={libraryOverviewStats}
            showMediaTypeFilters={activeTab === 'folders'}
            onSearchChange={setSearchQuery}
            onSortChange={setSortField}
            onViewModeChange={setViewMode}
            onThemeChange={(theme) => updateSettings({ theme })}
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
          <section aria-label="Folders library" className="space-y-6">
            {selectedFolder === null &&
              libraryFilter === 'all' &&
              queryLower === '' &&
              spotlightLead && (
                <div
                  aria-label="Continue Watching Spotlight"
                  className="glass-panel overflow-hidden rounded-3xl border-amber-400/20 p-4 sm:p-5"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-400">
                      Continue Watching
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {spotlightLead.resolution} · {spotlightLead.codec}
                    </span>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-start">
                    {/* Primary Resume Hero */}
                    <div className="mx-keep-dark group relative min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0A0C12]">
                      <div className="relative flex min-h-[216px] w-full flex-col justify-end sm:min-h-[224px]">
                        {spotlightLead.thumbnailUrl ? (
                          <img
                            src={spotlightLead.thumbnailUrl}
                            alt={spotlightLead.title}
                            className="absolute inset-0 h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#171E2E] to-[#0B0D13]">
                            <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/35 bg-amber-500/14 text-amber-300 shadow-lg">
                              <Clapperboard className="h-7 w-7" aria-hidden="true" />
                            </span>
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-[#08090D] via-[#08090D]/55 to-transparent" />

                        <div className="relative z-10 min-w-0 p-3.5 sm:p-4">
                          <h2 className="font-display text-base font-bold text-white line-clamp-2 sm:truncate sm:text-lg">
                            {spotlightLead.title}
                          </h2>
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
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
                                        stroke="rgba(255,255,255,0.16)"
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
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              {spotlightLead.bookmarks.slice(0, 3).map((bm) => (
                                <button
                                  key={bm.id}
                                  type="button"
                                  onClick={() => handlePlayItem(spotlightLead, bm.timeSec)}
                                  className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-lg border border-white/15 bg-black/65 px-2 py-1 font-mono text-[10px] text-amber-200 transition-colors hover:border-amber-400/50 hover:bg-amber-500/20 cursor-pointer"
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
                      <div className="h-1 w-full bg-white/10">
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

                    {/* Secondary Resume Queue */}
                    {spotlightRest.length > 0 && (
                      <div className="flex min-w-0 flex-col gap-3">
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
                              className="glass-card group flex w-full min-w-0 items-center gap-3 rounded-2xl p-3 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-amber-400/45 cursor-pointer"
                            >
                              <div className="mx-keep-dark relative h-16 w-20 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0A0C12] sm:w-24">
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
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-300 transition-colors group-hover:bg-amber-500 group-hover:text-slate-950">
                                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" aria-hidden="true" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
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
                      : 'No device folders scanned yet'}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                    {searchQuery || libraryFilter !== 'all'
                      ? 'Clear your active search or collection filter, or add files to this view.'
                      : 'Use the Add button in the bottom dock to scan your storage folders, open local video/audio files, or play a network stream.'}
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
                          {strings.connectStorageBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                        >
                          <Upload className="h-4 w-4 text-amber-300" aria-hidden="true" />
                          {strings.openFileBtn}
                        </button>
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
                        className={`glass-card group relative flex items-center gap-2 rounded-2xl p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-amber-400/45 sm:p-4 ${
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
                      onPlay={(target) => handlePlayItem(target, undefined, activeFolderItems)}
                      onToggleVault={handleToggleVault}
                      onToggleFavorite={(target) => handleToggleFavoriteById(target.id)}
                      onEnqueueNext={handleEnqueueNext}
                      onShowInfo={(target) => setMediaInfoItemId(target.id)}
                      onEdit={setEditingItem}
                      onDelete={(id) => handleDeleteFiles([id])}
                    />
                  ))}
                </div>

                {/* Bottom-placed Folder Navigation & Edit Controls */}
                <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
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
                <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 sm:px-4">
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
                        : hiddenMusicCount > 0
                        ? `${hiddenMusicCount} audio ${hiddenMusicCount === 1 ? 'file is' : 'files are'} hidden`
                        : 'No local audio tracks scanned yet'}
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                      {hiddenMusicCount > 0 && !showHiddenMusic
                        ? 'Short voice notes, ringtones, or tracks you hid are filtered out. Switch to Viewing Hidden to restore any track.'
                        : ALL_AUDIO_FORMATS_LABEL.join(' · ')}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                      {hiddenMusicCount > 0 && !showHiddenMusic ? (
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
                            {strings.connectStorageBtn}
                          </button>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] cursor-pointer"
                          >
                            <Upload className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                            {strings.openFileBtn}
                          </button>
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
                          className={`glass-card group relative flex items-center gap-2 rounded-2xl p-3.5 transition-all duration-150 hover:-translate-y-0.5 hover:border-emerald-400/45 sm:p-4 ${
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
                            <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/18 to-cyan-500/8 text-emerald-300 shadow-inner">
                              <Disc3 className="h-6 w-6" aria-hidden="true" />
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
                          onPlay={(target) =>
                            handlePlayItem(target, undefined, activeMusicFolderItems)
                          }
                          onToggleVault={handleToggleVault}
                          onToggleFavorite={(target) => handleToggleFavoriteById(target.id)}
                          onEnqueueNext={handleEnqueueNext}
                          onToggleHideAudio={handleToggleHideAudio}
                          onShowInfo={(target) => setMediaInfoItemId(target.id)}
                          onEdit={setEditingItem}
                          onDelete={(id) => handleDeleteFiles([id])}
                        />
                      ))}
                    </div>

                    <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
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

            <div className="glass-panel rounded-2xl px-4 py-3 text-xs text-slate-300">
              {ALL_AUDIO_FORMATS_LABEL.join(' · ')}
            </div>
          </section>
        )}

        {/* Tab 3: Usable Private Vault */}
        {activeTab === 'vault' && (
          <section aria-label="Private Vault">
            <VaultGate
              expectedPin={vaultPin}
              isUnlocked={isVaultUnlocked}
              itemCount={vaultItems.length}
              videoCount={vaultVideoCount}
              audioCount={vaultAudioCount}
              totalSizeBytes={vaultTotalSizeBytes}
              showChangePinModal={showChangePinModal}
              showLibraryPickerModal={showVaultLibraryPicker}
              publicLibraryItems={publicLibraryItems}
              onCloseChangePinModal={() => setShowChangePinModal(false)}
              onCloseLibraryPickerModal={() => setShowVaultLibraryPicker(false)}
              onAddLibraryItemsToVault={handleAddLibraryItemsToVault}
              onUnlock={() => setIsVaultUnlocked(true)}
              onUpdatePin={setVaultPin}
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
                    Import private videos or audio directly into the Vault using the bottom bar, or move files from your public library.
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
                      onPlay={(target) => handlePlayItem(target, undefined, vaultItems)}
                      onToggleVault={handleToggleVault}
                      onToggleFavorite={(target) => handleToggleFavoriteById(target.id)}
                      onShowInfo={(target) => setMediaInfoItemId(target.id)}
                      onEdit={setEditingItem}
                      onDelete={(id) => handleDeleteFiles([id])}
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
            hasSavedStorageHandle={Boolean(savedDirHandle)}
            activeDspProfileName={dspState.profileId}
            onOpenAudioStudio={() => setShowAudioStudio(true)}
            onUpdateSettings={updateSettings}
            onScanStorageFolder={handleScanStorageFolder}
            onRescanSavedStorage={handleRescanSavedStorage}
            onDisconnectStorage={handleDisconnectStorage}
          />
        )}
      </main>

      {/* Bottom Dock */}
      <BottomDock
        activeTab={activeTab}
        strings={strings}
        searchQuery={searchQuery}
        sortField={sortField}
        viewMode={viewMode}
        language={settings.language}
        theme={settings.theme}
        selectionMode={selectionMode}
        selectedCount={selectedIds.size}
        canSelectInCurrentView={canSelectInCurrentView}
        isVaultUnlocked={isVaultUnlocked}
        vaultItemCount={vaultItems.length}
        hasSavedStorage={Boolean(savedDirHandle)}
        isScanning={isScanning}
        libraryFilter={libraryFilter}
        playlists={playlists}
        onSelectTab={handleSelectTab}
        onSearchChange={setSearchQuery}
        onSortChange={setSortField}
        onViewModeChange={setViewMode}
        onLanguageChange={(lang) => updateSettings({ language: lang })}
        onThemeChange={(theme) => updateSettings({ theme })}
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

          const isLightUi = settings.theme === 'light';

          return (
            <div className="group fixed bottom-20 right-3.5 z-30 flex items-center gap-2.5 sm:bottom-24 sm:right-6">
              <div
                className={`pointer-events-none hidden max-w-[220px] flex-col rounded-2xl border px-3.5 py-2 text-right shadow-xl backdrop-blur-xl lg:group-hover:flex ${
                  isLightUi
                    ? 'border-slate-900/12 bg-white/95 text-slate-900'
                    : 'border-white/15 bg-[#111520]/95 text-white'
                }`}
              >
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
                className={`relative flex h-14 w-14 items-center justify-center rounded-full border backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 cursor-pointer ${
                  isLightUi
                    ? 'border-slate-900/12 bg-white/95 shadow-[0_14px_34px_-8px_rgba(15,23,42,0.28)]'
                    : 'mx-keep-dark border-white/15 bg-[#111520]/95 shadow-2xl shadow-black/50'
                }`}
              >
                {contextualResumeItem.thumbnailUrl && (
                  <img
                    src={contextualResumeItem.thumbnailUrl}
                    alt=""
                    className={`pointer-events-none absolute inset-1.5 h-[calc(100%-0.75rem)] w-[calc(100%-0.75rem)] rounded-full object-cover ${
                      isLightUi ? 'opacity-20' : 'opacity-35'
                    }`}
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
                    stroke={isLightUi ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.14)'}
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
                  className={`absolute -bottom-1 right-0 flex h-5 w-5 items-center justify-center rounded-full border shadow ${
                    isLightUi ? 'border-white' : 'border-[#08090D]'
                  } ${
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-md sm:items-center sm:p-4"
        >
          <div className="mx-sheet-enter glass-dock w-full max-w-md rounded-t-3xl p-5 shadow-2xl sm:rounded-3xl sm:p-6">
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

      {/* Full Theater / Background Mini Audio & Floating PiP Video Player */}
      {activePlayerItem && (
        <PlayerModal
          key={activePlayerItem.id}
          item={activePlayerItem}
          settings={settings}
          strings={strings}
          minimized={playerMinimized}
          allMediaItems={mediaList}
          queueIds={queueIds}
          shuffleEnabled={shuffleEnabled}
          repeatMode={repeatMode}
          videoBgPlay={videoBgPlay}
          onMinimizeChange={setPlayerMinimized}
          onToggleShuffle={() => setShuffleEnabled((prev) => !prev)}
          onCycleRepeat={() => setRepeatMode((prev) => cycleRepeatMode(prev))}
          onToggleVideoBgPlay={() => setVideoBgPlay((prev) => !prev)}
          onPrevTrack={(currentSec) => handleSwitchTrack('prev', false, currentSec)}
          onNextTrack={(currentSec, isAuto) => handleSwitchTrack('next', isAuto, currentSec)}
          onPlayItemFromQueue={(next) => handlePlayItem(next)}
          onRemoveFromQueue={handleRemoveFromQueue}
          onClearQueue={() => setQueueIds([])}
          onAddBookmark={handleAddBookmark}
          onRemoveBookmark={handleRemoveBookmark}
          onToggleFavorite={handleToggleFavoriteById}
          onProgressUpdate={handlePlayerProgressUpdate}
          dspState={dspState}
          onDspStateChange={setDspState}
          onOpenAudioStudio={() => setShowAudioStudio(true)}
          onAnalyserReady={setPlaybackAnalyser}
          onToggleTheme={() =>
            updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
          }
          onClose={handleClosePlayer}
        />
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
