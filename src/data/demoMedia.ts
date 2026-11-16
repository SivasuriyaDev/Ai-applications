import type { MediaItem } from '../types/media';
import { parseSubtitles } from '../utils/subtitles';

const ALPINE_SRT = `1
00:00:00,500 --> 00:00:04,200
Dawn breaks across the sunlit alpine ridge at 3,400 meters.

2
00:00:04,800 --> 00:00:09,000
Glacial meltwater carves emerald channels through the valley floor.

3
00:00:09,600 --> 00:00:14,500
Multi-core hardware decoding preserves crisp shadow and snow detail.

4
00:00:15,200 --> 00:00:22,000
Try dragging left or right vertically to adjust brightness and 200% volume boost.`;

const TOKYO_SRT = `1
00:00:00,800 --> 00:00:04,500
Rain settles over the lantern-lit alleys of Shinjuku.

2
00:00:05,200 --> 00:00:10,000
Warm amber reflections shimmer across the wet asphalt.

3
00:00:10,600 --> 00:00:16,500
Swipe horizontally anywhere on the player to scrub timestamps smoothly.`;

const STUDIO_SRT = `1
00:00:00,600 --> 00:00:05,000
Live acoustic studio session recorded in 24-bit stereo.

2
00:00:05,600 --> 00:00:11,500
Open the EQ drawer to test Clear Vocal, Bass Boost, or A-B loop points.`;

const OCEAN_SRT = `1
00:00:00,500 --> 00:00:05,000
High-speed 120fps wave study captured at sunrise.

2
00:00:05,600 --> 00:00:12,000
Switch aspect modes between Fit, Fill, Crop, and 100% from the toolbar.`;

export const DEMO_MEDIA: MediaItem[] = [
  {
    id: 'demo-alpine',
    title: 'Alpine Glacier Expedition',
    filename: 'Alpine_Glacier_4K_HDR.mkv',
    folder: 'Documentaries',
    kind: 'video',
    durationSec: 134,
    resumeSec: 18,
    sizeBytes: 428_400_000,
    resolution: '3840x2160',
    codec: 'HEVC 10-bit',
    dateAdded: '2026-11-12',
    thumbnailUrl: '/src/assets/images/thumb_alpine_glacier_1794840583593.jpg',
    sceneTheme: 'alpine',
    isNew: true,
    isPrivate: false,
    audioTracks: ['English (AAC 5.1)', 'Ambient Mix (Stereo)'],
    defaultSubtitles: parseSubtitles(ALPINE_SRT),
  },
  {
    id: 'demo-tokyo',
    title: 'Tokyo Rain — Shinjuku Dusk',
    filename: 'Tokyo_Rain_35mm_Master.mp4',
    folder: 'Cinema',
    kind: 'video',
    durationSec: 186,
    resumeSec: 64,
    sizeBytes: 312_900_000,
    resolution: '2560x1440',
    codec: 'H.264 High',
    dateAdded: '2026-11-10',
    thumbnailUrl: '/src/assets/images/thumb_tokyo_rain_1794840581130.jpg',
    sceneTheme: 'tokyo',
    isPrivate: false,
    audioTracks: ['Japanese (AAC)', 'Director Commentary'],
    defaultSubtitles: parseSubtitles(TOKYO_SRT),
  },
  {
    id: 'demo-studio',
    title: 'Timberline Acoustic Session',
    filename: 'Timberline_Live_Studio.mp4',
    folder: 'Sessions',
    kind: 'video',
    durationSec: 245,
    resumeSec: 0,
    sizeBytes: 194_600_000,
    resolution: '1920x1080',
    codec: 'VP9',
    dateAdded: '2026-11-08',
    thumbnailUrl: '/src/assets/images/thumb_acoustic_session_1794840582233.jpg',
    sceneTheme: 'studio',
    isPrivate: false,
    audioTracks: ['Studio Master (FLAC)', 'Stage Mic'],
    defaultSubtitles: parseSubtitles(STUDIO_SRT),
  },
  {
    id: 'demo-ocean',
    title: 'Pacific Sunrise Swell',
    filename: 'Pacific_Sunrise_120fps.mp4',
    folder: 'Documentaries',
    kind: 'video',
    durationSec: 98,
    resumeSec: 0,
    sizeBytes: 265_100_000,
    resolution: '3840x2160',
    codec: 'AV1',
    dateAdded: '2026-11-04',
    thumbnailUrl: '/src/assets/images/thumb_ocean_surf_1794840582144.jpg',
    sceneTheme: 'ocean',
    isPrivate: false,
    audioTracks: ['Hydrophone Stereo'],
    defaultSubtitles: parseSubtitles(OCEAN_SRT),
  },
  {
    id: 'demo-private-reel',
    title: 'Unreleased Camera Test Reel',
    filename: 'Studio_Test_Reel_Private.mkv',
    folder: 'Vault',
    kind: 'video',
    durationSec: 76,
    resumeSec: 0,
    sizeBytes: 118_500_000,
    resolution: '1920x1080',
    codec: 'H.264',
    dateAdded: '2026-11-02',
    thumbnailUrl: '/src/assets/images/thumb_tokyo_rain_1794840581130.jpg',
    sceneTheme: 'tokyo',
    isPrivate: true,
    audioTracks: ['Camera Scratch Audio'],
    defaultSubtitles: parseSubtitles(TOKYO_SRT),
  },
  {
    id: 'demo-audio-1',
    title: 'Cedar & Steel (Lossless Mix)',
    filename: 'Cedar_And_Steel.flac',
    folder: 'Music',
    kind: 'audio',
    durationSec: 218,
    resumeSec: 42,
    sizeBytes: 44_200_000,
    resolution: '24-bit / 96kHz',
    codec: 'FLAC',
    dateAdded: '2026-11-11',
    thumbnailUrl: '/src/assets/images/thumb_acoustic_session_1794840582233.jpg',
    sceneTheme: 'audio',
    isPrivate: false,
    audioTracks: ['24-bit FLAC'],
    defaultSubtitles: [],
  },
  {
    id: 'demo-audio-2',
    title: 'Midnight Rain Ambient Loop',
    filename: 'Midnight_Rain_Ambient.mp3',
    folder: 'Music',
    kind: 'audio',
    durationSec: 180,
    resumeSec: 0,
    sizeBytes: 12_800_000,
    resolution: '320 kbps',
    codec: 'MP3',
    dateAdded: '2026-11-09',
    thumbnailUrl: '/src/assets/images/thumb_ocean_surf_1794840582144.jpg',
    sceneTheme: 'audio',
    isPrivate: false,
    audioTracks: ['Stereo 320k'],
    defaultSubtitles: [],
  },
];
