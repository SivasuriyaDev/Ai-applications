import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeStereoBuffers,
  applyBassModePreset,
  applyCompressorModePreset,
  applyDspProfile,
  applyReverbPreset,
  applySpatialModePreset,
  applyTubeModePreset,
  BASS_MODE_DEFAULTS,
  compareReferenceVsDsp,
  COMPRESSOR_MODE_DEFAULTS,
  computeDspFrequencyResponseCurve,
  computeRbjBiquadCoeffs,
  createBassHarmonicCurve,
  createDefaultDspState,
  createReverbImpulseResponse,
  createTubeModeCurve,
  DSP_SOUND_PROFILES,
  dspStateFromSoundAlive,
  evaluateBiquadMagnitudeDb,
  generateTestSignalBuffer,
  parseWavFile,
  processStereoBlockOffline,
  radix2FftMagnitude,
  REVERB_PRESET_DEFAULTS,
  reorderDspModule,
  SPATIAL_MODE_DEFAULTS,
  syncSoundAliveFromDspState,
  TUBE_MODE_DEFAULTS,
} from './dspEngine';
import { DEFAULT_SOUND_ALIVE_PROFILE } from './playerState';

test('DSP_SOUND_PROFILES provides all 14 Samsung-inspired acoustic profiles', () => {
  assert.equal(DSP_SOUND_PROFILES.length, 14);
  const ids = DSP_SOUND_PROFILES.map((p) => p.id);
  for (const required of ['normal', 'soundalive', 'pop', 'classic', 'jazz', 'rock', 'bass_boost', 'vocal', 'concert', 'tube', 'cinema', 'night', 'cafe', 'studio']) {
    assert.ok(ids.includes(required), `Missing profile ${required}`);
  }
});

test('RBJ peaking biquad hits +6.0 dB accurately at center frequency across 44.1k, 48k, 96k, 192k', () => {
  for (const sr of [44100, 48000, 96000, 192000]) {
    const coeffs = computeRbjBiquadCoeffs('peaking', 1000, 1.41, 6.0, sr);
    const magAt1k = evaluateBiquadMagnitudeDb(coeffs, 1000, sr);
    const magAt20k = evaluateBiquadMagnitudeDb(coeffs, 20000, sr);
    assert.ok(Math.abs(magAt1k - 6.0) < 0.05, `Expected +6dB at 1kHz (${sr}Hz), got ${magAt1k}`);
    assert.ok(Math.abs(magAt20k) < 0.5, `Expected near 0dB at 20kHz (${sr}Hz), got ${magAt20k}`);
  }
});

test('All 5 Bass, 5 Tube, 5 Spatial, 7 Reverb, and 5 Compressor modes apply cleanly', () => {
  let state = createDefaultDspState();
  for (const mode of Object.keys(BASS_MODE_DEFAULTS) as (keyof typeof BASS_MODE_DEFAULTS)[]) {
    state = applyBassModePreset(state, mode);
    assert.equal(state.bassMode, mode);
    const curve = createBassHarmonicCurve(mode, state.bassSaturation, state.bassHarmonics);
    assert.equal(curve.length, 512);
  }
  for (const mode of Object.keys(TUBE_MODE_DEFAULTS) as (keyof typeof TUBE_MODE_DEFAULTS)[]) {
    state = applyTubeModePreset(state, mode);
    assert.equal(state.tubeMode, mode);
    const curve = createTubeModeCurve(mode, state.tubeDrive, state.tubeBias, state.tubeOddEvenMix);
    assert.equal(curve.length, 1024);
  }
  for (const mode of Object.keys(SPATIAL_MODE_DEFAULTS) as (keyof typeof SPATIAL_MODE_DEFAULTS)[]) {
    state = applySpatialModePreset(state, mode);
    assert.equal(state.spatialMode, mode);
  }
  for (const preset of Object.keys(REVERB_PRESET_DEFAULTS) as (keyof typeof REVERB_PRESET_DEFAULTS)[]) {
    state = applyReverbPreset(state, preset);
    assert.equal(state.reverbPreset, preset);
    const ir = createReverbImpulseResponse(48000, preset, state.reverbRoomSize, 1.2, state.reverbDamping, 15, 75);
    assert.ok(ir.left.length > 48000);
  }
  for (const mode of Object.keys(COMPRESSOR_MODE_DEFAULTS) as (keyof typeof COMPRESSOR_MODE_DEFAULTS)[]) {
    state = applyCompressorModePreset(state, mode);
    assert.equal(state.compressorMode, mode);
  }
});

