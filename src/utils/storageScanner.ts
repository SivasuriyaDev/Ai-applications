import type { MediaItem, MediaKind, SubtitleTrack } from '../types/media';
import { isSubtitleFilename, matchSidecarSubtitleFilenames } from './playerState';
import { parseSubtitles } from './subtitles';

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

export function buildMediaItemsFromScannedFiles(entries: ScannedFileEntry[]): MediaItem[] {
  const items: MediaItem[] = [];
  const today = new Date().toISOString().slice(0, 10);

  entries.forEach((entry, index) => {
    const classified = classifyMediaExtension(entry.file.name, entry.file.type);
    if (!classified) return;

    const url = URL.createObjectURL(entry.file);
    items.push({
      id: `scan-${Date.now()}-${index}-${entry.file.name}`,
      title: entry.file.name.replace(/\.[^/.]+$/, ''),
      filename: entry.file.name,
      folder: entry.folderName || (classified.kind === 'audio' ? 'Music' : 'Storage'),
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
      sourceUrl: url,
      isLocalUpload: true,
      isNew: true,
      isPrivate: false,
      audioTracks: [`Default (${classified.codec})`],
      defaultSubtitles: [],
    });
  });

  return items;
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
      for (const match of matches) {
        const file = folderSubs.find((f) => f.name === match.filename);
        if (!file) continue;
        try {
          const text = await file.text();
          const cues = parseSubtitles(text);
          if (cues.length > 0) {
            tracks.push({
              lang: match.lang,
              label: match.label,
              cues,
            });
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

  for await (const handle of iterator) {
    if (handle.kind === 'file') {
      const file = await (handle as FileSystemFileHandle).getFile();
      if (classifyMediaExtension(file.name, file.type) || isSubtitleFilename(file.name)) {
        entries.push({ file, folderName: currentFolder || 'Storage' });
      }
    } else if (handle.kind === 'directory') {
      // Skip hidden Android system trash/cache folders unless explicit
      if (handle.name === '.thumbnails' || handle.name === '.Trash') continue;
      const subEntries = await scanDirectoryHandleRecursive(
        handle as FileSystemDirectoryHandle,
        currentFolder
      );
      entries.push(...subEntries);
    }
  }

  return entries;
}

// IndexedDB persistence for FileSystemDirectoryHandle so Full Storage access persists across sessions
const HANDLE_DB_NAME = 'mx_studio_storage_db';
const HANDLE_STORE = 'handles';
const HANDLE_KEY = 'primary_storage_root';

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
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
    db.close();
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
    db.close();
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
    db.close();
  } catch {
    // Ignore
  }
}
