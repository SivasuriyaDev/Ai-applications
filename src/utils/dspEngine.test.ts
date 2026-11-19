import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeByteFftToFourBands,
  analyzeLinearSpectrumToFourBands,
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
  computeAdaptiveSpectralAdjustments,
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

test('Per-song adaptive spectral analyzer adapts bass, mud, vocal, and air uniquely per track', () => {
  const sr = 48000;
  // Thin / bright song (strong 2.5kHz & 8kHz, weak 65Hz bass)
  const thinLen = 4096;
  const thinMono = new Float32Array(thinLen);
  const heavyMono = new Float32Array(thinLen);
  for (let i = 0; i < thinLen; i++) {
    const t = i / sr;
    thinMono[i] =
      0.04 * Math.sin(2 * Math.PI * 65 * t) +
      0.32 * Math.sin(2 * Math.PI * 2400 * t) +
      0.24 * Math.sin(2 * Math.PI * 9000 * t);
    heavyMono[i] =
      0.48 * Math.sin(2 * Math.PI * 65 * t) +
      0.08 * Math.sin(2 * Math.PI * 2400 * t) +
      0.05 * Math.sin(2 * Math.PI * 9000 * t);
  }
  const thinBands = analyzeLinearSpectrumToFourBands(radix2FftMagnitude(thinMono, 4096), sr);
  const heavyBands = analyzeLinearSpectrumToFourBands(radix2FftMagnitude(heavyMono, 4096), sr);

  const thinAdj = computeAdaptiveSpectralAdjustments(thinBands, 80);
  const heavyAdj = computeAdaptiveSpectralAdjustments(heavyBands, 80);

  assert.ok(thinAdj.bassDb > 1.5, `Expected thin song to boost bass, got ${thinAdj.bassDb}`);
  assert.ok(heavyAdj.bassDb < 0, `Expected bass-heavy song to tame bass, got ${heavyAdj.bassDb}`);
  assert.ok(heavyAdj.vocalDb > thinAdj.vocalDb, 'Expected bass-heavy song to lift vocals more than thin song');

  // Byte FFT silence guard stays neutral at 0 dB
  const silentBytes = new Uint8Array(512);
  const silentBands = analyzeByteFftToFourBands(silentBytes, sr);
  const silentAdj = computeAdaptiveSpectralAdjustments(silentBands, 100);
  assert.equal(silentAdj.bassDb, 0);
  assert.equal(silentAdj.mudDb, 0);
});

test('Free Bass Dynamics (125Hz sidechain HPF) lets 55Hz sub-bass breathe while compressing 1kHz', () => {
  const sr = 48000;
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.compressorEnabled = true;
  state.compThresholdDb = -16;
  state.compRatio = 4.0;
  state.compAttackMs = 5;
  state.compReleaseMs = 80;
  state.compMakeupDb = 0;
  state.limiterEnabled = false;

  const subTone = generateTestSignalBuffer('sine', sr, 0.35, 55, -6);
  const midTone = generateTestSignalBuffer('sine', sr, 0.35, 1000, -6);

  const subProc = processStereoBlockOffline(subTone.left, subTone.right, sr, state);
  const midProc = processStereoBlockOffline(midTone.left, midTone.right, sr, state);

  assert.ok(subProc.gainReductionDb < 0.8, `Expected 55Hz sub-bass GR near 0dB, got ${subProc.gainReductionDb}dB`);
  assert.ok(midProc.gainReductionDb > 3.5, `Expected 1kHz GR > 3.5dB, got ${midProc.gainReductionDb}dB`);
});

test('Spatial surround 110Hz elliptical mono-sub crossover keeps 60Hz sub-bass 100% phase-coherent', () => {
  const sr = 48000;
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.spatialEnabled = true;
  state.spatialWidth = 100;
  state.spatialCrossfeed = 0;
  state.spatialBlend = 100;
  state.limiterEnabled = false;

  const len = Math.round(sr * 0.4);
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // Deliberately panned 60Hz sub-bass (stronger in L than R)
    left[i] = 0.5 * Math.sin(2 * Math.PI * 60 * t);
    right[i] = 0.2 * Math.sin(2 * Math.PI * 60 * t);
  }
  const proc = processStereoBlockOffline(left, right, sr, state);
  const steadyStart = Math.round(sr * 0.12);
  const analysis = analyzeStereoBuffers(
    proc.left.subarray(steadyStart),
    proc.right.subarray(steadyStart),
    sr
  );
  assert.ok(
    analysis.stereoCorrelation > 0.98,
    `Expected 60Hz sub-bass to remain mono-coherent (>0.98), got ${analysis.stereoCorrelation}`
  );
});

