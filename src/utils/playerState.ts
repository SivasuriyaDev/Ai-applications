import type {
  AspectMode,
  AtmosMode,
  AtmosOutputTarget,
  DecoderMode,
  EqPreset,
  FolderGroup,
  MediaBookmark,
  MediaItem,
  MediaKind,
  MediaPlaylist,
  RepeatMode,
  SortField,
  SoundAliveProfile,
} from '../types/media';

export const EQ_BANDS = [
  '31Hz',
  '62Hz',
  '125Hz',
  '250Hz',
  '500Hz',
  '1kHz',
  '2kHz',
  '4kHz',
  '8kHz',
  '16kHz',
] as const;

export const EQ_BAND_FREQUENCIES = [
  31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const EQ_PRESETS: EqPreset[] = [
  {
    id: 'flat',
    name: 'Normal',
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassBoost: 0,
    deepBass: 0,
    clarity: 0,
    tubeWarmth: 0,
    concertHall: 0,
    stereoWidth: 0,
  },
  {
    id: 'soundalive',
    name: 'SoundAlive+',
    gains: [1.4, 1.0, -0.4, -1.4, -0.2, 0.2, 0.6, 0.4, 1.2, 2.0],
    bassBoost: 10,
    deepBass: 26,
    clarity: 14,
    tubeWarmth: 0,
    concertHall: 0,
    stereoWidth: 32,
  },
  {
    id: 'pop',
    name: 'Pop',
    gains: [-1, 1, 3, 4, 3, 0, -1, 2, 3, 3],
    bassBoost: 15,
    deepBass: 28,
    clarity: 25,
    tubeWarmth: 10,
    concertHall: 8,
    stereoWidth: 20,
  },
  {
    id: 'classic',
    name: 'Classic',
    gains: [4, 3, 2, 1, -1, 0, 1, 3, 4, 5],
    bassBoost: 10,
    deepBass: 22,
    clarity: 30,
    tubeWarmth: 12,
    concertHall: 28,
    stereoWidth: 25,
  },
  {
    id: 'jazz',
    name: 'Jazz',
    gains: [3, 2, 1, 2, -2, -1, 2, 3, 4, 3],
    bassBoost: 12,
    deepBass: 30,
    clarity: 24,
    tubeWarmth: 32,
    concertHall: 22,
    stereoWidth: 30,
  },
  {
    id: 'rock',
    name: 'Rock',
    gains: [5, 4, 2, -1, -1, 1, 3, 4, 5, 5],
    bassBoost: 28,
    deepBass: 36,
    clarity: 26,
    tubeWarmth: 20,
    concertHall: 10,
    stereoWidth: 25,
  },
  {
    id: 'bass',
    name: 'Bass Boost',
    gains: [3.2, 2.4, -0.2, -1.4, -0.2, 0.4, 0.8, 0.6, 1.2, 1.8],
    bassBoost: 34,
    deepBass: 48,
    clarity: 16,
    tubeWarmth: 0,
    concertHall: 0,
    stereoWidth: 28,
  },
  {
    id: 'vocal',
    name: 'Clear Vocal',
    gains: [-3, -2, 0, 2, 4, 5, 4, 3, 1, 0],
    bassBoost: 0,
    deepBass: 18,
    clarity: 48,
    tubeWarmth: 8,
    concertHall: 0,
    stereoWidth: 12,
  },
  {
    id: 'concert',
    name: 'Concert Hall',
    gains: [4, 3, 1, 0, 1, 2, 3, 4, 4, 5],
    bassBoost: 20,
    deepBass: 34,
    clarity: 28,
    tubeWarmth: 20,
    concertHall: 68,
    stereoWidth: 65,
  },
  {
    id: 'tube',
    name: 'Tube Amp Pro',
    gains: [3, 3, 2, 1, 1, 0, 1, 2, 2, 1],
    bassBoost: 20,
    deepBass: 38,
    clarity: 15,
    tubeWarmth: 62,
    concertHall: 14,
    stereoWidth: 22,
  },
  {
    id: 'cinema',
    name: 'Cinema',
    gains: [6, 5, 3, 1, 0, 1, 3, 4, 5, 4],
    bassBoost: 38,
    deepBass: 52,
    clarity: 30,
    tubeWarmth: 12,
    concertHall: 42,
    stereoWidth: 55,
  },
  {
    id: 'night',
    name: 'Night Mode',
    gains: [-4, -2, 1, 3, 4, 4, 3, 1, -2, -4],
    bassBoost: 0,
    deepBass: 12,
    clarity: 22,
    tubeWarmth: 10,
    concertHall: 0,
    stereoWidth: 10,
  },
];

export interface AtmosModePreset {
  id: Exclude<AtmosMode, 'custom'>;
  name: string;
  surround: number;
  height: number;
  dialog: number;
  virtualBass: number;
  leveler: boolean;
}

export const ATMOS_MODE_PRESETS: AtmosModePreset[] = [
  {
    id: 'movie',
    name: 'Movie',
    surround: 68,
    height: 62,
    dialog: 54,
    virtualBass: 56,
    leveler: true,
  },
  {
    id: 'music',
    name: 'Music',
    surround: 52,
    height: 48,
    dialog: 22,
    virtualBass: 44,
    leveler: false,
  },
  {
    id: 'game',
    name: 'Game',
    surround: 84,
    height: 70,
    dialog: 38,
    virtualBass: 58,
    leveler: true,
  },
  {
    id: 'voice',
    name: 'Voice',
    surround: 24,
    height: 28,
    dialog: 82,
    virtualBass: 14,
    leveler: true,
  },
  {
    id: 'off',
    name: 'Off',
    surround: 0,
    height: 0,
    dialog: 0,
    virtualBass: 0,
    leveler: false,
  },
];

export const DEFAULT_SOUND_ALIVE_PROFILE: SoundAliveProfile = {
  presetId: 'soundalive',
  eqGains: [1.4, 1.0, -0.4, -1.4, -0.2, 0.2, 0.6, 0.4, 1.2, 2.0],
  bassBoost: 10,
  deepBass: 26,
  clarity: 14,
  tubeWarmth: 0,
  concertHall: 0,
  stereoWidth: 32,
  smartLimiter: true,
  crossfadeSec: 2,
  atmosEnabled: true,
  atmosOutput: 'auto',
  atmosMode: 'music',
  atmosSurround: 52,
  atmosHeight: 42,
  atmosDialog: 32,
  atmosVirtualBass: 28,
  atmosLeveler: false,
};

export const SPEED_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0] as const;

export function applySoundAlivePreset(
  current: SoundAliveProfile,
  presetId: string
): SoundAliveProfile {
  const preset = EQ_PRESETS.find((p) => p.id === presetId);
  if (!preset) return current;
  return {
    ...current,
    presetId: preset.id,
    eqGains: [...preset.gains] as SoundAliveProfile['eqGains'],
    bassBoost: preset.bassBoost ?? current.bassBoost,
    deepBass: preset.deepBass ?? current.deepBass,
    clarity: preset.clarity ?? current.clarity,
    tubeWarmth: preset.tubeWarmth ?? current.tubeWarmth,
    concertHall: preset.concertHall ?? current.concertHall,
    stereoWidth: preset.stereoWidth ?? current.stereoWidth,
  };
}

