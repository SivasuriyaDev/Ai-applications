import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  DailyUpdatesResponse,
  DatabaseQueryResponse,
  DatabaseStats,
  MovieCatalogItem,
  MovieCategorySection,
  MovieContentCategory,
} from './moviesTypes.ts';
import { readJsonFile, writeJsonFile } from '../utils/jsonStore.ts';
import { stealthFetchJson, stealthFetchText } from '../utils/stealthHttpClient.ts';

export type CompactCategoryCode = 'tm' | 'ts' | 'dm' | 'ds';

export interface CompactMasterRecord {
  i: string; // IMDb ID (tt...) or unique key
  n: string; // Title
  y: number; // Release Year (1980 - 2026)
  c: CompactCategoryCode; // tm=Tamil Movie, ts=Tamil Series, dm=Dubbed Movie, ds=Dubbed Series
  g?: string[]; // Genres
  r?: string; // IMDb Rating
  p?: string; // Poster URL
  b?: string; // Widescreen Banner / Background URL
  d?: string; // Description
  rt?: string; // Runtime
  daily?: 1; // Daily / Recent release flag
  addedAt?: number; // Epoch ms when synced
  topicUrl?: string;
}

interface PersistedDbUpdates {
  lastDailySyncAt: number;
  sourcesChecked: string[];
  records: CompactMasterRecord[];
}

export interface DatabaseQueryParams {
  category?: 'all' | MovieContentCategory | 'daily';
  yearFrom?: number;
  yearTo?: number;
  decade?: 'all' | '2020s' | '2010s' | '2000s' | '1990s' | '1980s';
  genre?: string;
  minRating?: number;
  sort?: 'latest' | 'year_desc' | 'year_asc' | 'rating' | 'az';
  q?: string;
  page?: number;
  limit?: number;
}

const YEAR_MIN = 1980;
const YEAR_MAX = 2026;
const DB_UPDATES_FILE = 'tamil-master-db-updates.json';
const DB_IMDB_CACHE_FILE = 'tamil-master-imdb-cache.json';
const DAILY_SYNC_INTERVAL_MS = 30 * 60 * 1000;
const MEDIAFUSION_BASE = 'https://mediafusion.elfhosted.com';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';

const CATEGORY_META: Record<
  CompactCategoryCode,
  {
    contentCategory: MovieContentCategory;
    label: string;
    audioBadge: string;
    isSeries: boolean;
    isDubbed: boolean;
  }
> = {
  tm: {
    contentCategory: 'tamil_movie',
    label: 'Tamil Movies',
    audioBadge: 'TAMIL',
    isSeries: false,
    isDubbed: false,
  },
  ts: {
    contentCategory: 'tamil_series',
    label: 'Tamil Web Series',
    audioBadge: 'TAM SERIES',
    isSeries: true,
    isDubbed: false,
  },
  dm: {
    contentCategory: 'dubbed_movie',
    label: 'Tamil Dubbed Movies',
    audioBadge: 'TAM DUB',
    isSeries: false,
    isDubbed: true,
  },
  ds: {
    contentCategory: 'dubbed_series',
    label: 'Tamil Dubbed Series',
    audioBadge: 'DUB SERIES',
    isSeries: true,
    isDubbed: true,
  },
};

const masterMap = new Map<string, CompactMasterRecord>();
const titleYearIndex = new Map<string, string>(); // normalized title|year|cat -> id
let initialized = false;
let lastDailySyncAt = 0;
let lastSourcesChecked: string[] = [];
let inFlightDailySync: Promise<DailyUpdatesResponse> | null = null;
let schedulerStarted = false;

export function normalizeDbTitleKey(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/\b(tamil|telugu|hindi|malayalam|kannada|english|dubbed|movie|web\s*series)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clampMovieYear(rawYear: unknown): number | null {
  const num =
    typeof rawYear === 'number'
      ? Math.trunc(rawYear)
      : (() => {
          const m = /\b(19\d{2}|20\d{2})\b/.exec(String(rawYear || ''));
          return m ? Number(m[1]) : NaN;
        })();
  if (!Number.isFinite(num) || num < YEAR_MIN || num > YEAR_MAX) return null;
  return num;
}

export function isValidImdbId(id?: string | null): id is string {
  return typeof id === 'string' && /^tt\d{5,12}$/.test(id.trim());
}

const BROKEN_IMAGE_URL_REGEX = /\[redacted\]|placeholder|no[-_]?poster|default[-_]?poster/i;

export function sanitizeDbImageUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  if (BROKEN_IMAGE_URL_REGEX.test(trimmed)) return undefined;
  // Normalize known flaky live.metahub poster host to fast reliable images.metahub.space CDN
  if (/^https?:\/\/live\.metahub\.space\/(poster|background)\//i.test(trimmed)) {
    return trimmed.replace(/^https?:\/\/live\.metahub\.space\//i, 'https://images.metahub.space/');
  }
  return trimmed;
}

function buildMetahubPoster(imdbId: string): string {
  return `https://images.metahub.space/poster/medium/${imdbId}/img`;
}

function buildMetahubBanner(imdbId: string): string {
  return `https://images.metahub.space/background/medium/${imdbId}/img`;
}

function resolveSeedPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidate1 = path.resolve(currentDir, 'data', 'tamilMasterCatalog.json');
  if (fs.existsSync(candidate1)) return candidate1;
  const candidate2 = path.resolve(process.cwd(), 'src', 'movies', 'data', 'tamilMasterCatalog.json');
  return candidate2;
}

const CANONICAL_GENRE_RULES: Array<[RegExp, string]> = [
  [/\b(?:action|martial\s*arts|superhero|spy|war|swashbuckler|wuxia)\b/i, 'Action'],
  [/\b(?:thriller|suspense|neo-noir|noir)\b/i, 'Thriller'],
  [/\b(?:crime|gangster|heist|mafia|detective|police)\b/i, 'Crime'],
  [/\b(?:mystery|whodunit)\b/i, 'Mystery'],
  [/\b(?:drama|melodrama|social|tragedy)\b/i, 'Drama'],
  [/\b(?:comedy|slapstick|satire|parody|humor|rom-com|romcom)\b/i, 'Comedy'],
  [/\b(?:romance|romantic|love\s*story)\b/i, 'Romance'],
  [/\b(?:horror|supernatural|slasher|ghost|zombie|vampire|occult)\b/i, 'Horror'],
  [/\b(?:sci-fi|science\s*fiction|cyberpunk|space|time\s*travel|dystopian)\b/i, 'Sci-Fi'],
  [/\b(?:fantasy|mytholog\w*|magic|fairy)\b/i, 'Fantasy'],
  [/\b(?:adventure|survival)\b/i, 'Adventure'],
  [/\b(?:family|children|kids|coming[\s-]of[\s-]age|teen)\b/i, 'Family'],
  [/\b(?:animat\w*|anime|cartoon)\b/i, 'Animation'],
  [/\b(?:biograph\w*|biopic)\b/i, 'Biography'],
  [/\b(?:history|historical|period)\b/i, 'History'],
  [/\b(?:sport|sports|cricket|football|boxing)\b/i, 'Sports'],
  [/\b(?:music|musical)\b/i, 'Musical'],
  [/\b(?:documentary|docu)\b/i, 'Documentary'],
];

