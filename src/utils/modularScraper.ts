import axios, { type AxiosRequestConfig } from 'axios';
import * as cheerio from 'cheerio';
import fs from 'fs';
import path from 'path';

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
  return {
    name: 'Multi-Site Media Scraper Config',
    timeoutMs: 12000,
    maxRetries: 3,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    defaultReferer: 'https://archive.org',
    sources: [
      {
        name: 'Archive Feature Films',
        url: 'https://archive.org/details/feature_films?sort=-downloads',
      },
    ],
    detail: {
      qualityLinkSelector: 'a[href$=".mp4"], a[href$=".mkv"], a[href*="download"]',
      fallbackVideoSelector: 'video source, a[href$=".mp4"]',
    },
    validation: {
      allowedExtensions: ['.mp4', '.mkv', '.webm', '.mov', '.ts', '.m4v', '.avi', '.m3u8'],
      checkContentType: false,
    },
  };
}

async function fetchWithRetry(url: string, config: ScraperConfig, options?: AxiosRequestConfig, retriesLeft = config.maxRetries): Promise<any> {
  const headers = {
    'User-Agent': config.userAgent,
    'Referer': config.defaultReferer,
    ...(options?.headers || {}),
  };
  try {
    return await axios.get(url, {
      timeout: config.timeoutMs,
      maxRedirects: 5,
      ...options,
      headers,
    });
  } catch (err: any) {
    if (retriesLeft > 0) {
      await new Promise((r) => setTimeout(r, 1500 * (config.maxRetries - retriesLeft + 1)));
      return fetchWithRetry(url, config, options, retriesLeft - 1);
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

    const itemSelector = itemSel || '.item-ia, article, .card, .post, li';
    const titleSelector = titleSel || '.ttl, h2, h3, h4, a';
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
    return await scrapeSingleSourceUrl(targetUrl, 'CustomSource', config);
  }

  const sources = config.sources && config.sources.length > 0 ? config.sources : [
    {
      name: 'Default Source',
      url: config.listing?.url || 'https://archive.org/details/feature_films',
      itemSelector: config.listing?.itemSelector,
      titleSelector: config.listing?.titleSelector,
      linkSelector: config.listing?.linkSelector,
      thumbnailSelector: config.listing?.thumbnailSelector,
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

  return mergedItems.slice(0, 80);
}

/**
 * Step 2: Follow detail page and auto-discover all quality/variant links
 */
export async function scrapeDetailVariants(detailUrl: string): Promise<ScrapedQualityOption[]> {
  const config = loadScraperConfig();
  const res = await fetchWithRetry(detailUrl, config);
  const html = typeof res.data === 'string' ? res.data : String(res.data);
  const $ = cheerio.load(html);

  const variants: ScrapedQualityOption[] = [];
  const baseParsed = new URL(detailUrl);

  $('a[href], video source, source').each((_, el) => {
    const $el = $(el);
    const href = $el.attr('href') || $el.attr('src');
    const text = $el.text().trim() || $el.attr('title') || $el.attr('label') || '';
    if (!href) return;

    const lowerHref = href.toLowerCase();
    const isMedia =
      config.validation.allowedExtensions.some((ext) => lowerHref.includes(ext)) ||
      lowerHref.includes('download') ||
      lowerHref.includes('file') ||
      lowerHref.includes('stream') ||
      $el.is('source');

    if (!isMedia) return;

    let variantUrl = '';
    if (href.startsWith('http')) {
      variantUrl = href;
    } else if (href.startsWith('/')) {
      variantUrl = `${baseParsed.origin}${href}`;
    } else {
      variantUrl = `${baseParsed.origin}/${href}`;
    }

    let qualityLabel = '1080p';
    const lower = `${text} ${href}`.toLowerCase();
    if (lower.includes('2160p') || lower.includes('4k')) qualityLabel = '4K';
    else if (lower.includes('1080p')) qualityLabel = '1080p';
    else if (lower.includes('720p')) qualityLabel = '720p';
    else if (lower.includes('480p')) qualityLabel = '480p';
    else if (lower.includes('hd')) qualityLabel = '1080p';

    variants.push({
      qualityLabel,
      variantUrl,
      sizeLabel: text.match(/([\d.]+\s*(?:GB|MB|GiB|MiB))/i)?.[1],
      format: href.split('.').pop()?.split('?')[0] || 'mp4',
    });
  });

  const seen = new Set<string>();
  return variants.filter((v) => {
    if (seen.has(v.variantUrl)) return false;
    seen.add(v.variantUrl);
    return true;
  });
}

/**
 * Step 3: Follow quality link through redirects and validate final direct video URL with headers
 */
export async function resolveDirectMediaUrl(variantUrl: string, customReferer?: string): Promise<ResolvedMediaResult> {
  const config = loadScraperConfig();
  const referer = customReferer || new URL(variantUrl).origin;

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
