import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Film,
  Folder,
  FolderSearch,
  Lock,
  Music,
  Pencil,
  Radio,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DEMO_MEDIA } from './data/demoMedia';
import { TRANSLATIONS } from './i18n/translations';
import type {
  ActiveTab,
  MediaItem,
  PlayerSettings,
  SortField,
} from './types/media';
import {
  deleteFolderGroup,
  deleteMediaItems,
  groupMediaByFolder,
  moveMediaItemsToFolder,
  renameFolderGroup,
  renameMediaItem,
  setVaultStateForItems,
  sortMediaItems,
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

  const [mediaList, setMediaList] = useState<MediaItem[]>(() => {
    try {
      const savedLibrary = loadSavedMediaLibrary();
      const baseList = savedLibrary.length > 0 ? savedLibrary : DEMO_MEDIA;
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

  const [activeTab, setActiveTab] = useState<ActiveTab>('folders');
  const [musicSubTab, setMusicSubTab] = useState<'spotify' | 'local'>('local');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedMusicFolder, setSelectedMusicFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Batch multi-select mode
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // File & Folder Edit modals
  const [editingItem, setEditingItem] = useState<MediaItem | null>(null);
  const [editingFolderName, setEditingFolderName] = useState<string | null>(null);
  const [folderRenameInput, setFolderRenameInput] = useState('');
  const [confirmFolderDelete, setConfirmFolderDelete] = useState(false);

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
  }, [settings]);

  useEffect(() => {
    saveMediaLibrary(mediaList);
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

  const mergeScannedEntries = (
    entries: ScannedFileEntry[],
    rootName: string,
    switchToFolders = true
  ) => {
    const newItems = buildMediaItemsFromScannedFiles(entries);
    if (newItems.length === 0) {
      showTimedNotice(`Scanned "${rootName}" — no supported video or audio files found.`);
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
    const added = buildMediaItemsFromScannedFiles(entries).map((item) => ({
      ...item,
      isPrivate: targetPrivate,
    }));

    if (added.length > 0) {
      // Persist uploaded blobs to IndexedDB so files & Vault survive reloads
      await Promise.all(
        added.map((item, idx) => {
          const matchingFile = fileArray[idx];
          return matchingFile ? saveMediaBlob(item.id, matchingFile) : Promise.resolve();
        })
      );
      setMediaList((prev) => [...added, ...prev]);
      if (targetPrivate) {
        showTimedNotice(`Added ${added.length} file${added.length > 1 ? 's' : ''} directly to Private Vault.`);
      } else {
        setActivePlayerItem(added[0]);
        setPlayerMinimized(false);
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

  // File & Folder Edit Handlers
  const handleRenameFile = (itemId: string, newTitle: string) => {
    setMediaList((prev) => renameMediaItem(prev, itemId, newTitle));
    setActivePlayerItem((prev) =>
      prev && prev.id === itemId ? { ...prev, title: newTitle.trim() } : prev
    );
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
    if (activePlayerItem && idSet.has(activePlayerItem.id)) {
      setActivePlayerItem(null);
      setPlayerMinimized(false);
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
    if (selectedFolder === editingFolderName) {
      setSelectedFolder(nextName);
    }
    if (selectedMusicFolder === editingFolderName) {
      setSelectedMusicFolder(nextName);
    }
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
    if (selectedFolder === editingFolderName) {
      setSelectedFolder(null);
    }
    if (selectedMusicFolder === editingFolderName) {
      setSelectedMusicFolder(null);
    }
    showTimedNotice(`Deleted folder "${editingFolderName}" (${removedIds.length} files).`);
    setEditingFolderName(null);
    setConfirmFolderDelete(false);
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

  const existingFolderNames = useMemo(() => {
    return Array.from(new Set(mediaList.map((m) => m.folder))).sort();
  }, [mediaList]);

  const visibleMusic = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.kind === 'audio' &&
        !item.isPrivate &&
        (queryLower === '' ||
          item.title.toLowerCase().includes(queryLower) ||
          item.folder.toLowerCase().includes(queryLower) ||
          item.codec.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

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

  const publicLibraryItems = useMemo(() => {
    return mediaList.filter((item) => !item.isPrivate);
  }, [mediaList]);

  const vaultTotalSizeBytes = useMemo(() => {
    return vaultItems.reduce((sum, item) => sum + item.sizeBytes, 0);
  }, [vaultItems]);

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

  const currentSelectableItems = useMemo(() => {
    if (activeTab === 'videos') return visibleVideos;
    if (activeTab === 'folders' && selectedFolder !== null) return activeFolderItems;
    if (activeTab === 'music' && musicSubTab === 'local' && selectedMusicFolder !== null) {
      return activeMusicFolderItems;
    }
    if (activeTab === 'vault' && isVaultUnlocked) return vaultItems;
    return [];
  }, [
    activeTab,
    selectedFolder,
    selectedMusicFolder,
    musicSubTab,
    isVaultUnlocked,
    visibleVideos,
    activeFolderItems,
    activeMusicFolderItems,
    vaultItems,
  ]);

  const canSelectInCurrentView =
    activeTab === 'videos' ||
    (activeTab === 'folders' && selectedFolder !== null) ||
    (activeTab === 'music' && musicSubTab === 'local' && selectedMusicFolder !== null) ||
    (activeTab === 'vault' && isVaultUnlocked);

  const handleBatchSelectAll = () => {
    setSelectedIds(new Set(currentSelectableItems.map((i) => i.id)));
  };

  // Pure read-only top section title metadata (NO buttons/options at the top!)
  const topTitleInfo = useMemo(() => {
    switch (activeTab) {
      case 'folders':
        return selectedFolder
          ? { title: selectedFolder, count: `${activeFolderItems.length} files` }
          : { title: strings.mediaFoldersTitle, count: `${folderGroups.length} folders` };
      case 'videos':
        return { title: strings.localVideosTitle, count: `${visibleVideos.length} videos` };
      case 'music':
        if (musicSubTab === 'spotify') {
          return { title: strings.navMusic, count: 'Spotify Web & Live Search' };
        }
        return selectedMusicFolder
          ? { title: selectedMusicFolder, count: `${activeMusicFolderItems.length} tracks` }
          : {
              title: strings.navMusic,
              count: `${musicFolderGroups.length} folders · ${visibleMusic.length} tracks`,
            };
      case 'downloader':
        return { title: 'FFmpeg Video & Audio Downloader', count: 'All Formats · Paid Auth' };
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
    visibleVideos.length,
    visibleMusic.length,
    musicSubTab,
    isVaultUnlocked,
    vaultItems.length,
    strings,
  ]);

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
      className="relative min-h-screen overflow-x-hidden bg-[#060914] pb-44 text-slate-100"
    >
      {/* Colorful Ambient Light Blooms behind Frosted Glass Panels */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-28 -top-24 h-96 w-96 rounded-full bg-cyan-500/20 blur-[110px]" />
        <div className="absolute -right-24 top-10 h-[420px] w-[420px] rounded-full bg-fuchsia-500/20 blur-[120px]" />
        <div className="absolute bottom-10 left-1/3 h-96 w-96 rounded-full bg-violet-600/20 blur-[130px]" />
        <div className="absolute -bottom-24 right-1/4 h-80 w-80 rounded-full bg-emerald-500/15 blur-[110px]" />
      </div>

      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm,.mp4,.m4v,.ts,.m2ts,.flv,.wmv,.3gp,.mp3,.flac,.opus,.ac3,.eac3,.dts,.dtshd,.truehd,.alac,.wma,.ogg,.oga,.aac,.m4a,.wav,.ape,.wv,.mka,.amr,.aiff"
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
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-cyan-400 bg-[#060914]/80 backdrop-blur-md">
          <div className="glass-panel rounded-3xl px-8 py-6 text-center">
            <Upload className="mx-auto h-10 w-10 text-cyan-300" aria-hidden="true" />
            <p className="mt-2 font-display text-lg font-semibold text-white">
              {activeTab === 'vault' && isVaultUnlocked
                ? 'Drop media files to lock inside Private Vault'
                : 'Drop video or audio files to play'}
            </p>
          </div>
        </div>
      )}

      <main className="relative mx-auto max-w-7xl px-3.5 pt-5 sm:px-6 sm:pt-7">
        {/* Clean Read-Only Top Header (ZERO buttons, dropdowns, or options at the top) */}
        <header className="mb-6 flex flex-wrap items-baseline justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="bg-gradient-to-r from-cyan-300 via-violet-300 to-fuchsia-300 bg-clip-text font-display text-xs font-bold uppercase tracking-widest text-transparent">
              MX Studio
            </p>
            <h1 className="mt-0.5 font-display text-xl font-bold text-white sm:text-2xl truncate">
              {topTitleInfo.title}
            </h1>
          </div>
          <span className="font-mono text-xs text-slate-300 tabular-nums">
            {topTitleInfo.count}
            {connectedFolderName ? ` · ${connectedFolderName}` : ''}
          </span>
        </header>

        {/* Tab 1: Auto-Detected Folders */}
        {activeTab === 'folders' && (
          <section aria-label="Folders library">
            {selectedFolder === null ? (
              folderGroups.length === 0 ? (
                <div className="mx-panel-enter glass-panel rounded-3xl px-6 py-12 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-cyan-500/25 via-blue-500/20 to-violet-500/25 text-cyan-200">
                    <Folder className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 font-display text-lg font-bold text-white">
                    {searchQuery ? 'No matching folders' : 'No device folders scanned yet'}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                    {searchQuery
                      ? 'Clear your search filter inside Tools in the bottom dock or scan another folder.'
                      : 'Use the Add button in the bottom dock to scan your storage folders, open local video/audio files, or play a network stream.'}
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleScanStorageFolder}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-xs font-semibold text-white shadow-md shadow-cyan-500/25 transition-all hover:brightness-110 cursor-pointer"
                    >
                      <FolderSearch className="h-4 w-4" aria-hidden="true" />
                      {strings.connectStorageBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] cursor-pointer"
                    >
                      <Upload className="h-4 w-4 text-violet-300" aria-hidden="true" />
                      {strings.openFileBtn}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {folderGroups.map((folder) => (
                    <div
                      key={folder.name}
                      className="glass-card group flex items-center gap-2 rounded-2xl p-3 transition-all duration-150 hover:border-cyan-400/40 hover:bg-white/[0.09] sm:p-3.5"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedFolder(folder.name)}
                        className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                      >
                        <div className="relative flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-cyan-400/30 bg-gradient-to-br from-cyan-500/25 via-blue-500/20 to-violet-500/25 text-cyan-200">
                          {folder.previewThumbnailUrl ? (
                            <img
                              src={folder.previewThumbnailUrl}
                              alt=""
                              className="h-full w-full object-cover opacity-85 transition-transform duration-200 group-hover:scale-105"
                            />
                          ) : (
                            <Folder className="h-6 w-6" aria-hidden="true" />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
                          <Folder
                            className="absolute bottom-1 left-1.5 h-3.5 w-3.5 text-white drop-shadow"
                            aria-hidden="true"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="font-display text-sm font-semibold text-white truncate transition-colors group-hover:text-cyan-300">
                            {folder.name}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-300 tabular-nums">
                            {folder.videoCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Film className="h-3 w-3 text-cyan-300" aria-hidden="true" />
                                {folder.videoCount}
                              </span>
                            )}
                            {folder.audioCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Music className="h-3 w-3 text-emerald-300" aria-hidden="true" />
                                {folder.audioCount}
                              </span>
                            )}
                            <span>· {formatFileSize(folder.totalSizeBytes)}</span>
                            <span>· {formatDuration(folder.totalDurationSec)}</span>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditingFolderName(folder.name);
                          setFolderRenameInput(folder.name);
                          setConfirmFolderDelete(false);
                        }}
                        aria-label={`Edit folder ${folder.name}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-slate-300 transition-colors hover:border-cyan-400/40 hover:bg-cyan-500/15 hover:text-cyan-200 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedFolder(folder.name)}
                        aria-label={`Open folder ${folder.name}`}
                        className="flex h-9 w-8 shrink-0 items-center justify-center text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-white cursor-pointer"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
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
                      onPlay={handlePlayItem}
                      onToggleVault={handleToggleVault}
                      onEdit={setEditingItem}
                      onDelete={(id) => handleDeleteFiles([id])}
                    />
                  ))}
                </div>

                {/* Bottom-placed Folder Navigation & Edit Controls (Never at Top) */}
                <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.14] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                    All Folders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolderName(selectedFolder);
                      setFolderRenameInput(selectedFolder);
                      setConfirmFolderDelete(false);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/15 px-3.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Folder
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Tab 2: All Videos */}
        {activeTab === 'videos' && (
          <section aria-label="Video library">
            {visibleVideos.length === 0 ? (
              <div className="mx-panel-enter glass-panel rounded-3xl px-6 py-12 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/35 bg-gradient-to-br from-violet-500/25 to-fuchsia-500/20 text-violet-200">
                  <Film className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="mt-4 font-display text-lg font-bold text-white">
                  {searchQuery ? 'No matching videos' : 'No local videos loaded'}
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                  {searchQuery
                    ? 'Clear your search query inside Tools in the bottom dock or scan additional device folders.'
                    : 'Scan your storage folder to populate all videos automatically, open a video file, or launch a network stream.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleScanStorageFolder}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 px-4 text-xs font-semibold text-white shadow-md shadow-violet-500/25 transition-all hover:brightness-110 cursor-pointer"
                  >
                    <FolderSearch className="h-4 w-4" aria-hidden="true" />
                    {strings.connectStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] cursor-pointer"
                  >
                    <Upload className="h-4 w-4 text-cyan-300" aria-hidden="true" />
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
                    onEdit={setEditingItem}
                    onDelete={(id) => handleDeleteFiles([id])}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Music — Spotify Web & All-Format Local Audio (Switcher at bottom, zero top options) */}
        {activeTab === 'music' && (
          <section aria-label="Music library" className="space-y-5">
            {musicSubTab === 'spotify' ? (
              <SpotifyMusicView onPlayStreamTrack={handlePlayItem} />
            ) : visibleMusic.length === 0 ? (
              <div className="mx-panel-enter glass-panel rounded-3xl px-6 py-12 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/25 to-teal-500/20 text-emerald-200">
                  <Music className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="mt-4 font-display text-lg font-bold text-white">
                  No local audio tracks scanned yet
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                  {ALL_AUDIO_FORMATS_LABEL.join(' · ')}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleScanStorageFolder}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-4 text-xs font-semibold text-white shadow-md shadow-emerald-500/20 transition-all hover:brightness-110 cursor-pointer"
                  >
                    <FolderSearch className="h-4 w-4" aria-hidden="true" />
                    {strings.connectStorageBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] cursor-pointer"
                  >
                    <Upload className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                    {strings.openFileBtn}
                  </button>
                </div>
              </div>
            ) : selectedMusicFolder === null ? (
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {musicFolderGroups.map((folder) => (
                  <div
                    key={folder.name}
                    className="glass-card group flex items-center gap-2 rounded-2xl p-3 transition-all duration-150 hover:border-emerald-400/40 hover:bg-white/[0.09] sm:p-3.5"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedMusicFolder(folder.name)}
                      className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer"
                    >
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/25 via-teal-500/20 to-cyan-500/20 text-emerald-200">
                        <Music className="h-6 w-6" aria-hidden="true" />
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

                    <button
                      type="button"
                      onClick={() => {
                        setEditingFolderName(folder.name);
                        setFolderRenameInput(folder.name);
                        setConfirmFolderDelete(false);
                      }}
                      aria-label={`Edit music folder ${folder.name}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-slate-300 transition-colors hover:border-emerald-400/40 hover:bg-emerald-500/15 hover:text-emerald-200 cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedMusicFolder(folder.name)}
                      aria-label={`Open music folder ${folder.name}`}
                      className="flex h-9 w-8 shrink-0 items-center justify-center text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-white cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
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
                      onToggleSelect={handleToggleSelectItem}
                      onPlay={handlePlayItem}
                      onToggleVault={handleToggleVault}
                      onEdit={setEditingItem}
                      onDelete={(id) => handleDeleteFiles([id])}
                    />
                  ))}
                </div>

                {/* Bottom-placed Music Folder Navigation & Edit Controls */}
                <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setSelectedMusicFolder(null)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3.5 text-xs font-semibold text-white hover:bg-white/[0.14] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                    All Music Folders
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFolderName(selectedMusicFolder);
                      setFolderRenameInput(selectedMusicFolder);
                      setConfirmFolderDelete(false);
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit Folder
                  </button>
                </div>
              </div>
            )}

            {/* Bottom-anchored Music Source Switcher (Zero options at top) */}
            <div className="glass-panel flex flex-col gap-3 rounded-2xl p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p className="text-xs text-slate-300">
                {musicSubTab === 'spotify'
                  ? 'Spotify Web in-app player & stream search inside MX Studio'
                  : ALL_AUDIO_FORMATS_LABEL.join(' · ')}
              </p>

              <div
                role="tablist"
                aria-label="Music source switch"
                className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-black/30 p-1 sm:w-auto"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={musicSubTab === 'spotify'}
                  onClick={() => {
                    setMusicSubTab('spotify');
                    setSelectedMusicFolder(null);
                  }}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    musicSubTab === 'spotify'
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Spotify Web
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={musicSubTab === 'local'}
                  onClick={() => {
                    setMusicSubTab('local');
                    setSelectedMusicFolder(null);
                  }}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    musicSubTab === 'local'
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Music className="h-3.5 w-3.5" aria-hidden="true" />
                  Local Audio ({musicFolderGroups.length} folders)
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Tab 4: Inbuilt Video & Embed Downloader */}
        {activeTab === 'downloader' && (
          <DownloaderView onImportAndPlay={handleImportDownloadedMedia} />
        )}

        {/* Tab 5: Usable Private Vault */}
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
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-rose-400/35 bg-gradient-to-br from-rose-500/25 to-fuchsia-500/20 text-rose-200">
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
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-fuchsia-600 px-4 text-xs font-semibold text-white shadow-md shadow-rose-500/25 transition-all hover:brightness-110 cursor-pointer"
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" />
                      Import to Vault
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowVaultLibraryPicker(true)}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] px-4 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] cursor-pointer"
                    >
                      <Film className="h-4 w-4 text-violet-300" aria-hidden="true" />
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
                      onPlay={handlePlayItem}
                      onToggleVault={handleToggleVault}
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
            onUpdateSettings={updateSettings}
            onScanStorageFolder={handleScanStorageFolder}
            onRescanSavedStorage={handleRescanSavedStorage}
            onDisconnectStorage={handleDisconnectStorage}
          />
        )}
      </main>

      {/* Bottom Dock: All navigation, search, sort, view, language, storage scan, import, stream & vault controls */}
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
        hasSavedStorage={Boolean(savedDirHandle)}
        isScanning={isScanning}
        onSelectTab={handleSelectTab}
        onSearchChange={setSearchQuery}
        onSortChange={setSortField}
        onViewModeChange={setViewMode}
        onLanguageChange={(lang) => updateSettings({ language: lang })}
        onToggleSelectionMode={() => {
          setSelectionMode((prev) => !prev);
          setSelectedIds(new Set());
        }}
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
      />

      {/* File Edit Bottom Sheet (Rename, Move Folder, Vault Toggle, Delete) */}
      {editingItem && (
        <FileEditModal
          item={editingItem}
          existingFolders={existingFolderNames}
          onClose={() => setEditingItem(null)}
          onPlay={handlePlayItem}
          onRename={handleRenameFile}
          onMoveFolder={handleMoveFileFolder}
          onToggleVault={handleToggleVault}
          onDelete={(id) => handleDeleteFiles([id])}
        />
      )}

      {/* Folder Edit Modal (Rename Folder / Delete Folder) */}
      {editingFolderName && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit folder ${editingFolderName}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4"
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
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-xs font-semibold text-white shadow-md shadow-blue-600/25 cursor-pointer"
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-md sm:items-center sm:p-4"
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
                  className="min-h-[40px] rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 px-4 text-xs font-semibold text-white cursor-pointer"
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
            <h2 className="font-display text-lg font-bold text-white">
              Open Network Stream
            </h2>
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
                  className="min-h-[40px] rounded-xl bg-gradient-to-r from-amber-500 to-rose-600 px-4 text-xs font-semibold text-white transition-all hover:brightness-110 cursor-pointer"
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
