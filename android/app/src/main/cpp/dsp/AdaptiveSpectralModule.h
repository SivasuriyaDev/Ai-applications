#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

/**
 * Real-time Per-Song Adaptive Spectral Enhancement Engine.
 *
 * Continuously analyzes the incoming song's 4-band frequency energy distribution:
 *  - Sub / Bass (< 155 Hz)
 *  - Low-Mid / Mud (260 Hz bandpass)
 *  - Vocal / Presence (2.2 kHz bandpass)
 *  - Brilliance / Air (> 6.5 kHz)
 *
 * Compares each band against a balanced modern reference contour with slow musical
 * smoothing (~1.3s time constant) so every song receives tailored frequency-aware
 * enhancement without static one-size-fits-all coloration or volume pumping:
 *  - Bass-light / thin tracks get open, rich sub-bass lift.
 *  - Already bass-heavy tracks ease sub boost & trim 250 Hz mud so bass stays free and deep.
 *  - Muddy mixes get automatic 250 Hz clarity cleaning.
 *  - Dark/dull recordings get silky air lift; bright/sibilant tracks get gentle taming.
 */
class AdaptiveSpectralModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

    std::array<float, 4> currentDeltasDb() const noexcept {
        return {curBassDb_, curMudDb_, curVocalDb_, curAirDb_};
    }

private:
    void updateAdaptiveFilters() noexcept;

    float sampleRate_ = 48000.0f;
    bool enabled_ = true;
    float strength_ = 0.72f;

    // 4-band lightweight mono detector filterbank
    BiquadFilter detBassLp_{};
    BiquadFilter detMudBp_{};
    BiquadFilter detVocalBp_{};
    BiquadFilter detAirHp_{};

    // Slow musical energy accumulators (mean-square)
    float envTotalSq_ = 1.0e-7f;
    float envBassSq_ = 1.0e-7f;
    float envMudSq_ = 1.0e-7f;
    float envVocalSq_ = 1.0e-7f;
    float envAirSq_ = 1.0e-7f;
    float envCoeff_ = 0.00002f;

    // Smoothed adaptive band adjustments (dB)
    float curBassDb_ = 0.0f;
    float curMudDb_ = 0.0f;
    float curVocalDb_ = 0.0f;
    float curAirDb_ = 0.0f;

    int updateCountdown_ = 0;
    int updateIntervalSamples_ = 512;

    // Stereo adaptive shaping filters
    BiquadFilter bassShelfL_{};
    BiquadFilter bassShelfR_{};
    BiquadFilter mudPeakL_{};
    BiquadFilter mudPeakR_{};
    BiquadFilter vocalPeakL_{};
    BiquadFilter vocalPeakR_{};
    BiquadFilter airShelfL_{};
    BiquadFilter airShelfR_{};
};

} // namespace mx_dsp
