import type { Request, Response } from 'express';
import { Innertube, ClientType } from 'youtubei.js';
import type { MovieTrailerItem } from './moviesTypes.ts';
import { readJsonRecordEntry, writeJsonRecordEntry } from '../utils/jsonStore.ts';

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const YOUTUBE_DATA_API_BASE = 'https://www.googleapis.com/youtube/v3';
const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const TRAILERS_JSON_FILE = 'movies-trailers.json';

const inFlightRequests = new Map<string, Promise<MovieTrailerItem[]>>();

let innertubePromise: Promise<Innertube> | null = null;

function getInnertube(): Promise<Innertube> {
  if (!innertubePromise) {
    innertubePromise = Innertube.create({
      client_type: ClientType.WEB,
      retrieve_player: false,
    }).catch((err) => {
      innertubePromise = null;
      throw err;
    });
  }
  return innertubePromise;
}

function getTmdbApiKey(): string {
  return (process.env.TMDB_API_KEY || '').trim();
}

function getYouTubeApiKey(): string {
  return (process.env.YOUTUBE_API_KEY || '').trim();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

export function cleanMovieTitleForTrailer(raw: string): string {
  if (!raw) return '';
  let cleaned = raw;
  const hadReleaseNoise =
    /[\[\(\{].*[\]\)\}]|\b(?:1080p|720p|480p|2160p|4k|uhd|web-?dl|webrip|hdrip|bluray|blu-ray|hevc|x264|x265|esubs?|msubs?|multi\s*audio|dual\s*audio|\d+(?:\.\d+)?\s*(?:gb|mb))\b/i.test(
      raw
    );

  // Strip balanced bracketed/parenthesized metadata iteratively (handles nested brackets)
  for (let i = 0; i < 4; i++) {
    const next = cleaned.replace(/[\[\(\{][^\]\)\(\[\{\}]*[\]\)\}]/g, ' ');
    if (next === cleaned) break;
    cleaned = next;
  }
  // Strip any trailing unclosed bracket/paren from truncated release titles
  cleaned = cleaned.replace(/[\[\(\{].*$/g, ' ');

  // Remove resolution, codec, source, audio, size, and episode pack tags
  cleaned = cleaned.replace(
    /\b(?:1080p|720p|480p|360p|2160p|4k|uhd|fhd|hd|hq|hevc|x264|x265|h\.?264|h\.?265|avc|10bit|8bit|imax)\b/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /\b(?:(?:true|org|original)\s+)?(?:web-?dl|webrip|hdrip|bluray|blu-ray|brrip|bdrip|dvdrip|dvdscr|predvd|camrip|hdcam|hdtv|remux)\b/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /\b(?:ddp?5\.1|dd5\.1|ac3|eac3|aac|atmos|dts(?:-hd)?|mp3|flac|truehd|\d+(?:\.\d+)?\s*(?:gb|mb|kbps))\b/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /\b(?:esubs?|msubs?|multi\s*audio|dual\s*audio|clean\s*audio|tamil\s*dubbed|telugu\s*dubbed|hindi\s*dubbed|all\s*episodes?)\b/gi,
    ' '
  );
  cleaned = cleaned.replace(
    /\b(?:uncut|extended\s*cut|extended|proper|repack|director'?s\s*cut|theatrical)\b/gi,
    ' '
  );
  // Strip standalone release-tag language words at end or after separators
  cleaned = cleaned.replace(/\s+[-–—]\s+(?:tamil|telugu|hindi|malayalam|kannada|english)\b.*$/gi, ' ');
  cleaned = cleaned.replace(/\b(?:season\s*\d+|s\d{1,2}\s*(?:ep?\s*\d+(?:-\d+)?)?|ep\s*\d+(?:-\d+)?)\b/gi, ' ');

  // Replace standalone dashes/underscores while keeping intra-word hyphens (e.g., Spider-Man)
  cleaned = cleaned.replace(/[_\–—]+/g, ' ');
  cleaned = cleaned.replace(/\s+-\s+/g, ' ');
  cleaned = cleaned.replace(/^[\s\-:]+|[\s\-:]+$/g, '');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  if (hadReleaseNoise) {
    cleaned = cleaned
      .replace(/\s+(?:tamil|telugu|hindi|malayalam|kannada|english)(?:\s+(?:orig(?:inal)?|audio|dubbed))?$/i, '')
      .trim();
  }

  return cleaned;
}

export function classifyTrailerType(title: string): 'Trailer' | 'Teaser' | 'Glimpse' | 'Clip' | 'Promo' {
  const lower = title.toLowerCase();
  if (lower.includes('glimpse')) return 'Glimpse';
  if (lower.includes('teaser')) return 'Teaser';
  if (lower.includes('promo')) return 'Promo';
  if (lower.includes('clip') || lower.includes('scene')) return 'Clip';
  return 'Trailer';
}

function parseDurationSeconds(durText?: string): number | null {
  if (!durText) return null;
  const parts = durText.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function normalizeAlphaNum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const NON_TRAILER_TITLE_REGEX =
  /\b(?:review|reviews|reaction|reacts|reacted|breakdown|explained|decoding|decoded|hidden\s+details|easter\s+eggs?|analysis|critique|verdict|rating|fdfs|first\s+day\s+first\s+show|public\s+(?:response|talk|opinion|review)|theatre\s+(?:response|reaction)|audience\s+(?:response|reaction)|fans?\s+(?:reaction|celebration)|celebrity\s+review|blue\s*sattai|tamil\s*talkies|it'?s\s*prashanth|filmi\s*craft|roast|troll|meme|spoof|parody|making\s+(?:video|of)|behind\s+the\s+scenes|\bbts\b|shoot(?:ing)?\s+spot|deleted\s+scene|backstory|title\s+card|interview|press\s+meet|pre[\s-]*release|success\s+meet|audio\s+launch|trailer\s+launch|teaser\s+launch|jukebox|full\s+song|video\s+song|lyric(?:al)?\s*(?:video)?|\bbgm\b|\bost\b|mashup|whatsapp\s+status|\bstatus\b|fan[\s-]*made|concept\s+(?:trailer|teaser)|fake\s+trailer|ai\s+(?:trailer|teaser)|full\s+movie|climax\s+scene|comedy\s+scene|box\s+office|collection|leaked|gossip)\b|#shorts\b/i;

const NON_TRAILER_CHANNEL_REGEX =
  /\b(?:reviews?|talkies|troll|roast|reactions?|blue\s*sattai|filmi\s*craft|tried\s*&?\s*refused|pj\s*explained|bnftv|comicverse|film\s*companion|public\s*review)\b/i;

const REQUIRED_PROMO_KEYWORD_REGEX =
  /\b(?:official\s+trailer|theatrical\s+trailer|trailer|official\s+teaser|teaser|glimpse|first\s+look|sneak\s+peek|promo)\b/i;

const OFFICIAL_CHANNEL_BOOST_REGEX =
  /\b(?:official|netflix|prime\s*video|amazon\s*prime|hotstar|disney|sony|t-series|sun\s*tv|sun\s*nxt|sun\s*pictures|zee|red\s*giant|lyca|think\s*music|saregama|aditya\s*music|mythri|hombale|yrf|dharma|marvel|warner|universal|paramount|20th\s*century|lionsgate|a24|studio\s*green|rajkamal|ags|wunderbar|zee5|aha|sonyliv|geetha\s*arts|sri\s*thenandal)\b/i;

const OTHER_LANGUAGE_DUB_REGEX =
  /\b(?:telugu|hindi|malayalam|kannada|marathi|bengali|punjabi|bhojpuri|gujarati|odia|oriya|assamese|spanish|español|french|français|german|deutsch|japanese|korean|russian|arabic|portuguese|italian|indonesian|thai|vietnamese|turkish)\b/i;

const TAMIL_SIGNAL_REGEX =
  /\btamil\b|[\u0B80-\u0BFF]|\b(?:sun\s*pictures|sun\s*tv|sun\s*nxt|studio\s*green|lyca\s*productions|red\s*giant|rajkamal|think\s*music|sony\s*music\s*south|saregama\s*tamil|t-series\s*tamil|wunderbar|ags\s*entertainment|sri\s*thenandal|7\s*screen|seven\s*screen|sathya\s*jyothi|prince\s*pictures|ahimsa|vel\s*films|dream\s*warrior|madras\s*talkies|stone\s*bench|2d\s*entertainment|ayngaran)\b/i;

const MAX_TRAILER_DURATION_SEC = 260;
const MIN_TRAILER_DURATION_SEC = 20;

export function isTamilPreferredTrailer(videoTitle: string, channelName?: string): boolean {
  const combined = `${videoTitle || ''} ${channelName || ''}`;
  if (TAMIL_SIGNAL_REGEX.test(combined)) return true;
  return false;
}

export function isStrictTrailerCandidate(opts: {
  videoTitle: string;
  cleanMovieTitle: string;
  channelName?: string;
  durationSec?: number | null;
  requireTamilOnly?: boolean;
}): boolean {
  const { videoTitle, cleanMovieTitle, channelName, durationSec, requireTamilOnly } = opts;
  const trimmedTitle = (videoTitle || '').trim();
  if (!trimmedTitle) return false;

  if (
    typeof durationSec === 'number' &&
    (durationSec < MIN_TRAILER_DURATION_SEC || durationSec > MAX_TRAILER_DURATION_SEC)
  ) {
    return false;
  }

  // Must explicitly advertise trailer / teaser / glimpse / first look / sneak peek / promo
  if (!REQUIRED_PROMO_KEYWORD_REGEX.test(trimmedTitle)) {
    return false;
  }

  // Reject review / reaction / roast / talkies channels regardless of video title clickbait
  if (channelName && NON_TRAILER_CHANNEL_REGEX.test(channelName)) {
    return false;
  }

  // Strip the movie's own title before checking blocklists so real movie titles
  // like "The Interview" or "Hindi Medium" aren't falsely blocked
  const cleanLower = cleanMovieTitle.toLowerCase().trim();
  const escapedClean = cleanLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const titleRemainder = cleanLower
    ? trimmedTitle.toLowerCase().replace(new RegExp(escapedClean, 'gi'), ' ')
    : trimmedTitle.toLowerCase();

  if (NON_TRAILER_TITLE_REGEX.test(titleRemainder)) {
    return false;
  }

  // When Tamil-only mode is active, strictly reject other Indian & foreign dubbed trailers
  // (e.g. Hindi / Telugu / Malayalam / Kannada) unless explicitly tagged Tamil as well
  if (requireTamilOnly) {
    const hasExplicitTamilInTitle = /\btamil\b|[\u0B80-\u0BFF]/i.test(titleRemainder);
    if (!hasExplicitTamilInTitle && OTHER_LANGUAGE_DUB_REGEX.test(titleRemainder)) {
      return false;
    }
    if (!hasExplicitTamilInTitle && channelName && OTHER_LANGUAGE_DUB_REGEX.test(channelName)) {
      return false;
    }
  }

  // Must have at least partial overlap with the movie title when title has >= 2 chars
  const cleanAlpha = normalizeAlphaNum(cleanMovieTitle);
  const videoAlpha = normalizeAlphaNum(trimmedTitle);
  if (cleanAlpha.length >= 2) {
    const tokens = cleanLower.split(/\s+/).filter((w) => w.length >= 2);
    const hasAlphaMatch = videoAlpha.includes(cleanAlpha);
    const hasTokenMatch = tokens.some((tok) => trimmedTitle.toLowerCase().includes(tok));
    if (!hasAlphaMatch && !hasTokenMatch) {
      return false;
    }
  }

  return true;
}

function scoreTrailerCandidate(
  title: string,
  cleanMovieTitle: string,
  isTamilQuery: boolean,
  year?: string,
  channelName?: string,
  isVerifiedChannel?: boolean
): number {
  const lower = title.toLowerCase();
  let score = 0;

  if (lower.includes('official trailer') || lower.includes('theatrical trailer')) score += 48;
  else if (lower.includes('trailer')) score += 34;
  else if (lower.includes('official teaser') || lower.includes('teaser')) score += 22;
  else if (lower.includes('glimpse') || lower.includes('first look') || lower.includes('sneak peek'))
    score += 16;
  else if (lower.includes('promo')) score += 10;

  const cleanLower = cleanMovieTitle.toLowerCase().trim();
  const cleanAlpha = normalizeAlphaNum(cleanMovieTitle);
  const titleAlpha = normalizeAlphaNum(title);

  if (cleanLower.length >= 2 && lower.includes(cleanLower)) {
    score += 30;
  } else if (cleanAlpha.length >= 2 && titleAlpha.includes(cleanAlpha)) {
    score += 24;
  }

  const tokens = cleanLower.split(/\s+/).filter((w) => w.length >= 2);
  let matchedTokens = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) {
      score += 12;
      matchedTokens += 1;
    }
  }
  if (tokens.length > 0 && matchedTokens === tokens.length) {
    score += 14;
  }

  if (year && /^\d{4}$/.test(year) && lower.includes(year)) {
    score += 6;
  }

  if (isTamilQuery) {
    if (lower.includes('tamil')) score += 28;
    if (channelName && TAMIL_SIGNAL_REGEX.test(channelName)) score += 22;
  }

  if (isVerifiedChannel) {
    score += 16;
  }
  if (channelName && OFFICIAL_CHANNEL_BOOST_REGEX.test(channelName)) {
    score += 18;
  }

  return score;
}

interface TaggedTrailerCandidate {
  item: MovieTrailerItem;
  isTamilTagged: boolean;
}

function buildTrailerItem(
  ytId: string,
  title: string,
  duration?: string,
  explicitType?: 'Trailer' | 'Teaser' | 'Glimpse' | 'Clip' | 'Promo'
): MovieTrailerItem | null {
  const safeId = ytId.trim();
  if (!YOUTUBE_ID_REGEX.test(safeId)) return null;
  const cleanTitle = decodeHtmlEntities(title.trim());
  const type = explicitType || classifyTrailerType(cleanTitle);
  return {
    id: safeId,
    ytId: safeId,
    title: cleanTitle,
    thumbnailUrl: `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`,
    duration,
    type,
    embedUrl: `https://www.youtube.com/embed/${safeId}?autoplay=1&mute=1&rel=0&modestbranding=1&playsinline=1&fs=1&enablejsapi=1`,
    watchUrl: `https://www.youtube.com/watch?v=${safeId}`,
    quality: '1080p HD',
  };
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tier 1: Official TMDB API v3 (used when TMDB_API_KEY is configured in environment).
 * Zero YouTube scraping, returns official studio YouTube keys directly.
 */
async function fetchTmdbTrailers(opts: {
  cleanTitle: string;
  year?: string;
  imdbId?: string;
  isSeries: boolean;
  hasTamilAudio?: boolean;
}): Promise<TaggedTrailerCandidate[]> {
  const apiKey = getTmdbApiKey();
  if (!apiKey) return [];

  try {
    let mediaType: 'movie' | 'tv' = opts.isSeries ? 'tv' : 'movie';
    let tmdbId: number | null = null;
    let resolvedTitle = opts.cleanTitle;

    if (opts.imdbId && opts.imdbId.startsWith('tt')) {
      const findPayload = await fetchJsonWithTimeout<{
        movie_results?: Array<{ id: number; title?: string }>;
        tv_results?: Array<{ id: number; name?: string }>;
      }>(
        `${TMDB_API_BASE}/find/${encodeURIComponent(opts.imdbId)}?api_key=${encodeURIComponent(apiKey)}&external_source=imdb_id`
      );
      if (opts.isSeries && findPayload?.tv_results?.[0]?.id) {
        mediaType = 'tv';
        tmdbId = findPayload.tv_results[0].id;
        resolvedTitle = findPayload.tv_results[0].name || resolvedTitle;
      } else if (findPayload?.movie_results?.[0]?.id) {
        mediaType = 'movie';
        tmdbId = findPayload.movie_results[0].id;
        resolvedTitle = findPayload.movie_results[0].title || resolvedTitle;
      } else if (findPayload?.tv_results?.[0]?.id) {
        mediaType = 'tv';
        tmdbId = findPayload.tv_results[0].id;
        resolvedTitle = findPayload.tv_results[0].name || resolvedTitle;
      }
    }

    if (!tmdbId && opts.cleanTitle) {
      const yearParam =
        opts.year && /^\d{4}$/.test(opts.year)
          ? mediaType === 'tv'
            ? `&first_air_date_year=${opts.year}`
            : `&year=${opts.year}`
          : '';
      const searchUrl = `${TMDB_API_BASE}/search/${mediaType}?api_key=${encodeURIComponent(
        apiKey
      )}&query=${encodeURIComponent(opts.cleanTitle)}&include_adult=false${yearParam}`;
      const searchPayload = await fetchJsonWithTimeout<{
        results?: Array<{ id: number; title?: string; name?: string }>;
      }>(searchUrl);

      let results = searchPayload?.results || [];
      if (results.length === 0 && yearParam) {
        const retryUrl = `${TMDB_API_BASE}/search/${mediaType}?api_key=${encodeURIComponent(
          apiKey
        )}&query=${encodeURIComponent(opts.cleanTitle)}&include_adult=false`;
        const retryPayload = await fetchJsonWithTimeout<{
          results?: Array<{ id: number; title?: string; name?: string }>;
        }>(retryUrl);
        results = retryPayload?.results || [];
      }

      if (results[0]?.id) {
        tmdbId = results[0].id;
        resolvedTitle = results[0].title || results[0].name || resolvedTitle;
      }
    }

    if (!tmdbId) return [];

    const langFilter = opts.hasTamilAudio !== false ? 'ta,en,null' : 'en,ta,null';
    const videosPayload = await fetchJsonWithTimeout<{
      results?: Array<{
        key?: string;
        name?: string;
        site?: string;
        type?: string;
        official?: boolean;
        iso_639_1?: string;
      }>;
    }>(
      `${TMDB_API_BASE}/${mediaType}/${tmdbId}/videos?api_key=${encodeURIComponent(apiKey)}&include_video_language=${langFilter}`
    );

    const videos = (videosPayload?.results || []).filter((v) => {
      if (v.site !== 'YouTube' || !v.key || !YOUTUBE_ID_REGEX.test(v.key)) return false;
      if (!['Trailer', 'Teaser'].includes(v.type || 'Trailer')) return false;
      if (opts.hasTamilAudio !== false && v.iso_639_1 && v.iso_639_1 !== 'ta' && v.iso_639_1 !== 'en') {
        return false;
      }
      if (opts.hasTamilAudio !== false && v.name && OTHER_LANGUAGE_DUB_REGEX.test(v.name) && !/\btamil\b/i.test(v.name)) {
        return false;
      }
      return true;
    });

    videos.sort((a, b) => {
      if (opts.hasTamilAudio !== false) {
        const aTa = a.iso_639_1 === 'ta' || /\btamil\b/i.test(a.name || '') ? 1 : 0;
        const bTa = b.iso_639_1 === 'ta' || /\btamil\b/i.test(b.name || '') ? 1 : 0;
        if (bTa !== aTa) return bTa - aTa;
      }
      const offDiff = (b.official ? 1 : 0) - (a.official ? 1 : 0);
      if (offDiff !== 0) return offDiff;
      const typeScore = (t?: string) => (t === 'Trailer' ? 3 : t === 'Teaser' ? 2 : 1);
      return typeScore(b.type) - typeScore(a.type);
    });

    const out: TaggedTrailerCandidate[] = [];
    const seen = new Set<string>();
    for (const v of videos.slice(0, 6)) {
      const key = v.key!.trim();
      if (seen.has(key)) continue;
      seen.add(key);
      const explicitType = classifyTrailerType(v.type || v.name || 'Trailer');
      const title = v.name ? `${resolvedTitle} — ${v.name}` : `${resolvedTitle} Official ${explicitType}`;
      const item = buildTrailerItem(key, title, undefined, explicitType);
      if (item) {
        const isTa =
          v.iso_639_1 === 'ta' || isTamilPreferredTrailer(title);
        out.push({ item, isTamilTagged: isTa });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Resolve IMDb ID via Cinemeta catalog search when movie item doesn't already carry an IMDb ID.
 */
async function resolveImdbIdFromCinemeta(
  cleanTitle: string,
  isSeries: boolean,
  year?: string
): Promise<string | null> {
  if (!cleanTitle || cleanTitle.length < 2) return null;
  const type = isSeries ? 'series' : 'movie';
  const payload = await fetchJsonWithTimeout<{
    metas?: Array<{ id?: string; imdb_id?: string; name?: string; releaseInfo?: string; year?: string }>;
  }>(`${CINEMETA_BASE}/catalog/${type}/top/search=${encodeURIComponent(cleanTitle)}.json`, 4500);

  const metas = payload?.metas;
  if (!Array.isArray(metas) || metas.length === 0) return null;

  const targetAlpha = normalizeAlphaNum(cleanTitle);
  let bestId: string | null = null;
  let bestScore = -1;

  for (const m of metas.slice(0, 8)) {
    const imdb = (m.imdb_id || m.id || '').trim();
    if (!imdb.startsWith('tt')) continue;
    const candidateName = (m.name || '').trim();
    const candAlpha = normalizeAlphaNum(candidateName);
    if (!candAlpha) continue;

    let score = 0;
    if (candAlpha === targetAlpha) score += 50;
    else if (candAlpha.includes(targetAlpha) || targetAlpha.includes(candAlpha)) score += 25;
    else continue;

    const releaseText = `${m.releaseInfo || ''} ${m.year || ''}`;
    if (year && /^\d{4}$/.test(year)) {
      if (releaseText.includes(year)) score += 20;
      else if (/\d{4}/.test(releaseText)) score -= 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = imdb;
    }
  }

  return bestScore >= 25 ? bestId : null;
}

/**
 * Tier 2: Official Cinemeta curated trailer metadata (zero API key required).
 */
async function fetchCinemetaTrailers(
  imdbId: string | undefined,
  isSeries: boolean,
  movieTitle: string,
  year?: string
): Promise<TaggedTrailerCandidate[]> {
  try {
    let targetImdb = imdbId && imdbId.startsWith('tt') ? imdbId : null;
    if (!targetImdb && movieTitle) {
      targetImdb = await resolveImdbIdFromCinemeta(movieTitle, isSeries, year);
    }
    if (!targetImdb) return [];

    const type = isSeries ? 'series' : 'movie';
    const payload = await fetchJsonWithTimeout<{
      meta?: {
        name?: string;
        language?: string;
        country?: string;
        trailers?: Array<{ source?: string; type?: string }>;
        trailerStreams?: Array<{ title?: string; ytId?: string }>;
      };
    }>(`${CINEMETA_BASE}/meta/${type}/${encodeURIComponent(targetImdb)}.json`, 5500);

    if (!payload?.meta) return [];
    const baseName = payload.meta.name || movieTitle;
    const isTamilOriginalMeta = /\btamil\b/i.test(payload.meta.language || '');

    const out: TaggedTrailerCandidate[] = [];
    const seen = new Set<string>();

    if (Array.isArray(payload.meta.trailerStreams)) {
      payload.meta.trailerStreams.forEach((t, idx) => {
        if (t.ytId && !seen.has(t.ytId)) {
          const rawLabel = (t.title || '').trim();
          const formattedTitle =
            !rawLabel || rawLabel.toLowerCase() === baseName.toLowerCase()
              ? `${baseName} — Official Trailer${idx > 0 ? ` #${idx + 1}` : ''}`
              : rawLabel;
          const item = buildTrailerItem(t.ytId, formattedTitle, undefined, 'Trailer');
          if (item) {
            seen.add(item.ytId);
            out.push({
              item,
              isTamilTagged: isTamilOriginalMeta || isTamilPreferredTrailer(formattedTitle),
            });
          }
        }
      });
    }

    if (Array.isArray(payload.meta.trailers)) {
      payload.meta.trailers.forEach((t, idx) => {
        if (t.source && !seen.has(t.source)) {
          const labelType = t.type || 'Trailer';
          const formattedTitle = `${baseName} — Official ${labelType}${idx > 0 ? ` #${idx + 1}` : ''}`;
          const item = buildTrailerItem(
            t.source,
            formattedTitle,
            undefined,
            classifyTrailerType(labelType)
          );
          if (item) {
            seen.add(item.ytId);
            out.push({
              item,
              isTamilTagged: isTamilOriginalMeta || isTamilPreferredTrailer(formattedTitle),
            });
          }
        }
      });
    }

    return out;
  } catch {
    return [];
  }
}

/**
 * Tier 3: Official YouTube Data API v3 (used when YOUTUBE_API_KEY is configured).
 * Passes videoEmbeddable=true so blocked-embed studio videos are filtered automatically.
 */
async function fetchYouTubeOfficialApiTrailers(
  cleanTitle: string,
  year?: string,
  isTamil?: boolean,
  isSeries?: boolean
): Promise<TaggedTrailerCandidate[]> {
  const apiKey = getYouTubeApiKey();
  if (!apiKey || !cleanTitle) return [];

  try {
    const yearStr = year && /^\d{4}$/.test(year) ? year : '';
    const seriesMarker = isSeries ? 'series' : '';
    const langMarker = isTamil ? 'tamil' : '';
    const query = `${cleanTitle} ${yearStr} ${seriesMarker} official trailer ${langMarker}`
      .replace(/\s+/g, ' ')
      .trim();

    const searchUrl =
      `${YOUTUBE_DATA_API_BASE}/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12` +
      `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
    const payload = await fetchJsonWithTimeout<{
      items?: Array<{
        id?: { videoId?: string };
        snippet?: { title?: string; channelTitle?: string };
      }>;
    }>(searchUrl, 5500);

    const items = payload?.items || [];
    const scored: Array<{ candidate: TaggedTrailerCandidate; score: number }> = [];
    const seen = new Set<string>();

    for (const entry of items) {
      const vid = entry.id?.videoId?.trim();
      if (!vid || seen.has(vid) || !YOUTUBE_ID_REGEX.test(vid)) continue;
      const title = decodeHtmlEntities(entry.snippet?.title || '');
      const channelName = decodeHtmlEntities(entry.snippet?.channelTitle || '');
      if (
        !isStrictTrailerCandidate({
          videoTitle: title,
          cleanMovieTitle: cleanTitle,
          channelName,
          requireTamilOnly: Boolean(isTamil),
        })
      ) {
        continue;
      }
      const item = buildTrailerItem(vid, title);
      if (!item) continue;
      seen.add(vid);
      scored.push({
        candidate: {
          item,
          isTamilTagged: isTamilPreferredTrailer(title, channelName),
        },
        score: scoreTrailerCandidate(title, cleanTitle, Boolean(isTamil), yearStr, channelName, true),
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 5).map((c) => c.candidate);
  } catch {
    return [];
  }
}

interface SearchVideoCandidate {
  id?: string;
  title?: { text?: string };
  duration?: { text?: string };
  author?: { name?: string; is_verified?: boolean };
}

async function runInnertubeQuery(
  yt: Innertube,
  query: string,
  cleanTitle: string,
  isTamilQuery: boolean,
  seen: Set<string>,
  year?: string
): Promise<Array<{ candidate: TaggedTrailerCandidate; score: number }>> {
  const searchPromise = yt.search(query);
  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500));
  const search = await Promise.race([searchPromise, timeoutPromise]);

  if (!search || !Array.isArray(search.videos)) {
    return [];
  }

  const scored: Array<{ candidate: TaggedTrailerCandidate; score: number }> = [];
  for (const rawVideo of search.videos.slice(0, 15)) {
    const v = rawVideo as SearchVideoCandidate;
    const vid = v.id?.trim();
    if (!vid || seen.has(vid) || !YOUTUBE_ID_REGEX.test(vid)) continue;

    const title = (v.title?.text || '').trim();
    const channelName = (v.author?.name || '').trim();
    const isVerifiedChannel = Boolean(v.author?.is_verified);
    const durText = v.duration?.text || undefined;
    const durSec = parseDurationSeconds(durText);

    if (
      !isStrictTrailerCandidate({
        videoTitle: title,
        cleanMovieTitle: cleanTitle,
        channelName,
        durationSec: durSec,
        requireTamilOnly: isTamilQuery,
      })
    ) {
      continue;
    }

    const item = buildTrailerItem(vid, title, durText);
    if (!item) continue;

    seen.add(vid);
    scored.push({
      candidate: {
        item,
        isTamilTagged: isTamilPreferredTrailer(title, channelName),
      },
      score: scoreTrailerCandidate(
        title,
        cleanTitle,
        isTamilQuery,
        year,
        channelName,
        isVerifiedChannel
      ),
    });
  }

  return scored;
}

/**
 * Tier 4: Fallback YouTube InnerTube search when official APIs aren't configured or Tamil trailers weren't found yet.
 */
async function searchYouTubeInnerTubeFallback(
  cleanTitle: string,
  year?: string,
  isTamil?: boolean,
  isSeries?: boolean
): Promise<TaggedTrailerCandidate[]> {
  if (!cleanTitle) return [];
  try {
    const yt = await getInnertube();
    const yearStr = year && /^\d{4}$/.test(year) ? year : '';
    const seriesMarker = isSeries ? 'series' : '';
    const langMarker = isTamil ? 'tamil' : '';

    const seen = new Set<string>();
    const primaryQuery = `${cleanTitle} ${yearStr} ${seriesMarker} official trailer ${langMarker}`
      .replace(/\s+/g, ' ')
      .trim();

    let scored = await runInnertubeQuery(yt, primaryQuery, cleanTitle, Boolean(isTamil), seen, yearStr);

    if (isTamil) {
      const tamilMatches = scored.filter((c) => c.candidate.isTamilTagged);
      // If primary yielded < 2 Tamil trailers, search Tamil teaser/trailer specifically
      if (tamilMatches.length < 2) {
        try {
          const tamilTeaserQuery = `${cleanTitle} ${yearStr} ${seriesMarker} tamil trailer teaser`
            .replace(/\s+/g, ' ')
            .trim();
          const extra = await runInnertubeQuery(yt, tamilTeaserQuery, cleanTitle, true, seen, yearStr);
          scored = [...scored, ...extra];
        } catch {
          // Keep primary candidates
        }
      }

      // Only fall back to general query without "tamil" if ZERO Tamil-tagged trailers were found
      const hasAnyTamil = scored.some((c) => c.candidate.isTamilTagged);
      if (!hasAnyTamil && scored.length < 2) {
        try {
          const generalQuery = `${cleanTitle} ${yearStr} ${seriesMarker} official trailer`
            .replace(/\s+/g, ' ')
            .trim();
          const extra = await runInnertubeQuery(yt, generalQuery, cleanTitle, true, seen, yearStr);
          scored = [...scored, ...extra];
        } catch {
          // Keep existing candidates
        }
      }
    } else if (scored.length < 2) {
      try {
        const teaserQuery = `${cleanTitle} ${yearStr} teaser glimpse`
          .replace(/\s+/g, ' ')
          .trim();
        const extra = await runInnertubeQuery(yt, teaserQuery, cleanTitle, false, seen, yearStr);
        scored = [...scored, ...extra];
      } catch {
        // Keep existing candidates
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 6).map((c) => c.candidate);
  } catch {
    return [];
  }
}

export async function resolveTrailersForMovie(opts: {
  rawTitle: string;
  year?: string;
  imdbId?: string;
  isSeries?: boolean;
  hasTamilAudio?: boolean;
  forceRefresh?: boolean;
}): Promise<MovieTrailerItem[]> {
  const { rawTitle, year, imdbId, isSeries, hasTamilAudio, forceRefresh } = opts;
  const wantTamil = hasTamilAudio !== false;
  const cleanTitle = cleanMovieTitleForTrailer(rawTitle);
  const recordKey = `${imdbId || cleanTitle.toLowerCase()}_${year || ''}_${isSeries ? 's' : 'm'}_${wantTamil ? 'ta' : 'all'}`;

  if (!forceRefresh) {
    const saved = readJsonRecordEntry<MovieTrailerItem[]>(TRAILERS_JSON_FILE, recordKey);
    if (Array.isArray(saved) && saved.length > 0) {
      return saved;
    }
  }

  const existingInFlight = inFlightRequests.get(recordKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const job = (async () => {
    const candidates: TaggedTrailerCandidate[] = [];
    const seenYtIds = new Set<string>();
    const appendUnique = (entries: TaggedTrailerCandidate[]) => {
      for (const entry of entries) {
        if (!seenYtIds.has(entry.item.ytId)) {
          seenYtIds.add(entry.item.ytId);
          candidates.push(entry);
        } else if (entry.isTamilTagged) {
          const existing = candidates.find((c) => c.item.ytId === entry.item.ytId);
          if (existing) existing.isTamilTagged = true;
        }
      }
    };

    // Tier 1 & Tier 2: Official TMDB API (if key set) + Official Cinemeta metadata (zero key needed)
    const [tmdbTrailers, cmTrailers] = await Promise.all([
      fetchTmdbTrailers({
        cleanTitle,
        year,
        imdbId,
        isSeries: Boolean(isSeries),
        hasTamilAudio: wantTamil,
      }),
      fetchCinemetaTrailers(imdbId, Boolean(isSeries), cleanTitle, year),
    ]);
    appendUnique(tmdbTrailers);
    appendUnique(cmTrailers);

    const hasEnoughTamilFromOfficial = wantTamil
      ? candidates.filter((c) => c.isTamilTagged).length >= 2
      : candidates.length >= 2;

    // Tier 3: Official YouTube Data API v3 (if key set and Tamil trailers still < 2)
    if (!hasEnoughTamilFromOfficial && getYouTubeApiKey()) {
      const ytApiTrailers = await fetchYouTubeOfficialApiTrailers(
        cleanTitle,
        year,
        wantTamil,
        Boolean(isSeries)
      );
      appendUnique(ytApiTrailers);
    }

    const tamilCountAfterApi = wantTamil
      ? candidates.filter((c) => c.isTamilTagged).length
      : candidates.length;

    // Tier 4: InnerTube search fallback when Tamil trailers < 2
    if (tamilCountAfterApi < 2) {
      const fallbackTrailers = await searchYouTubeInnerTubeFallback(
        cleanTitle,
        year,
        wantTamil,
        Boolean(isSeries)
      );
      appendUnique(fallbackTrailers);
    }

    // Strict Tamil-only preference: whenever at least 1 Tamil trailer is found,
    // keep ONLY Tamil trailers and drop any English/non-Tamil duplicates
    let finalCandidates = candidates;
    if (wantTamil) {
      const tamilOnly = candidates.filter((c) => c.isTamilTagged);
      if (tamilOnly.length > 0) {
        finalCandidates = tamilOnly;
      }
    }

    const rank: Record<string, number> = { Trailer: 1, Promo: 2, Teaser: 3, Glimpse: 4, Clip: 5 };
    finalCandidates.sort(
      (a, b) => (rank[a.item.type || 'Trailer'] || 9) - (rank[b.item.type || 'Trailer'] || 9)
    );

    const trimmed = finalCandidates.slice(0, 6).map((c) => c.item);
    if (trimmed.length > 0) {
      writeJsonRecordEntry<MovieTrailerItem[]>(TRAILERS_JSON_FILE, recordKey, trimmed, 2000);
    }

    return trimmed;
  })().finally(() => {
    inFlightRequests.delete(recordKey);
  });

  inFlightRequests.set(recordKey, job);
  return job;
}

export async function handleGetMovieTrailers(req: Request, res: Response): Promise<void> {
  try {
    const rawTitle = typeof req.query.title === 'string' ? req.query.title : '';
    const year = typeof req.query.year === 'string' ? req.query.year : undefined;
    const imdbId = typeof req.query.imdbId === 'string' ? req.query.imdbId.trim() : undefined;
    const isSeries = req.query.type === 'series' || req.query.isSeries === 'true';
    const hasTamilAudio = req.query.hasTamilAudio !== 'false';
    const forceRefresh = req.query.refresh === '1';

    if (!rawTitle && !imdbId) {
      res.status(400).json({ ok: false, error: 'Movie title or imdbId is required.' });
      return;
    }

    const trailers = await resolveTrailersForMovie({
      rawTitle,
      year,
      imdbId,
      isSeries,
      hasTamilAudio,
      forceRefresh,
    });

    res.json({
      ok: true,
      queryTitle: cleanMovieTitleForTrailer(rawTitle),
      count: trailers.length,
      primaryTrailerYtId: trailers[0]?.ytId || null,
      trailers,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to resolve trailer';
    res.status(500).json({ ok: false, error: message });
  }
}

const directTrailerStreamCache = new Map<
  string,
  { streamUrl: string; title: string; mimeType: string; cachedAt: number }
>();
const DIRECT_TRAILER_STREAM_TTL_MS = 15 * 60 * 1000;

export async function resolveDirectYouTubeTrailerStream(ytId: string): Promise<{
  ok: boolean;
  streamUrl?: string;
  title?: string;
  mimeType?: string;
}> {
  const safeId = (ytId || '').trim();
  if (!YOUTUBE_ID_REGEX.test(safeId)) {
    return { ok: false };
  }

  const cached = directTrailerStreamCache.get(safeId);
  if (cached && Date.now() - cached.cachedAt < DIRECT_TRAILER_STREAM_TTL_MS) {
    return {
      ok: true,
      streamUrl: cached.streamUrl,
      title: cached.title,
      mimeType: cached.mimeType,
    };
  }

  const clientOrder: ClientType[] = [
    ClientType.ANDROID_VR,
    ClientType.IOS,
    ClientType.ANDROID,
    ClientType.TV,
  ];

  for (const clientType of clientOrder) {
    try {
      const yt = await Promise.race([
        Innertube.create({ client_type: clientType, retrieve_player: true }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 4500)),
      ]);
      const info = await Promise.race([
        yt.getBasicInfo(safeId),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 4500)),
      ]);
      if (info.playability_status?.status !== 'OK' || !info.streaming_data) continue;

      const title = info.basic_info?.title?.trim() || `Trailer (${safeId})`;
      const muxedFormats = (info.streaming_data.formats || [])
        .filter((f) => f.has_video && f.has_audio)
        .sort((a, b) => (b.height || 0) - (a.height || 0));

      for (const fmt of muxedFormats) {
        const directUrl =
          fmt.url ||
          (typeof fmt.decipher === 'function' ? await fmt.decipher(yt.session.player) : undefined);
        if (directUrl && /^https:\/\//i.test(directUrl)) {
          const entry = {
            streamUrl: directUrl,
            title,
            mimeType: fmt.mime_type || 'video/mp4',
            cachedAt: Date.now(),
          };
          directTrailerStreamCache.set(safeId, entry);
          return {
            ok: true,
            streamUrl: entry.streamUrl,
            title: entry.title,
            mimeType: entry.mimeType,
          };
        }
      }

      const hls = info.streaming_data.hls_manifest_url;
      if (hls && /^https:\/\//i.test(hls)) {
        const entry = {
          streamUrl: hls,
          title,
          mimeType: 'application/x-mpegURL',
          cachedAt: Date.now(),
        };
        directTrailerStreamCache.set(safeId, entry);
        return {
          ok: true,
          streamUrl: entry.streamUrl,
          title: entry.title,
          mimeType: entry.mimeType,
        };
      }
    } catch {
      // Try next InnerTube client
    }
  }

  return { ok: false };
}

export async function handleGetMovieTrailerStream(req: Request, res: Response): Promise<void> {
  const ytId = typeof req.query.ytId === 'string' ? req.query.ytId.trim() : '';
  if (!YOUTUBE_ID_REGEX.test(ytId)) {
    res.status(400).json({ ok: false, error: 'Valid YouTube video ID is required.' });
    return;
  }
  try {
    const resolved = await resolveDirectYouTubeTrailerStream(ytId);
    if (resolved.ok && resolved.streamUrl) {
      res.json({
        ok: true,
        ytId,
        streamUrl: resolved.streamUrl,
        title: resolved.title,
        mimeType: resolved.mimeType || 'video/mp4',
      });
      return;
    }
    res.json({ ok: false, ytId });
  } catch {
    res.json({ ok: false, ytId });
  }
}
