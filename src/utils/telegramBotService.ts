import crypto from 'crypto';
import type express from 'express';
import { Bot } from 'node-telegram-bot-api';
import type { Update } from 'node-telegram-bot-api/types';
import {
  assertSafeExternalUrlWithDns,
  sanitizeErrorMessage,
} from './ssrfGuard.ts';
import { isSafeExternalHttpUrl } from './videoExtractor.ts';
import {
  getLinkIndexStats,
  lookupIndexedMovieLink,
  markIndexedMovieLinkExpired,
  pauseBackgroundLinkIndexer,
  type IndexedMovieLinkEntry,
  type LinkIndexStats,
} from '../movies/movieLinkIndexServer.ts';
import {
  getMasterRecordById,
  searchMasterDatabase,
} from '../movies/tamilMovieDatabase.ts';

const CHAT_ID_PATTERN = /^-?\d{1,20}$/;
const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;
const MOVIE_ID_PATTERN = /^[A-Za-z0-9:_-]{2,80}$/;
const SEEN_UPDATE_TTL_MS = 5 * 60 * 1000;
const MAX_SEEN_UPDATES = 2000;
const MAX_TELEGRAM_TEXT_LEN = 3800;

export type TelegramBotMode = 'off' | 'polling' | 'webhook';

export interface TelegramBotStatusSnapshot {
  configured: boolean;
  mode: TelegramBotMode;
  running: boolean;
  allowedChatsCount: number;
  webhookReady: boolean;
  adminApiEnabled: boolean;
  lastError: string;
}

export interface TelegramBotServiceDeps {
  onRefreshMovie?: (movieId: string) => Promise<IndexedMovieLinkEntry | null>;
}

interface SeenUpdateTracker {
  isDuplicate: (updateId: number, now?: number) => boolean;
  clear: () => void;
}

export interface PerChatRateLimiter {
  allow: (chatId: string | number, now?: number) => boolean;
  clear: () => void;
}

export function parseAllowedChatIds(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw || typeof raw !== 'string') return result;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (CHAT_ID_PATTERN.test(trimmed)) {
      result.add(trimmed);
    }
  }
  return result;
}

export function isChatAuthorized(
  chatId: string | number | undefined | null,
  allowedChatIds: Set<string>
): boolean {
  if (chatId === undefined || chatId === null) return false;
  const normalized = String(chatId).trim();
  if (!CHAT_ID_PATTERN.test(normalized)) return false;
  // Deny-by-default: require explicit allowlist entries
  if (allowedChatIds.size === 0) return false;
  return allowedChatIds.has(normalized);
}

export function isValidWebhookSecret(secret?: string): boolean {
  if (!secret || typeof secret !== 'string') return false;
  return WEBHOOK_SECRET_PATTERN.test(secret);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyTelegramSecretHeader(
  expectedSecret: string,
  receivedHeader?: string | string[]
): boolean {
  if (!isValidWebhookSecret(expectedSecret)) return false;
  const candidate = Array.isArray(receivedHeader) ? receivedHeader[0] : receivedHeader;
  if (typeof candidate !== 'string' || !WEBHOOK_SECRET_PATTERN.test(candidate)) return false;
  return timingSafeStringEqual(expectedSecret, candidate);
}

export function verifyAdminBearerHeader(
  expectedKey: string,
  authHeader?: string | string[]
): boolean {
  if (!expectedKey || expectedKey.length < 16) return false;
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof raw !== 'string') return false;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!match) return false;
  const token = match[1].trim();
  if (!token) return false;
  return timingSafeStringEqual(expectedKey, token);
}

export function redactTelegramSecrets(raw: string, token?: string): string {
  let out = raw || '';
  if (token && token.length >= 8) {
    out = out.split(token).join('[REDACTED_BOT_TOKEN]');
  }
  out = out.replace(/bot\d{5,15}:[A-Za-z0-9_-]{20,}/g, 'bot[REDACTED]');
  return sanitizeErrorMessage(out, 'Telegram request failed');
}

