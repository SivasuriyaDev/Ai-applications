import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Link2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Tv,
  X,
} from 'lucide-react';
import {
  DEFAULT_TAMIL_IPTV_SOURCE,
  LIVE_TV_SOURCE_PRESETS,
  isFullHdQuality,
  isHdOrBetterQuality,
  isSunNetworkChannel,
  isZeeNetworkChannel,
  type LiveTvChannel,
} from '../utils/liveTv';

const STORAGE_LIVETV_PLAYLIST_URL_KEY = 'mx_studio_livetv_playlist_url_v1';
type QualityFilterMode = 'all' | 'fhd' | 'hd';

interface LiveTvViewProps {
  globalSearchQuery: string;
  favoriteChannelIds: string[];
  recentChannelIds: string[];
  activeChannelId?: string | null;
  onToggleFavoriteChannel: (channelId: string) => void;
  onPlayChannel: (channel: LiveTvChannel, channelList: LiveTvChannel[]) => void;
}

interface ChannelLogoTileProps {
  channel: LiveTvChannel;
}

const CHANNEL_ACCENTS = [
  'from-cyan-500/25 to-sky-700/35 text-cyan-200',
  'from-amber-500/25 to-orange-700/35 text-amber-200',
  'from-emerald-500/25 to-teal-700/35 text-emerald-200',
  'from-rose-500/25 to-pink-700/35 text-rose-200',
  'from-indigo-500/25 to-blue-700/35 text-indigo-200',
];

function ChannelLogoTile({ channel }: ChannelLogoTileProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [channel.logoUrl]);

  const accentIdx =
    Math.abs(
      channel.name.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
    ) % CHANNEL_ACCENTS.length;
  const initials = channel.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();

  return (
    <div
      className={`relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-br ${CHANNEL_ACCENTS[accentIdx]}`}
    >
      {channel.logoUrl && !failed ? (
        <img
          src={channel.logoUrl}
          alt={channel.name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full bg-white/95 object-contain p-1.5"
        />
      ) : (
        <span className="font-display text-xs font-bold tracking-tight">
          {initials || <Tv className="h-5 w-5" aria-hidden="true" />}
        </span>
      )}
    </div>
  );
}

