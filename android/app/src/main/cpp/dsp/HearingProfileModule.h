#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

/**
 * Independent Adaptive Hearing Profile compensation module.
 * Applies separate Left/Right frequency-dependent gain correction across 10 bands.
 * Note: This is an independent acoustic calibration feature and is NOT proprietary Samsung Adapt Sound.
 */
class HearingProfileModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    float sampleRate_ = 48000.0f;
    bool enabled_ = false;
    std::array<BiquadFilter, kNumEqBands> leftBands_{};
    std::array<BiquadFilter, kNumEqBands> rightBands_{};
    std::array<float, kNumEqBands> lastL_{};
    std::array<float, kNumEqBands> lastR_{};
};

} // namespace mx_dsp