export function normalizeGenreTags(rawGenres?: string[]): string[] {
  if (!Array.isArray(rawGenres) || rawGenres.length === 0) return [];
  const out: string[] = [];
  for (const raw of rawGenres) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    let matched = false;
    for (const [rx, label] of CANONICAL_GENRE_RULES) {
      if (rx.test(trimmed)) {
        if (!out.includes(label)) out.push(label);
        matched = true;
      }
    }
    if (!matched && trimmed.length <= 24) {
      const cleaned = trimmed
        .replace(/\s*\bfilm\b\s*$/i, '')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    }
    if (out.length >= 5) break;
  }
  return out;
}

function upsertRecord(raw: CompactMasterRecord, preferIncomingMeta = false): boolean {
  const clampedYear = clampMovieYear(raw.y);
  if (!clampedYear || !raw.n || raw.n.trim().length < 1) return false;
  const id = String(raw.i || '').trim();
  if (!id) return false;

  const cleanName = raw.n.trim();
  const normGenres = normalizeGenreTags(raw.g);
  const normTitle = normalizeDbTitleKey(cleanName);
  const familyKey = raw.c === 'ts' || raw.c === 'ds' ? 'series' : 'movie';
  const titleKey = `${normTitle}|${clampedYear}|${raw.c}`;
  const familyTitleKey = `${normTitle}|${clampedYear}|${familyKey}`;
  const existingByTitleId = titleYearIndex.get(titleKey) || titleYearIndex.get(familyTitleKey);
  const existing = masterMap.get(id) || (existingByTitleId ? masterMap.get(existingByTitleId) : undefined);

  const incomingPoster = sanitizeDbImageUrl(raw.p);
  const incomingBanner = sanitizeDbImageUrl(raw.b);

  if (existing) {
    const existingPoster = sanitizeDbImageUrl(existing.p);
    const existingBanner = sanitizeDbImageUrl(existing.b);
    const existingGenres = existing.g && existing.g.length > 0 ? existing.g : [];
    const mergedGenres =
      normGenres.length > 0
        ? Array.from(new Set([...normGenres, ...existingGenres])).slice(0, 5)
        : existingGenres;
    const topicChanged = Boolean(raw.topicUrl && raw.topicUrl !== existing.topicUrl);
    const merged: CompactMasterRecord = {
      ...existing,
      n: preferIncomingMeta && cleanName.length >= 2 ? cleanName : existing.n,
      y: existing.y || clampedYear,
      c:
        raw.c === 'dm' || raw.c === 'ds' || raw.c === 'ts'
          ? raw.c
          : existing.c,
      g: mergedGenres.length > 0 ? mergedGenres : undefined,
      r:
        raw.r && raw.r !== '0' && raw.r !== '0.0' && (preferIncomingMeta || !existing.r)
          ? raw.r
          : existing.r,
      p: incomingPoster && (preferIncomingMeta || !existingPoster) ? incomingPoster : existingPoster,
      b: incomingBanner && (preferIncomingMeta || !existingBanner) ? incomingBanner : existingBanner,
      d: raw.d && (preferIncomingMeta || !existing.d) ? raw.d.slice(0, 280) : existing.d,
      rt: raw.rt && (preferIncomingMeta || !existing.rt) ? raw.rt : existing.rt,
      daily: raw.daily || existing.daily || (clampedYear >= 2025 ? 1 : undefined),
      addedAt: topicChanged && raw.addedAt ? raw.addedAt : existing.addedAt || raw.addedAt,
      topicUrl: raw.topicUrl || existing.topicUrl,
    };
    masterMap.set(existing.i, merged);
    titleYearIndex.set(titleKey, existing.i);
    if (!titleYearIndex.has(familyTitleKey)) {
      titleYearIndex.set(familyTitleKey, existing.i);
    }
    return false; // Updated existing, not brand new
  }

  const normalized: CompactMasterRecord = {
    i: id,
    n: cleanName,
    y: clampedYear,
    c: raw.c || 'tm',
    ...(normGenres.length > 0 ? { g: normGenres } : {}),
    ...(raw.r && raw.r !== '0' && raw.r !== '0.0' ? { r: String(raw.r).trim() } : {}),
    ...(incomingPoster ? { p: incomingPoster } : {}),
    ...(incomingBanner ? { b: incomingBanner } : {}),
    ...(raw.d ? { d: raw.d.slice(0, 280) } : {}),
    ...(raw.rt ? { rt: raw.rt } : {}),
    ...(raw.daily || clampedYear >= 2025 ? { daily: 1 as const } : {}),
    ...(raw.addedAt ? { addedAt: raw.addedAt } : {}),
    ...(raw.topicUrl ? { topicUrl: raw.topicUrl } : {}),
  };
  masterMap.set(id, normalized);
  titleYearIndex.set(titleKey, id);
  if (!titleYearIndex.has(familyTitleKey)) {
    titleYearIndex.set(familyTitleKey, id);
  }
  return true;
}

export function ensureDatabaseInitialized(): void {
  if (initialized) return;
  initialized = true;

  try {
    const seedPath = resolveSeedPath();
    if (fs.existsSync(seedPath)) {
      const parsed = JSON.parse(fs.readFileSync(seedPath, 'utf8')) as CompactMasterRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          upsertRecord(rec, false);
        }
      }
    }
  } catch (err) {
    console.warn('[MoviesDB] Failed reading seed catalog:', err instanceof Error ? err.message : err);
  }

  // Load dynamically persisted daily additions
  const persisted = readJsonFile<PersistedDbUpdates>(DB_UPDATES_FILE);
  if (persisted && Array.isArray(persisted.records)) {
    for (const rec of persisted.records) {
      upsertRecord(rec, true);
    }
    if (typeof persisted.lastDailySyncAt === 'number' && persisted.lastDailySyncAt > 0) {
      lastDailySyncAt = persisted.lastDailySyncAt;
    }
    if (Array.isArray(persisted.sourcesChecked)) {
      lastSourcesChecked = persisted.sourcesChecked;
    }
  }

  // Hydrate any cached IMDb enrichment
  const imdbCache = readJsonFile<Record<string, Partial<CompactMasterRecord>>>(DB_IMDB_CACHE_FILE);
  if (imdbCache && typeof imdbCache === 'object') {
    for (const [imdbId, meta] of Object.entries(imdbCache)) {
      const existing = masterMap.get(imdbId);
      if (existing && meta) {
        masterMap.set(imdbId, {
          ...existing,
          r: existing.r || meta.r,
          p: sanitizeDbImageUrl(existing.p) || sanitizeDbImageUrl(meta.p),
          b: sanitizeDbImageUrl(existing.b) || sanitizeDbImageUrl(meta.b),
          d: existing.d || meta.d,
          rt: existing.rt || meta.rt,
          g: existing.g && existing.g.length > 0 ? existing.g : meta.g,
        });
      }
    }
  }
}

