import type { SoundAliveProfile } from '../types/media';
import { clamp, EQ_BAND_FREQUENCIES } from './playerState';

export { EQ_BAND_FREQUENCIES };

export type EqBandShape = 'peaking' | 'lowshelf' | 'highshelf';
export type BassMode = 'natural' | 'deep' | 'punch' | 'warm' | 'studio';
export type TubeMode = 'warm' | 'vintage' | 'clean' | 'rich' | 'soft';
export type SpatialMode = 'wide' | '3d' | 'headphones' | 'speaker' | 'cinema';
export type ReverbPresetId =
  | 'room'
  | 'studio'
  | 'hall'
  | 'cathedral'
  | 'stage'
  | 'plate'
  | 'custom';
export type CompressorMode = 'gentle' | 'vocal' | 'master' | 'broadcast' | 'night';
export type DspModuleId =
  | 'eq'
  | 'bass'
  | 'tube'
  | 'spatial'
  | 'reverb'
  | 'hearing'
  | 'compressor'
  | 'limiter';
export type TestSignalType =
  | 'sine'
  | 'sweep'
  | 'pink'
  | 'white'
  | 'impulse'
  | 'ear_tone_left'
  | 'ear_tone_right';

export type TenBandTuple = [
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

export type TenBandShapeTuple = [
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
  EqBandShape,
];

export interface DspEngineState {
  masterBypass: boolean;
  inputGainDb: number;
  outputGainDb: number;
  profileId: string;
  outputTarget: 'auto' | 'headphones' | 'speakers';

  // Module 0: Real-Time Per-Song Adaptive Frequency Enhancement
  adaptiveSoundEnabled: boolean;
  adaptiveSoundStrength: number; // 0..100

  // Module 1: 10-Band Parametric/Graphic EQ
  eqEnabled: boolean;
  eqGains: TenBandTuple;
  eqQ: TenBandTuple;
  eqShapes: TenBandShapeTuple;
  eqHpfEnabled: boolean;
  eqHpfHz: number;
  eqLpfEnabled: boolean;
  eqLpfHz: number;

  // Module 2: Bass Enhancement (5 modes)
  bassEnabled: boolean;
  bassMode: BassMode;
  bassIntensity: number; // 0..100
  bassFreqHz: number; // 35..140
  bassHarmonics: number; // 0..100
  bassSaturation: number; // 0..100
  bassSubLevel: number; // 0..100
  bassBlend: number; // 0..100

  // Module 3: Tube Amplifier Simulation (5 modes)
  tubeEnabled: boolean;
  tubeMode: TubeMode;
  tubeDrive: number; // 0..100
  tubeBias: number; // -0.5..0.5
  tubeOddEvenMix: number; // 0..100 (0=even warm, 100=odd crunch)
  tubeHarmonics: number; // 0..100
  tubeOutputDb: number; // -12..+6
  tubeBlend: number; // 0..100

  // Module 4: Stereo Surround & Spatializer (5 modes)
  spatialEnabled: boolean;
  spatialMode: SpatialMode;
  spatialWidth: number; // 0..100
  spatialDepth: number; // 0..100
  spatialCrossfeed: number; // 0..100
  spatialHeight: number; // 0..100
  spatialDialog: number; // 0..100
  spatialBlend: number; // 0..100
  theaterSubSeparation: number; // 0..100 (LR4 100Hz detached LFE sub + 205Hz air-gap)
  instrumentClarity: number; // 0..100 (Side >2.6kHz clarity shelf + >550Hz micro-transients)

  // Module 5: Concert Hall Reverb (7 presets)
  reverbEnabled: boolean;
  reverbPreset: ReverbPresetId;
  reverbRoomSize: number; // 0..100
  reverbDecaySec: number; // 0.3..6.0
  reverbDamping: number; // 0..100
  reverbPreDelayMs: number; // 0..80
  reverbDiffusion: number; // 0..100
  reverbMix: number; // 0..100

  // Module 6: Adaptive Hearing Profile (Independent L/R — Independent DSP Implementation)
  hearingEnabled: boolean;
  hearingLeftDb: TenBandTuple;
  hearingRightDb: TenBandTuple;

  // Module 7: Compressor & Lookahead Limiter (5 modes)
  compressorEnabled: boolean;
  compressorMode: CompressorMode;
  compThresholdDb: number; // -40..0
  compRatio: number; // 1..20
  compAttackMs: number; // 0.5..80
  compReleaseMs: number; // 20..800
  compKneeDb: number; // 0..24
  compMakeupDb: number; // -6..18
  limiterEnabled: boolean;
  limiterCeilingDb: number; // -6..-0.1
  limiterReleaseMs: number; // 10..300

  // Module 8: Pipeline Stage Routing Order
  moduleOrder: DspModuleId[];
}

export interface DspProfilePreset {
  id: string;
  name: string;
  subtitle: string;
  eqGains: TenBandTuple;
  bassEnabled: boolean;
  bassMode: BassMode;
  bassIntensity: number;
  bassHarmonics: number;
  bassSubLevel: number;
  tubeEnabled: boolean;
  tubeMode: TubeMode;
  tubeDrive: number;
  spatialEnabled: boolean;
  spatialMode: SpatialMode;
  spatialWidth: number;
  spatialHeight: number;
  spatialDialog: number;
  theaterSubSeparation?: number;
  instrumentClarity?: number;
  reverbEnabled: boolean;
  reverbPreset: ReverbPresetId;
  reverbMix: number;
  compressorEnabled: boolean;
  compressorMode: CompressorMode;
}

export interface DspAnalysisSnapshot {
  peakDb: number;
  rmsDb: number;
  lufsApprox: number;
  stereoCorrelation: number;
  dynamicRangeDb: number;
  thdPercent: number;
  gainReductionDb: number;
  spectrumBins64: number[]; // normalized 0..1 log bins
}

export interface WavComparisonResult {
  sampleRate: number;
  durationSec: number;
  dry: DspAnalysisSnapshot;
  processed: DspAnalysisSnapshot;
  rmsDeltaDb: number;
  crestDeltaDb: number;
  spectralSimilarityPct: number;
  lowBandDeltaDb: number;
  midBandDeltaDb: number;
  highBandDeltaDb: number;
  processedLeft: Float32Array;
  processedRight: Float32Array;
}

export const DEFAULT_MODULE_ORDER: DspModuleId[] = [
  'eq',
  'bass',
  'tube',
  'spatial',
  'reverb',
  'hearing',
  'compressor',
  'limiter',
];

export const DSP_MODULE_LABELS: Record<DspModuleId, { title: string; role: string }> = {
  eq: { title: '10-Band Parametric / Graphic EQ', role: 'RBJ biquad + HPF/LPF shaping' },
  bass: { title: 'Bass & Sub-Harmonic Enhancer', role: 'Contour + missing-fundamental warmth' },
  tube: { title: 'Tube Amplifier Simulation', role: '2x oversampled asymmetric waveshaping' },
  spatial: { title: 'Stereo Surround & Atmos Stage', role: 'M/S width + HRTF / crosstalk + air' },
  reverb: { title: 'Concert Hall & Room Reverb', role: 'Early reflections + damped FDN tail' },
  hearing: { title: 'Adaptive Hearing Profile (L/R)', role: 'Independent 10-band ear calibration' },
  compressor: { title: 'Multiband Dynamics Compressor', role: 'Envelope follower + soft knee makeup' },
  limiter: { title: 'True-Peak Protective Limiter', role: 'Zero-clipping output ceiling' },
};

export const BASS_MODE_DEFAULTS: Record<
  BassMode,
  { label: string; intensity: number; freqHz: number; harmonics: number; saturation: number; subLevel: number; blend: number }
> = {
  natural: { label: 'Natural Bass', intensity: 28, freqHz: 65, harmonics: 18, saturation: 12, subLevel: 30, blend: 75 },
  deep: { label: 'Deep Bass', intensity: 62, freqHz: 52, harmonics: 34, saturation: 22, subLevel: 68, blend: 85 },
  punch: { label: 'Punch Bass', intensity: 54, freqHz: 85, harmonics: 45, saturation: 30, subLevel: 35, blend: 80 },
  warm: { label: 'Warm Bass', intensity: 46, freqHz: 95, harmonics: 52, saturation: 38, subLevel: 40, blend: 80 },
  studio: { label: 'Studio Bass', intensity: 24, freqHz: 58, harmonics: 14, saturation: 8, subLevel: 26, blend: 65 },
};

export const TUBE_MODE_DEFAULTS: Record<
  TubeMode,
  { label: string; drive: number; bias: number; oddEvenMix: number; harmonics: number; outputDb: number; blend: number }
> = {
  warm: { label: 'Warm Tube', drive: 34, bias: 0.14, oddEvenMix: 25, harmonics: 42, outputDb: 0, blend: 68 },
  vintage: { label: 'Vintage Tube', drive: 48, bias: 0.22, oddEvenMix: 38, harmonics: 58, outputDb: -0.5, blend: 75 },
  clean: { label: 'Clean Tube', drive: 18, bias: 0.08, oddEvenMix: 15, harmonics: 22, outputDb: 0, blend: 55 },
  rich: { label: 'Rich Tube', drive: 58, bias: 0.18, oddEvenMix: 46, harmonics: 66, outputDb: -1.0, blend: 82 },
  soft: { label: 'Soft Saturation', drive: 26, bias: 0.05, oddEvenMix: 30, harmonics: 34, outputDb: 0, blend: 60 },
};

export const SPATIAL_MODE_DEFAULTS: Record<
  SpatialMode,
  { label: string; width: number; depth: number; crossfeed: number; height: number; dialog: number; blend: number }
> = {
  wide: { label: 'Wide Stereo', width: 64, depth: 28, crossfeed: 12, height: 32, dialog: 12, blend: 85 },
  '3d': { label: '3D Stage', width: 76, depth: 56, crossfeed: 26, height: 60, dialog: 24, blend: 90 },
  headphones: { label: 'Headphone HRTF', width: 52, depth: 40, crossfeed: 38, height: 48, dialog: 20, blend: 90 },
  speaker: { label: 'Speaker Dipole', width: 70, depth: 36, crossfeed: 0, height: 44, dialog: 36, blend: 85 },
  cinema: { label: 'Cinema Atmos', width: 82, depth: 62, crossfeed: 22, height: 68, dialog: 52, blend: 92 },
};

export const REVERB_PRESET_DEFAULTS: Record<
  ReverbPresetId,
  { label: string; roomSize: number; decaySec: number; damping: number; preDelayMs: number; diffusion: number; mix: number }
> = {
  room: { label: 'Room', roomSize: 32, decaySec: 0.65, damping: 48, preDelayMs: 8, diffusion: 68, mix: 14 },
  studio: { label: 'Studio', roomSize: 42, decaySec: 0.85, damping: 58, preDelayMs: 12, diffusion: 78, mix: 18 },
  hall: { label: 'Concert Hall', roomSize: 74, decaySec: 2.1, damping: 42, preDelayMs: 24, diffusion: 84, mix: 28 },
  cathedral: { label: 'Cathedral', roomSize: 94, decaySec: 3.9, damping: 32, preDelayMs: 38, diffusion: 92, mix: 36 },
  stage: { label: 'Live Stage', roomSize: 64, decaySec: 1.55, damping: 45, preDelayMs: 18, diffusion: 80, mix: 24 },
  plate: { label: 'Vintage Plate', roomSize: 55, decaySec: 1.8, damping: 28, preDelayMs: 6, diffusion: 95, mix: 22 },
  custom: { label: 'Custom', roomSize: 50, decaySec: 1.4, damping: 45, preDelayMs: 16, diffusion: 75, mix: 20 },
};

export const COMPRESSOR_MODE_DEFAULTS: Record<
  CompressorMode,
  { label: string; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; kneeDb: number; makeupDb: number }
> = {
  gentle: { label: 'Gentle Glue', thresholdDb: -14, ratio: 1.9, attackMs: 22, releaseMs: 180, kneeDb: 10, makeupDb: 1.0 },
  vocal: { label: 'Vocal Leveler', thresholdDb: -20, ratio: 3.0, attackMs: 12, releaseMs: 145, kneeDb: 8, makeupDb: 2.0 },
  master: { label: 'Master Punch', thresholdDb: -13, ratio: 2.3, attackMs: 26, releaseMs: 130, kneeDb: 7, makeupDb: 1.6 },
  broadcast: { label: 'Broadcast LUFS', thresholdDb: -22, ratio: 4.0, attackMs: 8, releaseMs: 165, kneeDb: 8, makeupDb: 3.0 },
  night: { label: 'Night Quiet', thresholdDb: -26, ratio: 5.0, attackMs: 6, releaseMs: 220, kneeDb: 12, makeupDb: 3.5 },
};

export const DSP_SOUND_PROFILES: DspProfilePreset[] = [
  {
    id: 'normal',
    name: 'Normal',
    subtitle: 'Flat unity reference',
    eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassEnabled: false,
    bassMode: 'natural',
    bassIntensity: 0,
    bassHarmonics: 0,
    bassSubLevel: 0,
    tubeEnabled: false,
    tubeMode: 'clean',
    tubeDrive: 0,
    spatialEnabled: false,
    spatialMode: 'headphones',
    spatialWidth: 0,
    spatialHeight: 0,
    spatialDialog: 0,
    theaterSubSeparation: 0,
    instrumentClarity: 0,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 0,
    compressorEnabled: false,
    compressorMode: 'gentle',
  },
  {
    id: 'soundalive',
    name: 'SoundAlive+',
    subtitle: 'Effortless free clarity, zero ear-fatigue & uncompressed headroom',
    eqGains: [1.4, 1.0, -0.4, -1.4, -0.2, 0.2, 0.6, 0.4, 1.2, 2.0],
    bassEnabled: true,
    bassMode: 'deep',
    bassIntensity: 24,
    bassHarmonics: 8,
    bassSubLevel: 28,
    tubeEnabled: false,
    tubeMode: 'clean',
    tubeDrive: 0,
    spatialEnabled: true,
    spatialMode: 'headphones',
    spatialWidth: 34,
    spatialHeight: 42,
    spatialDialog: 32,
    theaterSubSeparation: 72,
    instrumentClarity: 62,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 0,
    compressorEnabled: false,
    compressorMode: 'gentle',
  },
  {
    id: 'pop',
    name: 'Pop',
    subtitle: 'Tight kick & crisp vocal sparkle',
    eqGains: [-1, 1, 3, 4, 3, 0, -1, 2, 3, 3],
    bassEnabled: true,
    bassMode: 'punch',
    bassIntensity: 30,
    bassHarmonics: 26,
    bassSubLevel: 24,
    tubeEnabled: true,
    tubeMode: 'soft',
    tubeDrive: 14,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 32,
    spatialHeight: 28,
    spatialDialog: 20,
    reverbEnabled: true,
    reverbPreset: 'studio',
    reverbMix: 8,
    compressorEnabled: true,
    compressorMode: 'master',
  },
  {
    id: 'classic',
    name: 'Classic',
    subtitle: 'Acoustic hall depth & string air',
    eqGains: [4, 3, 2, 1, -1, 0, 1, 3, 4, 5],
    bassEnabled: true,
    bassMode: 'studio',
    bassIntensity: 18,
    bassHarmonics: 12,
    bassSubLevel: 20,
    tubeEnabled: true,
    tubeMode: 'clean',
    tubeDrive: 12,
    spatialEnabled: true,
    spatialMode: '3d',
    spatialWidth: 46,
    spatialHeight: 48,
    spatialDialog: 10,
    reverbEnabled: true,
    reverbPreset: 'hall',
    reverbMix: 22,
    compressorEnabled: false,
    compressorMode: 'gentle',
  },
  {
    id: 'jazz',
    name: 'Jazz',
    subtitle: 'Brass warmth & club intimacy',
    eqGains: [3, 2, 1, 2, -2, -1, 2, 3, 4, 3],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 28,
    bassHarmonics: 30,
    bassSubLevel: 24,
    tubeEnabled: true,
    tubeMode: 'vintage',
    tubeDrive: 34,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 38,
    spatialHeight: 24,
    spatialDialog: 16,
    reverbEnabled: true,
    reverbPreset: 'room',
    reverbMix: 16,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'rock',
    name: 'Rock',
    subtitle: 'Aggressive punch & guitar harmonics',
    eqGains: [5, 4, 2, -1, -1, 1, 3, 4, 5, 5],
    bassEnabled: true,
    bassMode: 'punch',
    bassIntensity: 48,
    bassHarmonics: 42,
    bassSubLevel: 36,
    tubeEnabled: true,
    tubeMode: 'rich',
    tubeDrive: 38,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 40,
    spatialHeight: 30,
    spatialDialog: 18,
    reverbEnabled: true,
    reverbPreset: 'stage',
    reverbMix: 12,
    compressorEnabled: true,
    compressorMode: 'master',
  },
  {
    id: 'bass_boost',
    name: 'Bass Boost',
    subtitle: 'Deep detached theater sub with effortless fatigue-free vocals',
    eqGains: [3.2, 2.4, -0.2, -1.4, -0.2, 0.4, 0.8, 0.6, 1.2, 1.8],
    bassEnabled: true,
    bassMode: 'deep',
    bassIntensity: 52,
    bassHarmonics: 16,
    bassSubLevel: 54,
    tubeEnabled: false,
    tubeMode: 'warm',
    tubeDrive: 0,
    spatialEnabled: true,
    spatialMode: 'headphones',
    spatialWidth: 32,
    spatialHeight: 38,
    spatialDialog: 32,
    theaterSubSeparation: 85,
    instrumentClarity: 64,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 0,
    compressorEnabled: false,
    compressorMode: 'gentle',
  },
  {
    id: 'vocal',
    name: 'Clear Vocal',
    subtitle: 'Focused speech & lyric intelligibility',
    eqGains: [-3, -2, 0, 2, 4, 5, 4, 3, 1, 0],
    bassEnabled: false,
    bassMode: 'studio',
    bassIntensity: 10,
    bassHarmonics: 8,
    bassSubLevel: 0,
    tubeEnabled: true,
    tubeMode: 'clean',
    tubeDrive: 12,
    spatialEnabled: true,
    spatialMode: 'headphones',
    spatialWidth: 22,
    spatialHeight: 34,
    spatialDialog: 64,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 0,
    compressorEnabled: true,
    compressorMode: 'vocal',
  },
  {
    id: 'concert',
    name: 'Concert Hall',
    subtitle: 'Sweeping hall tail & 3D spatial air',
    eqGains: [4, 3, 1, 0, 1, 2, 3, 4, 4, 5],
    bassEnabled: true,
    bassMode: 'natural',
    bassIntensity: 34,
    bassHarmonics: 24,
    bassSubLevel: 32,
    tubeEnabled: true,
    tubeMode: 'warm',
    tubeDrive: 24,
    spatialEnabled: true,
    spatialMode: '3d',
    spatialWidth: 74,
    spatialHeight: 62,
    spatialDialog: 20,
    reverbEnabled: true,
    reverbPreset: 'hall',
    reverbMix: 34,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'tube',
    name: 'Tube Amp Pro',
    subtitle: 'Analog triode warmth & 2nd/3rd harmonics',
    eqGains: [3, 3, 2, 1, 1, 0, 1, 2, 2, 1],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 38,
    bassHarmonics: 46,
    bassSubLevel: 34,
    tubeEnabled: true,
    tubeMode: 'warm',
    tubeDrive: 62,
    spatialEnabled: true,
    spatialMode: 'headphones',
    spatialWidth: 30,
    spatialHeight: 20,
    spatialDialog: 16,
    reverbEnabled: true,
    reverbPreset: 'plate',
    reverbMix: 14,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'cinema',
    name: 'Cinema',
    subtitle: 'Atmos theater subwoofer, dialogue & dry-sub hall',
    eqGains: [4.8, 3.8, 0.2, -1.4, 0.4, 2.0, 3.0, 2.8, 2.6, 2.2],
    bassEnabled: true,
    bassMode: 'deep',
    bassIntensity: 58,
    bassHarmonics: 32,
    bassSubLevel: 62,
    tubeEnabled: false,
    tubeMode: 'clean',
    tubeDrive: 0,
    spatialEnabled: true,
    spatialMode: 'cinema',
    spatialWidth: 78,
    spatialHeight: 66,
    spatialDialog: 56,
    theaterSubSeparation: 90,
    instrumentClarity: 78,
    reverbEnabled: true,
    reverbPreset: 'hall',
    reverbMix: 20,
    compressorEnabled: true,
    compressorMode: 'broadcast',
  },
  {
    id: 'night',
    name: 'Night Mode',
    subtitle: 'Late-night compression with tame lows',
    eqGains: [-4, -2, 1, 3, 4, 4, 3, 1, -2, -4],
    bassEnabled: false,
    bassMode: 'studio',
    bassIntensity: 0,
    bassHarmonics: 0,
    bassSubLevel: 0,
    tubeEnabled: true,
    tubeMode: 'soft',
    tubeDrive: 14,
    spatialEnabled: true,
    spatialMode: 'headphones',
    spatialWidth: 18,
    spatialHeight: 20,
    spatialDialog: 48,
    reverbEnabled: false,
    reverbPreset: 'room',
    reverbMix: 0,
    compressorEnabled: true,
    compressorMode: 'night',
  },
  {
    id: 'cafe',
    name: 'Cafe Acoustic',
    subtitle: 'Relaxed highs & intimate wooden room',
    eqGains: [1, 2, 2, 1, 0, 1, 1, 0, -1, -2],
    bassEnabled: true,
    bassMode: 'warm',
    bassIntensity: 24,
    bassHarmonics: 20,
    bassSubLevel: 18,
    tubeEnabled: true,
    tubeMode: 'vintage',
    tubeDrive: 26,
    spatialEnabled: true,
    spatialMode: 'wide',
    spatialWidth: 34,
    spatialHeight: 16,
    spatialDialog: 22,
    reverbEnabled: true,
    reverbPreset: 'room',
    reverbMix: 18,
    compressorEnabled: true,
    compressorMode: 'gentle',
  },
  {
    id: 'studio',
    name: 'Studio Master',
    subtitle: 'Linear calibration + protective ceiling',
    eqGains: [0, 0, 0, 0, 0, 0, 0, 1, 1, 1],
    bassEnabled: true,
    bassMode: 'studio',
    bassIntensity: 16,
    bassHarmonics: 12,
    bassSubLevel: 18,
    tubeEnabled: false,
    tubeMode: 'clean',
    tubeDrive: 0,
    spatialEnabled: false,
    spatialMode: 'headphones',
    spatialWidth: 0,
    spatialHeight: 0,
    spatialDialog: 0,
    reverbEnabled: false,
    reverbPreset: 'studio',
    reverbMix: 0,
    compressorEnabled: true,
    compressorMode: 'master',
  },
];

export const DEFAULT_DSP_ENGINE_STATE: DspEngineState = {
  masterBypass: false,
  inputGainDb: 0,
  outputGainDb: 0,
  profileId: 'soundalive',
  outputTarget: 'auto',

  adaptiveSoundEnabled: true,
  adaptiveSoundStrength: 62,

  eqEnabled: true,
  eqGains: [1.4, 1.0, -0.4, -1.4, -0.2, 0.2, 0.6, 0.4, 1.2, 2.0],
  eqQ: [0.85, 1.1, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 0.85],
  eqShapes: [
    'lowshelf',
    'peaking',
    'peaking',
    'peaking',
    'peaking',
    'peaking',
    'peaking',
    'peaking',
    'peaking',
    'highshelf',
  ],
  eqHpfEnabled: true,
  eqHpfHz: 20,
  eqLpfEnabled: false,
  eqLpfHz: 18500,

  bassEnabled: true,
  bassMode: 'deep',
  bassIntensity: 24,
  bassFreqHz: 60,
  bassHarmonics: 8,
  bassSaturation: 5,
  bassSubLevel: 32,
  bassBlend: 92,

  tubeEnabled: false,
  tubeMode: 'clean',
  tubeDrive: 0,
  tubeBias: 0.08,
  tubeOddEvenMix: 20,
  tubeHarmonics: 24,
  tubeOutputDb: 0,
  tubeBlend: 60,

  spatialEnabled: true,
  spatialMode: 'headphones',
  spatialWidth: 34,
  spatialDepth: 28,
  spatialCrossfeed: 16,
  spatialHeight: 42,
  spatialDialog: 32,
  spatialBlend: 86,
  theaterSubSeparation: 72,
  instrumentClarity: 62,

  reverbEnabled: false,
  reverbPreset: 'room',
  reverbRoomSize: 32,
  reverbDecaySec: 0.65,
  reverbDamping: 48,
  reverbPreDelayMs: 8,
  reverbDiffusion: 68,
  reverbMix: 0,

  hearingEnabled: false,
  hearingLeftDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  hearingRightDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],

  compressorEnabled: false,
  compressorMode: 'gentle',
  compThresholdDb: -8.0,
  compRatio: 1.4,
  compAttackMs: 28,
  compReleaseMs: 180,
  compKneeDb: 10,
  compMakeupDb: 0.0,
  limiterEnabled: true,
  limiterCeilingDb: -0.6,
  limiterReleaseMs: 80,

  moduleOrder: [...DEFAULT_MODULE_ORDER],
};

