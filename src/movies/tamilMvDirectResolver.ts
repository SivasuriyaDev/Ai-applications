import crypto from 'crypto';
import * as cheerio from 'cheerio';
import { assertSafeExternalUrlWithDns } from '../utils/ssrfGuard.ts';
import { isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import {
  buildStealthHeaders,
  pickBrowserProfile,
  stripTrackingParams,
  throttledFetch,
} from '../utils/stealthHttpClient.ts';
import {
  readJsonRecordMetaEntry,
  writeJsonRecordEntry,
} from '../utils/jsonStore.ts';

export { assertSafeExternalUrlWithDns };

const getSessionDefaultUa = () => pickBrowserProfile().userAgent;

const VIDEO_EXT_REGEX = /\.(mp4|mkv|webm|mov|m4v|avi|ts|m2ts|m3u8|mpd)(?:[?#]|$)/i;
const RESOLUTION_REGEX = /\b(4k|2160p|1440p|1080p|720p|576p|480p|360p)\b/i;
const SIZE_REGEX = /([\d.]+\s*(?:GB|MB|GiB|MiB))/i;

const KNOWN_DIRECT_MEDIA_HOSTS = [
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
  'pixeldrain.com',
  'pixeldrain.dev',
  'gofile.io',
  'buzzheavier.com',
  'archive.org',
  'mediafire.com',
  'dropbox.com',
  'dl.dropboxusercontent.com',
  'workers.dev',
  'r2.dev',
  '1fichier.com',
  'mega.nz',
];

const KNOWN_WRAPPER_OR_AD_HOSTS = [
  'gdflix',
  'gdtot',
  'driveleech',
  'driveseed',
  'hubcloud',
  'filepress',
  'appdrive',
  'kolop',
  'sharer.pw',
  'filebee',
  'vcloud',
  'gdlink',
  'ouo.io',
  'ouo.press',
  'gplinks',
  'shrinkme',
  'shrinkearn',
  'droplink',
  'tnlink',
  'rocklinks',
  'linksly',
  'cuty.io',
  'exe.io',
  'fc.lc',
  'clk.sh',
  'za.gl',
  'shorte.st',
  'bit.ly',
  'tinyurl.com',
  't.co',
  'cutt.ly',
  'tiny.cc',
  'shorturl',
  'rebrand.ly',
  'linkvertise',
  'adf.ly',
  'mdisk',
  'terabox',
  'streamtape',
  'dood',
  'filemoon',
  'mixdrop',
  'voe.sx',
  'uqload',
  'send.cm',
  'krakenfiles',
  'cyberloom',
  'stackmint',
  'inkvoyage',
  'messycloud',
  'juicybits',
];

const IGNORED_HOST_SUBSTRINGS = [
  '1tamilmv.',
  'tamilmv.',
  'imdb.com',
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'imgur.com',
  'imgbb.com',
  'ibb.co',
  'postimg.cc',
  'postimages.org',
  'pixelbb.',
  'pixhost.',
  'imgbox.',
  'imagebam.',
  'turboimagehost.',
  'imgchili.',
  'imagetwist.',
  'picstate.',
  'imgdrive.',
  'imagevenue.',
  'lookpic.',
  'pimpandhost.',
  'freeimage.',
  'gravatar.com',
  'wikipedia.org',
  'themoviedb.org',
  't.me',
  'telegram.me',
  'telegram.dog',
  'whatsapp.com',
];

export interface ExtractedTopicLinkCandidate {
  url: string;
  anchorText: string;
  contextText: string;
  qualityLabel: string;
  sizeLabel?: string;
  audioLanguages: string[];
  isDirectMediaHost: boolean;
  isGoogleDrive: boolean;
  isMultiHopAdLink: boolean;
  priorityScore: number;
}

export interface DirectStreamSession {
  token: string;
  finalUrl: string;
  cookieHeader?: string;
  referer?: string;
  userAgent: string;
  filename?: string;
  contentType?: string;
  contentLength?: number;
  needsRemux: boolean;
  createdAt: number;
}

export interface MultiHopResolveResult {
  ok: boolean;
  finalUrl?: string;
  streamUrl?: string;
  token?: string;
  filename?: string;
  sizeLabel?: string;
  contentType?: string;
  contentLength?: number;
  usedGDrive: boolean;
  needsRemux: boolean;
  hops: string[];
  blockedByCaptcha?: boolean;
  transientFailure?: boolean;
  fallbackOpenUrl?: string;
  error?: string;
}

export interface MockableFetchResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: {
    get(name: string): string | null;
    getSetCookie?: () => string[];
  };
  text(): Promise<string>;
  body?: { cancel?: () => Promise<void> } | null;
}

export type HopFetcher = (
  url: string,
  init: {
    method: 'GET' | 'POST' | 'HEAD';
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<MockableFetchResponse>;

interface SavedDirectLinkEntry {
  finalUrl: string;
  cookieHeader?: string;
  referer?: string;
  userAgent: string;
  filename?: string;
  sizeLabel?: string;
  contentType?: string;
  contentLength?: number;
  usedGDrive: boolean;
  needsRemux: boolean;
  hops: string[];
}

const directStreamTokenMap = new Map<string, DirectStreamSession>();
const DIRECT_LINKS_JSON_FILE = 'movies-direct-links.json';
const DIRECT_TOKEN_TTL_MS = 45 * 60 * 1000;
const DIRECT_LINK_JSON_MAX_AGE_MS = 25 * 60 * 1000;

export function getDirectStreamSession(token: string): DirectStreamSession | undefined {
  const entry = directStreamTokenMap.get(token);
  if (!entry) return undefined;
  if (Date.now() - entry.createdAt > DIRECT_TOKEN_TTL_MS) {
    directStreamTokenMap.delete(token);
    return undefined;
  }
  return entry;
}

export function registerDirectStreamSession(
  data: Omit<DirectStreamSession, 'token' | 'createdAt'>
): DirectStreamSession {
  const now = Date.now();
  if (directStreamTokenMap.size > 500) {
    for (const [k, v] of directStreamTokenMap.entries()) {
      if (now - v.createdAt > DIRECT_TOKEN_TTL_MS) {
        directStreamTokenMap.delete(k);
      }
    }
    if (directStreamTokenMap.size > 500) {
      directStreamTokenMap.clear();
    }
  }
  const token = crypto.randomBytes(16).toString('hex');
  const session: DirectStreamSession = {
    ...data,
    token,
    createdAt: now,
  };
  directStreamTokenMap.set(token, session);
  return session;
}

const ROMAN_SEQUEL_MAP: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
};

export const SERIES_TITLE_MARKER_REGEX =
  /\b(?:s\d{1,3}(?:\s*e(?:p)?\s*\d+)?|season[\s._-]*0?\d{1,2}|ep(?:isode)?[\s._-]*\(?\d+|all\s*episodes?|complete\s*series|web[\s._-]*series|mini[\s._-]*series)\b/i;

export function isSeriesReleaseTitle(rawTitle: string): boolean {
  return SERIES_TITLE_MARKER_REGEX.test((rawTitle || '').replace(/_/g, ' '));
}

/**
 * Extracts explicit sequel/part number (e.g. "2", "3") from a normalized title.
 * Ignores years and resolutions since normalizeMovieTitleForMatch strips them first.
 */
export function extractSequelNumber(normTitle: string): string | null {
  if (!normTitle) return null;
  const match = /\b([2-9])\s*$/.exec(normTitle.trim());
  return match?.[1] ?? null;
}

/**
 * Normalizes movie/series titles for accurate cross-source matching.
 * Preserves sequel digits (2, 3, 4...) and normalizes Roman numeral sequels (II -> 2).
 */
export function normalizeMovieTitleForMatch(rawTitle: string): string {
  return (rawTitle || '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\bs\d{1,3}\s*(?:e(?:p)?\s*\(?\d+(?:\s*[-–]\s*\d+)?\)?)?/gi, ' ')
    .replace(/\bseason[\s._-]*0?\d{1,2}\b/gi, ' ')
    .replace(/\bep(?:isode)?[\s._-]*\(?\d+(?:\s*[-–]\s*\d+)?\)?/gi, ' ')
    .replace(/\b(?:part|chapter|vol(?:ume)?)\s*([0-9]+|ii|iii|iv|v|vi)\b/gi, (_, num: string) => {
      const k = num.toLowerCase();
      return ` ${ROMAN_SEQUEL_MAP[k] ?? k} `;
    })
    .replace(/\b(ii|iii|iv|v|vi)\b/gi, (m) => ROMAN_SEQUEL_MAP[m.toLowerCase()] ?? m)
    .replace(
      /\b(tamil|telugu|hindi|malayalam|kannada|english|dubbed|multi[\s._-]*audio|dual[\s._-]*audio|true|hq|hd|uhd|hdr10?|dv|dolby|atmos|ddp(?:\d\.\d)?|aac|eac3|ac3|web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|4k|2160p|1080p|720p|576p|480p|360p|esub|msub|hc-esub|x264|x265|hevc|av1|10bit|extended|uncut|remastered|unrated|re[\s._-]*release|original|web[\s._-]*series|series|complete|movie|movies)\b/gi,
      ' '
    )
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scores how strongly a 1TamilMV topic matches a movie/series title + optional release year.
 * Strictly rejects sequel mismatches, single-word prefix traps ("Leo" vs "Leonardo",
 * "Vikram" vs "Vikram Vedha"), large year gaps, and movie-vs-web-series cross-matches.
 */
export function scoreTamilMvTopicMatch(
  targetTitle: string,
  targetYear: string | undefined,
  candidateRawTitle: string,
  candidateCleanTitle: string,
  candidateYear: string | undefined,
  expectedIsSeries?: boolean
): number {
  const normTarget = normalizeMovieTitleForMatch(targetTitle);
  const normCand = normalizeMovieTitleForMatch(candidateCleanTitle || candidateRawTitle);
  if (!normTarget || !normCand) return 0;

  // 1. Strict media-type guard (never mix web series links into movies)
  const candIsSeries = isSeriesReleaseTitle(candidateRawTitle) || isSeriesReleaseTitle(candidateCleanTitle);
  if (expectedIsSeries === false && candIsSeries) return 0;

  // 2. Strict sequel number guard ("Indian" vs "Indian 2", "Pushpa" vs "Pushpa 2")
  const targetSeq = extractSequelNumber(normTarget);
  const candSeq = extractSequelNumber(normCand);
  if (targetSeq !== candSeq) return 0;

  let score = 0;
  if (normTarget === normCand) {
    score += 1000;
  } else {
    const targetTokens = normTarget.split(' ').filter((t) => t.length >= 1);
    const candTokens = normCand.split(' ').filter((t) => t.length >= 1);
    // Single-word titles MUST match the exact normalized title (no prefix/extra-word false matches)
    if (targetTokens.length <= 1 || candTokens.length <= 1) {
      return 0;
    }
    const candSet = new Set(candTokens);
    const targetSet = new Set(targetTokens);
    let overlap = 0;
    for (const tok of targetSet) {
      if (candSet.has(tok)) overlap++;
    }
    const recall = overlap / targetSet.size;
    const precision = overlap / candSet.size;
    if (recall === 1 && precision >= 0.8) {
      score += 880;
    } else if (recall === 1 && precision >= 0.75) {
      score += 720;
    } else if (recall >= 0.8 && precision >= 0.75) {
      score += 660;
    } else {
      return 0;
    }
  }

  if (expectedIsSeries === true && !candIsSeries) {
    score -= 700;
  }

  const cleanTargetYear = targetYear?.match(/(19\d{2}|20\d{2})/)?.[1];
  const cleanCandYear =
    candidateYear?.match(/(19\d{2}|20\d{2})/)?.[1] ||
    candidateRawTitle.match(/\((19\d{2}|20\d{2})\)/)?.[1];

  if (cleanTargetYear && cleanCandYear) {
    const diff = Math.abs(Number(cleanTargetYear) - Number(cleanCandYear));
    if (diff === 0) score += 320;
    else if (diff === 1) score += 60;
    else score -= 900;
  }

  return score;
}

const RELEASE_FILENAME_MARKER_RX =
  /\b(?:2160p|1080p|720p|576p|480p|360p|4k|web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|s\d{1,3}e\d{1,3}|season[\s._-]*0?\d{1,2})\b/i;
const VIDEO_EXT_RX = /\.(?:mkv|mp4|avi|mov|wmv|webm|ts|m4v)(?:$|\s|\]|\))/i;
const SITE_PREFIX_RX =
  /^\s*(?:(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.[a-z]{2,12}(?:\s*[-–—|:]\s*|\s+)|\[[^\]]{2,40}\]\s*(?:[-–—|:]\s*)?)+/i;
const LEADING_TITLE_CUT_RX =
  /(?:\(\s*(?:19|20)\d{2}\s*\)|\[\s*(?:19|20)\d{2}\s*\]|\b(?:19|20)\d{2}\b|\b(?:2160p|1080p|720p|576p|480p|360p|4k)\b|\b(?:s\d{1,3}(?:\s*e(?:p)?\s*\d+)?|season[\s._-]*0?\d{1,2}|ep(?:isode)?[\s._-]*\(?\d+)\b|\b(?:web[\s._-]*dl|webrip|hdrip|bluray|bdrip|dvdrip|predvd|camrip|hdcam|true|hq|uhd|hdr10?|x264|x265|hevc|ddp(?:\d\.\d)?|aac|esub|msub|tamil|telugu|hindi|malayalam|kannada|english|multi[\s._-]*audio|dual[\s._-]*audio)\b)/i;
const GENERIC_LABEL_TOKENS = new Set([
  'download', 'gdrive', 'google', 'drive', 'direct', 'mirror', 'link', 'links',
  'fast', 'stream', 'server', 'file', 'video', 'play', 'watch', 'full',
  'original', 'raw', 'mp4', 'mkv', 'avi', 'part', 'hd', 'hq', 'open', 'get',
]);

/**
 * Sanity-checks a release filename (or first line of a torrent title) against the requested
 * title, year, and movie-vs-series type. Generic host labels like "1080p GDrive Direct"
 * are always kept.
 */
export function matchesRequestedReleaseFilename(
  rawFilename: string | undefined,
  targetTitle: string,
  targetYear: string | undefined,
  expectedIsSeries: boolean
): boolean {
  const rawInput = (rawFilename || '').trim();
  const normTarget = normalizeMovieTitleForMatch(targetTitle);
  if (!rawInput || normTarget.length < 2) return true;

  const lines = rawInput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3);
  const candidateLine = lines.find((line) => {
    const c = line.replace(/_/g, ' ').replace(SITE_PREFIX_RX, '').trim();
    const sc = (line.match(/[._]/g) || []).length;
    return (
      VIDEO_EXT_RX.test(c) ||
      RELEASE_FILENAME_MARKER_RX.test(c) ||
      (c.length >= 18 && sc >= 2)
    );
  });
  if (!candidateLine) return true;

  const cleaned = candidateLine.replace(/_/g, ' ').replace(SITE_PREFIX_RX, '').trim();
  if (!cleaned) return true;

  // Never let an episodic web-series filename leak into a movie stream list
  if (!expectedIsSeries && isSeriesReleaseTitle(cleaned)) {
    return false;
  }

  const cutIdx = cleaned.search(LEADING_TITLE_CUT_RX);
  const leadingSegment = (cutIdx > 0 ? cleaned.slice(0, cutIdx) : cutIdx === 0 ? '' : cleaned)
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .trim();
  const leadingNorm = normalizeMovieTitleForMatch(leadingSegment);
  if (!leadingNorm) return true;
  if (!/^\d+$/.test(normTarget) && /^\d+$/.test(leadingNorm)) {
    return true;
  }

  const leadingTokens = leadingNorm.split(' ').filter(Boolean);
  if (leadingTokens.every((t) => GENERIC_LABEL_TOKENS.has(t))) {
    return true;
  }

  const yearMatches = Array.from(cleaned.matchAll(/(?:^|[\s._\-(\[])(19\d{2}|20\d{2})(?:$|[\s._\-)\]])/g));
  let fnYear: string | undefined;
  for (const ym of yearMatches) {
    if (ym[1] && ym[1] !== targetTitle.trim()) {
      fnYear = ym[1];
      break;
    }
  }

  // Only enforce exact sequel & title match on the extracted leading filename title
  const candSeq = extractSequelNumber(leadingNorm);
  const targetSeq = extractSequelNumber(normTarget);
  if (targetSeq !== candSeq) return false;

  const score = scoreTamilMvTopicMatch(
    targetTitle,
    targetYear,
    cleaned,
    leadingNorm,
    fnYear,
    expectedIsSeries ? undefined : false
  );
  if (score <= 0) return false;
  if (targetYear && fnYear) {
    const tYr = targetYear.match(/(19\d{2}|20\d{2})/)?.[1];
    if (tYr && Math.abs(Number(tYr) - Number(fnYear)) >= 2) {
      return false;
    }
  }
  return score >= 650;
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (!host.includes('google.com')) return null;
    const dMatch = /\/file\/d\/([a-zA-Z0-9_-]{15,80})/i.exec(u.pathname);
    if (dMatch?.[1]) return dMatch[1];
    const idParam = u.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{15,80}$/.test(idParam)) return idParam;
    return null;
  } catch {
    return null;
  }
}

export function extractPixeldrainFileId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (!u.hostname.toLowerCase().includes('pixeldrain.')) return null;
    const m = /\/(?:u|api\/file)\/([a-zA-Z0-9_-]{4,24})/i.exec(u.pathname);
    return m?.[1] || null;
  } catch {
    return null;
  }
}

