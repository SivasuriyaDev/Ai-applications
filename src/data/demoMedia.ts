import type { MediaItem } from '../types/media';
import { parseSubtitles } from '../utils/subtitles';

const ALPINE_EN = `1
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

const ALPINE_TA = `1
00:00:00,500 --> 00:00:04,200
3,400 மீட்டர் உயரத்தில் பனிமலை சிகரங்களில் காலை ஒளி பரவுகிறது.

2
00:00:04,800 --> 00:00:09,000
பனிப்பாறை நதி பள்ளத்தாக்கு வழியாக பாய்ந்து செல்கிறது.

3
00:00:09,600 --> 00:00:14,500
ஹார்டுவேர் டிகோடிங் லேக் இல்லாமல் தெளிவான காட்சிகளை தருகிறது.

4
00:00:15,200 --> 00:00:22,000
பிரகாசம் மற்றும் 200% ஒலி அளவை மாற்ற திரையில் மேலே கீழே ஸ்வைப் செய்யவும்.`;

const ALPINE_HI = `1
00:00:00,500 --> 00:00:04,200
3,400 मीटर की ऊंचाई पर बर्फीली पहाड़ियों में भोर की किरणें फैलती हैं।

2
00:00:04,800 --> 00:00:09,000
ग्लेशियर की धारा घाटी के बीच से होकर बहती है।

3
00:00:09,600 --> 00:00:14,500
मल्टी-कोर हार्डवेयर डिकोडिंग बिना लैग के स्मूथ प्लेबैक देती है।`;

const TOKYO_EN = `1
00:00:00,800 --> 00:00:04,500
Rain settles over the lantern-lit alleys of Shinjuku.

2
00:00:05,200 --> 00:00:10,000
Warm amber reflections shimmer across the wet asphalt.

3
00:00:10,600 --> 00:00:16,500
Swipe horizontally anywhere on the player to scrub timestamps smoothly.`;

const TOKYO_TA = `1
00:00:00,800 --> 00:00:04,500
ஷின்ஜுகு தெருக்களில் மழை பெய்யத் தொடங்குகிறது.

2
00:00:05,200 --> 00:00:10,000
ஈரமான சாலையில் விளக்குகளின் ஒளி அழகாக பிரதிபலிக்கிறது.`;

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
    audioTracks: ['English (AAC 5.1)', 'தமிழ் (DTS 5.1)', 'हिन्दी (E-AC3)'],
    defaultSubtitles: parseSubtitles(ALPINE_EN),
    subtitleTracks: [
      { lang: 'en', label: 'English', cues: parseSubtitles(ALPINE_EN) },
      { lang: 'ta', label: 'தமிழ் (Tamil)', cues: parseSubtitles(ALPINE_TA) },
      { lang: 'hi', label: 'हिन्दी (Hindi)', cues: parseSubtitles(ALPINE_HI) },
    ],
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
    audioTracks: ['Japanese (AAC)', 'English (Dub)', 'தமிழ் (Dolby)'],
    defaultSubtitles: parseSubtitles(TOKYO_EN),
    subtitleTracks: [
      { lang: 'en', label: 'English', cues: parseSubtitles(TOKYO_EN) },
      { lang: 'ta', label: 'தமிழ் (Tamil)', cues: parseSubtitles(TOKYO_TA) },
    ],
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
    audioTracks: ['Studio Master (FLAC)', 'Stage Mic (OPUS)'],
    defaultSubtitles: parseSubtitles(STUDIO_SRT),
    subtitleTracks: [
      { lang: 'en', label: 'English', cues: parseSubtitles(STUDIO_SRT) },
    ],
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
    audioTracks: ['Hydrophone Stereo (AAC)'],
    defaultSubtitles: parseSubtitles(OCEAN_SRT),
    subtitleTracks: [
      { lang: 'en', label: 'English', cues: parseSubtitles(OCEAN_SRT) },
    ],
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
    defaultSubtitles: parseSubtitles(TOKYO_EN),
    subtitleTracks: [
      { lang: 'en', label: 'English', cues: parseSubtitles(TOKYO_EN) },
    ],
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
    filename: 'Midnight_Rain_Ambient.opus',
    folder: 'Music',
    kind: 'audio',
    durationSec: 180,
    resumeSec: 0,
    sizeBytes: 12_800_000,
    resolution: '256 kbps',
    codec: 'OPUS',
    dateAdded: '2026-11-09',
    thumbnailUrl: '/src/assets/images/thumb_ocean_surf_1794840582144.jpg',
    sceneTheme: 'audio',
    isPrivate: false,
    audioTracks: ['Stereo OPUS'],
    defaultSubtitles: [],
  },
];
