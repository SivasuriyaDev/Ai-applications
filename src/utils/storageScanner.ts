import type { MediaItem, MediaKind, SubtitleTrack } from '../types/media';
import {
  buildGeneratedTrackArtworkDataUrl,
  parseTrackTitleAndArtist,
} from './audioMetadata';
import { isSubtitleFilename, matchSidecarSubtitleFilenames } from './playerState';
import { parseSubtitles } from './subtitles';

export const COVER_IMAGE_FILENAME_REGEX =
  /^(?:cover|folder|album|front|artwork|poster|thumb|albumart(?:small|large)?)\.(?:jpe?g|png|webp)$/i;

export function isFolderCoverImageFilename(filename: string): boolean {
  return COVER_IMAGE_FILENAME_REGEX.test(filename.trim());
}

export const SUPPORTED_VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mkv',
  'webm',
  'avi',
  'mov',
  'm4v',
  'ts',
  'm2ts',
  'mts',
  'flv',
  'wmv',
  '3gp',
  '3g2',
  'vob',
  'mpg',
  'mpeg',
  'ogv',
  'rmvb',
  'rm',
  'divx',
  'asf',
  'wtv',
  'f4v',
]);

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  'mp3',
  'flac',
  'alac',
  'opus',
  'ogg',
  'oga',
  'aac',
  'm4a',
  'm4b',
  'wav',
  'ac3',
  'eac3',
  'ec3',
  'dts',
  'dtshd',
  'truehd',
  'mlp',
  'wma',
  'amr',
  'awb',
  'aiff',
  'aif',
  'ape',
  'wv',
  'mka',
  'caf',
  '3ga',
  'tta',
  'dsf',
  'dff',
  'mid',
  'midi',
]);

export const ALL_AUDIO_FORMATS_LABEL = [
  'MP3',
  'FLAC',
  'ALAC',
  'OPUS',
  'OGG',
  'AAC',
  'M4A',
  'WAV',
  'AC3',
  'E-AC3',
  'DTS',
  'DTS-HD',
  'TrueHD',
  'WMA',
  'APE',
  'WavPack',
  'MKA',
  'AMR',
  'AIFF',
  'DSD',
] as const;

export const BROWSER_PLAYABLE_AUDIO_CODECS = new Set([
  'MP3',
  'FLAC',
  'OPUS',
  'OGG',
  'OGA',
  'AAC',
  'M4A',
  'M4B',
  'WAV',
  'WEBM',
  'ALAC',
  'CAF',
  'AIFF',
  'AIF',
]);

export function classifyMediaExtension(
  filename: string,
  mimeType = ''
): { kind: MediaKind; codec: string } | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (SUPPORTED_VIDEO_EXTENSIONS.has(ext) || mimeType.startsWith('video/')) {
    return { kind: 'video', codec: ext ? ext.toUpperCase() : 'VIDEO' };
  }
  if (SUPPORTED_AUDIO_EXTENSIONS.has(ext) || mimeType.startsWith('audio/')) {
    return { kind: 'audio', codec: ext ? ext.toUpperCase() : 'AUDIO' };
  }
  return null;
}

export interface ScannedFileEntry {
  file: File;
  folderName: string;
}

export interface ScannedMediaBuildResult {
  items: MediaItem[];
  fileById: Map<string, File>;
  matchedFilesByKey: Map<string, File>;
}

function createMediaItemFromEntry(
  entry: ScannedFileEntry,
  classified: { kind: MediaKind; codec: string },
  id: string,
  today: string
): MediaItem {
  const folder = entry.folderName || (classified.kind === 'audio' ? 'Music' : 'Storage');
  const parsedTrack =
    classified.kind === 'audio'
      ? parseTrackTitleAndArtist({
          filename: entry.file.name,
          folder,
        })
      : null;

  const title =
    parsedTrack?.title || entry.file.name.replace(/\.[^/.]+$/, '');

  return {
    id,
    title,
    ...(parsedTrack?.artist ? { artist: parsedTrack.artist } : {}),
    filename: entry.file.name,
    folder,
    kind: classified.kind,
    durationSec: 120,
    resumeSec: 0,
    sizeBytes: entry.file.size,
    resolution:
      classified.kind === 'audio'
        ? `${classified.codec} Audio`
        : 'Auto-Detected',
    codec: classified.codec,
    dateAdded: today,
    ...(classified.kind === 'audio'
      ? {
          thumbnailUrl: buildGeneratedTrackArtworkDataUrl(
            title,
            parsedTrack?.artist,
            `${folder}/${entry.file.name}`
          ),
        }
      : {}),
    sourceUrl: URL.createObjectURL(entry.file),
    ...(typeof (entry.file as { path?: string }).path === 'string' &&
    (entry.file as { path?: string }).path
      ? { filePath: (entry.file as { path?: string }).path }
      : {}),
    isLocalUpload: true,
    isNew: true,
    isPrivate: false,
    audioTracks: [`Default (${classified.codec})`],
    defaultSubtitles: [],
  };
}