test('Adaptive Hearing Profile produces asymmetric L/R curves and audio output', () => {
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.hearingEnabled = true;
  state.hearingLeftDb = [0, 0, 0, 0, 0, 0, 0, 6, 8, 8];
  state.hearingRightDb = [6, 5, 0, 0, 0, 0, 0, -4, -6, -6];

  const curve = computeDspFrequencyResponseCurve(state, 48000, 64);
  const idx8k = curve.freqsHz.findIndex((f) => f >= 7800);
  const idx16k = curve.freqsHz.findIndex((f) => f >= 15500);
  assert.ok(curve.leftMagDb[idx8k] > curve.rightMagDb[idx8k] + 8);
  assert.ok(curve.leftMagDb[idx16k] > curve.rightMagDb[idx16k] + 8);

  const tone = generateTestSignalBuffer('sine', 48000, 0.2, 8000, -12);
  const proc = processStereoBlockOffline(tone.left, tone.right, 48000, state);
  const rmsL = Math.sqrt(proc.left.reduce((a, v) => a + v * v, 0) / proc.left.length);
  const rmsR = Math.sqrt(proc.right.reduce((a, v) => a + v * v, 0) / proc.right.length);
  assert.ok(rmsL > rmsR * 2.0, `Expected left ear boosted (${rmsL}) vs right attenuated (${rmsR})`);
});

test('Tube Amp Pro 2x oversampled simulation adds measurable harmonic coloration without hard clipping', () => {
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state = applyTubeModePreset(state, 'rich');
  state.limiterEnabled = false;
  const sig = generateTestSignalBuffer('sine', 48000, 0.25, 1000, -6);
  const proc = processStereoBlockOffline(sig.left, sig.right, 48000, state);
  const analysis = analyzeStereoBuffers(proc.left, proc.right, 48000);
  assert.ok(analysis.thdPercent > 0.5 && analysis.thdPercent < 45, `Unexpected THD: ${analysis.thdPercent}%`);
  assert.ok(analysis.peakDb <= 0.1, `Expected peak bounded, got ${analysis.peakDb}`);
});

test('Protective true-peak limiter caps +18 dB overload safely at ceiling', () => {
  const state = createDefaultDspState();
  state.inputGainDb = 18;
  state.outputGainDb = 6;
  state.limiterEnabled = true;
  state.limiterCeilingDb = -0.5;
  const sig = generateTestSignalBuffer('sine', 48000, 0.15, 440, -3);
  const proc = processStereoBlockOffline(sig.left, sig.right, 48000, state);
  const maxPeak = proc.left.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const expectedCeil = Math.pow(10, -0.5 / 20) + 1e-4;
  assert.ok(maxPeak <= expectedCeil, `Limiter exceeded ceiling: ${maxPeak} > ${expectedCeil}`);
});

test('Radix-2 FFT detects exact bin frequency and WAV parser + A/B comparator compute accurate deltas', () => {
  const sr = 48000;
  const sine = generateTestSignalBuffer('sine', sr, 0.5, 1000, -12);
  const mag = radix2FftMagnitude(sine.left.subarray(4096, 6144), 2048);
  let peakBin = 0;
  for (let i = 1; i < mag.length; i++) {
    if (mag[i] > mag[peakBin]) peakBin = i;
  }
  const detectedHz = (peakBin * sr) / 2048;
  assert.ok(Math.abs(detectedHz - 1000) < 30, `FFT detected ${detectedHz} Hz`);

  const boostState = applyDspProfile(createDefaultDspState(), 'bass_boost');
  const comp = compareReferenceVsDsp(sine.left, sine.right, sr, boostState);
  assert.ok(comp.spectralSimilarityPct > 0 && comp.spectralSimilarityPct <= 100);
  assert.ok(Number.isFinite(comp.rmsDeltaDb));

  // Build valid PCM16 WAV buffer in memory and parse back
  const frames = 2048;
  const wav = new ArrayBuffer(44 + frames * 4);
  const v = new DataView(wav);
  const writeTag = (off: number, s: string) => {
    for (let i = 0; i < 4; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeTag(0, 'RIFF');
  v.setUint32(4, 36 + frames * 4, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 48000 * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  writeTag(36, 'data');
  v.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 48000) * 16000);
    v.setInt16(44 + i * 4, sample, true);
    v.setInt16(44 + i * 4 + 2, sample, true);
  }
  const parsed = parseWavFile(wav);
  assert.ok(parsed !== null);
  assert.equal(parsed.sampleRate, 48000);
  assert.equal(parsed.left.length, frames);
});

test('Pipeline reorder and SoundAlive bi-directional sync preserve state invariants', () => {
  const state = createDefaultDspState();
  const reordered = reorderDspModule(state.moduleOrder, 0, 3);
  assert.equal(reordered.length, 8);
  assert.equal(reordered[3], 'eq');

  const syncedDsp = dspStateFromSoundAlive(DEFAULT_SOUND_ALIVE_PROFILE);
  const roundTrip = syncSoundAliveFromDspState(syncedDsp, DEFAULT_SOUND_ALIVE_PROFILE);
  assert.deepEqual(roundTrip.eqGains, DEFAULT_SOUND_ALIVE_PROFILE.eqGains);
  assert.equal(roundTrip.smartLimiter, true);
});
