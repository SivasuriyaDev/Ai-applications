#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

class AudioAnalyzerModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;

    void pushSamples(const float* left, const float* right, int numFrames, int numChannels) noexcept;

    AnalysisSnapshot buildSnapshot(
        float compGainReductionDb,
        uint64_t clipCount,
        const std::array<float, kFreqResponsePoints>& eqResponseDb
    ) const noexcept;

private:
    float sampleRate_ = 48000.0f;
    std::array<float, kFftSize> ringMono_{};
    int ringIdx_ = 0;

    // K-weighting stage approximation filters (high shelf + high pass) for LUFS
    BiquadFilter kWeightShelfL_{};
    BiquadFilter kWeightShelfR_{};
    BiquadFilter kWeightHpfL_{};
    BiquadFilter kWeightHpfR_{};

    float peakHoldL_ = 0.0f;
    float peakHoldR_ = 0.0f;
    float rmsAccL_ = 0.0f;
    float rmsAccR_ = 0.0f;
    float kWeightMeanSq_ = 0.0f;
    float corrNum_ = 0.0f;
    float corrDenL_ = 1.0e-9f;
    float corrDenR_ = 1.0e-9f;

    std::array<float, kFftSize> hannWindow_{};
};

} // namespace mx_dsp