export function extractFolderCoverFiles(entries: ScannedFileEntry[]): Map<string, File> {
  const covers = new Map<string, File>();
  for (const entry of entries) {
    if (isFolderCoverImageFilename(entry.file.name)) {
      const folderKey = entry.folderName || 'Storage';
      if (!covers.has(folderKey)) {
        covers.set(folderKey, entry.file);
      }
    }
  }
  return covers;
}

export function buildMediaItemsFromScannedFiles(entries: ScannedFileEntry[]): MediaItem[] {
  const items: MediaItem[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const stamp = Date.now();

  entries.forEach((entry, index) => {
    const classified = classifyMediaExtension(entry.file.name, entry.file.type);
    if (!classified) return;
    items.push(
      createMediaItemFromEntry(
        entry,
        classified,
        `scan-${stamp}-${index}-${entry.file.name}`,
        today
      )
    );
  });

  return items;
}

/**
 * Builds MediaItems only for entries not already in `existingKeys`, while returning
 * exact `File` mappings both for new items and already-known `${folder}/${filename}` keys
 * (preventing duplicate blob URL creation and leaks on rescan).
 */
export function buildScannedMediaWithFiles(
  entries: ScannedFileEntry[],
  existingKeys?: Set<string>
): ScannedMediaBuildResult {
  const items: MediaItem[] = [];
  const fileById = new Map<string, File>();
  const matchedFilesByKey = new Map<string, File>();
  const today = new Date().toISOString().slice(0, 10);
  const stamp = Date.now();
  const seenKeys = new Set(existingKeys);

  entries.forEach((entry, index) => {
    const classified = classifyMediaExtension(entry.file.name, entry.file.type);
    if (!classified) return;
    const folder = entry.folderName || (classified.kind === 'audio' ? 'Music' : 'Storage');
    const key = `${folder}/${entry.file.name}`;

    if (existingKeys && existingKeys.has(key)) {
      if (!matchedFilesByKey.has(key)) {
        matchedFilesByKey.set(key, entry.file);
      }
      return;
    }

    // Also skip exact duplicates within the same scan batch
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);

    const id = `scan-${stamp}-${index}-${entry.file.name}`;
    const item = createMediaItemFromEntry(entry, classified, id, today);
    items.push(item);
    fileById.set(id, entry.file);
  });

  return { items, fileById, matchedFilesByKey };
}

export async function attachSidecarSubtitlesFromEntries(
  items: MediaItem[],
  entries: ScannedFileEntry[]
): Promise<MediaItem[]> {
  const subsByFolder = new Map<string, File[]>();
  for (const entry of entries) {
    if (isSubtitleFilename(entry.file.name)) {
      const folderKey = entry.folderName || 'Storage';
      const list = subsByFolder.get(folderKey) ?? [];
      list.push(entry.file);
      subsByFolder.set(folderKey, list);
    }
  }
  if (subsByFolder.size === 0) return items;

  const parsedCache = new Map<File, ReturnType<typeof parseSubtitles>>();

  const updated = await Promise.all(
    items.map(async (item) => {
      if (item.kind !== 'video') return item;
      const folderSubs = subsByFolder.get(item.folder);
      if (!folderSubs || folderSubs.length === 0) return item;

      const matches = matchSidecarSubtitleFilenames(
        item.filename,
        folderSubs.map((f) => f.name)
      );
      if (matches.length === 0) return item;

      const tracks: SubtitleTrack[] = [...(item.subtitleTracks ?? [])];
      const existingLabels = new Set(tracks.map((t) => `${t.lang}:${t.label}`));
      for (const match of matches) {
        if (existingLabels.has(`${match.lang}:${match.label}`)) continue;
        const file = folderSubs.find((f) => f.name === match.filename);
        if (!file) continue;
        try {
          let cues = parsedCache.get(file);
          if (!cues) {
            const text = await file.text();
            cues = parseSubtitles(text);
            parsedCache.set(file, cues);
          }
          if (cues.length > 0) {
            tracks.push({
              lang: match.lang,
              label: match.label,
              cues,
            });
            existingLabels.add(`${match.lang}:${match.label}`);
          }
        } catch {
          // Ignore unreadable sidecar file
        }
      }

      if (tracks.length === 0) return item;
      return {
        ...item,
        defaultSubtitles: item.defaultSubtitles.length > 0 ? item.defaultSubtitles : tracks[0].cues,
        subtitleTracks: tracks,
      };
    })
  );

  return updated;
}