export function applyAtmosModePreset(
  current: SoundAliveProfile,
  mode: Exclude<AtmosMode, 'custom'>
): SoundAliveProfile {
  const preset = ATMOS_MODE_PRESETS.find((p) => p.id === mode);
  if (!preset) return current;
  if (mode === 'off') {
    return {
      ...current,
      atmosEnabled: false,
      atmosMode: 'off',
    };
  }
  return {
    ...current,
    atmosEnabled: true,
    atmosMode: mode,
    atmosSurround: preset.surround,
    atmosHeight: preset.height,
    atmosDialog: preset.dialog,
    atmosVirtualBass: preset.virtualBass,
    atmosLeveler: preset.leveler,
  };
}

export function resolveAtmosTarget(
  output: AtmosOutputTarget,
  detectedOutput: 'headphones' | 'speakers' = 'headphones'
): 'headphones' | 'speakers' {
  if (output === 'headphones' || output === 'speakers') return output;
  return detectedOutput;
}

export interface AtmosDspParameters {
  active: boolean;
  resolvedTarget: 'headphones' | 'speakers';
  highPassHz: number;
  sideWidth: number;
  crossfeedGain: number;
  crossfeedDelaySec: number;
  crosstalkCancelGain: number;
  crosstalkDelaySec: number;
  headShadowCutoffHz: number;
  heightAirDb: number;
  heightUpperAirDb: number;
  dialogBoostDb: number;
  subWarmthHz: number;
  subWarmthDb: number;
  virtualBassMix: number;
  virtualBassDrive: number;
  levelerActive: boolean;
  levelerThresholdDb: number;
  levelerRatio: number;
  levelerMakeupGain: number;
}

/**
 * Computes reverse-engineered Dolby Atmos spatial & psychoacoustic DSP parameters
 * tailored separately for Headphones (binaural HRTF ITD crossfeed + 58Hz sub warmth + pinna elevation)
 * and Speakers (dipole crosstalk cancellation + 58Hz excursion protection + missing-fundamental Virtual Bass + intelligent leveler).
 */
export function computeAtmosDspParameters(
  profile: SoundAliveProfile,
  detectedOutput: 'headphones' | 'speakers' = 'headphones'
): AtmosDspParameters {
  const resolvedTarget = resolveAtmosTarget(profile.atmosOutput, detectedOutput);
  const active = Boolean(profile.atmosEnabled) && profile.atmosMode !== 'off';
  if (!active) {
    return {
      active: false,
      resolvedTarget,
      highPassHz: 20,
      sideWidth: 1 + (clamp(profile.stereoWidth, 0, 100) / 100) * 0.45,
      crossfeedGain: 0,
      crossfeedDelaySec: 0.00048,
      crosstalkCancelGain: 0,
      crosstalkDelaySec: 0.00018,
      headShadowCutoffHz: 4600,
      heightAirDb: 0,
      heightUpperAirDb: 0,
      dialogBoostDb: 0,
      subWarmthHz: 58,
      subWarmthDb: 0,
      virtualBassMix: 0,
      virtualBassDrive: 0,
      levelerActive: false,
      levelerThresholdDb: -18,
      levelerRatio: 1,
      levelerMakeupGain: 1,
    };
  }

  const surroundNorm = clamp(profile.atmosSurround, 0, 100) / 100;
  const heightNorm = clamp(profile.atmosHeight, 0, 100) / 100;
  const dialogNorm = clamp(profile.atmosDialog, 0, 100) / 100;
  const vBassNorm = clamp(profile.atmosVirtualBass, 0, 100) / 100;
  const stereoExtra = (clamp(profile.stereoWidth, 0, 100) / 100) * 0.35;

  if (resolvedTarget === 'speakers') {
    return {
      active: true,
      resolvedTarget: 'speakers',
      highPassHz: 38,
      sideWidth: Number((1.0 + surroundNorm * 0.56 + stereoExtra).toFixed(3)),
      crossfeedGain: 0,
      crossfeedDelaySec: 0.00042,
      crosstalkCancelGain: Number((surroundNorm * 0.24).toFixed(3)),
      crosstalkDelaySec: 0.00018,
      headShadowCutoffHz: 3200,
      heightAirDb: Number((heightNorm * 2.2).toFixed(2)),
      heightUpperAirDb: Number((heightNorm * 1.8).toFixed(2)),
      dialogBoostDb: Number((dialogNorm * 2.2).toFixed(2)),
      subWarmthHz: 82,
      subWarmthDb: Number((vBassNorm * 2.2).toFixed(2)),
      virtualBassMix: Number((vBassNorm * 0.28).toFixed(3)),
      virtualBassDrive: Number((vBassNorm * 50).toFixed(1)),
      levelerActive: Boolean(profile.atmosLeveler),
      levelerThresholdDb: -12,
      levelerRatio: profile.atmosLeveler ? 2.6 : 1,
      levelerMakeupGain: profile.atmosLeveler ? 1.04 : 1,
    };
  }

  return {
    active: true,
    resolvedTarget: 'headphones',
    highPassHz: 18,
    sideWidth: Number((1.0 + surroundNorm * 0.44 + stereoExtra).toFixed(3)),
    // Natural Meier/Bauer fatigue-relieving crossfeed (0.05..0.11) with realistic 1850 Hz head-shadow
    crossfeedGain: Number((0.05 + surroundNorm * 0.06).toFixed(3)),
    crossfeedDelaySec: 0.00042,
    crosstalkCancelGain: 0,
    crosstalkDelaySec: 0.00018,
    headShadowCutoffHz: 1850,
    heightAirDb: Number((heightNorm * 2.0).toFixed(2)),
    heightUpperAirDb: Number((heightNorm * 1.6).toFixed(2)),
    dialogBoostDb: Number((dialogNorm * 1.9).toFixed(2)),
    subWarmthHz: 56,
    subWarmthDb: Number((vBassNorm * 2.6).toFixed(2)),
    virtualBassMix: Number((vBassNorm * 0.06).toFixed(3)),
    virtualBassDrive: Number((vBassNorm * 22).toFixed(1)),
    levelerActive: Boolean(profile.atmosLeveler),
    levelerThresholdDb: -10,
    levelerRatio: profile.atmosLeveler ? 1.7 : 1,
    levelerMakeupGain: profile.atmosLeveler ? 1.02 : 1,
  };
}

/**
 * Generates a warm DC-balanced 2nd-harmonic exciter curve for Speaker Psychoacoustic Virtual Bass
 * so small drivers reproduce rich perceived sub-bass without harsh odd-harmonic clipping.
 */
export function createSpeakerVirtualBassCurve(drivePercent: number, samples = 512): Float32Array {
  const safeSamples = Math.max(64, samples);
  const curve = new Float32Array(safeSamples);
  const norm = clamp(Number.isFinite(drivePercent) ? drivePercent : 0, 0, 100) / 100;
  if (norm <= 0.001) {
    curve.fill(0);
    return curve;
  }
  const drive = 1.15 + norm * 2.4;
  for (let i = 0; i < safeSamples; i++) {
    const x = (i * 2) / (safeSamples - 1) - 1;
    // Warm DC-centered 2nd harmonic (x^2 - 1/3) + smooth soft-knee fundamental
    const even = 0.24 * (x * x - 0.3333) * (0.65 + norm * 0.65);
    const fundamental = Math.tanh(x * drive) / Math.tanh(drive);
    curve[i] = clamp(fundamental * 0.85 + even, -1, 1);
  }
  return curve;
}