export function createDefaultDspState(): DspEngineState {
  return {
    ...DEFAULT_DSP_ENGINE_STATE,
    eqGains: [...DEFAULT_DSP_ENGINE_STATE.eqGains] as TenBandTuple,
    eqQ: [...DEFAULT_DSP_ENGINE_STATE.eqQ] as TenBandTuple,
    eqShapes: [...DEFAULT_DSP_ENGINE_STATE.eqShapes] as TenBandShapeTuple,
    hearingLeftDb: [...DEFAULT_DSP_ENGINE_STATE.hearingLeftDb] as TenBandTuple,
    hearingRightDb: [...DEFAULT_DSP_ENGINE_STATE.hearingRightDb] as TenBandTuple,
    moduleOrder: [...DEFAULT_DSP_ENGINE_STATE.moduleOrder],
  };
}

function safeFiniteNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function sanitizeTenBandTuple(
  raw: unknown,
  fallback: TenBandTuple,
  min: number,
  max: number
): TenBandTuple {
  if (!Array.isArray(raw)) return [...fallback] as TenBandTuple;
  return Array.from({ length: 10 }, (_, idx) =>
    safeFiniteNumber(raw[idx], fallback[idx], min, max)
  ) as TenBandTuple;
}

function sanitizeEqShapes(raw: unknown, fallback: TenBandShapeTuple): TenBandShapeTuple {
  if (!Array.isArray(raw)) return [...fallback] as TenBandShapeTuple;
  return Array.from({ length: 10 }, (_, idx) => {
    const val = raw[idx];
    return val === 'peaking' || val === 'lowshelf' || val === 'highshelf' ? val : fallback[idx];
  }) as TenBandShapeTuple;
}

