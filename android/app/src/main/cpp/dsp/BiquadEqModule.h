#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

class BiquadEqModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;
    void computeFrequencyResponse(
        const DspConfig& cfg,
        float* outDb,
        int numPoints,
        float minFreqHz = 20.0f,
        float maxFreqHz = 20000.0f
    ) const noexcept;

private:
    float sampleRate_ = 48000.0f;
    bool enabled_ = true;
    bool hpfEnabled_ = false;
    bool lpfEnabled_ = false;

    std::array<SmoothedParam, kNumEqBands> smoothedGains_{};
    std::array<float, kNumEqBands> targetFreqs_ = kDefaultEqFreqs;
    std::array<float, kNumEqBands> targetQ_{};
    std::array<int, kNumEqBands> targetShapes_{};
    std::array<BiquadFilter, kNumEqBands> bandsL_{};
    std::array<BiquadFilter, kNumEqBands> bandsR_{};

    BiquadFilter hpfL_{};
    BiquadFilter hpfR_{};
    BiquadFilter lpfL_{};
    BiquadFilter lpfR_{};

    float lastHpfFreq_ = 0.0f;
    float lastLpfFreq_ = 0.0f;
    std::array<float, kNumEqBands> lastCoeffFreq_{};
    std::array<float, kNumEqBands> lastCoeffQ_{};
    std::array<float, kNumEqBands> lastCoeffGain_{};
    std::array<int, kNumEqBands> lastCoeffShape_{};
};

} // namespace mx_dsp