/**
 * Computes calibrated sub-bass warmth filter gains for open, rich headphone bass
 * (56Hz low-Q sub-shelf + 46Hz body bloom + 220Hz mud-clearing dip).
 */
export function computeHeadphoneDeepBassCurve(deepBassPercent: number): {
  subShelfDb: number;
  subBodyDb: number;
  mudCutDb: number;
} {
  const norm = clamp(Number.isFinite(deepBassPercent) ? deepBassPercent : 0, 0, 100) / 100;
  if (norm <= 0.001) {
    return { subShelfDb: 0, subBodyDb: 0, mudCutDb: 0 };
  }
  return {
    subShelfDb: Number((norm * 6.5).toFixed(2)),
    subBodyDb: Number((norm * 3.0).toFixed(2)),
    mudCutDb: Number((-norm * 1.8).toFixed(2)),
  };
}

/**
 * Converts UI volume percentage (0..200%) into a perceptually accurate Web Audio gain multiplier.
 * - 0%: 0.0 (silent)
 * - 1..100%: perceptual dB power taper (p^1.85) so 50% sounds genuinely half as loud (~-11dB) and 100% = 1.000
 * - 101..200%: smooth logarithmic boost from 0dB (1.0x) up to +12dB (~3.98x) before Smart Limiter
 */
export function computePerceptualGain(volumePercent: number, isMuted = false): number {
  if (isMuted || !Number.isFinite(volumePercent) || volumePercent <= 0) {
    return 0;
  }
  const safePct = clamp(volumePercent, 0, 200);
  if (safePct <= 100) {
    return Number(Math.pow(safePct / 100, 1.85).toFixed(4));
  }
  const boostDb = ((safePct - 100) / 100) * 12;
  return Number(Math.pow(10, boostDb / 20).toFixed(4));
}

/**
 * Converts UI volume percentage into native HTMLMediaElement.volume (0.0..1.0)
 * matching the same perceptual loudness taper as the Web Audio graph.
 */
export function computePerceptualMediaVolume(volumePercent: number, isMuted = false): number {
  if (isMuted || !Number.isFinite(volumePercent) || volumePercent <= 0) {
    return 0;
  }
  const capped = Math.min(100, volumePercent);
  return clamp(computePerceptualGain(capped, false), 0, 1);
}

/**
 * Combines base 10-band EQ gains with Samsung SoundAlive Bass Boost (31-250Hz),
 * Vocal/Treble Clarity (2kHz-16kHz), and optional subtle Headphone Deep Bass contour,
 * clamped safely to [-12, +12] dB.
 */
export function computeEffectiveEqGains(
  baseGains: readonly number[],
  bassBoostPercent: number,
  clarityPercent: number,
  deepBassPercent = 0
): [number, number, number, number, number, number, number, number, number, number] {
  const bassNorm = clamp(bassBoostPercent, 0, 100) / 100;
  const clarityNorm = clamp(clarityPercent, 0, 100) / 100;
  const deepNorm = clamp(deepBassPercent, 0, 100) / 100;

  // Shaped contour weights across the 10 EQ bands
  const bassWeights = [6.0, 5.2, 3.6, 1.5, 0, 0, 0, 0, 0, 0];
  const clarityWeights = [0, 0, 0, 0, 0.5, 1.6, 3.2, 4.6, 4.8, 3.8];
  const deepWeights = [2.4, 1.6, 0.4, -0.5, 0, 0, 0, 0, 0, 0];

  const out = EQ_BAND_FREQUENCIES.map((_, idx) => {
    const base = Number.isFinite(baseGains[idx]) ? baseGains[idx] : 0;
    const adjusted =
      base +
      bassNorm * bassWeights[idx] +
      clarityNorm * clarityWeights[idx] +
      deepNorm * deepWeights[idx];
    return Number(clamp(adjusted, -12, 12).toFixed(2));
  });

  return out as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
}

/**
 * Generates a Tube Amp Pro soft-clipping WaveShaper curve for warm analog harmonics.
 */
export function createTubeWarmthCurve(warmthPercent: number, samples = 1024): Float32Array {
  const safeSamples = Math.max(64, samples);
  const curve = new Float32Array(safeSamples);
  const norm = clamp(warmthPercent, 0, 100) / 100;

  if (norm <= 0.001) {
    for (let i = 0; i < safeSamples; i++) {
      curve[i] = (i * 2) / (safeSamples - 1) - 1;
    }
    return curve;
  }

  const drive = 1 + norm * 3.8;
  const normFactor = Math.tanh(drive);
  for (let i = 0; i < safeSamples; i++) {
    const x = (i * 2) / (safeSamples - 1) - 1;
    // Slight even-harmonic asymmetry + smooth tanh saturation
    const biased = x + norm * 0.04 * (x * x);
    curve[i] = clamp(Math.tanh(biased * drive) / normFactor, -1, 1);
  }
  return curve;
}

/**
 * Synthesizes deterministic stereo impulse response buffers for Concert Hall spatial acoustics.
 */
