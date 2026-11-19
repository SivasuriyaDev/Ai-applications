#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

class SpatialSurroundModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    static constexpr int kRingSize = 512;
    static constexpr int kRingMask = kRingSize - 1;

    float sampleRate_ = 48000.0f;
    bool enabled_ = true;
    bool isSpeakers_ = false;

    std::array<float, kRingSize> delayL_{};
    std::array<float, kRingSize> delayR_{};
    int ringIdx_ = 0;
    int delaySamples_ = 22;

    float shadowL_ = 0.0f;
    float shadowR_ = 0.0f;
    float shadowCoeff_ = 0.45f;

    // Gentle side-channel phase decorrelation all-pass filters
    BiquadFilter decorrAp1_{};
    BiquadFilter decorrAp2_{};

    // Elliptical 110Hz sub-bass crossover: preserves solid, phase-aligned mono sub-bass
    BiquadFilter bassLpL_{};
    BiquadFilter bassLpR_{};

    // Pinna height air & dialogue clarity filters
    BiquadFilter heightL_{};
    BiquadFilter heightR_{};
    BiquadFilter dialogL_{};
    BiquadFilter dialogR_{};

    SmoothedParam centerGain_{};
    SmoothedParam sideGain_{};
    SmoothedParam decorrMix_{};
    SmoothedParam crossfeedGain_{};
    SmoothedParam xtalkCancelGain_{};

    float lastHeightDb_ = -99.0f;
    float lastDialogDb_ = -99.0f;
};

} // namespace mx_dsp
