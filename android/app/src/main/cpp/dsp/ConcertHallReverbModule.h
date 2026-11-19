#pragma once

#include "DspCommon.h"
#include <array>

namespace mx_dsp {

class ConcertHallReverbModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    // Pre-allocated static buffers supporting up to 192 kHz with zero runtime heap allocations
    static constexpr int kMaxPreDelaySamples = 16384; // >80ms at 192kHz
    static constexpr int kMaxFdnDelay = 16384;
    static constexpr int kMaxAllPassDelay = 2048;

    float sampleRate_ = 48000.0f;
    bool enabled_ = false;

    // Pre-delay ring
    std::array<float, kMaxPreDelaySamples> preDelayL_{};
    std::array<float, kMaxPreDelaySamples> preDelayR_{};
    int preDelayIdx_ = 0;
    int preDelaySamples_ = 864;

    // 4-channel Hadamard FDN comb network
    std::array<std::array<float, kMaxFdnDelay>, 4> fdnBuf_{};
    std::array<int, 4> fdnIdx_{};
    std::array<int, 4> fdnLen_ = {1559, 1933, 2297, 2749};
    std::array<float, 4> dampState_{};

    // Output diffusion all-pass filters (2 per stereo leg)
    std::array<float, kMaxAllPassDelay> apL1_{};
    std::array<float, kMaxAllPassDelay> apL2_{};
    std::array<float, kMaxAllPassDelay> apR1_{};
    std::array<float, kMaxAllPassDelay> apR2_{};
    int apIdxL1_ = 0, apIdxL2_ = 0, apIdxR1_ = 0, apIdxR2_ = 0;
    int apLenL1_ = 225, apLenL2_ = 341, apLenR1_ = 247, apLenR2_ = 373;

    float feedbackGain_ = 0.72f;
    float dampCoeff_ = 0.45f;
    float erGain_ = 0.25f;

    // 185 Hz high-pass on reverb send: keeps theater sub-bass 100% bone-dry & physically separated!
    BiquadFilter wetHpL_{};
    BiquadFilter wetHpR_{};

    SmoothedParam wetGain_{};
    SmoothedParam dryGain_{};
    SmoothedParam widthParam_{};
};

} // namespace mx_dsp