export function createConcertHallImpulseData(
  sampleRate: number,
  concertHallPercent: number,
  durationSec = 1.15
): { left: Float32Array; right: Float32Array } {
  const safeRate = Math.max(8000, Math.round(sampleRate));
  const length = Math.max(256, Math.round(safeRate * clamp(durationSec, 0.2, 2.5)));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const intensity = clamp(concertHallPercent, 0, 100) / 100;
  const decay = 2.4 + (1 - intensity) * 2.2;

  // Deterministic pseudo-random generator (Lehmer LCG) for reproducible acoustic reflections
  let seedL = 13579;
  let seedR = 24681;
  const nextRand = (isLeft: boolean) => {
    if (isLeft) {
      seedL = (seedL * 48271) % 2147483647;
      return (seedL / 2147483647) * 2 - 1;
    }
    seedR = (seedR * 48271) % 2147483647;
    return (seedR / 2147483647) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / length;
    const envelope = Math.pow(1 - t, decay) * (0.25 + 0.75 * intensity);
    left[i] = nextRand(true) * envelope;
    right[i] = nextRand(false) * envelope;
  }

  return { left, right };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes updated screen brightness (0.15 to 1.50) from a vertical drag delta in pixels
 * using a smooth 1% granularity sweep (~72% of viewport height covers 100% range).
 */
export function computeBrightnessFromDrag(
  startBrightness: number,
  deltaY: number,
  viewportHeight: number,
  sensitivity = 1.0
): number {
  const safeHeight = Math.max(200, viewportHeight) * 0.72;
  const deltaNormalized = (-deltaY / safeHeight) * sensitivity;
  return Number(clamp(startBrightness + deltaNormalized, 0.15, 1.5).toFixed(2));
}

export function computeBrightnessBarPercent(brightness: number): number {
  return Math.round(clamp(((brightness - 0.15) / 1.35) * 100, 0, 100));
}

/**
 * Computes updated volume (0 to 200%, supporting MX Player HW+/SW boost) from a vertical drag delta
 * with smooth calibrated step precision (~72% of viewport height covers full scale).
 */
export function computeVolumeFromDrag(
  startVolumePercent: number,
  deltaY: number,
  viewportHeight: number,
  decoder: DecoderMode,
  sensitivity = 1.0
): number {
  const maxVolume = decoder === 'HW' ? 100 : 200;
  const safeHeight = Math.max(200, viewportHeight) * 0.72;
  const deltaPercent = (-deltaY / safeHeight) * maxVolume * sensitivity;
  return Math.round(clamp(startVolumePercent + deltaPercent, 0, maxVolume));
}

export function computeVolumeBarPercent(volumePercent: number, decoder: DecoderMode): number {
  const maxVolume = decoder === 'HW' ? 100 : 200;
  return Math.round(clamp((volumePercent / maxVolume) * 100, 0, 100));
}

/**
 * Computes target seek timestamp from horizontal drag delta in pixels.
 */
export function computeSeekFromDrag(
  startSec: number,
  deltaX: number,
  viewportWidth: number,
  durationSec: number
): number {
  const safeWidth = Math.max(240, viewportWidth);
  const scrubSpanSec = Math.min(Math.max(30, durationSec * 0.45), 180);
  const deltaSec = (deltaX / safeWidth) * scrubSpanSec;
  return Number(clamp(startSec + deltaSec, 0, Math.max(0, durationSec)).toFixed(2));
}

/**
 * Evaluates whether playback should jump back to point A during A-B Repeat.
 */
export function evaluateAbRepeat(
  currentTimeSec: number,
  pointA: number | null,
  pointB: number | null
): number | null {
  if (pointA === null || pointB === null) return null;
  if (pointB <= pointA) return null;
  if (currentTimeSec >= pointB) {
    return pointA;
  }
  return null;
}

export function cycleAspectMode(current: AspectMode): AspectMode {
  const order: AspectMode[] = ['fit', 'fill', 'crop', '16:9', '4:3', '100%'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

export function cycleDecoderMode(current: DecoderMode): DecoderMode {
  const order: DecoderMode[] = ['HW', 'HW+', 'SW'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

export function groupMediaByFolder(items: MediaItem[]): FolderGroup[] {
  const map = new Map<string, MediaItem[]>();

  for (const item of items) {
    const existing = map.get(item.folder) ?? [];
    existing.push(item);
    map.set(item.folder, existing);
  }

  return Array.from(map.entries())
    .map(([name, folderItems]) => {
      const videoCount = folderItems.filter((i) => i.kind === 'video').length;
      const audioCount = folderItems.filter((i) => i.kind === 'audio').length;
      const previewThumbnailUrl = folderItems.find((i) => Boolean(i.thumbnailUrl))?.thumbnailUrl;
      return {
        name,
        itemCount: folderItems.length,
        videoCount,
        audioCount,
        totalSizeBytes: folderItems.reduce((acc, item) => acc + item.sizeBytes, 0),
        totalDurationSec: folderItems.reduce((acc, item) => acc + item.durationSec, 0),
        previewThumbnailUrl,
        items: folderItems,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function sortMediaItems(
  items: MediaItem[],
  field: SortField,
  direction: 'asc' | 'desc' = 'asc'
): MediaItem[] {
  const mult = direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    switch (field) {
      case 'title':
        return a.title.localeCompare(b.title) * mult;
      case 'duration':
        return (a.durationSec - b.durationSec) * mult;
      case 'size':
        return (a.sizeBytes - b.sizeBytes) * mult;
      case 'date':
        return a.dateAdded.localeCompare(b.dateAdded) * mult;
      default:
        return 0;
    }
  });
}

export function validatePinCode(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

function toIdSet(ids: string[] | Set<string>): Set<string> {
  return ids instanceof Set ? ids : new Set(ids);
}

export function renameMediaItem(
  items: MediaItem[],
  itemId: string,
  newTitle: string
): MediaItem[] {
  const trimmed = newTitle.trim();
  if (!trimmed) return items;
  return items.map((item) => (item.id === itemId ? { ...item, title: trimmed } : item));
}

export function moveMediaItemsToFolder(
  items: MediaItem[],
  ids: string[] | Set<string>,
  newFolder: string
): MediaItem[] {
  const trimmed = newFolder.trim();
  if (!trimmed) return items;
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.map((item) => (idSet.has(item.id) ? { ...item, folder: trimmed } : item));
}

export function deleteMediaItems(
  items: MediaItem[],
  ids: string[] | Set<string>
): MediaItem[] {
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.filter((item) => !idSet.has(item.id));
}

export function setVaultStateForItems(
  items: MediaItem[],
  ids: string[] | Set<string>,
  isPrivate: boolean
): MediaItem[] {
  const idSet = toIdSet(ids);
  if (idSet.size === 0) return items;
  return items.map((item) => (idSet.has(item.id) ? { ...item, isPrivate } : item));
}

export function renameFolderGroup(
  items: MediaItem[],
  oldName: string,
  newName: string
): MediaItem[] {
  const trimmed = newName.trim();
  if (!trimmed || trimmed === oldName) return items;
  return items.map((item) => (item.folder === oldName ? { ...item, folder: trimmed } : item));
}

export function deleteFolderGroup(
  items: MediaItem[],
  folderName: string
): { remaining: MediaItem[]; removedIds: string[] } {
  const remaining: MediaItem[] = [];
  const removedIds: string[] = [];
  for (const item of items) {
    if (item.folder === folderName) {
      removedIds.push(item.id);
    } else {
      remaining.push(item);
    }
  }
  return { remaining, removedIds };
}

export function toggleFavoriteItem(items: MediaItem[], itemId: string): MediaItem[] {
  return items.map((item) =>
    item.id === itemId ? { ...item, isFavorite: !item.isFavorite } : item
  );
}

export function addBookmarkToItem(
  items: MediaItem[],
  itemId: string,
  timeSec: number,
  label: string
): MediaItem[] {
  const safeTime = Math.max(0, Math.round(timeSec * 10) / 10);
  const cleanLabel = label.trim() || 'Bookmark';
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const bookmark: MediaBookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timeSec: safeTime,
      label: cleanLabel,
      createdAt: new Date().toISOString(),
    };
    const nextBookmarks = [...(item.bookmarks ?? []), bookmark].sort(
      (a, b) => a.timeSec - b.timeSec
    );
    return { ...item, bookmarks: nextBookmarks };
  });
}

export function removeBookmarkFromItem(
  items: MediaItem[],
  itemId: string,
  bookmarkId: string
): MediaItem[] {
  return items.map((item) => {
    if (item.id !== itemId) return item;
    return {
      ...item,
      bookmarks: (item.bookmarks ?? []).filter((bm) => bm.id !== bookmarkId),
    };
  });
}

export function createPlaylist(playlists: MediaPlaylist[], name: string): MediaPlaylist[] {
  const trimmed = name.trim();
  if (!trimmed) return playlists;
  const newPlaylist: MediaPlaylist = {
    id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    itemIds: [],
    createdAt: new Date().toISOString(),
  };
  return [newPlaylist, ...playlists];
}

export function deletePlaylist(
  playlists: MediaPlaylist[],
  playlistId: string
): MediaPlaylist[] {
  return playlists.filter((pl) => pl.id !== playlistId);
}

export function toggleItemInPlaylist(
  playlists: MediaPlaylist[],
  playlistId: string,
  itemId: string
): MediaPlaylist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    const exists = pl.itemIds.includes(itemId);
    return {
      ...pl,
      itemIds: exists
        ? pl.itemIds.filter((id) => id !== itemId)
        : [...pl.itemIds, itemId],
    };
  });
}

export function enqueueNextItem(
  queueIds: string[],
  itemId: string,
  currentItemId?: string
): string[] {
  const withoutDuplicate = queueIds.filter((id) => id !== itemId);
  if (currentItemId) {
    const currentIndex = withoutDuplicate.indexOf(currentItemId);
    if (currentIndex >= 0) {
      const next = [...withoutDuplicate];
      next.splice(currentIndex + 1, 0, itemId);
      return next;
    }
  }
  return [itemId, ...withoutDuplicate];
}

export function removeFromQueue(queueIds: string[], itemId: string): string[] {
  return queueIds.filter((id) => id !== itemId);
}

export function getContinueWatchingItems(items: MediaItem[], limit = 3): MediaItem[] {
  return items
    .filter(
      (item) =>
        !item.isPrivate &&
        item.resumeSec > 0 &&
        item.durationSec > 0 &&
        item.resumeSec < Math.max(1, item.durationSec - 2)
    )
    .sort((a, b) => {
      const timeDiff = (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
      if (timeDiff !== 0) return timeDiff;
      return b.dateAdded.localeCompare(a.dateAdded);
    })
    .slice(0, Math.max(0, limit));
}

export function computeResumePercent(resumeSec: number, durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  if (!Number.isFinite(resumeSec) || resumeSec <= 0) return 0;
  return Math.round(clamp((resumeSec / durationSec) * 100, 1, 100));
}

/**
 * Selects the best single item for the Round Last-Resume Play button:
 * 1) Explicit lastPlayedId (public & valid, matching optional kindFilter)
 * 2) Most recently played public item matching optional kindFilter
 * 3) Fallback to newest continue-watching item matching optional kindFilter
 * 4) Optional fallbackToFirst: when a dedicated Video/Song page needs a ready play target
 */
export function selectLastResumeItem(
  items: MediaItem[],
  lastPlayedId?: string | null,
  kindFilter?: 'video' | 'audio',
  fallbackToFirst = false
): MediaItem | null {
  const publicItems = items.filter(
    (item) => !item.isPrivate && (!kindFilter || item.kind === kindFilter)
  );
  if (publicItems.length === 0) return null;

  if (lastPlayedId) {
    const explicit = publicItems.find((item) => item.id === lastPlayedId);
    if (explicit) {
      return explicit;
    }
  }

  const withRecentPlay = publicItems
    .filter((item) => (item.lastPlayedAt ?? 0) > 0)
    .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0));
  if (withRecentPlay.length > 0) {
    return withRecentPlay[0];
  }

  const continueWatching = getContinueWatchingItems(publicItems, 1)[0] ?? null;
  if (continueWatching) return continueWatching;

  return fallbackToFirst ? publicItems[0] : null;
}

/** Dedicated selector for the Video / Folders page Resume Video button */
export function selectLastResumeVideo(
  items: MediaItem[],
  lastVideoId?: string | null
): MediaItem | null {
  return selectLastResumeItem(items, lastVideoId, 'video', true);
}

/** Dedicated selector for the Songs / Music page Resume Song button */
export function selectLastResumeAudio(
  items: MediaItem[],
  lastAudioId?: string | null
): MediaItem | null {
  return selectLastResumeItem(items, lastAudioId, 'audio', true);
}

const SUBTITLE_EXTENSIONS = new Set(['srt', 'vtt', 'ass', 'ssa', 'sub']);

/** Checks if a filename is a supported sidecar subtitle file (.srt, .vtt, .ass, .ssa, .sub) */
export function isSubtitleFilename(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return SUBTITLE_EXTENSIONS.has(ext);
}

/**
 * Matches sidecar subtitle filenames in the same folder that belong to a video file
 * (e.g. "Movie.mp4" matches "Movie.srt", "Movie.en.vtt", "Movie_Tamil.ass").
 */
export function matchSidecarSubtitleFilenames(
  videoFilename: string,
  candidateFilenames: string[]
): { filename: string; label: string; lang: string }[] {
  const baseName = videoFilename.replace(/\.[^/.]+$/, '').trim().toLowerCase();
  if (!baseName) return [];

  const matched: { filename: string; label: string; lang: string }[] = [];
  for (const cand of candidateFilenames) {
    if (!isSubtitleFilename(cand)) continue;
    const candNoExt = cand.replace(/\.[^/.]+$/, '').trim();
    const candLower = candNoExt.toLowerCase();
    if (
      candLower === baseName ||
      candLower.startsWith(`${baseName}.`) ||
      candLower.startsWith(`${baseName}_`) ||
      candLower.startsWith(`${baseName}-`) ||
      candLower.startsWith(`${baseName} `)
    ) {
      const suffix = candNoExt.slice(baseName.length).replace(/^[._\-\s]+/, '').trim();
      const ext = cand.split('.').pop()?.toUpperCase() ?? 'SUB';
      const label = suffix ? `${suffix} (${ext})` : `Bundled (${ext})`;
      const lang = suffix ? suffix.slice(0, 8).toLowerCase() : 'sub';
      matched.push({ filename: cand, label, lang });
    }
  }
  return matched;
}

const UNWANTED_AUDIO_PATTERN =
  /ringtone|notification|alarm|call[\s_-]*rec|voice[\s_-]*note|ptt[-_]|audioclip/i;

export function isUnwantedAudioClip(item: MediaItem, minDurationSec = 30): boolean {
  if (item.kind !== 'audio') return false;
  if (item.durationSec > 0 && item.durationSec < minDurationSec) return true;
  const hay = `${item.title} ${item.filename} ${item.folder}`;
  return UNWANTED_AUDIO_PATTERN.test(hay);
}

export function toggleStringInList(list: string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((entry) => entry !== value)
    : [...list, value];
}

export function isAudioItemHidden(
  item: MediaItem,
  hiddenAudioIds: Set<string>,
  hiddenAudioFolders: Set<string>,
  hideShortAudio: boolean
): boolean {
  if (item.kind !== 'audio') return false;
  if (hiddenAudioIds.has(item.id) || hiddenAudioFolders.has(item.folder)) return true;
  if (hideShortAudio && isUnwantedAudioClip(item)) return true;
  return false;
}

export function filterMusicLibraryItems(
  items: MediaItem[],
  hiddenAudioIds: Set<string>,
  hiddenAudioFolders: Set<string>,
  hideShortAudio: boolean,
  showHiddenOnly: boolean
): { visible: MediaItem[]; hiddenCount: number } {
  const visible: MediaItem[] = [];
  let hiddenCount = 0;

  for (const item of items) {
    if (item.kind !== 'audio') continue;
    const hidden = isAudioItemHidden(
      item,
      hiddenAudioIds,
      hiddenAudioFolders,
      hideShortAudio
    );
    if (hidden) hiddenCount++;
    if (showHiddenOnly ? hidden : !hidden) {
      visible.push(item);
    }
  }

  return { visible, hiddenCount };
}

export const VIDEO_ZOOM_PRESETS = [1.0, 1.25, 1.5, 2.0, 3.0] as const;

export function clampVideoZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1.0;
  return Number(clamp(zoom, 1.0, 3.0).toFixed(2));
}