export function parseGoogleDriveConfirmHtml(
  html: string,
  baseUrl = 'https://drive.usercontent.google.com/download'
): { downloadUrl?: string; filename?: string; sizeLabel?: string } {
  const $ = cheerio.load(html);
  const form = $('#download-form').first().length
    ? $('#download-form').first()
    : $('form[action*="download"]').first();

  let filename =
    $('.uc-name-size a').first().text().trim() ||
    $('span.uc-name-size').first().text().trim() ||
    undefined;

  const sizeText = $('.uc-name-size').first().text().trim();
  const sizeMatch = SIZE_REGEX.exec(sizeText) || /\(([\d.]+\s*[GMK])\)/i.exec(sizeText);
  let sizeLabel = sizeMatch?.[1]?.toUpperCase();
  if (sizeLabel && /^[0-9.]+[GM]$/i.test(sizeLabel)) {
    sizeLabel = sizeLabel.replace(/G$/i, ' GB').replace(/M$/i, ' MB');
  }

  if (filename) {
    filename = filename.replace(/\s*\([^)]+\)\s*$/, '').trim() || undefined;
  }

  if (form.length > 0) {
    const action = form.attr('action') || baseUrl;
    try {
      const target = new URL(action, baseUrl);
      form.find('input[name]').each((_, inp) => {
        const name = $(inp).attr('name');
        const val = $(inp).attr('value') ?? '';
        if (name) target.searchParams.set(name, val);
      });
      if (!target.searchParams.has('confirm')) {
        target.searchParams.set('confirm', 't');
      }
      if (!target.searchParams.has('export')) {
        target.searchParams.set('export', 'download');
      }
      const resolved = target.toString();
      if (isSafeExternalHttpUrl(resolved)) {
        return { downloadUrl: resolved, filename, sizeLabel };
      }
    } catch {
      // Ignore malformed action
    }
  }

  const directHref =
    $('a#uc-download-link').attr('href') ||
    $('a[href*="confirm="][href*="export=download"]').attr('href');
  if (directHref) {
    try {
      const resolved = new URL(directHref, 'https://drive.google.com').toString();
      if (isSafeExternalHttpUrl(resolved)) {
        return { downloadUrl: resolved, filename, sizeLabel };
      }
    } catch {
      // Ignore
    }
  }

  return { filename, sizeLabel };
}

