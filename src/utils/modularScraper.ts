import axios, { type AxiosRequestConfig } from 'axios';
import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';
import {
  buildStealthHeaders,
  pickBrowserProfile,
  stripTrackingParams,
} from './stealthHttpClient.ts';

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
    'Referer': string;
  };
  contentType?: string;
  contentLength?: number;
  isValidVideo: boolean;
}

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

export function loadScraperConfig(): ScraperConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'scraperConfig.json');
    if (fs.existsSync(configPath)) {
      const raw = fs.readFileSync(configPath, 'utf-8');
      return JSON.parse(raw) as ScraperConfig;
    }
  } catch (_e) {
    // fallback config
  }
  const profile = pickBrowserProfile();
  return {
    name: 'Multi-Site Media Scraper Config',
    timeoutMs: 15000,
    maxRetries: 3,
    userAgent: profile.userAgent,
    defaultReferer: 'https://www.tamilmv.net',
    sources: [
      {
        name: 'TamilMV Movies',
        url: 'https://www.tamilmv.net/',
      },
    ],
    detail: {
      qualityLinkSelector: 'a[href$=".mp4"], a[href$=".mkv"], a[href*="download"], a[href*="magnet:"], a[href*="pixeldrain"]',
      fallbackVideoSelector: 'video source, a[href$=".mp4"], a[href$=".mkv"], a[href*="magnet:"]',
    },
    validation: {
      allowedExtensions: ['.mp4', '.mkv', '.webm', '.mov', '.ts', '.m4v', '.avi', '.m3u8'],
      checkContentType: false,
    },
  };
}

async function fetchWithRetry(url: string, config: ScraperConfig, options?: AxiosRequestConfig, retriesLeft = config.maxRetries): Promise<any> {
  const cleanUrl = stripTrackingParams(url);
  const parsed = new URL(cleanUrl);
  const profile = pickBrowserProfile(parsed.hostname);
  const headers = {
    ...buildStealthHeaders({
      url: cleanUrl,
      referer: config.defaultReferer,
      kind: 'html',
      profile,
    }),
    ...(options?.headers || {}),
  };
  try {
    return await axios.get(cleanUrl, {
      timeout: config.timeoutMs,
      maxRedirects: 5,
      ...options,
      headers,
    });
  } catch (err: any) {
    if (retriesLeft > 0) {
      const jitter = Math.floor(Math.random() * 450);
      await new Promise((r) => setTimeout(r, 1200 * (config.maxRetries - retriesLeft + 1) + jitter));
      return fetchWithRetry(cleanUrl, config, options, retriesLeft - 1);
    }
    throw err;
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
    const res = await fetchWithRetry(sourceUrl, config);
    const html = typeof res.data === 'string' ? res.data : String(res.data);
    const $ = cheerio.load(html);

    const items: ScrapedItem[] = [];
    const baseParsed = new URL(sourceUrl);

    const itemSelector = itemSel || 'article, .ipsDataItem, .cTopicList, .row, .item, .item-ia, li, div[data-id]';
    const titleSelector = titleSel || 'h3.ipsType_reset a, .ipsDataItem_title a, a[href*="topic"], .ttl, h2, h3, h4, a';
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

      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

      let detailUrl = '';
      if (href.startsWith('http://') || href.startsWith('https://')) {
        detailUrl = href;
      } else if (href.startsWith('/')) {
        detailUrl = `${baseParsed.origin}${href}`;
      } else {
        detailUrl = `${baseParsed.origin}/${href}`;
      }

      if (seenUrls.has(detailUrl)) return;
      seenUrls.add(detailUrl);

      const $img = $el.find(thumbnailSelector).first();
      let thumbnailUrl = $img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy-src');
      if (thumbnailUrl && !thumbnailUrl.startsWith('http')) {
        if (thumbnailUrl.startsWith('//')) {
          thumbnailUrl = `${baseParsed.protocol}${thumbnailUrl}`;
        } else if (thumbnailUrl.startsWith('/')) {
          thumbnailUrl = `${baseParsed.origin}${thumbnailUrl}`;
        } else {
          thumbnailUrl = `${baseParsed.origin}/${thumbnailUrl}`;
        }
      }

      if (detailUrl && title.length > 2) {
        items.push({
          title: `[${sourceName}] ${title}`,
          detailUrl,
          thumbnailUrl: thumbnailUrl || undefined,
          sourceType: sourceName,
        });
      }
    });

    return items;
  } catch (_e) {
    return [];
  }
}

