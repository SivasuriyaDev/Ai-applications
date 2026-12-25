import type { MovieStreamOption, SeriesEpisodeOption } from './moviesTypes';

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

export type ContentPriorityCategory = 'movie' | 'dubbed_series' | 'tamil_series';

export function is1080pQuality(qualityLabel?: string): boolean {
  return /\b1080p\b/i.test(qualityLabel || '');
}

export function cleanQualityBadge(qualityLabel?: string): string {
  const cleaned = (qualityLabel || '').replace(/\s*\[Torrent Link Fallback\]\s*/gi, '').trim();
  if (is1080pQuality(cleaned)) return '1080p';
  return cleaned || '1080p';
}

export function isNetMirrorStream(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl' | 'directUrl'>
): boolean {
  const src = `${stream.sourceAddon || ''} ${stream.providerName || ''}`.toLowerCase();
  if (src.includes('netmirror')) return true;
  const urls = `${stream.pendingResolveUrl || ''} ${stream.directUrl || ''}`.toLowerCase();
  return (
    urls.includes('netmirror.film') ||
    urls.includes('netmirror.movie') ||
    urls.includes('aoneroom.com') ||
    urls.includes('hakunaymatata.com')
  );
}

export function is1TamilMvStream(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl'>
): boolean {
  const src = `${stream.sourceAddon || ''} ${stream.providerName || ''} ${stream.pendingResolveUrl || ''}`.toLowerCase();
  return src.includes('1tamilmv');
}

export function isIsaiDubStream(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl'>
): boolean {
  const src = `${stream.sourceAddon || ''} ${stream.providerName || ''}`.toLowerCase();
  if (src.includes('isaidub')) return true;
  const u = (stream.pendingResolveUrl || '').toLowerCase();
  return u.includes('isaidub') || u.includes('isaiidub') || u.includes('dubpage') || u.includes('dubmv') || u.includes('uptodub');
}

export function isMoviesdaStream(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl'>
): boolean {
  const src = `${stream.sourceAddon || ''} ${stream.providerName || ''}`.toLowerCase();
  if (src.includes('moviesda')) return true;
  const u = (stream.pendingResolveUrl || '').toLowerCase();
  return u.includes('moviesda') || u.includes('moviespage') || u.includes('downloadpage');
}

export function isKuttyMoviesStream(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl' | 'directUrl'>
): boolean {
  const src = `${stream.sourceAddon || ''} ${stream.providerName || ''}`.toLowerCase();
  if (src.includes('kuttymovies') || src.includes('kuttyload')) return true;
  const u = `${stream.pendingResolveUrl || ''} ${stream.directUrl || ''}`.toLowerCase();
  return u.includes('kuttymovies') || u.includes('downloadkutty') || u.includes('kuttyload');
}

export function getStreamPrioritySourceLabel(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl' | 'directUrl'>
): string {
  if (isNetMirrorStream(stream)) return 'NetMirror';
  if (isIsaiDubStream(stream)) return 'isaiDub';
  if (isMoviesdaStream(stream)) return 'Moviesda';
  if (isKuttyMoviesStream(stream)) return 'KuttyMovies';
  if (is1TamilMvStream(stream)) return '1TamilMV';
  return stream.providerName || stream.sourceAddon || '';
}

/**
 * Returns source ranking tier based on content category:
 * - Movie: 1. NetMirror -> 2. 1TamilMV Direct -> 3. 1TamilMV Torrent -> 4. isaiDub/Moviesda/KuttyMovies Direct -> 5. Other Direct -> 6. Other Torrents
 * - Dubbed Series: 1. NetMirror -> 2. isaiDub Direct -> 3. 1TamilMV Direct -> 4. 1TamilMV Torrent -> 5. Moviesda/Other Direct -> 6. Other Torrents
 * - Tamil Series: 1. NetMirror -> 2. Moviesda Direct -> 3. 1TamilMV Direct -> 4. 1TamilMV Torrent -> 5. isaiDub/Other Direct -> 6. Other Torrents
 */