export function sanitizeDspState(raw: unknown): DspEngineState {
  const def = createDefaultDspState();
  if (!raw || typeof raw !== 'object') return def;
  const s = raw as Partial<DspEngineState>;

  const validBassModes: BassMode[] = ['natural', 'deep', 'punch', 'warm', 'studio'];
  const validTubeModes: TubeMode[] = ['warm', 'vintage', 'clean', 'rich', 'soft'];
  const validSpatialModes: SpatialMode[] = ['wide', '3d', 'headphones', 'speaker', 'cinema'];
  const validReverbPresets: ReverbPresetId[] = ['room', 'studio', 'hall', 'cathedral', 'stage', 'plate', 'custom'];
  const validCompModes: CompressorMode[] = ['gentle', 'vocal', 'master', 'broadcast', 'night'];
  const validTargets: Array<DspEngineState['outputTarget']> = ['auto', 'headphones', 'speakers'];

  const sanitizedOrder = Array.isArray(s.moduleOrder)
    ? DEFAULT_MODULE_ORDER.filter((id) => s.moduleOrder?.includes(id))
    : [];
  const moduleOrder =
    sanitizedOrder.length === DEFAULT_MODULE_ORDER.length
      ? (s.moduleOrder as DspModuleId[])
      : def.moduleOrder;

  return {
    masterBypass: typeof s.masterBypass === 'boolean' ? s.masterBypass : def.masterBypass,
    inputGainDb: safeFiniteNumber(s.inputGainDb, def.inputGainDb, -18, 18),
    outputGainDb: safeFiniteNumber(s.outputGainDb, def.outputGainDb, -18, 18),
    profileId: typeof s.profileId === 'string' && s.profileId.trim() ? s.profileId : def.profileId,
    outputTarget: validTargets.includes(s.outputTarget as DspEngineState['outputTarget'])
      ? (s.outputTarget as DspEngineState['outputTarget'])
      : def.outputTarget,

    adaptiveSoundEnabled:
      typeof s.adaptiveSoundEnabled === 'boolean' ? s.adaptiveSoundEnabled : def.adaptiveSoundEnabled,
    adaptiveSoundStrength: safeFiniteNumber(s.adaptiveSoundStrength, def.adaptiveSoundStrength, 0, 100),

    eqEnabled: typeof s.eqEnabled === 'boolean' ? s.eqEnabled : def.eqEnabled,
    eqGains: sanitizeTenBandTuple(s.eqGains, def.eqGains, -24, 24),
    eqQ: sanitizeTenBandTuple(s.eqQ, def.eqQ, 0.25, 12),
    eqShapes: sanitizeEqShapes(s.eqShapes, def.eqShapes),
    eqHpfEnabled: typeof s.eqHpfEnabled === 'boolean' ? s.eqHpfEnabled : def.eqHpfEnabled,
    eqHpfHz: safeFiniteNumber(s.eqHpfHz, def.eqHpfHz, 10, 2000),
    eqLpfEnabled: typeof s.eqLpfEnabled === 'boolean' ? s.eqLpfEnabled : def.eqLpfEnabled,
    eqLpfHz: safeFiniteNumber(s.eqLpfHz, def.eqLpfHz, 1000, 22000),

    bassEnabled: typeof s.bassEnabled === 'boolean' ? s.bassEnabled : def.bassEnabled,
    bassMode: validBassModes.includes(s.bassMode as BassMode) ? (s.bassMode as BassMode) : def.bassMode,
    bassIntensity: safeFiniteNumber(s.bassIntensity, def.bassIntensity, 0, 100),
    bassFreqHz: safeFiniteNumber(s.bassFreqHz, def.bassFreqHz, 30, 180),
    bassHarmonics: safeFiniteNumber(s.bassHarmonics, def.bassHarmonics, 0, 100),
    bassSaturation: safeFiniteNumber(s.bassSaturation, def.bassSaturation, 0, 100),
    bassSubLevel: safeFiniteNumber(s.bassSubLevel, def.bassSubLevel, 0, 100),
    bassBlend: safeFiniteNumber(s.bassBlend, def.bassBlend, 0, 100),

    tubeEnabled: typeof s.tubeEnabled === 'boolean' ? s.tubeEnabled : def.tubeEnabled,
    tubeMode: validTubeModes.includes(s.tubeMode as TubeMode) ? (s.tubeMode as TubeMode) : def.tubeMode,
    tubeDrive: safeFiniteNumber(s.tubeDrive, def.tubeDrive, 0, 100),
    tubeBias: safeFiniteNumber(s.tubeBias, def.tubeBias, -0.5, 0.5),
    tubeOddEvenMix: safeFiniteNumber(s.tubeOddEvenMix, def.tubeOddEvenMix, 0, 100),
    tubeHarmonics: safeFiniteNumber(s.tubeHarmonics, def.tubeHarmonics, 0, 100),
    tubeOutputDb: safeFiniteNumber(s.tubeOutputDb, def.tubeOutputDb, -18, 12),
    tubeBlend: safeFiniteNumber(s.tubeBlend, def.tubeBlend, 0, 100),

    spatialEnabled: typeof s.spatialEnabled === 'boolean' ? s.spatialEnabled : def.spatialEnabled,
    spatialMode: validSpatialModes.includes(s.spatialMode as SpatialMode)
      ? (s.spatialMode as SpatialMode)
      : def.spatialMode,
    spatialWidth: safeFiniteNumber(s.spatialWidth, def.spatialWidth, 0, 100),
    spatialDepth: safeFiniteNumber(s.spatialDepth, def.spatialDepth, 0, 100),
    spatialCrossfeed: safeFiniteNumber(s.spatialCrossfeed, def.spatialCrossfeed, 0, 100),
    spatialHeight: safeFiniteNumber(s.spatialHeight, def.spatialHeight, 0, 100),
    spatialDialog: safeFiniteNumber(s.spatialDialog, def.spatialDialog, 0, 100),
    spatialBlend: safeFiniteNumber(s.spatialBlend, def.spatialBlend, 0, 100),
    theaterSubSeparation: safeFiniteNumber(s.theaterSubSeparation, def.theaterSubSeparation, 0, 100),
    instrumentClarity: safeFiniteNumber(s.instrumentClarity, def.instrumentClarity, 0, 100),

    reverbEnabled: typeof s.reverbEnabled === 'boolean' ? s.reverbEnabled : def.reverbEnabled,
    reverbPreset: validReverbPresets.includes(s.reverbPreset as ReverbPresetId)
      ? (s.reverbPreset as ReverbPresetId)
      : def.reverbPreset,
    reverbRoomSize: safeFiniteNumber(s.reverbRoomSize, def.reverbRoomSize, 0, 100),
    reverbDecaySec: safeFiniteNumber(s.reverbDecaySec, def.reverbDecaySec, 0.2, 8.0),
    reverbDamping: safeFiniteNumber(s.reverbDamping, def.reverbDamping, 0, 100),
    reverbPreDelayMs: safeFiniteNumber(s.reverbPreDelayMs, def.reverbPreDelayMs, 0, 120),
    reverbDiffusion: safeFiniteNumber(s.reverbDiffusion, def.reverbDiffusion, 0, 100),
    reverbMix: safeFiniteNumber(s.reverbMix, def.reverbMix, 0, 100),

    hearingEnabled: typeof s.hearingEnabled === 'boolean' ? s.hearingEnabled : def.hearingEnabled,
    hearingLeftDb: sanitizeTenBandTuple(s.hearingLeftDb, def.hearingLeftDb, -24, 24),
    hearingRightDb: sanitizeTenBandTuple(s.hearingRightDb, def.hearingRightDb, -24, 24),

    compressorEnabled:
      typeof s.compressorEnabled === 'boolean' ? s.compressorEnabled : def.compressorEnabled,
    compressorMode: validCompModes.includes(s.compressorMode as CompressorMode)
      ? (s.compressorMode as CompressorMode)
      : def.compressorMode,
    compThresholdDb: safeFiniteNumber(s.compThresholdDb, def.compThresholdDb, -40, 0),
    compRatio: safeFiniteNumber(s.compRatio, def.compRatio, 1, 20),
    compAttackMs: safeFiniteNumber(s.compAttackMs, def.compAttackMs, 0.5, 100),
    compReleaseMs: safeFiniteNumber(s.compReleaseMs, def.compReleaseMs, 20, 1000),
    compKneeDb: safeFiniteNumber(s.compKneeDb, def.compKneeDb, 0, 24),
    compMakeupDb: safeFiniteNumber(s.compMakeupDb, def.compMakeupDb, -12, 18),
    limiterEnabled: typeof s.limiterEnabled === 'boolean' ? s.limiterEnabled : def.limiterEnabled,
    limiterCeilingDb: safeFiniteNumber(s.limiterCeilingDb, def.limiterCeilingDb, -12, -0.05),
    limiterReleaseMs: safeFiniteNumber(s.limiterReleaseMs, def.limiterReleaseMs, 10, 400),

    moduleOrder,
  };
}

export function applyBassModePreset(state: DspEngineState, mode: BassMode): DspEngineState {
  const m = BASS_MODE_DEFAULTS[mode];
  return {
    ...state,
    bassEnabled: true,
    bassMode: mode,
    bassIntensity: m.intensity,
    bassFreqHz: m.freqHz,
    bassHarmonics: m.harmonics,
    bassSaturation: m.saturation,
    bassSubLevel: m.subLevel,
    bassBlend: m.blend,
  };
}

export function applyTubeModePreset(state: DspEngineState, mode: TubeMode): DspEngineState {
  const m = TUBE_MODE_DEFAULTS[mode];
  return {
    ...state,
    tubeEnabled: true,
    tubeMode: mode,
    tubeDrive: m.drive,
    tubeBias: m.bias,
    tubeOddEvenMix: m.oddEvenMix,
    tubeHarmonics: m.harmonics,
    tubeOutputDb: m.outputDb,
    tubeBlend: m.blend,
  };
}