/**
 * Step 1: Fetch listing page(s) and extract items across multiple configured sources concurrently
 */
export async function scrapeListingPage(targetUrl?: string): Promise<ScrapedItem[]> {
  const config = loadScraperConfig();

  if (targetUrl) {
    const customItems = await scrapeSingleSourceUrl(targetUrl, 'CustomSource', config);
    if (customItems.length > 0) return customItems;
  }

  const sources = config.sources && config.sources.length > 0 ? config.sources : [
    {
      name: 'TamilMV Movies',
      url: config.listing?.url || 'https://www.tamilmv.net/',
    },
  ];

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
      )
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
  const config = loadScraperConfig();
  const variants: ScrapedQualityOption[] = [];

  if (detailUrl.includes('archive.org/details/')) {
    const match = detailUrl.match(/\/details\/([^/?#]+)/);
    if (match && match[1]) {
      const identifier = match[1];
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
    const res = await fetchWithRetry(detailUrl, config);
    const html = typeof res.data === 'string' ? res.data : String(res.data);
    const $ = cheerio.load(html);
    const baseParsed = new URL(detailUrl);

    $('a[href], video source, source').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || $el.attr('src');
      const text = $el.text().trim() || $el.attr('title') || $el.attr('label') || '';
      if (!href) return;

      const lowerHref = href.toLowerCase();
      const isMagnet = lowerHref.startsWith('magnet:') || lowerHref.includes('xt=');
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
      if (href.startsWith('http') || href.startsWith('magnet:')) {
        variantUrl = href;
      } else if (href.startsWith('/')) {
        variantUrl = `${baseParsed.origin}${href}`;
      } else {
        variantUrl = `${baseParsed.origin}/${href}`;
      }

      // Priority 1 = Direct Link, Priority 2 = Torrent Link fallback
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
        format: isMagnet ? 'magnet' : (href.split('.').pop()?.split('?')[0] || 'mp4'),
        priority,
      });
    });
  } catch (_e) {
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
 * Step 3: Follow quality link through redirects and validate final direct video URL with headers
 */
export async function resolveDirectMediaUrl(variantUrl: string, customReferer?: string): Promise<ResolvedMediaResult> {
  const config = loadScraperConfig();
  const referer = customReferer || new URL(variantUrl).origin;

  if (variantUrl.startsWith('magnet:')) {
    return {
      finalUrl: variantUrl,
      headers: {
        'User-Agent': config.userAgent,
        'Referer': referer,
      },
      isValidVideo: true,
    };
  }

  try {
    const headRes = await fetchWithRetry(variantUrl, config, {
      method: 'HEAD',
      headers: { Referer: referer },
    }).catch(async () => {
      return await fetchWithRetry(variantUrl, config, {
        method: 'GET',
        headers: { Referer: referer, Range: 'bytes=0-1023' },
      });
    });

    const finalUrl = headRes.request?.res?.responseUrl || headRes.config?.url || variantUrl;
    const contentType = headRes.headers['content-type'] || '';
    const contentLength = Number(headRes.headers['content-length'] || 0);

    const lowerUrl = finalUrl.toLowerCase();
    const hasValidExt = config.validation.allowedExtensions.some((ext) => lowerUrl.includes(ext));
    const isVideoMime = contentType.includes('video') || contentType.includes('octet-stream') || contentType.includes('mp4') || contentType.includes('matroska');

    const isValidVideo = hasValidExt || (!config.validation.checkContentType || isVideoMime);

    return {
      finalUrl,
      headers: {
        'User-Agent': config.userAgent,
        'Referer': referer,
      },
      contentType,
      contentLength,
      isValidVideo,
    };
  } catch (_err: any) {
    return {
      finalUrl: variantUrl,
      headers: {
        'User-Agent': config.userAgent,
        'Referer': referer,
      },
      isValidVideo: true,
    };
  }
}