export function sanitizeTelegramQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function isValidMovieIdArg(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return MOVIE_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export function isSafeWebhookHttpsUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || !isSafeExternalHttpUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443' && parsed.port !== '8443' && parsed.port !== '80' && parsed.port !== '88') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createPerChatRateLimiter(
  maxRequests = 20,
  windowMs = 60_000
): PerChatRateLimiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    allow(chatId: string | number, now = Date.now()): boolean {
      const key = String(chatId);
      if (!CHAT_ID_PATTERN.test(key)) return false;
      const rec = hits.get(key);
      if (!rec || rec.resetAt <= now) {
        if (hits.size > 2000) hits.clear();
        hits.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (rec.count >= maxRequests) return false;
      rec.count += 1;
      return true;
    },
    clear() {
      hits.clear();
    },
  };
}

export function createSeenUpdateTracker(
  ttlMs = SEEN_UPDATE_TTL_MS,
  maxEntries = MAX_SEEN_UPDATES
): SeenUpdateTracker {
  const seen = new Map<number, number>();
  return {
    isDuplicate(updateId: number, now = Date.now()): boolean {
      if (!Number.isInteger(updateId) || updateId < 0) return true;
      const prev = seen.get(updateId);
      if (prev && prev > now) return true;
      if (seen.size >= maxEntries) {
        for (const [id, expiresAt] of seen.entries()) {
          if (expiresAt <= now) seen.delete(id);
        }
        if (seen.size >= maxEntries) {
          const oldestKey = seen.keys().next().value;
          if (typeof oldestKey === 'number') seen.delete(oldestKey);
        }
      }
      seen.set(updateId, now + ttlMs);
      return false;
    },
    clear() {
      seen.clear();
    },
  };
}

function clampTelegramText(text: string): string {
  const clean = text.replace(/\u0000/g, '').trim();
  if (clean.length <= MAX_TELEGRAM_TEXT_LEN) return clean;
  return `${clean.slice(0, MAX_TELEGRAM_TEXT_LEN - 3)}...`;
}

function safeDisplayUrl(url?: string): string | null {
  if (!url || !isSafeExternalHttpUrl(url)) return null;
  try {
    return new URL(url).toString();
  } catch {
    return null;
  }
}

export function formatIndexStatsText(stats: LinkIndexStats): string {
  const lines = [
    'MX Studio Link Index Status',
    `Catalog movies: ${stats.totalCatalog}`,
    `Indexed total: ${stats.indexedTotal}`,
    `Ready links: ${stats.readyCount} (streams saved: ${stats.readyWithStreamsCount}, topic matched: ${stats.topicOnlyCount})`,
    `1TamilMV matched: ${stats.tamilMvMatchedCount}`,
    `Expired: ${stats.expiredCount} | Pending: ${stats.pendingCount}`,
    `Indexer runner: ${stats.runner.status}${stats.runner.status === 'running' ? ` (${stats.runner.processed}/${stats.runner.targetTotal})` : ''}`,
  ];
  if (stats.runner.lastTitle) {
    lines.push(`Last checked: ${stats.runner.lastTitle}`);
  }
  return clampTelegramText(lines.join('\n'));
}

export function formatMovieLinkSummary(entry: IndexedMovieLinkEntry): string {
  const directCount = entry.streams.filter((s) => Boolean(s.directUrl || s.pendingResolveUrl)).length;
  const magnetCount = entry.streams.filter((s) => Boolean(s.infoHash)).length;
  const lines = [
    `${entry.title}${entry.year ? ` (${entry.year})` : ''}`,
    `ID: ${entry.movieId}`,
    `Source: ${entry.source}`,
    `Status: ${entry.status}`,
    `Saved streams: ${entry.streams.length} (direct/resolve: ${directCount}, magnet: ${magnetCount})`,
  ];
  const topicUrl = safeDisplayUrl(entry.topicUrl);
  if (topicUrl) {
    lines.push(`Topic: ${topicUrl}`);
  }
  const firstDirect = entry.streams
    .map((s) => safeDisplayUrl(s.directUrl || s.pendingResolveUrl))
    .find(Boolean);
  if (firstDirect) {
    lines.push(`Link: ${firstDirect}`);
  }
  return clampTelegramText(lines.join('\n'));
}

