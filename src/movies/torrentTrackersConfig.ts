import { isSafeExternalTrackerUrl } from '../utils/videoExtractor.ts';

/**
 * Easy-to-update list of active public UDP, WSS, and HTTPS trackers.
 * Dynamically injected (without duplicates) into every magnet link before
 * passing it to the torrent engine.
 */
export const PUBLIC_FALLBACK_TRACKERS: readonly string[] = [
  // Active Public UDP Trackers
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://tracker.moeking.me:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker1.bt.moack.co.kr:80/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker.dump.cl:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://p4p.arenabg.com:1337/announce',
  'udp://9.rarbg.com:2810/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://movies.zsw.ca:6969/announce',
  'udp://tracker.tryhackx.org:6969/announce',
  // Active Public WebSocket (WSS) Trackers
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.fastcast.nz',
  'wss://tracker.webtorrent.dev',
  // Active Public HTTP/HTTPS Fallback Trackers
  'https://tracker.tamersunion.org:443/announce',
  'https://tracker.gbitt.info:443/announce',
  'http://tracker.openbittorrent.com:80/announce',
] as const;

/**
 * Tuned streaming defaults for smooth 1080p P2P playback without peer choking.
 */
export const TORRENT_ENGINE_CONFIG = {
  /** Balanced upload cap (~90 KB/s, within 75-100 KB/s) — never 0 so peers don't choke us */
  uploadLimitBytesPerSec: 90 * 1024,
  /** Active unchoked upload slots for tit-for-tat reciprocity */
  uploadSlots: 4,
  /** Maximum concurrent peer connections per active movie */
  maxConnections: 220,
  /** Prioritize the first 5% of the active video file's pieces */
  headPriorityRatio: 0.05,
  /** Prioritize the last 2% of the active video file's pieces (MP4 moov / MKV Cues) */
  tailPriorityRatio: 0.02,
  /** Pre-buffer target in seconds before starting playback (10-15s sweet spot) */
  prebufferTargetSec: 12,
  /** Explicit peer discovery & ISP throttling mitigation flags */
  enableDht: true,
  enablePex: true,
  enableProtocolEncryption: true,
} as const;

export interface InjectedMagnetResult {
  magnetUri: string;
  trackers: string[];
  infoHash: string | null;
}

function normalizeTrackerKey(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase();
}

/**
 * Parses a magnet URI (or bare 32/40-char infoHash) and appends active public
 * UDP/WSS fallback trackers while deduplicating and blocking unsafe hosts.
 */
export function injectPublicTrackersIntoMagnet(
  rawMagnetOrHash: string,
  extraTrackers: readonly string[] = [],
  displayName?: string,
  fallbackTrackers: readonly string[] = PUBLIC_FALLBACK_TRACKERS
): InjectedMagnetResult {
  const trimmed = rawMagnetOrHash.trim();
  const seenKeys = new Set<string>();
  const mergedTrackers: string[] = [];

  const addTrackerIfValid = (raw: string) => {
    const cleaned = raw.replace(/^tracker:/i, '').trim();
    if (!cleaned || !isSafeExternalTrackerUrl(cleaned)) return;
    const key = normalizeTrackerKey(cleaned);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    mergedTrackers.push(cleaned);
  };

  let infoHash: string | null = null;
  let resolvedDn = displayName?.trim() || '';
  const preservedParams: Array<[string, string]> = [];

  if (/^magnet:\?/i.test(trimmed)) {
    const queryStr = trimmed.slice(trimmed.indexOf('?') + 1);
    const params = new URLSearchParams(queryStr);
    for (const [key, val] of params.entries()) {
      const lowerKey = key.toLowerCase();
      if (lowerKey === 'xt') {
        const hashMatch = /^urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})$/i.exec(val.trim());
        if (hashMatch) {
          infoHash = hashMatch[1].toLowerCase();
        }
        preservedParams.push([key, val]);
      } else if (lowerKey === 'dn') {
        if (!resolvedDn && val.trim()) resolvedDn = val.trim();
      } else if (lowerKey === 'tr') {
        addTrackerIfValid(val);
      } else {
        preservedParams.push([key, val]);
      }
    }
  } else if (/^([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})$/.test(trimmed)) {
    infoHash = trimmed.toLowerCase();
    preservedParams.push(['xt', `urn:btih:${infoHash}`]);
  }

  for (const t of extraTrackers) {
    addTrackerIfValid(t);
  }
  for (const t of fallbackTrackers) {
    addTrackerIfValid(t);
  }

  const parts: string[] = [];
  if (preservedParams.length > 0) {
    for (const [k, v] of preservedParams) {
      if (k.toLowerCase() === 'xt' && /^urn:btih:/i.test(v)) {
        parts.push(`xt=${v}`);
      } else {
        parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
      }
    }
  } else if (infoHash) {
    parts.push(`xt=urn:btih:${infoHash}`);
  }

  if (resolvedDn) {
    parts.push(`dn=${encodeURIComponent(resolvedDn)}`);
  }
  for (const tr of mergedTrackers) {
    parts.push(`tr=${encodeURIComponent(tr)}`);
  }

  return {
    magnetUri: `magnet:?${parts.join('&')}`,
    trackers: mergedTrackers,
    infoHash,
  };
}