test('Theater Sub-LFE separation lifts 55Hz sub-bass while carving 205Hz air-gap and keeping sub mono-coherent', () => {
  const sr = 48000;
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.spatialEnabled = true;
  state.spatialWidth = 50;
  state.spatialCrossfeed = 0;
  state.spatialBlend = 100;
  state.theaterSubSeparation = 100;
  state.instrumentClarity = 0;
  state.limiterEnabled = false;

  const measureGainDb = (freqHz: number) => {
    const tone = generateTestSignalBuffer('sine', sr, 0.4, freqHz, -14);
    const proc = processStereoBlockOffline(tone.left, tone.right, sr, state);
    const start = Math.round(sr * 0.14);
    let inE = 0;
    let outE = 0;
    for (let i = start; i < tone.left.length; i++) {
      inE += tone.left[i] * tone.left[i];
      outE += proc.left[i] * proc.left[i];
    }
    return 10 * Math.log10((outE + 1e-12) / (inE + 1e-12));
  };

  const sub55Db = measureGainDb(55);
  const gap205Db = measureGainDb(205);
  assert.ok(sub55Db > 1.8, `Expected 55Hz Theater LFE lift > +1.8 dB, got ${sub55Db.toFixed(2)} dB`);
  assert.ok(gap205Db < -1.5, `Expected 205Hz separation dip < -1.5 dB, got ${gap205Db.toFixed(2)} dB`);

  // Panned 60Hz must remain mono-coherent (> 0.98)
  const len = Math.round(sr * 0.4);
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    left[i] = 0.45 * Math.sin(2 * Math.PI * 60 * t);
    right[i] = 0.15 * Math.sin(2 * Math.PI * 60 * t);
  }
  const proc = processStereoBlockOffline(left, right, sr, state);
  const analysis = analyzeStereoBuffers(
    proc.left.subarray(Math.round(sr * 0.14)),
    proc.right.subarray(Math.round(sr * 0.14)),
    sr
  );
  assert.ok(
    analysis.stereoCorrelation > 0.98,
    `Expected 60Hz Theater Sub mono-coherent (>0.98), got ${analysis.stereoCorrelation}`
  );
});

test('Instrument Clarity boosts stereo Side instruments at 4kHz over center Mid without clouding vocals', () => {
  const sr = 48000;
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.spatialEnabled = true;
  state.spatialWidth = 50;
  state.spatialCrossfeed = 0;
  state.spatialBlend = 100;
  state.theaterSubSeparation = 0;
  state.instrumentClarity = 100;
  state.limiterEnabled = false;

  const len = Math.round(sr * 0.35);
  const start = Math.round(sr * 0.12);
  const midL = new Float32Array(len);
  const midR = new Float32Array(len);
  const sideL = new Float32Array(len);
  const sideR = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const s = 0.22 * Math.sin((2 * Math.PI * 4000 * i) / sr);
    midL[i] = s;
    midR[i] = s;
    sideL[i] = s;
    sideR[i] = -s;
  }

  const procMid = processStereoBlockOffline(midL, midR, sr, state);
  const procSide = processStereoBlockOffline(sideL, sideR, sr, state);

  const calcDb = (inBuf: Float32Array, outBuf: Float32Array) => {
    let inE = 0;
    let outE = 0;
    for (let i = start; i < len; i++) {
      inE += inBuf[i] * inBuf[i];
      outE += outBuf[i] * outBuf[i];
    }
    return 10 * Math.log10((outE + 1e-12) / (inE + 1e-12));
  };

  const midDb = calcDb(midL, procMid.left);
  const sideDb = calcDb(sideL, procSide.left);
  assert.ok(
    sideDb > midDb + 2.5,
    `Expected Side 4kHz lift (${sideDb.toFixed(2)} dB) > Mid 4kHz (${midDb.toFixed(2)} dB) + 2.5 dB`
  );
});