function resolveConfiguredMode(token: string, rawMode: string | undefined, webhookSecret: string): TelegramBotMode {
  if (!token) return 'off';
  const normalized = (rawMode || '').trim().toLowerCase();
  if (normalized === 'off' || normalized === 'disabled') return 'off';
  if (normalized === 'webhook') {
    return isValidWebhookSecret(webhookSecret) ? 'webhook' : 'off';
  }
  return 'polling';
}

export interface TelegramBotController {
  getStatus: () => TelegramBotStatusSnapshot;
  stop: () => void;
}

let activeController: TelegramBotController | null = null;
let shutdownHooksInstalled = false;

export function registerTelegramBotRoutes(
  app: express.Express,
  deps: TelegramBotServiceDeps = {}
): TelegramBotController {
  if (activeController) {
    activeController.stop();
    activeController = null;
  }

  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const adminKey = (process.env.TELEGRAM_ADMIN_KEY || '').trim();
  const allowedChatIds = parseAllowedChatIds(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
  const mode = resolveConfiguredMode(token, process.env.TELEGRAM_MODE, webhookSecret);
  const webhookReady = Boolean(token) && isValidWebhookSecret(webhookSecret);
  const adminApiEnabled = Boolean(token) && adminKey.length >= 16 && allowedChatIds.size > 0;

  let lastError = '';
  let bot: Bot | null = null;
  const chatLimiter = createPerChatRateLimiter(20, 60_000);
  const seenUpdates = createSeenUpdateTracker();

  const safeReply = async (chatId: number, text: string) => {
    if (!bot) return;
    try {
      await bot.api.sendMessage({
        chat_id: chatId,
        text: clampTelegramText(text),
        link_preview_options: { is_disabled: true },
      });
    } catch (err) {
      lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
    }
  };

  if (token && mode !== 'off') {
    bot = new Bot(token);

    bot.catch((err) => {
      lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
    });

    // Global middleware: dedupe, rate limit per chat, and strict plain-text responses
    bot.use(async (ctx, next) => {
      if (seenUpdates.isDuplicate(ctx.update.update_id)) {
        return;
      }
      const chatId = ctx.chatId;
      if (chatId !== undefined && !chatLimiter.allow(chatId)) {
        await safeReply(chatId, 'Too many requests. Please wait a minute and try again.');
        return;
      }
      await next();
    });

    const requireAuthorized = async (chatId: number | undefined): Promise<boolean> => {
      if (chatId === undefined) return false;
      if (!isChatAuthorized(chatId, allowedChatIds)) {
        await safeReply(
          chatId,
          `Access restricted. Add your chat ID (${chatId}) to TELEGRAM_ALLOWED_CHAT_IDS on the server to unlock commands.`
        );
        return false;
      }
      return true;
    };

    bot.command(['start', 'help'], async (ctx) => {
      const chatId = ctx.chatId;
      if (chatId === undefined) return;
      const authorized = isChatAuthorized(chatId, allowedChatIds);
      if (!authorized) {
        await safeReply(
          chatId,
          `MX Studio Bot is locked.\nYour chat ID: ${chatId}\nAdd it to TELEGRAM_ALLOWED_CHAT_IDS in server settings to authorize this chat.`
        );
        return;
      }
      await safeReply(
        chatId,
        [
          'MX Studio Movie Index Bot',
          '/stats - Show saved link index stats',
          '/search <movie> - Search catalog movies',
          '/link <movieId> - Get saved link details',
          '/refresh <movieId> - Re-search a single expired movie',
          '/indexpause - Pause background indexing',
        ].join('\n')
      );
    });

    bot.command('stats', async (ctx) => {
      const chatId = ctx.chatId;
      if (!(await requireAuthorized(chatId)) || chatId === undefined) return;
      await safeReply(chatId, formatIndexStatsText(getLinkIndexStats()));
    });

    bot.command('search', async (ctx) => {
      const chatId = ctx.chatId;
      if (!(await requireAuthorized(chatId)) || chatId === undefined) return;
      const query = sanitizeTelegramQuery(typeof ctx.match === 'string' ? ctx.match : '');
      if (query.length < 2) {
        await safeReply(chatId, 'Usage: /search <movie name>');
        return;
      }
      const matches = searchMasterDatabase(query, 8);
      if (matches.length === 0) {
        await safeReply(chatId, `No catalog matches found for "${query}".`);
        return;
      }
      const lines = matches.map((m) => {
        const hit = lookupIndexedMovieLink({
          movieId: m.id,
          imdbId: m.imdbId,
          title: m.name,
          year: m.releaseYear,
          isSeries: Boolean(m.isSeries),
        });
        const badge = hit.found && !hit.isExpired ? `[SAVED:${hit.entry?.streams.length || 0}]` : '[UNINDEXED]';
        return `- ${m.name}${m.releaseYear ? ` (${m.releaseYear})` : ''} | ${m.id} ${badge}`;
      });
      await safeReply(chatId, `Matches for "${query}":\n${lines.join('\n')}\n\nSend /link <movieId> for details.`);
    });

    bot.command('link', async (ctx) => {
      const chatId = ctx.chatId;
      if (!(await requireAuthorized(chatId)) || chatId === undefined) return;
      const movieId = isValidMovieIdArg(typeof ctx.match === 'string' ? ctx.match : '');
      if (!movieId) {
        await safeReply(chatId, 'Usage: /link <movieId>');
        return;
      }
      const hit = lookupIndexedMovieLink({ movieId });
      if (!hit.found || !hit.entry) {
        const rec = getMasterRecordById(movieId);
        await safeReply(
          chatId,
          rec
            ? `${rec.name} (${rec.releaseYear || 'N/A'}) is not indexed yet. Use /refresh ${rec.id} to fetch now.`
            : `Movie ID "${movieId}" was not found in the index.`
        );
        return;
      }
      await safeReply(chatId, formatMovieLinkSummary(hit.entry));
    });

    bot.command('refresh', async (ctx) => {
      const chatId = ctx.chatId;
      if (!(await requireAuthorized(chatId)) || chatId === undefined) return;
      const movieId = isValidMovieIdArg(typeof ctx.match === 'string' ? ctx.match : '');
      if (!movieId) {
        await safeReply(chatId, 'Usage: /refresh <movieId>');
        return;
      }
      if (!deps.onRefreshMovie) {
        const marked = markIndexedMovieLinkExpired(movieId, 'Marked expired via Telegram bot');
        await safeReply(
          chatId,
          marked
            ? `Marked ${marked.title} expired for live refresh on next playback.`
            : `Movie ID "${movieId}" was not found in the index.`
        );
        return;
      }
      await safeReply(chatId, `Refreshing links for ${movieId}...`);
      try {
        const updated = await deps.onRefreshMovie(movieId);
        if (!updated) {
          await safeReply(chatId, `No fresh playable link found for ${movieId}.`);
          return;
        }
        await safeReply(chatId, `Updated:\n${formatMovieLinkSummary(updated)}`);
      } catch (err) {
        lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
        await safeReply(chatId, `Failed to refresh ${movieId}: ${lastError}`);
      }
    });

    bot.command('indexpause', async (ctx) => {
      const chatId = ctx.chatId;
      if (!(await requireAuthorized(chatId)) || chatId === undefined) return;
      const stats = pauseBackgroundLinkIndexer();
      await safeReply(chatId, `Background indexer paused.\n${formatIndexStatsText(stats)}`);
    });

    if (mode === 'polling') {
      bot
        .startPolling()
        .catch((err) => {
          lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
        });
    }
  }

  // Public non-sensitive status endpoint (never returns tokens, secrets, or chat IDs)
  app.get('/api/telegram/status', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(token),
      mode,
      running: Boolean(bot?.isRunning()),
      allowedChatsCount: allowedChatIds.size,
      webhookReady,
      adminApiEnabled,
    });
  });

  // Fail-closed Telegram webhook endpoint with constant-time secret header verification
  app.post('/api/telegram/webhook', async (req, res) => {
    if (!bot || !webhookReady) {
      res.status(503).json({ ok: false, error: 'Telegram webhook is not configured.' });
      return;
    }
    const headerToken = req.headers['x-telegram-bot-api-secret-token'];
    if (!verifyTelegramSecretHeader(webhookSecret, headerToken)) {
      res.status(401).json({ ok: false, error: 'Unauthorized webhook request.' });
      return;
    }
    const update = req.body as Update | undefined;
    if (!update || typeof update !== 'object' || !Number.isInteger(update.update_id)) {
      res.status(400).json({ ok: false, error: 'Invalid Telegram update payload.' });
      return;
    }
    try {
      await bot.handleUpdate(update);
      res.status(200).json({ ok: true });
    } catch (err) {
      lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
      res.status(500).json({ ok: false, error: 'Failed to process update.' });
    }
  });

  // Protected endpoint to configure Telegram HTTPS webhook safely
  app.post('/api/telegram/set-webhook', async (req, res) => {
    if (!bot || !webhookReady || adminKey.length < 16) {
      res.status(503).json({ ok: false, error: 'Telegram admin webhook setup is disabled.' });
      return;
    }
    if (!verifyAdminBearerHeader(adminKey, req.headers.authorization)) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const safeUrl = isSafeWebhookHttpsUrl(req.body?.url);
    if (!safeUrl || !(await assertSafeExternalUrlWithDns(safeUrl))) {
      res.status(400).json({ ok: false, error: 'Webhook URL must be a valid public https:// URL.' });
      return;
    }
    try {
      await bot.api.setWebhook({
        url: safeUrl,
        secret_token: webhookSecret,
        allowed_updates: ['message', 'callback_query'],
      });
      res.json({ ok: true, webhookUrl: safeUrl });
    } catch (err) {
      lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
      res.status(502).json({ ok: false, error: redactTelegramSecrets(lastError, token) });
    }
  });

  // Protected server-to-Telegram notification endpoint (restricted strictly to allowlisted chats)
  app.post('/api/telegram/notify', async (req, res) => {
    if (!bot || !adminApiEnabled) {
      res.status(503).json({ ok: false, error: 'Telegram notifications are not configured.' });
      return;
    }
    if (!verifyAdminBearerHeader(adminKey, req.headers.authorization)) {
      res.status(401).json({ ok: false, error: 'Unauthorized.' });
      return;
    }
    const requestedChatId = req.body?.chatId !== undefined ? String(req.body.chatId).trim() : '';
    const targetChatId = requestedChatId || Array.from(allowedChatIds)[0];
    if (!isChatAuthorized(targetChatId, allowedChatIds)) {
      res.status(403).json({ ok: false, error: 'Target chat is not allowlisted.' });
      return;
    }
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMessage || rawMessage.length > 2000) {
      res.status(400).json({ ok: false, error: 'Message must be 1 to 2000 characters.' });
      return;
    }
    try {
      await bot.api.sendMessage({
        chat_id: targetChatId,
        text: clampTelegramText(rawMessage),
        link_preview_options: { is_disabled: true },
      });
      res.json({ ok: true });
    } catch (err) {
      lastError = redactTelegramSecrets(err instanceof Error ? err.message : String(err), token);
      res.status(502).json({ ok: false, error: 'Failed to send Telegram notification.' });
    }
  });

  const controller: TelegramBotController = {
    getStatus: () => ({
      configured: Boolean(token),
      mode,
      running: Boolean(bot?.isRunning()),
      allowedChatsCount: allowedChatIds.size,
      webhookReady,
      adminApiEnabled,
      lastError,
    }),
    stop: () => {
      if (bot) {
        try {
          bot.stop();
        } catch {
          // Ignore teardown errors
        }
        bot.close().catch(() => {});
      }
      chatLimiter.clear();
      seenUpdates.clear();
    },
  };

  activeController = controller;

  if (!shutdownHooksInstalled) {
    shutdownHooksInstalled = true;
    const handleStop = () => {
      activeController?.stop();
    };
    process.once('SIGINT', handleStop);
    process.once('SIGTERM', handleStop);
  }

  return controller;
}
