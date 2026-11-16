export type SpotifyEntityType = 'track' | 'playlist' | 'album' | 'artist' | 'episode' | 'show';

export interface SpotifyPreset {
  id: string;
  title: string;
  subtitle: string;
  type: SpotifyEntityType;
  spotifyId: string;
}

export interface StreamTrackResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  streamUrl: string;
  durationSec: number;
  sourceLabel: 'Full Stream' | '30s Preview';
  codec: string;
}

export const SPOTIFY_PRESETS: SpotifyPreset[] = [
  {
    id: 'tamil-hits',
    title: 'Hot Hits Tamil',
    subtitle: 'Latest Kollywood & Tamil viral tracks',
    type: 'playlist',
    spotifyId: '37i9dQZF1DX1i3hvzHpcQV',
  },
  {
    id: 'hindi-hits',
    title: 'Hot Hits Hindi',
    subtitle: 'Top Bollywood & Indie hits',
    type: 'playlist',
    spotifyId: '37i9dQZF1DX0XUfTFmNBRM',
  },
  {
    id: 'global-top',
    title: 'Today’s Top Hits',
    subtitle: 'Global Spotify chart-toppers',
    type: 'playlist',
    spotifyId: '37i9dQZF1DXcBWIGoYBM5M',
  },
  {
    id: 'lofi-beats',
    title: 'Lofi Beats',
    subtitle: 'Chill instrumental focus mix',
    type: 'playlist',
    spotifyId: '37i9dQZF1DWWQRwui0ExPn',
  },
  {
    id: 'beast-mode',
    title: 'Beast Mode',
    subtitle: 'High-energy workout & hip-hop',
    type: 'playlist',
    spotifyId: '37i9dQZF1DX76Wlfdnj7AP',
  },
  {
    id: 'phonk-drive',
    title: 'Night Drive Mix',
    subtitle: 'Electronic & bass-heavy nocturnal cuts',
    type: 'playlist',
    spotifyId: '37i9dQZF1DXdLEN7aqioXM',
  },
];

const VALID_TYPES = new Set<SpotifyEntityType>([
  'track',
  'playlist',
  'album',
  'artist',
  'episode',
  'show',
]);

/**
 * Parses a Spotify HTTP URL (e.g. https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=...)
 * or Spotify URI (spotify:playlist:37i9dQZF1DXcBWIGoYBM5M) into an embeddable URL.
 */
export function parseSpotifyUrlToEmbed(rawInput: string): {
  type: SpotifyEntityType;
  id: string;
  embedUrl: string;
  webUrl: string;
} | null {
  const input = rawInput.trim();
  if (!input) return null;

  // Handle spotify:<type>:<id> URIs
  const uriMatch = input.match(/^spotify:([a-z]+):([a-zA-Z0-9]+)$/i);
  if (uriMatch) {
    const type = uriMatch[1].toLowerCase() as SpotifyEntityType;
    const id = uriMatch[2];
    if (VALID_TYPES.has(type)) {
      return {
        type,
        id,
        embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
        webUrl: `https://open.spotify.com/${type}/${id}`,
      };
    }
  }

  // Handle https://open.spotify.com/[intl-xx/][embed/]<type>/<id>
  try {
    const parsed = new URL(input.startsWith('http') ? input : `https://${input}`);
    if (!parsed.hostname.endsWith('spotify.com')) return null;

    const segments = parsed.pathname.split('/').filter(Boolean);
    for (let i = 0; i < segments.length - 1; i++) {
      const candidate = segments[i].toLowerCase() as SpotifyEntityType;
      if (VALID_TYPES.has(candidate)) {
        const id = segments[i + 1];
        if (/^[a-zA-Z0-9]+$/.test(id)) {
          return {
            type: candidate,
            id,
            embedUrl: `https://open.spotify.com/embed/${candidate}/${id}?utm_source=generator&theme=0`,
            webUrl: `https://open.spotify.com/${candidate}/${id}`,
          };
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function buildSpotifyEmbedUrl(type: SpotifyEntityType, id: string): string {
  return `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`;
}

/**
 * Searches ad-free full-length tracks (Audius Open Discovery) with automatic fallback to iTunes catalog search.
 */
export async function searchBuiltInMusicCatalog(query: string): Promise<StreamTrackResult[]> {
  const clean = query.trim();
  if (!clean) return [];

  // 1. Try Audius open streaming catalog (full-length MP3 streams, no login, CORS enabled)
  try {
    const audiusRes = await fetch(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(clean)}&app_name=MXStudio`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (audiusRes.ok) {
      const payload = (await audiusRes.json()) as {
        data?: Array<{
          id: string;
          title?: string;
          duration?: number;
          genre?: string;
          artwork?: { '150x150'?: string; '480x480'?: string };
          user?: { name?: string };
        }>;
      };
      const items = (payload.data ?? [])
        .filter((t) => Boolean(t.id && t.title))
        .slice(0, 12)
        .map<StreamTrackResult>((t) => ({
          id: `audius-${t.id}`,
          title: t.title || 'Untitled Track',
          artist: t.user?.name || 'Independent Artist',
          album: t.genre || 'Streaming',
          artworkUrl: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
          streamUrl: `https://discoveryprovider.audius.co/v1/tracks/${t.id}/stream?app_name=MXStudio`,
          durationSec: Math.max(30, Number(t.duration) || 180),
          sourceLabel: 'Full Stream',
          codec: 'MP3 Stream',
        }));

      if (items.length > 0) return items;
    }
  } catch {
    // Fallback to iTunes Search API
  }

  // 2. Fallback to iTunes public catalog search (CORS enabled, no auth)
  try {
    const itunesRes = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(clean)}&media=music&limit=12`,
      { signal: AbortSignal.timeout(4500) }
    );
    if (itunesRes.ok) {
      const payload = (await itunesRes.json()) as {
        results?: Array<{
          trackId?: number;
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          artworkUrl100?: string;
          previewUrl?: string;
          trackTimeMillis?: number;
        }>;
      };
      return (payload.results ?? [])
        .filter((r) => Boolean(r.previewUrl && r.trackName))
        .map<StreamTrackResult>((r, idx) => ({
          id: `itunes-${r.trackId ?? idx}`,
          title: r.trackName || 'Unknown Track',
          artist: r.artistName || 'Unknown Artist',
          album: r.collectionName || 'Single',
          artworkUrl: (r.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
          streamUrl: r.previewUrl || '',
          durationSec: 30,
          sourceLabel: '30s Preview',
          codec: 'AAC M4A',
        }));
    }
  } catch {
    // Return empty cleanly
  }

  return [];
}
