import type { MediaItem } from '../types/media';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface AmbientMusicPalette {
  topBg: string;
  midBg: string;
  bottomBg: string;
  accentHex: string;
  backgroundCss: string;
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Mixes a sampled artwork RGB color toward a dark/light base color by ratio t (0..1).
 */
function mixRgb(base: RgbColor, tint: RgbColor, t: number): RgbColor {
  const clamped = Math.max(0, Math.min(1, t));
  return {
    r: clampByte(base.r + (tint.r - base.r) * clamped),
    g: clampByte(base.g + (tint.g - base.g) * clamped),
    b: clampByte(base.b + (tint.b - base.b) * clamped),
  };
}

/**
 * Formats seconds in Samsung Music's compact timestamp style:
 *   5    -> "0:05"
 *   65   -> "1:05"
 *   377  -> "6:17"
 *   3665 -> "1:01:05"
 */
export function formatCompactMusicTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${ss}`;
  }
  return `${mins}:${ss}`;
}

/**
 * Computes a full-bleed Samsung Music-style vertical ambient gradient from an album cover's
 * dominant RGB color, guaranteeing crisp WCAG contrast in both Dark and Light themes.
 */
export function computeAmbientMusicPalette(
  sampledRgb: RgbColor | null | undefined,
  theme: 'dark' | 'light',
): AmbientMusicPalette {
  // Default organic studio-olive / emerald tint when no artwork pixels are available yet
  const raw: RgbColor = sampledRgb
    ? {
        r: clampByte(sampledRgb.r),
        g: clampByte(sampledRgb.g),
        b: clampByte(sampledRgb.b),
      }
    : { r: 62, g: 118, b: 56 };

  // Slightly boost chroma if color is nearly grayscale so ambient mood stays alive
  const avg = (raw.r + raw.g + raw.b) / 3;
  const boosted: RgbColor = {
    r: clampByte(avg + (raw.r - avg) * 1.25),
    g: clampByte(avg + (raw.g - avg) * 1.25),
    b: clampByte(avg + (raw.b - avg) * 1.25),
  };

  if (theme === 'light') {
    const top = mixRgb({ r: 249, g: 251, b: 253 }, boosted, 0.06);
    const mid = mixRgb({ r: 240, g: 245, b: 249 }, boosted, 0.22);
    const bottom = mixRgb({ r: 232, g: 238, b: 244 }, boosted, 0.16);
    const accent = mixRgb({ r: 15, g: 23, b: 42 }, boosted, 0.28);

    const topBg = rgbToHex(top.r, top.g, top.b);
    const midBg = rgbToHex(mid.r, mid.g, mid.b);
    const bottomBg = rgbToHex(bottom.r, bottom.g, bottom.b);

    return {
      topBg,
      midBg,
      bottomBg,
      accentHex: rgbToHex(accent.r, accent.g, accent.b),
      backgroundCss: `linear-gradient(180deg, ${topBg} 0%, ${topBg} 28%, ${midBg} 74%, ${bottomBg} 100%)`,
    };
  }

  // Dark theme: deep near-black top behind status bar & cover, rising into subtle rich album glow
  // behind the controls (exact Samsung Music atmosphere), settling into deep charcoal bottom.
  const top = mixRgb({ r: 5, g: 7, b: 6 }, boosted, 0.04);
  const mid = mixRgb({ r: 11, g: 15, b: 12 }, boosted, 0.28);
  const bottom = mixRgb({ r: 10, g: 13, b: 11 }, boosted, 0.17);
  const accent = mixRgb({ r: 240, g: 248, b: 242 }, boosted, 0.22);

  const topBg = rgbToHex(top.r, top.g, top.b);
  const midBg = rgbToHex(mid.r, mid.g, mid.b);
  const bottomBg = rgbToHex(bottom.r, bottom.g, bottom.b);

  return {
    topBg,
    midBg,
    bottomBg,
    accentHex: rgbToHex(accent.r, accent.g, accent.b),
    backgroundCss: `linear-gradient(180deg, ${topBg} 0%, ${topBg} 32%, ${midBg} 76%, ${bottomBg} 100%)`,
  };
}

/**
 * Deterministically picks a refined fallback RGB tint from a song's title/id so every track
 * without an external cover or CORS-readable image still gets a distinct ambient mood.
 */
export function deriveFallbackRgbFromSeed(seed: string): RgbColor {
  const palette: RgbColor[] = [
    { r: 54, g: 124, b: 48 }, // Classic Samsung olive-emerald
    { r: 46, g: 104, b: 132 }, // Deep sapphire teal
    { r: 134, g: 82, b: 46 }, // Warm amber bronze
    { r: 92, g: 64, b: 134 }, // Velvet indigo
    { r: 124, g: 56, b: 74 }, // Rose burgundy
    { r: 42, g: 116, b: 96 }, // Forest jade
  ];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

/**
 * Splits a media item's title & metadata into a clean primary Song Title + Artist subtitle
 * without ugly file extensions, site tags, or technical clutter.
 */
export function resolveMusicTrackDisplay(
  item: Pick<MediaItem, 'title' | 'filename' | 'folder' | 'audioTracks'> & {
    artist?: string;
    album?: string;
  },
): {
  title: string;
  subtitle: string;
  artist?: string;
} {
  const rawTitle = (item.title || item.filename || 'Unknown Track')
    .replace(/\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|aiff|alac)$/i, '')
    .trim();
  const explicitArtist = item.artist?.trim();

  if (explicitArtist) {
    return {
      title: rawTitle || 'Unknown Track',
      subtitle: explicitArtist,
      artist: explicitArtist,
    };
  }

  // If title uses "Song — Subtitle", split gracefully for clean two-line hierarchy
  const emDashParts = rawTitle.split(/\s+[—–]\s+/);
  if (emDashParts.length === 2 && emDashParts[0].trim() && emDashParts[1].trim()) {
    return {
      title: emDashParts[0].trim(),
      subtitle: emDashParts[1].trim(),
    };
  }

  // If title or filename contains "A - B", check smart hyphen split (e.g. "Artist - Song" vs "Song - Artist1, Artist2")
  const hyphenParts = rawTitle.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (hyphenParts.length === 2) {
    const [left, right] = hyphenParts;
    const rightHasMulti = /,\s*[a-z]|\s+(?:&|feat\.?|ft\.?)\s+/i.test(right);
    const leftLooksSongMod = /\((?:from\s+|remix|lofi|unplugged|acoustic|bgm|theme)/i.test(left);
    const rightLooksSongMod = /\((?:from\s+|remix|lofi|unplugged|acoustic|bgm|theme)/i.test(right);

    if (rightHasMulti || (leftLooksSongMod && !rightLooksSongMod)) {
      return { title: left, subtitle: right, artist: right };
    }
    return { title: right, subtitle: left, artist: left };
  }

  const fallbackSubtitle =
    item.folder && item.folder.toLowerCase() !== 'unknown'
      ? item.folder
      : item.audioTracks?.[0] || 'Unknown Artist';

  return {
    title: rawTitle || 'Unknown Track',
    subtitle: fallbackSubtitle,
  };
}
