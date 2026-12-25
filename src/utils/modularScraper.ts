import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';
import { fetchWithSniBypass } from './sniBypass.ts';
import { assertSafeExternalUrlWithDns } from './ssrfGuard.ts';
import {
  buildStealthHeaders,
  pickBrowserProfile,
  stripTrackingParams,
} from './stealthHttpClient.ts';
import { isSafeExternalHttpUrl } from './videoExtractor.ts';
import {
  discoverActiveMirrorOrigin,
  getCachedMirrorOrigin,
  isAllowedMirrorOrigin,
  recordDiscoveredMirror,
} from '../movies/domainMirrorManager.ts';

export interface ScraperSourceConfig {
  name?: string;
  url: string;
  itemSelector?: string;
  titleSelector?: string;
  linkSelector?: string;
  thumbnailSelector?: string;
}

export interface ScraperConfig {
  name: string;
  timeoutMs: number;
  maxRetries: number;
  userAgent: string;
  defaultReferer: string;
  sources?: ScraperSourceConfig[];
  listing?: {
    url: string;
    itemSelector: string;
    titleSelector: string;
    linkSelector: string;
    thumbnailSelector: string;
  };
  detail: {
    qualityLinkSelector: string;
    fallbackVideoSelector: string;
  };
  validation: {
    allowedExtensions: string[];
    checkContentType: boolean;
  };
}

export interface ScrapedItem {
  title: string;
  detailUrl: string;
  thumbnailUrl?: string;
  sourceType?: string;
}

export interface ScrapedQualityOption {
  qualityLabel: string;
  variantUrl: string;
  sizeLabel?: string;
  format?: string;
  priority?: number; // 1 = Direct Link (preferred), 2 = Torrent/Magnet (fallback)
}

export interface ResolvedMediaResult {
  finalUrl: string;
  headers: {
    'User-Agent': string;
    Referer: string;
  };
  contentType?: string;
  contentLength?: number;
  isValidVideo: boolean;
}

const MAX_SCRAPER_HTML_BYTES = 4 * 1024 * 1024;
const VALID_MAGNET_REGEX = /^magnet:\?xt=urn:btih:[a-fA-F0-9]{32,40}(?:&[^\r\n\0\s]*)?$/i;

const FALLBACK_ARCHIVE_ITEMS: ScrapedItem[] = [
  {
    title: '[TamilMV / Archive] Master (2021) [1080p HQ BluRay]',
    detailUrl: 'https://archive.org/details/feature_films',
    thumbnailUrl: 'https://archive.org/services/img/feature_films',
    sourceType: 'TamilMV Movies',
  },
  {
    title: '[Archive Feature Films] Night of the Living Dead (1968)',
    detailUrl: 'https://archive.org/details/night_of_the_living_dead',
    thumbnailUrl: 'https://archive.org/services/img/night_of_the_living_dead',
    sourceType: 'Archive Feature Films',
  },
  {
    title: '[Archive Feature Films] Plan 9 from Outer Space (1959)',
    detailUrl: 'https://archive.org/details/plan_9_from_outer_space_1959',
    thumbnailUrl: 'https://archive.org/services/img/plan_9_from_outer_space_1959',
    sourceType: 'Archive Feature Films',
  },
  {
    title: '[Archive Silent Films] Metropolis (1927)',
    detailUrl: 'https://archive.org/details/Metropolis1927_201606',
    thumbnailUrl: 'https://archive.org/services/img/Metropolis1927_201606',
    sourceType: 'Archive Silent Films',
  },
];

export function resolveScraperConfigPath(): string {
  return process.env.MX_SCRAPER_CONFIG_PATH
    ? path.resolve(process.env.MX_SCRAPER_CONFIG_PATH)
    : path.resolve(process.cwd(), 'scraperConfig.json');
}

