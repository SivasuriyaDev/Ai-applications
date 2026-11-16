import type { MediaItem } from '../types/media';

// Clean slate: no pre-loaded fake demo videos or example songs.
// Users populate the library via One-Tap Storage Folder Auto-Scan, Local File Picker, or Network Stream.
export const DEMO_MEDIA: MediaItem[] = [];