export function applySpatialModePreset(state: DspEngineState, mode: SpatialMode): DspEngineState {
  const m = SPATIAL_MODE_DEFAULTS[mode];
  return {
    ...state,
    spatialEnabled: true,
    spatialMode: mode,
    spatialWidth: m.width,
    spatialDepth: m.depth,
    spatialCrossfeed: m.crossfeed,
    spatialHeight: m.height,
    spatialDialog: m.dialog,
    spatialBlend: m.blend,
  };
}

export function applyReverbPreset(state: DspEngineState, preset: ReverbPresetId): DspEngineState {
  const r = REVERB_PRESET_DEFAULTS[preset];
  return {
    ...state,
    reverbEnabled: true,
    reverbPreset: preset,
    reverbRoomSize: r.roomSize,
    reverbDecaySec: r.decaySec,
    reverbDamping: r.damping,
    reverbPreDelayMs: r.preDelayMs,
    reverbDiffusion: r.diffusion,
    reverbMix: r.mix,
  };
}

export function applyCompressorModePreset(
  state: DspEngineState,
  mode: CompressorMode
): DspEngineState {
  const c = COMPRESSOR_MODE_DEFAULTS[mode];
  return {
    ...state,
    compressorEnabled: true,
    compressorMode: mode,
    compThresholdDb: c.thresholdDb,
    compRatio: c.ratio,
    compAttackMs: c.attackMs,
    compReleaseMs: c.releaseMs,
    compKneeDb: c.kneeDb,
    compMakeupDb: c.makeupDb,
  };
}

export function applyDspProfile(state: DspEngineState, profileId: string): DspEngineState {
  const preset = DSP_SOUND_PROFILES.find((p) => p.id === profileId);
  if (!preset) return state;

  let next: DspEngineState = {
    ...state,
    profileId: preset.id,
    adaptiveSoundEnabled: preset.id === 'normal' ? false : state.adaptiveSoundEnabled,
    eqEnabled: true,
    eqGains: [...preset.eqGains] as TenBandTuple,
  };

  next = applyBassModePreset(next, preset.bassMode);
  next.bassEnabled = preset.bassEnabled;
  next.bassIntensity = preset.bassIntensity;
  next.bassHarmonics = preset.bassHarmonics;
  next.bassSubLevel = preset.bassSubLevel;

  next = applyTubeModePreset(next, preset.tubeMode);
  next.tubeEnabled = preset.tubeEnabled;
  next.tubeDrive = preset.tubeDrive;

  next = applySpatialModePreset(next, preset.spatialMode);
  next.spatialEnabled = preset.spatialEnabled;
  next.spatialWidth = preset.spatialWidth;
  next.spatialHeight = preset.spatialHeight;
  next.spatialDialog = preset.spatialDialog;
  next.theaterSubSeparation =
    preset.theaterSubSeparation ?? (preset.id === 'normal' ? 0 : 72);
  next.instrumentClarity =
    preset.instrumentClarity ?? (preset.id === 'normal' ? 0 : 68);

  next = applyReverbPreset(next, preset.reverbPreset);
  next.reverbEnabled = preset.reverbEnabled;
  next.reverbMix = preset.reverbMix;

  next = applyCompressorModePreset(next, preset.compressorMode);
  next.compressorEnabled = preset.compressorEnabled;

  return next;
}

export function reorderDspModule(
  order: readonly DspModuleId[],
  fromIndex: number,
  toIndex: number
): DspModuleId[] {
  const next = [...order];
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= next.length ||
    toIndex >= next.length ||
    fromIndex === toIndex
  ) {
    return next;
  }
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Bi-directional synchronization helpers between legacy player SoundAliveProfile
 * and full unified DspEngineState.
 */
export function dspStateFromSoundAlive(
  profile: SoundAliveProfile,
  base?: DspEngineState
): DspEngineState {
  const mappedProfileId =
    profile.presetId === 'flat'
      ? 'normal'
      : profile.presetId === 'bass'
      ? 'bass_boost'
      : profile.presetId;

  const current = base ? { ...base } : createDefaultDspState();
  const next: DspEngineState = {
    ...current,
    profileId: mappedProfileId,
    outputTarget: profile.atmosOutput,
    eqGains: [...profile.eqGains] as TenBandTuple,
    bassEnabled: profile.bassBoost > 0 || profile.deepBass > 0,
    bassIntensity: clamp(Math.round(profile.bassBoost * 0.65 + profile.deepBass * 0.35), 0, 100),
    bassSubLevel: clamp(profile.deepBass, 0, 100),
    tubeEnabled: profile.tubeWarmth > 0,
    tubeDrive: clamp(profile.tubeWarmth, 0, 100),
    spatialEnabled: profile.atmosEnabled && profile.atmosMode !== 'off',
    spatialWidth: clamp(Math.max(profile.stereoWidth, profile.atmosSurround), 0, 100),
    spatialHeight: clamp(profile.atmosHeight, 0, 100),
    spatialDialog: clamp(Math.max(profile.atmosDialog, profile.clarity), 0, 100),
    reverbEnabled: profile.concertHall > 0,
    reverbMix: clamp(Math.round(profile.concertHall * 0.55), 0, 100),
    compressorEnabled: profile.atmosLeveler,
    limiterEnabled: profile.smartLimiter,
  };
  return next;
}

export function syncSoundAliveFromDspState(
  dsp: DspEngineState,
  prev: SoundAliveProfile
): SoundAliveProfile {
  const mappedLegacyId =
    dsp.profileId === 'normal'
      ? 'flat'
      : dsp.profileId === 'bass_boost'
      ? 'bass'
      : dsp.profileId;

  return {
    ...prev,
    presetId: mappedLegacyId,
    eqGains: [...dsp.eqGains] as TenBandTuple,
    bassBoost: dsp.bassEnabled ? clamp(Math.round(dsp.bassIntensity), 0, 100) : 0,
    deepBass: dsp.bassEnabled ? clamp(Math.round(dsp.bassSubLevel), 0, 100) : 0,
    clarity: dsp.spatialEnabled ? clamp(Math.round(dsp.spatialDialog), 0, 100) : 0,
    tubeWarmth: dsp.tubeEnabled ? clamp(Math.round(dsp.tubeDrive), 0, 100) : 0,
    concertHall: dsp.reverbEnabled ? clamp(Math.round(dsp.reverbMix * 1.6), 0, 100) : 0,
    stereoWidth: dsp.spatialEnabled ? clamp(Math.round(dsp.spatialWidth), 0, 100) : 0,
    smartLimiter: dsp.limiterEnabled,
    atmosEnabled: dsp.spatialEnabled,
    atmosOutput: dsp.outputTarget,
    atmosSurround: dsp.spatialEnabled ? clamp(Math.round(dsp.spatialWidth), 0, 100) : 0,
    atmosHeight: dsp.spatialEnabled ? clamp(Math.round(dsp.spatialHeight), 0, 100) : 0,
    atmosDialog: dsp.spatialEnabled ? clamp(Math.round(dsp.spatialDialog), 0, 100) : 0,
    atmosVirtualBass: dsp.bassEnabled ? clamp(Math.round(dsp.bassHarmonics), 0, 100) : 0,
    atmosLeveler: dsp.compressorEnabled,
  };
}

export interface RbjBiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Robert Bristow-Johnson (RBJ) Audio EQ Cookbook normalized biquad coefficients.
 */
export function computeRbjBiquadCoeffs(
  type: EqBandShape | 'highpass' | 'lowpass',
  freqHz: number,
  q: number,
  gainDb: number,
  sampleRate: number
): RbjBiquadCoeffs {
  const sr = Math.max(8000, sampleRate);
  const f0 = clamp(freqHz, 10, sr * 0.48);
  const safeQ = clamp(q, 0.2, 12);
  const w0 = (2 * Math.PI * f0) / sr;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * safeQ);
  const A = Math.pow(10, clamp(gainDb, -24, 24) / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (type) {
    case 'peaking': {
      b0 = 1 + alpha * A;
      b1 = -2 * cosW0;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW0;
      a2 = 1 - alpha / A;
      break;
    }
    case 'lowshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
      b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha);
      a0 = A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha;
      a1 = -2 * (A - 1 + (A + 1) * cosW0);
      a2 = A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case 'highshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
      b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha);
      a0 = A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha;
      a1 = 2 * (A - 1 - (A + 1) * cosW0);
      a2 = A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case 'highpass': {
      b0 = (1 + cosW0) * 0.5;
      b1 = -(1 + cosW0);
      b2 = (1 + cosW0) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
    case 'lowpass': {
      b0 = (1 - cosW0) * 0.5;
      b1 = 1 - cosW0;
      b2 = (1 - cosW0) * 0.5;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    }
  }

  const invA0 = 1 / (Math.abs(a0) > 1e-12 ? a0 : 1);
  return {
    b0: b0 * invA0,
    b1: b1 * invA0,
    b2: b2 * invA0,
    a1: a1 * invA0,
    a2: a2 * invA0,
  };
}

export function evaluateBiquadMagnitudeDb(
  c: RbjBiquadCoeffs,
  freqHz: number,
  sampleRate: number
): number {
  const w = (2 * Math.PI * clamp(freqHz, 1, sampleRate * 0.49)) / Math.max(8000, sampleRate);
  const cos1 = Math.cos(w);
  const sin1 = Math.sin(w);
  const cos2 = Math.cos(2 * w);
  const sin2 = Math.sin(2 * w);

  const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2;
  const numIm = -c.b1 * sin1 - c.b2 * sin2;
  const denRe = 1 + c.a1 * cos1 + c.a2 * cos2;
  const denIm = -c.a1 * sin1 - c.a2 * sin2;

  const numSq = numRe * numRe + numIm * numIm;
  const denSq = Math.max(1e-18, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-12, numSq / denSq));
}

export function computeDspFrequencyResponseCurve(
  state: DspEngineState,
  sampleRate = 48000,
  points = 64
): { freqsHz: number[]; magDb: number[]; leftMagDb: number[]; rightMagDb: number[] } {
  const sr = Math.max(8000, sampleRate);
  const fMin = 20;
  const fMax = Math.min(20000, sr * 0.46);
  const freqsHz: number[] = [];
  const magDb: number[] = [];
  const leftMagDb: number[] = [];
  const rightMagDb: number[] = [];

  if (state.masterBypass) {
    for (let i = 0; i < points; i++) {
      const f = fMin * Math.pow(fMax / fMin, i / Math.max(1, points - 1));
      freqsHz.push(Number(f.toFixed(1)));
      magDb.push(0);
      leftMagDb.push(0);
      rightMagDb.push(0);
    }
    return { freqsHz, magDb, leftMagDb, rightMagDb };
  }

  const commonCoeffs: RbjBiquadCoeffs[] = [];
  if (state.eqEnabled) {
    if (state.eqHpfEnabled) {
      commonCoeffs.push(computeRbjBiquadCoeffs('highpass', state.eqHpfHz, 0.707, 0, sr));
    }
    if (state.eqLpfEnabled) {
      commonCoeffs.push(computeRbjBiquadCoeffs('lowpass', state.eqLpfHz, 0.707, 0, sr));
    }
    for (let i = 0; i < 10; i++) {
      if (Math.abs(state.eqGains[i]) > 0.02) {
        commonCoeffs.push(
          computeRbjBiquadCoeffs(
            state.eqShapes[i],
            EQ_BAND_FREQUENCIES[i],
            state.eqQ[i],
            state.eqGains[i],
            sr
          )
        );
      }
    }
  }

  if (state.bassEnabled && (state.bassIntensity > 0 || state.bassSubLevel > 0)) {
    const subDb = (state.bassSubLevel / 100) * 5.0;
    const punchDb = (state.bassIntensity / 100) * 4.5;
    if (subDb > 0.05) {
      commonCoeffs.push(computeRbjBiquadCoeffs('lowshelf', 52, 0.72, subDb, sr));
    }
    if (punchDb > 0.05) {
      commonCoeffs.push(
        computeRbjBiquadCoeffs('peaking', state.bassFreqHz, 1.05, punchDb, sr)
      );
    }
  }

  if (state.spatialEnabled && (state.spatialHeight > 0 || state.spatialDialog > 0)) {
    const heightDb = (state.spatialHeight / 100) * 4.0;
    const dialogDb = (state.spatialDialog / 100) * 4.2;
    if (heightDb > 0.05) {
      commonCoeffs.push(computeRbjBiquadCoeffs('highshelf', 8000, 0.75, heightDb, sr));
    }
    if (dialogDb > 0.05) {
      commonCoeffs.push(computeRbjBiquadCoeffs('peaking', 2600, 1.15, dialogDb, sr));
    }
  }

  const leftHearingCoeffs: RbjBiquadCoeffs[] = [];
  const rightHearingCoeffs: RbjBiquadCoeffs[] = [];
  if (state.hearingEnabled) {
    for (let i = 0; i < 10; i++) {
      if (Math.abs(state.hearingLeftDb[i]) > 0.02) {
        leftHearingCoeffs.push(
          computeRbjBiquadCoeffs('peaking', EQ_BAND_FREQUENCIES[i], 1.25, state.hearingLeftDb[i], sr)
        );
      }
      if (Math.abs(state.hearingRightDb[i]) > 0.02) {
        rightHearingCoeffs.push(
          computeRbjBiquadCoeffs('peaking', EQ_BAND_FREQUENCIES[i], 1.25, state.hearingRightDb[i], sr)
        );
      }
    }
  }

  for (let i = 0; i < points; i++) {
    const f = fMin * Math.pow(fMax / fMin, i / Math.max(1, points - 1));
    freqsHz.push(Number(f.toFixed(1)));
    let db = state.inputGainDb + state.outputGainDb;
    for (const c of commonCoeffs) {
      db += evaluateBiquadMagnitudeDb(c, f, sr);
    }
    let dbL = db;
    let dbR = db;
    for (const c of leftHearingCoeffs) dbL += evaluateBiquadMagnitudeDb(c, f, sr);
    for (const c of rightHearingCoeffs) dbR += evaluateBiquadMagnitudeDb(c, f, sr);

    magDb.push(Number(clamp(db, -24, 24).toFixed(2)));
    leftMagDb.push(Number(clamp(dbL, -24, 24).toFixed(2)));
    rightMagDb.push(Number(clamp(dbR, -24, 24).toFixed(2)));
  }

  return { freqsHz, magDb, leftMagDb, rightMagDb };
}

