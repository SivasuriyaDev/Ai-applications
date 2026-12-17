import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  AudioWaveform,
  Ear,
  FileAudio,
  Headphones,
  Layers,
  Play,
  Power,
  Radio,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Upload,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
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
  createDefaultDspState,
  createTubeModeCurve,
  DSP_MODULE_LABELS,
  DSP_SOUND_PROFILES,
  generateTestSignalBuffer,
  parseWavFile,
  processStereoBlockOffline,
  REVERB_PRESET_DEFAULTS,
  reorderDspModule,
  SPATIAL_MODE_DEFAULTS,
  TUBE_MODE_DEFAULTS,
  type BassMode,
  type CompressorMode,
  type DspAnalysisSnapshot,
  type DspEngineState,
  type EqBandShape,
  type ReverbPresetId,
  type SpatialMode,
  type TenBandShapeTuple,
  type TenBandTuple,
  type TestSignalType,
  type TubeMode,
  type WavComparisonResult,
} from '../../utils/dspEngine';
import { EQ_BANDS } from '../../utils/playerState';
import { DspSpectrumCanvas } from './DspSpectrumCanvas';

type StudioTabId =
  | 'presets'
  | 'eq'
  | 'bass'
  | 'tube'
  | 'spatial'
  | 'reverb'
  | 'hearing'
  | 'dynamics'
  | 'pipeline'
  | 'signals';

const STUDIO_TABS: { id: StudioTabId; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'presets', label: 'Presets (14)', icon: Sparkles },
  { id: 'eq', label: '10-Band EQ', icon: Sliders },
  { id: 'bass', label: 'Bass Engine', icon: Waves },
  { id: 'tube', label: 'Tube Amp', icon: Radio },
  { id: 'spatial', label: 'Spatial Stage', icon: Headphones },
  { id: 'reverb', label: 'Concert Hall', icon: AudioWaveform },
  { id: 'hearing', label: 'Hearing L/R', icon: Ear },
  { id: 'dynamics', label: 'Dynamics', icon: Activity },
  { id: 'pipeline', label: 'Pipeline', icon: Layers },
  { id: 'signals', label: 'Signals & A/B', icon: FileAudio },
];

interface AudioStudioModalProps {
  isOpen: boolean;
  dspState: DspEngineState;
  activePlaybackAnalyser?: AnalyserNode | null;
  onChangeDspState: (updater: (prev: DspEngineState) => DspEngineState) => void;
  onClose: () => void;
}

