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

    // True 4th-order Linkwitz-Riley (LR4, 24 dB/oct) 100 Hz Theater Sub-LFE Crossover:
    // Zero phase shift between Low (<100 Hz) and High (>100 Hz) -> clean physical subwoofer separation!
    BiquadFilter bassLpL1_{};
    BiquadFilter bassLpL2_{};
    BiquadFilter bassLpR1_{};
    BiquadFilter bassLpR2_{};
    BiquadFilter highHpL1_{};
    BiquadFilter highHpL2_{};
    BiquadFilter highHpR1_{};
    BiquadFilter highHpR2_{};

    // Dedicated Theater LFE Sub-Bus depth contour (strictly below 100 Hz)
    BiquadFilter subLfeShelf_{};

    // Surgical 205 Hz separation valley on upper stage (creates clear air gap between sub and instruments)
    BiquadFilter sepCutL_{};
    BiquadFilter sepCutR_{};

    // Side-Channel Instrument Separation & Micro-Clarity (applied ONLY to Side channel >145 Hz)
    BiquadFilter sideHpf_{};
    BiquadFilter sideClarityShelf_{};

    // Harmonic-free Micro-Transient Instrument Articulation (>550 Hz plucked/percussion edge)
    BiquadFilter transHpL_{};
    BiquadFilter transHpR_{};
    float transFastL_ = 0.0f;
    float transSlowL_ = 0.0f;
    float transFastR_ = 0.0f;
    float transSlowR_ = 0.0f;
    float tFastAtt_ = 0.02f;
    float tFastRel_ = 0.002f;
    float tSlowAtt_ = 0.002f;
    float tSlowRel_ = 0.0004f;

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
    SmoothedParam transAmount_{};

    float lastHeightDb_ = -99.0f;
    float lastDialogDb_ = -99.0f;
    float lastSubSep_ = -1.0f;
    float lastClarity_ = -1.0f;
};

} // namespace mx_dsp
