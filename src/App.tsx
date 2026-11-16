import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Folder,
  Globe,
  LayoutGrid,
  List,
  Play,
  Search,
  Upload,
} from 'lucide-react';
import { DEMO_MEDIA } from './data/demoMedia';
import type { ActiveTab, MediaItem, SortField } from './types/media';
import { groupMediaByFolder, sortMediaItems } from './utils/playerState';
import { formatDuration, formatFileSize } from './utils/subtitles';
import { TopBar } from './components/TopBar';
import { MediaCard } from './components/MediaCard';
import { PlayerModal } from './components/PlayerModal';
import { VaultGate } from './components/VaultGate';
import { ApkBuildPanel } from './components/ApkBuildPanel';

const STORAGE_PROGRESS_KEY = 'mx_studio_progress_v1';
const STORAGE_VAULT_IDS_KEY = 'mx_studio_vault_ids_v1';
const STORAGE_VAULT_PIN_KEY = 'mx_studio_vault_pin_v1';

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const [activeTab, setActiveTab] = useState<ActiveTab>('videos');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('date');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const [vaultPin, setVaultPin] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_VAULT_PIN_KEY) || '1234';
    } catch {
      return '1234';
    }
  });
  const [isVaultUnlocked, setIsVaultUnlocked] = useState(false);

  const [activePlayerItem, setActivePlayerItem] = useState<MediaItem | null>(null);
  const [showStreamDialog, setShowStreamDialog] = useState(false);
  const [streamUrlInput, setStreamUrlInput] = useState('');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Persist resume timestamps & private vault IDs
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

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setSelectedFolder(null);
  };

  const addLocalFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: MediaItem[] = [];

    Array.from(files).forEach((file, index) => {
      const isAudio =
        file.type.startsWith('audio/') ||
        /\.(mp3|flac|wav|ogg|aac|m4a)$/i.test(file.name);
      const objectUrl = URL.createObjectURL(file);
      added.push({
        id: `local-${Date.now()}-${index}`,
        title: file.name.replace(/\.[^/.]+$/, ''),
        filename: file.name,
        folder: isAudio ? 'Local Audio' : 'Local Imports',
        kind: isAudio ? 'audio' : 'video',
        durationSec: 120,
        resumeSec: 0,
        sizeBytes: file.size,
        resolution: isAudio ? 'Local Audio' : 'Local Video',
        codec: file.name.split('.').pop()?.toUpperCase() || 'MEDIA',
        dateAdded: new Date().toISOString().slice(0, 10),
        sourceUrl: objectUrl,
        isLocalUpload: true,
        isNew: true,
        isPrivate: false,
        audioTracks: ['Default Track'],
        defaultSubtitles: [],
      });
    });

    if (added.length > 0) {
      setMediaList((prev) => [...added, ...prev]);
      setActivePlayerItem(added[0]);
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
        codec: trimmed.includes('.m3u8') ? 'HLS' : 'HTTP',
        dateAdded: new Date().toISOString().slice(0, 10),
        sourceUrl: trimmed,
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
  };

  const queryLower = searchQuery.trim().toLowerCase();

  const visibleVideos = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.kind === 'video' &&
        !item.isPrivate &&
        (queryLower === '' ||
          item.title.toLowerCase().includes(queryLower) ||
          item.folder.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

  const folderGroups = useMemo(() => {
    const publicVideos = mediaList.filter(
      (item) => item.kind === 'video' && !item.isPrivate
    );
    return groupMediaByFolder(publicVideos).filter(
      (folder) =>
        queryLower === '' || folder.name.toLowerCase().includes(queryLower)
    );
  }, [mediaList, queryLower]);

  const visibleMusic = useMemo(() => {
    const filtered = mediaList.filter(
      (item) =>
        item.kind === 'audio' &&
        !item.isPrivate &&
        (queryLower === '' || item.title.toLowerCase().includes(queryLower))
    );
    return sortMediaItems(filtered, sortField, sortField === 'title' ? 'asc' : 'desc');
  }, [mediaList, queryLower, sortField]);

  const vaultItems = useMemo(() => {
    return mediaList.filter((item) => item.isPrivate);
  }, [mediaList]);

  const activeFolderItems = useMemo(() => {
    if (!selectedFolder) return [];
    return sortMediaItems(
      mediaList.filter(
        (item) =>
          item.kind === 'video' &&
          !item.isPrivate &&
          item.folder === selectedFolder &&
          (queryLower === '' || item.title.toLowerCase().includes(queryLower))
      ),
      sortField,
      sortField === 'title' ? 'asc' : 'desc'
    );
  }, [mediaList, selectedFolder, queryLower, sortField]);

  const featuredItem = visibleVideos[0] ?? null;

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
      className="min-h-screen bg-[#0D0F14] pb-20 text-slate-100 md:pb-10"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.mov,.webm"
        onChange={(e) => {
          addLocalFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />

      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenFilePicker={() => fileInputRef.current?.click()}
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

      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        {/* Featured Quick-Resume Banner on Videos Tab */}
        {activeTab === 'videos' && featuredItem && searchQuery === '' && (
          <section className="mb-8 overflow-hidden rounded-2xl border border-slate-800/80 bg-[#161A22]">
            <div className="grid items-stretch lg:grid-cols-12">
              <div className="relative aspect-video overflow-hidden bg-slate-900 lg:col-span-7 lg:aspect-auto lg:min-h-[280px]">
                {featuredItem.thumbnailUrl && (
                  <img
                    src={featuredItem.thumbnailUrl}
                    alt={featuredItem.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#161A22] via-black/25 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-black/20 lg:to-[#161A22]" />
              </div>

              <div className="flex flex-col justify-center p-6 lg:col-span-5 lg:p-8">
                <span className="text-xs font-medium text-blue-400">
                  Continue Watching · {featuredItem.folder}
                </span>
                <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-3xl">
                  {featuredItem.title}
                </h1>
                <p className="mt-2 text-xs text-slate-400 tabular-nums">
                  {formatDuration(featuredItem.resumeSec)} /{' '}
                  {formatDuration(featuredItem.durationSec)} · {featuredItem.resolution} ·{' '}
                  {featuredItem.codec}
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActivePlayerItem(featuredItem)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    {featuredItem.resumeSec > 0 ? 'Resume Playback' : 'Play Now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowStreamDialog(true)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-[#0D0F14] px-4 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 cursor-pointer"
                  >
                    <Globe className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    Network Stream
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Workspace Filter & View Toolbar (hidden on APK Build tab) */}
        {activeTab !== 'apk' && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-[220px] flex-1 items-center gap-2 sm:max-w-sm">
              <div className="relative flex-1">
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
                  placeholder="Filter by title or folder..."
                  className="h-10 w-full rounded-xl border border-slate-800 bg-[#161A22] pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowStreamDialog(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-800 bg-[#161A22] px-3 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:text-white cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                Stream URL
              </button>

              <label htmlFor="sort-select" className="sr-only">
                Sort media
              </label>
              <select
                id="sort-select"
                value={sortField}
                onChange={(e) => setSortField(e.target.value as SortField)}
                className="h-10 rounded-xl border border-slate-800 bg-[#161A22] px-3 text-xs font-medium text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="date">Sort: Recent</option>
                <option value="title">Sort: Name</option>
                <option value="duration">Sort: Length</option>
                <option value="size">Sort: Size</option>
              </select>

              <div className="flex items-center rounded-xl border border-slate-800 bg-[#161A22] p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
                    viewMode === 'grid' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg cursor-pointer ${
                    viewMode === 'list' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 1: All Videos */}
        {activeTab === 'videos' && (
          <section aria-label="Video library">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">
                Local Videos
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {visibleVideos.length} items
              </span>
            </div>

            {visibleVideos.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#161A22] p-10 text-center">
                <p className="text-sm text-slate-400">
                  No matching videos found. Clear your filter or open a local video file.
                </p>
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
                    onPlay={setActivePlayerItem}
                    onToggleVault={handleToggleVault}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Folders */}
        {activeTab === 'folders' && (
          <section aria-label="Folders library">
            {selectedFolder === null ? (
              <>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-white">
                    Media Folders
                  </h2>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {folderGroups.length} folders
                  </span>
                </div>

                {folderGroups.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-[#161A22] p-10 text-center">
                    <p className="text-sm text-slate-400">No folders match your search.</p>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {folderGroups.map((folder) => (
                      <button
                        key={folder.name}
                        type="button"
                        onClick={() => setSelectedFolder(folder.name)}
                        className="flex items-center gap-4 rounded-xl border border-slate-800 bg-[#161A22] p-4 text-left transition-colors hover:border-slate-700 hover:bg-[#1A202B] cursor-pointer"
                      >
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400">
                          <Folder className="h-6 w-6" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-sm font-semibold text-white truncate">
                            {folder.name}
                          </div>
                          <div className="mt-1 text-xs text-slate-400 tabular-nums">
                            {folder.itemCount} {folder.itemCount === 1 ? 'video' : 'videos'} ·{' '}
                            {formatFileSize(folder.totalSizeBytes)} ·{' '}
                            {formatDuration(folder.totalDurationSec)}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="mb-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(null)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-800 bg-[#161A22] px-3 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    All Folders
                  </button>
                  <h2 className="font-display text-lg font-semibold text-white">
                    {selectedFolder}
                  </h2>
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
                      onPlay={setActivePlayerItem}
                      onToggleVault={handleToggleVault}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* Tab 3: Music / Local Audio */}
        {activeTab === 'music' && (
          <section aria-label="Music library">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">
                Local Music & Audio
              </h2>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {visibleMusic.length} tracks
              </span>
            </div>

            {visibleMusic.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#161A22] p-10 text-center">
                <p className="text-sm text-slate-400">
                  No audio tracks found. Click Open File to load MP3, FLAC, or WAV audio.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleMusic.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    viewMode="list"
                    onPlay={setActivePlayerItem}
                    onToggleVault={handleToggleVault}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab 4: Private Vault */}
        {activeTab === 'vault' && (
          <section aria-label="Private Vault">
            <VaultGate
              expectedPin={vaultPin}
              isUnlocked={isVaultUnlocked}
              onUnlock={() => setIsVaultUnlocked(true)}
              onLock={() => setIsVaultUnlocked(false)}
              onUpdatePin={setVaultPin}
            >
              {vaultItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-[#161A22] p-10 text-center">
                  <p className="text-sm text-slate-400">
                    Your Private Vault is empty. Click Vault on any video card to hide it here.
                  </p>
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
                      onPlay={setActivePlayerItem}
                      onToggleVault={handleToggleVault}
                    />
                  ))}
                </div>
              )}
            </VaultGate>
          </section>
        )}

        {/* Tab 5: Native Android APK & GitHub Actions Auto-Build */}
        {activeTab === 'apk' && <ApkBuildPanel />}
      </main>

      {/* Network Stream URL Dialog */}
      {showStreamDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Open Network Stream"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#161A22] p-6">
            <h2 className="font-display text-lg font-semibold text-white">
              Open Network Stream
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Paste a direct MP4, WebM, or HLS stream URL to launch playback with gesture controls.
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
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-700 bg-[#0D0F14] px-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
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
                  className="min-h-[40px] rounded-lg border border-slate-700 px-4 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer"
                >
                  Play Stream
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Theater Video/Audio Player */}
      {activePlayerItem && (
        <PlayerModal item={activePlayerItem} onClose={handleClosePlayer} />
      )}
    </div>
  );
}
