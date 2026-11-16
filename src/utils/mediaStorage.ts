import type { MediaItem } from '../types/media';

const MEDIA_DB_NAME = 'mx_studio_vault_blobs_v1';
const MEDIA_BLOB_STORE = 'media_blobs';
export const MEDIA_METADATA_STORAGE_KEY = 'mx_studio_media_library_v1';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MEDIA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(MEDIA_BLOB_STORE)) {
        req.result.createObjectStore(MEDIA_BLOB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMediaBlob(id: string, blob: Blob): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_BLOB_STORE, 'readwrite');
      tx.objectStore(MEDIA_BLOB_STORE).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB quota or private-mode failures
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
    db.close();
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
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
    db.close();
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
  try {
    const serializable = items.map((item) => ({
      ...item,
      // Never persist ephemeral blob: strings directly; blobs live in IndexedDB
      sourceUrl:
        item.sourceUrl && item.sourceUrl.startsWith('blob:') ? undefined : item.sourceUrl,
    }));
    localStorage.setItem(MEDIA_METADATA_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore localStorage quota errors
  }
}
