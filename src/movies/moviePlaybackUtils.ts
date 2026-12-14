import type { MovieStreamOption } from './moviesTypes';

/**
 * Parses a human-readable size label ("1.85 GB", "920 MB", "12.4 GiB") into gigabytes.
 * Defaults to 2.2 GB when unknown.
 */
export function parseStreamSizeGb(sizeLabel?: string): number {
  if (!sizeLabel) return 2.2;
  const m = /([\d.]+)\s*(GB|GIB|MB|MIB)/i.exec(sizeLabel);
  if (!m) return 2.2;
  const n = Number(m[1]) || 0;
  return /M/i.test(m[2]) ? n / 1024 : n;
}

/**
 * Scores a stream for smart default playback:
 * - Strongly prefers stream-friendly 1080p files (compressed <= 3.0 GB, x265/HEVC/WEB-DL/HDRip)
 *   over bloated 8GB+ raw/BluRay REMUX files.
 * - Keeps 720p as the clean second tier when 1080p is unavailable.
 */
export function scoreStreamForSmartDefault(stream: MovieStreamOption): number {
  const titleText = `${stream.displayTitle || ''} ${stream.title || ''} ${stream.filename || ''}`;
  const quality = (stream.qualityLabel || '').toUpperCase();
  const sizeGb = parseStreamSizeGb(stream.sizeLabel);
  const isRemux = /\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b/i.test(titleText);
  const isEfficientCodec = /\b(x265|hevc|h\.?265|10[\s-]?bit)\b/i.test(titleText);
  const isStreamRip = /\b(web[\s._-]?dl|webrip|hdrip|dd\+?5\.1|aac)\b/i.test(titleText);

  let score = 0;
  if (stream.isTamilOrDual) score += 600;
  if (stream.isPureTamil) score += 400;

  if (stream.directUrl && stream.directUrl.trim().length > 0) {
    return 6000 + score + (quality === '1080P' ? 400 : quality === '720P' ? 220 : 120);
  }
  if (stream.pendingResolveUrl && stream.pendingResolveUrl.trim().length > 0) {
    return (
      (stream.isGoogleDrive ? 1800 : 1400) +
      score +
      (quality === '1080P' ? 400 : quality === '720P' ? 220 : 120)
    );
  }

  // Resolution tier: 1080p is the default target, 720p is the primary fallback
  if (quality === '1080P') {
    score += 520;
    if (sizeGb <= 3.0 && !isRemux) {
      score += 280; // Stream-friendly 1080p under 3GB
      if (isEfficientCodec) score += 90; // x265 / HEVC compact 1080p
      if (isStreamRip) score += 40;
    } else if (sizeGb <= 5.0 && !isRemux) {
      score += 120;
    } else if (sizeGb >= 8.0 || isRemux) {
      score -= 420; // Penalize 8GB+ raw remux files heavily
    }
  } else if (quality === '720P') {
    score += 360;
    if (sizeGb <= 2.2 && !isRemux) score += 160;
    else if (sizeGb <= 3.5 && !isRemux) score += 80;
    if (isEfficientCodec) score += 40;
  } else if (quality === 'HD' || quality === 'WEB-DL') {
    score += 300;
    if (sizeGb <= 3.0 && !isRemux) score += 120;
  } else if (quality === '4K' || quality === '2160P' || quality === '1440P') {
    score += 170;
    if (sizeGb >= 8.0 || isRemux) score -= 320;
  } else {
    score += 190;
  }

  if (isRemux) score -= 260;
  if (sizeGb >= 8.0) score -= Math.min(260, Math.round((sizeGb - 7) * 28));

  // Reward active peer availability (capped so dead high-res files don't win)
  const seedBonus = Math.min(240, Math.max(0, stream.seeders) * 5);
  score += seedBonus;
  if (stream.seeders === 0) score -= 180;

  return score;
}

/**
 * Selects the best default movie stream:
 * 1. Stream-friendly 1080p (<= 3GB, x265/HEVC or compressed WEB-DL/HDRip preferred over 8GB+ remux).
 * 2. Automatic fallback to best 720p if no 1080p stream exists.
 * 3. Fallback to highest-scoring available stream otherwise.
 * Users can still manually choose any other quality from the stream list.
 */
