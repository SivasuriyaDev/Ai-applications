import * as cheerio from 'cheerio';
import type {
  MovieAudioLanguageOption,
  MovieCatalogItem,
  MovieStreamOption,
  SeriesEpisodeOption,
  SeriesEpisodesResponse,
} from './moviesTypes.ts';
import {
  assertSafeExternalUrlWithDns,
  normalizeMovieTitleForMatch,
  registerDirectStreamSession,
  sanitizeMovieDownloadFilename,
  type MultiHopResolveResult,
} from './tamilMvDirectResolver.ts';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import {
  pickBrowserProfile,
  stealthFetchJson,
  stealthFetchTextWithMeta,
} from '../utils/stealthHttpClient.ts';
import {
  readJsonRecordEntry,
  writeJsonRecordEntry,
} from '../utils/jsonStore.ts';
import {
  discoverActiveMirrorOrigin,
  getCachedMirrorOrigin,
  isAllowedMirrorOrigin,
  markMirrorUnhealthyAndRotate,
  recordDiscoveredMirror,
  rewriteUrlToActiveMirror,
} from './domainMirrorManager.ts';

export const NETMIRROR_ORIGIN = 'https://netmirror.film';
export function getActiveNetMirrorOrigin(): string {
  return getCachedMirrorOrigin('netmirror');
}
export const AONEROOM_DETAIL_API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff/detail';
export const NETMIRROR_CDN_REFERER = 'https://123movienow.cc/';
export const NETMIRROR_CDN_ORIGIN = 'https://123movienow.cc';

const NETMIRROR_CACHE_FILE = 'movies-netmirror-cache.json';

export interface NetMirrorCard {
  subjectId: string;
  title: string;
  year?: string;
  mediaType: 'movie' | 'tv';
  detailPath: string;
  watchUrl: string;
  posterUrl?: string;
}

export interface NetMirrorDubRaw {
  subjectId?: string;
  lanName?: string;
  lanCode?: string;
  original?: boolean;
  type?: number;
  detailPath?: string;
}

export interface NetMirrorDetailSeason {
  se: number;
  maxEp: number;
  resolutions: Array<{ resolution: number; epNum: number }>;
}

export interface NetMirrorDetailData {
  subjectId: string;
  detailPath: string;
  title: string;
  releaseDate?: string;
  year?: string;
  genre?: string;
  countryName?: string;
  description?: string;
  posterUrl?: string;
  subjectType: number; // 1 = movie, 2 = tv
  dubs: NetMirrorDubRaw[];
  seasons: NetMirrorDetailSeason[];
}

export interface NetMirrorAudioTrackQualified {
  language: string;
  lanCode: string;
  subjectId: string;
  detailPath: string;
  isOriginal: boolean;
}

export interface QualifiedNetMirrorAudioResult {
  tracks: NetMirrorAudioTrackQualified[];
  tamilTrack: NetMirrorAudioTrackQualified;
  hasTamilAudio: boolean;
  isPureTamil: boolean;
  isMultiAudio: boolean;
  audioLabel: string;
  audioLanguages: string[];
}

export interface NetMirrorQualityEntry {
  resolutionNum: number;
  qualityLabel: string;
  url: string;
  sizeBytes: number;
  sizeLabel?: string;
}

export interface NetMirrorDownloadInfoParsed {
  qualities: NetMirrorQualityEntry[];
  hasStream: boolean;
}

const LAN_CODE_TO_NAME: Record<string, string> = {
  ta: 'Tamil',
  tam: 'Tamil',
  en: 'English',
  eng: 'English',
  hi: 'Hindi',
  hin: 'Hindi',
  te: 'Telugu',
  tel: 'Telugu',
  ml: 'Malayalam',
  mal: 'Malayalam',
  kn: 'Kannada',
  kan: 'Kannada',
  ja: 'Japanese',
  jpn: 'Japanese',
  ko: 'Korean',
  kor: 'Korean',
  fr: 'French',
  fra: 'French',
  es: 'Spanish',
  spa: 'Spanish',
  bn: 'Bengali',
  ben: 'Bengali',
  mr: 'Marathi',
  mar: 'Marathi',
  pa: 'Punjabi',
  pan: 'Punjabi',
  zh: 'Chinese',
  zho: 'Chinese',
  ar: 'Arabic',
  ara: 'Arabic',
  ru: 'Russian',
  rus: 'Russian',
  pt: 'Portuguese',
  por: 'Portuguese',
  id: 'Indonesian',
  ind: 'Indonesian',
  th: 'Thai',
  tha: 'Thai',
  tr: 'Turkish',
  tur: 'Turkish',
  de: 'German',
  deu: 'German',
  it: 'Italian',
  ita: 'Italian',
  vi: 'Vietnamese',
  vie: 'Vietnamese',
};

const COUNTRY_DEFAULT_LANG: Record<string, string> = {
  india: 'Hindi',
  usa: 'English',
  'united states': 'English',
  uk: 'English',
  'united kingdom': 'English',
  canada: 'English',
  australia: 'English',
  korea: 'Korean',
  'south korea': 'Korean',
  japan: 'Japanese',
  france: 'French',
  spain: 'Spanish',
  germany: 'German',
  china: 'Chinese',
  russia: 'Russian',
};

export function isNetMirrorRelatedUrl(rawUrl?: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      /^(?:[a-z0-9-]+\.)?netmirror\.[a-z]{2,10}$/i.test(host) ||
      host === 'h5-api.aoneroom.com' ||
      host === 'hakunaymatata.com' ||
      host.endsWith('.hakunaymatata.com')
    );
  } catch {
    return false;
  }
}

export function normalizeNetMirrorOriginUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (/^(?:[a-z0-9-]+\.)?netmirror\.[a-z]{2,10}$/i.test(host)) {
      const targetOrigin = new URL(getActiveNetMirrorOrigin());
      parsed.protocol = targetOrigin.protocol;
      parsed.hostname = targetOrigin.hostname;
      parsed.port = targetOrigin.port;
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function formatNetMirrorByteSize(bytes: number): string | undefined {
  if (!Number.isFinite(bytes) || bytes <= 0) return undefined;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.max(1, Math.round(mb))} MB`;
}

export function qualityNumToLabel(resNum: number): string {
  if (resNum >= 2160) return '4K';
  if (resNum >= 1440) return '1440p';
  if (resNum >= 1080) return '1080p';
  if (resNum >= 720) return '720p';
  if (resNum >= 480) return '480p';
  if (resNum >= 360) return '360p';
  return resNum > 0 ? `${resNum}p` : 'HD';
}

export function qualityLabelToRank(label: string): number {
  const q = label.toUpperCase();
  if (q === '4K' || q === '2160P') return 500;
  if (q === '1440P') return 450;
  if (q === '1080P') return 400;
  if (q === '720P') return 300;
  if (q === 'HD') return 260;
  if (q === '480P') return 200;
  if (q === '360P') return 140;
  return 180;
}

/**
 * Parses NetMirror search / browse HTML pages into structured subject cards.
 */
export function parseNetMirrorSearchCardsHtml(html: string): NetMirrorCard[] {
  const $ = cheerio.load(html);
  const cards: NetMirrorCard[] = [];
  const seen = new Set<string>();

  $('a[href*="/watch/"][data-id], a.js-card[href*="/watch/"]').each((_, el) => {
    const $el = $(el);
    const href = ($el.attr('href') || '').trim();
    const subjectId = ($el.attr('data-id') || '').trim();
    if (!href || !subjectId) return;

    let watchUrl = '';
    let dp = '';
    try {
      const parsed = new URL(href, getActiveNetMirrorOrigin());
      watchUrl = parsed.toString();
      dp = (parsed.searchParams.get('dp') || '').trim();
      if (!dp) {
        dp = parsed.pathname.replace(/^\/watch\//i, '').replace(/\/+$/, '').trim();
      }
    } catch {
      return;
    }

    if (!dp || seen.has(dp)) return;
    seen.add(dp);

    const rawTitle = ($el.attr('data-title') || $el.find('h2, h3, .title').first().text() || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle) return;

    const rawYear = ($el.attr('data-year') || '').trim();
    const yearMatch = /\b((?:19|20)\d{2})\b/.exec(rawYear);
    const rawType = ($el.attr('data-type') || '').trim().toLowerCase();
    const mediaType: 'movie' | 'tv' =
      rawType === 'tv' || rawType === 'series' ? 'tv' : 'movie';

    const rawPoster = (
      $el.attr('data-poster') ||
      $el.find('img').first().attr('data-src') ||
      $el.find('img').first().attr('src') ||
      ''
    ).trim();
    const posterUrl =
      rawPoster && isSafeExternalHttpUrl(rawPoster) ? rawPoster : undefined;

    cards.push({
      subjectId,
      title: rawTitle,
      year: yearMatch?.[1],
      mediaType,
      detailPath: dp,
      watchUrl,
      posterUrl,
    });
  });

  return cards;
}

/**
 * Parses detail JSON from https://h5-api.aoneroom.com/wefeed-h5api-bff/detail?detailPath=...
 */
export function parseNetMirrorDetailJson(
  payload: unknown,
  fallbackDetailPath = ''
): NetMirrorDetailData | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as Record<
    string,
    unknown
  >;
  const subject =
    data.subject && typeof data.subject === 'object'
      ? (data.subject as Record<string, unknown>)
      : null;
  if (!subject) return null;

  const subjectId = String(subject.subjectId || '').trim();
  const detailPath = String(subject.detailPath || fallbackDetailPath).trim();
  const title = String(subject.title || '').trim();
  if (!subjectId || !detailPath || !title) return null;

  const releaseDate = typeof subject.releaseDate === 'string' ? subject.releaseDate : undefined;
  const yearMatch = /\b((?:19|20)\d{2})\b/.exec(releaseDate || '');
  const cover =
    subject.cover && typeof subject.cover === 'object'
      ? (subject.cover as Record<string, unknown>)
      : null;
  const rawPoster = typeof cover?.url === 'string' ? cover.url.trim() : '';
  const posterUrl = rawPoster && isSafeExternalHttpUrl(rawPoster) ? rawPoster : undefined;

  const rawDubs = Array.isArray(subject.dubs) ? subject.dubs : [];
  const dubs: NetMirrorDubRaw[] = rawDubs
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d) => ({
      subjectId: typeof d.subjectId === 'string' ? d.subjectId.trim() : undefined,
      lanName: typeof d.lanName === 'string' ? d.lanName.trim() : undefined,
      lanCode: typeof d.lanCode === 'string' ? d.lanCode.trim().toLowerCase() : undefined,
      original: Boolean(d.original),
      type: typeof d.type === 'number' ? d.type : 0,
      detailPath: typeof d.detailPath === 'string' ? d.detailPath.trim() : undefined,
    }));

  const resource =
    data.resource && typeof data.resource === 'object'
      ? (data.resource as Record<string, unknown>)
      : null;
  const rawSeasons = Array.isArray(resource?.seasons) ? resource.seasons : [];
  const seasons: NetMirrorDetailSeason[] = rawSeasons
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s) => {
      const se = Number(s.se || 0);
      const maxEp = Number(s.maxEp || 0);
      const rawRes = Array.isArray(s.resolutions) ? s.resolutions : [];
      const resolutions = rawRes
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          resolution: Number(r.resolution || 0),
          epNum: Number(r.epNum || 0),
        }))
        .filter((r) => r.resolution > 0);
      return { se, maxEp, resolutions };
    })
    .filter((s) => s.se > 0);

  return {
    subjectId,
    detailPath,
    title,
    releaseDate,
    year: yearMatch?.[1],
    genre: typeof subject.genre === 'string' ? subject.genre.trim() : undefined,
    countryName: typeof subject.countryName === 'string' ? subject.countryName.trim() : undefined,
    description:
      typeof subject.description === 'string' ? subject.description.trim() : undefined,
    posterUrl,
    subjectType: Number(subject.subjectType || (seasons.length > 0 && seasons[0].maxEp > 0 ? 2 : 1)),
    dubs,
    seasons,
  };
}

/**
 * Strictly qualifies NetMirror audio tracks (`type === 0` ONLY, ignoring `type === 1` subtitle tracks):
 * - Allows ONLY pure Tamil titles OR multi-audio titles that actually contain a Tamil audio track.
 * - Always places Tamil at index 0 so playback defaults to Tamil, with all other real audio tracks available for switching.
 * - Returns null if no Tamil audio track exists!
 */
export function extractQualifiedNetMirrorAudioTracks(
  dubs: NetMirrorDubRaw[],
  subjectMeta: {
    subjectId: string;
    detailPath: string;
    title?: string;
    countryName?: string;
    genre?: string;
  }
): QualifiedNetMirrorAudioResult | null {
  const realAudioDubs = dubs.filter((d) => {
    const t = typeof d.type === 'number' ? d.type : 0;
    if (t !== 0) return false; // type === 1 is subtitle-only variant
    const ln = (d.lanName || '').toLowerCase();
    if (/\bsub(?:title)?s?\b/.test(ln)) return false;
    return Boolean(d.subjectId && d.detailPath);
  });

  if (realAudioDubs.length === 0) {
    // Some pure regional subjects omit dubs[] entirely; accept ONLY if title/dp explicitly declares Tamil
    const combinedSignal = `${subjectMeta.title || ''} ${subjectMeta.detailPath}`;
    const explicitTamil =
      /\b(tamil|tam)\b|தமிழ்/i.test(combinedSignal) &&
      !/\b(telugu|malayalam|hindi|kannada|english)\b/i.test(subjectMeta.title || '');
    if (!explicitTamil) return null;

    const singleTrack: NetMirrorAudioTrackQualified = {
      language: 'Tamil',
      lanCode: 'ta',
      subjectId: subjectMeta.subjectId,
      detailPath: subjectMeta.detailPath,
      isOriginal: true,
    };
    return {
      tracks: [singleTrack],
      tamilTrack: singleTrack,
      hasTamilAudio: true,
      isPureTamil: true,
      isMultiAudio: false,
      audioLabel: 'Tamil',
      audioLanguages: ['Tamil'],
    };
  }

  const normalizeTrack = (d: NetMirrorDubRaw): NetMirrorAudioTrackQualified => {
    const code = (d.lanCode || '').trim().toLowerCase();
    const rawName = (d.lanName || '').trim();
    const cleanedName = rawName.replace(/\s*\bdub\b/gi, '').trim();

    let language = '';
    if (code === 'ta' || code === 'tam' || /\btamil\b/i.test(cleanedName)) {
      language = 'Tamil';
    } else if (code && LAN_CODE_TO_NAME[code]) {
      language = LAN_CODE_TO_NAME[code];
    } else if (cleanedName && !/^original\s*audio$/i.test(cleanedName)) {
      language = cleanedName;
    } else if (/^original\s*audio$/i.test(cleanedName)) {
      const countryKey = (subjectMeta.countryName || '').trim().toLowerCase();
      language = COUNTRY_DEFAULT_LANG[countryKey] || 'Original';
    } else {
      language = code ? code.toUpperCase() : 'Audio';
    }

    return {
      language,
      lanCode: code || (language === 'Tamil' ? 'ta' : language.slice(0, 2).toLowerCase()),
      subjectId: (d.subjectId || subjectMeta.subjectId).trim(),
      detailPath: (d.detailPath || subjectMeta.detailPath).trim(),
      isOriginal: Boolean(d.original),
    };
  };

  const normalized = realAudioDubs.map(normalizeTrack);

  // Deduplicate by language (prefer original track, or exact subjectDetailPath match)
  const dedupedByLang = new Map<string, NetMirrorAudioTrackQualified>();
  for (const track of normalized) {
    const key = track.language.toLowerCase();
    const prev = dedupedByLang.get(key);
    if (!prev) {
      dedupedByLang.set(key, track);
    } else if (
      (track.isOriginal && !prev.isOriginal) ||
      (track.detailPath === subjectMeta.detailPath && prev.detailPath !== subjectMeta.detailPath)
    ) {
      dedupedByLang.set(key, track);
    }
  }

  const uniqueTracks = Array.from(dedupedByLang.values());
  const tamilTrack = uniqueTracks.find(
    (t) => t.language === 'Tamil' || t.lanCode === 'ta' || t.lanCode === 'tam'
  );
  if (!tamilTrack) {
    // STRICT RULE: reject titles that do NOT have Tamil audio!
    return null;
  }

  const orderedTracks: NetMirrorAudioTrackQualified[] = [
    tamilTrack,
    ...uniqueTracks
      .filter((t) => t !== tamilTrack)
      .sort((a, b) => {
        if (a.isOriginal !== b.isOriginal) return a.isOriginal ? -1 : 1;
        const prio = ['English', 'Hindi', 'Telugu', 'Malayalam', 'Kannada'];
        const ai = prio.indexOf(a.language);
        const bi = prio.indexOf(b.language);
        if (ai !== -1 && bi !== -1) return ai - bi;
        if (ai !== -1) return -1;
        if (bi !== -1) return 1;
        return a.language.localeCompare(b.language);
      }),
  ];

  const isMultiAudio = orderedTracks.length > 1;
  const isPureTamil = !isMultiAudio && tamilTrack.language === 'Tamil';
  const audioLanguages = orderedTracks.map((t) => t.language);
  const audioLabel = isMultiAudio
    ? orderedTracks.slice(0, 3).join(' + ') +
      (orderedTracks.length > 3 ? ` (+${orderedTracks.length - 3})` : '')
    : 'Tamil';

  // Wait: ensure objects aren't coerced to [object Object]
  const displayLanguages = orderedTracks.slice(0, 3).map((t) => t.language);
  const safeAudioLabel = isMultiAudio
    ? `${displayLanguages.join(' + ')}${
        orderedTracks.length > 3 ? ` +${orderedTracks.length - 3} more` : ''
      }`
    : 'Tamil';

  return {
    tracks: orderedTracks,
    tamilTrack,
    hasTamilAudio: true,
    isPureTamil,
    isMultiAudio,
    audioLabel: safeAudioLabel || audioLabel,
    audioLanguages,
  };
}

export function buildNetMirrorDownloadInfoUrl(
  subjectId: string,
  detailPath: string,
  typeNum: 1 | 2,
  season = 0,
  episode = 0,
  preferredQuality?: string
): string {
  const url = new URL(`${getActiveNetMirrorOrigin()}/api/download-info`);
  url.searchParams.set('subjectId', subjectId);
  url.searchParams.set('dp', detailPath);
  url.searchParams.set('se', String(season));
  url.searchParams.set('ep', String(episode));
  url.searchParams.set('type', String(typeNum));
  if (preferredQuality) {
    url.searchParams.set('q', preferredQuality);
  }
  return url.toString();
}

export function buildNetMirrorMovieAudioOptions(
  tracks: NetMirrorAudioTrackQualified[],
  typeNum: 1 | 2,
  season = 0,
  episode = 0,
  preferredQuality?: string
): MovieAudioLanguageOption[] {
  return tracks.map((t) => ({
    language: t.language,
    lanCode: t.lanCode,
    subjectId: t.subjectId,
    detailPath: t.detailPath,
    isOriginal: t.isOriginal,
    downloadInfoUrl: buildNetMirrorDownloadInfoUrl(
      t.subjectId,
      t.detailPath,
      typeNum,
      season,
      episode,
      preferredQuality
    ),
  }));
}

export function parseNetMirrorDownloadInfoJson(payload: unknown): NetMirrorDownloadInfoParsed {
  if (!payload || typeof payload !== 'object') {
    return { qualities: [], hasStream: false };
  }
  const obj = payload as Record<string, unknown>;
  const rawQualities = Array.isArray(obj.qualities) ? obj.qualities : [];
  const parsed: NetMirrorQualityEntry[] = [];
  const seenRes = new Set<number>();

  for (const item of rawQualities) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
    const resNum = Number(entry.res || entry.resolution || 0);
    const sizeBytes = Number(entry.size || 0);
    if (!rawUrl || !isSafeExternalHttpUrl(rawUrl)) continue;
    if (resNum > 0 && seenRes.has(resNum)) continue;
    if (resNum > 0) seenRes.add(resNum);
    parsed.push({
      resolutionNum: resNum,
      qualityLabel: qualityNumToLabel(resNum),
      url: rawUrl,
      sizeBytes,
      sizeLabel: formatNetMirrorByteSize(sizeBytes),
    });
  }

  parsed.sort((a, b) => b.resolutionNum - a.resolutionNum);
  return {
    qualities: parsed,
    hasStream: parsed.length > 0,
  };
}

export function scoreNetMirrorSearchMatch(
  targetTitle: string,
  targetYear: string | undefined,
  targetMediaType: 'movie' | 'series',
  cand: NetMirrorCard
): number {
  const cleanTarget = normalizeMovieTitleForMatch(targetTitle);
  const cleanCand = normalizeMovieTitleForMatch(cand.title);
  if (!cleanTarget || !cleanCand) return 0;

  if (targetMediaType !== (cand.mediaType === 'tv' ? 'series' : 'movie')) {
    return 0;
  }

  const tSeq = /\b([2-9])\s*$/.exec(cleanTarget)?.[1] ?? null;
  const cSeq = /\b([2-9])\s*$/.exec(cleanCand)?.[1] ?? null;
  if (tSeq !== cSeq) return 0;

  let score = 0;
  if (cleanTarget === cleanCand) {
    score += 1000;
  } else {
    const tTokens = cleanTarget.split(' ').filter((t) => t.length >= 1);
    const cTokens = cleanCand.split(' ').filter((t) => t.length >= 1);
    if (tTokens.length <= 1 || cTokens.length <= 1) {
      return 0;
    }
    const tSet = new Set(tTokens);
    const cSet = new Set(cTokens);
    let overlap = 0;
    for (const tok of tSet) {
      if (cSet.has(tok)) overlap++;
    }
    const recall = overlap / tSet.size;
    const precision = overlap / cSet.size;
    if (recall === 1 && precision >= 0.8) score += 860;
    else if (recall >= 0.8 && precision >= 0.75) score += 680;
    else return 0;
  }

  score += targetMediaType === 'series' ? 220 : 180;

  const cleanTargetYear = targetYear?.match(/\b((?:19|20)\d{2})\b/)?.[1];
  if (cleanTargetYear && cand.year) {
    const diff = Math.abs(Number(cleanTargetYear) - Number(cand.year));
    if (diff === 0) score += 300;
    else if (diff === 1) score += 60;
    else score -= 900;
  }

  if (/tamil/i.test(cand.title) || /-tamil(?:-dub)?-/i.test(cand.detailPath)) {
    score += 110;
  }

  return score;
}

export function netMirrorDetailToCatalogItem(
  detail: NetMirrorDetailData,
  audio: QualifiedNetMirrorAudioResult,
  fallbackPoster?: string
): MovieCatalogItem {
  const isSeries = detail.subjectType === 2 || (detail.seasons.length > 0 && detail.seasons[0].maxEp > 0);
  const genres = (detail.genre || '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  const maxRes = detail.seasons.reduce((best, s) => {
    for (const r of s.resolutions) {
      if (r.resolution > best) best = r.resolution;
    }
    return best;
  }, 0);
  const qualityBadge = maxRes > 0 ? qualityNumToLabel(maxRes) : '1080p';

  const activeOrigin = getActiveNetMirrorOrigin();
  return {
    id: `nm:${detail.detailPath}`,
    topicUrl: `${activeOrigin}/watch/${detail.detailPath}?dp=${encodeURIComponent(detail.detailPath)}`,
    name: detail.title,
    posterUrl: detail.posterUrl || fallbackPoster,
    backgroundUrl: detail.posterUrl || fallbackPoster,
    releaseYear: detail.year,
    description:
      detail.description ||
      `Stream ${detail.title} directly in ${audio.audioLabel} (${qualityBadge} HD MP4 via NetMirror).`,
    genres,
    catalogSource: audio.isMultiAudio
      ? `NetMirror · ${audio.audioLanguages.join('/')}`
      : 'NetMirror · Tamil',
    qualityBadge,
    audioBadge: audio.audioLabel,
    isMultiAudio: audio.isMultiAudio,
    hasTamilAudio: true,
    isSeries,
  };
}

// =========================================================================
// Live Network Functions (Strict Tamil + Multi-Audio-Containing-Tamil Only)
// =========================================================================

export async function fetchNetMirrorDetail(
  detailPath: string,
  skipCache = false
): Promise<NetMirrorDetailData | null> {
  const cleanDp = detailPath.trim();
  if (!cleanDp) return null;

  const cacheKey = `detail::${cleanDp}`;
  if (!skipCache) {
    const cached = readJsonRecordEntry<NetMirrorDetailData>(NETMIRROR_CACHE_FILE, cacheKey);
    if (cached && cached.subjectId && cached.detailPath) {
      return cached;
    }
  }

  const url = `${AONEROOM_DETAIL_API}?detailPath=${encodeURIComponent(cleanDp)}`;
  if (!(await assertSafeExternalUrlWithDns(url))) return null;

  const payload = await stealthFetchJson<unknown>(url, {
    timeoutMs: 4500,
    kind: 'json',
    referer: `${getActiveNetMirrorOrigin()}/`,
    maxRetries: 0,
    skipCache,
  });
  const parsed = parseNetMirrorDetailJson(payload, cleanDp);
  if (parsed) {
    writeJsonRecordEntry(NETMIRROR_CACHE_FILE, cacheKey, parsed, 180);
  }
  return parsed;
}

async function fetchNetMirrorHtmlAndLearn(
  origin: string,
  pathAndQuery: string,
  timeoutMs: number,
  skipCache: boolean
): Promise<string> {
  const url = `${origin}${pathAndQuery}`;
  if (!(await assertSafeExternalUrlWithDns(url))) return '';
  const res = await stealthFetchTextWithMeta(url, {
    timeoutMs,
    kind: 'html',
    referer: `${origin}/`,
    maxRetries: 1,
    skipCache,
  });
  if (res.finalUrl && isAllowedMirrorOrigin('netmirror', res.finalUrl)) {
    try {
      const finOrigin = new URL(res.finalUrl).origin.toLowerCase();
      if (finOrigin !== origin.toLowerCase()) {
        await recordDiscoveredMirror('netmirror', finOrigin, 'redirect');
      }
    } catch {
      // Ignore malformed redirect URL
    }
  }
  return res.text;
}

export async function fetchNetMirrorSearchCards(
  query: string,
  skipCache = false
): Promise<NetMirrorCard[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const cacheKey = `search::${trimmed.toLowerCase()}`;
  if (!skipCache) {
    const cached = readJsonRecordEntry<NetMirrorCard[]>(NETMIRROR_CACHE_FILE, cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached;
  }

  let activeOrigin = await discoverActiveMirrorOrigin('netmirror', { timeoutMs: 3600 });
  const searchPath = `/search?q=${encodeURIComponent(trimmed)}`;
  let html = '';
  try {
    html = await fetchNetMirrorHtmlAndLearn(activeOrigin, searchPath, 7000, skipCache);
  } catch {
    const rotated = await markMirrorUnhealthyAndRotate('netmirror', activeOrigin, {
      timeoutMs: 3600,
    });
    if (rotated && rotated !== activeOrigin) {
      activeOrigin = rotated;
      html = await fetchNetMirrorHtmlAndLearn(activeOrigin, searchPath, 7000, skipCache);
    }
  }
  const cards = parseNetMirrorSearchCardsHtml(html);
  if (cards.length > 0) {
    writeJsonRecordEntry(NETMIRROR_CACHE_FILE, cacheKey, cards, 120);
  }
  return cards;
}

export async function qualifyNetMirrorCardsToCatalog(
  cards: NetMirrorCard[],
  limit = 14,
  skipCache = false
): Promise<MovieCatalogItem[]> {
  const slice = cards.slice(0, limit);
  const settled = await Promise.all(
    slice.map(async (card): Promise<MovieCatalogItem | null> => {
      try {
        const detail = await fetchNetMirrorDetail(card.detailPath, skipCache);
        if (!detail) return null;
        const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
          subjectId: detail.subjectId,
          detailPath: detail.detailPath,
          title: detail.title,
          countryName: detail.countryName,
          genre: detail.genre,
        });
        if (!audio) return null; // Rejected: no Tamil audio
        return netMirrorDetailToCatalogItem(detail, audio, card.posterUrl);
      } catch {
        return null;
      }
    })
  );
  return settled.filter((item): item is MovieCatalogItem => item !== null);
}

export function netMirrorBrowseCardToCatalogItem(card: NetMirrorCard): MovieCatalogItem | null {
  if (!card.detailPath || !card.title) return null;
  const dpLower = card.detailPath.toLowerCase();
  if (/(?:^|-)(hindi|telugu|malayalam|kannada)(?:-dub)?(?:-[a-z0-9]{6,}|$)/i.test(dpLower) && !/\btamil\b/i.test(dpLower)) {
    return null;
  }
  const activeOrigin = getActiveNetMirrorOrigin();
  const isSeries = card.mediaType === 'tv';
  return {
    id: `nm:${card.detailPath}`,
    topicUrl: `${activeOrigin}/watch/${card.detailPath}?dp=${encodeURIComponent(card.detailPath)}`,
    name: card.title,
    posterUrl: card.posterUrl,
    backgroundUrl: card.posterUrl,
    releaseYear: card.year,
    description: `Stream ${card.title}${card.year ? ` (${card.year})` : ''} via NetMirror Tamil.`,
    catalogSource: 'NetMirror · Tamil',
    qualityBadge: '1080p',
    audioBadge: 'TAMIL',
    isMultiAudio: false,
    hasTamilAudio: true,
    isSeries,
  };
}

export async function fetchNetMirrorTamilCatalog(
  options?: { maxPages?: number; skipCache?: boolean }
): Promise<MovieCatalogItem[]> {
  const maxPages = Math.max(1, Math.min(3, options?.maxPages ?? 2));
  const skipCache = Boolean(options?.skipCache);
  const cacheKey = `browse_tamil::p${maxPages}`;
  if (!skipCache) {
    const cached = readJsonRecordEntry<MovieCatalogItem[]>(NETMIRROR_CACHE_FILE, cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached;
  }

  let activeOrigin = await discoverActiveMirrorOrigin('netmirror', { timeoutMs: 3600 });
  const pageNumbers = Array.from({ length: maxPages }, (_, idx) => idx + 1);

  const loadCards = async (origin: string): Promise<NetMirrorCard[]> => {
    const htmlList = await Promise.all(
      pageNumbers.map(async (page) => {
        const pathPart =
          page === 1 ? '/browse/tamil-movies/' : `/browse/tamil-movies/?page=${page}`;
        return fetchNetMirrorHtmlAndLearn(origin, pathPart, 9000, skipCache).catch(() => '');
      })
    );
    const out: NetMirrorCard[] = [];
    const seenDp = new Set<string>();
    for (const html of htmlList) {
      if (!html) continue;
      for (const card of parseNetMirrorSearchCardsHtml(html)) {
        if (seenDp.has(card.detailPath)) continue;
        seenDp.add(card.detailPath);
        out.push(card);
      }
    }
    return out;
  };

  let pageCards = await loadCards(activeOrigin);
  if (pageCards.length === 0) {
    const rotated = await markMirrorUnhealthyAndRotate('netmirror', activeOrigin, {
      timeoutMs: 3600,
    });
    if (rotated && rotated !== activeOrigin) {
      activeOrigin = rotated;
      pageCards = await loadCards(activeOrigin);
    }
  }

  // Verify Tamil / Multi-Audio-containing-Tamil for catalog head; fall back to clean browse cards if aoneroom detail API blocks (403/429)
  let verifiedItems = await qualifyNetMirrorCardsToCatalog(pageCards, 20, skipCache);
  if (verifiedItems.length === 0 && pageCards.length > 0) {
    verifiedItems = pageCards
      .map(netMirrorBrowseCardToCatalogItem)
      .filter((item): item is MovieCatalogItem => item !== null)
      .slice(0, 30);
  }
  if (verifiedItems.length > 0) {
    writeJsonRecordEntry(NETMIRROR_CACHE_FILE, cacheKey, verifiedItems, 40);
  }
  return verifiedItems;
}

export async function searchNetMirrorTamilCatalog(
  query: string,
  options?: { maxResults?: number; skipCache?: boolean }
): Promise<MovieCatalogItem[]> {
  const skipCache = Boolean(options?.skipCache);
  const maxResults = options?.maxResults ?? 12;
  const cards = await fetchNetMirrorSearchCards(query, skipCache);
  if (cards.length === 0) return [];
  return qualifyNetMirrorCardsToCatalog(cards, maxResults, skipCache);
}

export async function fetchNetMirrorDownloadInfo(
  downloadInfoUrl: string,
  skipCache = false
): Promise<NetMirrorDownloadInfoParsed> {
  if (!isNetMirrorRelatedUrl(downloadInfoUrl)) {
    throw new Error('Blocked non-NetMirror download info URL.');
  }
  await discoverActiveMirrorOrigin('netmirror', { timeoutMs: 3400 });
  const normalizedUrl = normalizeNetMirrorOriginUrl(downloadInfoUrl);
  if (!(await assertSafeExternalUrlWithDns(normalizedUrl))) {
    throw new Error('Unsafe NetMirror download info host.');
  }

  const cleanUrl = new URL(normalizedUrl);
  cleanUrl.searchParams.delete('q');
  const cacheKey = `dlinfo::${cleanUrl.toString()}`;
  if (!skipCache) {
    const cached = readJsonRecordEntry<NetMirrorDownloadInfoParsed>(NETMIRROR_CACHE_FILE, cacheKey);
    if (cached && cached.qualities.length > 0) return cached;
  }

  let payload: unknown;
  try {
    payload = await stealthFetchJson<unknown>(cleanUrl.toString(), {
      timeoutMs: 8000,
      kind: 'json',
      referer: `${cleanUrl.origin}/`,
      maxRetries: 1,
      skipCache,
    });
  } catch (err) {
    const rotated = await markMirrorUnhealthyAndRotate('netmirror', cleanUrl.origin, {
      timeoutMs: 3600,
    });
    const retriedUrl = rewriteUrlToActiveMirror('netmirror', cleanUrl.toString());
    if (!rotated || retriedUrl === cleanUrl.toString()) {
      throw err;
    }
    payload = await stealthFetchJson<unknown>(retriedUrl, {
      timeoutMs: 8000,
      kind: 'json',
      referer: `${new URL(retriedUrl).origin}/`,
      maxRetries: 0,
      skipCache: true,
    });
  }
  const parsed = parseNetMirrorDownloadInfoJson(payload);
  if (parsed.qualities.length > 0) {
    writeJsonRecordEntry(NETMIRROR_CACHE_FILE, cacheKey, parsed, 80);
  }
  return parsed;
}

/**
 * Fetches playable NetMirror streams for a target movie or series episode.
 * Strictly enforces Tamil OR Multi-Audio containing Tamil, and ALWAYS defaults to Tamil while exposing all audio tracks.
 */
export async function fetchNetMirrorStreamsForTarget(options: {
  title: string;
  year?: string;
  mediaType: 'movie' | 'series';
  season?: number;
  episode?: number;
  detailPathHint?: string;
  skipCache?: boolean;
}): Promise<MovieStreamOption[]> {
  const skipCache = Boolean(options.skipCache);
  const typeNum: 1 | 2 = options.mediaType === 'series' ? 2 : 1;
  const se = options.mediaType === 'series' ? options.season || 1 : 0;
  const ep = options.mediaType === 'series' ? options.episode || 1 : 0;

  const resolveStreamsFromDetailPath = async (
    dp: string,
    prefetchedSubjectId?: string
  ): Promise<MovieStreamOption[]> => {
    try {
      const prefetchPromise = prefetchedSubjectId
        ? fetchNetMirrorDownloadInfo(
            buildNetMirrorDownloadInfoUrl(prefetchedSubjectId, dp, typeNum, se, ep),
            skipCache
          ).catch(() => null)
        : Promise.resolve(null);

      const [detail, prefetchedDlInfo] = await Promise.all([
        fetchNetMirrorDetail(dp, skipCache),
        prefetchPromise,
      ]);
      if (!detail) return [];

      if (options.mediaType === 'series' && detail.subjectType !== 2 && detail.seasons.length === 0) {
        return [];
      }

      const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
        subjectId: detail.subjectId,
        detailPath: detail.detailPath,
        title: detail.title,
        countryName: detail.countryName,
        genre: detail.genre,
      });
      if (!audio) return []; // Reject non-Tamil titles!

      const dlInfo =
        prefetchedDlInfo &&
        prefetchedSubjectId === audio.tamilTrack.subjectId &&
        dp === audio.tamilTrack.detailPath &&
        prefetchedDlInfo.qualities.length > 0
          ? prefetchedDlInfo
          : await fetchNetMirrorDownloadInfo(
              buildNetMirrorDownloadInfoUrl(
                audio.tamilTrack.subjectId,
                audio.tamilTrack.detailPath,
                typeNum,
                se,
                ep
              ),
              skipCache
            ).catch(() => ({
              qualities: [] as NetMirrorQualityEntry[],
              hasStream: false,
            }));
      if (dlInfo.qualities.length === 0) return [];

      const epTag =
        options.mediaType === 'series'
          ? ` S${String(se).padStart(2, '0')}E${String(ep).padStart(2, '0')}`
          : '';

      return dlInfo.qualities.map((q): MovieStreamOption => {
        const qualityBoost =
          q.qualityLabel === '1080p'
            ? 180
            : q.qualityLabel === '720p'
            ? 120
            : q.qualityLabel === '480p'
            ? 60
            : 20;
        const multiAudioNote = audio.isMultiAudio
          ? `Multi-Audio (${audio.audioLanguages.join(' / ')})`
          : 'Tamil';
        const audioOptions = buildNetMirrorMovieAudioOptions(
          audio.tracks,
          typeNum,
          se,
          ep,
          q.qualityLabel
        );
        const resolveUrlWithQuality = buildNetMirrorDownloadInfoUrl(
          audio.tamilTrack.subjectId,
          audio.tamilTrack.detailPath,
          typeNum,
          se,
          ep,
          q.qualityLabel
        );

        return {
          id: `nm_direct_${audio.tamilTrack.subjectId}_${se}_${ep}_${q.qualityLabel.toLowerCase()}`,
          title: `${detail.title}${epTag} (${q.qualityLabel}) [NetMirror ${multiAudioNote}]`,
          displayTitle: `${detail.title}${epTag} · ${q.qualityLabel} Direct (${audio.audioLabel})`,
          sourceAddon: 'NetMirror Direct',
          providerName: audio.isMultiAudio ? 'NetMirror · Multi-Audio' : 'NetMirror · Tamil HD',
          qualityLabel: q.qualityLabel,
          qualityRank: qualityLabelToRank(q.qualityLabel),
          audioLabel: audio.audioLabel,
          audioLanguages: audio.audioLanguages,
          audioTrackOptions: audioOptions,
          isTamilOrDual: true,
          isPureTamil: audio.isPureTamil,
          isMultiAudio: audio.isMultiAudio,
          sizeLabel: q.sizeLabel,
          seeders: 120,
          pendingResolveUrl: resolveUrlWithQuality,
          needsResolve: true,
          isGoogleDrive: false,
          isMultiHopAdLink: false,
          fallbackOpenUrl: `${getActiveNetMirrorOrigin()}/watch/${detail.detailPath}?dp=${encodeURIComponent(
            detail.detailPath
          )}`,
          filename: sanitizeMovieDownloadFilename(
            `${detail.title}${epTag}.${q.qualityLabel}.Tamil.mp4`
          ),
          referer: NETMIRROR_CDN_REFERER,
          sourcesTrackers: [],
          // Strictly positioned RIGHT AFTER 1TamilMV direct (>=6100) and ABOVE Moviesda/isaiDub fallback (<=5650)
          fastPlayScore: 5800 + qualityBoost,
        };
      });
    } catch {
      return [];
    }
  };

  // Fast path: when a direct NetMirror detailPath hint is already known, skip the search roundtrip entirely.
  if (options.detailPathHint) {
    const hintedStreams = await resolveStreamsFromDetailPath(options.detailPathHint);
    if (hintedStreams.length > 0) return hintedStreams;
  }

  let candidateCards: Array<{ detailPath: string; subjectId?: string }> = [];
  if (options.title.trim().length >= 2) {
    const searchCards = await fetchNetMirrorSearchCards(options.title, skipCache).catch(() => []);
    const scored = searchCards
      .map((card) => ({
        card,
        score: scoreNetMirrorSearchMatch(options.title, options.year, options.mediaType, card),
      }))
      .filter((x) => x.score >= 520)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    candidateCards = scored
      .map((entry) => ({
        detailPath: entry.card.detailPath,
        subjectId: entry.card.subjectId,
      }))
      .filter((c) => c.detailPath && c.detailPath !== options.detailPathHint);
  }

  if (candidateCards.length === 0) return [];

  // Inspect top candidate details + prefetched download-info concurrently in parallel.
  const settled = await Promise.all(
    candidateCards.map((c, idx) =>
      resolveStreamsFromDetailPath(c.detailPath, idx === 0 ? c.subjectId : undefined)
    )
  );
  for (const list of settled) {
    if (list.length > 0) return list;
  }

  return [];
}

/**
 * Fetches full season/episode listing from NetMirror for Tamil or Multi-Audio-containing-Tamil web series.
 */
export async function fetchNetMirrorSeriesEpisodes(options: {
  seriesId: string;
  title?: string;
  year?: string;
  detailPathHint?: string;
  requestedQuality?: string;
  skipCache?: boolean;
}): Promise<SeriesEpisodesResponse | null> {
  const skipCache = Boolean(options.skipCache);
  let targetDp =
    options.detailPathHint ||
    (options.seriesId.startsWith('nm:') ? options.seriesId.slice(3).trim() : '');

  if (!targetDp && options.title && options.title.trim().length >= 2) {
    const cards = await fetchNetMirrorSearchCards(options.title, skipCache).catch(() => []);
    const ranked = cards
      .map((card) => ({
        card,
        score: scoreNetMirrorSearchMatch(options.title!, options.year, 'series', card),
      }))
      .filter((x) => x.score >= 520)
      .sort((a, b) => b.score - a.score);
    for (const r of ranked.slice(0, 3)) {
      const detail = await fetchNetMirrorDetail(r.card.detailPath, skipCache).catch(() => null);
      if (!detail || detail.seasons.length === 0) continue;
      const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
        subjectId: detail.subjectId,
        detailPath: detail.detailPath,
        title: detail.title,
        countryName: detail.countryName,
        genre: detail.genre,
      });
      if (audio) {
        targetDp = detail.detailPath;
        break;
      }
    }
  }

  if (!targetDp) return null;
  const detail = await fetchNetMirrorDetail(targetDp, skipCache);
  if (!detail || detail.seasons.length === 0) return null;

  const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
    subjectId: detail.subjectId,
    detailPath: detail.detailPath,
    title: detail.title,
    countryName: detail.countryName,
    genre: detail.genre,
  });
  if (!audio) return null;

  const reqQ = (options.requestedQuality || '1080p').trim();
  const availResSet = new Set<string>();
  for (const s of detail.seasons) {
    for (const r of s.resolutions) {
      if (r.resolution > 0) availResSet.add(qualityNumToLabel(r.resolution));
    }
  }
  const availableQualities =
    availResSet.size > 0
      ? Array.from(availResSet).sort((a, b) => qualityLabelToRank(b) - qualityLabelToRank(a))
      : ['1080p', '720p', '480p'];

  const selectedQuality =
    availableQualities.find((q) => q.toLowerCase() === reqQ.toLowerCase()) ||
    availableQualities[0] ||
    '1080p';

  const episodes: SeriesEpisodeOption[] = [];
  const seasons = detail.seasons
    .map((s) => s.se)
    .filter((se) => se > 0)
    .sort((a, b) => a - b);

  for (const s of detail.seasons.sort((a, b) => a.se - b.se)) {
    const epCount = Math.max(0, Math.min(200, s.maxEp || 0));
    for (let ep = 1; ep <= epCount; ep++) {
      const epPad = `S${String(s.se).padStart(2, '0')}E${String(ep).padStart(2, '0')}`;
      const resolveUrl = buildNetMirrorDownloadInfoUrl(
        audio.tamilTrack.subjectId,
        audio.tamilTrack.detailPath,
        2,
        s.se,
        ep,
        selectedQuality
      );
      const audioOptions = buildNetMirrorMovieAudioOptions(
        audio.tracks,
        2,
        s.se,
        ep,
        selectedQuality
      );
      const filename = sanitizeMovieDownloadFilename(
        `${detail.title}.${epPad}.${selectedQuality}.Tamil.mp4`
      );
      const stream: MovieStreamOption = {
        id: `nm_ep_${audio.tamilTrack.subjectId}_s${s.se}_e${ep}_${selectedQuality.toLowerCase()}`,
        title: `${detail.title} ${epPad} (${selectedQuality})`,
        displayTitle: `Episode ${ep} · ${detail.title} (${selectedQuality} · ${audio.audioLabel})`,
        sourceAddon: 'NetMirror Direct',
        providerName: audio.isMultiAudio ? 'NetMirror · Multi-Audio' : 'NetMirror · Tamil Series',
        qualityLabel: selectedQuality,
        qualityRank: qualityLabelToRank(selectedQuality),
        audioLabel: audio.audioLabel,
        audioLanguages: audio.audioLanguages,
        audioTrackOptions: audioOptions,
        isTamilOrDual: true,
        isPureTamil: audio.isPureTamil,
        isMultiAudio: audio.isMultiAudio,
        seeders: 120,
        pendingResolveUrl: resolveUrl,
        needsResolve: true,
        isGoogleDrive: false,
        isMultiHopAdLink: false,
        fallbackOpenUrl: `${getActiveNetMirrorOrigin()}/watch/${detail.detailPath}?dp=${encodeURIComponent(
          detail.detailPath
        )}`,
        filename,
        referer: NETMIRROR_CDN_REFERER,
        sourcesTrackers: [],
        fastPlayScore: 5900,
        isFastRecommended: true,
      };
      episodes.push({
        id: `nm_${detail.subjectId}_s${s.se}_e${ep}`,
        season: s.se,
        episode: ep,
        label: `Episode ${ep}`,
        episodeTitle: undefined,
        thumbnailUrl: detail.posterUrl,
        qualityLabel: selectedQuality,
        audioLabel: audio.audioLabel,
        audioLanguages: audio.audioLanguages,
        infoHash: '',
        filename,
        resolveOnPlay: false,
        stream,
      });
    }
  }

  return {
    seriesId: options.seriesId,
    selectedQuality,
    preferredQuality: reqQ,
    usedFallbackQuality: selectedQuality.toLowerCase() !== reqQ.toLowerCase(),
    fallbackMessage:
      selectedQuality.toLowerCase() !== reqQ.toLowerCase()
        ? `Using ${selectedQuality} from NetMirror`
        : undefined,
    availableQualities,
    seasons,
    episodes,
  };
}

/**
 * Resolves a NetMirror /api/download-info URL into a fresh CDN MP4 stream with the required Referer header registered server-side.
 */
export async function resolveNetMirrorDownloadUrl(
  downloadInfoUrl: string,
  options?: {
    preferredQuality?: string;
    referer?: string;
    timeoutMs?: number;
  }
): Promise<MultiHopResolveResult> {
  if (!isNetMirrorRelatedUrl(downloadInfoUrl)) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [],
      error: 'Unsupported NetMirror URL host.',
    };
  }

  try {
    const parsedUrl = new URL(normalizeNetMirrorOriginUrl(downloadInfoUrl));
    const qualityHint =
      options?.preferredQuality || parsedUrl.searchParams.get('q') || undefined;
    const dp = (parsedUrl.searchParams.get('dp') || '').trim();
    const curSubId = (parsedUrl.searchParams.get('subjectId') || '').trim();
    const typeNum: 1 | 2 = parsedUrl.searchParams.get('type') === '2' ? 2 : 1;
    const se = Number(parsedUrl.searchParams.get('se') || 0);
    const ep = Number(parsedUrl.searchParams.get('ep') || 0);

    let dlInfo = await fetchNetMirrorDownloadInfo(parsedUrl.toString(), true);

    // Self-healing fallback 1: if this subjectId returned empty qualities, probe alternate Tamil/root tracks from detail API
    if (dlInfo.qualities.length === 0 && dp) {
      const detail = await fetchNetMirrorDetail(dp, true).catch(() => null);
      if (detail) {
        const audio = extractQualifiedNetMirrorAudioTracks(detail.dubs, {
          subjectId: detail.subjectId,
          detailPath: detail.detailPath,
          title: detail.title,
          countryName: detail.countryName,
          genre: detail.genre,
        });
        const altPairs: Array<{ sid: string; dp: string }> = [];
        if (audio) {
          altPairs.push({ sid: audio.tamilTrack.subjectId, dp: audio.tamilTrack.detailPath });
          for (const t of audio.tracks) {
            altPairs.push({ sid: t.subjectId, dp: t.detailPath });
          }
        }
        altPairs.push({ sid: detail.subjectId, dp: detail.detailPath });
        const tried = new Set<string>([curSubId]);
        for (const pair of altPairs) {
          if (!pair.sid || tried.has(pair.sid)) continue;
          tried.add(pair.sid);
          const altUrl = buildNetMirrorDownloadInfoUrl(pair.sid, pair.dp, typeNum, se, ep);
          const altInfo = await fetchNetMirrorDownloadInfo(altUrl, true).catch(() => null);
          if (altInfo && altInfo.qualities.length > 0) {
            dlInfo = altInfo;
            break;
          }
        }
      }
    }

    // Self-healing fallback 2: if NetMirror rotated the cached detailPath slug/subjectId, re-search by derived title
    if (dlInfo.qualities.length === 0 && dp) {
      const derivedTitle = dp
        .replace(/-[a-z0-9]{8,}$/i, '')
        .replace(/-(?:tamil|dub|hindi|telugu|malayalam|kannada|english)+$/gi, '')
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (derivedTitle.length >= 2) {
        const refreshed = await fetchNetMirrorStreamsForTarget({
          title: derivedTitle,
          mediaType: typeNum === 2 ? 'series' : 'movie',
          season: typeNum === 2 ? Math.max(1, se) : undefined,
          episode: typeNum === 2 ? Math.max(1, ep) : undefined,
          skipCache: true,
        }).catch(() => [] as MovieStreamOption[]);
        const normHint = (qualityHint || '').trim().toLowerCase();
        const picked =
          (normHint ? refreshed.find((s) => s.qualityLabel.toLowerCase() === normHint) : undefined) ||
          refreshed.find((s) => s.qualityLabel === '1080p') ||
          refreshed[0];
        if (picked?.pendingResolveUrl) {
          const retriedInfo = await fetchNetMirrorDownloadInfo(picked.pendingResolveUrl, true).catch(() => null);
          if (retriedInfo && retriedInfo.qualities.length > 0) {
            dlInfo = retriedInfo;
          }
        }
      }
    }

    if (dlInfo.qualities.length === 0) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops: [downloadInfoUrl],
        error: 'NetMirror returned no playable video streams for this audio track.',
      };
    }

    const normalizedHint = (qualityHint || '').trim().toLowerCase();
    const chosen =
      (normalizedHint
        ? dlInfo.qualities.find((q) => q.qualityLabel.toLowerCase() === normalizedHint)
        : undefined) ||
      dlInfo.qualities.find((q) => q.qualityLabel === '1080p') ||
      dlInfo.qualities[0];

    if (!chosen || !(await assertSafeExternalUrlWithDns(chosen.url))) {
      return {
        ok: false,
        usedGDrive: false,
        needsRemux: false,
        hops: [downloadInfoUrl],
        error: 'Blocked unsafe or missing CDN stream URL from NetMirror.',
      };
    }

    const dpSlug = (parsedUrl.searchParams.get('dp') || 'netmirror-movie')
      .replace(/-[a-z0-9]{8,}$/i, '')
      .replace(/[^a-z0-9_-]+/gi, '.')
      .replace(/^\.+|\.+$/g, '');
    const epSuffix =
      se > 0 && ep > 0
        ? `.S${String(se).padStart(2, '0')}E${String(ep).padStart(2, '0')}`
        : '';
    const filename = sanitizeMovieDownloadFilename(
      `${dpSlug}${epSuffix}.${chosen.qualityLabel}.mp4`
    );

    const ua = pickBrowserProfile('bcdnxw.hakunaymatata.com').userAgent;
    const session = registerDirectStreamSession({
      finalUrl: chosen.url,
      referer: NETMIRROR_CDN_REFERER,
      userAgent: ua,
      filename,
      contentType: 'video/mp4',
      contentLength: chosen.sizeBytes > 0 ? chosen.sizeBytes : undefined,
      needsRemux: false,
    });

    return {
      ok: true,
      finalUrl: chosen.url,
      streamUrl: `/api/movies/direct-stream/${session.token}`,
      token: session.token,
      filename,
      sizeLabel: chosen.sizeLabel,
      contentType: 'video/mp4',
      contentLength: chosen.sizeBytes > 0 ? chosen.sizeBytes : undefined,
      usedGDrive: false,
      needsRemux: false,
      hops: [downloadInfoUrl, chosen.url],
    };
  } catch (err) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [downloadInfoUrl],
      error: err instanceof Error ? err.message : 'Failed to resolve NetMirror stream.',
    };
  }
}
