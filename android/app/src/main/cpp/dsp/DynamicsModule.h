#pragma once

#include "DspCommon.h"
#include <array>
#include <cstdint>

namespace mx_dsp {

class DynamicsModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;

    void processCompressor(float* left, float* right, int numFrames, int numChannels) noexcept;
    void processLimiter(float* left, float* right, int numFrames, int numChannels) noexcept;

    float lastGainReductionDb() const noexcept { return lastGainReductionDb_; }
    uint64_t clipCount() const noexcept { return clipCount_; }
    void resetClipCount() noexcept { clipCount_ = 0; }

private:
    static constexpr int kMaxLookaheadSamples = 1024; // ~5ms @ 192kHz

    float sampleRate_ = 48000.0f;

    // Compressor state (with 125Hz sidechain HPF so deep bass breathes freely without pumping)
    bool compEnabled_ = true;
    bool rmsMode_ = true;
    float compThresholdDb_ = -14.0f;
    float compRatio_ = 2.1f;
    float compKneeDb_ = 8.0f;
    float compAttCoeff_ = 0.01f;
    float compRelCoeff_ = 0.001f;
    float compEnvSq_ = 0.0f;
    float compGainEnvDb_ = 0.0f;
    BiquadFilter scHpfL_{};
    BiquadFilter scHpfR_{};
    SmoothedParam compMakeupGain_{};
    float lastGainReductionDb_ = 0.0f;

    // Lookahead Limiter state
    bool limEnabled_ = true;
    bool limSoftClip_ = true;
    float limCeilingLin_ = 0.966f;
    float limRelCoeff_ = 0.001f;
    float limGain_ = 1.0f;
    int lookaheadSamples_ = 96;
    std::array<float, kMaxLookaheadSamples> lookL_{};
    std::array<float, kMaxLookaheadSamples> lookR_{};
    int lookIdx_ = 0;
    uint64_t clipCount_ = 0;
};

} // namespace mx_dsp