export function compactRecordToCatalogItem(rec: CompactMasterRecord): MovieCatalogItem {
  const meta = CATEGORY_META[rec.c] || CATEGORY_META.tm;
  const hasImdb = isValidImdbId(rec.i);
  const cleanP = sanitizeDbImageUrl(rec.p);
  const cleanB = sanitizeDbImageUrl(rec.b);
  const posterUrl = cleanP || (hasImdb ? buildMetahubPoster(rec.i) : undefined);
  const backgroundUrl = cleanB || (hasImdb ? buildMetahubBanner(rec.i) : posterUrl);

  return {
    id: rec.i,
    imdbId: hasImdb ? rec.i : undefined,
    imdbUrl: hasImdb ? `https://www.imdb.com/title/${rec.i}/` : undefined,
    topicUrl: rec.topicUrl,
    name: rec.n,
    posterUrl,
    backgroundUrl,
    releaseYear: String(rec.y),
    description:
      rec.d ||
      `${rec.n} (${rec.y}) · ${meta.label}${rec.g?.length ? ` · ${rec.g.join(', ')}` : ''}`,
    imdbRating: rec.r,
    genres: rec.g,
    runtime: rec.rt,
    catalogSource: meta.label,
    qualityBadge: rec.y >= 2025 ? `${rec.y} NEW` : rec.y >= 2020 ? 'HD' : 'CLASSIC',
    audioBadge: meta.audioBadge,
    isMultiAudio: meta.isDubbed,
    hasTamilAudio: true,
    isSeries: meta.isSeries,
    isDubbed: meta.isDubbed,
    isDailyRelease: Boolean(rec.daily || rec.y >= 2025),
    contentCategory: meta.contentCategory,
    addedAt: rec.addedAt,
  };
}

export function getDatabaseStats(): DatabaseStats {
  ensureDatabaseInitialized();
  let tamilMovies = 0;
  let tamilSeries = 0;
  let dubbedMovies = 0;
  let dubbedSeries = 0;
  let dailyReleases = 0;
  const byDecade: Record<string, number> = {
    '2020s': 0,
    '2010s': 0,
    '2000s': 0,
    '1990s': 0,
    '1980s': 0,
  };

  for (const rec of masterMap.values()) {
    if (rec.c === 'tm') tamilMovies++;
    else if (rec.c === 'ts') tamilSeries++;
    else if (rec.c === 'dm') dubbedMovies++;
    else if (rec.c === 'ds') dubbedSeries++;
    if (rec.daily || rec.y >= 2025) dailyReleases++;
    const dec = `${Math.floor(rec.y / 10) * 10}s`;
    if (dec in byDecade) byDecade[dec]++;
  }

  return {
    total: masterMap.size,
    tamilMovies,
    tamilSeries,
    dubbedMovies,
    dubbedSeries,
    dailyReleases,
    yearMin: YEAR_MIN,
    yearMax: YEAR_MAX,
    byDecade,
    lastDailySyncAt: lastDailySyncAt || Date.now(),
  };
}

function resolveDecadeBounds(decade?: DatabaseQueryParams['decade']): [number, number] {
  switch (decade) {
    case '2020s':
      return [2020, 2026];
    case '2010s':
      return [2010, 2019];
    case '2000s':
      return [2000, 2009];
    case '1990s':
      return [1990, 1999];
    case '1980s':
      return [1980, 1989];
    default:
      return [YEAR_MIN, YEAR_MAX];
  }
}

export function getHeroBanners(
  limit = 16,
  category?: 'all' | MovieContentCategory | 'daily'
): MovieCatalogItem[] {
  ensureDatabaseInitialized();
  const candidates = Array.from(masterMap.values()).filter((rec) => {
    if (!isValidImdbId(rec.i)) return false;
    if (category && category !== 'all') {
      if (category === 'daily') {
        if (!rec.daily && rec.y < 2025) return false;
      } else {
        const mapped = CATEGORY_META[rec.c]?.contentCategory;
        if (mapped !== category) return false;
      }
    }
    return Boolean(rec.b || rec.p || rec.y >= 2022 || rec.r);
  });

  candidates.sort((a, b) => {
    const scoreA =
      (a.b ? 60 : 0) +
      (a.p ? 30 : 0) +
      (a.daily ? 45 : 0) +
      (a.y >= 2025 ? 40 : a.y >= 2022 ? 20 : 0) +
      (a.r ? Math.round(parseFloat(a.r) * 4) : 0) +
      (a.addedAt ? 25 : 0);
    const scoreB =
      (b.b ? 60 : 0) +
      (b.p ? 30 : 0) +
      (b.daily ? 45 : 0) +
      (b.y >= 2025 ? 40 : b.y >= 2022 ? 20 : 0) +
      (b.r ? Math.round(parseFloat(b.r) * 4) : 0) +
      (b.addedAt ? 25 : 0);
    return scoreB - scoreA || b.y - a.y || a.n.localeCompare(b.n);
  });

  return candidates.slice(0, Math.max(1, limit)).map(compactRecordToCatalogItem);
}

