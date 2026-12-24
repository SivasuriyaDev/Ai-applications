import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPerChatRateLimiter,
  createSeenUpdateTracker,
  formatIndexStatsText,
  formatMovieLinkSummary,
  isChatAuthorized,
  isSafeWebhookHttpsUrl,
  isValidMovieIdArg,
  isValidWebhookSecret,
  parseAllowedChatIds,
  redactTelegramSecrets,
  sanitizeTelegramQuery,
  verifyAdminBearerHeader,
  verifyTelegramSecretHeader,
} from './telegramBotService.ts';

describe('telegramBotService security & formatting helpers', () => {
  it('parses only valid numeric chat IDs and denies access by default when empty', () => {
    const empty = parseAllowedChatIds('');
    assert.equal(empty.size, 0);
    assert.equal(isChatAuthorized('123456789', empty), false);

    const parsed = parseAllowedChatIds('123456789, -100987654321, invalid, 12abc');
    assert.equal(parsed.size, 2);
    assert.equal(isChatAuthorized(123456789, parsed), true);
    assert.equal(isChatAuthorized('-100987654321', parsed), true);
    assert.equal(isChatAuthorized('555555', parsed), false);
    assert.equal(isChatAuthorized(undefined, parsed), false);
  });

  it('validates webhook secret tokens and compares in constant time', () => {
    assert.equal(isValidWebhookSecret('short'), false);
    assert.equal(isValidWebhookSecret('bad secret with spaces!'), false);

    const valid = 'AbCdEfGhIjKlMnOp_1234-5678';
    assert.equal(isValidWebhookSecret(valid), true);
    assert.equal(verifyTelegramSecretHeader(valid, valid), true);
    assert.equal(verifyTelegramSecretHeader(valid, 'AbCdEfGhIjKlMnOp_1234-5679'), false);
    assert.equal(verifyTelegramSecretHeader(valid, undefined), false);
  });

  it('verifies admin Bearer token securely and rejects weak or missing keys', () => {
    assert.equal(verifyAdminBearerHeader('too-short', 'Bearer too-short'), false);
    const strongKey = 'mx_admin_secret_key_2026_987654';
    assert.equal(verifyAdminBearerHeader(strongKey, `Bearer ${strongKey}`), true);
    assert.equal(verifyAdminBearerHeader(strongKey, 'Bearer wrong_key_value_12345'), false);
    assert.equal(verifyAdminBearerHeader(strongKey, strongKey), false);
  });

  it('redacts Telegram bot tokens from error strings', () => {
    const fakeToken = '123456789:AAFakeSecretTokenValueForTestingOnly';
    const raw = `POST https://api.telegram.org/bot${fakeToken}/sendMessage failed`;
    const redacted = redactTelegramSecrets(raw, fakeToken);
    assert.equal(redacted.includes(fakeToken), false);
    assert.match(redacted, /\[REDACTED/);
  });

  it('enforces public HTTPS URLs for webhooks and blocks loopback/http/credentials', () => {
    assert.equal(isSafeWebhookHttpsUrl('https://example.com/api/telegram/webhook'), 'https://example.com/api/telegram/webhook');
    assert.equal(isSafeWebhookHttpsUrl('http://example.com/api/telegram/webhook'), null);
    assert.equal(isSafeWebhookHttpsUrl('https://127.0.0.1/api/telegram/webhook'), null);
    assert.equal(isSafeWebhookHttpsUrl('https://user:pass@example.com/hook'), null);
    assert.equal(isSafeWebhookHttpsUrl('javascript:alert(1)'), null);
  });

  it('enforces per-chat rate limits and deduplicates redelivered Telegram updates', () => {
    const limiter = createPerChatRateLimiter(2, 1000);
    assert.equal(limiter.allow('12345', 100), true);
    assert.equal(limiter.allow('12345', 200), true);
    assert.equal(limiter.allow('12345', 300), false);
    assert.equal(limiter.allow('12345', 1200), true);
    assert.equal(limiter.allow('99999', 300), true);

    const tracker = createSeenUpdateTracker(5000, 10);
    assert.equal(tracker.isDuplicate(1001, 0), false);
    assert.equal(tracker.isDuplicate(1001, 100), true);
    assert.equal(tracker.isDuplicate(1001, 6000), false);
    assert.equal(tracker.isDuplicate(-1, 0), true);
  });

  it('sanitizes queries, movie IDs, and formats plain-text messages without unsafe schemes', () => {
    assert.equal(sanitizeTelegramQuery('  Vikram\n\t2022  '), 'Vikram 2022');
    assert.equal(isValidMovieIdArg('tt9179430'), 'tt9179430');
    assert.equal(isValidMovieIdArg('../etc/passwd'), null);

    const summary = formatMovieLinkSummary({
      movieId: 'tt9179430',
      title: 'Vikram <script>alert(1)</script>',
      year: '2022',
      isSeries: false,
      topicUrl: 'https://www.1tamilmv.de/index.php?/forums/topic/195001-vikram-2022/',
      source: '1TamilMV',
      streams: [
        {
          id: 'bad',
          title: 'Bad',
          displayTitle: 'Bad',
          sourceAddon: 'Test',
          providerName: 'Test',
          qualityLabel: '1080p',
          qualityRank: 400,
          audioLabel: 'Tamil',
          audioLanguages: ['Tamil'],
          isTamilOrDual: true,
          isPureTamil: true,
          isMultiAudio: false,
          seeders: 1,
          directUrl: 'javascript:alert(1)',
          sourcesTrackers: [],
        },
      ],
      indexedAt: 1,
      verifiedAt: 1,
      expiresAt: 2,
      status: 'ready',
    });
    assert.equal(summary.includes('javascript:'), false);
    assert.match(summary, /1TamilMV/);

    const statsText = formatIndexStatsText({
      totalCatalog: 5043,
      indexedTotal: 465,
      readyCount: 465,
      readyWithStreamsCount: 14,
      totalStreamsSaved: 82,
      topicOnlyCount: 451,
      tamilMvMatchedCount: 465,
      sourceCounts: {
        tamilmv: 465,
        tamilblasters: 0,
        netmirror: 0,
        moviesda: 0,
        isaidub: 0,
      },
      categoryCounts: {
        tamilMovies: 400,
        dubbedMovies: 65,
        tamilSeries: 0,
        dubbedSeries: 0,
      },
      expiredCount: 0,
      notFoundCount: 0,
      pendingCount: 4578,
      runner: {
        status: 'idle',
        mode: null,
        concurrency: 4,
        processed: 0,
        targetTotal: 0,
        newlyIndexed: 0,
        directStreamLinksAdded: 0,
        forumMatchesAdded: 0,
        rateLimitPauses: 0,
        bySource: {
          tamilmv: 0,
          tamilblasters: 0,
          netmirror: 0,
          moviesda: 0,
          isaidub: 0,
        },
        lastTitle: '',
        lastError: '',
        startedAt: 0,
        finishedAt: 0,
      },
      updatedAt: 0,
    });
    assert.match(statsText, /5043/);
    assert.match(statsText, /465/);
  });
});
