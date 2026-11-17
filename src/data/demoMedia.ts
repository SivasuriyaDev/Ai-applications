import type { MediaItem } from '../types/media';
import alpineThumb from '../assets/images/cinema_alpine_frame_1794904407998.jpg';
import tokyoThumb from '../assets/images/cinema_tokyo_rain_1794904408622.jpg';
import duneThumb from '../assets/images/cinema_dune_horizon_1794904408215.jpg';
import consoleThumb from '../assets/images/audio_mastering_console_1794904408199.jpg';

// Curated Studio Showcase Reels so Continue Watching, Bookmarks, Color Grading, and Audio EQ
// are immediately inspectable out of the box; user scans/imports merge seamlessly alongside.
export const DEMO_MEDIA: MediaItem[] = [
  {
    id: 'studio-alpine-observatory',
    title: 'Alpine Observatory — Blue Hour 4K Master',
    filename: 'Alpine_Observatory_4K_HDR.mkv',
    folder: 'Cinema Reels',
    kind: 'video',
    durationSec: 428,
    resumeSec: 164,
    sizeBytes: 2_380_000_000,
    resolution: '3840x2160',
    codec: 'HEVC 10-bit',
    dateAdded: '2026-11-16',
    thumbnailUrl: alpineThumb,
    sceneTheme: 'alpine',
    isNew: true,
    isPrivate: false,
    isFavorite: true,
    bookmarks: [
      {
        id: 'bm-alpine-1',
        timeSec: 48,
        label: 'Ridge Golden Spill',
        createdAt: '2026-11-16T10:00:00.000Z',
      },
      {
        id: 'bm-alpine-2',
        timeSec: 215,
        label: 'Telemetry Room',
        createdAt: '2026-11-16T10:03:00.000Z',
      },
    ],
    audioTracks: ['English Dolby Atmos', 'Tamil 5.1 AC3', 'Director Commentary'],
    defaultSubtitles: [
      {
        id: 1,
        startMs: 0,
        endMs: 4200,
        text: 'Station Four opens shutters ahead of the winter solstice sweep.',
      },
      {
        id: 2,
        startMs: 162000,
        endMs: 168500,
        text: 'Telemetry locked. Notice the tungsten glow against the snowfield.',
      },
      {
        id: 3,
        startMs: 213000,
        endMs: 219000,
        text: 'Barometric drop recorded across the northern ridge.',
      },
    ],
    subtitleTracks: [
      {
        lang: 'en',
        label: 'English',
        cues: [
          {
            id: 1,
            startMs: 0,
            endMs: 4200,
            text: 'Station Four opens shutters ahead of the winter solstice sweep.',
          },
          {
            id: 2,
            startMs: 162000,
            endMs: 168500,
            text: 'Telemetry locked. Notice the tungsten glow against the snowfield.',
          },
        ],
      },
      {
        lang: 'ta',
        label: 'Tamil (தமிழ்)',
        cues: [
          {
            id: 1,
            startMs: 0,
            endMs: 4200,
            text: 'குளிர்கால ஆய்வகத்தின் கதவுகள் திறக்கப்படுகின்றன.',
          },
          {
            id: 2,
            startMs: 162000,
            endMs: 168500,
            text: 'பனிமலையில் ஒளிரும் ஆய்வக விளக்குகள்.',
          },
        ],
      },
    ],
  },
  {
    id: 'studio-tokyo-rain',
    title: 'Shinjuku Nocturne — Anamorphic Rain Study',
    filename: 'Shinjuku_Nocturne_Anamorphic.mp4',
    folder: 'Cinema Reels',
    kind: 'video',
    durationSec: 312,
    resumeSec: 86,
    sizeBytes: 1_140_000_000,
    resolution: '2560x1080',
    codec: 'H.264 High',
    dateAdded: '2026-11-15',
    thumbnailUrl: tokyoThumb,
    sceneTheme: 'tokyo',
    isPrivate: false,
    isFavorite: false,
    bookmarks: [
      {
        id: 'bm-tokyo-1',
        timeSec: 84,
        label: 'Crosswalk Reflections',
        createdAt: '2026-11-15T20:00:00.000Z',
      },
    ],
    audioTracks: ['Japanese TrueHD', 'English 2.0 Stereo'],
    defaultSubtitles: [
      {
        id: 1,
        startMs: 82000,
        endMs: 89000,
        text: 'Mid-block lanterns reflect cleanly off the soaked asphalt.',
      },
    ],
  },
  {
    id: 'studio-dune-eclipse',
    title: 'Obsidian Horizon — Solar Eclipse 60fps',
    filename: 'Obsidian_Horizon_60fps.mkv',
    folder: 'Reference Clips',
    kind: 'video',
    durationSec: 540,
    resumeSec: 0,
    sizeBytes: 3_050_000_000,
    resolution: '3840x2160',
    codec: 'AV1 10-bit',
    dateAdded: '2026-11-14',
    thumbnailUrl: duneThumb,
    sceneTheme: 'studio',
    isPrivate: false,
    isFavorite: true,
    audioTracks: ['Instrumental Atmos', 'Tamil Narrative', 'English Narrative'],
    defaultSubtitles: [],
  },
  {
    id: 'studio-analog-console',
    title: 'Studio A — Late Night Tube Mastering',
    filename: 'Studio_A_Tube_Mastering_24bit.flac',
    folder: 'Hi-Res Sessions',
    kind: 'audio',
    durationSec: 268,
    resumeSec: 0,
    sizeBytes: 142_000_000,
    resolution: '96kHz / 24-bit',
    codec: 'FLAC',
    dateAdded: '2026-11-16',
    thumbnailUrl: consoleThumb,
    sceneTheme: 'audio',
    isNew: true,
    isPrivate: false,
    isFavorite: true,
    audioTracks: ['96kHz FLAC Master'],
    defaultSubtitles: [],
  },
];