export function queryMasterDatabase(params: DatabaseQueryParams = {}): DatabaseQueryResponse {
  ensureDatabaseInitialized();

  const [decMin, decMax] = resolveDecadeBounds(params.decade);
  const yearFrom = Math.max(YEAR_MIN, Math.min(YEAR_MAX, params.yearFrom ?? decMin));
  const yearTo = Math.max(yearFrom, Math.min(YEAR_MAX, params.yearTo ?? decMax));
  const minRating = typeof params.minRating === 'number' && params.minRating > 0 ? params.minRating : 0;
  const genreNeedle = (params.genre || '').trim().toLowerCase();
  const qRaw = (params.q || '').trim().toLowerCase();
  const qNorm = normalizeDbTitleKey(qRaw);
  const qCompact = qRaw.replace(/[^a-z0-9]/g, '');
  const qCollapsed = qCompact.replace(/(.)\1+/g, '$1');
  const qTokens = qRaw.split(/\s+/).filter((t) => t.length >= 2);
  const qNormTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);

  const filtered: CompactMasterRecord[] = [];
  for (const rec of masterMap.values()) {
    if (rec.y < yearFrom || rec.y > yearTo) continue;

    if (params.category && params.category !== 'all') {
      if (params.category === 'daily') {
        if (!rec.daily && rec.y < 2025) continue;
      } else if (CATEGORY_META[rec.c]?.contentCategory !== params.category) {
        continue;
      }
    }

    if (minRating > 0) {
      const ratingNum = parseFloat(rec.r || '0');
      if (!Number.isFinite(ratingNum) || ratingNum < minRating) continue;
    }

    if (genreNeedle && genreNeedle !== 'all') {
      const hasGenre = (rec.g || []).some((g) => g.toLowerCase().includes(genreNeedle));
      if (!hasGenre) continue;
    }

    if (qRaw) {
      const nameLower = rec.n.toLowerCase();
      const nameNorm = normalizeDbTitleKey(rec.n);
      const nameCompact = nameLower.replace(/[^a-z0-9]/g, '');
      const nameCollapsed = nameCompact.replace(/(.)\1+/g, '$1');
      const hay = `${rec.n} ${rec.y} ${rec.i} ${(rec.g || []).join(' ')} ${rec.d || ''}`.toLowerCase();
      const matched =
        hay.includes(qRaw) ||
        (qNorm.length >= 2 && `${nameNorm} ${rec.y}`.includes(qNorm)) ||
        (qCompact.length >= 3 && nameCompact.includes(qCompact)) ||
        (qCollapsed.length >= 4 && nameCollapsed.includes(qCollapsed)) ||
        (qTokens.length > 1 && qTokens.every((t) => hay.includes(t))) ||
        (qNormTokens.length > 1 && qNormTokens.every((t) => `${nameNorm} ${rec.y}`.includes(t)));
      if (!matched) continue;
    }

    filtered.push(rec);
  }

  const sortMode = params.sort || 'latest';
  filtered.sort((a, b) => {
    if (qRaw) {
      const scoreName = (rec: CompactMasterRecord): number => {
        const nL = rec.n.toLowerCase().trim();
        const nNorm = normalizeDbTitleKey(rec.n);
        const nCompact = nL.replace(/[^a-z0-9]/g, '');
        if (nL === qRaw || rec.i.toLowerCase() === qRaw) return 5;
        if (qNorm && nNorm === qNorm) return 4;
        if (qCompact && nCompact === qCompact) return 4;
        if (nL.startsWith(qRaw) || (qNorm && nNorm.startsWith(qNorm))) return 3;
        if (nL.includes(qRaw) || (qNorm && nNorm.includes(qNorm))) return 2;
        if (qTokens.length > 0 && qTokens.every((t) => nL.includes(t))) return 1;
        return 0;
      };
      const aRank = scoreName(a);
      const bRank = scoreName(b);
      if (aRank !== bRank) return bRank - aRank;
    }
    switch (sortMode) {
      case 'year_asc':
        return a.y - b.y || a.n.localeCompare(b.n);
      case 'year_desc':
        return b.y - a.y || parseFloat(b.r || '0') - parseFloat(a.r || '0') || a.n.localeCompare(b.n);
      case 'rating': {
        const diff = parseFloat(b.r || '0') - parseFloat(a.r || '0');
        if (diff !== 0) return diff;
        return b.y - a.y || a.n.localeCompare(b.n);
      }
      case 'az':
        return a.n.localeCompare(b.n) || b.y - a.y;
      case 'latest':
      default: {
        const aDaily = (a.addedAt || 0) > 0 ? 1 : 0;
        const bDaily = (b.addedAt || 0) > 0 ? 1 : 0;
        if (aDaily !== bDaily && b.y >= 2025 && a.y >= 2025) {
          return (b.addedAt || 0) - (a.addedAt || 0);
        }
        if (b.y !== a.y) return b.y - a.y;
        const ratingDiff = parseFloat(b.r || '0') - parseFloat(a.r || '0');
        if (ratingDiff !== 0) return ratingDiff;
        const posterDiff = (b.p ? 1 : 0) - (a.p ? 1 : 0);
        if (posterDiff !== 0) return posterDiff;
        return a.n.localeCompare(b.n);
      }
    }
  });

  const limit = Math.max(1, Math.min(200, params.limit ?? 48));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, Math.min(totalPages, params.page ?? 1));
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map(compactRecordToCatalogItem);

  return {
    items,
    total,
    page,
    limit,
    totalPages,
    hasMore: page < totalPages,
    stats: getDatabaseStats(),
    banners: page === 1 ? getHeroBanners(12, params.category) : undefined,
  };
}

export function searchMasterDatabase(query: string, limit = 150): MovieCatalogItem[] {
  const res = queryMasterDatabase({
    q: query,
    sort: 'latest',
    page: 1,
    limit,
  });
  return res.items;
}

export function filterMasterDatabaseRecords(
  predicate: (rec: CompactMasterRecord) => boolean,
  limit = 120
): MovieCatalogItem[] {
  ensureDatabaseInitialized();
  const matched: CompactMasterRecord[] = [];
  for (const rec of masterMap.values()) {
    if (predicate(rec)) matched.push(rec);
  }
  matched.sort(
    (a, b) =>
      b.y - a.y ||
      parseFloat(b.r || '0') - parseFloat(a.r || '0') ||
      a.n.localeCompare(b.n)
  );
  return matched.slice(0, Math.max(1, limit)).map(compactRecordToCatalogItem);
}

export function getMasterRecordById(id: string): MovieCatalogItem | null {
  ensureDatabaseInitialized();
  const cleanId = String(id || '').trim();
  const rec = masterMap.get(cleanId);
  return rec ? compactRecordToCatalogItem(rec) : null;
}

export function getAllMasterCatalogRecords(): CompactMasterRecord[] {
  ensureDatabaseInitialized();
  return Array.from(masterMap.values());
}

