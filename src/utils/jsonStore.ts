import fs from 'fs';
import path from 'path';

const DATA_DIR = process.env.MX_DATA_DIR
  ? path.resolve(process.env.MX_DATA_DIR)
  : path.resolve(process.cwd(), 'data');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function resolveSafeJsonPath(filename: string): string {
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const finalName = safeName.endsWith('.json') ? safeName : `${safeName}.json`;
  return path.join(DATA_DIR, finalName);
}

export function readJsonFile<T>(filename: string): T | null {
  try {
    const filePath = resolveSafeJsonPath(filename);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeJsonFile<T>(filename: string, data: T): boolean {
  try {
    ensureDataDir();
    const filePath = resolveSafeJsonPath(filename);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch {
    return false;
  }
}

export interface JsonRecordItem<T> {
  value: T;
  savedAt: number;
}

export function readJsonRecordEntry<T>(filename: string, key: string): T | null {
  if (!key) return null;
  const record = readJsonFile<Record<string, JsonRecordItem<T>>>(filename);
  const hit = record?.[key];
  return hit && hit.value !== undefined ? hit.value : null;
}

export function readJsonRecordMetaEntry<T>(
  filename: string,
  key: string
): JsonRecordItem<T> | null {
  if (!key) return null;
  const record = readJsonFile<Record<string, JsonRecordItem<T>>>(filename);
  const hit = record?.[key];
  return hit && hit.value !== undefined ? hit : null;
}

export function writeJsonRecordEntry<T>(
  filename: string,
  key: string,
  value: T,
  maxEntries = 100
): boolean {
  if (!key) return false;
  const existing = readJsonFile<Record<string, JsonRecordItem<T>>>(filename) || {};
  existing[key] = { value, savedAt: Date.now() };
  const entries = Object.entries(existing);
  if (entries.length > maxEntries) {
    entries.sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
    const trimmed = Object.fromEntries(entries.slice(0, maxEntries));
    return writeJsonFile(filename, trimmed);
  }
  return writeJsonFile(filename, existing);
}
