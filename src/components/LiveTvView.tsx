import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Grid,
  LayoutList,
  Link2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type { LiveTvProxyPublicStatus, LiveTvProxyRouteMode } from '../utils/liveTvProxy';
import {
  DEFAULT_TAMIL_IPTV_SOURCE,
  LIVE_TV_PRESET_AMAZEYOURSELF_URL,
  LIVE_TV_PRESET_GMAX_URL,
  LIVE_TV_SOURCE_PRESETS,
  isFullHdQuality,
  isHdOrBetterQuality,
  isSunNetworkChannel,
  isVijayNetworkChannel,
  isZeeNetworkChannel,
  normalizeLiveTvPlaylistUrl,
  partitionLiveTvChannels,
  qualityRank,
  type LiveTvChannel,
} from '../utils/liveTv';
import { resolveLiveTvBackStep } from '../utils/appBackNavigation';

const STORAGE_LIVETV_PLAYLIST_URL_KEY = 'mx_studio_livetv_playlist_url_v1';
const LEGACY_LIVETV_CACHE_KEY = 'mx_livetv_channels_cache_v1';

type QualityFilterMode = 'all' | 'fhd' | 'hd';
type LiveTvViewMode = 'rows' | 'grid';
type SpotlightTab = 'featured' | 'networks' | 'favorites';
type ExpandedSort = 'default' | 'fhd' | 'az';
type LanguageScope = 'all' | 'tamil' | 'other';

interface LiveTvSection {
  id: string;
  title: string;
  channels: LiveTvChannel[];
  totalChannels: number;
}

interface LiveTvViewProps {
  globalSearchQuery: string;
  favoriteChannelIds: string[];
  recentChannelIds: string[];
  activeChannelId?: string | null;
  onToggleFavoriteChannel: (channelId: string) => void;
  onPlayChannel: (channel: LiveTvChannel, channelList: LiveTvChannel[]) => void;
  registerBackHandler?: (handler: (() => boolean) | null) => void;
}

const CHANNEL_CARD_GRADIENTS = [
  'from-cyan-950/90 via-[#101829] to-[#07090E]',
  'from-amber-950/85 via-[#1C1510] to-[#07090E]',
  'from-violet-950/90 via-[#181229] to-[#07090E]',
  'from-rose-950/85 via-[#1E1019] to-[#07090E]',
  'from-emerald-950/85 via-[#0E1B1A] to-[#07090E]',
];

function getChannelAccentIndex(channel: LiveTvChannel): number {
  if (isSunNetworkChannel(channel.name) || channel.sourceLabel?.includes('Sun')) return 1;
  if (isZeeNetworkChannel(channel.name) || channel.sourceLabel?.includes('Zee')) return 2;
  if (isVijayNetworkChannel(channel.name) || channel.sourceLabel?.includes('Vijay')) return 3;
  const hash = Math.abs(
    channel.name.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
  );
  return hash % CHANNEL_CARD_GRADIENTS.length;
}

function getChannelInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}