export function getStructuredDatabaseHomeSections(): MovieCategorySection[] {
  ensureDatabaseInitialized();
  const allStats = getDatabaseStats();

  const daily = queryMasterDatabase({ category: 'daily', sort: 'latest', limit: 36 }).items;
  const tamilLatest = queryMasterDatabase({
    category: 'tamil_movie',
    yearFrom: 2020,
    yearTo: 2026,
    sort: 'year_desc',
    limit: 36,
  }).items;
  const tamilSeries = queryMasterDatabase({
    category: 'tamil_series',
    sort: 'year_desc',
    limit: 36,
  }).items;
  const dubbedMovies = queryMasterDatabase({
    category: 'dubbed_movie',
    sort: 'year_desc',
    limit: 36,
  }).items;
  const dubbedSeries = queryMasterDatabase({
    category: 'dubbed_series',
    sort: 'year_desc',
    limit: 36,
  }).items;
  const topImdb = queryMasterDatabase({
    minRating: 7.4,
    sort: 'rating',
    limit: 36,
  }).items;
  const dec2010s = queryMasterDatabase({
    category: 'tamil_movie',
    decade: '2010s',
    sort: 'rating',
    limit: 32,
  }).items;
  const dec2000s = queryMasterDatabase({
    category: 'tamil_movie',
    decade: '2000s',
    sort: 'rating',
    limit: 32,
  }).items;
  const dec1990s = queryMasterDatabase({
    category: 'tamil_movie',
    decade: '1990s',
    sort: 'rating',
    limit: 32,
  }).items;
  const dec1980s = queryMasterDatabase({
    category: 'tamil_movie',
    decade: '1980s',
    sort: 'rating',
    limit: 32,
  }).items;

  const sections: MovieCategorySection[] = [];
  if (daily.length > 0) {
    sections.push({
      id: 'db_daily_releases',
      title: 'Daily Releases & 2025–2026 New Arrivals',
      subtitle: `${allStats.dailyReleases} real-time updated releases with IMDb & Banners`,
      sourceTag: 'Daily Sync',
      movies: daily,
    });
  }
  if (tamilLatest.length > 0) {
    sections.push({
      id: 'db_tamil_latest',
      title: 'Tamil Movies · 2020–2026 Hits',
      subtitle: `${allStats.tamilMovies} total Tamil films indexed (1980–2026)`,
      sourceTag: 'Tamil DB',
      movies: tamilLatest,
    });
  }
  if (tamilSeries.length > 0) {
    sections.push({
      id: 'db_tamil_series',
      title: 'Tamil Web Series · Originals',
      subtitle: `${allStats.tamilSeries} Tamil web series with IMDb episode guides`,
      sourceTag: 'Tamil Series DB',
      movies: tamilSeries,
    });
  }
  if (dubbedMovies.length > 0) {
    sections.push({
      id: 'db_dubbed_movies',
      title: 'Tamil Dubbed Movies · Hollywood & Pan-India',
      subtitle: `${allStats.dubbedMovies} Tamil dubbed blockbusters (1980–2026)`,
      sourceTag: 'Dubbed DB',
      movies: dubbedMovies,
    });
  }
  if (dubbedSeries.length > 0) {
    sections.push({
      id: 'db_dubbed_series',
      title: 'Tamil Dubbed Web Series',
      subtitle: `${allStats.dubbedSeries} global & Indian web series in Tamil`,
      sourceTag: 'Dubbed Series DB',
      movies: dubbedSeries,
    });
  }
  if (topImdb.length > 0) {
    sections.push({
      id: 'db_top_imdb',
      title: 'IMDb Top Rated · ★ 7.4+ Masterpieces',
      subtitle: 'Highest IMDb rated Tamil & Tamil-dubbed cinema',
      sourceTag: 'IMDb Top',
      movies: topImdb,
    });
  }
  if (dec2010s.length > 0) {
    sections.push({
      id: 'db_decade_2010s',
      title: '2010s Tamil Blockbusters (2010–2019)',
      subtitle: `${allStats.byDecade['2010s'] || dec2010s.length} Tamil films from 2010–2019`,
      sourceTag: '2010s Archive',
      movies: dec2010s,
    });
  }
  if (dec2000s.length > 0) {
    sections.push({
      id: 'db_decade_2000s',
      title: '2000s Golden Hits (2000–2009)',
      subtitle: `${allStats.byDecade['2000s'] || dec2000s.length} Tamil films from 2000–2009`,
      sourceTag: '2000s Archive',
      movies: dec2000s,
    });
  }
  if (dec1990s.length > 0) {
    sections.push({
      id: 'db_decade_1990s',
      title: '1990s Evergreen Classics (1990–1999)',
      subtitle: `${allStats.byDecade['1990s'] || dec1990s.length} Tamil classics from 1990–1999`,
      sourceTag: '1990s Archive',
      movies: dec1990s,
    });
  }
  if (dec1980s.length > 0) {
    sections.push({
      id: 'db_decade_1980s',
      title: '1980s Retro Legends (1980–1989)',
      subtitle: `${allStats.byDecade['1980s'] || dec1980s.length} Tamil classics from 1980–1989`,
      sourceTag: '1980s Archive',
      movies: dec1980s,
    });
  }
  return sections;
}

export function getDatabaseGenreSections(): MovieCategorySection[] {
  ensureDatabaseInitialized();
  const genreConfigs: Array<{ id: string; title: string; matchGenres: string[] }> = [
    { id: 'genre_action', title: 'Action & Masala Movies', matchGenres: ['action'] },
    { id: 'genre_thriller', title: 'Thriller & Crime', matchGenres: ['thriller', 'crime', 'mystery'] },
    { id: 'genre_drama', title: 'Drama Movies', matchGenres: ['drama'] },
    { id: 'genre_comedy', title: 'Comedy Movies', matchGenres: ['comedy'] },
    { id: 'genre_romance', title: 'Romance Movies', matchGenres: ['romance'] },
    { id: 'genre_scifi', title: 'Sci-Fi & Fantasy', matchGenres: ['sci-fi', 'fantasy', 'adventure'] },
    { id: 'genre_horror', title: 'Horror Movies', matchGenres: ['horror'] },
    { id: 'genre_family', title: 'Family & Emotions', matchGenres: ['family'] },
    { id: 'genre_animation', title: 'Animation & Kids', matchGenres: ['animation'] },
  ];

  const out: MovieCategorySection[] = [];
  for (const cfg of genreConfigs) {
    const matched: CompactMasterRecord[] = [];
    for (const rec of masterMap.values()) {
      const genres = rec.g || [];
      if (genres.some((g) => cfg.matchGenres.includes(g.toLowerCase().trim()))) {
        matched.push(rec);
      }
    }
    if (matched.length === 0) continue;
    matched.sort((a, b) => {
      const rDiff = parseFloat(b.r || '0') - parseFloat(a.r || '0');
      if (Math.abs(rDiff) >= 0.4) return rDiff;
      return b.y - a.y || rDiff || a.n.localeCompare(b.n);
    });
    out.push({
      id: cfg.id,
      title: cfg.title,
      subtitle: `${matched.length.toLocaleString()} Tamil & Dubbed titles (1980–2026)`,
      sourceTag: 'Genre DB',
      movies: matched.slice(0, 48).map(compactRecordToCatalogItem),
    });
  }
  return out;
}

export function persistDynamicDbRecords(): void {
  ensureDatabaseInitialized();
  const dynamicRecords = Array.from(masterMap.values())
    .filter((r) => Boolean(r.addedAt || r.daily || r.y >= 2025 || r.topicUrl))
    .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || b.y - a.y)
    .slice(0, 1500);

  writeJsonFile<PersistedDbUpdates>(DB_UPDATES_FILE, {
    lastDailySyncAt: lastDailySyncAt || Date.now(),
    sourcesChecked: lastSourcesChecked,
    records: dynamicRecords,
  });
}

// ----------------------------------------------------------------------------
// IMDb Implementation: Suggestion API + Cinemeta + IMDb JSON-LD Page Metadata
// ----------------------------------------------------------------------------
interface ImdbSuggestItem {
  id?: string;
  l?: string;
  q?: string;
  y?: number;
  i?: { imageUrl?: string };
}