export function getDefaultCleanScraperConfig(): ScraperConfig {
  return {
    name: 'MX Studio Media Scraper',
    timeoutMs: 15000,
    maxRetries: 3,
    userAgent: '',
    defaultReferer: '',
    sources: [],
    detail: {
      qualityLinkSelector: '',
      fallbackVideoSelector: '',
    },
    validation: {
      allowedExtensions: ['.mp4', '.mkv', '.webm', '.mov', '.ts', '.m4v', '.avi', '.m3u8'],
      checkContentType: false,
    },
  };
}

function sanitizeScraperConfigInput(
  raw: Partial<ScraperConfig> | null | undefined,
  base: ScraperConfig = getDefaultCleanScraperConfig()
): ScraperConfig {
  const timeoutRaw = Number(raw?.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.min(60_000, Math.max(2000, Math.round(timeoutRaw)))
    : base.timeoutMs;

  const retriesRaw = Number(raw?.maxRetries);
  const maxRetries = Number.isFinite(retriesRaw)
    ? Math.min(5, Math.max(0, Math.round(retriesRaw)))
    : base.maxRetries;

  const userAgent =
    typeof raw?.userAgent === 'string'
      ? raw.userAgent.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 512)
      : base.userAgent;

  const rawReferer = typeof raw?.defaultReferer === 'string' ? raw.defaultReferer.trim() : base.defaultReferer;
  const defaultReferer =
    rawReferer && isSafeExternalHttpUrl(rawReferer) ? rawReferer : '';

  const sourcesInput = Array.isArray(raw?.sources) ? raw.sources : base.sources || [];
  const sources: ScraperSourceConfig[] = [];
  for (const s of sourcesInput) {
    if (!s || typeof s.url !== 'string') continue;
    const url = s.url.trim();
    if (!url || !isSafeExternalHttpUrl(url)) continue;
    sources.push({
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 100) : 'Custom Source',
      url,
      ...(typeof s.itemSelector === 'string' && s.itemSelector.trim()
        ? { itemSelector: s.itemSelector.trim().slice(0, 400) }
        : {}),
      ...(typeof s.titleSelector === 'string' && s.titleSelector.trim()
        ? { titleSelector: s.titleSelector.trim().slice(0, 400) }
        : {}),
      ...(typeof s.linkSelector === 'string' && s.linkSelector.trim()
        ? { linkSelector: s.linkSelector.trim().slice(0, 400) }
        : {}),
      ...(typeof s.thumbnailSelector === 'string' && s.thumbnailSelector.trim()
        ? { thumbnailSelector: s.thumbnailSelector.trim().slice(0, 400) }
        : {}),
    });
    if (sources.length >= 25) break;
  }

  const allowedExtInput = Array.isArray(raw?.validation?.allowedExtensions)
    ? raw.validation.allowedExtensions
    : base.validation.allowedExtensions;
  const allowedExtensions = allowedExtInput
    .map((ext) => (typeof ext === 'string' ? ext.trim().toLowerCase() : ''))
    .filter((ext) => /^\.[a-z0-9]{1,8}$/.test(ext))
    .slice(0, 20);

  return {
    name:
      typeof raw?.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 120)
        : base.name,
    timeoutMs,
    maxRetries,
    userAgent,
    defaultReferer,
    sources,
    detail: {
      qualityLinkSelector:
        typeof raw?.detail?.qualityLinkSelector === 'string'
          ? raw.detail.qualityLinkSelector.trim().slice(0, 600)
          : base.detail.qualityLinkSelector,
      fallbackVideoSelector:
        typeof raw?.detail?.fallbackVideoSelector === 'string'
          ? raw.detail.fallbackVideoSelector.trim().slice(0, 600)
          : base.detail.fallbackVideoSelector,
    },
    validation: {
      allowedExtensions:
        allowedExtensions.length > 0 ? allowedExtensions : base.validation.allowedExtensions,
      checkContentType:
        typeof raw?.validation?.checkContentType === 'boolean'
          ? raw.validation.checkContentType
          : base.validation.checkContentType,
    },
  };
}