export function createTubeModeCurve(
  mode: TubeMode,
  drivePercent: number,
  bias: number,
  oddEvenMixPercent: number,
  samples = 1024
): Float32Array {
  const safeSamples = Math.max(64, samples);
  const curve = new Float32Array(safeSamples);
  const normDrive = clamp(drivePercent, 0, 100) / 100;
  if (normDrive <= 0.001) {
    for (let i = 0; i < safeSamples; i++) {
      curve[i] = (i * 2) / (safeSamples - 1) - 1;
    }
    return curve;
  }

  const modeGainScale =
    mode === 'rich' ? 4.4 : mode === 'vintage' ? 3.8 : mode === 'warm' ? 3.2 : mode === 'soft' ? 2.4 : 1.9;
  const drive = 1.0 + normDrive * modeGainScale;
  const asymBias = clamp(bias, -0.5, 0.5);
  const oddMix = clamp(oddEvenMixPercent, 0, 100) / 100;
  const evenWeight = (1 - oddMix) * 0.35;
  const normDenom = Math.max(0.2, Math.tanh(drive));

  for (let i = 0; i < safeSamples; i++) {
    const x = (i * 2) / (safeSamples - 1) - 1;
    const biased = x + asymBias * normDrive * (0.35 + 0.65 * x * x);
    const triode = Math.tanh(biased * drive) / normDenom;
    const even = evenWeight * (x * x - 0.25);
    const zeroOffset = Math.tanh(asymBias * normDrive * 0.35 * drive) / normDenom - evenWeight * 0.25;
    curve[i] = clamp(triode + even - zeroOffset * 0.5, -1, 1);
  }
  return curve;
}

export function createBassHarmonicCurve(
  mode: BassMode,
  saturationPercent: number,
  harmonicsPercent: number,
  samples = 512
): Float32Array {
  const safeSamples = Math.max(64, samples);
  const curve = new Float32Array(safeSamples);
  const satNorm = clamp(saturationPercent, 0, 100) / 100;
  const harmNorm = clamp(harmonicsPercent, 0, 100) / 100;
  if (satNorm <= 0.001 && harmNorm <= 0.001) {
    curve.fill(0);
    return curve;
  }
  const drive = 1.2 + satNorm * (mode === 'punch' ? 4.4 : mode === 'warm' ? 3.8 : 2.8);
  for (let i = 0; i < safeSamples; i++) {
    const x = (i * 2) / (safeSamples - 1) - 1;
    const even = harmNorm * 0.32 * (x * x);
    const odd = Math.tanh(x * drive) * (0.65 + harmNorm * 0.35);
    curve[i] = clamp(odd + even - harmNorm * 0.12, -1, 1);
  }
  return curve;
}

export function createReverbImpulseResponse(
  sampleRate: number,
  preset: ReverbPresetId,
  roomSizePercent: number,
  decaySec: number,
  dampingPercent: number,
  preDelayMs: number,
  diffusionPercent: number
): { left: Float32Array; right: Float32Array } {
  const sr = Math.max(8000, Math.round(sampleRate));
  const safeDecay = clamp(decaySec, 0.25, 6.0);
  const totalSec = Math.min(4.5, safeDecay + clamp(preDelayMs, 0, 100) / 1000);
  const length = Math.max(512, Math.round(sr * totalSec));
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  const preSamples = Math.min(length - 1, Math.round((clamp(preDelayMs, 0, 100) / 1000) * sr));
  const roomNorm = clamp(roomSizePercent, 5, 100) / 100;
  const dampNorm = clamp(dampingPercent, 0, 100) / 100;
  const diffNorm = clamp(diffusionPercent, 10, 100) / 100;

  let seedL = 13579 + preset.charCodeAt(0) * 31;
  let seedR = 24681 + preset.charCodeAt(0) * 53;
  const nextRand = (isLeft: boolean) => {
    if (isLeft) {
      seedL = (seedL * 48271) % 2147483647;
      return (seedL / 2147483647) * 2 - 1;
    }
    seedR = (seedR * 48271) % 2147483647;
    return (seedR / 2147483647) * 2 - 1;
  };

  // Early reflections scaled by roomSize
  const earlyTapMs = [4.2, 7.8, 12.1, 17.4, 24.3, 33.6];
  earlyTapMs.forEach((ms, idx) => {
    const posL = preSamples + Math.round((ms * (0.65 + roomNorm * 0.7) * sr) / 1000);
    const posR = preSamples + Math.round(((ms + 1.8) * (0.65 + roomNorm * 0.7) * sr) / 1000);
    const amp = 0.35 * Math.pow(0.76, idx) * diffNorm;
    if (posL < length) left[posL] += amp;
    if (posR < length) right[posR] += amp * 0.96;
  });

  // 1-pole HF damping state
  const lpCoeff = 0.15 + (1 - dampNorm) * 0.8;
  let prevL = 0;
  let prevR = 0;
  const tailLen = Math.max(1, length - preSamples);
  const decayPower = 3.6 + (1 - roomNorm) * 1.8;

  for (let i = preSamples; i < length; i++) {
    const u = (i - preSamples) / tailLen;
    const env = Math.pow(1 - u, decayPower) * (0.35 + 0.65 * diffNorm);
    const nL = nextRand(true) * env;
    const nR = nextRand(false) * env;
    prevL = prevL + lpCoeff * (nL - prevL);
    prevR = prevR + lpCoeff * (nR - prevR);
    left[i] = clamp(left[i] + prevL * 0.45, -1, 1);
    right[i] = clamp(right[i] + prevR * 0.45, -1, 1);
  }

  return { left, right };
}

/**
 * In-place Radix-2 Cooley-Tukey FFT returning normalized magnitude spectrum (length = fftSize/2).
 */
export function radix2FftMagnitude(input: Float32Array, fftSize = 1024): Float32Array {
  const N = Math.max(64, 1 << Math.round(Math.log2(fftSize)));
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const copyLen = Math.min(N, input.length);

  // Periodic Hann window
  for (let i = 0; i < copyLen; i++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / N));
    re[i] = input[i] * win;
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < N; i++) {
    let bit = N >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tmpRe = re[i];
      re[i] = re[j];
      re[j] = tmpRe;
    }
  }

  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < N; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + half] * wRe - im[i + k + half] * wIm;
        const vIm = re[i + k + half] * wIm + im[i + k + half] * wRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + half] = uRe - vRe;
        im[i + k + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  const bins = N >> 1;
  const mag = new Float32Array(bins);
  const scale = 4 / N; // compensate Hann window coherent gain (0.5) * 2
  for (let i = 0; i < bins; i++) {
    mag[i] = Math.hypot(re[i], im[i]) * scale;
  }
  return mag;
}

export interface AdaptiveSpectralBands {
  bassDb: number;
  mudDb: number;
  vocalDb: number;
  airDb: number;
  totalDb: number;
}

export interface AdaptiveSpectralAdjustment {
  bassDb: number;
  mudDb: number;
  vocalDb: number;
  airDb: number;
  signature: string;
}

/**
 * Extracts 4 perceptual frequency-band RMS levels (Sub/Bass 24-155Hz, Low-Mid Mud 160-380Hz,
 * Vocal Presence 1100-4200Hz, Air/Sparkle 6500-16500Hz) from a linear FFT magnitude spectrum.
 */
export function analyzeLinearSpectrumToFourBands(
  linearMag: Float32Array,
  sampleRate: number
): AdaptiveSpectralBands {
  const sr = Math.max(8000, sampleRate);
  const totalBins = linearMag.length;
  const nyquist = sr * 0.5;

  const bandRmsDb = (fLow: number, fHigh: number): number => {
    const b0 = clamp(Math.floor((fLow / nyquist) * totalBins), 1, totalBins - 1);
    const b1 = clamp(Math.ceil((fHigh / nyquist) * totalBins), b0, totalBins - 1);
    let sumSq = 0;
    for (let b = b0; b <= b1; b++) {
      const m = linearMag[b];
      sumSq += m * m;
    }
    // Parseval's theorem: total RMS energy inside the band (matches time-domain 4-band RMS filters)
    const rms = Math.sqrt(sumSq);
    return 20 * Math.log10(Math.max(1e-6, rms));
  };

  const bassDb = bandRmsDb(28, 155);
  const mudDb = bandRmsDb(165, 380);
  const vocalDb = bandRmsDb(1100, 4200);
  const airDb = bandRmsDb(6500, Math.min(16500, nyquist * 0.94));
  const totalDb = bandRmsDb(28, Math.min(16500, nyquist * 0.94));

  return {
    bassDb: Number(bassDb.toFixed(2)),
    mudDb: Number(mudDb.toFixed(2)),
    vocalDb: Number(vocalDb.toFixed(2)),
    airDb: Number(airDb.toFixed(2)),
    totalDb: Number(totalDb.toFixed(2)),
  };
}

/**
 * Converts Web Audio AnalyserNode getByteFrequencyData() bins (0..255) into 4 perceptual spectral bands.
 */
export function analyzeByteFftToFourBands(
  byteBins: Uint8Array,
  sampleRate: number,
  minDecibels = -100,
  maxDecibels = -30
): AdaptiveSpectralBands {
  const linear = new Float32Array(byteBins.length);
  const span = Math.max(1, maxDecibels - minDecibels);
  for (let i = 0; i < byteBins.length; i++) {
    const db = minDecibels + (byteBins[i] / 255) * span;
    linear[i] = byteBins[i] === 0 ? 0 : Math.pow(10, db / 20);
  }
  return analyzeLinearSpectrumToFourBands(linear, sampleRate);
}

/**
 * Computes per-song adaptive EQ contour adjustments (parity with C++17 AdaptiveSpectralModule).
 * - Thin / bass-light songs get open +sub bloom (up to +4.5 dB @ 68 Hz)
 * - Bass-heavy / EDM songs get gentle sub control & vocal lift so bass never overwhelms
 * - Boxy / muddy mixes get proactive 250 Hz clearing cut (up to -3.6 dB)
 * - Dark mixes get silky 9.2 kHz air lift; bright/harsh mixes get gentle top-end taming
 */
