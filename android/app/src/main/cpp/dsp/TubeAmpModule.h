#pragma once

#include "DspCommon.h"

namespace mx_dsp {

class TubeAmpModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    float sampleRate_ = 48000.0f;
    bool enabled_ = false;

    // 2x oversampled anti-aliasing & DC block filters
    BiquadFilter upsampleLpL_{};
    BiquadFilter upsampleLpR_{};
    BiquadFilter downsampleLpL_{};
    BiquadFilter downsampleLpR_{};
    BiquadFilter dcBlockL_{};
    BiquadFilter dcBlockR_{};
    BiquadFilter toneTiltL_{};
    BiquadFilter toneTiltR_{};
    // Keep <105 Hz sub-bass linear around nonlinear waveshaper to eliminate intermodulation fog on instruments
    BiquadFilter subBypassLpL_{};
    BiquadFilter subBypassLpR_{};

    float prevL_ = 0.0f;
    float prevR_ = 0.0f;

    SmoothedParam inGain_{};
    SmoothedParam driveParam_{};
    SmoothedParam biasParam_{};
    SmoothedParam blendParam_{};
    SmoothedParam outGain_{};
    int lastMode_ = -1;
};

} // namespace mx_dsp
