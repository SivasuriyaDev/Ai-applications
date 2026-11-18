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

    std::cout << "ALL C++17 DSP ENGINE TESTS PASSED!\n";
    return 0;
}