export function selectSmartDefaultMovieStream(
  streams: readonly MovieStreamOption[],
  opts: { preferTamil?: boolean } = {}
): MovieStreamOption | null {
  if (!streams || streams.length === 0) return null;
  const preferTamil = opts.preferTamil ?? true;

  const tamilMatches = preferTamil ? streams.filter((s) => s.isTamilOrDual) : [];
  const basePool = tamilMatches.length > 0 ? tamilMatches : [...streams];
  const healthyPool = basePool.filter(
    (s) => Boolean(s.directUrl || s.pendingResolveUrl) || s.seeders > 0
  );
  const workingPool = healthyPool.length > 0 ? healthyPool : basePool;

  const pickHighest = (list: MovieStreamOption[]): MovieStreamOption | null => {
    if (list.length === 0) return null;
    return [...list].sort(
      (a, b) => scoreStreamForSmartDefault(b) - scoreStreamForSmartDefault(a)
    )[0];
  };

  // Tier 1: Default to 1080p (prioritizing stream-friendly <=3GB / x265 over 8GB+ remux)
  const fullHdStreams = workingPool.filter(
    (s) => (s.qualityLabel || '').toUpperCase() === '1080P'
  );
  if (fullHdStreams.length > 0) {
    return pickHighest(fullHdStreams);
  }

  // Tier 2: Automatic fallback to 720p
  const hd720Streams = workingPool.filter(
    (s) => (s.qualityLabel || '').toUpperCase() === '720P'
  );
  if (hd720Streams.length > 0) {
    return pickHighest(hd720Streams);
  }

  // Tier 3: Best remaining stream
  return pickHighest(workingPool);
}

export interface SequentialPieceRanges {
  firstPiece: number;
  lastPiece: number;
  headEndPiece: number;
  tailStartPiece: number;
  headByteEnd: number;
  tailByteStart: number;
  totalFilePieces: number;
}

/**
 * Computes exact sequential piece ranges for the active video file, prioritizing
 * the first 5% (head) and last 2% (tail — MP4 moov atom / MKV Cues) of pieces.
 */
export function computeSequentialPieceRanges(
  fileOffset: number,
  fileLength: number,
  pieceLength: number,
  headRatio = 0.05,
  tailRatio = 0.02
): SequentialPieceRanges {
  const safeLen = Math.max(1, Math.floor(fileLength));
  const safeOffset = Math.max(0, Math.floor(fileOffset));
  const safePieceLen = Math.max(16 * 1024, Math.floor(pieceLength));

  const firstPiece = Math.floor(safeOffset / safePieceLen);
  const lastPiece = Math.max(firstPiece, Math.floor((safeOffset + safeLen - 1) / safePieceLen));
  const totalFilePieces = lastPiece - firstPiece + 1;

  const headCount = Math.max(1, Math.ceil(totalFilePieces * headRatio));
  const tailCount = Math.max(1, Math.ceil(totalFilePieces * tailRatio));

  const headEndPiece = Math.min(lastPiece, firstPiece + headCount - 1);
  const tailStartPiece = Math.max(headEndPiece + 1, lastPiece - tailCount + 1);

  const headByteEnd = Math.min(safeLen - 1, Math.max(0, Math.ceil(safeLen * headRatio) - 1));
  const tailByteStart = Math.max(
    headByteEnd + 1,
    Math.max(0, safeLen - Math.ceil(safeLen * tailRatio))
  );

  return {
    firstPiece,
    lastPiece,
    headEndPiece,
    tailStartPiece: Math.min(tailStartPiece, lastPiece),
    headByteEnd,
    tailByteStart: Math.min(tailByteStart, safeLen - 1),
    totalFilePieces,
  };
}

/**
 * Formats byte/sec transfer speeds cleanly into KB/s or MB/s for the buffering HUD.
 */
export function formatTransferSpeed(bytesPerSec: number): string {
  const safe = Number.isFinite(bytesPerSec) && bytesPerSec > 0 ? bytesPerSec : 0;
  const mbPerSec = safe / (1024 * 1024);
  if (mbPerSec >= 1) {
    return `${mbPerSec.toFixed(2)} MB/s`;
  }
  const kbPerSec = Math.round(safe / 1024);
  return `${kbPerSec} KB/s`;
}

/**
 * Evaluates whether the player has pre-buffered enough seconds ahead of currentTime
 * (default 10-15s target) or reached near the end of the stream.
 */