function tryDecodeBase64Url(val: string): string | null {
  const trimmed = val.trim();
  if (!trimmed || trimmed.length < 12 || trimmed.length > 4096) return null;
  if (!/^[A-Za-z0-9+/_=-]+$/.test(trimmed)) return null;
  try {
    const padded = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(padded, 'base64').toString('utf8').trim();
    if (/^https?:\/\//i.test(decoded) && isSafeExternalHttpUrl(decoded)) {
      return decoded;
    }
  } catch {
    // Ignore
  }
  return null;
}

/**
 * Extracts wrapped target URLs from redirector query params / fragments / base64 payloads.
 */
export function unwrapRedirectUrlParams(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const paramNames = [
      'url',
      'link',
      'u',
      'go',
      'target',
      'dest',
      'destination',
      'redirect',
      'redirect_to',
      'r',
      'next',
      'to',
      'out',
      'data',
      'token',
    ];
    for (const key of paramNames) {
      const v = parsed.searchParams.get(key);
      if (!v) continue;
      const trimmed = v.trim();
      if (/^https?:\/\//i.test(trimmed) && isSafeExternalHttpUrl(trimmed)) {
        return trimmed;
      }
      const decodedB64 = tryDecodeBase64Url(trimmed);
      if (decodedB64) return decodedB64;
    }
    if (parsed.hash && parsed.hash.length > 5) {
      const hashBody = parsed.hash.slice(1);
      const afterEq = hashBody.includes('=') ? hashBody.split('=').slice(1).join('=') : hashBody;
      if (/^https?:\/\//i.test(afterEq) && isSafeExternalHttpUrl(afterEq)) {
        return afterEq;
      }
      const b64 = tryDecodeBase64Url(afterEq);
      if (b64) return b64;
    }
  } catch {
    // Ignore
  }
  return null;
}

function extractQualityFromText(text: string): string {
  const m = RESOLUTION_REGEX.exec(text)?.[1]?.toUpperCase();
  if (!m) return 'HD';
  if (m === '2160P' || m === '4K') return '4K';
  if (m === '1440P') return '1440p';
  if (m === '1080P') return '1080p';
  if (m === '720P') return '720p';
  if (m === '576P') return '576p';
  if (m === '480P') return '480p';
  if (m === '360P') return '360p';
  return 'HD';
}

function extractLanguagesFromText(text: string): string[] {
  const langs: Array<[RegExp, string]> = [
    [/\b(tamil|tam)\b|தமிழ்/i, 'Tamil'],
    [/\b(telugu|tel)\b/i, 'Telugu'],
    [/\b(hindi|hin)\b/i, 'Hindi'],
    [/\b(malayalam|mal)\b/i, 'Malayalam'],
    [/\b(kannada|kan)\b/i, 'Kannada'],
    [/\b(english|eng)\b/i, 'English'],
  ];
  const out: string[] = [];
  for (const [rx, label] of langs) {
    if (rx.test(text) && !out.includes(label)) out.push(label);
  }
  return out.length > 0 ? out : ['Tamil'];
}

/**
 * Extracts direct download, Google Drive, and multi-hop ad-wrapped links ONLY from the
 * actual 1TamilMV topic post body (avoiding forum navigation / header noise).
 */