export function getStreamPriorityTier(
  stream: Pick<MovieStreamOption, 'sourceAddon' | 'providerName' | 'pendingResolveUrl' | 'directUrl'>,
  category: ContentPriorityCategory = 'movie'
): number {
  const hasDirect = Boolean(stream.directUrl || stream.pendingResolveUrl);
  const isNm = isNetMirrorStream(stream);
  const isTmv = is1TamilMvStream(stream);
  const isIdb = isIsaiDubStream(stream);
  const isMda = isMoviesdaStream(stream);
  const isKm = isKuttyMoviesStream(stream);

  if (category === 'dubbed_series') {
    if (isNm) return 6;
    if (isIdb && hasDirect) return 5;
    if (isTmv && hasDirect) return 4;
    if (isTmv) return 3;
    if (isIdb) return 2;
    if (hasDirect) return 1;
    return 0;
  }

  if (category === 'tamil_series') {
    if (isNm) return 6;
    if (isMda && hasDirect) return 5;
    if (isTmv && hasDirect) return 4;
    if (isTmv) return 3;
    if (isMda) return 2;
    if (hasDirect) return 1;
    return 0;
  }

  // Movie: 1st NetMirror, 2nd 1TamilMV (direct first, then 1TamilMV torrents), then fallbacks
  if (isNm) return 5;
  if (isTmv && hasDirect) return 4;
  if (isTmv) return 3;
  if ((isIdb || isMda || isKm) && hasDirect) return 2;
  if (hasDirect) return 1;
  return 0;
}

/**
 * Scores a stream for smart default playback with category-aware source prioritization:
 * - Movie: NetMirror -> 1TamilMV -> other direct -> fast healthy torrents
 * - Dubbed Series: NetMirror -> isaiDub -> 1TamilMV -> other
 * - Tamil Series: NetMirror -> Moviesda -> 1TamilMV -> other
 */
