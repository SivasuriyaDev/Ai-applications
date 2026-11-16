import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  ChevronRight,
  Film,
  Folder,
  FolderSearch,
  Globe,
  Languages,
  LayoutGrid,
  List,
  Lock,
  Music,
  Radio,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { DEMO_MEDIA } from './data/demoMedia';
import { APP_LANGUAGES, TRANSLATIONS } from './i18n/translations';
import type {
  ActiveTab,
  AppLanguage,
  MediaItem,
  PlayerSettings,
  SortField,
} from './types/media';
import { groupMediaByFolder, sortMediaItems } from './utils/playerState';
import {
  ALL_AUDIO_FORMATS_LABEL,
  buildMediaItemsFromScannedFiles,
  clearSavedDirectoryHandle,
  loadSavedDirectoryHandle,
  saveDirectoryHandle,
  scanDirectoryHandleRecursive,
  type ScannedFileEntry,
} from './utils/storageScanner';
import { formatDuration, formatFileSize } from './utils/subtitles';
import { TopBar } from './components/TopBar';
import { MediaCard } from './components/MediaCard';
import { PlayerModal } from './components/PlayerModal';
import { VaultGate } from './components/VaultGate';
import { SettingsView } from './components/SettingsView';
import { SpotifyMusicView } from './components/SpotifyMusicView';
import { DownloaderView } from './components/DownloaderView';

const STORAGE_PROGRESS_KEY = 'mx_studio_progress_v1';
const STORAGE_VAULT_IDS_KEY = 'mx_studio_vault_ids_v1';
const STORAGE_VAULT_PIN_KEY = 'mx_studio_vault_pin_v1';
const STORAGE_SETTINGS_KEY = 'mx_studio_settings_v1';

const DEFAULT_SETTINGS: PlayerSettings = {
  language: 'en',
  defaultDecoder: 'HW+',
  bufferProfile: 'smooth',
  seekStepSec: 10,
  autoScanStorage: true,
  resumePlayback: true,
  preferredAudioLanguage: 'Tamil',
};

