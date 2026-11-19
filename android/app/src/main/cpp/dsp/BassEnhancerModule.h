#pragma once

#include "DspCommon.h"

namespace mx_dsp {

class BassEnhancerModule {
public:
    void prepare(float sampleRate) noexcept;
    void reset() noexcept;
    void update(const DspConfig& cfg) noexcept;
    void process(float* left, float* right, int numFrames, int numChannels) noexcept;

private:
    float sampleRate_ = 48000.0f;
    bool enabled_ = true;

    BiquadFilter protectHpfL_{};
    BiquadFilter protectHpfR_{};
    BiquadFilter subShelfL_{};
    BiquadFilter subShelfR_{};
    BiquadFilter punchPeakL_{};
    BiquadFilter punchPeakR_{};
    BiquadFilter mudTrimL_{};
    BiquadFilter mudTrimR_{};

    // Harmonic generator branch (DC-blocked warm even-order 2nd harmonics)
    BiquadFilter harmLp_{};
    BiquadFilter harmBp_{};
    float harmDcState_ = 0.0f;

    // Transient envelope follower for open, free punch preservation
    float envFast_ = 0.0f;
    float envSlow_ = 0.0f;
    float fastAtt_ = 0.01f;
    float fastRel_ = 0.001f;
    float slowAtt_ = 0.001f;
    float slowRel_ = 0.0002f;

    SmoothedParam harmBlend_{};
    SmoothedParam satDrive_{};
    SmoothedParam outGain_{};

    float lastIntensity_ = -1.0f;
    float lastSubBass_ = -1.0f;
    float lastFreq_ = -1.0f;
    int lastMode_ = -1;
    int lastIsSpeakers_ = -1;
};

} // namespace mx_dsp
