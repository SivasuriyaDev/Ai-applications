import type { MediaItem } from '../types/media';

const MEDIA_DB_NAME = 'mx_studio_vault_blobs_v1';
const MEDIA_BLOB_STORE = 'media_blobs';
export const MEDIA_METADATA_STORAGE_KEY = 'mx_studio_media_library_v1';

let cachedMediaDbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (cachedMediaDbPromise) return cachedMediaDbPromise;

  cachedMediaDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(MEDIA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(MEDIA_BLOB_STORE)) {
        req.result.createObjectStore(MEDIA_BLOB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedMediaDbPromise = null;
      };
      db.onclose = () => {
        cachedMediaDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedMediaDbPromise = null;
      reject(req.error);
    };
  });

  return cachedMediaDbPromise;
}

const MAX_IDB_BLOB_BYTES = 350 * 1024 * 1024; // Avoid stalling/crashing browser IndexedDB on multi-GB files

export async function saveMediaBlob(id: string, blob: Blob): Promise<void> {
  if (typeof indexedDB === 'undefined' || blob.size > MAX_IDB_BLOB_BYTES) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readwrite');
      tx.objectStore(MEDIA_BLOB_STORE).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB quota or private-mode failures
  }
}

export async function saveMediaBlobs(
  entries: Array<{ id: string; blob: Blob }>
): Promise<void> {
  if (typeof indexedDB === 'undefined' || entries.length === 0) return;
  const persistable = entries.filter((entry) => entry.blob.size <= MAX_IDB_BLOB_BYTES);
  if (persistable.length === 0) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_BLOB_STORE);
      for (const entry of persistable) {
        store.put(entry.blob, entry.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback to best-effort per-item writes if batch exceeds quota
    for (const entry of persistable) {
      await saveMediaBlob(entry.id, entry.blob);
    }
  }
}

export async function loadMediaBlobUrl(id: string): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openMediaDb();
    const blob = await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readonly');
      const req = tx.objectStore(MEDIA_BLOB_STORE).get(id);
      req.onsuccess = () => resolve((req.result as Blob) ?? null);
      req.onerror = () => resolve(null);
    });
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}

export async function loadMediaBlobUrls(
  ids: string[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (typeof indexedDB === 'undefined' || ids.length === 0) return result;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readonly');
      const store = tx.objectStore(MEDIA_BLOB_STORE);
      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          const blob = req.result as Blob | undefined;
          if (blob) {
            result[id] = URL.createObjectURL(blob);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore read errors
  }
  return result;
}

export async function deleteMediaBlobs(ids: string[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || ids.length === 0) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_BLOB_STORE);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export function loadSavedMediaLibrary(): MediaItem[] {
  try {
    const raw = localStorage.getItem(MEDIA_METADATA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MediaItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({
      ...item,
      // Stale blob: URLs from a prior session must be rehydrated from IndexedDB
      sourceUrl:
        item.sourceUrl && item.sourceUrl.startsWith('blob:') ? undefined : item.sourceUrl,
    }));
  } catch {
    return [];
  }
}

export function saveMediaLibrary(items: MediaItem[]): void {
  const serializable = items.map((item) => ({
    ...item,
    // Never persist ephemeral blob: strings directly; blobs live in IndexedDB
    sourceUrl:
      item.sourceUrl && item.sourceUrl.startsWith('blob:') ? undefined : item.sourceUrl,
  }));
  try {
    localStorage.setItem(MEDIA_METADATA_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // QuotaExceededError fallback: strip heavy subtitle cue bodies while keeping all media metadata
    try {
      const compact = serializable.map((item) => ({
        ...item,
        defaultSubtitles: [],
        subtitleTracks: item.subtitleTracks?.map((track) => ({
          ...track,
          cues: [],
        })),
      }));
      localStorage.setItem(MEDIA_METADATA_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore unrecoverable localStorage quota errors
    }
  }
}