interface PermissionDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [settings, setSettings] = useState<PlayerSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_SETTINGS_KEY) || 'null');
      return saved ? { ...DEFAULT_SETTINGS, ...saved } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const [mediaList, setMediaList] = useState<MediaItem[]>(() => {
    try {
      const savedProgress = JSON.parse(
        localStorage.getItem(STORAGE_PROGRESS_KEY) || '{}'
      ) as Record<string, number>;
      const savedVaultIds = JSON.parse(
        localStorage.getItem(STORAGE_VAULT_IDS_KEY) || 'null'
      ) as string[] | null;

      return DEMO_MEDIA.map((item) => ({
        ...item,
        resumeSec: savedProgress[item.id] ?? item.resumeSec,
        isPrivate: savedVaultIds ? savedVaultIds.includes(item.id) : item.isPrivate,
      }));
    } catch {
      return DEMO_MEDIA;
    }
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('folders');
  const [musicSubTab, setMusicSubTab] = useState<'spotify' | 'local'>('spotify');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Batch multi-select mode
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Persistent storage folder handle & auto-scan state
  const [savedDirHandle, setSavedDirHandle] = useState<PermissionDirectoryHandle | null>(null);
  const [connectedFolderName, setConnectedFolderName] = useState<string | null>(null);
  const [detectedFileCount, setDetectedFileCount] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const [vaultPin, setVaultPin] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_VAULT_PIN_KEY) || '1234';
    } catch {
      return '1234';
    }
  });
  const [isVaultUnlocked, setIsVaultUnlocked] = useState(false);

  const [activePlayerItem, setActivePlayerItem] = useState<MediaItem | null>(null);
  const [playerMinimized, setPlayerMinimized] = useState(false);
  const [showStreamDialog, setShowStreamDialog] = useState(false);
  const [streamUrlInput, setStreamUrlInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const strings = TRANSLATIONS[settings.language];

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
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
  }, [settings]);

  useEffect(() => {
    try {
      const progressMap: Record<string, number> = {};
      const vaultIds: string[] = [];
      for (const item of mediaList) {
        if (item.resumeSec > 0) {
          progressMap[item.id] = Math.round(item.resumeSec);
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

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setSelectedFolder(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const mergeScannedEntries = (
    entries: ScannedFileEntry[],
    rootName: string,
    switchToFolders = true
  ) => {
    const newItems = buildMediaItemsFromScannedFiles(entries);
    if (newItems.length === 0) {
      setScanNotice(`Scanned "${rootName}" — no supported video or audio files found.`);
      return;
    }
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
    setScanNotice(
      `Auto-detected ${newItems.length} files across ${folderCount} folders in "${rootName}".`
    );
    window.setTimeout(() => setScanNotice(null), 5000);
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
    setScanNotice('Saved storage connection cleared.');
    window.setTimeout(() => setScanNotice(null), 3000);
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

  const addLocalFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const entries: ScannedFileEntry[] = Array.from(files).map((file) => ({
      file,
      folderName: file.type.startsWith('audio/') ? 'Local Audio' : 'Local Imports',
    }));
    const added = buildMediaItemsFromScannedFiles(entries);
    if (added.length > 0) {
      setMediaList((prev) => [...added, ...prev]);
      setActivePlayerItem(added[0]);
      setPlayerMinimized(false);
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
      const title =
        parsed.pathname.split('/').filter(Boolean).pop() || 'Network Stream';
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
      setActivePlayerItem(streamItem);
      setPlayerMinimized(false);
    } catch {
      setStreamError('Please enter a valid URL (e.g. https://example.com/video.mp4).');
    }
  };

  const handleToggleVault = (target: MediaItem) => {
    setMediaList((prev) =>
      prev.map((item) =>
        item.id === target.id ? { ...item, isPrivate: !item.isPrivate } : item
      )
    );
  };

  const handleToggleSelectItem = (target: MediaItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(target.id)) next.delete(target.id);
      else next.add(target.id);
      return next;
    });
  };

  const handleBatchMoveToVault = () => {
    if (selectedIds.size === 0) return;
    setMediaList((prev) =>
      prev.map((item) => (selectedIds.has(item.id) ? { ...item, isPrivate: true } : item))
    );
    setSelectedIds(new Set());
    setSelectionMode(false);
  };

  const handlePlayItem = (item: MediaItem) => {
    setActivePlayerItem(item);
    setPlayerMinimized(false);
  };

  const handleImportDownloadedMedia = (item: MediaItem, autoPlay: boolean) => {
    setMediaList((prev) => [
      item,
      ...prev.filter((existing) => existing.sourceUrl !== item.sourceUrl),
    ]);
    if (autoPlay) {
      setActivePlayerItem(item);
      setPlayerMinimized(false);
    }
  };

  const handleClosePlayer = (resumeSec: number) => {
    if (activePlayerItem) {
      const targetId = activePlayerItem.id;
      setMediaList((prev) =>
        prev.map((item) =>
          item.id === targetId ? { ...item, resumeSec } : item
        )
      );
    }
    setActivePlayerItem(null);
    setPlayerMinimized(false);
  };

  const queryLower = searchQuery.trim().toLowerCase();

  const visibleVideos = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.kind === 'video' &&
        !item.isPrivate &&
        (queryLower === '' ||
          item.title.toLowerCase().includes(queryLower) ||
          item.folder.toLowerCase().includes(queryLower) ||
          item.codec.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

  const folderGroups = useMemo(() => {
    const publicMedia = mediaList.filter((item) => !item.isPrivate);
    return groupMediaByFolder(publicMedia).filter(
      (folder) =>
        queryLower === '' ||
        folder.name.toLowerCase().includes(queryLower) ||
        folder.items.some((item) => item.title.toLowerCase().includes(queryLower))
    );
  }, [mediaList, queryLower]);

  const visibleMusic = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.kind === 'audio' &&
        !item.isPrivate &&
        (queryLower === '' ||
          item.title.toLowerCase().includes(queryLower) ||
          item.codec.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

  const vaultItems = useMemo(() => {
    return mediaList.filter((item) => item.isPrivate);
  }, [mediaList]);

  const vaultTotalSizeBytes = useMemo(() => {
    return vaultItems.reduce((sum, item) => sum + item.sizeBytes, 0);
  }, [vaultItems]);

  const activeFolderItems = useMemo(() => {
    if (!selectedFolder) return [];
    return sortMediaItems(
      mediaList.filter(
        (item) =>
          !item.isPrivate &&
          item.folder === selectedFolder &&
          (queryLower === '' || item.title.toLowerCase().includes(queryLower))
      ),
      sortField,
      sortField === 'title' ? 'asc' : 'desc'
    );
  }, [mediaList, selectedFolder, queryLower, sortField]);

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
        addLocalFiles(e.dataTransfer.files);
      }}
      className="relative min-h-screen bg-[#090B10] pb-24 text-slate-100 md:pb-12"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_75%_220px_at_50%_-20px,rgba(37,99,235,0.11),transparent)]"
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.alac,.wma,.ogg,.oga,.aac,.m4a,.wav,.ape,.wv,.mka,.amr,.aiff"
        onChange={(e) => {
          addLocalFiles(e.target.files);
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

      <TopBar
        activeTab={activeTab}
        strings={strings}
        onSelectTab={handleSelectTab}
        onScanStorage={handleScanStorageFolder}
      />

      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center border-2 border-dashed border-blue-500 bg-[#0D0F14]/85 backdrop-blur-sm">
          <div className="text-center">
            <Upload className="mx-auto h-10 w-10 text-blue-400" aria-hidden="true" />
            <p className="mt-2 font-display text-lg font-semibold text-white">
              Drop video or audio files to play
            </p>
          </div>
        </div>
      )}

      <main className="relative mx-auto max-w-7xl px-3.5 pt-5 sm:px-6 sm:pt-6">
        {scanNotice && (
          <div
            role="status"
            className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-500/30 bg-blue-600/10 px-4 py-3 text-xs font-medium text-blue-300"
          >
            <span>{scanNotice}</span>
            <button
              type="button"
              onClick={() => setScanNotice(null)}
              className="text-slate-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Authentic MX Player Storage & Quick-Import Header on Folders & Videos */}
        {(activeTab === 'folders' || activeTab === 'videos') && selectedFolder === null && (
          <section className="mx-panel-enter mb-5 flex flex-col gap-3 rounded-2xl border border-white/[0.07] bg-[#11151E] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                <FolderSearch className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="font-display text-sm font-semibold text-white">
                  {connectedFolderName
                    ? `Storage Connected: "${connectedFolderName}"`
                    : strings.storageBannerTitle}
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {connectedFolderName
                    ? `${folderGroups.length} folders · ${detectedFileCount} media files detected automatically`
                    : strings.storageBannerDesc}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {savedDirHandle && (
                <button
                  type="button"
                  onClick={handleRescanSavedStorage}
                  disabled={isScanning}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {strings.rescanStorageBtn}
                </button>
              )}
              <button
                type="button"
                onClick={handleScanStorageFolder}
                disabled={isScanning}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
              >
                <FolderSearch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {strings.connectStorageBtn}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {strings.openFileBtn}
              </button>
              <button
                type="button"
                onClick={() => setShowStreamDialog(true)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#171C28] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {strings.streamUrlBtn}
              </button>
            </div>
          </section>
        )}

        {/* Responsive Search, Language Selector, Batch Mode & View Toolbar */}
        {activeTab !== 'settings' &&
          activeTab !== 'downloader' &&
          !(activeTab === 'vault' && !isVaultUnlocked) &&
          !(activeTab === 'music' && musicSubTab === 'spotify') && (
          <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <label htmlFor="media-search" className="sr-only">
                Search media library
              </label>
              <input
                id="media-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={strings.searchPlaceholder}
                className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#11151E] pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative inline-flex min-w-[118px] flex-1 items-center sm:flex-none">
                <Languages
                  className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-blue-400"
                  aria-hidden="true"
                />
                <label htmlFor="quick-lang-select" className="sr-only">
                  App Language
                </label>
                <select
                  id="quick-lang-select"
                  value={settings.language}
                  onChange={(e) =>
                    updateSettings({ language: e.target.value as AppLanguage })
                  }
                  className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#11151E] pl-8 pr-3 text-xs font-medium text-slate-200 focus:border-blue-500 focus:outline-none sm:w-auto"
                >
                  {APP_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.nativeLabel}
                    </option>
                  ))}
                </select>
              </div>

              <label htmlFor="sort-select" className="sr-only">
                Sort media
              </label>
              <select
                id="sort-select"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as SortField)}
                className="h-10 min-w-[118px] flex-1 rounded-xl border border-white/[0.08] bg-[#11151E] px-3 text-xs font-medium text-slate-200 focus:border-blue-500 focus:outline-none sm:flex-none"
              >
                <option value="date">Sort: Recent</option>
                <option value="title">Sort: Name</option>
                <option value="duration">Sort: Length</option>
                <option value="size">Sort: Size</option>
              </select>

              {(activeTab === 'videos' || selectedFolder !== null || activeTab === 'music') && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode((prev) => !prev);
                    setSelectedIds(new Set());
                  }}
                  aria-pressed={selectionMode}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors cursor-pointer ${
                    selectionMode
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : 'border-white/[0.08] bg-[#11151E] text-slate-300 hover:text-white'
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Select
                </button>
              )}

              <div className="flex items-center rounded-xl border border-white/[0.08] bg-[#11151E] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    viewMode === 'grid' ? 'bg-[#1D2434] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    viewMode === 'list' ? 'bg-[#1D2434] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Batch Multi-Select Action Bar */}
        {selectionMode && selectedIds.size > 0 && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/40 bg-blue-600/10 px-4 py-3">
            <span className="text-xs font-semibold text-blue-200 tabular-nums">
              {selectedIds.size} selected
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleBatchMoveToVault}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Move to Vault
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectionMode(false);
                  setSelectedIds(new Set());
                }}
                className="min-h-[36px] rounded-lg border border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Tab 1: Auto-Detected Folders (Default MX Player Folder View) */}
        {activeTab === 'folders' && (
          <section aria-label="Folders library">
            {selectedFolder === null ? (
              <>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-white">
                    {strings.mediaFoldersTitle}
                  </h2>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {folderGroups.length} folders
                  </span>
                </div>

                {folderGroups.length === 0 ? (
                  <div className="mx-panel-enter rounded-2xl border border-white/[0.07] bg-[#11151E] px-6 py-12 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                      <Folder className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h3 className="mt-4 font-display text-base font-semibold text-white">
                      {searchQuery
                        ? 'No matching folders'
                        : 'No device folders scanned yet'}
                    </h3>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                      {searchQuery
                        ? 'Try clearing your search filter or scanning another directory.'
                        : 'Grant storage folder permission once to automatically detect all video folders and audio tracks, or open any local file directly.'}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleScanStorageFolder}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
                      >
                        <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                        {strings.connectStorageBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/[0.08] bg-[#171C28] px-4 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {strings.openFileBtn}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                    {folderGroups.map((folder) => (
                      <button
                        key={folder.name}
                        type="button"
                        onClick={() => setSelectedFolder(folder.name)}
                        className="group flex items-center gap-3.5 rounded-2xl border border-white/[0.07] bg-[#11151E] p-3.5 text-left transition-all duration-150 hover:border-white/[0.15] hover:bg-[#161B26] active:scale-[0.99] cursor-pointer sm:gap-4 sm:p-4"
                      >
                        <div className="relative flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-blue-500/20 bg-gradient-to-br from-blue-500/15 to-[#0B0E14] text-blue-400">
                          {folder.previewThumbnailUrl ? (
                            <img
                              src={folder.previewThumbnailUrl}
                              alt=""
                              className="h-full w-full object-cover opacity-85 transition-transform duration-200 group-hover:scale-105"
                            />
                          ) : (
                            <Folder className="h-6 w-6" aria-hidden="true" />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                          <Folder
                            className="absolute bottom-1 left-1.5 h-3.5 w-3.5 text-white drop-shadow"
                            aria-hidden="true"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="font-display text-sm font-semibold text-white truncate transition-colors group-hover:text-blue-400">
                            {folder.name}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 tabular-nums">
                            {folder.videoCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Film className="h-3 w-3 text-blue-400" aria-hidden="true" />
                                {folder.videoCount}
                              </span>
                            )}
                            {folder.audioCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Music className="h-3 w-3 text-slate-300" aria-hidden="true" />
                                {folder.audioCount}
                              </span>
                            )}
                            <span>· {formatFileSize(folder.totalSizeBytes)}</span>
                            <span>· {formatDuration(folder.totalDurationSec)}</span>
                          </div>
                        </div>

                        <ChevronRight
                          className="h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-slate-200"
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(null)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#161A22] px-3 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      All Folders
                    </button>
                    <h2 className="font-display text-lg font-semibold text-white truncate">
                      {selectedFolder}
                    </h2>
                  </div>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {activeFolderItems.length} files
                  </span>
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
                      onPlay={handlePlayItem}
                      onToggleVault={handleToggleVault}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* Tab 2: All Videos */}
        {activeTab === 'videos' && (
          <section aria-label="Video library">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">
                {strings.localVideosTitle}
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {visibleVideos.length} items
              </span>
            </div>

            {visibleVideos.length === 0 ? (
              <div className="mx-panel-enter rounded-2xl border border-white/[0.07] bg-[#11151E] px-6 py-12 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                  <Film className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="mt-4 font-display text-base font-semibold text-white">
                  {searchQuery ? 'No matching videos' : 'No local videos loaded'}
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                  {searchQuery
                    ? 'Clear your search query or scan additional device folders.'
                    : 'Scan your storage folder to populate all videos automatically, open a video file, or launch a network stream.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleScanStorageFolder}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
                  >
                    <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    {strings.connectStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/[0.08] bg-[#171C28] px-4 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {strings.openFileBtn}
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
                {visibleVideos.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    viewMode={viewMode}
                    selectionMode={selectionMode}
                    isSelected={selectedIds.has(item.id)}
                    onToggleSelect={handleToggleSelectItem}
                    onPlay={handlePlayItem}
                    onToggleVault={handleToggleVault}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Music — Inbuilt Spotify Web & All-Format Local Audio */}
        {activeTab === 'music' && (
          <section aria-label="Music library" className="space-y-5">
            <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.07] bg-[#11151E] p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div>
                <h1 className="font-display text-lg font-semibold text-white">
                  {strings.navMusic}
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {musicSubTab === 'spotify'
                    ? 'Spotify Web in-app player & stream search inside MX Studio'
                    : ALL_AUDIO_FORMATS_LABEL.join(' · ')}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Music source switch"
                className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/[0.07] bg-[#0B0E14] p-1 sm:w-auto"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={musicSubTab === 'spotify'}
                  onClick={() => setMusicSubTab('spotify')}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    musicSubTab === 'spotify'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Spotify Web
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={musicSubTab === 'local'}
                  onClick={() => setMusicSubTab('local')}
                  className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    musicSubTab === 'local'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Music className="h-3.5 w-3.5" aria-hidden="true" />
                  Local Audio ({visibleMusic.length})
                </button>
              </div>
            </div>

            {musicSubTab === 'spotify' ? (
              <SpotifyMusicView onPlayStreamTrack={handlePlayItem} />
            ) : visibleMusic.length === 0 ? (
              <div className="mx-panel-enter rounded-2xl border border-white/[0.07] bg-[#11151E] px-6 py-12 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                  <Music className="h-6 w-6" aria-hidden="true" />
                </div>
                <h3 className="mt-4 font-display text-base font-semibold text-white">
                  No local audio tracks scanned yet
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                  Scan your device storage to import FLAC, OPUS, MP3, WAV, AAC, AC3, E-AC3, DTS, TrueHD, ALAC, and WMA files, or open any audio file directly.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleScanStorageFolder}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
                  >
                    <FolderSearch className="h-3.5 w-3.5" aria-hidden="true" />
                    {strings.connectStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/[0.08] bg-[#171C28] px-4 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.15] hover:bg-[#1E2536] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {strings.openFileBtn}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleMusic.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    viewMode="list"
                    selectionMode={selectionMode}
                    isSelected={selectedIds.has(item.id)}
                    onToggleSelect={handleToggleSelectItem}
                    onPlay={handlePlayItem}
                    onToggleVault={handleToggleVault}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 4: Inbuilt Video & Embed Downloader */}
        {activeTab === 'downloader' && (
          <DownloaderView onImportAndPlay={handleImportDownloadedMedia} />
        )}

        {/* Tab 5: Private Vault */}
        {activeTab === 'vault' && (
          <section aria-label="Private Vault">
            <VaultGate
              expectedPin={vaultPin}
              isUnlocked={isVaultUnlocked}
              itemCount={vaultItems.length}
              totalSizeBytes={vaultTotalSizeBytes}
              onUnlock={() => setIsVaultUnlocked(true)}
              onLock={() => setIsVaultUnlocked(false)}
              onUpdatePin={setVaultPin}
            >
              {vaultItems.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.07] bg-[#11151E] px-6 py-12 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-500/25 bg-blue-500/10 text-blue-400">
                    <Lock className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 font-display text-base font-semibold text-white">
                    Your Private Vault is empty
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                    Tap Vault on any video or audio card—or use Select mode—to hide private media away from the main library.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleSelectTab('videos')}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-all duration-150 hover:bg-blue-500 active:scale-[0.97] cursor-pointer"
                    >
                      <Film className="h-3.5 w-3.5" aria-hidden="true" />
                      Browse Videos to Hide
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
                      onPlay={handlePlayItem}
                      onToggleVault={handleToggleVault}
                    />
                  ))}
                </div>
              )}
            </VaultGate>
          </section>
        )}

        {/* Tab 5: Dedicated Settings + Android APK & CI Build */}
        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            strings={strings}
            connectedFolderName={connectedFolderName}
            detectedFileCount={detectedFileCount}
            hasSavedStorageHandle={Boolean(savedDirHandle)}
            onUpdateSettings={updateSettings}
            onScanStorageFolder={handleScanStorageFolder}
            onRescanSavedStorage={handleRescanSavedStorage}
            onDisconnectStorage={handleDisconnectStorage}
          />
        )}
      </main>

      {/* Network Stream URL Dialog */}
      {showStreamDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Open Network Stream"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="mx-panel-enter w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#11151E] p-5 shadow-2xl sm:p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Open Network Stream
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Paste a direct MP4, WebM, HLS (.m3u8), or audio stream URL to launch playback.
            </p>

            <form onSubmit={handleOpenStreamSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="stream-url-input" className="block text-xs font-medium text-slate-300">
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
                  className="mt-1.5 h-11 w-full rounded-xl border border-white/[0.08] bg-[#0B0E14] px-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              {streamError && (
                <p className="text-xs font-medium text-rose-400" role="alert">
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
                  className="min-h-[40px] rounded-xl border border-white/[0.08] bg-[#171C28] px-4 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1E2536] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
                >
                  Play Stream
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Theater / Background Mini Video & Audio Player */}
      {activePlayerItem && (
        <PlayerModal
          item={activePlayerItem}
          settings={settings}
          strings={strings}
          minimized={playerMinimized}
          onMinimizeChange={setPlayerMinimized}
          onClose={handleClosePlayer}
        />
      )}
    </div>
  );
}