export function cycleVideoZoomPreset(currentZoom: number): number {
  const safe = clampVideoZoom(currentZoom);
  const nextPreset = VIDEO_ZOOM_PRESETS.find((preset) => preset > safe + 0.04);
  return nextPreset ?? 1.0;
}

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  if (current === 'off') return 'all';
  if (current === 'all') return 'one';
  return 'off';
}

export function shouldKeepPlayingInBackground(
  kind: MediaKind,
  videoBackgroundPlayEnabled: boolean
): boolean {
  if (kind === 'audio') return true;
  return videoBackgroundPlayEnabled;
}

export function reorderQueueItems(
  queueIds: string[],
  fromIndex: number,
  toIndex: number
): string[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= queueIds.length ||
    toIndex >= queueIds.length ||
    fromIndex === toIndex
  ) {
    return queueIds;
  }
  const next = [...queueIds];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function clearUpcomingQueue(queueIds: string[], currentId?: string): string[] {
  if (!currentId) return [];
  return queueIds.includes(currentId) ? [currentId] : [];
}

/**
 * Builds a non-repeating Fisher-Yates shuffled playback deck, placing `anchorId` (current track)
 * at index 0 when present so every other track in the queue plays once before any track repeats.
 */
export function buildShuffledQueueOrder(
  queueIds: string[],
  anchorId?: string | null,
  randomFn: () => number = Math.random
): string[] {
  const unique = Array.from(new Set(queueIds.filter(Boolean)));
  if (unique.length <= 1) return unique;

  const hasAnchor = Boolean(anchorId && unique.includes(anchorId));
  const pool = hasAnchor ? unique.filter((id) => id !== anchorId) : [...unique];

  for (let i = pool.length - 1; i > 0; i--) {
    const r = clamp(randomFn(), 0, 0.999999);
    const j = Math.floor(r * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }

  return hasAnchor && anchorId ? [anchorId, ...pool] : pool;
}

/**
 * Synchronizes an existing shuffled order with queue additions/removals while preserving
 * the upcoming shuffled sequence and inserting newly added items randomly after `anchorId`.
 */
export function syncShuffledQueueOrder(
  prevShuffledIds: string[],
  queueIds: string[],
  anchorId?: string | null,
  randomFn: () => number = Math.random
): string[] {
  const uniqueQueue = Array.from(new Set(queueIds.filter(Boolean)));
  if (uniqueQueue.length <= 1) return uniqueQueue;
  if (prevShuffledIds.length === 0) {
    return buildShuffledQueueOrder(uniqueQueue, anchorId, randomFn);
  }

  const queueSet = new Set(uniqueQueue);
  const kept = prevShuffledIds.filter((id) => queueSet.has(id));
  const keptSet = new Set(kept);
  const added = uniqueQueue.filter((id) => !keptSet.has(id));

  if (kept.length === 0) {
    return buildShuffledQueueOrder(uniqueQueue, anchorId, randomFn);
  }

  if (added.length === 0) return kept;

  const next = [...kept];
  const anchorIdx = anchorId ? next.indexOf(anchorId) : -1;
  const minInsertIdx = anchorIdx >= 0 ? anchorIdx + 1 : 0;

  for (const newId of added) {
    const span = Math.max(1, next.length - minInsertIdx + 1);
    const r = clamp(randomFn(), 0, 0.999999);
    const insertIdx = minInsertIdx + Math.floor(r * span);
    next.splice(insertIdx, 0, newId);
  }

  return next;
}

export function resolveAdjacentQueueItemId(
  queueIds: string[],
  currentId: string,
  direction: 'next' | 'prev',
  repeatMode: RepeatMode,
  shuffleEnabled: boolean,
  options?: {
    isAutoAdvance?: boolean;
    randomFn?: () => number;
    shuffledOrderIds?: string[];
    playedIds?: string[] | Set<string>;
  }
): string | null {
  if (queueIds.length === 0) return null;

  const isAutoAdvance = options?.isAutoAdvance ?? false;
  const randomFn = options?.randomFn ?? Math.random;
  const currentIdx = queueIds.indexOf(currentId);

  if (currentIdx < 0) {
    return queueIds[0] ?? null;
  }

  if (isAutoAdvance && repeatMode === 'one') {
    return currentId;
  }

  if (shuffleEnabled && queueIds.length > 1) {
    const deck =
      options?.shuffledOrderIds && options.shuffledOrderIds.length > 0
        ? options.shuffledOrderIds.filter((id) => queueIds.includes(id))
        : null;

    if (deck && deck.length > 1) {
      const deckIdx = deck.indexOf(currentId);
      if (deckIdx >= 0) {
        if (direction === 'next') {
          if (deckIdx + 1 < deck.length) {
            return deck[deckIdx + 1];
          }
          if (repeatMode === 'all' || !isAutoAdvance) {
            // Wrap without repeating currentId back-to-back
            return deck[0] !== currentId ? deck[0] : deck[1] ?? deck[0];
          }
          return null;
        } else {
          if (deckIdx - 1 >= 0) {
            return deck[deckIdx - 1];
          }
          if (repeatMode === 'all' || !isAutoAdvance) {
            const last = deck[deck.length - 1];
            return last !== currentId ? last : deck[deck.length - 2] ?? last;
          }
          return null;
        }
      }
    }

    const playedSet = options?.playedIds
      ? options.playedIds instanceof Set
        ? options.playedIds
        : new Set(options.playedIds)
      : null;

    let candidateIndices: number[] = [];
    for (let i = 0; i < queueIds.length; i++) {
      if (i !== currentIdx && (!playedSet || !playedSet.has(queueIds[i]))) {
        candidateIndices.push(i);
      }
    }
    if (candidateIndices.length === 0) {
      if (isAutoAdvance && repeatMode === 'off' && playedSet && playedSet.size >= queueIds.length - 1) {
        return null;
      }
      candidateIndices = [];
      for (let i = 0; i < queueIds.length; i++) {
        if (i !== currentIdx) candidateIndices.push(i);
      }
    }
    const randVal = clamp(randomFn(), 0, 0.999999);
    const chosenIndex = candidateIndices[Math.floor(randVal * candidateIndices.length)];
    return queueIds[chosenIndex] ?? null;
  }

  if (queueIds.length === 1) {
    if (repeatMode === 'all' || repeatMode === 'one' || !isAutoAdvance) {
      return queueIds[0];
    }
    return null;
  }

  if (direction === 'next') {
    const nextIdx = currentIdx + 1;
    if (nextIdx < queueIds.length) {
      return queueIds[nextIdx];
    }
    if (repeatMode === 'all' || !isAutoAdvance) {
      return queueIds[0];
    }
    return null;
  } else {
    const prevIdx = currentIdx - 1;
    if (prevIdx >= 0) {
      return queueIds[prevIdx];
    }
    if (repeatMode === 'all' || !isAutoAdvance) {
      return queueIds[queueIds.length - 1];
    }
    return null;
  }
}

/**
 * Clamps and normalizes a playback position for resume persistence.
 * Resets to 0 if playback reached within the final 2 seconds of a finite media file (>4s).
 */
export function clampResumePosition(posSec: number, durationSec: number): number {
  if (!Number.isFinite(posSec) || posSec <= 0) return 0;
  if (Number.isFinite(durationSec) && durationSec > 4 && posSec >= durationSec - 2) {
    return 0;
  }
  const rounded = Number(posSec.toFixed(2));
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Number(clamp(rounded, 0, durationSec).toFixed(2));
  }
  return Math.max(0, rounded);
}