export function extractDirectLinksFromTopicHtml(
  html: string,
  topicUrl = 'https://www.1tamilmv.de/'
): ExtractedTopicLinkCandidate[] {
  const $ = cheerio.load(html);

  let $scope = $(
    'article .cPost_contentWrap, div[data-role="commentContent"], .ipsType_normal.ipsType_richText'
  );
  if ($scope.length === 0) {
    $scope = $('body');
  }

  const seenUrls = new Set<string>();
  const out: ExtractedTopicLinkCandidate[] = [];

  $scope.find('a[href]').each((_, el) => {
    const $el = $(el);
    const rawHref = ($el.attr('href') || '').trim();
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('magnet:')) {
      return;
    }

    let absUrl = rawHref;
    try {
      absUrl = new URL(rawHref, topicUrl).toString();
    } catch {
      return;
    }
    if (!isSafeExternalHttpUrl(absUrl)) return;

    const lowerUrl = absUrl.toLowerCase();
    let host = '';
    try {
      host = new URL(absUrl).hostname.toLowerCase();
    } catch {
      return;
    }

    if (IGNORED_HOST_SUBSTRINGS.some((ign) => host.includes(ign))) {
      // Allow explicit internal redirectors like /redirect or ?url= on 1tamilmv, skip normal forum nav
      const isInternalRedirector =
        host.includes('tamilmv') &&
        (/(?:redirect|link|go|out)\.php/i.test(lowerUrl) || /[?&](?:url|link|go)=/i.test(lowerUrl));
      if (!isInternalRedirector) return;
    }
    if (/\.(?:jpg|jpeg|png|gif|webp|svg|ico|css|js)(?:[?#]|$)/i.test(lowerUrl)) {
      return;
    }
    if (/\/(?:image|img)\/[^/?#]*(?:vlcsnap|\.[a-z0-9]{4,})/i.test(lowerUrl)) {
      return;
    }
    if (seenUrls.has(absUrl)) return;

    const anchorText = $el.text().replace(/\s+/g, ' ').trim();
    const classAttr = ($el.attr('class') || '').toLowerCase();
    const isDownloadBtn = classAttr.includes('download-button') || classAttr.includes('download-btn');
    // Skip empty image-only screenshot thumbnail links unless explicitly a download button/host
    if (!anchorText && $el.find('img').length > 0 && !isDownloadBtn) {
      return;
    }

    const $block = $el.closest('p, div, li, td');
    const blockText = ($block.length > 0 ? $block.text() : anchorText)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 420);

    // Isolate the exact line/clause immediately preceding this <a> inside the same block
    // so multi-quality blocks like "4K [GDrive] <br> 1080p [GDrive]" don't mislabel 1080p as 4K!
    let immediateLineText = '';
    let prevMagnetDn = '';
    if ($block.length > 0) {
      const blockHtml = $block.html() || '';
      const rawEscapedHref = rawHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const linkPosMatch = new RegExp(`href\\s*=\\s*["']${rawEscapedHref}["']`, 'i').exec(blockHtml);
      if (linkPosMatch && linkPosMatch.index >= 0) {
        const beforeLinkHtml = blockHtml.slice(0, linkPosMatch.index);
        // On 1TamilMV each DIRECT LINK button sits right after its matching magnet:?xt=...&dn=... link
        const magnetDns = Array.from(beforeLinkHtml.matchAll(/(?:\?|&amp;|&)dn=([^&"'<>]+)/gi));
        if (magnetDns.length > 0) {
          const rawDn = magnetDns[magnetDns.length - 1][1];
          try {
            prevMagnetDn = decodeURIComponent(rawDn.replace(/\+/g, ' '));
          } catch {
            prevMagnetDn = rawDn;
          }
        }
        const lastBreakIdx = Math.max(
          beforeLinkHtml.lastIndexOf('<br'),
          beforeLinkHtml.lastIndexOf('</a>'),
          beforeLinkHtml.lastIndexOf('</p>'),
          beforeLinkHtml.lastIndexOf('</div>'),
          beforeLinkHtml.lastIndexOf('</li>')
        );
        const segmentHtml =
          lastBreakIdx >= 0 ? beforeLinkHtml.slice(lastBreakIdx) : beforeLinkHtml.slice(-220);
        immediateLineText = segmentHtml
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(-180);
      }
    }

    // Only use preceding sibling block as context when it's a heading/label (not another link row)
    const $prevSibling = $el.parent().prev();
    const prevHasLinks = $prevSibling.find('a[href]').length > 0;
    const prevText = prevHasLinks
      ? ''
      : $prevSibling.text().replace(/\s+/g, ' ').trim().slice(0, 140);
    const contextText = [anchorText, prevMagnetDn || immediateLineText || blockText, prevText]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 380);
    const combinedSignal = `${anchorText} ${prevMagnetDn} ${immediateLineText || blockText} ${lowerUrl}`;

    const isDirectMediaExt = VIDEO_EXT_REGEX.test(lowerUrl);
    const isGoogleDrive = Boolean(extractGoogleDriveFileId(absUrl)) || host.includes('drive.google.com') || host.includes('drive.usercontent.google.com');
    const isDirectHoster =
      isDirectMediaExt ||
      isGoogleDrive ||
      KNOWN_DIRECT_MEDIA_HOSTS.some((h) => host.includes(h));
    const isKnownWrapperOrAd = KNOWN_WRAPPER_OR_AD_HOSTS.some((h) => host.includes(h));

    // Only inspect anchorText/class/URL/immediateLine (NOT whole blockText) to avoid screenshot links inheriting movie specs
    const mentionsDirectOrDriveInText =
      isDownloadBtn ||
      /\b(g[\s._-]*drive|google[\s._-]*drive|direct[\s._-]*link|direct[\s._-]*download|watch[\s._-]*online|mirror|stream|download[\s._-]*link|server\s*\d+|fast[\s._-]*download|download\s+now)\b/i.test(
        `${anchorText} ${immediateLineText} ${lowerUrl}`
      );

    if (!isDirectHoster && !isKnownWrapperOrAd && !mentionsDirectOrDriveInText) {
      return;
    }

    seenUrls.add(absUrl);

    const isMultiHopAdLink =
      !isDirectMediaExt && (isKnownWrapperOrAd || (!isDirectHoster && mentionsDirectOrDriveInText));
    const magnetQuality =
      prevMagnetDn && RESOLUTION_REGEX.test(prevMagnetDn)
        ? extractQualityFromText(prevMagnetDn)
        : null;
    const anchorQuality = RESOLUTION_REGEX.test(`${anchorText} ${lowerUrl}`)
      ? extractQualityFromText(`${anchorText} ${lowerUrl}`)
      : null;
    const lineQuality =
      !anchorQuality && immediateLineText && RESOLUTION_REGEX.test(immediateLineText)
        ? extractQualityFromText(immediateLineText)
        : null;
    const magnetSizeMatch = prevMagnetDn ? SIZE_REGEX.exec(prevMagnetDn) : null;
    const inferredMagnetQuality = (() => {
      if (!prevMagnetDn || magnetQuality) return null;
      const sm = magnetSizeMatch?.[1]?.toUpperCase() || '';
      const mbMatch = /^([\d.]+)\s*MB$/i.exec(sm);
      if (mbMatch) {
        const mb = Number(mbMatch[1]);
        if (Number.isFinite(mb) && mb > 0 && mb <= 320) return '360p';
        if (Number.isFinite(mb) && mb > 0 && mb <= 950) return '480p';
      }
      return 'HD';
    })();
    const qualityLabel =
      anchorQuality || magnetQuality || lineQuality || inferredMagnetQuality || extractQualityFromText(`${blockText} ${prevText}`);

    const sizeMatch =
      SIZE_REGEX.exec(`${anchorText} ${lowerUrl}`) ||
      magnetSizeMatch ||
      (immediateLineText ? SIZE_REGEX.exec(immediateLineText) : null) ||
      SIZE_REGEX.exec(`${blockText} ${prevText}`);
    const sizeLabel = sizeMatch?.[1]?.toUpperCase();
    const audioLanguages = extractLanguagesFromText(
      `${anchorText} ${prevMagnetDn || immediateLineText || blockText} ${prevText}`
    );

    let priorityScore = 0;
    if (isDirectMediaExt) priorityScore += 500;
    else if (isGoogleDrive) priorityScore += 420;
    else if (isDirectHoster) priorityScore += 360;
    else if (isKnownWrapperOrAd) priorityScore += 280;
    else priorityScore += 200;

    if (qualityLabel === '1080p') priorityScore += 240;
    else if (qualityLabel === '720p') priorityScore += 140;
    else if (qualityLabel === 'HD') priorityScore += 110;
    else if (qualityLabel === '4K') priorityScore += 80;
    else if (qualityLabel === '480p') priorityScore += 40;

    if (/\b(g[\s._-]*drive|google[\s._-]*drive|pixeldrain|gdflix|hubcloud|driveleech)\b/i.test(combinedSignal)) {
      priorityScore += 80;
    }

    out.push({
      url: absUrl,
      anchorText: anchorText || (isGoogleDrive ? 'Google Drive Link' : 'Direct Link'),
      contextText,
      qualityLabel,
      sizeLabel,
      audioLanguages,
      isDirectMediaHost: isDirectHoster,
      isGoogleDrive,
      isMultiHopAdLink,
      priorityScore,
    });
  });

  return out.sort((a, b) => b.priorityScore - a.priorityScore);
}

const NON_1080P_RES_RX = /^(?:4k|2160p|1440p|720p|576p|480p|360p)$/i;
const REMUX_CAND_RX = /\b(remux|bdremux|uhd[\s._-]?remux|raw[\s._-]?bluray|full[\s._-]?disc)\b/i;

export function parseSizeLabelToGb(rawText?: string): number | null {
  if (!rawText) return null;
  const m = /(\d+(?:\.\d+)?)\s*(GB|GIB|MB|MIB)\b/i.exec(rawText);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  return /M/i.test(m[2]) ? val / 1024 : val;
}

export function isDirectCandidate1080pUnder5Gb(
  cand: ExtractedTopicLinkCandidate,
  maxSizeGb = 5.0
): boolean {
  const signal = `${cand.anchorText} ${cand.contextText}`;
  if (REMUX_CAND_RX.test(signal)) return false;
  const q = (cand.qualityLabel || '').trim();
  if (NON_1080P_RES_RX.test(q)) return false;
  const has1080 =
    /\b1080p\b/i.test(q) ||
    (/\b1080p\b/i.test(signal) && !/\b(?:2160p|4k|1440p|720p|576p|480p|360p)\b/i.test(signal));
  if (!has1080) return false;
  const sizeGb = parseSizeLabelToGb(cand.sizeLabel || cand.contextText);
  if (sizeGb !== null && (sizeGb <= 0 || sizeGb > maxSizeGb)) return false;
  return true;
}

export function extractDirectUrlExpiryMs(rawUrl?: string): number | undefined {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return undefined;
  try {
    const u = new URL(rawUrl);
    for (const key of ['exp', 'expires', 'expire']) {
      const rawVal = u.searchParams.get(key);
      if (!rawVal || !/^\d{9,13}$/.test(rawVal)) continue;
      const num = Number(rawVal);
      if (!Number.isFinite(num) || num <= 0) continue;
      return num < 1e12 ? num * 1000 : num;
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

class SimpleCookieJar {
  private cookiesByHost = new Map<string, Map<string, string>>();

  private normalizeHost(urlOrHost: string): string {
    try {
      return new URL(urlOrHost).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    } catch {
      return urlOrHost.toLowerCase().replace(/^\.+|\.+$/g, '');
    }
  }

  ingestFromHeaders(headers: MockableFetchResponse['headers'], requestUrl: string): void {
    const reqHost = this.normalizeHost(requestUrl);
    if (!reqHost) return;
    const rawList =
      typeof headers.getSetCookie === 'function'
        ? headers.getSetCookie()
        : headers.get('set-cookie')
          ? [headers.get('set-cookie') as string]
          : [];
    for (const raw of rawList) {
      const parts = raw
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean);
      const firstPart = parts[0];
      if (!firstPart) continue;
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (!name) continue;

      let domainKey = reqHost;
      for (const attr of parts.slice(1)) {
        if (attr.toLowerCase().startsWith('domain=')) {
          const candidateDomain = attr.slice(7).trim().toLowerCase().replace(/^\.+|\.+$/g, '');
          // Only honor Domain if it matches or is a parent domain of reqHost (never cross-site)
          if (
            candidateDomain &&
            candidateDomain.includes('.') &&
            (reqHost === candidateDomain || reqHost.endsWith(`.${candidateDomain}`))
          ) {
            domainKey = candidateDomain;
          }
        }
      }

      let hostCookies = this.cookiesByHost.get(domainKey);
      if (!hostCookies) {
        hostCookies = new Map<string, string>();
        this.cookiesByHost.set(domainKey, hostCookies);
      }
      hostCookies.set(name, val);
    }
  }

  toHeader(targetUrl: string): string | undefined {
    const targetHost = this.normalizeHost(targetUrl);
    if (!targetHost) return undefined;
    const matched = new Map<string, string>();
    for (const [domain, map] of this.cookiesByHost.entries()) {
      if (targetHost === domain || targetHost.endsWith(`.${domain}`)) {
        for (const [k, v] of map.entries()) {
          matched.set(k, v);
        }
      }
    }
    if (matched.size === 0) return undefined;
    return Array.from(matched.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function defaultHopFetcher(
  url: string,
  init: {
    method: 'GET' | 'POST' | 'HEAD';
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
): Promise<MockableFetchResponse> {
  const res = await throttledFetch(
    url,
    {
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: 'manual',
      signal: init.signal,
    },
    { maxConcurrent: 3, minSpacingMs: 220 }
  );
  const hdrs = res.headers as Headers & { getSetCookie?: () => string[] };
  return {
    status: res.status,
    ok: res.ok,
    url: res.url || url,
    headers: {
      get: (name: string) => res.headers.get(name),
      getSetCookie: typeof hdrs.getSetCookie === 'function' ? () => hdrs.getSetCookie!() : undefined,
    },
    text: () => res.text(),
    body: res.body,
  };
}

function extractNextTargetFromInterstitialHtml(
  html: string,
  currentUrl: string
): {
  nextUrl?: string;
  formSubmit?: { url: string; method: 'GET' | 'POST'; body?: string };
  blockedByCaptcha?: boolean;
} {
  const $ = cheerio.load(html);

  // 1. Meta refresh redirect
  const metaRefresh = $('meta[http-equiv="refresh" i]').attr('content') || '';
  const metaUrlMatch = /url\s*=\s*['"]?([^'";\s]+)/i.exec(metaRefresh);
  if (metaUrlMatch?.[1]) {
    try {
      const candidate = new URL(metaUrlMatch[1], currentUrl).toString();
      if (isSafeExternalHttpUrl(candidate)) {
        return { nextUrl: candidate };
      }
    } catch {
      // Ignore
    }
  }

  // 2. Direct links to Google Drive / Pixeldrain / direct media / cloud unwrap targets inside page
  const scoredLinks: Array<{ url: string; score: number }> = [];
  $('a[href], button[data-href], button[data-url], [data-link]').each((_, el) => {
    const $el = $(el);
    const raw =
      $el.attr('href') || $el.attr('data-href') || $el.attr('data-url') || $el.attr('data-link') || '';
    if (!raw || raw.startsWith('#') || raw.startsWith('javascript:')) return;
    let abs = '';
    try {
      abs = new URL(raw, currentUrl).toString();
    } catch {
      return;
    }
    if (!isSafeExternalHttpUrl(abs) || abs === currentUrl) return;
    const lower = abs.toLowerCase();
    const txt = $el.text().replace(/\s+/g, ' ').trim().toLowerCase();
    const classAttr = ($el.attr('class') || '').toLowerCase();
    const isMessyDownloadBtn =
      classAttr.includes('download-btn') || classAttr.includes('download-button');

    // Ignore MessyCloud / wrapper UI chrome links
    if (
      txt === 'copy' ||
      txt === 'qr' ||
      txt === 'close' ||
      txt === 'login' ||
      txt === 'back to home' ||
      /\/(?:login|register|signup|privacy|terms|contact|dmca)(?:[/?#]|$)/i.test(lower)
    ) {
      return;
    }

    let score = 0;
    if (VIDEO_EXT_REGEX.test(lower)) score += 900;
    if (extractGoogleDriveFileId(abs)) score += 850;
    if (extractPixeldrainFileId(abs)) score += 820;
    if (/workers\.dev|r2\.dev|googleusercontent\.com/i.test(lower)) score += 780;
    if (KNOWN_DIRECT_MEDIA_HOSTS.some((h) => lower.includes(h))) score += 700;
    if (/\/(?:instant|zfile|wfile|fserver|ddl|download|out|go)(?:\/|\?|$)/i.test(lower)) score += 620;
    if (KNOWN_WRAPPER_OR_AD_HOSTS.some((h) => lower.includes(h))) score += 500;
    if (
      /\b(get\s*link|continue(?:\s+to\s+destination)?|direct\s*download|direct\s*link|instant\s*download|download\s*now|cloud\s*download|proceed|go\s*to\s*link|unlock\s*link|click\s*here)\b/i.test(
        txt
      ) ||
      /\[m\d+\]\s*direct/i.test(txt) ||
      txt === 'direct' ||
      isMessyDownloadBtn
    ) {
      score += 420;
    }
    if ($el.attr('id')?.match(/getlink|download|continue|btn-main/i) || isMessyDownloadBtn) {
      score += 260;
    }

    if (score >= 420) {
      scoredLinks.push({ url: abs, score });
    }
  });

  if (scoredLinks.length > 0) {
    scoredLinks.sort((a, b) => b.score - a.score);
    return { nextUrl: scoredLinks[0].url };
  }

  // 3. Inline JS redirect / safelink URL variables / Base64 atob payloads
  const jsPatterns: RegExp[] = [
    /(?:window|top|self)?\.?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i,
    /location\.(?:replace|assign)\(\s*["'](https?:\/\/[^"']+)["']\s*\)/i,
    /(?:var|let|const)\s+(?:link|url|go_url|redirectUrl|finalUrl|targetUrl|downloadUrl|href)\s*=\s*["'](https?:\/\/[^"']+)["']/i,
    /["']?(?:redirect_url|download_url|file_url|direct_url)["']?\s*:\s*["'](https?:\/\/[^"']+)["']/i,
  ];
  const unescaped = html.replace(/\\\//g, '/');
  for (const rx of jsPatterns) {
    const m = rx.exec(unescaped);
    if (m?.[1] && isSafeExternalHttpUrl(m[1]) && m[1] !== currentUrl) {
      if (!/\.(?:js|css|png|jpg|svg)(?:[?#]|$)/i.test(m[1])) {
        return { nextUrl: m[1] };
      }
    }
  }

  const atobMatches = Array.from(unescaped.matchAll(/atob\(\s*["']([A-Za-z0-9+/=_-]{16,1024})["']\s*\)/gi));
  for (const am of atobMatches) {
    const decoded = tryDecodeBase64Url(am[1]);
    if (decoded && decoded !== currentUrl) {
      return { nextUrl: decoded };
    }
  }

  // 4. Hidden-input interstitial / safelink / ad-timer forms (GET or POST)
  const forms = $('form').toArray();
  for (const formEl of forms) {
    const $form = $(formEl);
    const rawAction = ($form.attr('action') || currentUrl).trim();
    let actionUrl = currentUrl;
    try {
      actionUrl = new URL(rawAction, currentUrl).toString();
    } catch {
      continue;
    }
    if (!isSafeExternalHttpUrl(actionUrl)) continue;

    const method = ($form.attr('method') || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    const params = new URLSearchParams();
    let inputCount = 0;
    $form.find('input[name]').each((_, inp) => {
      const name = $(inp).attr('name');
      const val = $(inp).attr('value') ?? '';
      if (name) {
        params.append(name, val);
        inputCount++;
      }
    });

    const formIdOrClass = `${$form.attr('id') || ''} ${$form.attr('class') || ''} ${actionUrl}`.toLowerCase();
    const looksLikeInterstitialForm =
      inputCount > 0 &&
      (/landing|go|link|continue|safelink|redirect|ad_form|form|download|get/.test(formIdOrClass) ||
        params.has('newwpsafelink') ||
        params.has('ad_form_data') ||
        params.has('token') ||
        params.has('url') ||
        params.has('id'));

    if (looksLikeInterstitialForm) {
      if (method === 'GET') {
        const target = new URL(actionUrl);
        params.forEach((v, k) => target.searchParams.set(k, v));
        const finalAction = target.toString();
        if (isSafeExternalHttpUrl(finalAction) && finalAction !== currentUrl) {
          return { formSubmit: { url: finalAction, method: 'GET' } };
        }
      } else {
        return { formSubmit: { url: actionUrl, method: 'POST', body: params.toString() } };
      }
    }
  }

  // 5. Check for hard human-verification wall only if no automated target could be found
  const lowerHtml = html.toLowerCase();
  const hasHardCaptcha =
    lowerHtml.includes('g-recaptcha') ||
    lowerHtml.includes('cf-turnstile') ||
    lowerHtml.includes('h-captcha') ||
    lowerHtml.includes('just a moment...') ||
    lowerHtml.includes('verify you are human');

  return { blockedByCaptcha: hasHardCaptcha };
}

function getHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'link';
  }
}

function isBinaryMediaContentType(contentType: string, contentDisposition: string, url: string): boolean {
  const ct = contentType.toLowerCase();
  const cd = contentDisposition.toLowerCase();
  if (ct.startsWith('video/') || ct.startsWith('audio/')) return true;
  if (ct.includes('x-matroska') || ct.includes('mpegurl') || ct.includes('dash+xml')) return true;
  if (ct.includes('application/octet-stream') && !ct.includes('text/')) return true;
  if (cd.includes('attachment') && !ct.includes('text/html')) return true;
  if (VIDEO_EXT_REGEX.test(url) && !ct.includes('text/html') && !ct.includes('application/xhtml')) {
    return true;
  }
  return false;
}

function parseFilenameFromContentDisposition(cd: string): string | undefined {
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i.exec(cd);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return star[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  const plain = /filename\s*=\s*["']?([^"';\r\n]+)["']?/i.exec(cd);
  return plain?.[1]?.trim() || undefined;
}

const SAFE_DOWNLOAD_EXT_REGEX = /\.(mp4|mkv|webm|mov|avi|m4v)$/i;

/**
 * Sanitizes an upstream or user-supplied movie filename so Content-Disposition
 * cannot suffer path traversal, header injection, or dangerous extension spoofing.
 */
export function sanitizeMovieDownloadFilename(
  rawName?: string,
  mimeOrUrlHint?: string,
  fallbackTitle?: string
): string {
  const candidate = (rawName || fallbackTitle || 'movie').trim();
  // Take only final path segment if slashes are present
  const baseSegment = candidate.split(/[/\\]+/).pop() || 'movie';
  let cleaned = baseSegment
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/\.\.+/g, '.')
    .replace(/[<>:"/\\|?*;'`]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned || cleaned === '.') {
    cleaned = 'movie';
  }

  const extMatch = SAFE_DOWNLOAD_EXT_REGEX.exec(cleaned);
  const hintLower = (mimeOrUrlHint || '').toLowerCase();
  const preferredExt = hintLower.includes('matroska') || hintLower.includes('.mkv')
    ? '.mkv'
    : hintLower.includes('webm')
    ? '.webm'
    : '.mp4';

  let stem = extMatch ? cleaned.slice(0, -extMatch[0].length) : cleaned;
  // Strip any trailing untrusted extension (e.g. .html, .exe, .svg, .apk) only when ext was not an allowed media ext
  if (!extMatch) {
    stem = stem.replace(/\.[a-z0-9]{1,8}$/i, '');
  }
  stem = stem.trim() || 'movie';
  if (stem.length > 110) {
    stem = stem.slice(0, 110).trim();
  }
  const ext = extMatch ? extMatch[0].toLowerCase() : preferredExt;
  return `${stem}${ext}`;
}

/**
 * Multi-hop resolver: crosses 1TamilMV ad/shortener/safelink interstitial pages and
 * unwraps Google Drive (including >100MB virus-scan confirm forms) & Pixeldrain/hoster links
 * into a directly streamable URL + server-side CookieJar token.
 */
export async function resolveMultiHopDirectUrl(
  initialUrl: string,
  options: {
    referer?: string;
    maxHops?: number;
    timeoutMs?: number;
    fetcher?: HopFetcher;
    dnsChecker?: (url: string) => Promise<boolean>;
    skipCache?: boolean;
  } = {}
): Promise<MultiHopResolveResult> {
  const {
    referer,
    maxHops = 10,
    timeoutMs = 12_000,
    fetcher = defaultHopFetcher,
    dnsChecker,
    skipCache = false,
  } = options;

  const verifySafeUrl = async (candidateUrl: string): Promise<boolean> => {
    if (!isSafeExternalHttpUrl(candidateUrl)) return false;
    if (dnsChecker) return dnsChecker(candidateUrl);
    if (fetcher === defaultHopFetcher) return assertSafeExternalUrlWithDns(candidateUrl);
    return true;
  };

  if (!(await verifySafeUrl(initialUrl))) {
    return {
      ok: false,
      usedGDrive: false,
      needsRemux: false,
      hops: [],
      error: 'Unsafe or invalid external URL.',
    };
  }

  if (!skipCache && fetcher === defaultHopFetcher) {
    const saved = readJsonRecordMetaEntry<SavedDirectLinkEntry>(
      DIRECT_LINKS_JSON_FILE,
      initialUrl
    );
    if (
      saved &&
      saved.value?.finalUrl &&
      Date.now() - saved.savedAt < DIRECT_LINK_JSON_MAX_AGE_MS &&
      (await verifySafeUrl(saved.value.finalUrl))
    ) {
      const session = registerDirectStreamSession({
        finalUrl: saved.value.finalUrl,
        cookieHeader: saved.value.cookieHeader,
        referer: saved.value.referer,
        userAgent: saved.value.userAgent,
        filename: saved.value.filename,
        contentType: saved.value.contentType,
        contentLength: saved.value.contentLength,
        needsRemux: saved.value.needsRemux,
      });
      return {
        ok: true,
        finalUrl: saved.value.finalUrl,
        streamUrl: `/api/movies/direct-stream/${session.token}`,
        token: session.token,
        filename: saved.value.filename,
        sizeLabel: saved.value.sizeLabel,
        contentType: saved.value.contentType,
        contentLength: saved.value.contentLength,
        usedGDrive: saved.value.usedGDrive,
        needsRemux: saved.value.needsRemux,
        hops: saved.value.hops,
      };
    }
  }

  const sessionProfile = pickBrowserProfile();
  const sessionUa = sessionProfile.userAgent || getSessionDefaultUa();
  const jar = new SimpleCookieJar();
  const visited = new Set<string>();
  const hops: string[] = [];
  let currentUrl = stripTrackingParams(initialUrl);
  let currentReferer = referer && (await verifySafeUrl(referer)) ? referer : undefined;
  let pendingPost: { url: string; body: string } | null = null;
  let usedGDrive = false;
  let detectedFilename: string | undefined;
  let detectedSizeLabel: string | undefined;

  const deadline = Date.now() + timeoutMs;

  const finalizeDirectSuccess = (
    finalUrl: string,
    contentType?: string,
    contentLength?: number,
    explicitFilename?: string
  ): MultiHopResolveResult => {
    const cleanFinalUrl = stripTrackingParams(finalUrl);
    let urlInferredName: string | undefined;
    try {
      const seg = decodeURIComponent(new URL(cleanFinalUrl).pathname.split('/').pop() || '');
      if (seg && VIDEO_EXT_REGEX.test(seg)) urlInferredName = seg;
    } catch {
      // Ignore invalid URL
    }
    const finalName = explicitFilename || detectedFilename || urlInferredName;
    const computedSizeLabel =
      detectedSizeLabel ||
      (contentLength && Number.isFinite(contentLength) && contentLength > 0
        ? contentLength >= 1024 * 1024 * 1024
          ? `${(contentLength / (1024 * 1024 * 1024)).toFixed(2)} GB`
          : `${Math.max(1, Math.round(contentLength / (1024 * 1024)))} MB`
        : undefined);
    const lowerName = (finalName || cleanFinalUrl).toLowerCase();
    const needsRemux =
      lowerName.includes('.mkv') ||
      lowerName.includes('.avi') ||
      lowerName.includes('.ts') ||
      lowerName.includes('.m2ts') ||
      /\b(x265|hevc|h\.?265|10[\s-]?bit|hi10p|ac3|eac3|dts|truehd)\b/i.test(lowerName) ||
      (contentType || '').toLowerCase().includes('matroska') ||
      (contentType || '').toLowerCase().includes('video/mp2t');

    const session = registerDirectStreamSession({
      finalUrl: cleanFinalUrl,
      cookieHeader: jar.toHeader(cleanFinalUrl),
      referer: currentReferer,
      userAgent: sessionUa,
      filename: finalName,
      contentType,
      contentLength,
      needsRemux,
    });

    const result: MultiHopResolveResult = {
      ok: true,
      finalUrl: cleanFinalUrl,
      streamUrl: `/api/movies/direct-stream/${session.token}`,
      token: session.token,
      filename: finalName,
      sizeLabel: computedSizeLabel,
      contentType,
      contentLength,
      usedGDrive,
      needsRemux,
      hops,
    };
    if (!skipCache && fetcher === defaultHopFetcher) {
      writeJsonRecordEntry<SavedDirectLinkEntry>(
        DIRECT_LINKS_JSON_FILE,
        initialUrl,
        {
          finalUrl: cleanFinalUrl,
          cookieHeader: jar.toHeader(cleanFinalUrl),
          referer: currentReferer,
          userAgent: sessionUa,
          filename: finalName,
          sizeLabel: detectedSizeLabel,
          contentType,
          contentLength,
          usedGDrive,
          needsRemux,
          hops,
        },
        120
      );
    }
    return result;
  };

  let transientRetriesLeft = 2;

  for (let hop = 0; hop < maxHops; hop++) {
    if (Date.now() > deadline) {
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        transientFailure: true,
        fallbackOpenUrl: currentUrl,
        error: 'Timed out while crossing intermediate link pages.',
      };
    }

    if (!(await verifySafeUrl(currentUrl))) {
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe redirect hop.',
      };
    }

    const hostLabel = getHostLabel(currentUrl);
    if (hops[hops.length - 1] !== hostLabel) {
      hops.push(hostLabel);
    }

    // Fast path 0: unwrap redirect query param / base64 target without network hop
    if (!pendingPost) {
      const unwrapped = unwrapRedirectUrlParams(currentUrl);
      if (unwrapped && !visited.has(unwrapped)) {
        if (!(await verifySafeUrl(unwrapped))) {
          return {
            ok: false,
            usedGDrive,
            needsRemux: false,
            hops,
            error: 'Blocked unsafe redirect parameter target.',
          };
        }
        visited.add(currentUrl);
        currentReferer = currentUrl;
        currentUrl = unwrapped;
        continue;
      }
    }

    // Fast path 1: Pixeldrain /u/<id> -> /api/file/<id>?download (verify headers in hop loop)
    const pdId = extractPixeldrainFileId(currentUrl);
    if (pdId && !currentUrl.includes('/api/file/')) {
      const apiFileUrl = `https://pixeldrain.com/api/file/${pdId}?download`;
      currentReferer = currentUrl;
      currentUrl = apiFileUrl;
      if (!hops.includes('Pixeldrain Direct')) hops.push('Pixeldrain Direct');
      continue;
    }

    // Fast path 2: Google Drive file URL -> usercontent direct download endpoint
    const gdriveId = extractGoogleDriveFileId(currentUrl);
    if (gdriveId) {
      usedGDrive = true;
      if (!currentUrl.includes('drive.usercontent.google.com') && !currentUrl.includes('confirm=')) {
        currentReferer = currentUrl;
        currentUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(gdriveId)}&export=download&confirm=t`;
      }
    }

    const activeTargetUrl = pendingPost ? pendingPost.url : currentUrl;
    if (!(await verifySafeUrl(activeTargetUrl))) {
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        error: 'Blocked unsafe target host.',
      };
    }

    const visitKey = pendingPost ? `POST:${pendingPost.url}:${pendingPost.body}` : `GET:${currentUrl}`;
    if (visited.has(visitKey)) {
      break;
    }
    visited.add(visitKey);

    const remainingMs = Math.max(1500, deadline - Date.now());
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(8000, remainingMs));

    const prevPendingPost: { url: string; body: string } | null = pendingPost;
    let res: MockableFetchResponse;
    try {
      const reqHeaders = buildStealthHeaders({
        url: activeTargetUrl,
        referer: currentReferer,
        kind: 'html',
        profile: sessionProfile,
      });
      const cookieHdr = jar.toHeader(activeTargetUrl);
      if (cookieHdr) reqHeaders.Cookie = cookieHdr;
      if (pendingPost) {
        reqHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
        res = await fetcher(pendingPost.url, {
          method: 'POST',
          headers: reqHeaders,
          body: pendingPost.body,
          signal: ctrl.signal,
        });
        pendingPost = null;
      } else {
        res = await fetcher(currentUrl, {
          method: 'GET',
          headers: reqHeaders,
          signal: ctrl.signal,
        });
      }
    } catch (fetchErr) {
      clearTimeout(timer);
      const errMsg = fetchErr instanceof Error ? fetchErr.message : '';
      const isCooldownErr = /cooldown active/i.test(errMsg);
      if (!isCooldownErr && transientRetriesLeft > 0 && deadline - Date.now() > 1800) {
        transientRetriesLeft--;
        visited.delete(visitKey);
        if (prevPendingPost) pendingPost = prevPendingPost;
        await new Promise((r) => setTimeout(r, 450));
        hop--;
        continue;
      }
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        transientFailure: true,
        fallbackOpenUrl: currentUrl,
        error: isCooldownErr
          ? `${hostLabel} temporarily rate limited.`
          : `Failed to connect to ${hostLabel}.`,
      };
    } finally {
      clearTimeout(timer);
    }

    jar.ingestFromHeaders(res.headers, activeTargetUrl);

    // Handle 3xx redirects
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel?.().catch(() => {});
      if (!loc) break;
      try {
        const nextUrl = new URL(loc, currentUrl).toString();
        if (!(await verifySafeUrl(nextUrl))) {
          return {
            ok: false,
            usedGDrive,
            needsRemux: false,
            hops,
            error: 'Blocked unsafe redirect destination.',
          };
        }
        currentReferer = currentUrl;
        currentUrl = nextUrl;
        continue;
      } catch {
        break;
      }
    }

    const contentType = res.headers.get('content-type') || '';
    const contentDisposition = res.headers.get('content-disposition') || '';
    const lenRaw = res.headers.get('content-length');
    const contentLength = lenRaw ? Number(lenRaw) : undefined;
    const dispName = parseFilenameFromContentDisposition(contentDisposition);

    if (res.ok && isBinaryMediaContentType(contentType, contentDisposition, currentUrl)) {
      await res.body?.cancel?.().catch(() => {});
      return finalizeDirectSuccess(currentUrl, contentType, contentLength, dispName);
    }

    if (!res.ok && res.status >= 400) {
      await res.body?.cancel?.().catch(() => {});
      if (
        (res.status === 500 || res.status === 502 || res.status === 503) &&
        transientRetriesLeft > 0 &&
        deadline - Date.now() > 1500
      ) {
        transientRetriesLeft--;
        visited.delete(visitKey);
        if (prevPendingPost) pendingPost = prevPendingPost;
        await new Promise((r) => setTimeout(r, 420));
        hop--;
        continue;
      }
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        transientFailure: res.status === 429 || res.status >= 500,
        fallbackOpenUrl: currentUrl,
        error: `${hostLabel} returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, 750_000);

    // CyberLoom / StackMint intermittently returns "Database connection failed. Please check configuration."
    if (
      html.length < 4000 &&
      /database connection failed|too many requests|temporarily unavailable/i.test(html) &&
      transientRetriesLeft > 0 &&
      deadline - Date.now() > 1500
    ) {
      transientRetriesLeft--;
      visited.delete(visitKey);
      if (prevPendingPost) pendingPost = prevPendingPost;
      await new Promise((r) => setTimeout(r, 480));
      hop--;
      continue;
    }

    // Google Drive virus-scan confirmation HTML check
    if (
      currentUrl.includes('drive.google.com') ||
      currentUrl.includes('drive.usercontent.google.com') ||
      currentUrl.includes('docs.google.com')
    ) {
      usedGDrive = true;
      const gdriveParsed = parseGoogleDriveConfirmHtml(html, currentUrl);
      if (gdriveParsed.filename) detectedFilename = gdriveParsed.filename;
      if (gdriveParsed.sizeLabel) detectedSizeLabel = gdriveParsed.sizeLabel;
      if (gdriveParsed.downloadUrl && !visited.has(`GET:${gdriveParsed.downloadUrl}`)) {
        currentReferer = currentUrl;
        currentUrl = gdriveParsed.downloadUrl;
        if (!hops.includes('Google Drive Direct')) hops.push('Google Drive Direct');
        continue;
      }
    }

    const extracted = extractNextTargetFromInterstitialHtml(html, currentUrl);
    if (extracted.nextUrl) {
      currentReferer = currentUrl;
      currentUrl = extracted.nextUrl;
      continue;
    }
    if (extracted.formSubmit) {
      currentReferer = currentUrl;
      if (extracted.formSubmit.method === 'POST') {
        pendingPost = {
          url: extracted.formSubmit.url,
          body: extracted.formSubmit.body || '',
        };
        currentUrl = extracted.formSubmit.url;
      } else {
        currentUrl = extracted.formSubmit.url;
      }
      continue;
    }
    if (extracted.blockedByCaptcha) {
      return {
        ok: false,
        usedGDrive,
        needsRemux: false,
        hops,
        blockedByCaptcha: true,
        fallbackOpenUrl: currentUrl,
        error: `${hostLabel} requires human verification (CAPTCHA). Open link in browser or try another source.`,
      };
    }

    break;
  }

  return {
    ok: false,
    usedGDrive,
    needsRemux: false,
    hops,
    fallbackOpenUrl: currentUrl,
    error: 'Could not unwrap a direct video file from this link yet.',
  };
}
