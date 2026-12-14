import type { MovieStreamOption } from './moviesTypes';

/**
 * Deduplicates and ranks movie stream candidates for fast playback + automatic failover.
 * Always places the user's selected primary stream first, followed by up to `maxTotal - 1`
 * distinct high-speed backup sources (direct HTTP first, then highest fastPlayScore & seeders).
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
      const aDirect = a.directUrl ? 1 : 0;
      const bDirect = b.directUrl ? 1 : 0;
      if (aDirect !== bDirect) return bDirect - aDirect;
      if (a.isTamilOrDual !== b.isTamilOrDual) return a.isTamilOrDual ? -1 : 1;
      const aHealthy = a.directUrl || a.seeders > 0 ? 1 : 0;
      const bHealthy = b.directUrl || b.seeders > 0 ? 1 : 0;
      if (aHealthy !== bHealthy) return bHealthy - aHealthy;
      const aScore = a.fastPlayScore ?? 0;
      const bScore = b.fastPlayScore ?? 0;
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
    parts.push('Direct');
  } else if (stream.seeders > 0) {
    parts.push(`${stream.seeders} seeds`);
  }
  const suffix = total > 1 ? ` (${index + 1}/${total})` : '';
  return `${parts.join(' · ')}${suffix}`;
}