export function loadScraperConfig(): ScraperConfig {
  const defaults = getDefaultCleanScraperConfig();
  try {
    const configPath = resolveScraperConfigPath();
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<ScraperConfig>;
      return sanitizeScraperConfigInput(parsed, defaults);
    }
  } catch {
    // fallback to clean defaults
  }
  return defaults;
}

export function saveScraperConfig(patch: Partial<ScraperConfig>): ScraperConfig {
  const current = loadScraperConfig();
  const next = sanitizeScraperConfigInput({ ...current, ...patch }, current);
  const configPath = resolveScraperConfigPath();
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmpPath, configPath);
  return next;
}

export function resetScraperConfig(): ScraperConfig {
  const clean = getDefaultCleanScraperConfig();
  const configPath = resolveScraperConfigPath();
  const dir = path.dirname(configPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmpPath, configPath);
  return clean;
}

interface SafeFetchResponse {
  status: number;
  finalUrl: string;
  headers: Headers;
  data: string;
}

async function fetchSafeWithRetry(
  url: string,
  config: ScraperConfig,
  options: {
    method?: 'GET' | 'HEAD';
    headers?: Record<string, string>;
    skipBody?: boolean;
  } = {},
  retriesLeft = Math.min(config.maxRetries, 2)
): Promise<SafeFetchResponse> {
  const cleanUrl = stripTrackingParams(url);
  if (!(await assertSafeExternalUrlWithDns(cleanUrl))) {
    throw new Error('Blocked unsafe destination URL.');
  }

  const method = options.method || 'GET';
  const parsed = new URL(cleanUrl);
  const profile = pickBrowserProfile(parsed.hostname);
  const safeExtra: Record<string, string> = {};
  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      if (k && v && !/[\r\n\0:]/.test(k)) {
        safeExtra[k.trim()] = v.replace(/[\r\n\0]+/g, ' ').trim();
      }
    }
  }
  const baseHeaders = {
    ...buildStealthHeaders({
      url: cleanUrl,
      referer: isSafeExternalHttpUrl(config.defaultReferer) ? config.defaultReferer : undefined,
      kind: 'html',
      profile,
    }),
    ...safeExtra,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs || 12_000, 15_000));

  try {
    let currentUrl = cleanUrl;
    for (let hop = 0; hop <= 5; hop++) {
      if (!(await assertSafeExternalUrlWithDns(currentUrl))) {
        throw new Error('Blocked unsafe destination URL.');
      }

      const res = await fetchWithSniBypass(currentUrl, {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: baseHeaders,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === 5) {
          throw new Error('Too many or invalid redirects.');
        }
        currentUrl = stripTrackingParams(new URL(location, currentUrl).toString());
        continue;
      }

      if (!res.ok && res.status !== 206) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`HTTP ${res.status}`);
      }

      let data = '';
      if (!options.skipBody && method !== 'HEAD' && res.body) {
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        try {
          while (total < MAX_SCRAPER_HTML_BYTES) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            const remaining = MAX_SCRAPER_HTML_BYTES - total;
            const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
            chunks.push(Buffer.from(slice));
            total += slice.byteLength;
            if (value.byteLength > remaining) break;
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        data = Buffer.concat(chunks).toString('utf8');
      } else {
        await res.body?.cancel().catch(() => {});
      }

      return {
        status: res.status,
        finalUrl: currentUrl,
        headers: res.headers,
        data,
      };
    }
    throw new Error('Too many redirects.');
  } catch (err) {
    if (err instanceof Error && err.message.includes('Blocked unsafe')) {
      throw err;
    }
    if (retriesLeft > 0) {
      const jitter = Math.floor(Math.random() * 350);
      await new Promise((r) => setTimeout(r, 900 * (Math.min(config.maxRetries, 2) - retriesLeft + 1) + jitter));
      return fetchSafeWithRetry(cleanUrl, config, options, retriesLeft - 1);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function scrapeSingleSourceUrl(
  sourceUrl: string,
  sourceName: string,
  config: ScraperConfig,
  itemSel?: string,
  titleSel?: string,
  linkSel?: string,
  thumbSel?: string
): Promise<ScrapedItem[]> {
  try {
    const res = await fetchSafeWithRetry(sourceUrl, config);
    const html = res.data;
    const $ = cheerio.load(html);

    const items: ScrapedItem[] = [];
    const baseParsed = new URL(res.finalUrl);

    const itemSelector =
      itemSel || 'article, .ipsDataItem, .cTopicList, .row, .item, .item-ia, li, div[data-id]';
    const titleSelector =
      titleSel || 'h3.ipsType_reset a, .ipsDataItem_title a, a[href*="topic"], .ttl, h2, h3, h4, a';
    const linkSelector = linkSel || 'a';
    const thumbnailSelector = thumbSel || 'img';

    let $elements = $(itemSelector);
    if ($elements.length === 0) {
      $elements = $('a[href]').has('img, h2, h3, .title');
    }
    if ($elements.length === 0) {
      $elements = $('a[href]');
    }

    const seenUrls = new Set<string>();

    $elements.each((_, el) => {
      const $el = $(el);
      const $titleEl = $el.find(titleSelector).first();
      const title =
        $titleEl.text().trim() ||
        $el.attr('title') ||
        $el.text().trim() ||
        'Media Item';

      let href = $el.find(linkSelector).attr('href') || $el.attr('href');
      if (!href && $titleEl.is('a')) {
        href = $titleEl.attr('href');
      }

      if (!href || href.startsWith('#')) return;
      const trimmedHref = href.trim();
      let detailUrl = '';
      try {
        detailUrl = new URL(trimmedHref, baseParsed.href).toString();
      } catch {
        return;
      }
      if (!isSafeExternalHttpUrl(detailUrl)) return;

      if (seenUrls.has(detailUrl)) return;
      seenUrls.add(detailUrl);

      const $img = $el.find(thumbnailSelector).first();
      const rawThumb =
        $img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy-src') || '';
      let thumbnailUrl: string | undefined;
      if (rawThumb.trim()) {
        try {
          const resolvedThumb = new URL(rawThumb.trim(), baseParsed.href).toString();
          if (isSafeExternalHttpUrl(resolvedThumb)) {
            thumbnailUrl = resolvedThumb;
          }
        } catch {
          // Ignore malformed thumbnail URL
        }
      }

      if (detailUrl && title.length > 2) {
        items.push({
          title: `[${sourceName}] ${title}`,
          detailUrl,
          thumbnailUrl,
          sourceType: sourceName,
        });
      }
    });

    return items;
  } catch {
    return [];
  }
}

/**
 * Step 1: Fetch listing page(s) and extract items across multiple configured sources concurrently
 */
export async function scrapeListingPage(targetUrl?: string): Promise<ScrapedItem[]> {
  const config = loadScraperConfig();

  if (targetUrl) {
    if (!(await assertSafeExternalUrlWithDns(targetUrl))) {
      throw new Error('Blocked unsafe destination URL.');
    }
    const customItems = await scrapeSingleSourceUrl(targetUrl, 'CustomSource', config);
    if (customItems.length > 0) return customItems;
  }

  const rawSources =
    config.sources && config.sources.length > 0
      ? config.sources
      : [
          {
            name: 'TamilMV Movies',
            url: config.listing?.url || `${getCachedMirrorOrigin('tamilmv')}/`,
          },
        ];

  const activeTmvOrigin = rawSources.some(
    (s) => /tamilmv/i.test(s.name || '') || isAllowedMirrorOrigin('tamilmv', s.url)
  )
    ? await discoverActiveMirrorOrigin('tamilmv', { timeoutMs: 3600 }).catch(() =>
        getCachedMirrorOrigin('tamilmv')
      )
    : getCachedMirrorOrigin('tamilmv');

  const sources = rawSources.map((src) => {
    if (/tamilmv/i.test(src.name || '') || isAllowedMirrorOrigin('tamilmv', src.url)) {
      return { ...src, url: `${activeTmvOrigin}/` };
    }
    return src;
  });

  const results = await Promise.allSettled(
    sources.map((src) =>
      scrapeSingleSourceUrl(
        src.url,
        src.name || 'Source',
        config,
        src.itemSelector,
        src.titleSelector,
        src.linkSelector,
        src.thumbnailSelector
      ).then((items) => {
        if (items.length > 0 && isAllowedMirrorOrigin('tamilmv', items[0].detailUrl)) {
          void recordDiscoveredMirror('tamilmv', items[0].detailUrl, 'html');
        }
        return items;
      })
    )
  );

  const mergedItems: ScrapedItem[] = [];
  const seenDetailUrls = new Set<string>();

  for (const res of results) {
    if (res.status === 'fulfilled') {
      for (const item of res.value) {
        if (!seenDetailUrls.has(item.detailUrl)) {
          seenDetailUrls.add(item.detailUrl);
          mergedItems.push(item);
        }
      }
    }
  }

  for (const fallback of FALLBACK_ARCHIVE_ITEMS) {
    if (!seenDetailUrls.has(fallback.detailUrl)) {
      seenDetailUrls.add(fallback.detailUrl);
      mergedItems.push(fallback);
    }
  }

  return mergedItems.slice(0, 80);
}

/**
 * Step 2: Follow detail page and auto-discover variants, explicitly labeling [Direct] vs [Torrent] and prioritizing Direct
 */
export async function scrapeDetailVariants(detailUrl: string): Promise<ScrapedQualityOption[]> {
  if (!(await assertSafeExternalUrlWithDns(detailUrl))) {
    throw new Error('Blocked unsafe detail URL.');
  }

  const config = loadScraperConfig();
  const variants: ScrapedQualityOption[] = [];

  if (detailUrl.includes('archive.org/details/')) {
    const match = detailUrl.match(/\/details\/([^/?#]+)/);
    if (match && match[1]) {
      const identifier = encodeURIComponent(match[1]);
      variants.push(
        {
          qualityLabel: '1080p BluRay [Direct Link]',
          variantUrl: `https://archive.org/download/${identifier}/${identifier}.mp4`,
          format: 'mp4',
          priority: 1,
        },
        {
          qualityLabel: '720p WEB-DL [Direct Link]',
          variantUrl: `https://archive.org/download/${identifier}/${identifier}_512kb.mp4`,
          format: 'mp4',
          priority: 1,
        }
      );
    }
  }

  try {
    const res = await fetchSafeWithRetry(detailUrl, config);
    const html = res.data;
    const $ = cheerio.load(html);
    const baseParsed = new URL(res.finalUrl);

    $('a[href], video source, source').each((_, el) => {
      const $el = $(el);
      const href = ($el.attr('href') || $el.attr('src') || '').trim();
      const text = $el.text().trim() || $el.attr('title') || $el.attr('label') || '';
      if (!href) return;

      const lowerHref = href.toLowerCase();
      const isMagnet = lowerHref.startsWith('magnet:');
      if (isMagnet) {
        if (!VALID_MAGNET_REGEX.test(href)) return;
      }

      const isMedia =
        config.validation.allowedExtensions.some((ext) => lowerHref.includes(ext)) ||
        lowerHref.includes('download') ||
        lowerHref.includes('file') ||
        lowerHref.includes('stream') ||
        isMagnet ||
        lowerHref.includes('pixeldrain') ||
        lowerHref.includes('gdrive') ||
        $el.is('source');

      if (!isMedia) return;

      let variantUrl = '';
      if (isMagnet) {
        variantUrl = href;
      } else {
        try {
          variantUrl = new URL(href, baseParsed.href).toString();
        } catch {
          return;
        }
        if (!isSafeExternalHttpUrl(variantUrl)) return;
      }

      const priority = isMagnet ? 2 : 1;

      let qualityLabel = '1080p BluRay [Direct Link]';
      const lower = `${text} ${href}`.toLowerCase();
      if (isMagnet) {
        qualityLabel = 'Torrent Magnet Link [Torrent Link Fallback]';
      } else if (lower.includes('2160p') || lower.includes('4k')) {
        qualityLabel = '4K 2160p HDR [Direct Link]';
      } else if (lower.includes('1080p')) {
        qualityLabel = '1080p BluRay [Direct Link]';
      } else if (lower.includes('720p')) {
        qualityLabel = '720p WEB-DL [Direct Link]';
      } else if (lower.includes('480p')) {
        qualityLabel = '480p SD [Direct Link]';
      } else if (lower.includes('pixeldrain') || lower.includes('gdrive')) {
        qualityLabel = 'High-Speed Mirror [Direct Link]';
      } else {
        qualityLabel = 'Media Stream [Direct Link]';
      }

      variants.push({
        qualityLabel,
        variantUrl,
        sizeLabel: text.match(/([\d.]+\s*(?:GB|MB|GiB|MiB))/i)?.[1],
        format: isMagnet ? 'magnet' : href.split('.').pop()?.split('?')[0] || 'mp4',
        priority,
      });
    });
  } catch {
    // ignore fetch error if archive fallback already populated variants
  }

  const seen = new Set<string>();
  const filtered = variants.filter((v) => {
    if (seen.has(v.variantUrl)) return false;
    seen.add(v.variantUrl);
    return true;
  });

  return filtered.sort((a, b) => (a.priority || 1) - (b.priority || 1));
}

/**
 * Step 3: Follow quality link through safe validated redirects and inspect final media URL
 */
export async function resolveDirectMediaUrl(
  variantUrl: string,
  customReferer?: string
): Promise<ResolvedMediaResult> {
  const config = loadScraperConfig();
  const safeCustomReferer =
    customReferer && (await assertSafeExternalUrlWithDns(customReferer))
      ? customReferer
      : undefined;

  const effectiveUserAgent = config.userAgent.trim() || pickBrowserProfile().userAgent;

  if (variantUrl.startsWith('magnet:')) {
    if (!VALID_MAGNET_REGEX.test(variantUrl)) {
      throw new Error('Blocked invalid magnet URL.');
    }
    return {
      finalUrl: variantUrl,
      headers: {
        'User-Agent': effectiveUserAgent,
        Referer: safeCustomReferer || (isSafeExternalHttpUrl(config.defaultReferer) ? config.defaultReferer : ''),
      },
      isValidVideo: true,
    };
  }

  if (!(await assertSafeExternalUrlWithDns(variantUrl))) {
    throw new Error('Blocked unsafe destination URL.');
  }

  const referer = safeCustomReferer || new URL(variantUrl).origin;

  try {
    const headRes = await fetchSafeWithRetry(
      variantUrl,
      config,
      {
        method: 'HEAD',
        headers: { Referer: referer },
        skipBody: true,
      },
      0
    ).catch(async () => {
      return await fetchSafeWithRetry(
        variantUrl,
        config,
        {
          method: 'GET',
          headers: { Referer: referer, Range: 'bytes=0-1023' },
          skipBody: true,
        },
        0
      );
    });

    const finalUrl = headRes.finalUrl || variantUrl;
    const contentType = headRes.headers.get('content-type') || '';
    const contentLength = Number(headRes.headers.get('content-length') || 0);

    const lowerUrl = finalUrl.toLowerCase();
    const hasValidExt = config.validation.allowedExtensions.some((ext) => lowerUrl.includes(ext));
    const isVideoMime =
      contentType.includes('video') ||
      contentType.includes('octet-stream') ||
      contentType.includes('mp4') ||
      contentType.includes('matroska');

    const isValidVideo = hasValidExt || !config.validation.checkContentType || isVideoMime;

    return {
      finalUrl,
      headers: {
        'User-Agent': effectiveUserAgent,
        Referer: referer,
      },
      contentType,
      contentLength,
      isValidVideo,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('Blocked unsafe')) {
      throw err;
    }
    return {
      finalUrl: variantUrl,
      headers: {
        'User-Agent': effectiveUserAgent,
        Referer: referer,
      },
      isValidVideo: true,
    };
  }
}
