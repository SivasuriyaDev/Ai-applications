import React, { useEffect, useMemo, useRef } from 'react';
import {
  computeDspFrequencyResponseCurve,
  type DspAnalysisSnapshot,
  type DspEngineState,
} from '../../utils/dspEngine';

interface DspSpectrumCanvasProps {
  dspState: DspEngineState;
  analyserNode?: AnalyserNode | null;
  liveSnapshot?: DspAnalysisSnapshot | null;
}

const GRID_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const GRID_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

export function DspSpectrumCanvas({
  dspState,
  analyserNode,
  liveSnapshot,
}: DspSpectrumCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const metricsRef = useRef<DspAnalysisSnapshot>({
    peakDb: -96,
    rmsDb: -96,
    lufsApprox: -70,
    stereoCorrelation: 1,
    dynamicRangeDb: 0,
    thdPercent: 0,
    gainReductionDb: 0,
    spectrumBins64: new Array(64).fill(0),
  });
  const [readout, setReadout] = React.useState<DspAnalysisSnapshot>(metricsRef.current);

  const sampleRate = analyserNode?.context.sampleRate || 48000;
  const responseCurve = useMemo(
    () => computeDspFrequencyResponseCurve(dspState, sampleRate, 64),
    [dspState, sampleRate]
  );

  const dspStateRef = useRef(dspState);
  dspStateRef.current = dspState;
  const responseCurveRef = useRef(responseCurve);
  responseCurveRef.current = responseCurve;
  const liveSnapshotRef = useRef(liveSnapshot);
  liveSnapshotRef.current = liveSnapshot;
  const drawFrameRef = useRef<(now: number) => void>(() => {});

  useEffect(() => {
    if (liveSnapshot) {
      metricsRef.current = liveSnapshot;
      setReadout(liveSnapshot);
    }
  }, [liveSnapshot]);

  useEffect(() => {
    let rafId = 0;
    let lastReadoutTick = 0;
    const freqData = analyserNode ? new Uint8Array(analyserNode.frequencyBinCount) : null;
    const timeData = analyserNode ? new Float32Array(analyserNode.fftSize) : null;
    const computedBars = new Array<number>(64).fill(0);
    let cachedBarGrad: CanvasGradient | null = null;
    let cachedBarGradH = 0;

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = canvas.clientWidth || 640;
        const cssH = canvas.clientHeight || 196;
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
          canvas.width = Math.round(cssW * dpr);
          canvas.height = Math.round(cssH * dpr);
          cachedBarGrad = null;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          const padL = 34;
          const padR = 12;
          const padT = 14;
          const padB = 22;
          const plotW = Math.max(80, cssW - padL - padR);
          const plotH = Math.max(60, cssH - padT - padB);

          ctx.fillStyle = '#07090E';
          ctx.fillRect(0, 0, cssW, cssH);

          // dB horizontal gridlines (+12, +6, 0, -6, -12)
          const dbSteps = [12, 6, 0, -6, -12];
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          for (const db of dbSteps) {
            const y = padT + ((12 - db) / 24) * plotH;
            ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)';
            ctx.lineWidth = db === 0 ? 1.2 : 1;
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(padL + plotW, y);
            ctx.stroke();
            ctx.fillStyle = db === 0 ? '#E2E8F0' : '#64748B';
            ctx.fillText(`${db > 0 ? '+' : ''}${db}`, padL - 6, y);
          }

          // Logarithmic frequency gridlines
          const fMin = 20;
          const fMax = 20000;
          const logRange = Math.log10(fMax / fMin);
          const freqToX = (f: number) =>
            padL + (Math.log10(Math.max(fMin, Math.min(fMax, f)) / fMin) / logRange) * plotW;

          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          GRID_FREQS.forEach((f, idx) => {
            const x = freqToX(f);
            ctx.strokeStyle = 'rgba(255,255,255,0.06)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, padT);
            ctx.lineTo(x, padT + plotH);
            ctx.stroke();
            ctx.fillStyle = '#64748B';
            ctx.fillText(GRID_LABELS[idx], x, padT + plotH + 6);
          });

          const activeDsp = dspStateRef.current;

          // Live FFT Spectrum bars
          let bars = liveSnapshotRef.current?.spectrumBins64;
          if (analyserNode && freqData && timeData) {
            analyserNode.getByteFrequencyData(freqData);
            analyserNode.getFloatTimeDomainData(timeData);
            const sr = analyserNode.context.sampleRate || 48000;
            const binHz = sr / analyserNode.fftSize;
            for (let b = 0; b < 64; b++) {
              const f0 = fMin * Math.pow(fMax / fMin, b / 64);
              const f1 = fMin * Math.pow(fMax / fMin, (b + 1) / 64);
              const i0 = Math.max(0, Math.min(freqData.length - 1, Math.floor(f0 / binHz)));
              const i1 = Math.max(i0, Math.min(freqData.length - 1, Math.ceil(f1 / binHz)));
              let peakByte = 0;
              for (let k = i0; k <= i1; k++) {
                if (freqData[k] > peakByte) peakByte = freqData[k];
              }
              computedBars[b] = peakByte / 255;
            }
            bars = computedBars;

            if (now - lastReadoutTick > 110) {
              lastReadoutTick = now;
              let peak = 0;
              let sumSq = 0;
              for (let i = 0; i < timeData.length; i++) {
                const v = Math.abs(timeData[i]);
                if (v > peak) peak = v;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / Math.max(1, timeData.length));
              const peakDb = Number(Math.max(-96, 20 * Math.log10(Math.max(1e-6, peak))).toFixed(1));
              const rmsDb = Number(Math.max(-96, 20 * Math.log10(Math.max(1e-6, rms))).toFixed(1));
              const nextSnap: DspAnalysisSnapshot = {
                peakDb,
                rmsDb,
                lufsApprox: Number(Math.max(-70, rmsDb - 0.7).toFixed(1)),
                stereoCorrelation: 0.94,
                dynamicRangeDb: Number(Math.max(0, peakDb - rmsDb).toFixed(1)),
                thdPercent: activeDsp.tubeEnabled ? Number((activeDsp.tubeDrive * 0.045).toFixed(2)) : 0.02,
                gainReductionDb:
                  activeDsp.compressorEnabled && rmsDb > activeDsp.compThresholdDb
                    ? Number(((rmsDb - activeDsp.compThresholdDb) * 0.4).toFixed(1))
                    : 0,
                spectrumBins64: computedBars.slice(),
              };
              setReadout(nextSnap);
            }
          }

          if (bars) {
            if (!cachedBarGrad || cachedBarGradH !== plotH) {
              cachedBarGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
              cachedBarGrad.addColorStop(0, 'rgba(34, 211, 238, 0.85)');
              cachedBarGrad.addColorStop(1, 'rgba(16, 185, 129, 0.14)');
              cachedBarGradH = plotH;
            }
            ctx.fillStyle = cachedBarGrad;
            const barW = Math.max(2, plotW / 64 - 1.5);
            for (let b = 0; b < bars.length; b++) {
              const norm = Math.max(0, Math.min(1, bars[b]));
              if (norm <= 0.005) continue;
              const x = padL + (b / 64) * plotW;
              const h = norm * plotH;
              const y = padT + plotH - h;
              ctx.fillRect(x, y, barW, h);
            }
          }

          // Precomputed DSP Frequency Response Curve (64 points)
          const resp = responseCurveRef.current;

          const drawCurve = (valuesDb: number[], stroke: string, lineWidth: number, dashed = false) => {
            ctx.save();
            if (dashed) ctx.setLineDash([4, 3]);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = lineWidth;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.beginPath();
            resp.freqsHz.forEach((f, idx) => {
              const x = freqToX(f);
              const clampedDb = Math.max(-12, Math.min(12, valuesDb[idx]));
              const y = padT + ((12 - clampedDb) / 24) * plotH;
              if (idx === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            ctx.stroke();
            ctx.restore();
          };

          if (activeDsp.hearingEnabled && !activeDsp.masterBypass) {
            drawCurve(resp.leftMagDb, 'rgba(34, 211, 238, 0.75)', 1.5, true);
            drawCurve(resp.rightMagDb, 'rgba(16, 185, 129, 0.75)', 1.5, true);
          }
          drawCurve(
            resp.magDb,
            activeDsp.masterBypass ? '#64748B' : '#F59E0B',
            2.4,
            activeDsp.masterBypass
          );

          ctx.restore();
        }
      }
      if (analyserNode && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const handleVisibility = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (!document.hidden) {
        renderFrame(performance.now());
      }
    };

    drawFrameRef.current = renderFrame;
    if (!document.hidden) {
      renderFrame(performance.now());
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [analyserNode]);

  // Redraw immediately when curve or static snapshot changes while no live analyser loop is running
  useEffect(() => {
    if (!analyserNode) {
      drawFrameRef.current(performance.now());
    }
  }, [analyserNode, responseCurve, liveSnapshot, dspState.hearingEnabled, dspState.masterBypass]);

  return (
    <div className="rounded-2xl border border-white/10 bg-[#07090E] p-2.5">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-mono text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 bg-amber-400" aria-hidden="true" />
            Target EQ Curve
          </span>
          {dspState.hearingEnabled && (
            <>
              <span className="inline-flex items-center gap-1.5 text-cyan-300">
                <span className="h-0.5 w-3.5 border-t border-dashed border-cyan-400" aria-hidden="true" />
                Left Ear
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-300">
                <span className="h-0.5 w-3.5 border-t border-dashed border-emerald-400" aria-hidden="true" />
                Right Ear
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1.5 text-cyan-200/80">
            <span className="h-2.5 w-1.5 bg-cyan-400/70" aria-hidden="true" />
            Live FFT
          </span>
        </div>
        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
          {dspState.masterBypass ? 'MASTER BYPASS ACTIVE' : `${dspState.profileId.toUpperCase()} · ${dspState.outputTarget.toUpperCase()}`}
        </span>
      </div>

      <canvas
        ref={canvasRef}
        aria-label="Live DSP FFT Spectrum and Frequency Response Curve"
        className="h-36 w-full rounded-xl border border-white/[0.06] sm:h-40"
      />

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/[0.08] pt-1.5 font-mono text-[11px] text-slate-300 tabular-nums">
        <span>
          Peak <strong className="text-white">{readout.peakDb.toFixed(1)} dBFS</strong>
        </span>
        <span>
          RMS <strong className="text-white">{readout.rmsDb.toFixed(1)} dBFS</strong>
        </span>
        <span>
          LUFS <strong className="text-amber-300">{readout.lufsApprox.toFixed(1)}</strong>
        </span>
        <span>
          Corr <strong className="text-cyan-300">{readout.stereoCorrelation.toFixed(2)}</strong>
        </span>
        <span>
          Crest <strong className="text-white">{readout.dynamicRangeDb.toFixed(1)} dB</strong>
        </span>
        <span>
          GR <strong className="text-emerald-300">-{readout.gainReductionDb.toFixed(1)} dB</strong>
        </span>
        <span>
          THD <strong className="text-amber-200">{readout.thdPercent.toFixed(2)}%</strong>
        </span>
      </div>
    </div>
  );
}
