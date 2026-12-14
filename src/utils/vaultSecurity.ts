/**
 * Client-side Private Vault cryptographic PIN & lockout utilities.
 * Uses salted PBKDF2-SHA256 (100,000 iterations) via Web Crypto API with
 * constant-time comparison and persistent brute-force cooldown tracking.
 */

export const STORAGE_VAULT_PIN_LEGACY_KEY = 'mx_studio_vault_pin_v1';
export const STORAGE_VAULT_PIN_HASH_KEY = 'mx_studio_vault_pin_hash_v2';
export const STORAGE_VAULT_LOCKOUT_KEY = 'mx_studio_vault_lockout_v1';

const DEFAULT_VAULT_PIN = '1234';
const PBKDF2_ITERATIONS = 100_000;
const MAX_ATTEMPTS_BEFORE_LOCKOUT = 5;
const BASE_LOCKOUT_MS = 30_000;
const MAX_LOCKOUT_MS = 120_000;

export interface VaultLockoutState {
  failedAttempts: number;
  lockoutCount: number;
  lockedUntilMs: number;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function generateSaltHex(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Fallback deterministic keyed digest ONLY when Web Crypto SubtleCrypto is unavailable
 * (e.g. non-localhost insecure HTTP context). Never stores plaintext.
 */
function fallbackStretchedDigestHex(pin: string, saltHex: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  const seed = `mx-vault-v2:${saltHex}:${pin}`;
  for (let round = 0; round < 4096; round++) {
    for (let i = 0; i < seed.length; i++) {
      const c = seed.charCodeAt(i) ^ (round & 0xff);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + round), 0x85ebca6b) >>> 0;
      h3 = Math.imul(h3 ^ (h1 >>> 13), 0xc2b2ae35) >>> 0;
      h4 = Math.imul(h4 ^ (h2 >>> 15), 0x27d4eb2f) >>> 0;
    }
  }
  return [h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function derivePbkdf2Hex(pin: string, saltHex: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const enc = new TextEncoder();
    const keyMaterial = await subtle.importKey(
      'raw',
      enc.encode(pin),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const saltBytes = hexToBytes(saltHex);
    const saltBuffer = new ArrayBuffer(saltBytes.byteLength);
    new Uint8Array(saltBuffer).set(saltBytes);
    const bits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBuffer,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return bytesToHex(new Uint8Array(bits));
  }
  return fallbackStretchedDigestHex(pin, saltHex);
}

export async function hashVaultPin(pin: string, explicitSaltHex?: string): Promise<string> {
  const saltHex = explicitSaltHex || generateSaltHex(16);
  const usesSubtle = Boolean(globalThis.crypto?.subtle);
  const digestHex = await derivePbkdf2Hex(pin, saltHex);
  return `${usesSubtle ? 'v2p' : 'v2f'}:${saltHex}:${digestHex}`;
}

export async function verifyVaultPinHash(candidatePin: string, storedRecord: string): Promise<boolean> {
  if (!/^\d{4}$/.test(candidatePin) || !storedRecord) return false;
  const parts = storedRecord.split(':');
  if (parts.length !== 3) return false;
  const [scheme, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;

  if (scheme === 'v2p') {
    if (!globalThis.crypto?.subtle) return false;
    const actualHex = await derivePbkdf2Hex(candidatePin, saltHex);
    return timingSafeEqualStr(actualHex, expectedHex);
  }
  if (scheme === 'v2f') {
    const actualHex = fallbackStretchedDigestHex(candidatePin, saltHex);
    return timingSafeEqualStr(actualHex, expectedHex);
  }
  return false;
}

export async function loadOrMigrateVaultPinHash(): Promise<{
  hash: string;
  isDefaultPin: boolean;
}> {
  try {
    const existingHash = localStorage.getItem(STORAGE_VAULT_PIN_HASH_KEY);
    if (existingHash && /^v2[pf]:[a-f0-9]+:[a-f0-9]+$/i.test(existingHash)) {
      // Ensure any old plaintext key is purged
      localStorage.removeItem(STORAGE_VAULT_PIN_LEGACY_KEY);
      const isDefaultPin = await verifyVaultPinHash(DEFAULT_VAULT_PIN, existingHash);
      return { hash: existingHash, isDefaultPin };
    }

    const legacyPlain = localStorage.getItem(STORAGE_VAULT_PIN_LEGACY_KEY);
    const pinToMigrate = legacyPlain && /^\d{4}$/.test(legacyPlain) ? legacyPlain : DEFAULT_VAULT_PIN;
    const hashed = await hashVaultPin(pinToMigrate);
    localStorage.setItem(STORAGE_VAULT_PIN_HASH_KEY, hashed);
    localStorage.removeItem(STORAGE_VAULT_PIN_LEGACY_KEY);
    return { hash: hashed, isDefaultPin: pinToMigrate === DEFAULT_VAULT_PIN };
  } catch {
    const hashed = await hashVaultPin(DEFAULT_VAULT_PIN);
    return { hash: hashed, isDefaultPin: true };
  }
}

export async function saveNewVaultPin(newPin: string): Promise<{
  hash: string;
  isDefaultPin: boolean;
}> {
  const hashed = await hashVaultPin(newPin);
  try {
    localStorage.setItem(STORAGE_VAULT_PIN_HASH_KEY, hashed);
    localStorage.removeItem(STORAGE_VAULT_PIN_LEGACY_KEY);
    clearVaultLockoutState();
  } catch {
    // Ignore storage quota issues
  }
  return { hash: hashed, isDefaultPin: newPin === DEFAULT_VAULT_PIN };
}

export function readVaultLockoutState(nowMs = Date.now()): VaultLockoutState {
  try {
    const raw = localStorage.getItem(STORAGE_VAULT_LOCKOUT_KEY);
    if (!raw) return { failedAttempts: 0, lockoutCount: 0, lockedUntilMs: 0 };
    const parsed = JSON.parse(raw) as Partial<VaultLockoutState>;
    const lockedUntilMs = typeof parsed.lockedUntilMs === 'number' ? parsed.lockedUntilMs : 0;
    const failedAttempts = typeof parsed.failedAttempts === 'number' ? parsed.failedAttempts : 0;
    const lockoutCount = typeof parsed.lockoutCount === 'number' ? parsed.lockoutCount : 0;
    if (lockedUntilMs > 0 && lockedUntilMs <= nowMs) {
      return { failedAttempts: 0, lockoutCount, lockedUntilMs: 0 };
    }
    return { failedAttempts, lockoutCount, lockedUntilMs };
  } catch {
    return { failedAttempts: 0, lockoutCount: 0, lockedUntilMs: 0 };
  }
}

export function recordVaultFailedAttempt(nowMs = Date.now()): {
  state: VaultLockoutState;
  remainingBeforeLock: number;
  lockedNow: boolean;
} {
  const prev = readVaultLockoutState(nowMs);
  const failedAttempts = prev.failedAttempts + 1;
  let lockoutCount = prev.lockoutCount;
  let lockedUntilMs = prev.lockedUntilMs;
  let lockedNow = false;

  if (failedAttempts >= MAX_ATTEMPTS_BEFORE_LOCKOUT) {
    lockoutCount += 1;
    const penaltyMs = Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * Math.pow(2, lockoutCount - 1));
    lockedUntilMs = nowMs + penaltyMs;
    lockedNow = true;
  }

  const next: VaultLockoutState = {
    failedAttempts: lockedNow ? 0 : failedAttempts,
    lockoutCount,
    lockedUntilMs,
  };
  try {
    localStorage.setItem(STORAGE_VAULT_LOCKOUT_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return {
    state: next,
    remainingBeforeLock: lockedNow ? 0 : Math.max(0, MAX_ATTEMPTS_BEFORE_LOCKOUT - failedAttempts),
    lockedNow,
  };
}

export function clearVaultLockoutState(): void {
  try {
    localStorage.removeItem(STORAGE_VAULT_LOCKOUT_KEY);
  } catch {
    // Ignore
  }
}

export function isSafeMediaHref(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (trimmed.startsWith('blob:')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
