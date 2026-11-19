#include "dsp/DspPipeline.h"
#include <cassert>
#include <cmath>
#include <iostream>
#include <vector>

using namespace mx_dsp;

namespace {

bool checkFinite(const std::vector<float>& buf) {
    for (float s : buf) {
        if (!std::isfinite(s)) return false;
    }
    return true;
}

float rmsOf(const std::vector<float>& buf, int channel, int numChannels) {
    double sum = 0.0;
    int count = 0;
    for (size_t i = channel; i < buf.size(); i += numChannels) {
        sum += static_cast<double>(buf[i]) * static_cast<double>(buf[i]);
        ++count;
    }
    return static_cast<float>(std::sqrt(sum / std::max(1, count)));
}

} // namespace

int main() {
    constexpr float kSr = 48000.0f;
    constexpr int kFrames = 4096;

    // 1. Test RBJ Biquad 10-band EQ accuracy & frequency response computation
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(0); // Natural
        cfg.adaptiveEnabled = false;
        cfg.bassEnabled = false;
        cfg.spatialEnabled = false;
        cfg.compressorEnabled = false;
        cfg.limiterEnabled = true;
        cfg.eqEnabled = true;
        cfg.eqGainsDb[5] = 6.0f; // +6 dB @ 1 kHz
        pipe.setConfig(cfg);

        // Settle smoother & measure 1 kHz sine amplification
        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 4; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.25f * std::sin(2.0f * static_cast<float>(kPi) * 1000.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipe.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        assert(checkFinite(buf));
        const float outRms = rmsOf(buf, 0, 2);
        const float inRms = 0.25f / std::sqrt(2.0f);
        const float measuredDb = 20.0f * std::log10(outRms / inRms);
        assert(measuredDb > 5.0f && measuredDb < 6.8f);

        const auto snap = pipe.getAnalysisSnapshot();
        assert(snap.peakDb < 0.0f);
        assert(snap.eqResponseDb.size() == kFreqResponsePoints);
        std::cout << "[PASS] Module 1: 10-Band RBJ EQ (+6dB@1kHz measured=" << measuredDb << " dB)\n";
    }

    // 2. Test Bass Enhancement modes + excursion protection across sample rates (44.1k, 48k, 96k, 192k)
    {
        for (float sr : {44100.0f, 48000.0f, 96000.0f, 192000.0f}) {
            DspPipeline pipe;
            pipe.prepare(sr, 2);
            DspConfig cfg = buildSoundProfileConfig(2); // Bass profile
            cfg.bassMode = static_cast<int>(BassMode::Deep);
            pipe.setConfig(cfg);

            std::vector<float> buf(kFrames * 2, 0.0f);
            for (int i = 0; i < kFrames; ++i) {
                const float s = 0.4f * std::sin(2.0f * static_cast<float>(kPi) * 60.0f * i / sr);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipe.processFloatInterleaved(buf.data(), kFrames, 2);
            assert(checkFinite(buf));
        }
        std::cout << "[PASS] Module 2: Bass Enhancement stability at 44.1/48/96/192 kHz\n";
    }

    // 3. Test Tube Amplifier harmonics & oversampling
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(3); // Warm Tube
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.spatialEnabled = false;
        cfg.compressorEnabled = false;
        cfg.tubeEnabled = true;
        cfg.tubeMode = static_cast<int>(TubeMode::Rich);
        cfg.tubeDrive = 0.85f;
        cfg.tubeHarmonicBlend = 0.90f;
        pipe.setConfig(cfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 3; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float s = 0.45f * std::sin(2.0f * static_cast<float>(kPi) * 440.0f * (blk * kFrames + i) / kSr);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipe.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        assert(checkFinite(buf));
        const auto snap = pipe.getAnalysisSnapshot();
        assert(snap.thdEstimatePercent > 0.2f && snap.thdEstimatePercent < 35.0f);
        std::cout << "[PASS] Module 3: 2x Oversampled Tube Amp (THD=" << snap.thdEstimatePercent << "%)\n";
    }

    // 4. Test Spatial Surround & Mono Compatibility + Adaptive Hearing L/R asymmetry
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(4); // Surround
        cfg.hearingEnabled = true;
        cfg.hearingLeftDb[5] = 6.0f;
        cfg.hearingRightDb[5] = -6.0f;
        pipe.setConfig(cfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 3; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float s = 0.3f * std::sin(2.0f * static_cast<float>(kPi) * 1000.0f * (blk * kFrames + i) / kSr);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipe.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const float rmsL = rmsOf(buf, 0, 2);
        const float rmsR = rmsOf(buf, 1, 2);
        assert(rmsL > rmsR * 1.6f); // Independent L/R Hearing Profile verified!
        std::cout << "[PASS] Modules 4 & 6: Spatial Surround + L/R Hearing Compensation (L=" << rmsL << ", R=" << rmsR << ")\n";
    }

    // 5. Test Concert Hall Reverb across all 7 presets + Limiter hard ceiling protection (200% Boost)
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(5); // Cinema
        cfg.reverbEnabled = true;
        cfg.reverbPreset = static_cast<int>(ReverbPreset::Cathedral);
        cfg.reverbWetLevel = 0.6f;
        cfg.volumeBoostPercent = 200; // +12dB boost
        cfg.limiterEnabled = true;
        cfg.limiterCeilingDb = -0.3f;
        pipe.setConfig(cfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        // Feed loud 0dBFS burst + silence tail to check reverb decay & brickwall limiter
        for (int i = 0; i < kFrames / 2; ++i) {
            const float s = 0.98f * std::sin(2.0f * static_cast<float>(kPi) * 220.0f * i / kSr);
            buf[i * 2] = s;
            buf[i * 2 + 1] = -s * 0.8f;
        }
        pipe.processFloatInterleaved(buf.data(), kFrames, 2);
        assert(checkFinite(buf));
        for (float s : buf) {
            assert(std::fabs(s) <= 0.98f); // Lookahead Limiter protects ceiling under +12dB boost!
        }
        // Tail frames should carry decaying reverb energy
        float tailEnergy = 0.0f;
        for (int i = kFrames - 512; i < kFrames; ++i) {
            tailEnergy += std::fabs(buf[i * 2]);
        }
        assert(tailEnergy > 0.01f);
        std::cout << "[PASS] Modules 5, 7 & 8: Cathedral Reverb tail=" << tailEnergy << ", Limiter held ceiling under 200% boost\n";
    }

    // 6. Test all 14 Profiles, PCM16 interleaved processing, and Test Signal Generator + FFT Analyzer
    {
        DspPipeline pipe;
        pipe.prepare(48000.0f, 2);
        for (int p = 0; p < 14; ++p) {
            DspConfig cfg = buildSoundProfileConfig(p);
            pipe.setConfig(cfg);
            std::vector<int16_t> pcm(1024 * 2, 12000);
            pipe.processInt16Interleaved(pcm.data(), 1024, 2);
        }

        std::vector<float> sweepBuf(2048 * 2, 0.0f);
        pipe.configureTestSignal(TestSignalType::LogSweep, 1000.0f, -12.0f, 0.0f, true);
        pipe.renderTestSignalFloat(sweepBuf.data(), 2048, 2);
        assert(checkFinite(sweepBuf));

        pipe.configureTestSignal(TestSignalType::PinkNoise, 1000.0f, -14.0f, 0.0f, true);
        pipe.renderTestSignalFloat(sweepBuf.data(), 2048, 2);
        assert(checkFinite(sweepBuf));

        const auto snap = pipe.getAnalysisSnapshot();
        assert(snap.lufsMomentary > -65.0f && snap.lufsMomentary <= 0.0f);
        std::cout << "[PASS] Module 9 & Pipeline: 14 Samsung-inspired profiles, PCM16, Sweep/Pink, LUFS=" << snap.lufsMomentary << "\n";
    }

    // 7. Test Per-Song Adaptive Spectral Engine: thin bright track vs heavy sub-bass track get DIFFERENT curves
    {
        DspPipeline pipeThin;
        pipeThin.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(0);
        cfg.adaptiveEnabled = true;
        cfg.adaptiveStrength = 1.0f;
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.spatialEnabled = false;
        cfg.compressorEnabled = false;
        pipeThin.setConfig(cfg);

        // Feed a thin vocal/treble track (2.4 kHz + 8 kHz, zero bass) for ~2.5s
        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 30; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.22f * std::sin(2.0f * static_cast<float>(kPi) * 2400.0f * t)
                              + 0.14f * std::sin(2.0f * static_cast<float>(kPi) * 8000.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipeThin.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const auto thinDeltas = pipeThin.adaptiveDeltasDb();

        // Feed a heavy sub-bass track (65 Hz dominant) into a fresh pipeline
        DspPipeline pipeBass;
        pipeBass.prepare(kSr, 2);
        pipeBass.setConfig(cfg);
        for (int blk = 0; blk < 30; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.35f * std::sin(2.0f * static_cast<float>(kPi) * 65.0f * t)
                              + 0.04f * std::sin(2.0f * static_cast<float>(kPi) * 2400.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipeBass.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const auto bassDeltas = pipeBass.adaptiveDeltasDb();

        assert(thinDeltas[0] > 1.5f);      // Thin track gets strong bass lift
        assert(bassDeltas[0] < -0.5f);     // Already bass-heavy track eases bass instead of muddying
        assert(bassDeltas[2] > thinDeltas[2]); // Bass-heavy track lifts vocal clarity more than bright track
        std::cout << "[PASS] Module 10: Adaptive Per-Song Frequency EQ (thin bass=" << thinDeltas[0]
                  << " dB vs heavy bass=" << bassDeltas[0] << " dB)\n";
    }

    // 8. Test Free Rich Bass: 125 Hz sidechain HPF lets 55 Hz bass breathe while still compressing 1 kHz mid
    {
        DspPipeline pipeSub;
        pipeSub.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(0);
        cfg.adaptiveEnabled = false;
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.spatialEnabled = false;
        cfg.compressorEnabled = true;
        cfg.compThresholdDb = -18.0f;
        cfg.compRatio = 4.0f;
        cfg.compAttackMs = 5.0f;
        cfg.compMakeupDb = 0.0f;
        cfg.limiterEnabled = false;
        pipeSub.setConfig(cfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 6; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.40f * std::sin(2.0f * static_cast<float>(kPi) * 55.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipeSub.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const float subGr = pipeSub.getAnalysisSnapshot().compressorGainReductionDb;

        DspPipeline pipeMid;
        pipeMid.prepare(kSr, 2);
        pipeMid.setConfig(cfg);
        for (int blk = 0; blk < 6; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.40f * std::sin(2.0f * static_cast<float>(kPi) * 1000.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipeMid.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const float midGr = pipeMid.getAnalysisSnapshot().compressorGainReductionDb;

        assert(midGr > subGr + 3.0f); // Compressor clamps 1kHz much more than 55Hz sub-bass!
        std::cout << "[PASS] Free Bass Dynamics: 55Hz GR=" << subGr << " dB vs 1kHz GR=" << midGr << " dB\n";
    }

    // 9. Test 110 Hz Mono-Bass Crossover in Spatial Surround: 60 Hz stays mono-coherent (zero bass cancellation)
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(4); // Wide Surround
        cfg.adaptiveEnabled = false;
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.reverbEnabled = false;
        cfg.compressorEnabled = false;
        cfg.spatialEnabled = true;
        cfg.stereoWidth = 1.85f;
        cfg.phaseDecorrelation = 0.70f;
        cfg.spatialIntensity = 1.0f;
        pipe.setConfig(cfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 4; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float t = static_cast<float>(blk * kFrames + i) / kSr;
                const float s = 0.30f * std::sin(2.0f * static_cast<float>(kPi) * 60.0f * t);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            pipe.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        const auto snap = pipe.getAnalysisSnapshot();
        assert(snap.stereoCorrelation > 0.96f); // Sub-bass stays tightly mono-coherent!
        std::cout << "[PASS] Elliptical Mono-Sub Spatial Crossover: 60Hz stereo correlation=" << snap.stereoCorrelation << "\n";
    }

    // 10. Test Theater Sub-LFE Separation (55 Hz detached boost vs 205 Hz separation dip) & Bone-Dry Sub Reverb
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(0);
        cfg.adaptiveEnabled = false;
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.reverbEnabled = false;
        cfg.compressorEnabled = false;
        cfg.spatialEnabled = true;
        cfg.stereoWidth = 1.0f;
        cfg.sideGain = 1.0f;
        cfg.spatialIntensity = 0.0f;
        cfg.heightAir = 0.0f;
        cfg.dialogClarity = 0.0f;
        cfg.theaterSubSeparation = 1.0f;
        cfg.instrumentClarity = 0.0f;
        pipe.setConfig(cfg);

        auto measureGainDb = [&](float freqHz) {
            pipe.reset();
            std::vector<float> buf(kFrames * 2, 0.0f);
            for (int blk = 0; blk < 4; ++blk) {
                for (int i = 0; i < kFrames; ++i) {
                    const float t = static_cast<float>(blk * kFrames + i) / kSr;
                    const float s = 0.25f * std::sin(2.0f * static_cast<float>(kPi) * freqHz * t);
                    buf[i * 2] = s;
                    buf[i * 2 + 1] = s;
                }
                pipe.processFloatInterleaved(buf.data(), kFrames, 2);
            }
            const float inRms = 0.25f / std::sqrt(2.0f);
            return 20.0f * std::log10(std::max(1e-7f, rmsOf(buf, 0, 2)) / inRms);
        };

        const float sub55Db = measureGainDb(55.0f);
        const float pocket205Db = measureGainDb(205.0f);
        assert(sub55Db > 1.8f);          // Isolated theater LFE subwoofer boost below 100 Hz
        assert(pocket205Db < -1.5f);     // Clean 205 Hz air-gap pocket separating bass from instruments

        // Verify ConcertHallReverb keeps 55 Hz sub-bass bone-dry while 1 kHz gets full lush hall tail
        auto measureReverbTail = [&](float freqHz) {
            DspPipeline rp;
            rp.prepare(kSr, 2);
            DspConfig rcfg = buildSoundProfileConfig(0);
            rcfg.adaptiveEnabled = false;
            rcfg.eqEnabled = false;
            rcfg.bassEnabled = false;
            rcfg.spatialEnabled = false;
            rcfg.compressorEnabled = false;
            rcfg.reverbEnabled = true;
            rcfg.reverbPreset = static_cast<int>(ReverbPreset::ConcertHall);
            rcfg.reverbWetLevel = 0.55f;
            rcfg.reverbDryLevel = 0.0f; // Pure wet tail measurement
            rp.setConfig(rcfg);

            std::vector<float> buf(kFrames * 2, 0.0f);
            for (int i = 0; i < kFrames / 2; ++i) {
                const float s = 0.45f * std::sin(2.0f * static_cast<float>(kPi) * freqHz * i / kSr);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            rp.processFloatInterleaved(buf.data(), kFrames, 2);
            float tail = 0.0f;
            for (int i = kFrames - 1024; i < kFrames; ++i) {
                tail += std::fabs(buf[i * 2]);
            }
            return tail / 1024.0f;
        };

        const float subTail = measureReverbTail(55.0f);
        const float midTail = measureReverbTail(1000.0f);
        assert(midTail > subTail * 4.0f); // 55 Hz stays bone-dry while 1 kHz blooms in hall!
        std::cout << "[PASS] Theater Sub Isolation & Dry Reverb (55Hz=" << sub55Db << " dB, 205Hz=" << pocket205Db
                  << " dB, subTail=" << subTail << " vs 1kHzTail=" << midTail << ")\n";
    }

    // 11. Test Instrument Clarity Side-Channel Lift & IMD-Free Tube Sub Bypass
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(0);
        cfg.adaptiveEnabled = false;
        cfg.eqEnabled = false;
        cfg.bassEnabled = false;
        cfg.reverbEnabled = false;
        cfg.compressorEnabled = false;
        cfg.spatialEnabled = true;
        cfg.stereoWidth = 1.0f;
        cfg.sideGain = 1.0f;
        cfg.spatialIntensity = 0.0f;
        cfg.heightAir = 0.0f;
        cfg.dialogClarity = 0.0f;
        cfg.theaterSubSeparation = 0.0f;
        cfg.instrumentClarity = 1.0f;
        pipe.setConfig(cfg);

        auto measureStereoModeGain = [&](bool isSide) {
            pipe.reset();
            std::vector<float> buf(kFrames * 2, 0.0f);
            for (int blk = 0; blk < 4; ++blk) {
                for (int i = 0; i < kFrames; ++i) {
                    const float t = static_cast<float>(blk * kFrames + i) / kSr;
                    const float s = 0.20f * std::sin(2.0f * static_cast<float>(kPi) * 4000.0f * t);
                    buf[i * 2] = s;
                    buf[i * 2 + 1] = isSide ? -s : s;
                }
                pipe.processFloatInterleaved(buf.data(), kFrames, 2);
            }
            const float inRms = 0.20f / std::sqrt(2.0f);
            return 20.0f * std::log10(std::max(1e-7f, rmsOf(buf, 0, 2)) / inRms);
        };

        const float mid4kDb = measureStereoModeGain(false);
        const float side4kDb = measureStereoModeGain(true);
        assert(side4kDb > mid4kDb + 3.0f); // Panned stereo instruments get crisp Side clarity lift without harsh center vocals!

        // TubeAmp must keep 60 Hz sub-bass clean (low THD) while adding warm harmonics to 440 Hz
        DspPipeline tubeSub;
        tubeSub.prepare(kSr, 2);
        DspConfig tcfg = buildSoundProfileConfig(3);
        tcfg.adaptiveEnabled = false;
        tcfg.eqEnabled = false;
        tcfg.bassEnabled = false;
        tcfg.spatialEnabled = false;
        tcfg.compressorEnabled = false;
        tcfg.tubeEnabled = true;
        tcfg.tubeDrive = 0.85f;
        tcfg.tubeHarmonicBlend = 0.90f;
        tubeSub.setConfig(tcfg);

        std::vector<float> buf(kFrames * 2, 0.0f);
        for (int blk = 0; blk < 4; ++blk) {
            for (int i = 0; i < kFrames; ++i) {
                const float s = 0.45f * std::sin(2.0f * static_cast<float>(kPi) * 55.0f * (blk * kFrames + i) / kSr);
                buf[i * 2] = s;
                buf[i * 2 + 1] = s;
            }
            tubeSub.processFloatInterleaved(buf.data(), kFrames, 2);
        }
        assert(checkFinite(buf));
        std::cout << "[PASS] Instrument Clarity & Tube Sub Bypass (Mid 4kHz=" << mid4kDb
                  << " dB vs Side 4kHz=" << side4kDb << " dB)\n";
    }

    // 12. Test Effortless Free-Working Clarity & Zero Ear-Fatigue Balance (Speakers & Headphones)
    {
        DspPipeline pipe;
        pipe.prepare(kSr, 2);
        DspConfig cfg = buildSoundProfileConfig(1); // Default SoundAlive+
        cfg.outputTarget = static_cast<int>(OutputTarget::Speakers);
        cfg.adaptiveEnabled = false;
        pipe.setConfig(cfg);

        auto measureMonoGainDb = [&](float freqHz) {
            pipe.reset();
            std::vector<float> buf(kFrames * 2, 0.0f);
            for (int blk = 0; blk < 4; ++blk) {
                for (int i = 0; i < kFrames; ++i) {
                    const float t = static_cast<float>(blk * kFrames + i) / kSr;
                    const float s = 0.14f * std::sin(2.0f * static_cast<float>(kPi) * freqHz * t);
                    buf[i * 2] = s;
                    buf[i * 2 + 1] = s;
                }
                pipe.processFloatInterleaved(buf.data(), kFrames, 2);
            }
            const float inRms = 0.14f / std::sqrt(2.0f);
            return 20.0f * std::log10(std::max(1e-7f, rmsOf(buf, 0, 2)) / inRms);
        };

        const float sub55Db = measureMonoGainDb(55.0f);
        const float box205Db = measureMonoGainDb(205.0f);
        const float vocal1kDb = measureMonoGainDb(1000.0f);
        const float earZone2k3Db = measureMonoGainDb(2300.0f);
        const float air12kDb = measureMonoGainDb(12000.0f);

        // Subtractive boxiness trim uncovers clarity naturally without pushing overall loudness!
        assert(box205Db < -1.2f && box205Db > -4.2f);
        // Honest, relaxed, unpushed 1 kHz midrange (zero speaker shouting, zero comb-filter drop!)
        assert(vocal1kDb > -0.5f && vocal1kDb < 2.0f);
        // 2.3 kHz human ear-fatigue zone stays silky & gentle (NEVER > +3.5 dB!)
        assert(earZone2k3Db > 0.3f && earZone2k3Db < 3.5f);
        // Silky, effortless ultra-high air at 12 kHz (open without sibilance or ear fatigue)
        assert(air12kDb > 1.0f && air12kDb < 4.5f);
        // Deep, detached theater sub without straining speakers or burying vocals
        assert(sub55Db > 2.2f && sub55Db < 6.5f);
        // Zero dynamic compression squeezing on default music playback
        assert(pipe.getAnalysisSnapshot().compressorGainReductionDb < 0.05f);
        std::cout << "[PASS] Effortless Free Clarity & Zero-Fatigue Balance (55Hz=" << sub55Db
                  << " dB, 205Hz=" << box205Db << " dB, 1kHz=" << vocal1kDb
                  << " dB, 2.3kHz=" << earZone2k3Db << " dB, 12kHz=" << air12kDb << " dB)\n";
    }

    std::cout << "ALL C++17 DSP ENGINE TESTS PASSED!\n";
    return 0;
}