export async function resolveImdbFromSuggestion(
  title: string,
  year?: number | string,
  isSeries = false
): Promise<{ imdbId: string; title: string; year?: number; posterUrl?: string } | null> {
  const clean = normalizeDbTitleKey(title);
  const slug = clean.replace(/\s+/g, '_');
  const first = slug[0];
  if (!first || slug.length < 2) return null;

  const targetYear = clampMovieYear(year);
  try {
    const data = await stealthFetchJson<{ d?: ImdbSuggestItem[] }>(
      `https://v3.sg.media-imdb.com/suggestion/${first}/${encodeURIComponent(slug)}.json`,
      { timeoutMs: 4200, kind: 'json', maxRetries: 0 }
    );
    const items = Array.isArray(data.d) ? data.d : [];
    let best: ImdbSuggestItem | null = null;
    let bestScore = -1;

    for (const item of items) {
      if (!isValidImdbId(item.id) || !item.l) continue;
      const qType = (item.q || '').toLowerCase();
      const itemIsSeries = qType.includes('series') || qType.includes('mini');
      if (isSeries && !itemIsSeries && qType) continue;
      if (!isSeries && itemIsSeries) continue;

      if (targetYear && item.y && Math.abs(item.y - targetYear) > 2) continue;

      let score = 100;
      const candKey = normalizeDbTitleKey(item.l);
      if (candKey === clean) score += 200;
      else if (candKey.startsWith(clean) || clean.startsWith(candKey)) score += 90;
      if (targetYear && item.y === targetYear) score += 120;
      if (item.i?.imageUrl) score += 25;
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    if (!best || !best.id) return null;
    return {
      imdbId: best.id,
      title: best.l || title,
      year: best.y,
      posterUrl:
        typeof best.i?.imageUrl === 'string' && best.i.imageUrl.startsWith('http')
          ? best.i.imageUrl
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function fetchImdbJsonLdFallback(imdbId: string): Promise<{
  imdbRating?: string;
  description?: string;
  genres?: string[];
  posterUrl?: string;
  runtime?: string;
  name?: string;
} | null> {
  if (!isValidImdbId(imdbId)) return null;
  try {
    const html = await stealthFetchText(`https://www.imdb.com/title/${imdbId}/`, {
      timeoutMs: 4800,
      kind: 'html',
      maxRetries: 0,
    });
    const ldMatch = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html
    );
    if (!ldMatch) return null;
    const ld = JSON.parse(ldMatch[1]) as {
      name?: string;
      description?: string;
      image?: string;
      genre?: string | string[];
      duration?: string;
      aggregateRating?: { ratingValue?: string | number };
    };
    const genres = Array.isArray(ld.genre)
      ? ld.genre.map((x) => String(x).trim()).filter(Boolean)
      : typeof ld.genre === 'string'
      ? [ld.genre.trim()]
      : undefined;
    let runtime: string | undefined;
    if (typeof ld.duration === 'string') {
      const durMatch = /PT(?:(\d+)H)?(?:(\d+)M)?/i.exec(ld.duration);
      if (durMatch) {
        const hrs = Number(durMatch[1] || 0);
        const mins = Number(durMatch[2] || 0);
        const total = hrs * 60 + mins;
        if (total > 0) runtime = `${total} min`;
      }
    }
    const ratingVal = ld.aggregateRating?.ratingValue
      ? String(ld.aggregateRating.ratingValue).trim()
      : undefined;
    return {
      name: ld.name,
      description: ld.description,
      genres,
      posterUrl: typeof ld.image === 'string' && ld.image.startsWith('http') ? ld.image : undefined,
      runtime,
      imdbRating: ratingVal && ratingVal !== '0' && ratingVal !== '0.0' ? ratingVal : undefined,
    };
  } catch {
    return null;
  }
}

export async function enrichRecordWithImdb(
  imdbId: string,
  isSeries = false
): Promise<Partial<CompactMasterRecord> | null> {
  if (!isValidImdbId(imdbId)) return null;
  ensureDatabaseInitialized();

  const existing = masterMap.get(imdbId);
  const cacheMap = readJsonFile<Record<string, Partial<CompactMasterRecord>>>(DB_IMDB_CACHE_FILE) || {};
  const cached = cacheMap[imdbId];
  const cachedCleanPoster = sanitizeDbImageUrl(cached?.p);
  if (cached && cached.r && cachedCleanPoster && cached.d) {
    return {
      ...cached,
      p: cachedCleanPoster,
      b: sanitizeDbImageUrl(cached.b),
    };
  }

  let result: Partial<CompactMasterRecord> = {
    ...(cached || {}),
    p: cachedCleanPoster,
    b: sanitizeDbImageUrl(cached?.b),
  };
  const typesToTry: Array<'movie' | 'series'> = isSeries ? ['series', 'movie'] : ['movie', 'series'];

  for (const t of typesToTry) {
    try {
      const payload = await stealthFetchJson<{
        meta?: {
          name?: string;
          poster?: string;
          background?: string;
          imdbRating?: string | number;
          description?: string;
          runtime?: string;
          genres?: string[];
          genre?: string[];
        };
      }>(`${CINEMETA_BASE}/meta/${t}/${encodeURIComponent(imdbId)}.json`, {
        timeoutMs: 4500,
        kind: 'json',
        maxRetries: 0,
      });
      const m = payload.meta;
      if (!m) continue;
      const genres = (Array.isArray(m.genres) ? m.genres : Array.isArray(m.genre) ? m.genre : [])
        .map((g) => String(g).trim())
        .filter(Boolean)
        .slice(0, 4);
      const ratingStr =
        m.imdbRating !== undefined && String(m.imdbRating) !== '0' && String(m.imdbRating) !== '0.0'
          ? String(m.imdbRating).trim()
          : undefined;
      const cleanPoster = sanitizeDbImageUrl(m.poster);
      const cleanBg = sanitizeDbImageUrl(m.background);
      result = {
        ...result,
        ...(m.name ? { n: m.name } : {}),
        ...(cleanPoster ? { p: cleanPoster } : {}),
        ...(cleanBg ? { b: cleanBg } : {}),
        ...(ratingStr ? { r: ratingStr } : {}),
        ...(typeof m.description === 'string' && m.description.trim()
          ? { d: m.description.trim().slice(0, 280) }
          : {}),
        ...(typeof m.runtime === 'string' && m.runtime.trim() ? { rt: m.runtime.trim() } : {}),
        ...(genres.length > 0 ? { g: genres } : {}),
      };
      break;
    } catch {
      // Try next type
    }
  }

  // Fallback directly to IMDb JSON-LD if rating or description still missing
  if (!result.r || !result.d || !result.p) {
    const ld = await fetchImdbJsonLdFallback(imdbId);
    if (ld) {
      result = {
        ...result,
        r: result.r || ld.imdbRating,
        d: result.d || ld.description?.slice(0, 280),
        p: result.p || sanitizeDbImageUrl(ld.posterUrl),
        rt: result.rt || ld.runtime,
        g: result.g && result.g.length > 0 ? result.g : ld.genres?.slice(0, 4),
      };
    }
  }

  if (Object.keys(result).length > 0) {
    if (existing) {
      masterMap.set(imdbId, {
        ...existing,
        r: result.r || existing.r,
        p: result.p || sanitizeDbImageUrl(existing.p),
        b: result.b || sanitizeDbImageUrl(existing.b),
        d: result.d || existing.d,
        rt: result.rt || existing.rt,
        g: result.g && result.g.length > 0 ? result.g : existing.g,
      });
    }
    cacheMap[imdbId] = result;
    const keys = Object.keys(cacheMap);
    if (keys.length > 2000) {
      for (const oldKey of keys.slice(0, keys.length - 1800)) {
        delete cacheMap[oldKey];
      }
    }
    writeJsonFile(DB_IMDB_CACHE_FILE, cacheMap);
  }
  return result;
}

// ----------------------------------------------------------------------------
// Real-Time Daily Sync Engine (MediaFusion + Wikidata + TMDB + Live Feeds)
// ----------------------------------------------------------------------------
export function ingestLiveCatalogItems(
  items: MovieCatalogItem[],
  fallbackCategory?: CompactCategoryCode
): number {
  ensureDatabaseInitialized();
  let added = 0;
  const now = Date.now();
  for (const item of items) {
    const year = clampMovieYear(item.releaseYear);
    if (!year) continue;
    const id = item.imdbId && isValidImdbId(item.imdbId) ? item.imdbId : item.id;
    if (!id || !item.name) continue;

    let cat: CompactCategoryCode = fallbackCategory || 'tm';
    if (item.contentCategory) {
      if (item.contentCategory === 'tamil_series') cat = 'ts';
      else if (item.contentCategory === 'dubbed_movie') cat = 'dm';
      else if (item.contentCategory === 'dubbed_series') cat = 'ds';
      else cat = 'tm';
    } else if (item.isSeries) {
      const hint = `${item.catalogSource || ''} ${item.name}`.toLowerCase();
      cat = /\b(dubbed|isaidub|hollywood|marvel|korean|hindi|telugu|malayalam|english)\b/.test(hint)
        ? 'ds'
        : 'ts';
    } else if (
      item.isDubbed ||
      /\b(dubbed|hollywood|isaidub|multi[\s._-]*audio)\b/i.test(item.catalogSource || '')
    ) {
      cat = 'dm';
    }

    const inserted = upsertRecord(
      {
        i: id,
        n: item.name,
        y: year,
        c: cat,
        g: item.genres,
        r: item.imdbRating,
        p: item.posterUrl,
        b: item.backgroundUrl,
        d: item.description,
        rt: item.runtime,
        daily: year >= 2025 ? 1 : undefined,
        addedAt: year >= 2025 ? now : undefined,
        topicUrl: item.topicUrl,
      },
      true
    );
    if (inserted) added++;
  }
  return added;
}

async function fetchDailyMediaFusionUpdates(): Promise<{
  records: CompactMasterRecord[];
  ok: boolean;
}> {
  const feeds: Array<{ type: 'movie' | 'series'; feed: string; c: CompactCategoryCode }> = [
    { type: 'movie', feed: 'tamil_tcrip', c: 'tm' },
    { type: 'movie', feed: 'tamil_hdrip', c: 'tm' },
    { type: 'movie', feed: 'tamil_dubbed', c: 'dm' },
    { type: 'series', feed: 'tamil_series', c: 'ts' },
    { type: 'series', feed: 'tamil_dubbed', c: 'ds' },
  ];
  const out: CompactMasterRecord[] = [];
  let anyOk = false;

  await Promise.all(
    feeds.map(async (f) => {
      try {
        const data = await stealthFetchJson<{
          metas?: Array<{
            id?: string;
            imdb_id?: string;
            name?: string;
            releaseInfo?: string;
            year?: string | number;
            poster?: string;
            background?: string;
            imdbRating?: string | number;
            description?: string;
            genres?: string[];
            genre?: string[];
          }>;
        }>(`${MEDIAFUSION_BASE}/catalog/${f.type}/${f.feed}.json`, {
          timeoutMs: 6500,
          kind: 'json',
          maxRetries: 0,
        });
        anyOk = true;
        for (const m of data.metas || []) {
          const imdb = String(m.imdb_id || m.id || '').trim();
          const year = clampMovieYear(m.releaseInfo || m.year);
          const name = String(m.name || '').trim();
          if (!isValidImdbId(imdb) || !name || !year) continue;
          const genres = (Array.isArray(m.genres) ? m.genres : Array.isArray(m.genre) ? m.genre : [])
            .map((g) => String(g).trim())
            .filter(Boolean)
            .slice(0, 4);
          const rating =
            m.imdbRating !== undefined && String(m.imdbRating) !== '0' && String(m.imdbRating) !== '0.0'
              ? String(m.imdbRating).trim()
              : undefined;
          out.push({
            i: imdb,
            n: name,
            y: year,
            c: f.c,
            g: genres.length > 0 ? genres : undefined,
            r: rating,
            p: sanitizeDbImageUrl(m.poster),
            b: sanitizeDbImageUrl(m.background),
            d: typeof m.description === 'string' ? m.description.trim().slice(0, 260) : undefined,
            daily: f.feed === 'tamil_tcrip' || year >= 2025 ? 1 : undefined,
            addedAt: Date.now(),
          });
        }
      } catch {
        // Soft fail per feed
      }
    })
  );

  return { records: out, ok: anyOk };
}

async function fetchDailyWikidata2025To2026(): Promise<{
  records: CompactMasterRecord[];
  ok: boolean;
}> {
  const sparql = `SELECT ?film ?filmLabel ?imdb (MIN(YEAR(?date)) AS ?year) (GROUP_CONCAT(DISTINCT ?genreLabel; separator="|") AS ?genres) WHERE {
    VALUES ?cls { wd:Q11424 wd:Q24862 wd:Q5398426 wd:Q526877 }
    ?film wdt:P31 ?cls;
          wdt:P364 wd:Q5885;
          wdt:P345 ?imdb;
          wdt:P577 ?date.
    FILTER(YEAR(?date) >= 2025 && YEAR(?date) <= 2026)
    OPTIONAL { ?film wdt:P136 ?genre. ?genre rdfs:label ?genreLabel. FILTER(LANG(?genreLabel) = "en") }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en,ta". }
  } GROUP BY ?film ?filmLabel ?imdb
  ORDER BY DESC(?year)
  LIMIT 250`;

  try {
    const res = await fetch(
      `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
      {
        headers: { 'User-Agent': 'MXStudioPlayer/2.0 (movie-catalog-sync)' },
        signal: AbortSignal.timeout(9000),
      }
    );
    if (!res.ok) return { records: [], ok: false };
    const json = (await res.json()) as {
      results?: {
        bindings?: Array<{
          filmLabel?: { value?: string };
          imdb?: { value?: string };
          year?: { value?: string };
          genres?: { value?: string };
        }>;
      };
    };
    const out: CompactMasterRecord[] = [];
    for (const b of json.results?.bindings || []) {
      const imdb = b.imdb?.value?.trim();
      const title = b.filmLabel?.value?.trim();
      const year = clampMovieYear(b.year?.value);
      if (!isValidImdbId(imdb) || !title || /^Q\d+$/.test(title) || !year) continue;
      const genres = (b.genres?.value || '')
        .split('|')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 4);
      out.push({
        i: imdb,
        n: title,
        y: year,
        c: 'tm',
        g: genres.length > 0 ? genres : undefined,
        daily: 1,
        addedAt: Date.now(),
      });
    }
    return { records: out, ok: true };
  } catch {
    return { records: [], ok: false };
  }
}

async function fetchDailyTmdbTamilReleases(): Promise<{
  records: CompactMasterRecord[];
  ok: boolean;
}> {
  const apiKey = (process.env.TMDB_API_KEY || '').trim();
  if (!apiKey) return { records: [], ok: false };

  try {
    const discoverUrl = `https://api.themoviedb.org/3/discover/movie?api_key=${encodeURIComponent(
      apiKey
    )}&with_original_language=ta&sort_by=primary_release_date.desc&primary_release_date.lte=2026-12-31&primary_release_date.gte=2025-01-01&page=1`;
    const data = await stealthFetchJson<{
      results?: Array<{
        id: number;
        title?: string;
        release_date?: string;
        overview?: string;
        poster_path?: string;
        backdrop_path?: string;
        vote_average?: number;
      }>;
    }>(discoverUrl, { timeoutMs: 6000, kind: 'json', maxRetries: 0 });

    const top = (data.results || []).slice(0, 15);
    const out: CompactMasterRecord[] = [];
    await Promise.all(
      top.map(async (m) => {
        const year = clampMovieYear(m.release_date?.slice(0, 4));
        if (!year || !m.title) return;
        try {
          const ext = await stealthFetchJson<{ imdb_id?: string }>(
            `https://api.themoviedb.org/3/movie/${m.id}/external_ids?api_key=${encodeURIComponent(apiKey)}`,
            { timeoutMs: 4000, kind: 'json', maxRetries: 0 }
          );
          if (!isValidImdbId(ext.imdb_id)) return;
          out.push({
            i: ext.imdb_id,
            n: m.title,
            y: year,
            c: 'tm',
            r: m.vote_average && m.vote_average > 0 ? m.vote_average.toFixed(1) : undefined,
            p: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : undefined,
            b: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : undefined,
            d: m.overview?.slice(0, 260),
            daily: 1,
            addedAt: Date.now(),
          });
        } catch {
          // Skip item without external imdb id
        }
      })
    );
    return { records: out, ok: true };
  } catch {
    return { records: [], ok: false };
  }
}