test('Bone-Dry Sub Reverb (185Hz HPF) keeps 55Hz sub-bass tight while blooming 1kHz room tail', () => {
  const sr = 48000;
  let state = applyDspProfile(createDefaultDspState(), 'normal');
  state.reverbEnabled = true;
  state.reverbMix = 90;
  state.reverbRoomSize = 75;
  state.reverbDamping = 30;
  state.limiterEnabled = false;

  const measureTailRms = (freqHz: number) => {
    const total = Math.round(sr * 0.65);
    const burstEnd = Math.round(sr * 0.14);
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    for (let i = 0; i < burstEnd; i++) {
      const env = i < 400 ? i / 400 : i > burstEnd - 400 ? (burstEnd - i) / 400 : 1;
      const s = 0.45 * env * Math.sin((2 * Math.PI * freqHz * i) / sr);
      left[i] = s;
      right[i] = s;
    }
    const proc = processStereoBlockOffline(left, right, sr, state);
    const tailStart = Math.round(sr * 0.24);
    let e = 0;
    for (let i = tailStart; i < total; i++) {
      e += proc.left[i] * proc.left[i] + proc.right[i] * proc.right[i];
    }
    return Math.sqrt(e / (2 * (total - tailStart)));
  };

  const subTail = measureTailRms(55);
  const midTail = measureTailRms(1000);
  assert.ok(
    midTail > subTail * 4.0,
    `Expected 1kHz reverb tail (${midTail.toFixed(5)}) > 4x 55Hz sub tail (${subTail.toFixed(5)})`
  );
});

test('SoundAlive+ default preset delivers effortless free-headroom clarity with zero ear-fatigue pushing', () => {
  const sr = 48000;
  const state = createDefaultDspState();
  state.adaptiveSoundEnabled = false;

  const measureGainDb = (freqHz: number) => {
    const tone = generateTestSignalBuffer('sine', sr, 0.4, freqHz, -16);
    const proc = processStereoBlockOffline(tone.left, tone.right, sr, state);
    const start = Math.round(sr * 0.14);
    let inE = 0;
    let outE = 0;
    for (let i = start; i < tone.left.length; i++) {
      inE += tone.left[i] * tone.left[i];
      outE += proc.left[i] * proc.left[i];
    }
    return {
      db: 10 * Math.log10((outE + 1e-12) / (inE + 1e-12)),
      grDb: proc.gainReductionDb,
    };
  };

  const g55 = measureGainDb(55);
  const g205 = measureGainDb(205);
  const g1000 = measureGainDb(1000);
  const g2300 = measureGainDb(2300);
  const g12000 = measureGainDb(12000);

  assert.equal(state.compressorEnabled, false);
  assert.ok(g205.db < -1.0 && g205.db > -4.2, `Expected subtractive 205Hz boxiness clearing (-4.2..-1.0 dB), got ${g205.db.toFixed(2)} dB`);
  assert.ok(g1000.db > -0.5 && g1000.db < 2.0, `Expected honest unpushed 1kHz vocal (-0.5..2.0 dB), got ${g1000.db.toFixed(2)} dB`);
  assert.ok(g2300.db > 0.3 && g2300.db < 3.5, `Expected silky zero-fatigue 2.3kHz presence (0.3..3.5 dB), got ${g2300.db.toFixed(2)} dB`);
  assert.ok(g12000.db > 1.0 && g12000.db < 4.5, `Expected silky zero-fatigue 12kHz air (1.0..4.5 dB), got ${g12000.db.toFixed(2)} dB`);
  assert.ok(g55.db > 1.4 && g55.db < 6.0, `Expected clean detached 55Hz sub (1.4..6.0 dB), got ${g55.db.toFixed(2)} dB`);
  assert.ok(g1000.grDb < 0.05 && g2300.grDb < 0.05, `Expected 0 dB dynamic squashing on effortless music playback`);
});


