import React, { useEffect, useState } from 'react';
import {
  Disc3,
  ExternalLink,
  Link2,
  Loader2,
  Music,
  Play,
  Radio,
  Search,
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import {
  SPOTIFY_PRESETS,
  buildSpotifyEmbedUrl,
  parseSpotifyUrlToEmbed,
  searchBuiltInMusicCatalog,
  type SpotifyPreset,
  type StreamTrackResult,
} from '../utils/spotify';
import { formatDuration } from '../utils/subtitles';

interface SpotifyMusicViewProps {
  onPlayStreamTrack: (item: MediaItem) => void;
}

export function SpotifyMusicView({ onPlayStreamTrack }: SpotifyMusicViewProps) {
  const [activePreset, setActivePreset] = useState<SpotifyPreset>(SPOTIFY_PRESETS[0]);
  const [embedUrl, setEmbedUrl] = useState<string>(
    buildSpotifyEmbedUrl(SPOTIFY_PRESETS[0].type, SPOTIFY_PRESETS[0].spotifyId)
  );
  const [externalWebUrl, setExternalWebUrl] = useState<string>(
    `https://open.spotify.com/${SPOTIFY_PRESETS[0].type}/${SPOTIFY_PRESETS[0].spotifyId}`
  );
  const [spotifyLinkInput, setSpotifyLinkInput] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const [trackQuery, setTrackQuery] = useState('A.R. Rahman');
  const [results, setResults] = useState<StreamTrackResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTouched, setSearchTouched] = useState(false);
  const [brokenArtworkIds, setBrokenArtworkIds] = useState<Set<string>>(new Set());

  const runSearch = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setIsSearching(true);
    setSearchTouched(true);
    try {
      const tracks = await searchBuiltInMusicCatalog(trimmed);
      setResults(tracks);
    } finally {
      setIsSearching(false);
    }
  };

  useEffect(() => {
    runSearch('A.R. Rahman');
  }, []);

  const handleLoadSpotifyUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSpotifyUrlToEmbed(spotifyLinkInput);
    if (!parsed) {
      setLinkError(
        'Enter a valid open.spotify.com URL or spotify: URI (track, playlist, album, or artist).'
      );
      return;
    }
    setLinkError(null);
    setEmbedUrl(parsed.embedUrl);
    setExternalWebUrl(parsed.webUrl);
  };

  const handleSelectPreset = (preset: SpotifyPreset) => {
    setActivePreset(preset);
    setLinkError(null);
    setEmbedUrl(buildSpotifyEmbedUrl(preset.type, preset.spotifyId));
    setExternalWebUrl(`https://open.spotify.com/${preset.type}/${preset.spotifyId}`);
  };

  const handleLaunchInMxPlayer = (track: StreamTrackResult) => {
    const item: MediaItem = {
      id: track.id,
      title: `${track.title} — ${track.artist}`,
      filename: `${track.title}.mp3`,
      folder: 'Spotify & Stream',
      kind: 'audio',
      durationSec: track.durationSec,
      resumeSec: 0,
      sizeBytes: 0,
      resolution: track.sourceLabel,
      codec: track.codec,
      dateAdded: new Date().toISOString().slice(0, 10),
      thumbnailUrl: track.artworkUrl || undefined,
      sceneTheme: 'audio',
      sourceUrl: track.streamUrl,
      isPrivate: false,
      audioTracks: [track.codec],
      defaultSubtitles: [],
    };
    onPlayStreamTrack(item);
  };

  return (
    <div className="mx-panel-enter space-y-5">
      {/* Embedded Spotify Web Player Panel */}
      <section className="glass-panel rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/25 to-teal-500/20 text-emerald-200">
              <Radio className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Spotify Web Player (In-App)
              </h2>
              <p className="text-xs text-slate-300">
                Browse curated stations or load any Spotify playlist, album, or track directly inside MX Studio without login.
              </p>
            </div>
          </div>

          <a
            href={externalWebUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3.5 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.14] hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            Open Spotify Tab
          </a>
        </div>

        {/* Direct Spotify Link / URI Loader */}
        <form
          onSubmit={handleLoadSpotifyUrl}
          className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <div className="relative flex-1">
            <Link2
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-300"
              aria-hidden="true"
            />
            <label htmlFor="spotify-link-input" className="sr-only">
              Paste Spotify link or URI
            </label>
            <input
              id="spotify-link-input"
              type="text"
              value={spotifyLinkInput}
              onChange={(e) => {
                setLinkError(null);
                setSpotifyLinkInput(e.target.value);
              }}
              placeholder="Paste Spotify URL or URI (e.g. https://open.spotify.com/playlist/...)"
              className="glass-input h-10 w-full rounded-xl pl-9 pr-3 text-xs text-white placeholder:text-slate-400 focus:outline-none sm:text-sm"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-4 text-xs font-semibold text-white shadow-md shadow-emerald-500/20 transition-all duration-150 hover:brightness-110 active:scale-[0.97] cursor-pointer"
          >
            Load in Player
          </button>
        </form>

        {linkError && (
          <p className="mt-2 text-xs text-rose-300" role="alert">
            {linkError}
          </p>
        )}

        {/* Quick Curated Stations */}
        <div className="mt-4 flex flex-wrap gap-2">
          {SPOTIFY_PRESETS.map((preset) => {
            const selected =
              embedUrl.includes(preset.spotifyId) && activePreset.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`min-h-[36px] rounded-xl px-3.5 text-xs font-medium transition-all duration-150 cursor-pointer ${
                  selected
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow-sm shadow-emerald-500/25'
                    : 'border border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                {preset.title}
              </button>
            );
          })}
        </div>

        {/* Embedded Spotify Frame */}
        <div className="relative mt-4 overflow-hidden rounded-xl border border-white/15 bg-gradient-to-br from-emerald-950/60 via-slate-900/70 to-cyan-950/60">
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <Radio className="h-6 w-6 text-emerald-300/70" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-slate-200">
              Spotify Web Player ({activePreset.title})
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              If embeds are restricted on this network, use the live stream search below or &quot;Open Spotify Tab&quot;.
            </p>
          </div>
          <iframe
            title="Spotify Web Player"
            src={embedUrl}
            width="100%"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            loading="lazy"
            className="relative z-10 block h-[156px] w-full border-0 sm:h-[212px]"
          />
        </div>
      </section>

      {/* Inbuilt No-Login Music Search wired to MX Studio Audio Engine */}
      <section className="glass-panel rounded-2xl">
        <div className="p-4 sm:p-6">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Inbuilt Stream Search &amp; 10-Band EQ Player
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Search tracks directly without sign-in and play them inside MX Studio&apos;s audio engine with 200% boost and background play.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(trackQuery);
            }}
            className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-300"
                aria-hidden="true"
              />
              <label htmlFor="music-catalog-search" className="sr-only">
                Search songs or artists
              </label>
              <input
                id="music-catalog-search"
                type="search"
                value={trackQuery}
                onChange={(e) => setTrackQuery(e.target.value)}
                placeholder="Search songs, artists, Tamil, Hindi, Lo-Fi..."
                className="glass-input h-10 w-full rounded-xl pl-9 pr-3 text-sm text-white placeholder:text-slate-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 text-xs font-semibold text-white shadow-md shadow-blue-600/20 transition-all duration-150 hover:brightness-110 active:scale-[0.97] cursor-pointer disabled:opacity-60"
            >
              {isSearching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Search Music
            </button>
          </form>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {['Anirudh', 'A.R. Rahman', 'Ilaiyaraaja', 'Lofi Chill', 'Synthwave', 'Arijit Singh'].map(
              (chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setTrackQuery(chip);
                    runSearch(chip);
                  }}
                  className="rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.14] hover:text-white cursor-pointer"
                >
                  {chip}
                </button>
              )
            )}
          </div>
        </div>

        <div className="border-t border-white/10">
          {isSearching ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-300" aria-hidden="true" />
              Searching live music streams...
            </div>
          ) : results.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-300">
              {searchTouched
                ? 'No playable streams found for this query right now. Try another artist or open a Spotify link above.'
                : 'Enter a track or artist name above to stream directly in MX Studio.'}
            </div>
          ) : (
            <div className="divide-y divide-white/10">
              {results.map((track) => (
                <article
                  key={track.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-white/[0.05] sm:px-6"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-black/40 text-slate-300">
                      {track.artworkUrl && !brokenArtworkIds.has(track.id) ? (
                        <img
                          src={track.artworkUrl}
                          alt={track.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setBrokenArtworkIds((prev) => new Set(prev).add(track.id))
                          }
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Disc3 className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-sm font-semibold text-white truncate">
                        {track.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-300 truncate tabular-nums">
                        {track.artist} · {track.album} · {formatDuration(track.durationSec)} ·{' '}
                        {track.sourceLabel}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleLaunchInMxPlayer(track)}
                    aria-label={`Play ${track.title}`}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-3.5 text-xs font-semibold text-white shadow-sm shadow-emerald-500/20 transition-all duration-150 hover:brightness-110 active:scale-[0.97] cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    <span className="hidden sm:inline">Play</span>
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="flex items-center gap-2 px-1 text-[11px] text-slate-500">
        <Music className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        <span>
          Note: Spotify Web embeds play previews/stations without login; full DRM-protected Spotify library streaming requires signing in inside Android APK&apos;s inbuilt Spotify WebView.
        </span>
      </div>
    </div>
  );
}