export async function repairMissingPostersBatch(limit = 40): Promise<number> {
  ensureDatabaseInitialized();
  const candidates = Array.from(masterMap.values())
    .filter((rec) => !sanitizeDbImageUrl(rec.p))
    .sort(
      (a, b) =>
        (b.daily ? 1 : 0) - (a.daily ? 1 : 0) ||
        b.y - a.y ||
        parseFloat(b.r || '0') - parseFloat(a.r || '0')
    )
    .slice(0, Math.max(1, limit));

  let repaired = 0;
  const BATCH_SIZE = 10;
  for (let idx = 0; idx < candidates.length; idx += BATCH_SIZE) {
    const chunk = candidates.slice(idx, idx + BATCH_SIZE);
    await Promise.all(
      chunk.map(async (rec) => {
        const isSeries = rec.c === 'ts' || rec.c === 'ds';
        try {
          const sug = await resolveImdbFromSuggestion(rec.n, rec.y, isSeries);
          let resolvedPoster = sanitizeDbImageUrl(sug?.posterUrl);
          const resolvedImdb = sug?.imdbId || (isValidImdbId(rec.i) ? rec.i : undefined);
          if (!resolvedPoster && resolvedImdb) {
            const enriched = await enrichRecordWithImdb(resolvedImdb, isSeries);
            resolvedPoster = sanitizeDbImageUrl(enriched?.p);
          }
          if (resolvedPoster || (resolvedImdb && !isValidImdbId(rec.i))) {
            const existing = masterMap.get(rec.i);
            if (existing) {
              masterMap.set(rec.i, {
                ...existing,
                p: resolvedPoster || existing.p,
              });
              repaired++;
            }
          }
        } catch {
          // Soft fail individual poster lookup
        }
      })
    );
  }
  return repaired;
}