export function AudioStudioModal({
  isOpen,
  dspState,
  activePlaybackAnalyser,
  onChangeDspState,
  onClose,
}: AudioStudioModalProps) {
  const [activeTab, setActiveTab] = useState<StudioTabId>('presets');
  const [selectedSignal, setSelectedSignal] = useState<TestSignalType>('sweep');
  const [signalFreqHz, setSignalFreqHz] = useState<number>(1000);
  const [signalPassThroughDsp, setSignalPassThroughDsp] = useState<boolean>(true);
  const [isPlayingTestAudio, setIsPlayingTestAudio] = useState<boolean>(false);
  const [activeAuditionLabel, setActiveAuditionLabel] = useState<string | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<DspAnalysisSnapshot | null>(null);

  // Reference WAV A/B Comparison state
  const wavInputRef = useRef<HTMLInputElement | null>(null);
  const [refFileName, setRefFileName] = useState<string>('Synthetic Multi-Tone Reference');
  const [refAudio, setRefAudio] = useState<{
    sampleRate: number;
    left: Float32Array;
    right: Float32Array;
  } | null>(null);
  const [comparison, setComparison] = useState<WavComparisonResult | null>(null);
  const [wavError, setWavError] = useState<string | null>(null);
  const [abMode, setAbMode] = useState<'processed' | 'dry'>('processed');

  // Dedicated internal Web Audio context for test tones & WAV A/B audition
  const testCtxRef = useRef<AudioContext | null>(null);
  const testSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const [testAnalyser, setTestAnalyser] = useState<AnalyserNode | null>(null);

  const stopTestPlayback = () => {
    try {
      testSourceRef.current?.stop();
    } catch {
      // Ignore already-stopped source
    }
    testSourceRef.current?.disconnect();
    testSourceRef.current = null;
    setIsPlayingTestAudio(false);
    setActiveAuditionLabel(null);
  };

  useEffect(() => {
    if (!isOpen) {
      stopTestPlayback();
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      stopTestPlayback();
      testCtxRef.current?.close().catch(() => {});
      testCtxRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const playStereoBuffers = async (
    left: Float32Array,
    right: Float32Array,
    sampleRate: number,
    label: string
  ) => {
    stopTestPlayback();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let ctx = testCtxRef.current;
    if (!ctx) {
      ctx = new AudioCtx();
      testCtxRef.current = ctx;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const buf = ctx.createBuffer(2, left.length, sampleRate);
    buf.getChannelData(0).set(left);
    buf.getChannelData(1).set(right);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    setTestAnalyser(analyser);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    analyser.connect(ctx.destination);
    src.onended = () => {
      setIsPlayingTestAudio(false);
      setActiveAuditionLabel(null);
    };
    testSourceRef.current = src;
    setIsPlayingTestAudio(true);
    setActiveAuditionLabel(label);
    src.start();
  };

  const handleTriggerTestSignal = async (
    type: TestSignalType,
    freq = signalFreqHz,
    passThrough = signalPassThroughDsp
  ) => {
    const sr = 48000;
    const raw = generateTestSignalBuffer(type, sr, 1.8, freq, -14);
    const rendered = passThrough ? processStereoBlockOffline(raw.left, raw.right, sr, dspState) : { ...raw, gainReductionDb: 0 };
    const snap = analyzeStereoBuffers(rendered.left, rendered.right, sr, rendered.gainReductionDb);
    setLiveSnapshot(snap);
    await playStereoBuffers(
      rendered.left,
      rendered.right,
      sr,
      `${type.replace(/_/g, ' ')} @ ${freq}Hz (${passThrough ? 'DSP ON' : 'Dry'})`
    );
  };

  const buildSyntheticReferenceClip = () => {
    const sr = 48000;
    const len = sr * 2;
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    const freqs = [70, 445, 586, 1243, 2671, 5113, 8389, 12107];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let sumL = 0;
      let sumR = 0;
      freqs.forEach((f, idx) => {
        const w = 0.085 / (1 + idx * 0.14);
        sumL += Math.sin(2 * Math.PI * f * t + idx * 0.3) * w;
        sumR += Math.sin(2 * Math.PI * f * t + idx * 0.55) * w;
      });
      // Add transient kick pulse every 0.5s
      const beatPhase = t % 0.5;
      const pulse = beatPhase < 0.06 ? Math.sin(2 * Math.PI * 62 * beatPhase) * Math.exp(-beatPhase * 42) * 0.25 : 0;
      left[i] = Math.max(-0.95, Math.min(0.95, sumL + pulse));
      right[i] = Math.max(-0.95, Math.min(0.95, sumR + pulse));
    }
    setRefFileName('Synthetic Full-Band Program (48kHz)');
    setRefAudio({ sampleRate: sr, left, right });
    const comp = compareReferenceVsDsp(left, right, sr, dspState);
    setComparison(comp);
    setLiveSnapshot(comp.processed);
  };

  const handleWavFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setWavError(null);
    const buf = await file.arrayBuffer();
    const parsed = parseWavFile(buf);
    if (!parsed) {
      setWavError('Unsupported or invalid WAV file. Please select an uncompressed PCM WAV file.');
      return;
    }
    setRefFileName(file.name);
    setRefAudio({ sampleRate: parsed.sampleRate, left: parsed.left, right: parsed.right });
    const comp = compareReferenceVsDsp(parsed.left, parsed.right, parsed.sampleRate, dspState);
    setComparison(comp);
    setLiveSnapshot(comp.processed);
  };

  useEffect(() => {
    if (!refAudio || activeTab !== 'signals') return;
    const timer = window.setTimeout(() => {
      const comp = compareReferenceVsDsp(refAudio.left, refAudio.right, refAudio.sampleRate, dspState);
      setComparison(comp);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [dspState, refAudio, activeTab]);

  // Precompute Tube curve SVG path
  const tubeCurvePath = useMemo(() => {
    const curve = createTubeModeCurve(
      dspState.tubeMode,
      dspState.tubeEnabled ? dspState.tubeDrive : 0,
      dspState.tubeBias,
      dspState.tubeOddEvenMix,
      64
    );
    return Array.from(curve)
      .map((yVal, idx) => {
        const x = (idx / (curve.length - 1)) * 180;
        const y = 45 - yVal * 38;
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [dspState.tubeMode, dspState.tubeEnabled, dspState.tubeDrive, dspState.tubeBias, dspState.tubeOddEvenMix]);

  if (!isOpen) return null;

  const preferredAnalyser = isPlayingTestAudio ? testAnalyser : activePlaybackAnalyser ?? testAnalyser;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Audio DSP Studio"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-0 backdrop-blur-md sm:p-4"
      onClick={onClose}
    >
      <div
        className="mx-sheet-enter flex h-full w-full max-w-5xl flex-col overflow-hidden border border-white/[0.09] bg-[#0B0D13] shadow-2xl sm:max-h-[92vh] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Studio Hardware Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#050608]/90 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-base font-bold text-white sm:text-lg">
                Audio DSP Studio
              </h2>
              <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                Web Audio + C++17 NDK Parity
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Independent SoundAlive-inspired mastering chain, tube saturation, binaural stage, concert hall &amp; L/R hearing calibration
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Output Target */}
            <div className="flex items-center rounded-full border border-white/[0.08] bg-[#0B0D13] p-0.5" role="group" aria-label="Acoustic output target">
              {(['auto', 'headphones', 'speakers'] as const).map((target) => (
                <button
                  key={target}
                  type="button"
                  onClick={() => onChangeDspState((prev) => ({ ...prev, outputTarget: target }))}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    dspState.outputTarget === target
                      ? 'bg-cyan-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {target}
                </button>
              ))}
            </div>

            {/* Master Bypass */}
            <button
              type="button"
              role="switch"
              aria-checked={!dspState.masterBypass}
              onClick={() => onChangeDspState((prev) => ({ ...prev, masterBypass: !prev.masterBypass }))}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                dspState.masterBypass
                  ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                  : 'border-emerald-400/45 bg-emerald-500/18 text-emerald-300'
              }`}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              {dspState.masterBypass ? 'BYPASSED' : 'DSP ACTIVE'}
            </button>

            <button
              type="button"
              onClick={() => onChangeDspState(() => createDefaultDspState())}
              aria-label="Reset DSP engine to default SoundAlive+ settings"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.05] px-3 text-xs font-medium text-slate-200 hover:bg-white/[0.1] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Audio DSP Studio"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.05] text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3 sm:p-4">
          {/* Live FFT + Frequency Response Canvas */}
          <DspSpectrumCanvas
            dspState={dspState}
            analyserNode={preferredAnalyser}
            liveSnapshot={liveSnapshot}
          />

          {/* Input / Output Gain Staging Strip */}
          <div className="grid gap-3 rounded-2xl border border-white/[0.08] bg-[#050608] px-3.5 py-2.5 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between text-xs text-slate-300">
                <label htmlFor="dsp-input-gain">Input Drive Trim</label>
                <span className="font-mono text-amber-300 tabular-nums">
                  {dspState.inputGainDb >= 0 ? `+${dspState.inputGainDb.toFixed(1)}` : dspState.inputGainDb.toFixed(1)} dB
                </span>
              </div>
              <input
                id="dsp-input-gain"
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={dspState.inputGainDb}
                onChange={(e) =>
                  onChangeDspState((prev) => ({ ...prev, inputGainDb: Number(e.target.value) }))
                }
                className="mt-1.5 w-full accent-amber-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-slate-300">
                <label htmlFor="dsp-output-gain">Master Output Trim</label>
                <span className="font-mono text-cyan-300 tabular-nums">
                  {dspState.outputGainDb >= 0 ? `+${dspState.outputGainDb.toFixed(1)}` : dspState.outputGainDb.toFixed(1)} dB
                </span>
              </div>
              <input
                id="dsp-output-gain"
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={dspState.outputGainDb}
                onChange={(e) =>
                  onChangeDspState((prev) => ({ ...prev, outputGainDb: Number(e.target.value) }))
                }
                className="mt-1.5 w-full accent-cyan-400"
              />
            </div>
          </div>

          {/* Per-Song Adaptive + Theater Sub & Instrument Separation Strip */}
          <div className="space-y-3 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.06] px-3.5 py-3">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-white">
                    Per-Song Adaptive &amp; Theater Separation
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    {dspState.adaptiveSoundEnabled ? 'Auto-Adapting' : 'Static'}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  Detaches &lt;100Hz LFE subwoofer underneath instruments, carves 205Hz air-gap, and lifts stereo Side instrument sparkle per track.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={dspState.adaptiveSoundEnabled}
                aria-label="Toggle Per-Song Adaptive Frequency EQ"
                onClick={() =>
                  onChangeDspState((prev) => ({
                    ...prev,
                    adaptiveSoundEnabled: !prev.adaptiveSoundEnabled,
                  }))
                }
                className={`inline-flex h-8 items-center self-start rounded-lg border px-3 font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors sm:self-center ${
                  dspState.adaptiveSoundEnabled
                    ? 'border-emerald-400/50 bg-emerald-400 text-slate-950'
                    : 'border-white/15 bg-white/[0.06] text-slate-300 hover:text-white'
                }`}
              >
                {dspState.adaptiveSoundEnabled ? 'ADAPTIVE ON' : 'ADAPTIVE OFF'}
              </button>
            </div>

            <div className="grid gap-3 border-t border-white/10 pt-2.5 sm:grid-cols-3">
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <label htmlFor="dsp-adaptive-strength">Adaptive Strength</label>
                  <span className="font-mono text-emerald-300 tabular-nums">
                    {Math.round(dspState.adaptiveSoundStrength)}%
                  </span>
                </div>
                <input
                  id="dsp-adaptive-strength"
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  disabled={!dspState.adaptiveSoundEnabled}
                  value={dspState.adaptiveSoundStrength}
                  onChange={(e) =>
                    onChangeDspState((prev) => ({
                      ...prev,
                      adaptiveSoundStrength: Number(e.target.value),
                    }))
                  }
                  className="mt-1 w-full accent-emerald-400 disabled:opacity-40"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <label htmlFor="dsp-theater-sub">Theater Sub Isolation</label>
                  <span className="font-mono text-amber-300 tabular-nums">
                    {Math.round(dspState.theaterSubSeparation ?? 78)}%
                  </span>
                </div>
                <input
                  id="dsp-theater-sub"
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  value={dspState.theaterSubSeparation ?? 78}
                  onChange={(e) =>
                    onChangeDspState((prev) => ({
                      ...prev,
                      theaterSubSeparation: Number(e.target.value),
                    }))
                  }
                  className="mt-1 w-full accent-amber-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <label htmlFor="dsp-instrument-clarity">Instrument Clarity</label>
                  <span className="font-mono text-cyan-300 tabular-nums">
                    {Math.round(dspState.instrumentClarity ?? 72)}%
                  </span>
                </div>
                <input
                  id="dsp-instrument-clarity"
                  type="range"
                  min={0}
                  max={100}
                  step={2}
                  value={dspState.instrumentClarity ?? 72}
                  onChange={(e) =>
                    onChangeDspState((prev) => ({
                      ...prev,
                      instrumentClarity: Number(e.target.value),
                    }))
                  }
                  className="mt-1 w-full accent-cyan-400"
                />
              </div>
            </div>
          </div>

          {/* 10-Module Horizontal Tab Navigation */}
          <div
            role="tablist"
            aria-label="DSP Module Sections"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible"
          >
            {STUDIO_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'border-amber-400/70 bg-amber-400 text-slate-950'
                      : 'border-white/10 bg-[#11141D] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: 14 Sound Presets */}
          {activeTab === 'presets' && (
            <section className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {DSP_SOUND_PROFILES.map((preset) => {
                const selected = dspState.profileId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applyDspProfile(prev, preset.id))}
                    className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-amber-400/70 bg-amber-500/15'
                        : 'border-white/10 bg-[#11141D] hover:border-white/25 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className={`font-display text-sm font-bold ${selected ? 'text-amber-300' : 'text-white'}`}>
                        {preset.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {preset.tubeEnabled ? `Tube ${preset.tubeDrive}%` : 'Clean'}
                        {preset.reverbEnabled ? ` · ${preset.reverbPreset}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">{preset.subtitle}</p>
                    <div className="mt-2.5 flex w-full items-end gap-1 h-5">
                      {preset.eqGains.map((g, i) => (
                        <div
                          key={EQ_BANDS[i]}
                          className={`flex-1 rounded-sm ${g >= 0 ? 'bg-cyan-400/75' : 'bg-rose-400/65'}`}
                          style={{ height: `${Math.max(15, Math.min(100, ((g + 12) / 24) * 100))}%` }}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </section>
          )}

          {/* TAB 2: 10-Band Parametric / Graphic EQ */}
          {activeTab === 'eq' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    10-Band RBJ Parametric &amp; Graphic Equalizer
                  </h3>
                  <p className="text-xs text-slate-400">
                    ±12 dB gain, per-band Q bandwidth, filter shape, plus rumble HPF &amp; ultrasonic LPF
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDspState((prev) => ({
                        ...prev,
                        eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                        profileId: 'custom',
                      }))
                    }
                    className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                  >
                    Flat 0dB
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dspState.eqEnabled}
                    onClick={() => onChangeDspState((prev) => ({ ...prev, eqEnabled: !prev.eqEnabled }))}
                    className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                      dspState.eqEnabled ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {dspState.eqEnabled ? 'EQ ON' : 'EQ OFF'}
                  </button>
                </div>
              </div>

              {/* 10 Band Columns */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 lg:grid-cols-10">
                {EQ_BANDS.map((band, idx) => (
                  <div
                    key={band}
                    className="flex flex-col items-center gap-2 rounded-xl border border-white/10 bg-[#080A10] p-2.5"
                  >
                    <span className="font-mono text-xs font-bold text-amber-300 tabular-nums">
                      {dspState.eqGains[idx] >= 0 ? `+${dspState.eqGains[idx].toFixed(1)}` : dspState.eqGains[idx].toFixed(1)}
                    </span>
                    <input
                      type="range"
                      aria-label={`${band} EQ gain`}
                      min={-12}
                      max={12}
                      step={0.5}
                      value={dspState.eqGains[idx]}
                      onChange={(e) => {
                        const nextGains = [...dspState.eqGains] as TenBandTuple;
                        nextGains[idx] = Number(e.target.value);
                        onChangeDspState((prev) => ({ ...prev, profileId: 'custom', eqGains: nextGains }));
                      }}
                      className="h-24 w-5 accent-amber-400 [writing-mode:vertical-lr] [direction:rtl]"
                    />
                    <span className="font-mono text-[11px] font-semibold text-white">{band}</span>
                    <label className="w-full text-center font-mono text-[10px] text-slate-400 tabular-nums">
                      Q {dspState.eqQ[idx].toFixed(2)}
                      <input
                        type="range"
                        aria-label={`${band} Q factor`}
                        min={0.4}
                        max={4.0}
                        step={0.05}
                        value={dspState.eqQ[idx]}
                        onChange={(e) => {
                          const nextQ = [...dspState.eqQ] as TenBandTuple;
                          nextQ[idx] = Number(e.target.value);
                          onChangeDspState((prev) => ({ ...prev, eqQ: nextQ }));
                        }}
                        className="mt-1 w-full accent-cyan-400"
                      />
                    </label>
                    <select
                      aria-label={`${band} filter shape`}
                      value={dspState.eqShapes[idx]}
                      onChange={(e) => {
                        const nextShapes = [...dspState.eqShapes] as TenBandShapeTuple;
                        nextShapes[idx] = e.target.value as EqBandShape;
                        onChangeDspState((prev) => ({ ...prev, eqShapes: nextShapes }));
                      }}
                      className="w-full rounded-md border border-white/10 bg-[#11141D] px-1 py-1 font-mono text-[10px] text-slate-200 focus:outline-none"
                    >
                      <option value="peaking">Peak</option>
                      <option value="lowshelf">LowSh</option>
                      <option value="highshelf">HiSh</option>
                    </select>
                  </div>
                ))}
              </div>

              {/* HPF & LPF Protection Filters */}
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      Sub-Rumble High-Pass ({dspState.eqHpfHz} Hz)
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeDspState((prev) => ({ ...prev, eqHpfEnabled: !prev.eqHpfEnabled }))}
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold cursor-pointer ${
                        dspState.eqHpfEnabled ? 'bg-cyan-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {dspState.eqHpfEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <input
                    type="range"
                    aria-label="High-pass cutoff frequency"
                    min={18}
                    max={120}
                    step={2}
                    value={dspState.eqHpfHz}
                    onChange={(e) => onChangeDspState((prev) => ({ ...prev, eqHpfHz: Number(e.target.value) }))}
                    className="mt-2 w-full accent-cyan-400"
                  />
                </div>

                <div className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      Ultrasonic Low-Pass ({(dspState.eqLpfHz / 1000).toFixed(1)} kHz)
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangeDspState((prev) => ({ ...prev, eqLpfEnabled: !prev.eqLpfEnabled }))}
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold cursor-pointer ${
                        dspState.eqLpfEnabled ? 'bg-cyan-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {dspState.eqLpfEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <input
                    type="range"
                    aria-label="Low-pass cutoff frequency"
                    min={6000}
                    max={20000}
                    step={250}
                    value={dspState.eqLpfHz}
                    onChange={(e) => onChangeDspState((prev) => ({ ...prev, eqLpfHz: Number(e.target.value) }))}
                    className="mt-2 w-full accent-cyan-400"
                  />
                </div>
              </div>
            </section>
          )}

          {/* TAB 3: Bass Enhancement (5 Modes) */}
          {activeTab === 'bass' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Bass Enhancement &amp; Harmonic Exciter
                  </h3>
                  <p className="text-xs text-slate-400">
                    Sub-bass shelf, punch contour, odd/even bass saturation &amp; excursion guard
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dspState.bassEnabled}
                  onClick={() => onChangeDspState((prev) => ({ ...prev, bassEnabled: !prev.bassEnabled }))}
                  className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                    dspState.bassEnabled ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {dspState.bassEnabled ? 'BASS ON' : 'BASS OFF'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {(Object.keys(BASS_MODE_DEFAULTS) as BassMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applyBassModePreset(prev, m))}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      dspState.bassMode === m && dspState.bassEnabled
                        ? 'border-amber-400 bg-amber-400 text-slate-950'
                        : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {BASS_MODE_DEFAULTS[m].label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Bass Intensity', val: `${dspState.bassIntensity}%`, min: 0, max: 100, cur: dspState.bassIntensity, key: 'bassIntensity' as const },
                  { label: 'Target Frequency', val: `${dspState.bassFreqHz} Hz`, min: 35, max: 140, cur: dspState.bassFreqHz, key: 'bassFreqHz' as const },
                  { label: 'Sub-Bass Shelf', val: `${dspState.bassSubLevel}%`, min: 0, max: 100, cur: dspState.bassSubLevel, key: 'bassSubLevel' as const },
                  { label: 'Harmonic Exciter', val: `${dspState.bassHarmonics}%`, min: 0, max: 100, cur: dspState.bassHarmonics, key: 'bassHarmonics' as const },
                  { label: 'Low Saturation', val: `${dspState.bassSaturation}%`, min: 0, max: 100, cur: dspState.bassSaturation, key: 'bassSaturation' as const },
                  { label: 'Wet/Dry Blend', val: `${dspState.bassBlend}%`, min: 0, max: 100, cur: dspState.bassBlend, key: 'bassBlend' as const },
                ].map((ctrl) => (
                  <div key={ctrl.key} className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{ctrl.label}</span>
                      <span className="font-mono text-amber-300 tabular-nums">{ctrl.val}</span>
                    </div>
                    <input
                      type="range"
                      aria-label={ctrl.label}
                      min={ctrl.min}
                      max={ctrl.max}
                      value={ctrl.cur}
                      onChange={(e) =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          bassEnabled: true,
                          [ctrl.key]: Number(e.target.value),
                        }))
                      }
                      className="mt-2 w-full accent-amber-400"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 4: Tube Amplifier Simulation (5 Modes + Transfer Curve) */}
          {activeTab === 'tube' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Tube Amplifier Waveshaper Simulation
                  </h3>
                  <p className="text-xs text-slate-400">
                    2x oversampled asymmetric triode transfer curve with bias &amp; even/odd harmonic control
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dspState.tubeEnabled}
                  onClick={() => onChangeDspState((prev) => ({ ...prev, tubeEnabled: !prev.tubeEnabled }))}
                  className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                    dspState.tubeEnabled ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {dspState.tubeEnabled ? 'TUBE ON' : 'TUBE OFF'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {(Object.keys(TUBE_MODE_DEFAULTS) as TubeMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applyTubeModePreset(prev, m))}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      dspState.tubeMode === m && dspState.tubeEnabled
                        ? 'border-amber-400 bg-amber-400 text-slate-950'
                        : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {TUBE_MODE_DEFAULTS[m].label}
                  </button>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
                <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#07090E] p-3">
                  <span className="mb-2 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    Transfer Curve (2x OS)
                  </span>
                  <svg viewBox="0 0 180 90" className="h-24 w-full">
                    <line x1="0" y1="45" x2="180" y2="45" stroke="rgba(255,255,255,0.12)" />
                    <line x1="90" y1="0" x2="90" y2="90" stroke="rgba(255,255,255,0.12)" />
                    <path d={tubeCurvePath} fill="none" stroke="#F59E0B" strokeWidth="2.2" />
                  </svg>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    { label: 'Tube Drive', val: `${dspState.tubeDrive}%`, min: 0, max: 100, step: 1, cur: dspState.tubeDrive, key: 'tubeDrive' as const },
                    { label: 'Triode Bias', val: dspState.tubeBias.toFixed(2), min: -0.4, max: 0.4, step: 0.02, cur: dspState.tubeBias, key: 'tubeBias' as const },
                    { label: 'Even / Odd Mix', val: `${dspState.tubeOddEvenMix}%`, min: 0, max: 100, step: 1, cur: dspState.tubeOddEvenMix, key: 'tubeOddEvenMix' as const },
                    { label: 'Harmonic Color', val: `${dspState.tubeHarmonics}%`, min: 0, max: 100, step: 1, cur: dspState.tubeHarmonics, key: 'tubeHarmonics' as const },
                    { label: 'Tube Output Trim', val: `${dspState.tubeOutputDb.toFixed(1)} dB`, min: -6, max: 6, step: 0.5, cur: dspState.tubeOutputDb, key: 'tubeOutputDb' as const },
                    { label: 'Wet/Dry Blend', val: `${dspState.tubeBlend}%`, min: 0, max: 100, step: 1, cur: dspState.tubeBlend, key: 'tubeBlend' as const },
                  ].map((ctrl) => (
                    <div key={ctrl.key} className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300">{ctrl.label}</span>
                        <span className="font-mono text-amber-300 tabular-nums">{ctrl.val}</span>
                      </div>
                      <input
                        type="range"
                        aria-label={ctrl.label}
                        min={ctrl.min}
                        max={ctrl.max}
                        step={ctrl.step}
                        value={ctrl.cur}
                        onChange={(e) =>
                          onChangeDspState((prev) => ({
                            ...prev,
                            tubeEnabled: true,
                            [ctrl.key]: Number(e.target.value),
                          }))
                        }
                        className="mt-2 w-full accent-amber-400"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* TAB 5: Spatial Surround (5 Modes) */}
          {activeTab === 'spatial' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Stereo Surround, HRTF Crossfeed &amp; Spatial Stage
                  </h3>
                  <p className="text-xs text-slate-400">
                    Mid/Side matrix, binaural headphone ITD crossfeed, speaker dipole cancellation &amp; dialogue clarity
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dspState.spatialEnabled}
                  onClick={() => onChangeDspState((prev) => ({ ...prev, spatialEnabled: !prev.spatialEnabled }))}
                  className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                    dspState.spatialEnabled ? 'bg-cyan-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {dspState.spatialEnabled ? 'SPATIAL ON' : 'SPATIAL OFF'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {(Object.keys(SPATIAL_MODE_DEFAULTS) as SpatialMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applySpatialModePreset(prev, m))}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      dspState.spatialMode === m && dspState.spatialEnabled
                        ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                        : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {SPATIAL_MODE_DEFAULTS[m].label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: 'Theater Sub Isolation', val: `${Math.round(dspState.theaterSubSeparation ?? 78)}%`, key: 'theaterSubSeparation' as const },
                  { label: 'Instrument Clarity', val: `${Math.round(dspState.instrumentClarity ?? 72)}%`, key: 'instrumentClarity' as const },
                  { label: 'Stereo Width (M/S)', val: `${dspState.spatialWidth}%`, key: 'spatialWidth' as const },
                  { label: 'Stage Depth', val: `${dspState.spatialDepth}%`, key: 'spatialDepth' as const },
                  { label: 'Binaural Crossfeed', val: `${dspState.spatialCrossfeed}%`, key: 'spatialCrossfeed' as const },
                  { label: 'Height / Air Shelf', val: `${dspState.spatialHeight}%`, key: 'spatialHeight' as const },
                  { label: 'Dialogue Focus', val: `${dspState.spatialDialog}%`, key: 'spatialDialog' as const },
                  { label: 'Stage Blend', val: `${dspState.spatialBlend}%`, key: 'spatialBlend' as const },
                ].map((ctrl) => (
                  <div key={ctrl.key} className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{ctrl.label}</span>
                      <span className="font-mono text-cyan-300 tabular-nums">{ctrl.val}</span>
                    </div>
                    <input
                      type="range"
                      aria-label={ctrl.label}
                      min={0}
                      max={100}
                      value={dspState[ctrl.key]}
                      onChange={(e) =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          spatialEnabled: true,
                          [ctrl.key]: Number(e.target.value),
                        }))
                      }
                      className="mt-2 w-full accent-cyan-400"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 6: Concert Hall Reverb (7 Presets) */}
          {activeTab === 'reverb' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Concert Hall &amp; Acoustic Room Reverb
                  </h3>
                  <p className="text-xs text-slate-400">
                    Early reflections, pre-delay gap, 1-pole damped feedback tail &amp; stereo diffusion
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dspState.reverbEnabled}
                  onClick={() => onChangeDspState((prev) => ({ ...prev, reverbEnabled: !prev.reverbEnabled }))}
                  className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                    dspState.reverbEnabled ? 'bg-emerald-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {dspState.reverbEnabled ? 'REVERB ON' : 'REVERB OFF'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {(Object.keys(REVERB_PRESET_DEFAULTS) as ReverbPresetId[]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applyReverbPreset(prev, preset))}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      dspState.reverbPreset === preset && dspState.reverbEnabled
                        ? 'border-emerald-400 bg-emerald-400 text-slate-950'
                        : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {REVERB_PRESET_DEFAULTS[preset].label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Room Size', val: `${dspState.reverbRoomSize}%`, min: 10, max: 100, step: 1, cur: dspState.reverbRoomSize, key: 'reverbRoomSize' as const },
                  { label: 'Decay Time (RT60)', val: `${dspState.reverbDecaySec.toFixed(2)}s`, min: 0.3, max: 5.5, step: 0.05, cur: dspState.reverbDecaySec, key: 'reverbDecaySec' as const },
                  { label: 'HF Damping', val: `${dspState.reverbDamping}%`, min: 0, max: 100, step: 1, cur: dspState.reverbDamping, key: 'reverbDamping' as const },
                  { label: 'Pre-Delay', val: `${dspState.reverbPreDelayMs} ms`, min: 0, max: 80, step: 1, cur: dspState.reverbPreDelayMs, key: 'reverbPreDelayMs' as const },
                  { label: 'Diffusion', val: `${dspState.reverbDiffusion}%`, min: 10, max: 100, step: 1, cur: dspState.reverbDiffusion, key: 'reverbDiffusion' as const },
                  { label: 'Wet Mix', val: `${dspState.reverbMix}%`, min: 0, max: 100, step: 1, cur: dspState.reverbMix, key: 'reverbMix' as const },
                ].map((ctrl) => (
                  <div key={ctrl.key} className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{ctrl.label}</span>
                      <span className="font-mono text-emerald-300 tabular-nums">{ctrl.val}</span>
                    </div>
                    <input
                      type="range"
                      aria-label={ctrl.label}
                      min={ctrl.min}
                      max={ctrl.max}
                      step={ctrl.step}
                      value={ctrl.cur}
                      onChange={(e) =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          reverbEnabled: true,
                          reverbPreset: 'custom',
                          [ctrl.key]: Number(e.target.value),
                        }))
                      }
                      className="mt-2 w-full accent-emerald-400"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 7: Independent Adaptive Hearing Profile (L/R) */}
          {activeTab === 'hearing' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Adaptive Hearing Profile (Independent Left / Right Ear EQ)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Independent DSP ear compensation across 10 bands (±12 dB per ear). Not proprietary Samsung Adapt Sound hardware calibration.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDspState((prev) => ({
                        ...prev,
                        hearingLeftDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                        hearingRightDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                      }))
                    }
                    className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                  >
                    Zero L/R
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dspState.hearingEnabled}
                    onClick={() => onChangeDspState((prev) => ({ ...prev, hearingEnabled: !prev.hearingEnabled }))}
                    className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                      dspState.hearingEnabled ? 'bg-cyan-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {dspState.hearingEnabled ? 'HEARING ON' : 'HEARING OFF'}
                  </button>
                </div>
              </div>

              {/* Quick Ear Calibration Tones */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#080A10] p-3">
                <span className="text-xs font-medium text-slate-200">
                  Play Ear Calibration Tone (-14 dBFS):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[125, 1000, 4000, 8000].map((hz) => (
                    <React.Fragment key={hz}>
                      <button
                        type="button"
                        onClick={() => void handleTriggerTestSignal('ear_tone_left', hz, false)}
                        className="rounded-md border border-cyan-400/35 bg-cyan-500/12 px-2 py-1 font-mono text-[11px] text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                      >
                        L {hz >= 1000 ? `${hz / 1000}k` : hz}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTriggerTestSignal('ear_tone_right', hz, false)}
                        className="rounded-md border border-emerald-400/35 bg-emerald-500/12 px-2 py-1 font-mono text-[11px] text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                      >
                        R {hz >= 1000 ? `${hz / 1000}k` : hz}
                      </button>
                    </React.Fragment>
                  ))}
                  {isPlayingTestAudio && (
                    <button
                      type="button"
                      onClick={stopTestPlayback}
                      className="rounded-md bg-rose-500 px-2.5 py-1 font-mono text-[11px] font-bold text-white cursor-pointer"
                    >
                      Stop
                    </button>
                  )}
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                {/* Left Ear */}
                <div className="rounded-xl border border-cyan-400/25 bg-[#080A10] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-cyan-300">
                    <span>Left Channel Compensation</span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          hearingEnabled: true,
                          hearingRightDb: [...prev.hearingLeftDb] as TenBandTuple,
                        }))
                      }
                      className="text-[11px] text-slate-300 underline hover:text-white cursor-pointer"
                    >
                      Copy L → R
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {EQ_BANDS.map((band, idx) => (
                      <label key={`L-${band}`} className="flex flex-col items-center gap-1 font-mono text-[10px]">
                        <span className="text-cyan-300 tabular-nums">
                          {dspState.hearingLeftDb[idx] >= 0 ? `+${dspState.hearingLeftDb[idx]}` : dspState.hearingLeftDb[idx]}
                        </span>
                        <input
                          type="range"
                          aria-label={`Left ear ${band}`}
                          min={-12}
                          max={12}
                          step={0.5}
                          value={dspState.hearingLeftDb[idx]}
                          onChange={(e) => {
                            const nextL = [...dspState.hearingLeftDb] as TenBandTuple;
                            nextL[idx] = Number(e.target.value);
                            onChangeDspState((prev) => ({ ...prev, hearingEnabled: true, hearingLeftDb: nextL }));
                          }}
                          className="h-14 w-4 accent-cyan-400 [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="text-slate-400">{band}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Right Ear */}
                <div className="rounded-xl border border-emerald-400/25 bg-[#080A10] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-emerald-300">
                    <span>Right Channel Compensation</span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          hearingEnabled: true,
                          hearingLeftDb: [...prev.hearingRightDb] as TenBandTuple,
                        }))
                      }
                      className="text-[11px] text-slate-300 underline hover:text-white cursor-pointer"
                    >
                      Copy R → L
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {EQ_BANDS.map((band, idx) => (
                      <label key={`R-${band}`} className="flex flex-col items-center gap-1 font-mono text-[10px]">
                        <span className="text-emerald-300 tabular-nums">
                          {dspState.hearingRightDb[idx] >= 0 ? `+${dspState.hearingRightDb[idx]}` : dspState.hearingRightDb[idx]}
                        </span>
                        <input
                          type="range"
                          aria-label={`Right ear ${band}`}
                          min={-12}
                          max={12}
                          step={0.5}
                          value={dspState.hearingRightDb[idx]}
                          onChange={(e) => {
                            const nextR = [...dspState.hearingRightDb] as TenBandTuple;
                            nextR[idx] = Number(e.target.value);
                            onChangeDspState((prev) => ({ ...prev, hearingEnabled: true, hearingRightDb: nextR }));
                          }}
                          className="h-14 w-4 accent-emerald-400 [writing-mode:vertical-lr] [direction:rtl]"
                        />
                        <span className="text-slate-400">{band}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* TAB 8: Dynamics Compressor (5 Modes) & Limiter */}
          {activeTab === 'dynamics' && (
            <section className="space-y-4 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    RMS/Peak Dynamics Compressor &amp; Lookahead Limiter
                  </h3>
                  <p className="text-xs text-slate-400">
                    Envelope-following loudness control &amp; hard-clip prevention at -0.5 dBTP
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dspState.compressorEnabled}
                    onClick={() => onChangeDspState((prev) => ({ ...prev, compressorEnabled: !prev.compressorEnabled }))}
                    className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                      dspState.compressorEnabled ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    COMP {dspState.compressorEnabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dspState.limiterEnabled}
                    onClick={() => onChangeDspState((prev) => ({ ...prev, limiterEnabled: !prev.limiterEnabled }))}
                    className={`rounded-lg px-3 py-1 font-mono text-xs font-bold cursor-pointer ${
                      dspState.limiterEnabled ? 'bg-emerald-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    LIMITER {dspState.limiterEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(Object.keys(COMPRESSOR_MODE_DEFAULTS) as CompressorMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeDspState((prev) => applyCompressorModePreset(prev, m))}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      dspState.compressorMode === m && dspState.compressorEnabled
                        ? 'border-amber-400 bg-amber-400 text-slate-950'
                        : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                    }`}
                  >
                    {COMPRESSOR_MODE_DEFAULTS[m].label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { label: 'Threshold', val: `${dspState.compThresholdDb} dB`, min: -40, max: 0, step: 1, cur: dspState.compThresholdDb, key: 'compThresholdDb' as const },
                  { label: 'Ratio', val: `${dspState.compRatio.toFixed(1)}:1`, min: 1, max: 16, step: 0.5, cur: dspState.compRatio, key: 'compRatio' as const },
                  { label: 'Attack', val: `${dspState.compAttackMs} ms`, min: 1, max: 80, step: 1, cur: dspState.compAttackMs, key: 'compAttackMs' as const },
                  { label: 'Release', val: `${dspState.compReleaseMs} ms`, min: 20, max: 600, step: 10, cur: dspState.compReleaseMs, key: 'compReleaseMs' as const },
                  { label: 'Soft Knee', val: `${dspState.compKneeDb} dB`, min: 0, max: 24, step: 1, cur: dspState.compKneeDb, key: 'compKneeDb' as const },
                  { label: 'Makeup Gain', val: `+${dspState.compMakeupDb.toFixed(1)} dB`, min: -6, max: 12, step: 0.5, cur: dspState.compMakeupDb, key: 'compMakeupDb' as const },
                  { label: 'Limiter Ceiling', val: `${dspState.limiterCeilingDb.toFixed(1)} dBTP`, min: -6, max: -0.1, step: 0.1, cur: dspState.limiterCeilingDb, key: 'limiterCeilingDb' as const },
                  { label: 'Limiter Release', val: `${dspState.limiterReleaseMs} ms`, min: 10, max: 300, step: 10, cur: dspState.limiterReleaseMs, key: 'limiterReleaseMs' as const },
                ].map((ctrl) => (
                  <div key={ctrl.key} className="rounded-xl border border-white/10 bg-[#080A10] p-3">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{ctrl.label}</span>
                      <span className="font-mono text-amber-300 tabular-nums">{ctrl.val}</span>
                    </div>
                    <input
                      type="range"
                      aria-label={ctrl.label}
                      min={ctrl.min}
                      max={ctrl.max}
                      step={ctrl.step}
                      value={ctrl.cur}
                      onChange={(e) =>
                        onChangeDspState((prev) => ({
                          ...prev,
                          [ctrl.key]: Number(e.target.value),
                        }))
                      }
                      className="mt-2 w-full accent-amber-400"
                    />
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 9: Pipeline Stage Ordering */}
          {activeTab === 'pipeline' && (
            <section className="space-y-3 rounded-xl border border-white/10 bg-[#11141D] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-white">
                    Modular DSP Signal Flow Routing
                  </h3>
                  <p className="text-xs text-slate-400">
                    Reorder processing stages or toggle per-module bypass. Applies identically to offline WAV A/B and native C++ pipeline.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDspState((prev) => ({
                      ...prev,
                      moduleOrder: ['eq', 'bass', 'tube', 'spatial', 'reverb', 'hearing', 'compressor', 'limiter'],
                    }))
                  }
                  className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                >
                  Restore Order
                </button>
              </div>

              <div className="space-y-2">
                {dspState.moduleOrder.map((modId, idx) => {
                  const meta = DSP_MODULE_LABELS[modId];
                  const isEnabled =
                    modId === 'eq'
                      ? dspState.eqEnabled
                      : modId === 'bass'
                      ? dspState.bassEnabled
                      : modId === 'tube'
                      ? dspState.tubeEnabled
                      : modId === 'spatial'
                      ? dspState.spatialEnabled
                      : modId === 'reverb'
                      ? dspState.reverbEnabled
                      : modId === 'hearing'
                      ? dspState.hearingEnabled
                      : modId === 'compressor'
                      ? dspState.compressorEnabled
                      : dspState.limiterEnabled;

                  const toggleMod = () => {
                    onChangeDspState((prev) => {
                      if (modId === 'eq') return { ...prev, eqEnabled: !prev.eqEnabled };
                      if (modId === 'bass') return { ...prev, bassEnabled: !prev.bassEnabled };
                      if (modId === 'tube') return { ...prev, tubeEnabled: !prev.tubeEnabled };
                      if (modId === 'spatial') return { ...prev, spatialEnabled: !prev.spatialEnabled };
                      if (modId === 'reverb') return { ...prev, reverbEnabled: !prev.reverbEnabled };
                      if (modId === 'hearing') return { ...prev, hearingEnabled: !prev.hearingEnabled };
                      if (modId === 'compressor') return { ...prev, compressorEnabled: !prev.compressorEnabled };
                      return { ...prev, limiterEnabled: !prev.limiterEnabled };
                    });
                  };

                  return (
                    <div
                      key={modId}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#080A10] px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="font-mono text-xs font-bold text-amber-400 tabular-nums">
                          0{idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-display text-xs font-semibold text-white">
                            {meta.title}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">{meta.role}</div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={toggleMod}
                          className={`rounded-md px-2.5 py-1 font-mono text-[10px] font-bold cursor-pointer ${
                            isEnabled ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40' : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {isEnabled ? 'ACTIVE' : 'BYPASS'}
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            onChangeDspState((prev) => ({
                              ...prev,
                              moduleOrder: reorderDspModule(prev.moduleOrder, idx, idx - 1),
                            }))
                          }
                          aria-label={`Move ${meta.title} up`}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === dspState.moduleOrder.length - 1}
                          onClick={() =>
                            onChangeDspState((prev) => ({
                              ...prev,
                              moduleOrder: reorderDspModule(prev.moduleOrder, idx, idx + 1),
                            }))
                          }
                          aria-label={`Move ${meta.title} down`}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-200 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 10: Test Signals & WAV Reference A/B Comparison */}
          {activeTab === 'signals' && (
            <section className="space-y-4">
              {/* Acoustic Test Signal Synthesizer */}
              <div className="rounded-xl border border-white/10 bg-[#11141D] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-white">
                      Acoustic Test Signal Generator
                    </h3>
                    <p className="text-xs text-slate-400">
                      Audition Sine, Logarithmic Sweep (20–20kHz), Pink/White Noise &amp; Impulse through active DSP
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSignalPassThroughDsp((p) => !p)}
                      className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold cursor-pointer ${
                        signalPassThroughDsp ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {signalPassThroughDsp ? 'THROUGH DSP' : 'DRY SIGNAL'}
                    </button>
                    {isPlayingTestAudio ? (
                      <button
                        type="button"
                        onClick={stopTestPlayback}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1 text-xs font-bold text-white cursor-pointer"
                      >
                        <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleTriggerTestSignal(selectedSignal)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1 text-xs font-bold text-slate-950 cursor-pointer"
                      >
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        Play Signal
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'sine', label: 'Sine Wave' },
                      { id: 'sweep', label: 'Log Sweep 20-20k' },
                      { id: 'pink', label: 'Pink Noise' },
                      { id: 'white', label: 'White Noise' },
                      { id: 'impulse', label: 'Dirac Impulse' },
                    ] as const
                  ).map((sig) => (
                    <button
                      key={sig.id}
                      type="button"
                      onClick={() => setSelectedSignal(sig.id)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedSignal === sig.id
                          ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                          : 'border-white/10 bg-[#080A10] text-slate-300 hover:text-white'
                      }`}
                    >
                      {sig.label}
                    </button>
                  ))}
                </div>

                {selectedSignal === 'sine' && (
                  <div className="rounded-lg border border-white/10 bg-[#080A10] p-2.5">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Sine Frequency</span>
                      <span className="font-mono text-cyan-300 tabular-nums">{signalFreqHz} Hz</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Sine wave frequency"
                      min={31}
                      max={16000}
                      value={signalFreqHz}
                      onChange={(e) => setSignalFreqHz(Number(e.target.value))}
                      className="mt-1.5 w-full accent-cyan-400"
                    />
                  </div>
                )}

                {activeAuditionLabel && (
                  <p className="font-mono text-[11px] text-emerald-300">
                    Playing: {activeAuditionLabel}
                  </p>
                )}
              </div>

              {/* Reference WAV A/B Comparison */}
              <div className="rounded-xl border border-white/10 bg-[#11141D] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-white">
                      WAV Reference vs DSP Engine A/B Comparison
                    </h3>
                    <p className="text-xs text-slate-400">
                      Load any uncompressed PCM WAV file (or synthesize a test program) to measure Dry vs Processed FFT similarity &amp; dynamics
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={wavInputRef}
                      type="file"
                      accept=".wav,audio/wav"
                      onChange={(e) => {
                        void handleWavFileUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => wavInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/[0.12] cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                      Load WAV
                    </button>
                    <button
                      type="button"
                      onClick={buildSyntheticReferenceClip}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300 cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Analyze Reference Clip
                    </button>
                  </div>
                </div>

                {wavError && (
                  <p className="text-xs font-medium text-rose-300" role="alert">
                    {wavError}
                  </p>
                )}

                {comparison && (
                  <div className="space-y-3 rounded-xl border border-white/10 bg-[#080A10] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                      <span className="font-mono text-xs text-white truncate">
                        {refFileName} · {comparison.sampleRate} Hz · {comparison.durationSec}s
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setAbMode('dry');
                            if (refAudio) {
                              void playStereoBuffers(
                                refAudio.left.subarray(0, comparison.processedLeft.length),
                                refAudio.right.subarray(0, comparison.processedRight.length),
                                refAudio.sampleRate,
                                'A/B Audition: DRY Reference'
                              );
                            }
                          }}
                          className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-bold cursor-pointer ${
                            abMode === 'dry' ? 'bg-slate-200 text-slate-950' : 'border border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          Audition Dry (A)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAbMode('processed');
                            void playStereoBuffers(
                              comparison.processedLeft,
                              comparison.processedRight,
                              comparison.sampleRate,
                              `A/B Audition: DSP (${dspState.profileId})`
                            );
                          }}
                          className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-bold cursor-pointer ${
                            abMode === 'processed' ? 'bg-amber-400 text-slate-950' : 'border border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          Audition DSP (B)
                        </button>
                      </div>
                    </div>

                    <div className="grid gap-2 font-mono text-xs tabular-nums sm:grid-cols-3 lg:grid-cols-6">
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">Spectral Match</div>
                        <div className="mt-0.5 font-bold text-cyan-300">{comparison.spectralSimilarityPct}%</div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">RMS Delta</div>
                        <div className="mt-0.5 font-bold text-amber-300">
                          {comparison.rmsDeltaDb >= 0 ? `+${comparison.rmsDeltaDb}` : comparison.rmsDeltaDb} dB
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">Crest Delta</div>
                        <div className="mt-0.5 font-bold text-white">
                          {comparison.crestDeltaDb >= 0 ? `+${comparison.crestDeltaDb}` : comparison.crestDeltaDb} dB
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">Low Band Diff</div>
                        <div className="mt-0.5 font-bold text-emerald-300">
                          {comparison.lowBandDeltaDb >= 0 ? `+${comparison.lowBandDeltaDb}` : comparison.lowBandDeltaDb} dB
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">Mid Band Diff</div>
                        <div className="mt-0.5 font-bold text-white">
                          {comparison.midBandDeltaDb >= 0 ? `+${comparison.midBandDeltaDb}` : comparison.midBandDeltaDb} dB
                        </div>
                      </div>
                      <div className="rounded-lg border border-white/10 bg-[#11141D] p-2">
                        <div className="text-[10px] text-slate-400">High Band Diff</div>
                        <div className="mt-0.5 font-bold text-cyan-200">
                          {comparison.highBandDeltaDb >= 0 ? `+${comparison.highBandDeltaDb}` : comparison.highBandDeltaDb} dB
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-2 font-mono text-[11px] text-slate-300 tabular-nums sm:grid-cols-2">
                      <div>
                        Dry (A): Peak {comparison.dry.peakDb} dBFS · RMS {comparison.dry.rmsDb} dBFS · LUFS {comparison.dry.lufsApprox} · Corr {comparison.dry.stereoCorrelation}
                      </div>
                      <div>
                        DSP (B): Peak {comparison.processed.peakDb} dBFS · RMS {comparison.processed.rmsDb} dBFS · LUFS {comparison.processed.lufsApprox} · THD {comparison.processed.thdPercent}%
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