export function scoreStreamForSmartDefault(
  stream: MovieStreamOption,
  category: ContentPriorityCategory = 'movie'
): number {
  const titleText = `${stream.displayTitle || ''} ${stream.title || ''} ${stream.filename || ''}`;
  const quality = (stream.qualityLabel || '').toUpperCase();
  const sizeGb = parseStreamSizeGb(stream.sizeLabel);
  const isRemux = /\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b/i.test(titleText);
  const isEfficientCodec = /\b(x265|hevc|h\.?265|10[\s-]?bit)\b/i.test(titleText);
  const isStreamRip = /\b(web[\s._-]?dl|webrip|hdrip|dd\+?5\.1|aac)\b/i.test(titleText);

  let score = 0;
  if (stream.isTamilOrDual) score += 600;
  if (stream.isPureTamil) score += 400;

  const qualityTierBonus = is1080pQuality(quality)
    ? 520
    : quality === '720P'
    ? 320
    : quality === '4K' || quality === '2160P' || quality === '1440P'
    ? 240
    : quality === 'HD' || quality === 'WEB-DL'
    ? 210
    : 120;

  const isNm = isNetMirrorStream(stream);
  const isTmv = is1TamilMvStream(stream);
  const isIdb = isIsaiDubStream(stream);
  const isMda = isMoviesdaStream(stream);

  if (isNm && (stream.directUrl || stream.pendingResolveUrl)) {
    return 9500 + score + qualityTierBonus;
  }

  if (category === 'dubbed_series' && isIdb && (stream.directUrl || stream.pendingResolveUrl)) {
    return 8200 + score + qualityTierBonus;
  }
  if (category === 'tamil_series' && isMda && (stream.directUrl || stream.pendingResolveUrl)) {
    return 8200 + score + qualityTierBonus;
  }
  if (category === 'movie' && isTmv && (stream.directUrl || stream.pendingResolveUrl)) {
    return 7600 + score + qualityTierBonus + (stream.isGoogleDrive ? 180 : 0);
  }

  if (stream.directUrl && stream.directUrl.trim().length > 0) {
    return 6000 + score + qualityTierBonus;
  }
  if (stream.pendingResolveUrl && stream.pendingResolveUrl.trim().length > 0) {
    const tmvBonus = isTmv ? 320 : 0;
    return (
      (stream.isGoogleDrive ? 2000 : 1500) +
      tmvBonus +
      score +
      qualityTierBonus
    );
  }

  if (isTmv) {
    score += 480;
  }

  // Resolution tier: 1080p is the default target, 720p is the primary fallback
  if (is1080pQuality(quality)) {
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
 * Selects the best default movie/series stream for the primary Play Video button:
 * - Movie: 1. NetMirror (1080p -> 720p -> best) -> 2. 1TamilMV -> 3. remaining 1080p -> 720p -> best.
 * - Dubbed Series: 1. NetMirror -> 2. isaiDub -> 3. 1TamilMV -> remaining.
 * - Tamil Series: 1. NetMirror -> 2. Moviesda -> 3. 1TamilMV -> remaining.
 */
export function selectSmartDefaultMovieStream(
  streams: readonly MovieStreamOption[],
  opts: { preferTamil?: boolean; category?: ContentPriorityCategory; lock1080p?: boolean } = {}
): MovieStreamOption | null {
  if (!streams || streams.length === 0) return null;
  const preferTamil = opts.preferTamil ?? true;
  const category = opts.category ?? 'movie';
  const lock1080p = opts.lock1080p ?? false;

  const tamilMatches = preferTamil ? streams.filter((s) => s.isTamilOrDual) : [];
  const basePool = tamilMatches.length > 0 ? tamilMatches : [...streams];
  const healthyPool = basePool.filter(
    (s) => Boolean(s.directUrl || s.pendingResolveUrl) || s.seeders > 0
  );
  const rawWorkingPool = healthyPool.length > 0 ? healthyPool : basePool;

  // When locked to 1080p (Play Video button), strictly exclude all non-1080p streams (no 360p/480p/720p/4K fallback).
  const workingPool = lock1080p
    ? rawWorkingPool.filter((s) => is1080pQuality(s.qualityLabel))
    : rawWorkingPool;
  if (workingPool.length === 0) return null;

  const pickHighest = (list: MovieStreamOption[]): MovieStreamOption | null => {
    if (list.length === 0) return null;
    return [...list].sort(
      (a, b) => scoreStreamForSmartDefault(b, category) - scoreStreamForSmartDefault(a, category)
    )[0];
  };

  const pickPreferring1080Then720 = (pool: MovieStreamOption[]): MovieStreamOption | null => {
    if (pool.length === 0) return null;
    const p1080 = pool.filter((s) => is1080pQuality(s.qualityLabel));
    if (p1080.length > 0) return pickHighest(p1080);
    if (lock1080p) return null;
    const p720 = pool.filter((s) => (s.qualityLabel || '').toUpperCase() === '720P');
    if (p720.length > 0) return pickHighest(p720);
    return pickHighest(pool);
  };

  // #1 across all categories: NetMirror Direct
  const netMirrorPool = workingPool.filter(
    (s) => isNetMirrorStream(s) && Boolean(s.directUrl || s.pendingResolveUrl)
  );
  if (netMirrorPool.length > 0) {
    const pickedNm = pickPreferring1080Then720(netMirrorPool);
    if (pickedNm) return pickedNm;
  }

  // #2 category-specific priority
  if (category === 'dubbed_series') {
    const idbPool = workingPool.filter(
      (s) => isIsaiDubStream(s) && Boolean(s.directUrl || s.pendingResolveUrl)
    );
    if (idbPool.length > 0) {
      const pickedIdb = pickPreferring1080Then720(idbPool);
      if (pickedIdb) return pickedIdb;
    }
  } else if (category === 'tamil_series') {
    const mdaPool = workingPool.filter(
      (s) => isMoviesdaStream(s) && Boolean(s.directUrl || s.pendingResolveUrl)
    );
    if (mdaPool.length > 0) {
      const pickedMda = pickPreferring1080Then720(mdaPool);
      if (pickedMda) return pickedMda;
    }
  }

  // #2 for Movies / #3 for Series: 1TamilMV (direct first, then stream-friendly 1080p/720p)
  const tmvPool = workingPool.filter((s) => is1TamilMvStream(s));
  if (tmvPool.length > 0) {
    const tmvDirect = tmvPool.filter((s) => Boolean(s.directUrl || s.pendingResolveUrl));
    if (tmvDirect.length > 0) {
      const pickedTmvDirect = pickPreferring1080Then720(tmvDirect);
      if (pickedTmvDirect) return pickedTmvDirect;
    }
    const pickedTmv = pickPreferring1080Then720(tmvPool);
    if (pickedTmv) return pickedTmv;
  }

  // Tier 1: Default to 1080p (prioritizing stream-friendly <=3GB / x265 over 8GB+ remux)
  const fullHdStreams = workingPool.filter((s) => is1080pQuality(s.qualityLabel));
  if (fullHdStreams.length > 0) {
    return pickHighest(fullHdStreams);
  }
  if (lock1080p) return null;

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

export type Strict1080pSeriesTarget =
  | { kind: 'episode'; episode: SeriesEpisodeOption }
  | { kind: 'stream'; stream: MovieStreamOption }
  | null;

/**
 * Resolves the strict 1080p playback target for the Series Play Video button:
 * 1) Active season's first episode if it is 1080p (respecting NetMirror -> isaiDub/Moviesda -> 1TamilMV).
 * 2) Otherwise a 1080p stream from `streams` (preferring Ep 1 packs / matching category order).
 * 3) Returns null when no 1080p option is available anywhere so Play Video stays locked to 1080p.
 */
export function selectStrict1080pSeriesPlayTarget(
  episodes: readonly SeriesEpisodeOption[],
  streams: readonly MovieStreamOption[],
  opts: { preferTamil?: boolean; category?: ContentPriorityCategory } = {}
): Strict1080pSeriesTarget {
  const category = opts.category ?? 'tamil_series';
  const preferTamil = opts.preferTamil ?? true;
  const firstEp = episodes[0];

  if (firstEp && is1080pQuality(firstEp.qualityLabel)) {
    return { kind: 'episode', episode: firstEp };
  }

  const strict1080Streams = streams.filter((s) => is1080pQuality(s.qualityLabel));
  if (strict1080Streams.length > 0) {
    const targetSeason = firstEp?.season ?? 1;
    const ep1PackMatches = strict1080Streams.filter((s) => {
      const txt = `${s.displayTitle || ''} ${s.title || ''} ${s.filename || ''}`;
      const hasEp1 = /(?:s0*\d+\s*[-._ ]?\s*e0*1\b|(?:ep|episode)\s*\(?\s*0*1\b)/i.test(txt);
      const matchesSeason =
        targetSeason === 1
          ? !/\bS0*[2-9]\d*\b/i.test(txt)
          : new RegExp(`\\bS0*${targetSeason}\\b`, 'i').test(txt);
      return hasEp1 && matchesSeason;
    });
    const poolToPick = ep1PackMatches.length > 0 ? ep1PackMatches : strict1080Streams;
    const picked = selectSmartDefaultMovieStream(poolToPick, {
      preferTamil,
      category,
      lock1080p: true,
    });
    if (picked) {
      return { kind: 'stream', stream: picked };
    }
  }

  return null;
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
  maxTotal = 6,
  opts: { lock1080p?: boolean } = {}
): MovieStreamOption[] {
  const limit = Math.max(1, maxTotal);
  const lock1080p = opts.lock1080p ?? false;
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
    if (lock1080p && !is1080pQuality(st.qualityLabel)) return;
    const key = dedupKey(st);
    if (!key || seen.has(key)) return;
    seen.add(key);
    ordered.push(st);
  };

  pushIfUnique(primary);

  const rankedBackups = [...pool]
    .filter((s) => s.id !== primary.id && (!lock1080p || is1080pQuality(s.qualityLabel)))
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

/**
 * Strips redundant series titles, "S01E01" tags, "Episode N" boilerplate, codec/rip noise,
 * and file extensions from an episode subtitle so UI cards never render noisy labels like
 * "Episode 1 · Heart Beat S1-S3 S01E01". Returns undefined if nothing distinct remains.
 */
export function cleanDisplayEpisodeTitle(
  rawTitle: string | undefined,
  seriesTitle?: string,
  season?: number,
  episode?: number
): string | undefined {
  if (!rawTitle) return undefined;
  let cleaned = rawTitle
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/^www\.1TamilMV\.[a-z]+\s*[-–]\s*/i, '')
    .replace(/^www\.[a-z0-9.-]+\.[a-z]{2,}\s*[-–]\s*/i, '')
    .trim();

  if (seriesTitle && seriesTitle.trim().length >= 2) {
    const escapedSeries = seriesTitle
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '[\\s._-]+');
    cleaned = cleaned.replace(new RegExp(`^${escapedSeries}[\\s._:-]*`, 'i'), '').trim();
  }

  // Strip "S01-S03", "S01E01", "Season 1", "Episode 01", "(Epi 01)", "(2026)", codec/release tags
  cleaned = cleaned
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
    .replace(/\(\s*(?:Epi|Ep|Episode)\s*0?\d{1,3}\s*\)/gi, ' ')
    .replace(/\bS\d{1,2}\s*[-–]\s*S\d{1,2}\b/gi, ' ')
    .replace(/\bS\d{1,2}\s*[-._ ]?\s*(?:Episode|Epi|EP?)\s*\d{1,3}\b/gi, ' ')
    .replace(/\bSeason\s*\d{1,2}\b/gi, ' ')
    .replace(/\b(?:Episode|Epi|EP?)\s*\d{1,3}\b/gi, ' ')
    .replace(
      /\b(1080p|720p|480p|576p|2160p|4K|1440p|TRUE|WEB[\s._-]?DL|WEBRip|HDRip|BluRay|AVC|HEVC|x264|x265|H\.?264|H\.?265|10bit|DDP?\s*5\.1|AAC|ESub|Multi[\s._-]?Audio|Dual[\s._-]?Audio|Tamil|Telugu|Hindi|Malayalam|Kannada|English|Tam|Tel|Hin|Mal|Kan|Eng|Kor)\b.*$/i,
      ''
    )
    .replace(/\(\s*\)/g, ' ')
    .replace(/[.\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[:\s\-–|·]+|[:\s\-–|·]+$/g, '')
    .trim();

  if (!cleaned || cleaned.length < 2) return undefined;
  if (/^(?:19|20)\d{2}$/.test(cleaned)) return undefined;
  if (/^\d{1,3}$/.test(cleaned)) return undefined;
  if (
    typeof season === 'number' &&
    typeof episode === 'number' &&
    new RegExp(`^(?:s0?${season}\\s*e0?${episode}|episode\\s*0?${episode}|ep\\s*0?${episode})$`, 'i').test(
      cleaned
    )
  ) {
    return undefined;
  }

  return cleaned;
}

/**
 * Returns a concise human-readable source tag for an episode item.
 */
export function getEpisodeSourceShortBadge(ep: Pick<SeriesEpisodeOption, 'stream' | 'resolveOnPlay'>): string {
  const src = `${ep.stream?.sourceAddon || ''} ${ep.stream?.providerName || ''}`.toLowerCase();
  if (src.includes('netmirror')) return 'NetMirror';
  if (src.includes('moviesda')) return 'Moviesda';
  if (src.includes('isaidub')) return 'isaiDub';
  if (src.includes('1tamilmv')) return '1TamilMV';
  if (ep.resolveOnPlay) return 'Auto Search';
  return 'Direct';
}

function scoreEpisodeLinkPriority(
  ep: SeriesEpisodeOption,
  requestedQuality = '1080p',
  seriesCategory?: 'dubbed' | 'tamil'
): number {
  let score = 0;
  const src = `${ep.stream?.sourceAddon || ''} ${ep.stream?.providerName || ''}`.toLowerCase();
  const hasDirectLink = Boolean(ep.stream?.directUrl || ep.stream?.pendingResolveUrl);
  const hasTorrent = Boolean(ep.infoHash || ep.stream?.infoHash);
  const isPlaceholder = Boolean(ep.resolveOnPlay) && !hasDirectLink && !hasTorrent;
  const epQ = (ep.qualityLabel || '').toLowerCase();
  const reqQ = requestedQuality.toLowerCase();
  const matchesReq = epQ === reqQ;
  const is1080p = epQ === '1080p';
  const is720p = epQ === '720p';

  if (isPlaceholder) return -1000;

  const qualitySubScore =
    (matchesReq ? 500 : is1080p ? 420 : epQ === '4k' || epQ === '1440p' ? 320 : is720p ? 260 : 160) +
    ((ep.stream?.audioLanguages?.length ?? 0) > 1 ? 40 : 0);

  if (seriesCategory === 'dubbed') {
    // Dubbed Series: 1st NetMirror -> 2nd isaiDub -> 3rd 1TamilMV -> 4th Moviesda/other
    if (src.includes('netmirror') && hasDirectLink) return 8000 + qualitySubScore;
    if (src.includes('isaidub') && hasDirectLink) return 6000 + qualitySubScore;
    if (src.includes('1tamilmv')) return (hasDirectLink ? 4500 : 4000) + qualitySubScore;
    if (hasDirectLink) return 2500 + qualitySubScore;
    if (hasTorrent) return 1500 + qualitySubScore;
    return qualitySubScore;
  }

  if (seriesCategory === 'tamil') {
    // Tamil Series: 1st NetMirror -> 2nd Moviesda -> 3rd 1TamilMV -> 4th isaiDub/other
    if (src.includes('netmirror') && hasDirectLink) return 8000 + qualitySubScore;
    if (src.includes('moviesda') && hasDirectLink) return 6000 + qualitySubScore;
    if (src.includes('1tamilmv')) return (hasDirectLink ? 4500 : 4000) + qualitySubScore;
    if (hasDirectLink) return 2500 + qualitySubScore;
    if (hasTorrent) return 1500 + qualitySubScore;
    return qualitySubScore;
  }

  // Legacy default when seriesCategory is omitted
  if (src.includes('netmirror') && hasDirectLink && matchesReq) score += 7200;
  else if (src.includes('netmirror') && hasDirectLink && is1080p) score += 7000;
  else if (matchesReq) score += 5600;
  else if (is1080p) score += 5400;
  else if (src.includes('netmirror') && hasDirectLink) score += 4600;
  else if (hasDirectLink) score += 3800;
  else if (hasTorrent) score += 2600;

  if (hasDirectLink) score += 300;
  if (is720p) score += 220;
  else if (epQ === '4k' || epQ === '1440p') score += 260;

  if (src.includes('1tamilmv')) score += 240;
  else if (src.includes('isaidub')) score += 180;
  else if (src.includes('moviesda')) score += 160;

  if ((ep.stream?.audioLanguages?.length ?? 0) > 1) score += 90;
  return score;
}

export interface SeasonCoverageSummary {
  minEp: number;
  maxEp: number;
  count: number;
  missingRanges: string[];
  isCompleteFromOne: boolean;
}

/**
 * Computes episode coverage & missing ranges inside a single season so UI can clearly indicate gaps.
 */
export function computeSeasonCoverageSummary(
  episodes: readonly Pick<SeriesEpisodeOption, 'episode'>[]
): SeasonCoverageSummary | null {
  if (episodes.length === 0) return null;
  const nums = Array.from(
    new Set(
      episodes
        .map((e) => Math.floor(Number(e.episode) || 0))
        .filter((n) => n > 0)
    )
  ).sort((a, b) => a - b);
  if (nums.length === 0) return null;

  const minEp = nums[0];
  const maxEp = nums[nums.length - 1];
  const present = new Set(nums);
  const missingRanges: string[] = [];
  let rangeStart: number | null = null;
  for (let n = 1; n <= maxEp; n++) {
    if (!present.has(n)) {
      if (rangeStart === null) rangeStart = n;
    } else if (rangeStart !== null) {
      missingRanges.push(rangeStart === n - 1 ? `${rangeStart}` : `${rangeStart}–${n - 1}`);
      rangeStart = null;
    }
  }
  return {
    minEp,
    maxEp,
    count: nums.length,
    missingRanges,
    isCompleteFromOne: missingRanges.length === 0 && minEp === 1,
  };
}

/**
 * Deduplicates by (season, episode), keeps playable links over placeholders, cleans boilerplate titles,
 * and returns strictly sorted ascending seasons & episodes.
 */
export function normalizeAndSortSeriesEpisodes(
  episodes: readonly SeriesEpisodeOption[],
  options?: { seriesTitle?: string; requestedQuality?: string; seriesCategory?: 'dubbed' | 'tamil' }
): { seasons: number[]; episodes: SeriesEpisodeOption[] } {
  const reqQ = options?.requestedQuality || '1080p';
  const seriesCategory = options?.seriesCategory;
  const byKey = new Map<string, SeriesEpisodeOption>();

  for (const rawEp of episodes) {
    const season = Math.max(1, Math.floor(Number(rawEp.season) || 1));
    const episode = Math.max(1, Math.floor(Number(rawEp.episode) || 1));
    const key = `${season}:${episode}`;
    const cleanedEpTitle = cleanDisplayEpisodeTitle(
      rawEp.episodeTitle,
      options?.seriesTitle,
      season,
      episode
    );
    const normalized: SeriesEpisodeOption = {
      ...rawEp,
      season,
      episode,
      label: `Episode ${episode}`,
      episodeTitle: cleanedEpTitle,
    };

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, normalized);
    } else {
      const existingScore = scoreEpisodeLinkPriority(existing, reqQ, seriesCategory);
      const nextScore = scoreEpisodeLinkPriority(normalized, reqQ, seriesCategory);
      if (nextScore > existingScore) {
        byKey.set(key, {
          ...normalized,
          episodeTitle: normalized.episodeTitle || existing.episodeTitle,
          thumbnailUrl: normalized.thumbnailUrl || existing.thumbnailUrl,
        });
      } else {
        byKey.set(key, {
          ...existing,
          episodeTitle: existing.episodeTitle || normalized.episodeTitle,
          thumbnailUrl: existing.thumbnailUrl || normalized.thumbnailUrl,
        });
      }
    }
  }

  const sortedEpisodes = Array.from(byKey.values()).sort((a, b) =>
    a.season !== b.season ? a.season - b.season : a.episode - b.episode
  );
  const seasons = Array.from(new Set(sortedEpisodes.map((e) => e.season))).sort((a, b) => a - b);
  return { seasons: seasons.length > 0 ? seasons : [1], episodes: sortedEpisodes };
}