export const LiveTvView: React.FC<LiveTvViewProps> = ({
  globalSearchQuery,
  favoriteChannelIds,
  recentChannelIds,
  activeChannelId,
  onToggleFavoriteChannel,
  onPlayChannel,
}) => {
  const [playlistUrl, setPlaylistUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_LIVETV_PLAYLIST_URL_KEY) || DEFAULT_TAMIL_IPTV_SOURCE.url;
    } catch {
      return DEFAULT_TAMIL_IPTV_SOURCE.url;
    }
  });
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [showCustomUrlForm, setShowCustomUrlForm] = useState(false);
  const [channels, setChannels] = useState<LiveTvChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [qualityFilter, setQualityFilter] = useState<QualityFilterMode>('all');
  const [localSearch, setLocalSearch] = useState('');

  const fetchChannels = useCallback(async (targetUrl: string, forceRefresh = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (targetUrl && targetUrl !== DEFAULT_TAMIL_IPTV_SOURCE.url) {
        params.set('playlistUrl', targetUrl);
      }
      if (forceRefresh) {
        params.set('refresh', '1');
      }
      const query = params.toString();
      const res = await fetch(`/api/live-tv/tamil${query ? `?${query}` : ''}`);
      const payload = (await res.json()) as {
        channels?: LiveTvChannel[];
        fetchedAt?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || `Request failed (${res.status})`);
      }
      setChannels(Array.isArray(payload.channels) ? payload.channels : []);
      setFetchedAt(payload.fetchedAt ?? Date.now());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Tamil Live TV channels.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchChannels(playlistUrl, false);
  }, [playlistUrl, fetchChannels]);

  useEffect(() => {
    try {
      if (playlistUrl === DEFAULT_TAMIL_IPTV_SOURCE.url) {
        localStorage.removeItem(STORAGE_LIVETV_PLAYLIST_URL_KEY);
      } else {
        localStorage.setItem(STORAGE_LIVETV_PLAYLIST_URL_KEY, playlistUrl);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [playlistUrl]);

  const activePreset = useMemo(
    () => LIVE_TV_SOURCE_PRESETS.find((preset) => preset.url === playlistUrl),
    [playlistUrl]
  );

  const fhdCount = useMemo(
    () => channels.filter((ch) => isFullHdQuality(ch.quality)).length,
    [channels]
  );

  const hdOrBetterCount = useMemo(
    () => channels.filter((ch) => isHdOrBetterQuality(ch.quality)).length,
    [channels]
  );

  const favoriteSet = useMemo(() => new Set(favoriteChannelIds), [favoriteChannelIds]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    let sunCount = 0;
    let zeeCount = 0;
    for (const ch of channels) {
      counts.set(ch.group, (counts.get(ch.group) ?? 0) + 1);
      if (isSunNetworkChannel(ch.name) || ch.sourceLabel === 'Sun Network') sunCount++;
      if (isZeeNetworkChannel(ch.name) || ch.sourceLabel === 'Zee Network') zeeCount++;
    }
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);

    const networkPills: string[] = [];
    if (sunCount > 0) networkPills.push('Sun Network');
    if (zeeCount > 0) networkPills.push('Zee Network');

    return [
      'All',
      ...(favoriteChannelIds.length > 0 ? ['Favorites'] : []),
      ...networkPills,
      ...sorted,
    ];
  }, [channels, favoriteChannelIds.length]);

  useEffect(() => {
    if (selectedCategory !== 'All' && !categories.includes(selectedCategory)) {
      setSelectedCategory('All');
    }
  }, [categories, selectedCategory]);

  const effectiveSearch = (localSearch || globalSearchQuery).trim().toLowerCase();

  const filteredChannels = useMemo(() => {
    return channels.filter((ch) => {
      if (qualityFilter === 'fhd' && !isFullHdQuality(ch.quality)) return false;
      if (qualityFilter === 'hd' && !isHdOrBetterQuality(ch.quality)) return false;
      if (selectedCategory === 'Favorites' && !favoriteSet.has(ch.id)) return false;
      if (selectedCategory === 'Sun Network') {
        if (!isSunNetworkChannel(ch.name) && ch.sourceLabel !== 'Sun Network') return false;
      } else if (selectedCategory === 'Zee Network') {
        if (!isZeeNetworkChannel(ch.name) && ch.sourceLabel !== 'Zee Network') return false;
      } else if (
        selectedCategory !== 'All' &&
        selectedCategory !== 'Favorites' &&
        ch.group !== selectedCategory
      ) {
        return false;
      }
      if (!effectiveSearch) return true;
      return (
        ch.name.toLowerCase().includes(effectiveSearch) ||
        ch.group.toLowerCase().includes(effectiveSearch) ||
        (ch.quality ?? '').toLowerCase().includes(effectiveSearch) ||
        (ch.sourceLabel ?? '').toLowerCase().includes(effectiveSearch)
      );
    });
  }, [channels, qualityFilter, selectedCategory, favoriteSet, effectiveSearch]);

  const recentChannels = useMemo(() => {
    if (recentChannelIds.length === 0 || channels.length === 0) return [];
    const byId = new Map(channels.map((c) => [c.id, c]));
    return recentChannelIds
      .map((id) => byId.get(id))
      .filter((c): c is LiveTvChannel => Boolean(c))
      .slice(0, 6);
  }, [channels, recentChannelIds]);

  const handleApplyCustomPlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customUrlInput.trim();
    if (!trimmed) return;
    setPlaylistUrl(trimmed);
    setShowCustomUrlForm(false);
    setSelectedCategory('All');
    setQualityFilter('all');
  };

  const handleSelectPreset = (presetUrl: string) => {
    setPlaylistUrl(presetUrl);
    setShowCustomUrlForm(false);
    setSelectedCategory('All');
    setQualityFilter('all');
  };

  const handleResetDefaultPlaylist = () => {
    setPlaylistUrl(DEFAULT_TAMIL_IPTV_SOURCE.url);
    setCustomUrlInput('');
    setShowCustomUrlForm(false);
    setSelectedCategory('All');
    setQualityFilter('all');
  };

  const isCustomSource = !activePreset;

  return (
    <section aria-label="Tamil Live TV Channels" className="mx-panel-enter space-y-5">
      {/* Broadcast Control Panel */}
      <div className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
              <h2 className="font-display truncate text-base font-bold text-white sm:text-lg">
                Tamil Live TV
              </h2>
            </div>
            <p className="mt-1 truncate text-xs text-slate-400">
              {activePreset ? activePreset.label : 'Custom GitHub M3U Playlist'}
              {' · '}
              <span className="font-mono text-slate-200 tabular-nums">{channels.length} channels</span>
              {fhdCount > 0 ? (
                <span className="font-mono text-cyan-300 tabular-nums">
                  {` · ${fhdCount} Full HD`}
                </span>
              ) : hdOrBetterCount > 0 ? (
                <span className="font-mono text-cyan-300 tabular-nums">
                  {` · ${hdOrBetterCount} HD`}
                </span>
              ) : null}
              {fetchedAt
                ? ` · Updated ${new Date(fetchedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCustomUrlForm((prev) => !prev)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-200 transition-colors hover:border-white/20 hover:bg-white/[0.08] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
              GitHub M3U URL
            </button>

            <button
              type="button"
              onClick={() => void fetchChannels(playlistUrl, true)}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-cyan-400 px-4 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-300 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {/* Source Preset Selector & Quality Filter Strip */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.07] pt-3.5">
          <div
            role="group"
            aria-label="Tamil Live TV playlist sources"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {LIVE_TV_SOURCE_PRESETS.map((preset) => {
              const active = playlistUrl === preset.url;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.url)}
                  title={preset.description}
                  className={`inline-flex min-h-[34px] items-center rounded-full border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-white bg-white text-slate-950'
                      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Stream quality filter"
            className="flex shrink-0 items-center gap-1.5"
          >
            {(
              [
                { id: 'all', label: 'All Qualities' },
                { id: 'fhd', label: `Full HD (${fhdCount})` },
                { id: 'hd', label: `HD 720p+ (${hdOrBetterCount})` },
              ] as const
            ).map((opt) => {
              const active = qualityFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setQualityFilter(opt.id)}
                  className={`inline-flex min-h-[34px] items-center rounded-full border px-3 font-mono text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    active
                      ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom GitHub Raw M3U URL Bar */}
        {showCustomUrlForm && (
          <form
            onSubmit={handleApplyCustomPlaylist}
            className="mt-3.5 flex flex-col gap-2 border-t border-white/[0.07] pt-3.5 sm:flex-row"
          >
            <label htmlFor="custom-livetv-m3u-url" className="sr-only">
              GitHub Raw M3U Playlist URL
            </label>
            <input
              id="custom-livetv-m3u-url"
              type="url"
              value={customUrlInput}
              onChange={(e) => setCustomUrlInput(e.target.value)}
              placeholder="https://raw.githubusercontent.com/.../tamil.m3u"
              className="glass-input h-10 flex-1 rounded-xl px-3.5 text-xs text-white placeholder:text-slate-500 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-amber-400 px-4 text-xs font-bold text-slate-950 hover:bg-amber-300 whitespace-nowrap cursor-pointer"
              >
                Load Playlist
              </button>
              {isCustomSource && (
                <button
                  type="button"
                  onClick={handleResetDefaultPlaylist}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-slate-200 hover:bg-white/[0.1] whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Default
                </button>
              )}
            </div>
          </form>
        )}

        {/* Inline Search + Category Tabs */}
        <div className="mt-3.5 flex flex-col gap-2.5 border-t border-white/[0.07] pt-3.5 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cyan-400"
              aria-hidden="true"
            />
            <label htmlFor="livetv-channel-search" className="sr-only">
              Search Tamil Live TV channels
            </label>
            <input
              id="livetv-channel-search"
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filter channels (News, Music, Sun, 1080p...)"
              className="glass-input h-10 w-full rounded-xl pl-9 pr-8 text-xs text-white placeholder:text-slate-500 focus:outline-none"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                aria-label="Clear channel search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Live TV channel categories"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              const isSunPill = cat === 'Sun Network';
              const isZeePill = cat === 'Zee Network';
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(cat)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? isSunPill
                        ? 'border-amber-400 bg-amber-400 text-slate-950 shadow-sm'
                        : isZeePill
                          ? 'border-violet-400 bg-violet-400 text-slate-950 shadow-sm'
                          : 'border-cyan-400 bg-cyan-400 text-slate-950'
                      : isSunPill
                        ? 'border-amber-400/30 bg-amber-500/[0.08] text-amber-200 hover:border-amber-400/50 hover:bg-amber-500/15'
                        : isZeePill
                          ? 'border-violet-400/30 bg-violet-500/[0.08] text-violet-200 hover:border-violet-400/50 hover:bg-violet-500/15'
                          : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white'
                  }`}
                >
                  {cat === 'Favorites' && <Star className="h-3 w-3 fill-current" aria-hidden="true" />}
                  {isSunPill && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />}
                  {isZeePill && <span className="h-1.5 w-1.5 rounded-full bg-violet-400" aria-hidden="true" />}
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Recently Watched Quick Strip */}
      {recentChannels.length > 0 && !effectiveSearch && selectedCategory === 'All' && qualityFilter === 'all' && (
        <div className="space-y-2.5">
          <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400">
            Recently Watched
          </h3>
          <div className="no-scrollbar flex items-center gap-2.5 overflow-x-auto pb-1">
            {recentChannels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => onPlayChannel(ch, channels)}
                className={`flex min-h-[58px] shrink-0 items-center gap-2.5 rounded-2xl border bg-[#0B0D13] px-3 py-2 text-left transition-all hover:border-cyan-400/50 hover:bg-[#10131C] cursor-pointer ${
                  activeChannelId === ch.id ? 'border-cyan-400/70' : 'border-white/[0.08]'
                }`}
              >
                <ChannelLogoTile channel={ch} />
                <div className="min-w-0 max-w-[150px]">
                  <div className="truncate font-display text-xs font-bold text-white">
                    {ch.name}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    {[ch.group, ch.quality].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading && channels.length === 0 && (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="flex h-[84px] animate-pulse items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#0B0D13] p-3.5"
            >
              <div className="h-12 w-12 shrink-0 rounded-xl bg-white/10" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3.5 w-3/4 rounded bg-white/10" />
                <div className="h-2.5 w-1/2 rounded bg-white/8" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && errorMsg && channels.length === 0 && (
        <div
          role="alert"
          className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] px-6 py-10 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-400/35 bg-rose-500/12 text-rose-300">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-3 font-display text-base font-bold text-white">
            Unable to Load Live TV Channels
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
            {errorMsg}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void fetchChannels(playlistUrl, true)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-cyan-400 px-5 text-xs font-bold text-slate-950 hover:bg-cyan-300 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
            {isCustomSource && (
              <button
                type="button"
                onClick={handleResetDefaultPlaylist}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-medium text-white hover:bg-white/[0.12] cursor-pointer"
              >
                Use Default Tamil Repo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Empty Search / Category State */}
      {!loading && !errorMsg && filteredChannels.length === 0 && (
        <div className="rounded-3xl border border-white/[0.08] bg-[#0B0D13] px-6 py-10 text-center">
          <Tv className="mx-auto h-8 w-8 text-slate-500" aria-hidden="true" />
          <h3 className="mt-3 font-display text-base font-bold text-white">
            No matching Tamil channels
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Try clearing your search, quality, or category filter to view all Tamil channels.
          </p>
          <button
            type="button"
            onClick={() => {
              setLocalSearch('');
              setSelectedCategory('All');
              setQualityFilter('all');
            }}
            className="mt-4 inline-flex min-h-[40px] items-center rounded-full bg-cyan-400 px-5 text-xs font-bold text-slate-950 hover:bg-cyan-300 cursor-pointer"
          >
            Show All Channels
          </button>
        </div>
      )}

      {/* Channel Grid */}
      {filteredChannels.length > 0 && (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredChannels.map((channel) => {
            const isFav = favoriteSet.has(channel.id);
            const isPlayingNow = activeChannelId === channel.id;
            const isFhd = isFullHdQuality(channel.quality);
            const isSun = isSunNetworkChannel(channel.name) || channel.sourceLabel === 'Sun Network';
            const isZee = isZeeNetworkChannel(channel.name) || channel.sourceLabel === 'Zee Network';
            const metaLine = [
              channel.sourceLabel || (isSun ? 'Sun Network' : isZee ? 'Zee Network' : null),
              channel.group,
              isFhd ? `${channel.quality} Full HD` : channel.quality,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <div
                key={channel.id}
                data-testid={`livetv-channel-${channel.id}`}
                className={`group flex min-h-[80px] items-center gap-3 rounded-2xl border bg-[#0B0D13] p-3 transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#10131C] ${
                  isPlayingNow
                    ? 'border-cyan-400/75 bg-cyan-500/[0.06] ring-1 ring-cyan-400/30'
                    : isSun
                      ? 'border-white/[0.07] hover:border-amber-400/50'
                      : isZee
                        ? 'border-white/[0.07] hover:border-violet-400/50'
                        : 'border-white/[0.07] hover:border-cyan-400/45'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPlayChannel(channel, filteredChannels)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                >
                  <ChannelLogoTile channel={channel} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h3 className="truncate font-display text-sm font-bold text-white group-hover:text-cyan-300">
                        {channel.name}
                      </h3>
                      {isSun && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 border border-amber-500/30">
                          SUN
                        </span>
                      )}
                      {isZee && (
                        <span className="shrink-0 rounded bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-bold text-violet-300 border border-violet-500/30">
                          ZEE
                        </span>
                      )}
                    </div>
                    <p
                      className={`mt-0.5 truncate text-xs tabular-nums ${
                        isFhd ? 'text-cyan-300' : 'text-slate-400'
                      }`}
                    >
                      {isPlayingNow ? 'Playing now · ' : ''}
                      {metaLine}
                    </p>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onToggleFavoriteChannel(channel.id)}
                    aria-label={isFav ? `Remove ${channel.name} from favorites` : `Favorite ${channel.name}`}
                    aria-pressed={isFav}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer ${
                      isFav
                        ? 'text-amber-400 hover:bg-amber-500/15'
                        : 'text-slate-500 hover:bg-white/10 hover:text-amber-300'
                    }`}
                  >
                    <Star
                      className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onPlayChannel(channel, filteredChannels)}
                    aria-label={`Watch ${channel.name}`}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-cyan-400 text-slate-950 shadow-sm transition-transform hover:bg-cyan-300 active:scale-95 cursor-pointer"
                  >
                    <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