/**
 * Resolves the initial resume position when opening a media file.
 * Handles items whose metadata duration is not yet known (durationSec <= 0).
 */
export function resolveInitialResumeSec(
  resumeSec: number,
  durationSec: number,
  resumeEnabled: boolean
): number {
  if (!resumeEnabled || !Number.isFinite(resumeSec) || resumeSec <= 0) return 0;
  if (Number.isFinite(durationSec) && durationSec > 4 && resumeSec >= durationSec - 2) {
    return 0;
  }
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Number(clamp(resumeSec, 0, durationSec).toFixed(2));
  }
  return Number(Math.max(0, resumeSec).toFixed(2));
}

/**
 * Determines whether pressing Back / exiting a playing media file inside the app
 * should minimize into persistent audio controls instead of terminating playback.
 */
export function shouldMinimizeOnBackExit(
  kind: MediaKind,
  videoBackgroundPlayEnabled: boolean,
  isPlaying: boolean
): boolean {
  return shouldKeepPlayingInBackground(kind, videoBackgroundPlayEnabled) && isPlaying;
}

/**
 * Resolves thumbnail URLs (including relative asset paths) to absolute URLs for OS MediaSession artwork.
 */
export function buildMediaSessionArtwork(
  thumbnailUrl: string | undefined,
  origin: string
): { src: string }[] {
  if (!thumbnailUrl || !thumbnailUrl.trim()) return [];
  const trimmed = thumbnailUrl.trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return [{ src: trimmed }];
  }
  try {
    const resolved = new URL(trimmed, origin || 'http://localhost').href;
    return [{ src: resolved }];
  } catch {
    return [{ src: trimmed }];
  }
}