export function computeAdaptiveSpectralAdjustments(
  bands: AdaptiveSpectralBands,
  strengthPercent: number
): AdaptiveSpectralAdjustment {
  const s = clamp(Number.isFinite(strengthPercent) ? strengthPercent : 0, 0, 100) / 100;
  if (s <= 0.005 || bands.totalDb < -54) {
    return { bassDb: 0, mudDb: 0, vocalDb: 0, airDb: 0, signature: 'Idle · Waiting for Signal' };
  }

  // Perceptual reference tilt relative to overall program RMS (Parseval band-energy balance)
  const bassRel = bands.bassDb - bands.totalDb;
  const mudRel = bands.mudDb - bands.totalDb;
  const vocalRel = bands.vocalDb - bands.totalDb;
  const airRel = bands.airDb - bands.totalDb;

  const targetBassRel = -6.2;
  const targetMudRel = -10.8;
  const targetVocalRel = -7.6;
  const targetAirRel = -12.6;

  const bassDb = clamp((targetBassRel - bassRel) * 0.26 * s, -2.2, 2.0);
  const mudDelta = (targetMudRel - mudRel) * 0.24 * s;
  const mudDb = clamp(mudDelta > 0 ? mudDelta * 0.3 : mudDelta, -1.8, 0.4);
  const vocalDb = clamp((targetVocalRel - vocalRel) * 0.22 * s, -1.2, 1.6);
  const airDb = clamp((targetAirRel - airRel) * 0.22 * s, -1.4, 1.8);

  let signature = 'Balanced Mix · Subtle Polish';
  if (bassDb >= 1.6) {
    signature = mudDb <= -1.0 ? 'Thin & Boxy · Lifting Sub + Clearing Mud' : 'Bass-Light Track · Lifting Deep Sub';
  } else if (bassDb <= -0.9) {
    signature = vocalDb >= 0.8 ? 'Bass-Heavy Track · Tightening Sub + Lifting Vocals' : 'Bass-Heavy Track · Keeping Low-End Clean';
  } else if (mudDb <= -1.2) {
    signature = 'Warm/Muddy Mix · Clearing 250Hz for Open Bass';
  } else if (airDb >= 1.4) {
    signature = 'Dark Recording · Opening Air & Sparkle';
  } else if (vocalDb >= 1.1) {
    signature = 'Recessed Vocals · Bringing Clarity Forward';
  }

  return {
    bassDb: Number(bassDb.toFixed(2)),
    mudDb: Number(mudDb.toFixed(2)),
    vocalDb: Number(vocalDb.toFixed(2)),
    airDb: Number(airDb.toFixed(2)),
    signature,
  };
}

export function mapSpectrumTo64LogBins(
  linearMag: Float32Array,
  sampleRate: number
): number[] {
  const sr = Math.max(8000, sampleRate);
  const totalBins = linearMag.length;
  const fMin = 24;
  const fMax = Math.min(20000, sr * 0.48);
  const out: number[] = new Array(64).fill(0);

  for (let i = 0; i < 64; i++) {
    const f0 = fMin * Math.pow(fMax / fMin, i / 64);
    const f1 = fMin * Math.pow(fMax / fMin, (i + 1) / 64);
    const b0 = clamp(Math.floor((f0 / (sr * 0.5)) * totalBins), 0, totalBins - 1);
    const b1 = clamp(Math.ceil((f1 / (sr * 0.5)) * totalBins), b0, totalBins - 1);
    let peak = 0;
    for (let b = b0; b <= b1; b++) {
      if (linearMag[b] > peak) peak = linearMag[b];
    }
    const db = 20 * Math.log10(Math.max(1e-5, peak));
    out[i] = Number(clamp((db + 72) / 72, 0, 1).toFixed(3));
  }
  return out;
}

export function analyzeStereoBuffers(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  gainReductionDb = 0
): DspAnalysisSnapshot {
  const n = Math.min(left.length, right.length);
  if (n === 0) {
    return {
      peakDb: -96,
      rmsDb: -96,
      lufsApprox: -70,
      stereoCorrelation: 1,
      dynamicRangeDb: 0,
      thdPercent: 0,
      gainReductionDb: 0,
      spectrumBins64: new Array(64).fill(0),
    };
  }

  let peak = 0;
  let sumSq = 0;
  let sumLR = 0;
  let sumL2 = 0;
  let sumR2 = 0;

  // Simple ITU-R BS.1770 high-shelf pre-emphasis approximation for LUFS gating
  const shelf = computeRbjBiquadCoeffs('highshelf', 1500, 0.707, 4.0, sampleRate);
  let z1 = 0;
  let z2 = 0;
  let kWeightedSumSq = 0;

  const mono = new Float32Array(Math.min(n, 2048));
  const startOffset = Math.max(0, n - mono.length);

  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const absMax = Math.max(Math.abs(l), Math.abs(r));
    if (absMax > peak) peak = absMax;
    const m = 0.5 * (l + r);
    sumSq += 0.5 * (l * l + r * r);
    sumLR += l * r;
    sumL2 += l * l;
    sumR2 += r * r;

    const kw = shelf.b0 * m + z1;
    z1 = shelf.b1 * m - shelf.a1 * kw + z2;
    z2 = shelf.b2 * m - shelf.a2 * kw;
    kWeightedSumSq += kw * kw;

    if (i >= startOffset) {
      mono[i - startOffset] = m;
    }
  }

  const rms = Math.sqrt(sumSq / n);
  const peakDb = Number(clamp(20 * Math.log10(Math.max(1e-6, peak)), -96, 12).toFixed(2));
  const rmsDb = Number(clamp(20 * Math.log10(Math.max(1e-6, rms)), -96, 12).toFixed(2));
  const kMeanSq = kWeightedSumSq / n;
  const lufsApprox = Number(
    clamp(-0.691 + 10 * Math.log10(Math.max(1e-9, kMeanSq)), -70, 6).toFixed(2)
  );
  const denom = Math.sqrt(sumL2 * sumR2);
  const stereoCorrelation = denom > 1e-9 ? Number(clamp(sumLR / denom, -1, 1).toFixed(3)) : 1;
  const dynamicRangeDb = Number(Math.max(0, peakDb - rmsDb).toFixed(2));

  const fftSize = mono.length >= 2048 ? 2048 : mono.length >= 1024 ? 1024 : 512;
  const mag = radix2FftMagnitude(mono, fftSize);
  const spectrumBins64 = mapSpectrumTo64LogBins(mag, sampleRate);

  // Estimate THD from fundamental peak vs 2nd..5th harmonic bins
  let maxBin = 2;
  let maxVal = 0;
  for (let b = 2; b < Math.floor(mag.length / 5); b++) {
    if (mag[b] > maxVal) {
      maxVal = mag[b];
      maxBin = b;
    }
  }
  let harmEnergy = 0;
  if (maxVal > 1e-4) {
    for (let h = 2; h <= 5; h++) {
      const target = maxBin * h;
      const localPeak = Math.max(
        mag[Math.max(0, target - 1)] ?? 0,
        mag[target] ?? 0,
        mag[Math.min(mag.length - 1, target + 1)] ?? 0
      );
      harmEnergy += localPeak * localPeak;
    }
  }
  const thdPercent =
    maxVal > 1e-4 ? Number(clamp((Math.sqrt(harmEnergy) / maxVal) * 100, 0, 100).toFixed(3)) : 0;

  return {
    peakDb,
    rmsDb,
    lufsApprox,
    stereoCorrelation,
    dynamicRangeDb,
    thdPercent,
    gainReductionDb: Number(gainReductionDb.toFixed(2)),
    spectrumBins64,
  };
}

/**
 * Synthesizes deterministic acoustic & hearing calibration test signals.
 */
export function generateTestSignalBuffer(
  type: TestSignalType,
  sampleRate = 48000,
  durationSec = 1.5,
  freqHz = 1000,
  levelDb = -12
): { left: Float32Array; right: Float32Array } {
  const sr = Math.max(8000, Math.round(sampleRate));
  const length = Math.max(256, Math.round(sr * clamp(durationSec, 0.1, 10)));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const amp = Math.pow(10, clamp(levelDb, -60, 0) / 20);
  const safeFreq = clamp(freqHz, 20, sr * 0.45);

  // Pink noise Paul Kellet 7-stage Voss filter state
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  let seed = 424242;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  for (let i = 0; i < length; i++) {
    const t = i / sr;
    const fadeIn = Math.min(1, i / Math.max(1, sr * 0.01));
    const fadeOut = Math.min(1, (length - 1 - i) / Math.max(1, sr * 0.01));
    const env = fadeIn * fadeOut;

    if (type === 'sine') {
      const s = Math.sin(2 * Math.PI * safeFreq * t) * amp * env;
      left[i] = s;
      right[i] = s;
    } else if (type === 'ear_tone_left') {
      left[i] = Math.sin(2 * Math.PI * safeFreq * t) * amp * env;
      right[i] = 0;
    } else if (type === 'ear_tone_right') {
      left[i] = 0;
      right[i] = Math.sin(2 * Math.PI * safeFreq * t) * amp * env;
    } else if (type === 'sweep') {
      const f0 = 20;
      const f1 = Math.min(20000, sr * 0.45);
      const T = length / sr;
      const k = Math.log(f1 / f0);
      const phase = 2 * Math.PI * f0 * (T / k) * (Math.exp((k * t) / T) - 1);
      const s = Math.sin(phase) * amp * env;
      left[i] = s;
      right[i] = s;
    } else if (type === 'white') {
      left[i] = rand() * amp * env;
      right[i] = rand() * amp * env;
    } else if (type === 'pink') {
      const white = rand();
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
      const s = clamp(pink * amp * env, -1, 1);
      left[i] = s;
      right[i] = s;
    } else if (type === 'impulse') {
      const v = i === Math.min(64, length - 1) ? amp : 0;
      left[i] = v;
      right[i] = v;
    }
  }

  return { left, right };
}

class BiquadState {
  z1 = 0;
  z2 = 0;
  process(x: number, c: RbjBiquadCoeffs): number {
    const y = c.b0 * x + this.z1;
    this.z1 = c.b1 * x - c.a1 * y + this.z2;
    this.z2 = c.b2 * x - c.a2 * y;
    return y;
  }
}

/**
 * Full-fidelity offline stereo DSP pipeline matching the C++17 DspPipeline execution order,
 * enabling accurate WAV A/B rendering and algorithmic unit tests.
 */