function ChannelOttPosterCard({
  channel,
  isFav,
  isPlayingNow,
  gridMode,
  onPlay,
  onToggleFavorite,
}: {
  channel: LiveTvChannel;
  isFav: boolean;
  isPlayingNow: boolean;
  gridMode?: boolean;
  onPlay: () => void;
  onToggleFavorite: () => void;
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [channel.logoUrl, channel.id]);

  const accentIdx = getChannelAccentIndex(channel);
  const isFhd = isFullHdQuality(channel.quality);
  const isSun = isSunNetworkChannel(channel.name) || channel.sourceLabel?.includes('Sun');
  const isZee = isZeeNetworkChannel(channel.name) || channel.sourceLabel?.includes('Zee');
  const initials = getChannelInitials(channel.name);
  const badgeText = isPlayingNow
    ? 'PLAYING'
    : isFhd
      ? channel.quality || '1080p'
      : channel.quality || 'LIVE';

  const sourceShort = (
    channel.sourceLabel ||
    (isSun ? 'Sun Network' : isZee ? 'Zee Network' : channel.format.toUpperCase())
  )
    .replace(/\s*\([^)]*\)/g, '')
    .trim();

  return (
    <div
      data-testid={`livetv-channel-${channel.id}`}
      className={`group flex flex-col text-left transition-transform duration-150 hover:scale-[1.02] active:scale-[0.98] ${
        gridMode ? 'w-full' : 'w-[144px] shrink-0 sm:w-[162px]'
      }`}
    >
      <div
        className={`relative aspect-[2/3] w-full overflow-hidden rounded-2xl border bg-[#10131C] shadow-lg shadow-black/60 transition-colors ${
          isPlayingNow
            ? 'border-cyan-400/80 ring-1 ring-cyan-400/40'
            : 'border-white/[0.08] group-hover:border-rose-400/50'
        }`}
      >
        <button
          type="button"
          onClick={onPlay}
          aria-label={`Watch ${channel.name}`}
          className={`relative flex h-full w-full cursor-pointer flex-col items-center justify-center bg-gradient-to-br p-4 text-left ${CHANNEL_CARD_GRADIENTS[accentIdx]}`}
        >
          {channel.logoUrl && !logoFailed ? (
            <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-white/95 p-2.5 shadow-xl transition-transform duration-300 group-hover:scale-105 sm:h-28 sm:w-28">
              <img
                src={channel.logoUrl}
                alt={channel.name}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="h-full w-full object-contain"
              />
            </div>
          ) : (
            <div className="flex h-24 w-24 flex-col items-center justify-center rounded-2xl border border-white/15 bg-white/[0.07] p-3 text-center shadow-inner sm:h-28 sm:w-28">
              <Tv className="mb-1.5 h-6 w-6 text-rose-400/85" aria-hidden="true" />
              <span className="font-display text-base font-black tracking-tight text-white">
                {initials || 'TV'}
              </span>
            </div>
          )}

          {/* Scrim & center hover play trigger */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-transparent opacity-85 transition-opacity group-hover:opacity-100" />
          <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-slate-950 shadow-xl transition-transform group-hover:scale-105">
              <Play className="ml-0.5 h-5 w-5 fill-slate-950" aria-hidden="true" />
            </div>
          </div>

          {/* Single clean corner quality / live optical stamp */}
          <span
            className={`absolute right-2 top-2 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold backdrop-blur-md ${
              isPlayingNow
                ? 'border-cyan-300 bg-cyan-400 text-slate-950'
                : isFhd
                  ? 'border-amber-400/35 bg-black/80 text-amber-300'
                  : 'border-emerald-400/35 bg-black/80 text-emerald-300'
            }`}
          >
            {badgeText}
          </span>

          {/* Bottom inline caption inside scrim */}
          <span className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 truncate font-mono text-[10px] font-medium text-slate-200/90">
            {`${channel.group} · ${sourceShort}`}
          </span>
        </button>

        {/* Favorite Star Toggle */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
          aria-label={isFav ? `Remove ${channel.name} from favorites` : `Favorite ${channel.name}`}
          aria-pressed={isFav}
          className={`absolute left-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border backdrop-blur-md transition-all cursor-pointer ${
            isFav
              ? 'border-amber-400/60 bg-black/80 text-amber-400 opacity-100'
              : 'border-white/15 bg-black/70 text-slate-300 opacity-80 hover:border-amber-400/50 hover:text-amber-300 sm:opacity-0 sm:group-hover:opacity-100'
          }`}
        >
          <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        onClick={onPlay}
        className="mt-2.5 flex w-full cursor-pointer flex-col text-left"
      >
        <h3 className="line-clamp-2 text-[13px] font-bold leading-snug text-slate-100 transition-colors group-hover:text-white">
          {channel.name}
        </h3>
        <p className="mt-0.5 w-full truncate text-[11px] tabular-nums text-slate-400">
          {[
            isPlayingNow ? 'Watching Live' : channel.group,
            channel.quality || 'Live',
            channel.format.toUpperCase(),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </button>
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
  registerBackHandler,
}) => {
  const [playlistUrl, setPlaylistUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_LIVETV_PLAYLIST_URL_KEY);
      if (!saved || saved === 'preset://jiotv-go-free') {
        return DEFAULT_TAMIL_IPTV_SOURCE.url;
      }
      return normalizeLiveTvPlaylistUrl(saved);
    } catch {
      return DEFAULT_TAMIL_IPTV_SOURCE.url;
    }
  });

  const [customUrlInput, setCustomUrlInput] = useState('');
  const [showCustomUrlForm, setShowCustomUrlForm] = useState(false);
  const [showProxyPanel, setShowProxyPanel] = useState(false);
  const [proxyStatus, setProxyStatus] = useState<LiveTvProxyPublicStatus | null>(null);
  const [proxyUrlInput, setProxyUrlInput] = useState('');
  const [proxyRouteMode, setProxyRouteMode] = useState<LiveTvProxyRouteMode>('geo-only');
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyTesting, setProxyTesting] = useState(false);
  const [proxyFeedback, setProxyFeedback] = useState<{
    kind: 'error' | 'success' | 'warn';
    text: string;
  } | null>(null);
  const [channels, setChannels] = useState<LiveTvChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [languageScope, setLanguageScope] = useState<LanguageScope>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [qualityFilter, setQualityFilter] = useState<QualityFilterMode>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [viewMode, setViewMode] = useState<LiveTvViewMode>('rows');
  const [spotlightTab, setSpotlightTab] = useState<SpotlightTab>('featured');
  const [slideIndex, setSlideIndex] = useState(0);
  const [slidePaused, setSlidePaused] = useState(false);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [expandedSort, setExpandedSort] = useState<ExpandedSort>('default');
  const [categoryInternalFilter, setCategoryInternalFilter] = useState('');
  const [gridDisplayLimit, setGridDisplayLimit] = useState<number>(120);

  const handleBackStep = useCallback(() => {
    const action = resolveLiveTvBackStep({
      localSearch,
      expandedSectionId,
      selectedCategory,
      languageScope,
      qualityFilter,
      viewMode,
    });
    switch (action) {
      case 'clear_search':
        setLocalSearch('');
        return true;
      case 'close_expanded_section':
        setExpandedSectionId(null);
        setCategoryInternalFilter('');
        setExpandedSort('default');
        return true;
      case 'reset_filters':
        setSelectedCategory('All');
        setLanguageScope('all');
        setQualityFilter('all');
        return true;
      case 'reset_view_mode':
        setViewMode('rows');
        return true;
      default:
        return false;
    }
  }, [localSearch, expandedSectionId, selectedCategory, languageScope, qualityFilter, viewMode]);

  const handleBackStepRef = useRef(handleBackStep);
  handleBackStepRef.current = handleBackStep;

  useEffect(() => {
    if (!registerBackHandler) return;
    const dispatcher = () => handleBackStepRef.current();
    registerBackHandler(dispatcher);
    return () => {
      registerBackHandler(null);
    };
  }, [registerBackHandler]);

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_LIVETV_CACHE_KEY);
    } catch {
      // Ignore storage errors
    }
    fetch('/api/live-tv/proxy')
      .then((r) => (r.ok ? r.json() : null))
      .then((status: LiveTvProxyPublicStatus | null) => {
        if (status) {
          setProxyStatus(status);
          setProxyRouteMode(status.routeMode);
        }
      })
      .catch(() => {
        // Ignore initial status errors
      });
  }, []);

  const fetchChannels = useCallback(async (targetUrl: string, forceRefresh = false) => {
    if (forceRefresh) {
      setSyncing(true);
    } else {
      setLoading(true);
    }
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
      const list = Array.isArray(payload.channels) ? payload.channels : [];
      const ts = payload.fetchedAt ?? Date.now();
      setChannels(list);
      setFetchedAt(ts);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Live TV channels.');
    } finally {
      setLoading(false);
      setSyncing(false);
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

  const partitionedAll = useMemo(() => partitionLiveTvChannels(channels), [channels]);
  const hasSplitLanguages =
    partitionedAll.tamil.length > 0 && partitionedAll.other.length > 0;
  const isSplitRepoActive =
    playlistUrl === LIVE_TV_PRESET_AMAZEYOURSELF_URL ||
    playlistUrl === LIVE_TV_PRESET_GMAX_URL ||
    hasSplitLanguages;

  useEffect(() => {
    setGridDisplayLimit(120);
  }, [playlistUrl, languageScope, selectedCategory, qualityFilter, expandedSectionId, viewMode, categoryInternalFilter]);

  const scopedChannels = useMemo(() => {
    if (!hasSplitLanguages) return channels;
    if (languageScope === 'tamil') return partitionedAll.tamil;
    if (languageScope === 'other') return partitionedAll.other;
    return channels;
  }, [channels, hasSplitLanguages, languageScope, partitionedAll]);

  useEffect(() => {
    if (!hasSplitLanguages && languageScope !== 'all') {
      setLanguageScope('all');
    }
  }, [hasSplitLanguages, languageScope]);

  const fhdCount = useMemo(
    () => scopedChannels.filter((ch) => isFullHdQuality(ch.quality)).length,
    [scopedChannels]
  );

  const hdOrBetterCount = useMemo(
    () => scopedChannels.filter((ch) => isHdOrBetterQuality(ch.quality)).length,
    [scopedChannels]
  );

  const favoriteSet = useMemo(() => new Set(favoriteChannelIds), [favoriteChannelIds]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    let sunCount = 0;
    let zeeCount = 0;
    let vijayCount = 0;
    for (const ch of scopedChannels) {
      counts.set(ch.group, (counts.get(ch.group) ?? 0) + 1);
      if (isSunNetworkChannel(ch.name) || ch.sourceLabel?.includes('Sun')) sunCount++;
      if (isZeeNetworkChannel(ch.name) || ch.sourceLabel?.includes('Zee')) zeeCount++;
      if (isVijayNetworkChannel(ch.name) || ch.sourceLabel?.includes('Vijay')) vijayCount++;
    }
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);

    const networkPills: string[] = [];
    if (vijayCount > 0) networkPills.push('Vijay TV');
    if (sunCount > 0) networkPills.push('Sun Network');
    if (zeeCount > 0) networkPills.push('Zee Network');

    return [
      'All',
      ...(favoriteChannelIds.length > 0 ? ['Favorites'] : []),
      ...networkPills,
      ...sorted,
    ];
  }, [scopedChannels, favoriteChannelIds.length]);

  useEffect(() => {
    if (selectedCategory !== 'All' && !categories.includes(selectedCategory)) {
      setSelectedCategory('All');
    }
  }, [categories, selectedCategory]);

  const effectiveSearch = (localSearch || globalSearchQuery).trim().toLowerCase();

  const qualityAndCategoryChannels = useMemo(() => {
    return scopedChannels.filter((ch) => {
      if (qualityFilter === 'fhd' && !isFullHdQuality(ch.quality)) return false;
      if (qualityFilter === 'hd' && !isHdOrBetterQuality(ch.quality)) return false;
      if (selectedCategory === 'Favorites' && !favoriteSet.has(ch.id)) return false;
      if (selectedCategory === 'Vijay TV') {
        if (!isVijayNetworkChannel(ch.name) && !ch.sourceLabel?.includes('Vijay')) return false;
      } else if (selectedCategory === 'Sun Network') {
        if (!isSunNetworkChannel(ch.name) && !ch.sourceLabel?.includes('Sun')) return false;
      } else if (selectedCategory === 'Zee Network') {
        if (!isZeeNetworkChannel(ch.name) && !ch.sourceLabel?.includes('Zee')) return false;
      } else if (
        selectedCategory !== 'All' &&
        selectedCategory !== 'Favorites' &&
        ch.group !== selectedCategory
      ) {
        return false;
      }
      return true;
    });
  }, [scopedChannels, qualityFilter, selectedCategory, favoriteSet]);

  const filteredChannels = useMemo(() => {
    if (!effectiveSearch) return qualityAndCategoryChannels;
    return qualityAndCategoryChannels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(effectiveSearch) ||
        ch.group.toLowerCase().includes(effectiveSearch) ||
        (ch.language ?? '').toLowerCase().includes(effectiveSearch) ||
        (ch.quality ?? '').toLowerCase().includes(effectiveSearch) ||
        (ch.sourceLabel ?? '').toLowerCase().includes(effectiveSearch)
    );
  }, [qualityAndCategoryChannels, effectiveSearch]);

  const partitionedFiltered = useMemo(
    () => partitionLiveTvChannels(filteredChannels),
    [filteredChannels]
  );

  const recentChannels = useMemo(() => {
    if (recentChannelIds.length === 0 || scopedChannels.length === 0) return [];
    const byId = new Map(scopedChannels.map((c) => [c.id, c]));
    return recentChannelIds
      .map((id) => byId.get(id))
      .filter((c): c is LiveTvChannel => Boolean(c));
  }, [scopedChannels, recentChannelIds]);

  const favoriteChannels = useMemo(
    () => scopedChannels.filter((ch) => favoriteSet.has(ch.id)),
    [scopedChannels, favoriteSet]
  );

  // Spotlight lists matching MoviesOttView 3-tab spotlight carousel
  const spotlightLists = useMemo(() => {
    const preferredBase =
      hasSplitLanguages && languageScope === 'all' ? partitionedAll.tamil : scopedChannels;
    const featured = (preferredBase.length > 0 ? preferredBase : scopedChannels)
      .slice()
      .sort(
        (a, b) =>
          qualityRank(b.quality) - qualityRank(a.quality) ||
          Number(Boolean(b.logoUrl)) - Number(Boolean(a.logoUrl))
      )
      .slice(0, 10);
    const networks = scopedChannels
      .filter(
        (ch) =>
          isVijayNetworkChannel(ch.name) ||
          isSunNetworkChannel(ch.name) ||
          isZeeNetworkChannel(ch.name) ||
          ch.sourceLabel?.includes('Vijay') ||
          ch.sourceLabel?.includes('Sun') ||
          ch.sourceLabel?.includes('Zee')
      )
      .slice(0, 10);
    const favorites = favoriteChannels.slice(0, 10);
    return { featured, networks, favorites };
  }, [scopedChannels, favoriteChannels, hasSplitLanguages, languageScope, partitionedAll.tamil]);

  const activeSlideList = useMemo(() => {
    if (spotlightTab === 'networks' && spotlightLists.networks.length > 0) {
      return spotlightLists.networks;
    }
    if (spotlightTab === 'favorites' && spotlightLists.favorites.length > 0) {
      return spotlightLists.favorites;
    }
    return spotlightLists.featured;
  }, [spotlightTab, spotlightLists]);

  useEffect(() => {
    setSlideIndex(0);
  }, [spotlightTab, playlistUrl]);

  useEffect(() => {
    if (slideIndex >= activeSlideList.length && activeSlideList.length > 0) {
      setSlideIndex(0);
    }
  }, [activeSlideList.length, slideIndex]);

  useEffect(() => {
    if (slidePaused || activeSlideList.length <= 1 || expandedSectionId || effectiveSearch) return;
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % activeSlideList.length);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [slidePaused, activeSlideList.length, expandedSectionId, effectiveSearch]);

  const currentSlideChannel = activeSlideList[slideIndex] || activeSlideList[0] || null;

  // Build OTT carousel sections matching MoviesOttView — keeping Tamil and Other channels cleanly separated
  const allSections = useMemo<LiveTvSection[]>(() => {
    if (qualityAndCategoryChannels.length === 0) return [];
    const base = qualityAndCategoryChannels;
    const sections: LiveTvSection[] = [];

    if (selectedCategory === 'All' && qualityFilter === 'all' && recentChannels.length > 0) {
      sections.push({
        id: 'recent',
        title: 'Recently Watched',
        channels: recentChannels,
        totalChannels: recentChannels.length,
      });
    }

    if (selectedCategory === 'All' && favoriteChannels.length > 0) {
      const favFiltered = favoriteChannels.filter((ch) => {
        if (qualityFilter === 'fhd') return isFullHdQuality(ch.quality);
        if (qualityFilter === 'hd') return isHdOrBetterQuality(ch.quality);
        return true;
      });
      if (favFiltered.length > 0) {
        sections.push({
          id: 'favorites',
          title: 'Your Favorite Channels',
          channels: favFiltered,
          totalChannels: favFiltered.length,
        });
      }
    }

    if (selectedCategory === 'All') {
      const { tamil: tamilBase, other: otherBase } = partitionLiveTvChannels(base);
      const splitVisible = tamilBase.length > 0 && otherBase.length > 0;

      if (tamilBase.length > 0) {
        const vijayList = tamilBase.filter(
          (ch) => isVijayNetworkChannel(ch.name) || ch.sourceLabel?.includes('Vijay')
        );
        if (vijayList.length > 0) {
          sections.push({
            id: 'vijay-network',
            title: 'Vijay Television (Star & Takkar)',
            channels: vijayList,
            totalChannels: vijayList.length,
          });
        }

        const sunList = tamilBase.filter(
          (ch) => isSunNetworkChannel(ch.name) || ch.sourceLabel?.includes('Sun')
        );
        if (sunList.length > 0) {
          sections.push({
            id: 'sun-network',
            title: 'Sun Network HD (Tamil)',
            channels: sunList,
            totalChannels: sunList.length,
          });
        }

        const zeeList = tamilBase.filter(
          (ch) => isZeeNetworkChannel(ch.name) || ch.sourceLabel?.includes('Zee')
        );
        if (zeeList.length > 0) {
          sections.push({
            id: 'zee-network',
            title: 'Zee Network Tamil',
            channels: zeeList,
            totalChannels: zeeList.length,
          });
        }

        const fhdTamilList = tamilBase.filter((ch) => isFullHdQuality(ch.quality));
        if (fhdTamilList.length > 0) {
          sections.push({
            id: 'full-hd-tamil',
            title: 'Tamil 1080p Full HD',
            channels: fhdTamilList,
            totalChannels: fhdTamilList.length,
          });
        }

        const byTamilGroup = new Map<string, LiveTvChannel[]>();
        for (const ch of tamilBase) {
          const list = byTamilGroup.get(ch.group) || [];
          list.push(ch);
          byTamilGroup.set(ch.group, list);
        }
        const sortedTamilGroups = Array.from(byTamilGroup.entries()).sort(
          (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
        );
        for (const [groupName, list] of sortedTamilGroups) {
          sections.push({
            id: `tamil-group:${groupName}`,
            title: `Tamil ${groupName}`,
            channels: list,
            totalChannels: list.length,
          });
        }
      }

      if (otherBase.length > 0) {
        sections.push({
          id: 'other-all',
          title: splitVisible ? 'Other Channels (All Non-Tamil)' : 'Other Channels',
          channels: otherBase,
          totalChannels: otherBase.length,
        });

        const byOtherGroup = new Map<string, LiveTvChannel[]>();
        for (const ch of otherBase) {
          const list = byOtherGroup.get(ch.group) || [];
          list.push(ch);
          byOtherGroup.set(ch.group, list);
        }
        const sortedOtherGroups = Array.from(byOtherGroup.entries()).sort(
          (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
        );
        for (const [groupName, list] of sortedOtherGroups) {
          sections.push({
            id: `other-group:${groupName}`,
            title: `Other · ${groupName}`,
            channels: list,
            totalChannels: list.length,
          });
        }
      }
    } else {
      const { tamil: tamilCat, other: otherCat } = partitionLiveTvChannels(base);
      if (tamilCat.length > 0 && otherCat.length > 0) {
        sections.push({
          id: `cat-tamil:${selectedCategory}`,
          title: `Tamil ${selectedCategory}`,
          channels: tamilCat,
          totalChannels: tamilCat.length,
        });
        sections.push({
          id: `cat-other:${selectedCategory}`,
          title: `Other · ${selectedCategory}`,
          channels: otherCat,
          totalChannels: otherCat.length,
        });
      } else {
        sections.push({
          id: `cat:${selectedCategory}`,
          title:
            otherCat.length > 0 && tamilCat.length === 0
              ? `Other · ${selectedCategory}`
              : selectedCategory,
          channels: base,
          totalChannels: base.length,
        });
      }
    }

    return sections;
  }, [qualityAndCategoryChannels, selectedCategory, qualityFilter, recentChannels, favoriteChannels]);

  const expandedSection = useMemo(() => {
    if (!expandedSectionId) return null;
    const found = allSections.find((s) => s.id === expandedSectionId);
    if (!found) return null;
    const filterTerm = categoryInternalFilter.trim().toLowerCase();
    let list = filterTerm
      ? found.channels.filter(
          (ch) =>
            ch.name.toLowerCase().includes(filterTerm) ||
            ch.group.toLowerCase().includes(filterTerm) ||
            (ch.language ?? '').toLowerCase().includes(filterTerm) ||
            (ch.quality ?? '').toLowerCase().includes(filterTerm) ||
            (ch.sourceLabel ?? '').toLowerCase().includes(filterTerm)
        )
      : [...found.channels];

    if (expandedSort === 'fhd') {
      list = list.slice().sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
    } else if (expandedSort === 'az') {
      list = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    }

    return { ...found, channels: list };
  }, [allSections, expandedSectionId, categoryInternalFilter, expandedSort]);

  const openCategoryGrid = useCallback((sectionId: string) => {
    setCategoryInternalFilter('');
    setExpandedSort('default');
    setExpandedSectionId(sectionId);
  }, []);

  const handleApplyCustomPlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeLiveTvPlaylistUrl(customUrlInput);
    if (!normalized) return;
    setPlaylistUrl(normalized);
    setShowCustomUrlForm(false);
    setLanguageScope('all');
    setSelectedCategory('All');
    setQualityFilter('all');
    setExpandedSectionId(null);
  };

  const handleSelectPreset = (presetUrl: string) => {
    setPlaylistUrl(presetUrl);
    setShowCustomUrlForm(false);
    setLanguageScope('all');
    setSelectedCategory('All');
    setQualityFilter('all');
    setExpandedSectionId(null);
  };

  const handleResetDefaultPlaylist = () => {
    setPlaylistUrl(DEFAULT_TAMIL_IPTV_SOURCE.url);
    setCustomUrlInput('');
    setShowCustomUrlForm(false);
    setLanguageScope('all');
    setSelectedCategory('All');
    setQualityFilter('all');
    setExpandedSectionId(null);
  };

  const handleSaveProxyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = proxyUrlInput.trim();
    if (!trimmed && !proxyStatus?.configured) {
      setProxyFeedback({
        kind: 'error',
        text: 'Enter an http://, https://, or socks5:// Indian proxy URL.',
      });
      return;
    }

    setProxyBusy(true);
    setProxyFeedback(null);
    try {
      const res = await fetch('/api/live-tv/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(trimmed ? { proxyUrl: trimmed } : {}),
          routeMode: proxyRouteMode,
        }),
      });
      const data = (await res.json()) as LiveTvProxyPublicStatus & { error?: string };
      if (!res.ok) {
        setProxyFeedback({
          kind: 'error',
          text: data.error || 'Could not save proxy configuration.',
        });
        return;
      }
      setProxyStatus(data);
      setProxyRouteMode(data.routeMode);
      setProxyUrlInput('');
      setProxyFeedback({
        kind: 'success',
        text: `Upstream proxy saved (${data.maskedUrl}). Geo-blocked channels will now route via this tunnel.`,
      });
    } catch {
      setProxyFeedback({ kind: 'error', text: 'Network error while saving proxy settings.' });
    } finally {
      setProxyBusy(false);
    }
  };

  const handleUpdateProxyRouteMode = async (nextMode: LiveTvProxyRouteMode) => {
    setProxyRouteMode(nextMode);
    if (!proxyStatus?.configured) return;
    setProxyBusy(true);
    setProxyFeedback(null);
    try {
      const res = await fetch('/api/live-tv/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routeMode: nextMode }),
      });
      const data = (await res.json()) as LiveTvProxyPublicStatus & { error?: string };
      if (res.ok) {
        setProxyStatus(data);
        setProxyFeedback({
          kind: 'success',
          text:
            nextMode === 'geo-only'
              ? 'Routing updated: Geo-blocked India CDNs only.'
              : 'Routing updated: All Live TV streams via proxy.',
        });
      }
    } catch {
      // Keep optimistic toggle
    } finally {
      setProxyBusy(false);
    }
  };

  const handleTestProxyConfig = async () => {
    const trimmed = proxyUrlInput.trim();
    if (!trimmed && !proxyStatus?.configured) {
      setProxyFeedback({
        kind: 'error',
        text: 'Enter a proxy URL or save one first before testing.',
      });
      return;
    }

    setProxyTesting(true);
    setProxyFeedback(null);
    try {
      const res = await fetch('/api/live-tv/proxy/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trimmed ? { proxyUrl: trimmed } : {}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        ip?: string;
        country?: string;
        countryCode?: string;
        isIndia?: boolean;
        ffmpegSupported?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setProxyFeedback({
          kind: 'error',
          text: data.error || 'Proxy test failed.',
        });
        return;
      }
      const locationLabel = [data.country, data.countryCode].filter(Boolean).join(' · ');
      if (data.isIndia) {
        setProxyFeedback({
          kind: 'success',
          text: `Connected via India (${data.ip || 'IN'})${data.ffmpegSupported ? '' : ' · SOCKS5 works for HLS/DASH; HTTP proxy needed for FFmpeg remux'}.`,
        });
      } else {
        setProxyFeedback({
          kind: 'warn',
          text: `Tunnel reachable (${locationLabel || data.ip || 'Non-India'}), but exit IP is not in India. JioTV requires an Indian exit IP.`,
        });
      }
    } catch {
      setProxyFeedback({ kind: 'error', text: 'Failed to run proxy connectivity test.' });
    } finally {
      setProxyTesting(false);
    }
  };

  const handleClearProxyConfig = async () => {
    setProxyBusy(true);
    setProxyFeedback(null);
    try {
      const res = await fetch('/api/live-tv/proxy', { method: 'DELETE' });
      const data = (await res.json()) as LiveTvProxyPublicStatus;
      if (res.ok) {
        setProxyStatus(data);
        setProxyUrlInput('');
        setProxyFeedback({
          kind: 'success',
          text: data.configured
            ? `Runtime proxy cleared; falling back to server environment proxy (${data.maskedUrl}).`
            : 'Saved proxy cleared. Live TV streams now use the server default connection.',
        });
      }
    } catch {
      setProxyFeedback({ kind: 'error', text: 'Could not clear saved proxy.' });
    } finally {
      setProxyBusy(false);
    }
  };

  const cycleQualityFilter = () => {
    setQualityFilter((prev) => (prev === 'all' ? 'fhd' : prev === 'fhd' ? 'hd' : 'all'));
  };

  const isCustomSource = !activePreset;
  const activeAccent = currentSlideChannel ? getChannelAccentIndex(currentSlideChannel) : 0;

  return (
    <section
      aria-label="Tamil Live TV Channels"
      className="mx-panel-enter space-y-6 rounded-3xl border border-white/[0.07] bg-[#0B0D13] p-4 text-white shadow-2xl sm:p-7 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
    >
      {/* Clean Editorial Header + Search + Controls (matches MoviesOttView) */}
      <div className="flex flex-col gap-4 border-b border-white/[0.07] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:hidden">
              Live TV
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
              <Radio className="h-3 w-3" aria-hidden="true" />
              24×7 LIVE
            </span>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-slate-400">
            <span>
              {hasSplitLanguages
                ? `${partitionedAll.tamil.length} Tamil · ${partitionedAll.other.length} Other channels`
                : channels.length > 0
                  ? `${channels.length} Tamil channels`
                  : 'Tamil Live Broadcast'}
            </span>
            {fhdCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-cyan-300">{fhdCount} Full HD</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{activePreset ? activePreset.label : 'Custom GitHub M3U'}</span>
            {fetchedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Synced {new Date(fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <div className="relative min-w-[170px] flex-1 lg:w-52 lg:flex-none xl:w-64">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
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
              placeholder="Search channels (Sun, Zee, News, 1080p...)"
              className="h-11 w-full rounded-xl border border-white/[0.09] bg-[#07090E] pl-10 pr-9 text-sm text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => setLocalSearch('')}
                aria-label="Clear channel search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={cycleQualityFilter}
            title="Cycle stream quality filter: All -> Full HD -> HD 720p+"
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              qualityFilter !== 'all'
                ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                : 'border-white/[0.09] bg-[#07090E] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {qualityFilter === 'fhd'
                ? `Full HD (${fhdCount})`
                : qualityFilter === 'hd'
                  ? `HD 720p+ (${hdOrBetterCount})`
                  : 'All Qualities'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowCustomUrlForm((prev) => !prev)}
            title="Load custom GitHub raw M3U playlist URL"
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              showCustomUrlForm || isCustomSource
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                : 'border-white/[0.09] bg-[#07090E] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>M3U URL</span>
          </button>

          <button
            type="button"
            onClick={() => setShowProxyPanel((prev) => !prev)}
            aria-expanded={showProxyPanel}
            title="Configure optional Indian HTTP/SOCKS5 upstream proxy for geo-blocked Live TV channels"
            className={`inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-bold transition-colors cursor-pointer ${
              proxyStatus?.configured
                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                : showProxyPanel
                  ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200'
                  : 'border-white/[0.09] bg-[#07090E] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            {proxyStatus?.configured ? (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{proxyStatus?.configured ? 'India Proxy · ON' : 'India Proxy'}</span>
          </button>

          {!expandedSectionId && (
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'rows' ? 'grid' : 'rows'))}
              aria-label={viewMode === 'rows' ? 'Switch to grid view' : 'Switch to row view'}
              title={viewMode === 'rows' ? 'Grid view' : 'Carousel rows view'}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.09] bg-[#07090E] text-slate-300 hover:text-white cursor-pointer"
            >
              {viewMode === 'rows' ? (
                <Grid className="h-4 w-4" aria-hidden="true" />
              ) : (
                <LayoutList className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void fetchChannels(playlistUrl, true)}
            disabled={loading || syncing}
            aria-label="Refresh Live TV channels"
            title="Reload live TV channel list"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.09] bg-[#07090E] text-slate-300 hover:text-white disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading || syncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Custom GitHub Raw M3U URL Bar */}
      {showCustomUrlForm && (
        <form
          onSubmit={handleApplyCustomPlaylist}
          className="flex flex-col gap-2 rounded-2xl border border-white/[0.08] bg-[#050608] p-3.5 sm:flex-row"
        >
          <label htmlFor="custom-livetv-m3u-url" className="sr-only">
            GitHub Raw M3U Playlist URL
          </label>
          <input
            id="custom-livetv-m3u-url"
            type="url"
            value={customUrlInput}
            onChange={(e) => setCustomUrlInput(e.target.value)}
            placeholder="https://github.com/purupc00-dev/Gmax-JioTV or amazeyourself/m3u or .m3u/.json URL"
            className="h-10 flex-1 rounded-xl border border-white/[0.09] bg-[#0B0D13] px-4 text-xs text-white placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="h-10 rounded-xl bg-white px-5 text-xs font-bold text-slate-950 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              Load Playlist
            </button>
            {isCustomSource && (
              <button
                type="button"
                onClick={handleResetDefaultPlaylist}
                className="inline-flex h-10 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-xs font-semibold text-slate-200 hover:bg-white/[0.1] whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Default
              </button>
            )}
          </div>
        </form>
      )}

      {/* Optional Indian Upstream Proxy Configuration Bar */}
      {showProxyPanel && (
        <form
          onSubmit={handleSaveProxyConfig}
          aria-label="India Upstream Proxy Settings"
          className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#050608] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-bold text-white">
                  Indian Upstream Proxy (Geo-Block Bypass)
                </h3>
                {proxyStatus?.configured ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    {proxyStatus.maskedUrl} ({proxyStatus.source === 'env' ? 'Env' : 'Saved'})
                  </span>
                ) : (
                  <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                    Direct Cloud IP (No Proxy)
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Route India-only channels (JioTV, SunNXT, Zee5, TataPlay) through your own Indian HTTP, HTTPS, or SOCKS5 proxy. Credentials stay masked on the server.
              </p>
            </div>

            <div
              role="group"
              aria-label="Proxy routing scope"
              className="flex items-center rounded-xl border border-white/[0.08] bg-[#0B0D13] p-1"
            >
              <button
                type="button"
                onClick={() => void handleUpdateProxyRouteMode('geo-only')}
                className={`h-8 rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                  proxyRouteMode === 'geo-only'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Geo-Blocked CDNs Only
              </button>
              <button
                type="button"
                onClick={() => void handleUpdateProxyRouteMode('all')}
                className={`h-8 rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                  proxyRouteMode === 'all'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                All Live TV
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="livetv-india-proxy-url" className="sr-only">
              Indian Upstream Proxy URL
            </label>
            <input
              id="livetv-india-proxy-url"
              type="text"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={proxyUrlInput}
              onChange={(e) => setProxyUrlInput(e.target.value)}
              placeholder={
                proxyStatus?.configured
                  ? `Active: ${proxyStatus.maskedUrl} — enter a new proxy URL to replace`
                  : 'http://user:pass@in-proxy.example.com:8080 or socks5://proxy:1080'
              }
              className="h-10 flex-1 rounded-xl border border-white/[0.09] bg-[#0B0D13] px-4 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestProxyConfig()}
                disabled={proxyBusy || proxyTesting}
                className="h-10 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-4 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {proxyTesting ? 'Testing...' : 'Test Proxy'}
              </button>
              <button
                type="submit"
                disabled={proxyBusy || proxyTesting}
                className="h-10 rounded-xl bg-white px-5 text-xs font-bold text-slate-950 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                {proxyBusy ? 'Saving...' : 'Save Proxy'}
              </button>
              {proxyStatus?.source === 'runtime' && (
                <button
                  type="button"
                  onClick={() => void handleClearProxyConfig()}
                  disabled={proxyBusy || proxyTesting}
                  aria-label="Clear saved upstream proxy"
                  className="inline-flex h-10 items-center gap-1 rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {proxyFeedback && (
            <p
              role={proxyFeedback.kind === 'error' ? 'alert' : 'status'}
              className={`rounded-xl border px-3 py-2 text-xs ${
                proxyFeedback.kind === 'error'
                  ? 'border-rose-400/35 bg-rose-500/10 text-rose-200'
                  : proxyFeedback.kind === 'warn'
                    ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              {proxyFeedback.text}
            </p>
          )}
        </form>
      )}

      {/* Segmented Source & Category Filter Bars */}
      {!expandedSectionId && (
        <div className="space-y-2.5">
          <div
            role="group"
            aria-label="Tamil Live TV playlist sources"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible"
          >
            {LIVE_TV_SOURCE_PRESETS.map((preset) => {
              const active = playlistUrl === preset.url;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.url)}
                  title={preset.description}
                  className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-3.5 text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'border border-rose-400/45 bg-rose-500/20 text-rose-200'
                      : 'border border-white/[0.08] bg-[#07090E] text-slate-400 hover:bg-white/[0.07] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {isSplitRepoActive && hasSplitLanguages && (
            <div
              role="group"
              aria-label="Channel language scope"
              className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible"
            >
              {(
                [
                  { id: 'all', label: `All Split (${channels.length})` },
                  { id: 'tamil', label: `Tamil Channels (${partitionedAll.tamil.length})` },
                  { id: 'other', label: `Other Channels (${partitionedAll.other.length})` },
                ] as { id: LanguageScope; label: string }[]
              ).map((item) => {
                const active = languageScope === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setLanguageScope(item.id);
                      setExpandedSectionId(null);
                    }}
                    className={`h-9 shrink-0 whitespace-nowrap rounded-xl px-3.5 text-[11px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'border border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                        : 'border border-white/[0.08] bg-[#07090E] text-slate-300 hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}

          <div
            role="tablist"
            aria-label="Live TV channel categories"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1"
          >
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSelectedCategory(cat);
                    setExpandedSectionId(null);
                  }}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'border border-white/[0.08] bg-[#07090E] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  {cat === 'Favorites' && <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />}
                  {cat === 'All' ? 'All Categories' : cat}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search Results Grid */}
      {effectiveSearch && (
        <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-white sm:text-lg">
                Channels matching "{effectiveSearch}" ({filteredChannels.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Instant filter across {scopedChannels.length} live streams
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setLocalSearch('');
                setLanguageScope('all');
                setSelectedCategory('All');
                setQualityFilter('all');
              }}
              className="h-9 rounded-xl border border-white/12 bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-200 hover:text-white cursor-pointer"
            >
              Clear Filter
            </button>
          </div>

          {filteredChannels.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              No live channels match "{effectiveSearch}". Try clearing filters or switching M3U source.
            </p>
          ) : hasSplitLanguages && languageScope === 'all' && partitionedFiltered.tamil.length > 0 && partitionedFiltered.other.length > 0 ? (
            <div className="space-y-6">
              <div className="space-y-3">
                <h4 className="font-display text-sm font-bold text-emerald-300">
                  Tamil Channels ({partitionedFiltered.tamil.length})
                </h4>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                  {partitionedFiltered.tamil.map((channel) => (
                    <ChannelOttPosterCard
                      key={`search_ta_${channel.id}`}
                      channel={channel}
                      isFav={favoriteSet.has(channel.id)}
                      isPlayingNow={activeChannelId === channel.id}
                      gridMode
                      onPlay={() => onPlayChannel(channel, partitionedFiltered.tamil)}
                      onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-3 border-t border-white/[0.08] pt-5">
                <h4 className="font-display text-sm font-bold text-cyan-300">
                  Other Channels ({partitionedFiltered.other.length})
                </h4>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                  {partitionedFiltered.other.map((channel) => (
                    <ChannelOttPosterCard
                      key={`search_other_${channel.id}`}
                      channel={channel}
                      isFav={favoriteSet.has(channel.id)}
                      isPlayingNow={activeChannelId === channel.id}
                      gridMode
                      onPlay={() => onPlayChannel(channel, partitionedFiltered.other)}
                      onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
              {filteredChannels.map((channel) => (
                <ChannelOttPosterCard
                  key={`search_${channel.id}`}
                  channel={channel}
                  isFav={favoriteSet.has(channel.id)}
                  isPlayingNow={activeChannelId === channel.id}
                  gridMode
                  onPlay={() => onPlayChannel(channel, filteredChannels)}
                  onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Loading Skeleton (matches MoviesOttView OTT skeleton) */}
      {loading && channels.length === 0 && (
        <div className="space-y-6 animate-pulse">
          <div className="h-80 w-full rounded-3xl bg-[#10131C]" />
          {[0, 1].map((row) => (
            <div key={row} className="space-y-3">
              <div className="h-5 w-52 rounded-lg bg-[#10131C]" />
              <div className="flex gap-4 overflow-hidden">
                {[0, 1, 2, 3, 4, 5].map((col) => (
                  <div key={col} className="w-[144px] shrink-0 space-y-2 sm:w-[162px]">
                    <div className="aspect-[2/3] w-full rounded-2xl bg-[#10131C]" />
                    <div className="h-3.5 w-28 rounded bg-[#10131C]" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && errorMsg && channels.length === 0 && (
        <div
          role="alert"
          className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#050608] px-6 py-14 text-center"
        >
          <AlertTriangle className="h-10 w-10 text-rose-400" aria-hidden="true" />
          <h3 className="mt-3 font-display text-lg font-bold text-white">
            Unable to Load Live TV Channels
          </h3>
          <p className="mt-1 max-w-md text-xs text-slate-400">{errorMsg}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void fetchChannels(playlistUrl, true)}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-slate-950 shadow-lg hover:bg-slate-100 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </button>
            {isCustomSource && (
              <button
                type="button"
                onClick={handleResetDefaultPlaylist}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
              >
                Use Default Tamil Repo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Empty State when filtered */}
      {!loading && !errorMsg && !effectiveSearch && channels.length > 0 && filteredChannels.length === 0 && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#050608] px-6 py-12 text-center">
          <Tv className="mx-auto h-9 w-9 text-slate-500" aria-hidden="true" />
          <h3 className="mt-3 font-display text-base font-bold text-white">
            No matching live channels
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Try clearing your quality or category filter to view all available channels.
          </p>
          <button
            type="button"
            onClick={() => {
              setLocalSearch('');
              setLanguageScope('all');
              setSelectedCategory('All');
              setQualityFilter('all');
            }}
            className="mt-4 inline-flex h-10 items-center rounded-full bg-white px-5 text-xs font-bold text-slate-950 hover:bg-slate-100 cursor-pointer"
          >
            Show All Channels
          </button>
        </div>
      )}

      {/* Expanded Category Grid View (opened by clicking section title or "See All") */}
      {!loading && !errorMsg && !effectiveSearch && expandedSection && (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#050608] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setExpandedSectionId(null)}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-4 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </button>
              <div className="min-w-0">
                <h3 className="truncate font-display text-lg font-extrabold text-white sm:text-xl">
                  {expandedSection.title}
                </h3>
                <p className="text-xs tabular-nums text-slate-400">
                  Showing {expandedSection.channels.length} of {expandedSection.totalChannels} channels
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-xl border border-white/[0.08] bg-[#0B0D13] p-1">
                {(
                  [
                    { id: 'default', label: 'Featured' },
                    { id: 'fhd', label: 'Quality' },
                    { id: 'az', label: 'A–Z' },
                  ] as { id: ExpandedSort; label: string }[]
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setExpandedSort(s.id)}
                    className={`h-8 rounded-lg px-3 text-[11px] font-bold transition-colors cursor-pointer ${
                      expandedSort === s.id
                        ? 'bg-white text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={categoryInternalFilter}
                  onChange={(e) => setCategoryInternalFilter(e.target.value)}
                  placeholder="Filter inside category..."
                  className="h-10 w-full rounded-xl border border-white/[0.09] bg-[#0B0D13] pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-rose-400/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {expandedSection.channels.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#050608] py-14 text-center text-xs text-slate-400">
              No channels match "{categoryInternalFilter}" in this category.
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                {expandedSection.channels.slice(0, gridDisplayLimit).map((channel) => (
                  <ChannelOttPosterCard
                    key={`exp_${expandedSection.id}_${channel.id}`}
                    channel={channel}
                    isFav={favoriteSet.has(channel.id)}
                    isPlayingNow={activeChannelId === channel.id}
                    gridMode
                    onPlay={() => onPlayChannel(channel, expandedSection.channels)}
                    onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                  />
                ))}
              </div>
              {expandedSection.channels.length > gridDisplayLimit && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setGridDisplayLimit((prev) => prev + 120)}
                    className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-6 text-xs font-bold text-white hover:bg-white/[0.12] cursor-pointer"
                  >
                    Show More Channels ({expandedSection.channels.length - gridDisplayLimit} remaining)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main OTT Broadcast Stage: Spotlight Carousel + Category Carousels / Grid */}
      {!loading && !errorMsg && !effectiveSearch && !expandedSection && filteredChannels.length > 0 && (
        <div className="space-y-8">
          {/* Live TV Spotlight Hero Carousel (mirrors MoviesOttView Spotlight) */}
          {currentSlideChannel && (
            <div
              onMouseEnter={() => setSlidePaused(true)}
              onMouseLeave={() => setSlidePaused(false)}
              className="relative overflow-hidden rounded-3xl border border-white/[0.09] bg-[#050608] shadow-2xl"
            >
              {/* Switcher Toolbar */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#050608]/85 px-4 py-2.5 backdrop-blur-md">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-2 text-[11px] font-bold tracking-wide text-rose-400">
                    Live TV Spotlight
                  </span>
                  {(
                    [
                      {
                        id: 'featured',
                        label: languageScope === 'other' ? 'Top Other HD' : 'Top Tamil HD',
                        count: spotlightLists.featured.length,
                      },
                      ...(spotlightLists.networks.length > 0
                        ? [{ id: 'networks' as const, label: 'Sun & Zee', count: spotlightLists.networks.length }]
                        : []),
                      ...(spotlightLists.favorites.length > 0
                        ? [{ id: 'favorites' as const, label: 'Favorites', count: spotlightLists.favorites.length }]
                        : []),
                    ] as { id: SpotlightTab; label: string; count: number }[]
                  ).map((st) => {
                    const active = spotlightTab === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setSpotlightTab(st.id)}
                        className={`h-8 whitespace-nowrap rounded-lg px-3 text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-slate-950 shadow-sm'
                            : 'bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white'
                        }`}
                      >
                        {st.label}
                        {st.count > 0 ? ` (${st.count})` : ''}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIndex((prev) =>
                        activeSlideList.length > 0
                          ? (prev - 1 + activeSlideList.length) % activeSlideList.length
                          : 0
                      )
                    }
                    aria-label="Previous channel spotlight"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/5 text-white hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-[40px] text-center font-mono text-[11px] tabular-nums text-slate-300">
                    {slideIndex + 1}/{activeSlideList.length}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIndex((prev) =>
                        activeSlideList.length > 0 ? (prev + 1) % activeSlideList.length : 0
                      )
                    }
                    aria-label="Next channel spotlight"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/5 text-white hover:bg-white/15 cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Balanced 2-Column Hero Stage */}
              <div className="relative min-h-[280px] sm:min-h-[320px]">
                <div
                  className={`absolute inset-0 bg-gradient-to-br opacity-80 ${CHANNEL_CARD_GRADIENTS[activeAccent]}`}
                />
                {currentSlideChannel.logoUrl && (
                  <img
                    key={currentSlideChannel.id}
                    src={currentSlideChannel.logoUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="pointer-events-none absolute right-6 top-1/2 h-64 w-64 -translate-y-1/2 object-contain opacity-15 blur-sm"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#050608] via-[#050608]/80 to-[#050608]/30" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#050608] via-[#050608]/85 to-transparent" />

                <div className="relative flex min-h-[280px] items-end justify-between gap-8 p-5 sm:min-h-[320px] sm:p-8">
                  <div className="max-w-2xl flex-1">
                    <p className="text-xs font-semibold tabular-nums text-emerald-300">
                      {[
                        'LIVE BROADCAST',
                        currentSlideChannel.sourceLabel || currentSlideChannel.language,
                        currentSlideChannel.group,
                        currentSlideChannel.quality || 'HD Stream',
                        currentSlideChannel.format.toUpperCase(),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>

                    <h3
                      className="mt-2 font-display text-2xl font-black tracking-tight text-white sm:text-4xl"
                      style={{ textWrap: 'balance' }}
                    >
                      {currentSlideChannel.name}
                    </h3>

                    <p className="mt-2.5 line-clamp-2 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                      Streaming live in {currentSlideChannel.language || 'HD'} ({currentSlideChannel.group}) with adaptive buffer control, low-latency proxy routing &amp; studio EQ audio processing.
                    </p>

                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onPlayChannel(currentSlideChannel, filteredChannels)}
                        className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-xs font-bold text-slate-950 shadow-lg transition-colors hover:bg-slate-100 cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-slate-950" aria-hidden="true" />
                        {activeChannelId === currentSlideChannel.id ? 'Watching Now' : 'Watch Live'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavoriteChannel(currentSlideChannel.id)}
                        className={`inline-flex h-11 items-center gap-2 rounded-full border px-5 text-xs font-bold backdrop-blur-md transition-colors cursor-pointer ${
                          favoriteSet.has(currentSlideChannel.id)
                            ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                            : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                        }`}
                      >
                        <Star
                          className={`h-4 w-4 ${
                            favoriteSet.has(currentSlideChannel.id) ? 'fill-amber-400 text-amber-400' : ''
                          }`}
                          aria-hidden="true"
                        />
                        {favoriteSet.has(currentSlideChannel.id) ? 'Favorited' : 'Add to Favorites'}
                      </button>
                    </div>

                    {/* Slide Dots */}
                    {activeSlideList.length > 1 && (
                      <div className="mt-5 flex items-center gap-1.5">
                        {activeSlideList.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setSlideIndex(idx)}
                            aria-label={`Show slide ${idx + 1}: ${item.name}`}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === slideIndex
                                ? 'w-7 bg-white'
                                : 'w-2 bg-white/30 hover:bg-white/60'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Crisp Desktop Channel Card Anchor */}
                  <button
                    type="button"
                    onClick={() => onPlayChannel(currentSlideChannel, filteredChannels)}
                    className={`hidden h-56 w-40 shrink-0 flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-gradient-to-br p-4 shadow-2xl transition-transform hover:scale-[1.03] md:flex cursor-pointer ${CHANNEL_CARD_GRADIENTS[activeAccent]}`}
                  >
                    {currentSlideChannel.logoUrl ? (
                      <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-white/95 p-2.5 shadow-lg">
                        <img
                          src={currentSlideChannel.logoUrl}
                          alt={currentSlideChannel.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain"
                        />
                      </div>
                    ) : (
                      <Tv className="h-12 w-12 text-rose-400" aria-hidden="true" />
                    )}
                    <span className="mt-3 line-clamp-2 text-center text-xs font-bold text-white">
                      {currentSlideChannel.name}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {viewMode === 'grid' ? (
            hasSplitLanguages &&
            languageScope === 'all' &&
            partitionedFiltered.tamil.length > 0 &&
            partitionedFiltered.other.length > 0 ? (
              <div className="space-y-8">
                <div className="space-y-4">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-base font-bold text-emerald-300 sm:text-lg">
                      Tamil Channels ({partitionedFiltered.tamil.length})
                    </h3>
                    <span className="text-xs text-slate-400">
                      {selectedCategory === 'All' ? 'All Tamil Categories' : selectedCategory}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                    {partitionedFiltered.tamil.slice(0, gridDisplayLimit).map((channel) => (
                      <ChannelOttPosterCard
                        key={`grid_ta_${channel.id}`}
                        channel={channel}
                        isFav={favoriteSet.has(channel.id)}
                        isPlayingNow={activeChannelId === channel.id}
                        gridMode
                        onPlay={() => onPlayChannel(channel, partitionedFiltered.tamil)}
                        onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-4 border-t border-white/[0.08] pt-6">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-base font-bold text-cyan-300 sm:text-lg">
                      Other Channels ({partitionedFiltered.other.length})
                    </h3>
                    <span className="text-xs text-slate-400">
                      {selectedCategory === 'All' ? 'Non-Tamil Categories' : selectedCategory}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                    {partitionedFiltered.other.slice(0, gridDisplayLimit).map((channel) => (
                      <ChannelOttPosterCard
                        key={`grid_other_${channel.id}`}
                        channel={channel}
                        isFav={favoriteSet.has(channel.id)}
                        isPlayingNow={activeChannelId === channel.id}
                        gridMode
                        onPlay={() => onPlayChannel(channel, partitionedFiltered.other)}
                        onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                      />
                    ))}
                  </div>
                  {(partitionedFiltered.tamil.length > gridDisplayLimit ||
                    partitionedFiltered.other.length > gridDisplayLimit) && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        onClick={() => setGridDisplayLimit((prev) => prev + 120)}
                        className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-6 text-xs font-bold text-white hover:bg-white/[0.12] cursor-pointer"
                      >
                        Show More Channels
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between">
                  <h3 className="font-display text-base font-bold text-white sm:text-lg">
                    {languageScope === 'other'
                      ? `Other Channels Grid (${filteredChannels.length})`
                      : `Tamil Channels Grid (${filteredChannels.length})`}
                  </h3>
                  <span className="text-xs text-emerald-300">
                    {selectedCategory === 'All' ? 'All Categories' : selectedCategory}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                  {filteredChannels.slice(0, gridDisplayLimit).map((channel) => (
                    <ChannelOttPosterCard
                      key={`grid_${channel.id}`}
                      channel={channel}
                      isFav={favoriteSet.has(channel.id)}
                      isPlayingNow={activeChannelId === channel.id}
                      gridMode
                      onPlay={() => onPlayChannel(channel, filteredChannels)}
                      onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                    />
                  ))}
                </div>
                {filteredChannels.length > gridDisplayLimit && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setGridDisplayLimit((prev) => prev + 120)}
                      className="inline-flex h-11 items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-6 text-xs font-bold text-white hover:bg-white/[0.12] cursor-pointer"
                    >
                      Show More Channels ({filteredChannels.length - gridDisplayLimit} remaining)
                    </button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-8">
              {allSections.map((section) => (
                <div key={section.id} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openCategoryGrid(section.id)}
                      className="group flex min-w-0 items-center gap-2 text-left cursor-pointer"
                    >
                      <h3 className="truncate font-display text-base font-bold text-white group-hover:text-rose-300 sm:text-lg">
                        {section.title}
                      </h3>
                      <ChevronRight
                        className="h-5 w-5 shrink-0 text-rose-400 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => openCategoryGrid(section.id)}
                      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 text-xs font-semibold tabular-nums text-slate-300 hover:border-white/25 hover:text-white cursor-pointer"
                    >
                      <span>See All ({section.channels.length})</span>
                      <ChevronRight className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="no-scrollbar flex gap-4 overflow-x-auto pb-2">
                    {section.channels.slice(0, 32).map((channel) => (
                      <ChannelOttPosterCard
                        key={`${section.id}_${channel.id}`}
                        channel={channel}
                        isFav={favoriteSet.has(channel.id)}
                        isPlayingNow={activeChannelId === channel.id}
                        onPlay={() => onPlayChannel(channel, section.channels)}
                        onToggleFavorite={() => onToggleFavoriteChannel(channel.id)}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