export async function syncDailyReleasesRealtime(force = false): Promise<DailyUpdatesResponse> {
  ensureDatabaseInitialized();

  const isFresh = !force && lastDailySyncAt > 0 && Date.now() - lastDailySyncAt < 10 * 60 * 1000;
  if (isFresh) {
    return getDailyUpdatesSnapshot(0);
  }
  if (inFlightDailySync) return inFlightDailySync;

  const job = (async (): Promise<DailyUpdatesResponse> => {
    const [mfRes, wdRes, tmdbRes] = await Promise.all([
      fetchDailyMediaFusionUpdates(),
      fetchDailyWikidata2025To2026(),
      fetchDailyTmdbTamilReleases(),
    ]);

    const sourcesChecked: string[] = [];
    if (mfRes.ok) sourcesChecked.push('MediaFusion');
    if (wdRes.ok) sourcesChecked.push('Wikidata');
    if (tmdbRes.ok) sourcesChecked.push('TMDB');

    let newlyAddedCount = 0;
    const batch = [...mfRes.records, ...wdRes.records, ...tmdbRes.records];
    for (const rec of batch) {
      if (upsertRecord(rec, true)) {
        newlyAddedCount++;
      }
    }

    lastDailySyncAt = Date.now();
    if (sourcesChecked.length > 0) {
      lastSourcesChecked = sourcesChecked;
    }

    persistDynamicDbRecords();
    return getDailyUpdatesSnapshot(newlyAddedCount);
  })().finally(() => {
    if (inFlightDailySync === job) inFlightDailySync = null;
  });

  inFlightDailySync = job;
  return job;
}

export function mergeDailySourcesChecked(sources: string[]): void {
  const merged = new Set(lastSourcesChecked);
  for (const s of sources) {
    const clean = String(s || '').trim();
    if (clean) merged.add(clean);
  }
  lastSourcesChecked = Array.from(merged);
  lastDailySyncAt = Date.now();
}

export function getDailyUpdatesSnapshot(newlyAddedCount = 0): DailyUpdatesResponse {
  ensureDatabaseInitialized();
  const dailyRes = queryMasterDatabase({
    category: 'daily',
    sort: 'latest',
    page: 1,
    limit: 60,
  });
  return {
    ok: true,
    syncedAt: lastDailySyncAt || Date.now(),
    newlyAddedCount,
    totalDailyCount: dailyRes.total,
    items: dailyRes.items,
    banners: getHeroBanners(14, 'daily'),
    sourcesChecked: lastSourcesChecked.length > 0 ? lastSourcesChecked : ['Built-In Catalog', 'IMDb'],
  };
}

export function startRealtimeDailySyncScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  ensureDatabaseInitialized();

  // Initial lightweight daily sync shortly after server boot settles
  const bootTimer = setTimeout(() => {
    void syncDailyReleasesRealtime(false).catch(() => {});
  }, 15_000);
  bootTimer.unref?.();

  // Periodic real-time daily sync every 30 minutes
  const periodic = setInterval(() => {
    void syncDailyReleasesRealtime(true).catch(() => {});
  }, DAILY_SYNC_INTERVAL_MS);
  periodic.unref?.();
}