export function hasMetPrebufferTarget(
  bufferedAheadSec: number,
  targetSec: number,
  durationSec: number,
  currentTimeSec: number
): boolean {
  const safeBuffered = Number.isFinite(bufferedAheadSec) ? Math.max(0, bufferedAheadSec) : 0;
  const safeTarget = Math.max(1, targetSec);
  if (safeBuffered >= safeTarget) return true;
  if (Number.isFinite(durationSec) && durationSec > 0) {
    const remaining = Math.max(0, durationSec - Math.max(0, currentTimeSec));
    if (remaining <= safeTarget && safeBuffered >= Math.max(0.5, remaining - 0.75)) {
      return true;
    }
  }
  return false;
}

/**
 * Deduplicates and ranks movie stream candidates for fast playback + automatic failover.
 * Always places the user's selected primary stream first, followed by up to `maxTotal - 1`
 * distinct high-speed backup sources (direct HTTP first, then smart 1080p stream score & seeders).
 */
export function buildOrderedMovieFallbackCandidates(
  primary: MovieStreamOption,
  pool: MovieStreamOption[],
  maxTotal = 6
): MovieStreamOption[] {
  const limit = Math.max(1, maxTotal);
  const seen = new Set<string>();
  const ordered: MovieStreamOption[] = [];

  const dedupKey = (st: MovieStreamOption): string | null => {
    if (st.directUrl && st.directUrl.trim().length > 0) {
      return `url:${st.directUrl.trim()}`;
    }
    if (st.pendingResolveUrl && st.pendingResolveUrl.trim().length > 0) {
      return `pending:${st.pendingResolveUrl.trim()}`;
    }
    if (st.infoHash && st.infoHash.trim().length > 0) {
      return `ih:${st.infoHash.trim().toLowerCase()}:${st.fileIdx ?? -1}`;
    }
    return null;
  };

  const pushIfUnique = (st: MovieStreamOption) => {
    const key = dedupKey(st);
    if (!key || seen.has(key)) return;
    seen.add(key);
    ordered.push(st);
  };

  pushIfUnique(primary);

  const rankedBackups = [...pool]
    .filter((s) => s.id !== primary.id)
    .sort((a, b) => {
      const aTier = a.directUrl ? 2 : a.pendingResolveUrl ? 1 : 0;
      const bTier = b.directUrl ? 2 : b.pendingResolveUrl ? 1 : 0;
      if (aTier !== bTier) return bTier - aTier;
      if (a.isTamilOrDual !== b.isTamilOrDual) return a.isTamilOrDual ? -1 : 1;
      const aHealthy = a.directUrl || a.pendingResolveUrl || a.seeders > 0 ? 1 : 0;
      const bHealthy = b.directUrl || b.pendingResolveUrl || b.seeders > 0 ? 1 : 0;
      if (aHealthy !== bHealthy) return bHealthy - aHealthy;
      const aScore = scoreStreamForSmartDefault(a);
      const bScore = scoreStreamForSmartDefault(b);
      if (bScore !== aScore) return bScore - aScore;
      if (b.seeders !== a.seeders) return b.seeders - a.seeders;
      return b.qualityRank - a.qualityRank;
    });

  for (const backup of rankedBackups) {
    if (ordered.length >= limit) break;
    pushIfUnique(backup);
  }

  return ordered;
}

/**
 * Selects the next untried candidate index for automatic or manual source failover.
 * Returns null if all candidates have been exhausted.
 */
export function resolveNextMovieCandidateIndex(
  currentIndex: number,
  totalCandidates: number,
  triedIndices: ReadonlySet<number>
): number | null {
  if (totalCandidates <= 1) return null;
  for (let offset = 1; offset < totalCandidates; offset++) {
    const nextIdx = (currentIndex + offset) % totalCandidates;
    if (!triedIndices.has(nextIdx)) {
      return nextIdx;
    }
  }
  return null;
}

/**
 * Formats a concise human-readable badge for a movie source option inside the player bar.
 */
export function formatMovieSourceShortLabel(
  stream: MovieStreamOption,
  index: number,
  total: number
): string {
  const parts: string[] = [stream.qualityLabel || 'HD'];
  if (stream.audioLabel) parts.push(stream.audioLabel);
  if (stream.sizeLabel) parts.push(stream.sizeLabel);
  if (stream.directUrl) {
    parts.push(stream.isGoogleDrive ? 'GDrive Direct' : 'Direct');
  } else if (stream.pendingResolveUrl) {
    parts.push(stream.isGoogleDrive ? 'GDrive (Unwrap)' : 'Direct (Unwrap)');
  } else if (stream.seeders > 0) {
    parts.push(`${stream.seeders} seeds`);
  }
  const suffix = total > 1 ? ` (${index + 1}/${total})` : '';
  return `${parts.join(' · ')}${suffix}`;
}