export function processStereoBlockOffline(
  inLeft: Float32Array,
  inRight: Float32Array,
  sampleRate: number,
  state: DspEngineState
): { left: Float32Array; right: Float32Array; gainReductionDb: number } {
  const n = Math.min(inLeft.length, inRight.length);
  const outL = new Float32Array(inLeft.subarray(0, n));
  const outR = new Float32Array(inRight.subarray(0, n));

  if (state.masterBypass || n === 0) {
    return { left: outL, right: outR, gainReductionDb: 0 };
  }

  const sr = Math.max(8000, sampleRate);
  const inGain = Math.pow(10, clamp(state.inputGainDb, -24, 18) / 20);
  const outGain = Math.pow(10, clamp(state.outputGainDb, -24, 18) / 20);
  if (Math.abs(inGain - 1) > 1e-4) {
    for (let i = 0; i < n; i++) {
      outL[i] *= inGain;
      outR[i] *= inGain;
    }
  }

  let peakGrDb = 0;

  // Stage 0: Per-Song Adaptive Frequency Contour (measures incoming song before shaping)
  if (state.adaptiveSoundEnabled && state.adaptiveSoundStrength > 0.5) {
    const fftSize = Math.min(4096, Math.max(256, 1 << Math.floor(Math.log2(Math.max(256, n)))));
    const monoProbe = new Float32Array(fftSize);
    const startOff = Math.max(0, Math.floor((n - fftSize) * 0.5));
    for (let i = 0; i < fftSize && startOff + i < n; i++) {
      monoProbe[i] = 0.5 * (outL[startOff + i] + outR[startOff + i]);
    }
    const spec = radix2FftMagnitude(monoProbe, fftSize);
    const bands = analyzeLinearSpectrumToFourBands(spec, sr);
    const adj = computeAdaptiveSpectralAdjustments(bands, state.adaptiveSoundStrength);

    const adaptSpecs: { type: EqBandShape; freq: number; q: number; gain: number }[] = [
      { type: 'lowshelf', freq: 64, q: 0.62, gain: adj.bassDb },
      { type: 'peaking', freq: 240, q: 1.2, gain: adj.mudDb },
      { type: 'peaking', freq: 2200, q: 0.85, gain: adj.vocalDb },
      { type: 'highshelf', freq: 10500, q: 0.68, gain: adj.airDb },
    ];
    const adaptL: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
    const adaptR: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
    for (const sp of adaptSpecs) {
      if (Math.abs(sp.gain) > 0.04) {
        const c = computeRbjBiquadCoeffs(sp.type, sp.freq, sp.q, sp.gain, sr);
        adaptL.push({ c, st: new BiquadState() });
        adaptR.push({ c, st: new BiquadState() });
      }
    }
    if (adaptL.length > 0) {
      for (let i = 0; i < n; i++) {
        let l = outL[i];
        let r = outR[i];
        for (let s = 0; s < adaptL.length; s++) {
          l = adaptL[s].st.process(l, adaptL[s].c);
          r = adaptR[s].st.process(r, adaptR[s].c);
        }
        outL[i] = l;
        outR[i] = r;
      }
    }
  }

  for (const stage of state.moduleOrder) {
    if (stage === 'eq' && state.eqEnabled) {
      const stagesL: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
      const stagesR: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
      if (state.eqHpfEnabled) {
        const c = computeRbjBiquadCoeffs('highpass', state.eqHpfHz, 0.707, 0, sr);
        stagesL.push({ c, st: new BiquadState() });
        stagesR.push({ c, st: new BiquadState() });
      }
      if (state.eqLpfEnabled) {
        const c = computeRbjBiquadCoeffs('lowpass', state.eqLpfHz, 0.707, 0, sr);
        stagesL.push({ c, st: new BiquadState() });
        stagesR.push({ c, st: new BiquadState() });
      }
      for (let b = 0; b < 10; b++) {
        if (Math.abs(state.eqGains[b]) > 0.02) {
          const c = computeRbjBiquadCoeffs(
            state.eqShapes[b],
            EQ_BAND_FREQUENCIES[b],
            state.eqQ[b],
            state.eqGains[b],
            sr
          );
          stagesL.push({ c, st: new BiquadState() });
          stagesR.push({ c, st: new BiquadState() });
        }
      }
      for (let i = 0; i < n; i++) {
        let l = outL[i];
        let r = outR[i];
        for (let s = 0; s < stagesL.length; s++) {
          l = stagesL[s].st.process(l, stagesL[s].c);
          r = stagesR[s].st.process(r, stagesR[s].c);
        }
        outL[i] = l;
        outR[i] = r;
      }
    } else if (stage === 'bass' && state.bassEnabled) {
      // Effortless, clean sub bloom + natural kick weight + gentle surgical 195Hz tidy dip
      const subC = computeRbjBiquadCoeffs('lowshelf', 54, 0.60, (state.bassSubLevel / 100) * 3.4, sr);
      const punchC = computeRbjBiquadCoeffs('peaking', state.bassFreqHz, 0.90, (state.bassIntensity / 100) * 2.0, sr);
      const mudCutDb = -Math.min(1.1, ((state.bassIntensity + state.bassSubLevel) / 200) * 0.95);
      const mudC = computeRbjBiquadCoeffs('peaking', 195, 1.45, mudCutDb, sr);
      const subStL = new BiquadState();
      const subStR = new BiquadState();
      const punchStL = new BiquadState();
      const punchStR = new BiquadState();
      const mudStL = new BiquadState();
      const mudStR = new BiquadState();
      const harmScale = (clamp(state.bassHarmonics, 0, 100) / 100) * 0.08;
      const satDrive = 1.0 + (clamp(state.bassSaturation, 0, 100) / 100) * 1.2;
      const wet = clamp(state.bassBlend, 0, 100) / 100;
      const lpC = computeRbjBiquadCoeffs('lowpass', Math.min(105, Math.max(75, state.bassFreqHz * 1.3)), 0.72, 0, sr);
      const lpL = new BiquadState();
      const lpR = new BiquadState();
      let dcL = 0;
      let dcR = 0;

      for (let i = 0; i < n; i++) {
        const dryL = outL[i];
        const dryR = outR[i];
        const lowL = lpL.process(dryL, lpC);
        const lowR = lpR.process(dryR, lpC);
        const dL = lowL * satDrive;
        const dR = lowR * satDrive;
        const raw2L = dL * dL;
        const raw2R = dR * dR;
        dcL = dcL * 0.995 + raw2L * 0.005;
        dcR = dcR * 0.995 + raw2R * 0.005;
        const h2L = Math.tanh((raw2L - dcL) * 1.45) * harmScale;
        const h2R = Math.tanh((raw2R - dcR) * 1.45) * harmScale;

        const eqL = mudStL.process(punchStL.process(subStL.process(dryL, subC), punchC), mudC) + h2L;
        const eqR = mudStR.process(punchStR.process(subStR.process(dryR, subC), punchC), mudC) + h2R;
        outL[i] = dryL * (1 - wet) + eqL * wet;
        outR[i] = dryR * (1 - wet) + eqR * wet;
      }
    } else if (stage === 'tube' && state.tubeEnabled && state.tubeDrive > 0) {
      const curve = createTubeModeCurve(
        state.tubeMode,
        state.tubeDrive,
        state.tubeBias,
        state.tubeOddEvenMix,
        1024
      );
      const wet = clamp(state.tubeBlend, 0, 100) / 100;
      const tubeOut = Math.pow(10, clamp(state.tubeOutputDb, -12, 6) / 20);
      // Sub-bypass at 105Hz prevents deep bass from causing intermodulation distortion (IMD) fog on upper instruments
      const subLpC = computeRbjBiquadCoeffs('lowpass', 105, 0.7071, 0, sr);
      const subLpL = new BiquadState();
      const subLpR = new BiquadState();
      const sampleCurve = (v: number) => {
        const clamped = clamp(v, -1, 1);
        const pos = ((clamped + 1) * 0.5) * (curve.length - 1);
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = curve[idx];
        const b = curve[Math.min(curve.length - 1, idx + 1)];
        return a + (b - a) * frac;
      };
      let prevHiL = 0;
      let prevHiR = 0;
      for (let i = 0; i < n; i++) {
        const dryL = outL[i];
        const dryR = outR[i];
        const subL = subLpL.process(dryL, subLpC);
        const subR = subLpR.process(dryR, subLpC);
        const hiL = dryL - subL;
        const hiR = dryR - subR;
        // 2x oversampled midpoint evaluation on upper frequencies only
        const midL = 0.5 * (prevHiL + hiL);
        const midR = 0.5 * (prevHiR + hiR);
        const wetL = (subL + 0.5 * (sampleCurve(midL) + sampleCurve(hiL))) * tubeOut;
        const wetR = (subR + 0.5 * (sampleCurve(midR) + sampleCurve(hiR))) * tubeOut;
        prevHiL = hiL;
        prevHiR = hiR;
        outL[i] = dryL * (1 - wet) + wetL * wet;
        outR[i] = dryR * (1 - wet) + wetR * wet;
      }
    } else if (
      stage === 'spatial' &&
      (state.spatialEnabled ||
        (state.theaterSubSeparation ?? 0) > 0.5 ||
        (state.instrumentClarity ?? 0) > 0.5)
    ) {
      // True 4th-Order Linkwitz-Riley (LR4) 100Hz Theater Sub-LFE Crossover + Side Instrument Clarity + Micro-Transients
      const subSep = clamp(state.theaterSubSeparation ?? 0, 0, 100) / 100;
      const instClarity = clamp(state.instrumentClarity ?? 0, 0, 100) / 100;
      const baseWidth = state.spatialEnabled
        ? 1 + (clamp(state.spatialWidth, 0, 100) / 100) * 0.72
        : 1.0;
      const width = baseWidth * (1 + instClarity * 0.16);
      const wet = state.spatialEnabled ? clamp(state.spatialBlend, 0, 100) / 100 : 1.0;
      // Natural fatigue-relieving crossfeed (max 0.11) keeps long earphone sessions relaxed & open
      const cross = state.spatialEnabled ? (clamp(state.spatialCrossfeed, 0, 100) / 100) * 0.11 : 0;

      const xoverLpC = computeRbjBiquadCoeffs('lowpass', 100, 0.7071, 0, sr);
      const xoverHpC = computeRbjBiquadCoeffs('highpass', 100, 0.7071, 0, sr);
      const lfeShelfC = computeRbjBiquadCoeffs('lowshelf', 78, 0.65, subSep * 2.65, sr);
      const sepPocketC = computeRbjBiquadCoeffs('peaking', 205, 1.45, -subSep * 1.75, sr);
      const sideHpfC = computeRbjBiquadCoeffs('highpass', 145, 0.7071, 0, sr);
      const sideClarityC = computeRbjBiquadCoeffs('highshelf', 3000, 0.68, instClarity * 2.8, sr);
      const transHpC = computeRbjBiquadCoeffs('highpass', 550, 0.7071, 0, sr);

      const lpL1 = new BiquadState();
      const lpL2 = new BiquadState();
      const lpR1 = new BiquadState();
      const lpR2 = new BiquadState();
      const lfeSt = new BiquadState();
      const hpL1 = new BiquadState();
      const hpL2 = new BiquadState();
      const hpR1 = new BiquadState();
      const hpR2 = new BiquadState();
      const sepStL = new BiquadState();
      const sepStR = new BiquadState();
      const sideHpSt = new BiquadState();
      const sideClarSt = new BiquadState();
      const transHpL = new BiquadState();
      const transHpR = new BiquadState();

      const heightC = computeRbjBiquadCoeffs(
        'highshelf',
        9800,
        0.68,
        state.spatialEnabled ? (state.spatialHeight / 100) * 2.6 : 0,
        sr
      );
      const dialogC = computeRbjBiquadCoeffs(
        'peaking',
        2200,
        0.80,
        state.spatialEnabled ? (state.spatialDialog / 100) * 1.9 : 0,
        sr
      );
      const hStL = new BiquadState();
      const hStR = new BiquadState();
      const dStL = new BiquadState();
      const dStR = new BiquadState();

      const tFastAtt = 1 - Math.exp(-1 / (0.0018 * sr));
      const tFastRel = 1 - Math.exp(-1 / (0.022 * sr));
      const tSlowAtt = 1 - Math.exp(-1 / (0.026 * sr));
      const tSlowRel = 1 - Math.exp(-1 / (0.140 * sr));
      let tFastL = 0, tSlowL = 0, tFastR = 0, tSlowR = 0;
      const transAmt = instClarity * 0.10;

      const delaySamples = Math.max(1, Math.round(0.00042 * sr));
      const delayBufL = new Float32Array(delaySamples);
      const delayBufR = new Float32Array(delaySamples);
      let dp = 0;
      const centerLift = 1.0;
      const sideNorm = 1 / Math.max(1, 1 + Math.max(0, width - 1.25) * 0.25);

      for (let i = 0; i < n; i++) {
        const dryL = outL[i];
        const dryR = outR[i];
        // 1. Dedicated Theater Subwoofer LFE Bus (<100Hz, 100% mono-coherent + soft headroom guard)
        const lowL = lpL2.process(lpL1.process(dryL, xoverLpC), xoverLpC);
        const lowR = lpR2.process(lpR1.process(dryR, xoverLpC), xoverLpC);
        let lfeSub = lfeSt.process(0.5 * (lowL + lowR), lfeShelfC);
        const absSub = Math.abs(lfeSub);
        if (absSub > 0.62) {
          lfeSub = (lfeSub >= 0 ? 1 : -1) * (0.62 + 0.24 * Math.tanh((absSub - 0.62) / 0.24));
        }

        // 2. Upper Instrument Stage (>100Hz + tight surgical 205Hz separation valley)
        const hiL = sepStL.process(hpL2.process(hpL1.process(dryL, xoverHpC), xoverHpC), sepPocketC);
        const hiR = sepStR.process(hpR2.process(hpR1.process(dryR, xoverHpC), xoverHpC), sepPocketC);

        // 3. Open Mid/Side Stage: NEVER attenuate center Mid vocals; keep vocals & instruments upfront!
        const mid = 0.5 * (hiL + hiR) * centerLift;
        const cleanSide = sideClarSt.process(sideHpSt.process(0.5 * (hiL - hiR), sideHpfC), sideClarityC);
        const side = cleanSide * width * sideNorm;
        let sL = mid + side;
        let sR = mid - side;

        // 4. Harmonic-Free Micro-Transient Articulation (>550Hz pluck & percussion attack)
        if (transAmt > 0.001) {
          const detL = transHpL.process(sL, transHpC);
          const detR = transHpR.process(sR, transHpC);
          const aL = Math.abs(detL);
          const aR = Math.abs(detR);
          tFastL += (aL > tFastL ? tFastAtt : tFastRel) * (aL - tFastL);
          tSlowL += (aL > tSlowL ? tSlowAtt : tSlowRel) * (aL - tSlowL);
          tFastR += (aR > tFastR ? tFastAtt : tFastRel) * (aR - tFastR);
          tSlowR += (aR > tSlowR ? tSlowAtt : tSlowRel) * (aR - tSlowR);
          const edgeL = clamp((tFastL - tSlowL) / (tSlowL + 0.015), 0, 1);
          const edgeR = clamp((tFastR - tSlowR) / (tSlowR + 0.015), 0, 1);
          sL += detL * edgeL * transAmt;
          sR += detR * edgeR * transAmt;
        }

        const delL = delayBufL[dp];
        const delR = delayBufR[dp];
        delayBufL[dp] = hiL;
        delayBufR[dp] = hiR;
        dp = (dp + 1) % delaySamples;

        sL = sL + delR * cross;
        sR = sR + delL * cross;
        sL = dStL.process(hStL.process(sL, heightC), dialogC) + lfeSub;
        sR = dStR.process(hStR.process(sR, heightC), dialogC) + lfeSub;
        outL[i] = dryL * (1 - wet) + sL * wet;
        outR[i] = dryR * (1 - wet) + sR * wet;
      }
    } else if (stage === 'reverb' && state.reverbEnabled && state.reverbMix > 0) {
      const mix = (clamp(state.reverbMix, 0, 100) / 100) * 0.42;
      const roomScale = 0.65 + (clamp(state.reverbRoomSize, 5, 100) / 100) * 0.7;
      // 185Hz High-Pass on reverb send keeps <100Hz theater sub-bass bone-dry & punchy!
      const revHpC = computeRbjBiquadCoeffs('highpass', 185, 0.7071, 0, sr);
      const revHpL = new BiquadState();
      const revHpR = new BiquadState();
      const combs = [1557, 1617, 1491, 1422].map((len) => {
        const scaled = Math.max(64, Math.round((len * sr * roomScale) / 44100));
        return {
          bufL: new Float32Array(scaled),
          bufR: new Float32Array(scaled + 23),
          idxL: 0,
          idxR: 0,
          lpL: 0,
          lpR: 0,
        };
      });
      const feedback = clamp(0.62 + (clamp(state.reverbDecaySec, 0.3, 6) / 6) * 0.31, 0.55, 0.93);
      const damp = clamp(state.reverbDamping, 0, 100) / 220;

      for (let i = 0; i < n; i++) {
        const inL = outL[i];
        const inR = outR[i];
        const sendL = revHpL.process(inL, revHpC);
        const sendR = revHpR.process(inR, revHpC);
        let revL = 0;
        let revR = 0;
        for (const c of combs) {
          const yL = c.bufL[c.idxL];
          c.lpL = yL * (1 - damp) + c.lpL * damp;
          c.bufL[c.idxL] = sendL * 0.25 + c.lpL * feedback;
          c.idxL = (c.idxL + 1) % c.bufL.length;
          revL += yL;

          const yR = c.bufR[c.idxR];
          c.lpR = yR * (1 - damp) + c.lpR * damp;
          c.bufR[c.idxR] = sendR * 0.25 + c.lpR * feedback;
          c.idxR = (c.idxR + 1) % c.bufR.length;
          revR += yR;
        }
        outL[i] = inL + revL * 0.25 * mix;
        outR[i] = inR + revR * 0.25 * mix;
      }
    } else if (stage === 'hearing' && state.hearingEnabled) {
      const stagesL: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
      const stagesR: { c: RbjBiquadCoeffs; st: BiquadState }[] = [];
      for (let b = 0; b < 10; b++) {
        if (Math.abs(state.hearingLeftDb[b]) > 0.02) {
          stagesL.push({
            c: computeRbjBiquadCoeffs('peaking', EQ_BAND_FREQUENCIES[b], 1.25, state.hearingLeftDb[b], sr),
            st: new BiquadState(),
          });
        }
        if (Math.abs(state.hearingRightDb[b]) > 0.02) {
          stagesR.push({
            c: computeRbjBiquadCoeffs('peaking', EQ_BAND_FREQUENCIES[b], 1.25, state.hearingRightDb[b], sr),
            st: new BiquadState(),
          });
        }
      }
      for (let i = 0; i < n; i++) {
        let l = outL[i];
        let r = outR[i];
        for (const s of stagesL) l = s.st.process(l, s.c);
        for (const s of stagesR) r = s.st.process(r, s.c);
        outL[i] = l;
        outR[i] = r;
      }
    } else if (stage === 'compressor' && state.compressorEnabled) {
      // 125Hz High-Pass Sidechain Detector so deep sub-bass breathes freely without choking or pumping
      const thresh = clamp(state.compThresholdDb, -40, 0);
      const ratio = clamp(state.compRatio, 1, 20);
      const knee = Math.max(0, state.compKneeDb);
      const makeup = Math.pow(10, clamp(state.compMakeupDb, -6, 18) / 20);
      const att = Math.exp(-1 / Math.max(1, (state.compAttackMs / 1000) * sr));
      const rel = Math.exp(-1 / Math.max(1, (state.compReleaseMs / 1000) * sr));
      const scHpfC = computeRbjBiquadCoeffs('highpass', 125, 0.707, 0, sr);
      const scHpfL = new BiquadState();
      const scHpfR = new BiquadState();
      let env = 0;

      for (let i = 0; i < n; i++) {
        const scL = scHpfL.process(outL[i], scHpfC);
        const scR = scHpfR.process(outR[i], scHpfC);
        const det = Math.max(Math.abs(scL), Math.abs(scR));
        const coeff = det > env ? att : rel;
        env = env * coeff + det * (1 - coeff);
        const envDb = 20 * Math.log10(Math.max(1e-6, env));

        let grDb = 0;
        if (2 * (envDb - thresh) < -knee) {
          grDb = 0;
        } else if (2 * Math.abs(envDb - thresh) <= knee && knee > 0.01) {
          const x = envDb - thresh + knee * 0.5;
          grDb = ((1 / ratio - 1) * x * x) / (2 * knee);
        } else {
          grDb = (thresh + (envDb - thresh) / ratio) - envDb;
        }
        if (-grDb > peakGrDb) peakGrDb = -grDb;
        const g = Math.pow(10, grDb / 20) * makeup;
        outL[i] *= g;
        outR[i] *= g;
      }
    } else if (stage === 'limiter' && state.limiterEnabled) {
      const ceil = Math.pow(10, clamp(state.limiterCeilingDb, -6, -0.05) / 20);
      const rel = Math.exp(-1 / Math.max(1, (state.limiterReleaseMs / 1000) * sr));
      let limGain = 1;
      for (let i = 0; i < n; i++) {
        const peak = Math.max(Math.abs(outL[i]), Math.abs(outR[i]), 1e-6);
        const target = peak > ceil ? ceil / peak : 1;
        if (target < limGain) limGain = target;
        else limGain = limGain * rel + target * (1 - rel);
        outL[i] = clamp(outL[i] * limGain, -ceil, ceil);
        outR[i] = clamp(outR[i] * limGain, -ceil, ceil);
      }
    }
  }

  if (Math.abs(outGain - 1) > 1e-4) {
    const hardCeil = state.limiterEnabled
      ? Math.pow(10, clamp(state.limiterCeilingDb, -6, -0.05) / 20)
      : 1;
    for (let i = 0; i < n; i++) {
      outL[i] = state.limiterEnabled ? clamp(outL[i] * outGain, -hardCeil, hardCeil) : outL[i] * outGain;
      outR[i] = state.limiterEnabled ? clamp(outR[i] * outGain, -hardCeil, hardCeil) : outR[i] * outGain;
    }
  }

  return { left: outL, right: outR, gainReductionDb: peakGrDb };
}