/**
 * Creates a valid tiny PCM silence WAV data URL (8kHz 8-bit mono) so demo audio tracks
 * activate OS-level MediaSession notification & lock screen controls.
 */
export function createSilentWavDataUrl(durationSec = 0.5): string {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.round(sampleRate * durationSec));
  const dataSize = numSamples;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      bytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  bytes.fill(0x80, 44); // unsigned 8-bit PCM midpoint = silence

  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

/**
 * Resolves clean display title and exact file name for playing media (especially audio tracks)
 * so the track title and underlying file name are always legible even if metadata/title is blank.
 */
export function resolveTrackDisplayMeta(
  item: Pick<MediaItem, 'title' | 'filename' | 'folder' | 'codec' | 'kind'> & {
    artist?: string;
    album?: string;
  }
): {
  primaryTitle: string;
  fileNameLabel: string;
  hasDistinctFileName: boolean;
  artistLabel?: string;
  albumLabel?: string;
} {
  const cleanTitle = (item.title ?? '').trim();
  const cleanFilename = (item.filename ?? '').trim();
  const baseFromFilename = cleanFilename.replace(/\.[^/.]+$/, '').trim();
  const primaryTitle = cleanTitle || baseFromFilename || 'Untitled Track';
  const fileNameLabel = cleanFilename || primaryTitle;
  const hasDistinctFileName =
    Boolean(cleanFilename) && cleanFilename.toLowerCase() !== primaryTitle.toLowerCase();

  return {
    primaryTitle,
    fileNameLabel,
    hasDistinctFileName,
    ...(item.artist?.trim() ? { artistLabel: item.artist.trim() } : {}),
    ...(item.album?.trim() ? { albumLabel: item.album.trim() } : {}),
  };
}

export type VideoLoadStage = 'direct-cors' | 'proxy' | 'direct-nocors' | 'remux' | 'sw-remux';

export interface VideoPlaybackDiagnostic {
  title: string;
  reason: string;
  suggestion: string;
  canRetryDirect: boolean;
  canRetryRemux?: boolean;
  canRetrySw?: boolean;
}

function isExternalHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

/**
 * Picks the safest initial <video> load strategy:
 * - Local blob:, data:, or same-origin /api/* streams need NO crossOrigin attribute
 * - External http(s):// URLs start with direct-cors (for Web Audio DSP), then auto-fallback to /api/proxy-stream -> direct-nocors
 */
export function resolveInitialVideoLoadStage(sourceUrl?: string): VideoLoadStage {
  if (!sourceUrl) return 'direct-nocors';
  const trimmed = sourceUrl.trim();
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:') || trimmed.startsWith('/')) {
    return 'direct-nocors';
  }
  if (isExternalHttpUrl(trimmed)) {
    return 'direct-cors';
  }
  return 'direct-nocors';
}

/**
 * Computes the next automatic recovery stage when a <video> fails to load:
 * direct-cors -> proxy -> direct-nocors -> sw-remux (FFmpeg Software Decoder)
 */
export function resolveNextVideoFallbackStage(
  current: VideoLoadStage,
  sourceUrl?: string,
  isCodecError = false
): VideoLoadStage | null {
  if (current === 'sw-remux') {
    return null;
  }
  if (isCodecError) {
    return 'sw-remux';
  }
  if (!isExternalHttpUrl(sourceUrl)) {
    return current === 'direct-nocors' ? 'sw-remux' : null;
  }
  if (current === 'direct-cors') return 'proxy';
  if (current === 'proxy') return 'direct-nocors';
  if (current === 'direct-nocors') return 'sw-remux';
  return null;
}

/**
 * Computes the next automatic recovery stage for Live TV channels (HLS / MPEG-DASH / TS / HEVC):
 * - Direct CORS -> Proxy (adds CORS headers & rewrites HLS manifests) -> FFmpeg Live Remux (H.264/AAC fMP4)
 * - If preferRemux is true (e.g. browser codec incompatibility such as HEVC hvc1 or unsupported container), jumps straight to FFmpeg remux.
 */
export function resolveNextLiveTvFallbackStage(
  current: VideoLoadStage,
  sourceUrl?: string,
  preferRemux = false
): VideoLoadStage | null {
  if (!isExternalHttpUrl(sourceUrl)) {
    return null;
  }
  if (preferRemux) {
    return current === 'remux' ? null : 'remux';
  }
  if (current === 'direct-cors') return 'proxy';
  if (current === 'proxy') return 'remux';
  if (current === 'direct-nocors') return 'remux';
  return null;
}

/**
 * Diagnoses why a video failed to play (or rendered audio-only black screen) and returns actionable advice.
 */