const SCAN_CONCURRENCY = 10;

async function mapWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

/**
 * Recursively scans a FileSystemDirectoryHandle (granted once by user) and collects all video, audio, and sidecar subtitle files grouped by subfolder.
 */
export async function scanDirectoryHandleRecursive(
  dirHandle: FileSystemDirectoryHandle,
  pathPrefix = ''
): Promise<ScannedFileEntry[]> {
  const entries: ScannedFileEntry[] = [];
  const currentFolder = pathPrefix ? `${pathPrefix} / ${dirHandle.name}` : dirHandle.name;

  const iterator = (
    dirHandle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }
  ).values();

  const fileHandles: FileSystemFileHandle[] = [];
  const dirHandles: FileSystemDirectoryHandle[] = [];

  for await (const handle of iterator) {
    if (handle.kind === 'file') {
      // Quick extension pre-filter before paying IPC cost for handle.getFile()
      const lower = handle.name.toLowerCase();
      const dotIdx = lower.lastIndexOf('.');
      const ext = dotIdx >= 0 ? lower.slice(dotIdx + 1) : '';
      if (
        SUPPORTED_VIDEO_EXTENSIONS.has(ext) ||
        SUPPORTED_AUDIO_EXTENSIONS.has(ext) ||
        isSubtitleFilename(handle.name) ||
        isFolderCoverImageFilename(handle.name) ||
        dotIdx === -1
      ) {
        fileHandles.push(handle as FileSystemFileHandle);
      }
    } else if (handle.kind === 'directory') {
      // Skip hidden Android system trash/cache folders unless explicit
      if (handle.name === '.thumbnails' || handle.name === '.Trash') continue;
      dirHandles.push(handle as FileSystemDirectoryHandle);
    }
  }

  await mapWithConcurrency(fileHandles, SCAN_CONCURRENCY, async (fh) => {
    try {
      const file = await fh.getFile();
      if (
        classifyMediaExtension(file.name, file.type) ||
        isSubtitleFilename(file.name) ||
        isFolderCoverImageFilename(file.name)
      ) {
        entries.push({ file, folderName: currentFolder || 'Storage' });
      }
    } catch {
      // Skip unreadable file handles
    }
  });

  if (dirHandles.length > 0) {
    const subResults = await Promise.all(
      dirHandles.map((subDir) => scanDirectoryHandleRecursive(subDir, currentFolder))
    );
    for (const subEntries of subResults) {
      for (const entry of subEntries) {
        entries.push(entry);
      }
    }
  }

  return entries;
}

// IndexedDB persistence for FileSystemDirectoryHandle so Full Storage access persists across sessions
const HANDLE_DB_NAME = 'mx_studio_storage_db';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'primary_storage_root';

let cachedHandleDbPromise: Promise<IDBDatabase> | null = null;

function openHandleDb(): Promise<IDBDatabase> {
  if (cachedHandleDbPromise) return cachedHandleDbPromise;

  cachedHandleDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedHandleDbPromise = null;
      };
      db.onclose = () => {
        cachedHandleDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedHandleDbPromise = null;
      reject(req.error);
    };
  });

  return cachedHandleDbPromise;
}

export async function saveDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB errors inside restricted contexts
  }
}

export async function loadSavedDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDb();
    const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => resolve(null);
    });
    return handle;
  } catch {
    return null;
  }
}

export async function clearSavedDirectoryHandle(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