/**
 * Parses PCM16, PCM24, PCM32, or IEEE Float32 WAV files into normalized stereo Float32Arrays.
 */
export function parseWavFile(
  buffer: ArrayBuffer
): { sampleRate: number; channels: number; left: Float32Array; right: Float32Array } | null {
  if (buffer.byteLength < 44) return null;
  const view = new DataView(buffer);
  const readTag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3)
    );
  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') return null;

  let audioFormat = 1;
  let channels = 2;
  let sampleRate = 48000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let pos = 12;
  while (pos + 8 <= buffer.byteLength) {
    const id = readTag(pos);
    const size = view.getUint32(pos + 4, true);
    if (id === 'fmt ' && pos + 24 <= buffer.byteLength) {
      audioFormat = view.getUint16(pos + 8, true);
      channels = Math.max(1, view.getUint16(pos + 10, true));
      sampleRate = Math.max(8000, view.getUint32(pos + 12, true));
      bitsPerSample = view.getUint16(pos + 22, true);
    } else if (id === 'data') {
      dataOffset = pos + 8;
      dataSize = Math.min(size, buffer.byteLength - dataOffset);
      break;
    }
    pos += 8 + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameSize = bytesPerSample * channels;
  const frames = Math.floor(dataSize / frameSize);
  if (frames <= 0) return null;

  const left = new Float32Array(frames);
  const right = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    const base = dataOffset + i * frameSize;
    const readSample = (ch: number) => {
      const off = base + Math.min(ch, channels - 1) * bytesPerSample;
      if (audioFormat === 3 && bitsPerSample === 32) {
        return clamp(view.getFloat32(off, true), -1, 1);
      }
      if (bitsPerSample === 16) {
        return view.getInt16(off, true) / 32768;
      }
      if (bitsPerSample === 24) {
        const b0 = view.getUint8(off);
        const b1 = view.getUint8(off + 1);
        const b2 = view.getInt8(off + 2);
        return ((b2 << 16) | (b1 << 8) | b0) / 8388608;
      }
      if (bitsPerSample === 32) {
        return view.getInt32(off, true) / 2147483648;
      }
      if (bitsPerSample === 8) {
        return (view.getUint8(off) - 128) / 128;
      }
      return 0;
    };
    left[i] = readSample(0);
    right[i] = channels > 1 ? readSample(1) : left[i];
  }

  return { sampleRate, channels, left, right };
}

export function compareReferenceVsDsp(
  refLeft: Float32Array,
  refRight: Float32Array,
  sampleRate: number,
  state: DspEngineState
): WavComparisonResult {
  const sr = Math.max(8000, sampleRate);
  const maxFrames = Math.min(refLeft.length, sr * 8); // cap offline comparison at 8s for UI responsiveness
  const dryL = refLeft.subarray(0, maxFrames);
  const dryR = refRight.subarray(0, maxFrames);

  const proc = processStereoBlockOffline(dryL, dryR, sr, state);
  const dry = analyzeStereoBuffers(dryL, dryR, sr, 0);
  const processed = analyzeStereoBuffers(proc.left, proc.right, sr, proc.gainReductionDb);

  // Spectral similarity (cosine similarity across 64 normalized FFT bins)
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let lowDiff = 0;
  let midDiff = 0;
  let highDiff = 0;
  for (let i = 0; i < 64; i++) {
    const a = dry.spectrumBins64[i];
    const b = processed.spectrumBins64[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
    const dbDiff = (b - a) * 72;
    if (i < 18) lowDiff += dbDiff;
    else if (i < 44) midDiff += dbDiff;
    else highDiff += dbDiff;
  }
  const denom = Math.sqrt(normA * normB);
  const similarity = denom > 1e-6 ? clamp((dot / denom) * 100, 0, 100) : 100;

  return {
    sampleRate: sr,
    durationSec: Number((maxFrames / sr).toFixed(2)),
    dry,
    processed,
    rmsDeltaDb: Number((processed.rmsDb - dry.rmsDb).toFixed(2)),
    crestDeltaDb: Number((processed.dynamicRangeDb - dry.dynamicRangeDb).toFixed(2)),
    spectralSimilarityPct: Number(similarity.toFixed(1)),
    lowBandDeltaDb: Number((lowDiff / 18).toFixed(2)),
    midBandDeltaDb: Number((midDiff / 26).toFixed(2)),
    highBandDeltaDb: Number((highDiff / 20).toFixed(2)),
    processedLeft: proc.left,
    processedRight: proc.right,
  };
}