export function diagnoseVideoPlaybackError(params: {
  mediaErrorCode?: number;
  filename?: string;
  sourceUrl?: string;
  videoWidth?: number;
  hasLoadedData?: boolean;
  isLiveStream?: boolean;
  httpStatus?: number;
  failedStage?: VideoLoadStage;
  isAndroid?: boolean;
}): VideoPlaybackDiagnostic {
  const combined = `${params.filename ?? ''} ${params.sourceUrl ?? ''}`.toLowerCase();
  const isHevcOrMkv =
    /\.(mkv|avi|flv|wmv|ts|m2ts|vob|rmvb)(?:[\s?&#]|$)/i.test(combined) ||
    /(hevc|h\.?265|x265|10bit|hi10p|ac3|eac3|dts)/i.test(combined);
  const isExternal = isExternalHttpUrl(params.sourceUrl);
  const onAndroid = Boolean(params.isAndroid);

  if (params.isLiveStream) {
    if (params.httpStatus === 451) {
      return {
        title: 'Channel Geo-Blocked in Current Region (451)',
        reason:
          'This broadcaster restricts playback outside India or blocks cloud datacenter IPs (HTTP 451).',
        suggestion:
          'Switch to the Next Channel for an open global feed, or play from a local Indian network.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (params.httpStatus === 401 || params.httpStatus === 403) {
      return {
        title: 'Channel Geo-Blocked or Restricted (403)',
        reason: 'The remote broadcaster rejected access from this server region or requires a dedicated player token.',
        suggestion: 'Try Retry or switch to another Tamil channel.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (params.httpStatus === 404 || params.httpStatus === 410) {
      return {
        title: 'Channel Stream Offline (404)',
        reason: 'This broadcast stream link is currently offline or expired on the provider server.',
        suggestion: 'Switch to the next Tamil channel or refresh the playlist.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (params.httpStatus === 415) {
      return {
        title: 'Stream Returned Invalid Page (415)',
        reason: 'The broadcast link returned an HTML page instead of a playable video playlist.',
        suggestion: 'Switch to the Next Channel or refresh playlists.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (params.httpStatus === 429) {
      return {
        title: 'Channel Rate-Limited (429)',
        reason: 'Too many requests were sent to this stream host. Please wait a few seconds before retrying.',
        suggestion: 'Tap Retry shortly or switch to another Tamil channel.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (typeof params.httpStatus === 'number' && params.httpStatus >= 500) {
      return {
        title: `Broadcast Host Error (${params.httpStatus})`,
        reason: 'The remote broadcast host returned a temporary server error or timed out.',
        suggestion: 'Tap Retry in a moment or switch to the Next Channel.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    if (params.failedStage === 'remux') {
      return {
        title: 'Channel Stream Unavailable',
        reason:
          'This Live TV broadcast link timed out, rejected the compatibility stream, or is geo-blocked in your region.',
        suggestion: 'Tap Retry or switch to the Next Channel.',
        canRetryDirect: isExternal,
        canRetryRemux: false,
      };
    }
    const isCodecOrFormat = params.mediaErrorCode === 4 || params.mediaErrorCode === 3;
    return {
      title: isCodecOrFormat ? 'Channel Format / Codec Issue' : 'Channel Stream Unavailable',
      reason: isCodecOrFormat
        ? 'This Live TV channel uses a broadcast codec or stream container that needs compatibility transcoding or may be offline.'
        : 'The remote Live TV broadcast host timed out, is offline, or is geo-blocked in your region.',
      suggestion: onAndroid
        ? 'Tap Open in ExoPlayer (built-in FFmpeg/HW+ codecs) or switch to the Next Channel.'
        : 'Tap Compatibility Mode to transcode via FFmpeg, or switch to the next Tamil channel.',
      canRetryDirect: isExternal,
      canRetryRemux: isExternal && !onAndroid,
    };
  }

  if (params.hasLoadedData && (params.videoWidth ?? 0) === 0) {
    return {
      title: 'Video Track Unsupported in Hardware (Audio-Only)',
      reason: isHevcOrMkv
        ? 'This file uses a video codec (such as HEVC/H.265 10-bit or MKV/AVI stream) that hardware video acceleration cannot render.'
        : 'The audio track decoded, but the embedded video codec requires software decoding.',
      suggestion: onAndroid
        ? 'Tap Open in ExoPlayer to enable built-in FFmpeg/HW+ video decoding.'
        : 'Switch to SW (FFmpeg) Decoder for instant software video decoding and visual playback on Desktop.',
      canRetryDirect: isExternal,
      canRetrySw: !onAndroid,
    };
  }

  if (params.mediaErrorCode === 4) {
    return {
      title: isHevcOrMkv ? 'Unsupported Codec / Container' : 'Media Format / Codec Issue',
      reason: isHevcOrMkv
        ? 'This file uses an advanced container or codec (such as MKV, AVI, HEVC/H.265 10-bit, or AC3/DTS surround sound) that requires software decoding.'
        : isExternal
        ? 'The remote stream blocked direct playback or returned a format requiring software transcoding.'
        : 'This media container or codec requires SW (FFmpeg) software decoding.',
      suggestion: onAndroid
        ? 'Tap Retry to reload the stream, or tap Open in ExoPlayer (built-in FFmpeg/HW+ codecs).'
        : 'Switch to SW (FFmpeg) Decoder below for full compatibility, or ensure FFmpeg is available on your desktop.',
      canRetryDirect: isExternal,
      canRetrySw: !onAndroid,
    };
  }

  if (params.mediaErrorCode === 3) {
    return {
      title: 'Video Decode Error',
      reason: 'The hardware decoder failed on this stream (e.g. 10-bit color profile, unsupported audio stream, or frame corruption).',
      suggestion: onAndroid
        ? 'Tap Retry to resume past the glitch, or tap Open in ExoPlayer (built-in FFmpeg/HW+ codecs).'
        : 'Switch to SW (FFmpeg) Decoder for universal software decoding.',
      canRetryDirect: isExternal,
      canRetrySw: !onAndroid,
    };
  }

  if (params.mediaErrorCode === 2) {
    return {
      title: 'Network Stream Interrupted',
      reason: 'The video stream timed out, expired, or lost connection while buffering.',
      suggestion: 'Check your connection and tap Retry or Direct Mode to reconnect.',
      canRetryDirect: isExternal,
    };
  }

  return {
    title: 'Unable to Play Video',
    reason: isExternal
      ? 'The remote video stream could not be loaded or is missing CORS/range headers.'
      : 'The selected video file could not be decoded by the browser.',
    suggestion: onAndroid
      ? 'Tap Retry to reconnect, or tap Open in ExoPlayer for built-in FFmpeg codec playback.'
      : isExternal
      ? 'Try Direct Mode or re-import the video link.'
      : 'Use MP4/WebM in the browser, or play any MKV/HEVC/AVI file in the MX Studio Android APK.',
    canRetryDirect: isExternal,
  };
}

/**
 * Determines whether attaching ctx.createMediaElementSource() to a media element is safe.
 * Cross-origin HTTP(S) streams without crossOrigin="anonymous" / "use-credentials" get muted
 * silently by Chromium Web Audio CORS tainting, so we keep those on native element audio.
 */
export function canAttachWebAudioElementSource(
  sourceUrl?: string,
  crossOriginAttr?: string | null,
  pageOrigin?: string
): boolean {
  if (!sourceUrl) return true;
  const trimmed = sourceUrl.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:') || trimmed.startsWith('/')) {
    return true;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (pageOrigin) {
      try {
        if (new URL(trimmed).origin === pageOrigin) {
          return true;
        }
      } catch {
        // Ignore malformed URL parse
      }
    }
    const normalized = (crossOriginAttr ?? '').trim().toLowerCase();
    return normalized === 'anonymous' || normalized === 'use-credentials';
  }
  return true;
}

/**
 * Computes buffered progress percentage [0, 100] covering the current playback position.
 */
export function computeBufferedAheadPercent(
  bufferedRanges: ReadonlyArray<{ start: number; end: number }>,
  currentTimeSec: number,
  durationSec: number
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const t = Number.isFinite(currentTimeSec) ? Math.max(0, currentTimeSec) : 0;
  let maxEnd = 0;
  for (const r of bufferedRanges) {
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue;
    if (t >= r.start - 0.5 && t <= r.end + 0.5) {
      maxEnd = Math.max(maxEnd, r.end);
    }
  }
  if (maxEnd === 0 && bufferedRanges.length > 0 && t < 1) {
    maxEnd = Math.max(0, bufferedRanges[0].end);
  }
  return Math.max(0, Math.min(100, (maxEnd / durationSec) * 100));
}



